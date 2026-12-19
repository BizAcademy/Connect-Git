import { createHash, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import proxyaddr from "proxy-addr";
import { logger } from "./logger";

/**
 * Sécurité (audit 2026-12) : verrou d'origine Cloudflare.
 *
 * L'hébergement mutualisé ne permet ni Cloudflare Tunnel (cloudflared) ni de
 * fermer les ports 80/443 : le serveur reste joignable par son IP. Ce verrou
 * refuse donc, dans l'application, toute requête qui n'est pas passée par
 * Cloudflare. Deux preuves sont exigées :
 *  1. l'adresse qui s'est connectée au serveur appartient à Cloudflare ;
 *  2. la requête porte l'en-tête secret ajouté par une règle Cloudflare
 *     (Transform Rule) propre à cette zone : un Worker Cloudflare ou une autre
 *     zone, qui partagent les mêmes adresses, ne l'ont pas.
 *
 * CLOUDFLARE_ONLY : absent = désactivé · "report" = journalise sans bloquer ·
 * "1" = bloque. CLOUDFLARE_ORIGIN_SECRET : valeur de l'en-tête secret.
 */

// https://www.cloudflare.com/ips/ (mise à jour du 28 septembre 2023).
// Surcharge possible sans redéployer : CLOUDFLARE_IP_RANGES="cidr1,cidr2,…".
export const DEFAULT_CLOUDFLARE_RANGES = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22",
  "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20",
  "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
  "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
  "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32",
  "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
];
export const ORIGIN_HEADER = "x-origin-auth";
const LOCAL = ["loopback", "linklocal", "uniquelocal"];

export type CloudflareMode = "off" | "report" | "enforce";

export function cloudflareMode(env: NodeJS.ProcessEnv = process.env): CloudflareMode {
  const value = env["CLOUDFLARE_ONLY"]?.trim().toLowerCase();
  if (value === "1" || value === "true") return "enforce";
  if (value === "report") return "report";
  return "off";
}

export function cloudflareRanges(env: NodeJS.ProcessEnv = process.env): string[] {
  const custom = env["CLOUDFLARE_IP_RANGES"]?.split(",").map((range) => range.trim()).filter(Boolean);
  return custom?.length ? custom : DEFAULT_CLOUDFLARE_RANGES;
}

/** Réglage « trust proxy » d'Express : derrière Cloudflare, l'IP du visiteur est celle que Cloudflare transmet. */
export function trustProxySetting(mode: CloudflareMode, env: NodeJS.ProcessEnv = process.env): string[] {
  return mode === "off" ? LOCAL : [...LOCAL, ...cloudflareRanges(env)];
}

export interface OriginCheck {
  /** Adresse qui s'est connectée au serveur (null : requête interne au serveur). */
  edge: string | null;
  viaCloudflare: boolean;
  secretOk: boolean;
  allowed: boolean;
}

function sameSecret(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export function makeOriginChecker(env: NodeJS.ProcessEnv = process.env) {
  const isLocal = proxyaddr.compile(LOCAL);
  const isCloudflare = proxyaddr.compile(cloudflareRanges(env));
  const secret = env["CLOUDFLARE_ORIGIN_SECRET"]?.trim() ?? "";
  const allowInternal = env["CLOUDFLARE_ALLOW_INTERNAL"] === "1";
  return (req: Request): OriginCheck => {
    // Adresses de la plus proche à la plus lointaine : le socket, puis
    // X-Forwarded-For lu de droite à gauche, jusqu'à la première adresse non
    // locale. Celle-ci a été ajoutée par nginx : impossible à falsifier.
    const chain = proxyaddr.all(req, isLocal);
    const last = chain[chain.length - 1];
    const edge = last && !isLocal(last, chain.length - 1) ? last : null;
    const header = req.headers[ORIGIN_HEADER];
    const given = Array.isArray(header) ? header[0] ?? "" : header ?? "";
    const secretOk = secret.length >= 24 && given.length > 0 && sameSecret(given, secret);
    const viaCloudflare = edge !== null && isCloudflare(edge, 0);
    // Une requête sans adresse publique ne vient pas d'Internet via nginx : sur un
    // hébergement mutualisé, ce peut être un autre client du même serveur. Refusée
    // sauf si CLOUDFLARE_ALLOW_INTERNAL=1.
    const internalOk = edge === null && allowInternal;
    return { edge, viaCloudflare, secretOk, allowed: internalOk || (viaCloudflare && secretOk) };
  };
}

export function cloudflareOriginLock(mode: CloudflareMode, env: NodeJS.ProcessEnv = process.env) {
  const check = makeOriginChecker(env);
  let lastReport = 0;
  let suppressed = 0;
  return (req: Request, res: Response, next: NextFunction) => {
    if (mode === "off") return next();
    const result = check(req);
    delete req.headers[ORIGIN_HEADER]; // le secret ne va pas plus loin que ce contrôle
    if (result.allowed) return next();
    const now = Date.now();
    if (now - lastReport > 60_000) {
      logger.warn({ edge: result.edge, viaCloudflare: result.viaCloudflare, secretOk: result.secretOk,
        path: req.path, suppressed, mode }, "request did not come through Cloudflare");
      lastReport = now;
      suppressed = 0;
    } else {
      suppressed++;
    }
    if (mode === "report") return next();
    res.status(403).type("text/plain; charset=utf-8").send("Accès direct refusé. Utilisez https://buzzbooster.site");
  };
}

/** Diagnostic sans secret : permet de vérifier la configuration Cloudflare avant de bloquer. */
export function cloudflareCheckHandler(mode: CloudflareMode, env: NodeJS.ProcessEnv = process.env) {
  const check = makeOriginChecker(env);
  const secretConfigured = (env["CLOUDFLARE_ORIGIN_SECRET"]?.trim().length ?? 0) >= 24;
  return (req: Request, res: Response) => {
    const result = check(req);
    res.set("Cache-Control", "no-store").json({
      mode,
      secret_configured: secretConfigured,
      via_cloudflare: result.viaCloudflare,
      secret_ok: result.secretOk,
      allowed: result.allowed,
      client_ip: req.ip,
    });
  };
}
