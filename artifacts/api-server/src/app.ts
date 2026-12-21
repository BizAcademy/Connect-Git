import express, { type Express, type Request } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import compression from "compression";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import pinoHttp from "pino-http";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import router from "./routes";
import { logger } from "./lib/logger";
import { getMysqlPool } from "./lib/mysql";
import { developmentApiProxy, livePreviewProxyEnabled } from "./lib/development-api-proxy";
import { requireServiceRole } from "./lib/auth";
import { adminAuditLog } from "./lib/admin-audit";
import { cloudflareCheckHandler, cloudflareMode, cloudflareOriginLock, trustProxySetting } from "./lib/cloudflare-origin";

const app: Express = express();

// Replit (preview/prod) et Plesk/Cybrancy mettent un reverse proxy devant Node.
// Sans `trust proxy`, express-rate-limit identifie tous les clients par l'IP du
// proxy → faux positifs massifs + warning ERR_ERL_UNEXPECTED_X_FORWARDED_FOR.
//
// ⚠️ Plesk enchaîne DEUX proxys sur la même machine (nginx → Apache/Passenger).
// Avec `trust proxy = 1`, Express ne remontait qu'un seul saut : tous les
// visiteurs étaient identifiés par l'IP interne du proxy et PARTAGEAIENT le
// même compteur de rate-limit → la liste des utilisateurs du panneau admin
// (et d'autres requêtes) recevait des 429 dès que le site était un peu actif.
// On fait donc confiance à tous les sauts en IP privée/loopback (les proxys
// locaux de Plesk et de Replit), et l'IP client retenue est la première IP
// publique de X-Forwarded-For — non falsifiable, car ajoutée par nginx.
// Derrière Cloudflare (CLOUDFLARE_ONLY), on fait aussi confiance aux adresses
// de Cloudflare : l'IP retenue est alors celle du vrai visiteur, que Cloudflare
// transmet, et non celle de son serveur.
const CLOUDFLARE_MODE = cloudflareMode();
app.set("trust proxy", trustProxySetting(CLOUDFLARE_MODE));

// Sécurité (audit 2026-12) : verrou d'origine. Avec CLOUDFLARE_ONLY=1, toute
// requête qui n'est pas passée par Cloudflare est refusée, avant tout le reste
// (site statique compris). /api/cloudflare-check aide à vérifier la
// configuration avant d'activer le blocage.
app.get("/api/cloudflare-check", cloudflareCheckHandler(CLOUDFLARE_MODE));
app.use(cloudflareOriginLock(CLOUDFLARE_MODE));

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
// Explicit development-only switch: preview uses the live Plesk API, including
// login cookies. Production always uses its own local routes and database.
// Sécurité (audit 2026-12, M1) : en-têtes HTTP de protection.
// La CSP est d'abord en mode « rapport seulement » (CSP_ENFORCE absent) : le
// navigateur signale dans sa console ce qu'elle bloquerait, sans rien casser.
// Quand la console est propre en production, mettre CSP_ENFORCE=1.
const SABITO_ORIGIN = (() => {
  try { return new URL(process.env["SABITO_URL"] || "https://sabito.bizconnectacademy.com").origin; }
  catch { return "https://sabito.bizconnectacademy.com"; }
})();
app.use(helmet({
  contentSecurityPolicy: {
    reportOnly: process.env["CSP_ENFORCE"] !== "1",
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      // Cloudflare Insights (statistiques injectées par Cloudflare) : seule
      // violation relevée en ligne le 21/12 — à autoriser avant CSP_ENFORCE=1.
      scriptSrc: ["'self'", SABITO_ORIGIN, "https://challenges.cloudflare.com", "https://static.cloudflareinsights.com"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "data:", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "blob:", "https:"],
      mediaSrc: ["'self'", "blob:"],
      connectSrc: ["'self'", SABITO_ORIGIN, "https://challenges.cloudflare.com", "https://cloudflareinsights.com"],
      frameSrc: ["'self'", SABITO_ORIGIN, "https://challenges.cloudflare.com"],
      frameAncestors: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
    },
  },
  // Logos, avatars et médias publics peuvent être affichés ailleurs (widget
  // Sabito, partages) : on ne restreint pas leur intégration.
  crossOriginResourcePolicy: { policy: "cross-origin" },
  crossOriginEmbedderPolicy: false,
  // HSTS sur le domaine principal seulement : un sous-domaine sans HTTPS
  // (webmail, outils Plesk) resterait sinon inaccessible pendant un an.
  hsts: { maxAge: 31_536_000, includeSubDomains: false },
  referrerPolicy: { policy: "strict-origin-when-cross-origin" },
}));

if (livePreviewProxyEnabled) app.use("/api", developmentApiProxy);
app.use(compression());

// Sécurité (audit 2026-12, M2) : seules les origines connues peuvent lire
// les réponses de l'API avec les cookies du visiteur. Le panel est servi par
// ce même serveur, donc ses requêtes ne dépendent pas de CORS.
// CORS_ORIGINS : liste séparée par des virgules, pour ajouter un domaine.
const allowedOrigins = new Set(
  (process.env["CORS_ORIGINS"] || "https://buzzbooster.site,https://www.buzzbooster.site")
    .split(",").map((origin) => origin.trim()).filter(Boolean),
);
if (process.env["REPLIT_DEV_DOMAIN"]) allowedOrigins.add(`https://${process.env["REPLIT_DEV_DOMAIN"]}`);
app.use(cors({
  origin: (origin, callback) => callback(null, !origin || allowedOrigins.has(origin)),
  credentials: true,
}));

// Sécurité (audit 2026-12, OWASP A01 / CSRF) : une action qui modifie des
// données (POST, PUT, PATCH, DELETE) venant d'un navigateur doit partir d'une
// page de BUZZ BOOSTER. Les navigateurs envoient toujours l'en-tête Origin sur
// ces requêtes ; les webhooks des prestataires n'en envoient pas et passent.
const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
app.use("/api", (req, res, next) => {
  if (!UNSAFE_METHODS.has(req.method)) return next();
  const origin = req.get("origin");
  if (!origin || allowedOrigins.has(origin) || origin === `${req.protocol}://${req.get("host")}`) return next();
  req.log.warn({ origin, path: req.originalUrl.split("?")[0] }, "cross-site write blocked");
  return res.status(403).json({ error: "Origine non autorisée" });
});

// Rate limiting — 600 requêtes/minute par IP sur toutes les routes /api.
// 100/min était trop serré : le panneau admin interroge plusieurs endpoints
// en continu (solde total toutes les 15 s, listes, badges…), plusieurs onglets
// ouverts multiplient les appels, et en Afrique francophone beaucoup
// d'utilisateurs partagent la même IP publique (CGNAT des opérateurs mobiles).
// 600/min ≈ 10 req/s par client : indolore pour un humain, bloque toujours
// les inondations de requêtes automatisées.
// Le webhook AfribaPay est exempté pour ne jamais bloquer les paiements entrants.
const apiLimiter = rateLimit({
  windowMs: 60 * 1_000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  // NB : le limiteur est monté sur "/api", donc req.path ne contient PAS le
  // préfixe /api (req.path = "/payments/webhook"). On utilise req.originalUrl
  // qui contient toujours l'URL complète, sinon l'exemption ne matche jamais.
  skip: (req) => req.originalUrl.startsWith("/api/payments/webhook") || req.originalUrl.startsWith("/api/payments/bizconnectpay/webhook") || req.originalUrl.startsWith("/api/payments/crypto/webhook"),
  handler: (_req, res) => {
    res.status(429).json({ error: "Trop de requêtes — réessayez dans 1 minute." });
  },
});

// Capture the raw JSON body so webhook handlers (AfribaPay) can verify the
// HMAC-SHA256 signature against the exact bytes received. The verifier writes
// the raw string to `req.rawBody` only for the webhook path to keep memory
// footprint minimal everywhere else.
function captureRawBody(req: Request, _res: unknown, buf: Buffer) {
  if (req.url && (req.url.startsWith("/api/payments/webhook") || req.url.startsWith("/api/payments/bizconnectpay/webhook") || req.url.startsWith("/api/payments/crypto/webhook"))) {
    (req as Request & { rawBody?: string }).rawBody = buf.toString("utf8");
  }
}

// Sécurité (audit 2026-12, OWASP API4) : 8 Mo seulement là où des images
// arrivent en base64 (support, avatar, panneau admin). Partout ailleurs, 1 Mo
// suffit et empêche d'épuiser la mémoire du serveur avec de gros envois.
const LARGE_BODY_PATHS = [/^\/api\/admin\//, /^\/api\/support\/messages$/, /^\/api\/profile\/avatar$/];
const largeJson = express.json({ limit: "8mb", verify: captureRawBody });
const smallJson = express.json({ limit: "1mb", verify: captureRawBody });
app.use((req, res, next) => (LARGE_BODY_PATHS.some((pattern) => pattern.test(req.path)) ? largeJson : smallJson)(req, res, next));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use(cookieParser());

// Sécurité (audit 2026-12, F1) : diagnostic réservé au serveur (clé de service).
app.get("/api/health/mysql", requireServiceRole, async (_req, res) => {
  try {
    await getMysqlPool().query("SELECT 1");
    return res.json({ ok: true });
  } catch (error) {
    const mysqlError = error as {
      code?: unknown;
      errno?: unknown;
      sqlState?: unknown;
    };
    const configured = ["MYSQL_HOST", "MYSQL_PORT", "MYSQL_DATABASE", "MYSQL_USER", "MYSQL_PASSWORD"]
      .filter((key) => process.env[key] !== undefined);
    const whitespace = configured.filter((key) => {
      const value = process.env[key] ?? "";
      return value !== value.trim();
    });
    return res.status(503).json({
      ok: false,
      code: typeof mysqlError.code === "string" ? mysqlError.code : "UNKNOWN",
      errno: typeof mysqlError.errno === "number" ? mysqlError.errno : null,
      sqlState: typeof mysqlError.sqlState === "string" ? mysqlError.sqlState : null,
      configured,
      whitespace,
    });
  }
});

// Sécurité (audit 2026-12) : chaque écriture sur /api/admin est journalisée en base.
app.use("/api/admin", adminAuditLog);
app.use("/api", apiLimiter, router);

// ─── Frontend statique (production uniquement) ─────────────────────────────
// En production (déploiement Plesk/Cybrancy), Passenger envoie TOUTES les
// requêtes du domaine au serveur Node.js. On doit donc servir nous-mêmes les
// fichiers statiques du panel React (index.html + assets) et rediriger toutes
// les routes côté client vers index.html (SPA fallback).
//
// En développement (vite dev server), ce bloc est désactivé : vite gère le
// frontend, et le proxy de Replit route /api vers ce serveur séparément.
if (process.env["NODE_ENV"] === "production") {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  // Ordre de recherche du frontend statique :
  //   1) FRONTEND_DIST si défini (override pour cas particuliers)
  //   2) ./public            -> structure standard Plesk Node.js (api-server/public/)
  //   3) ../frontend         -> ancienne structure (frontend en dossier voisin)
  //   4) ../../frontend      -> idem mais une couche plus haut
  const candidates = [
    process.env["FRONTEND_DIST"],
    path.resolve(scriptDir, "./public"),
    path.resolve(scriptDir, "../frontend"),
    path.resolve(scriptDir, "../../frontend"),
  ].filter((p): p is string => Boolean(p));

  const frontendDist = candidates.find((dir) =>
    fs.existsSync(path.join(dir, "index.html")),
  );

  if (frontendDist) {
    logger.info({ frontendDist }, "serving frontend static files");

    app.use(
      express.static(frontendDist, {
        index: false,
        maxAge: "1y",
        setHeaders: (res, filePath) => {
          if (filePath.endsWith("index.html")) {
            res.setHeader("Cache-Control", "no-cache, must-revalidate");
          }
        },
      }),
    );

    // SPA fallback : toute route GET non-/api renvoie index.html
    app.get(/^\/(?!api(\/|$)).*/, (_req, res, next) => {
      const indexFile = path.join(frontendDist, "index.html");
      res.sendFile(indexFile, (err) => {
        if (err) next(err);
      });
    });
  } else {
    logger.warn(
      { tried: candidates },
      "frontend dist directory not found — static files will not be served",
    );
  }
}

export default app;
