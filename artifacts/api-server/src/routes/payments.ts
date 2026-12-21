import { Router, type IRouter, type Request } from "express";
import { logger } from "../lib/logger";
import { requireUser, requireServiceRole, type AuthedRequest } from "../lib/auth";
import {
  creditDeposit,
  markPaymentStatus,
  fetchPayment,
  fetchPaymentByOrderId,
  createPayment,
  updatePaymentTransaction,
  recordAfribapayProviderFees,
  BONUS_THRESHOLD_FCFA,
  BONUS_AMOUNT_FCFA,
  isEligibleForBonus,
  ensureRatesLoaded,
} from "../lib/deposits";
import {
  isAfribapayConfigured,
  isCountryExcluded,
  listAllowedCountries,
  payin,
  requestOtp,
  getPaymentStatus,
  verifyWebhookSignature,
  isSuccessStatus,
  isFailureStatus,
  AfribapayNotConfiguredError,
  AfribapayApiError,
  resetTokenState,
  getTokenDiagnostics,
} from "../lib/afribapay";
import { fetchOperatorLogos, operatorLogoPath } from "../lib/operator-logos";
import { afribapayCreditAllowed } from "../lib/afribapay-verify";
import { depositGateway } from "../lib/deposit-gateway";
import { bizCountries } from "../lib/bizconnectpay";
import { initiateBiz, bizError } from "./bizconnectpay";
import { reconcileBizPayment } from "../lib/bizconnectpay-deposits";
import { getEffectiveRateByCurrency } from "../lib/currency";
import { usdToFcfaRate } from "../lib/smm-pricing";

const router: IRouter = Router();


// Public base URL of the API server, used to compute the webhook callback URL
// sent to AfribaPay (notify_url). Falls back to the Replit dev domain if set.
const PUBLIC_URL = (
  process.env["PUBLIC_API_URL"]
  || (process.env["REPLIT_DEV_DOMAIN"] ? `https://${process.env["REPLIT_DEV_DOMAIN"]}` : "")
);

if (!isAfribapayConfigured()) {
  logger.warn(
    "AfribaPay is not configured: set AFRIBAPAY_API_USER, AFRIBAPAY_API_KEY and "
    + "AFRIBAPAY_MERCHANT_KEY as server secrets. Deposit endpoints will return HTTP 503 until set.",
  );
}
interface InsertPaymentArgs {
  userId: string;
  amount: number;
  orderId: string;
  country: string;
  operator: string;
  phoneNumber: string;
  currency: string;
  /** Display-currency amounts; deposits.ts converts these to minor units. */
  feeAmount: number;
  chargeAmount: number;
}

async function insertPayment(args: InsertPaymentArgs): Promise<string> {
  return createPayment(args);
}

async function patchPayment(paymentId: string, patch: Record<string, unknown>) {
  if (typeof patch.transaction_id === "string") await updatePaymentTransaction(paymentId, patch.transaction_id);
  if (patch.status === "failed" || patch.status === "rejected" || patch.status === "pending") await markPaymentStatus(paymentId, patch.status);
}

async function persistAfribapayProviderFees(paymentId: string, payload: unknown, source: string): Promise<void> {
  try {
    await recordAfribapayProviderFees(paymentId, payload);
  } catch (err) {
    logger.error({ err, paymentId, source }, "Failed to persist AfribaPAY provider fees");
  }
}

const findPaymentByOrderId = fetchPaymentByOrderId;

// Sécurité (audit 2026-12) : le client n'est redirigé que vers une page de
// paiement en HTTPS, sans identifiants dans l'adresse.
function safeCheckoutUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

function generateOrderId(userId: string): string {
  const ts = Date.now().toString(36);
  const rnd = Math.random().toString(36).slice(2, 8);
  return `BB-${userId.slice(0, 8)}-${ts}-${rnd}`;
}

function notifyUrl(): string {
  if (!PUBLIC_URL) return "";
  return `${PUBLIC_URL.replace(/\/+$/, "")}/api/payments/webhook`;
}

function pickCurrencyForCountry(c: { currency?: string; code: string }): string {
  if (c.currency) return c.currency.toUpperCase();
  // Fallback heuristic for francophone Africa
  const xof = ["BJ", "BF", "CI", "GW", "ML", "NE", "SN", "TG"];
  const xaf = ["CM", "CF", "TD", "CG", "GQ", "GA"];
  const code = c.code.toUpperCase();
  if (xof.includes(code)) return "XOF";
  if (xaf.includes(code)) return "XAF";
  return "XOF";
}

function extractAfribapayMessage(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const p = payload as Record<string, any>;
  // Sandbox/prod wraps real detail inside payload.error.message
  const inner = p["error"] ?? p["data"] ?? p;
  if (inner && typeof inner === "object") {
    const msg = (inner as Record<string, any>)["message"];
    if (typeof msg === "string" && msg) return msg;
  }
  return undefined;
}

function handleAfribapayError(err: unknown, res: import("express").Response) {
  if (err instanceof AfribapayNotConfiguredError) {
    return res.status(503).json({ error: "Service de paiement non configuré" });
  }
  if (err instanceof AfribapayApiError) {
    logger.error({ status: err.status, payload: err.payload }, "AfribaPay API error");
    // Le message d'AfribaPay n'est montré au client que pour les erreurs qu'il
    // peut corriger lui-même (ex. « This phone number is unavailable »).
    // Sécurité (re-scan 2026-12-21) : pour un problème de configuration (401 :
    // identifiants/IP refusés), une panne AfribaPay (5xx) ou un souci réseau, on
    // renvoie un message générique — le vrai message reste dans les journaux.
    const internal = err.status === 401 || err.status >= 500;
    const realMsg = internal ? null : extractAfribapayMessage(err.payload);
    const userFacingError = internal
      ? "Le service de paiement est momentanément indisponible. Réessayez dans quelques minutes."
      : (realMsg || err.message || "Erreur de paiement");
    // 503 et non 502 : Cloudflare remplace toute réponse 502 de l'origine par sa
    // propre page HTML, que le front ne peut pas lire (« Unexpected token '<' »).
    // Un 503 est transmis tel quel, avec notre message d'erreur en JSON.
    const httpStatus = err.status === 404 || err.status === 403 ? 400 : 503;
    return res.status(httpStatus).json({ error: userFacingError });
  }
  logger.error({ err }, "AfribaPay unexpected error");
  return res.status(500).json({ error: "Erreur interne" });
}

// ---------------------------------------------------------------------------
// GET /api/payments/bonus-info — public
// ---------------------------------------------------------------------------
router.get("/payments/bonus-info", (_req, res) => {
  res.json({
    threshold_fcfa: BONUS_THRESHOLD_FCFA,
    bonus_fcfa: BONUS_AMOUNT_FCFA,
  });
});

// ---------------------------------------------------------------------------
// GET /api/payments/countries — list of supported countries (GN+CD removed)
// ---------------------------------------------------------------------------
router.get("/payments/countries", async (req, res) => {
  let gateway: Awaited<ReturnType<typeof depositGateway>>;
  try {
    gateway = await depositGateway();
  } catch (err) {
    // Jamais laisser remonter une exception non capturée ici : sinon Express
    // renvoie une page HTML d'erreur que le front ne peut pas lire en JSON.
    logger.error({ err }, "lecture de l'agrégateur de dépôt impossible");
    return res.status(503).json({ error: "Service de paiement indisponible" });
  }
  if (gateway === "bizconnectpay") {
    try {
      res.set("Cache-Control", "no-store");
      await ensureRatesLoaded();
      return res.json({ gateway: "bizconnectpay", countries: (await bizCountries()).map(country => ({
        ...country, fcfa_per_unit: country.currency === "USD" ? usdToFcfaRate() : getEffectiveRateByCurrency(country.currency),
      })) });
    } catch (err) { return bizError(err, res); }
  }
  try {
    // ?refresh=1 forces a fresh call to AfribaPay (bypasses the 60 s cache).
    const force = String(req.query?.["refresh"] ?? "") === "1";
    const all = await listAllowedCountries(force);
    // Belt-and-suspenders: re-filter on the way out.
    const safe = all.filter((c) => !isCountryExcluded(c.code));
    // Avoid stale CDN/proxy caches for this dynamic resource.
    res.set("Cache-Control", "no-store");
    return res.json({ gateway: "afribapay", countries: safe });
  } catch (err) {
    return handleAfribapayError(err, res);
  }
});

// ---------------------------------------------------------------------------
// POST /api/payments/otp — request an OTP for an operator that requires it
// ---------------------------------------------------------------------------
router.post("/payments/otp", requireUser, async (req: AuthedRequest, res) => {
  if (await depositGateway() !== "afribapay") return res.status(409).json({ error: "Obtenez le code auprès de votre opérateur puis saisissez-le sur cette page. Ne partagez jamais votre code PIN." });
  const country = String(req.body?.country || "").toUpperCase();
  const operator = String(req.body?.operator || "");
  const phone = String(req.body?.phone_number || "");
  if (!country || !operator || !phone) {
    return res.status(400).json({ error: "Champs requis : country, operator, phone_number" });
  }
  if (isCountryExcluded(country)) {
    return res.status(400).json({ error: "Pays non supporté" });
  }
  try {
    const amount = Number(req.body?.amount);
    const countries = await listAllowedCountries();
    const entry = countries.find((c) => c.code === country);
    const op = entry?.operators.find((o) => o.code === operator);
    if (!entry || !op || !Number.isFinite(amount) || amount < 500 || amount > 10_000_000) {
      return res.status(400).json({ error: "Pays, opérateur ou montant invalide" });
    }
    await requestOtp({
      country, operator, phone_number: phone,
      amount: Math.ceil(amount * 1.02),
      currency: op.currency || pickCurrencyForCountry(entry),
    });
    return res.json({ ok: true });
  } catch (err) {
    return handleAfribapayError(err, res);
  }
});

// ---------------------------------------------------------------------------
// POST /api/payments/initiate — create a PAYIN
// ---------------------------------------------------------------------------
router.post("/payments/initiate", requireUser, async (req: AuthedRequest, res) => {
  const gateway = await depositGateway();
  if (req.body?.gateway && req.body.gateway !== gateway) return res.status(409).json({ error: "L’agrégateur a changé. Rechargez les moyens de paiement avant de continuer." });
  if (gateway === "bizconnectpay") return initiateBiz(req, res);
  const amount = Number(req.body?.amount);
  const country = String(req.body?.country || "").toUpperCase();
  const operator = String(req.body?.operator || "");
  const phone = String(req.body?.phone_number || "").replace(/\s+/g, "");
  const otpCode = req.body?.otp_code ? String(req.body.otp_code) : undefined;

  if (!Number.isFinite(amount) || amount < 500) {
    return res.status(400).json({ error: "Montant minimum : 500 FCFA" });
  }
  if (amount > 10_000_000) {
    return res.status(400).json({ error: "Montant trop élevé" });
  }
  if (!country || !operator || !phone) {
    return res.status(400).json({ error: "Champs requis : country, operator, phone_number" });
  }
  // Defensive double-filter: GN + CD are never allowed even if the client forces them.
  if (isCountryExcluded(country)) {
    return res.status(400).json({ error: "Pays non supporté" });
  }
  if (!isAfribapayConfigured()) {
    return res.status(503).json({ error: "Service de paiement non configuré" });
  }
  if (!notifyUrl()) {
    logger.error("PUBLIC_API_URL (et REPLIT_DEV_DOMAIN) ne sont pas définis : impossible de transmettre une notify_url à AfribaPay.");
    return res.status(503).json({
      error: "Service de paiement temporairement indisponible (URL de callback non configurée).",
    });
  }

  // Resolve currency from the official country list (avoids client-side spoofing).
  let currency = "XOF";
  try {
    const list = await listAllowedCountries();
    const found = list.find((c) => c.code.toUpperCase() === country);
    if (!found) {
      return res.status(400).json({ error: "Pays non supporté" });
    }
    const op = found.operators.find((o) => o.code === operator);
    if (!op) {
      return res.status(400).json({ error: "Opérateur invalide pour ce pays" });
    }
    currency = (op.currency || pickCurrencyForCountry(found)).toUpperCase();
    if (op.otp_required && !otpCode) {
      return res.status(400).json({ error: "Code OTP requis pour cet opérateur" });
    }
  } catch (err) {
    return handleAfribapayError(err, res);
  }

  const orderId = generateOrderId(req.userId!);

  // 2% processing fee charged to the user on top of the credit amount.
  // `amount`      = what the user receives (stored in DB, used for balance credit).
  // `chargeAmount` = what AfribaPay actually deducts from the user's mobile money.
  const FEE_RATE = 0.02;
  const chargeAmount = Math.ceil(amount * (1 + FEE_RATE));
  const feeAmount = chargeAmount - amount;

  let paymentId: string;
  try {
    paymentId = await insertPayment({
      userId: req.userId!,
      amount,           // credit amount — what gets added to the user's balance
      orderId,
      country,
      operator,
      phoneNumber: phone,
      currency,
      feeAmount,
      chargeAmount,
    });
  } catch (err) {
    logger.error({ err }, "insertPayment failed");
    return res.status(500).json({ error: "Impossible d'enregistrer le paiement" });
  }

  try {
    const returnUrl = new URL("/dashboard/deposit", PUBLIC_URL);
    returnUrl.searchParams.set("payment", orderId);
    const result = await payin({
      operator,
      country,
      phone_number: phone,
      amount: chargeAmount,   // charge amount — what AfribaPay deducts
      currency,
      order_id: orderId,
      notify_url: notifyUrl(),
      otp_code: otpCode,
      return_url: returnUrl.href,
      cancel_url: returnUrl.href,
    });
    await persistAfribapayProviderFees(paymentId, result.raw, "payin");
    if (result.transaction_id) {
      await patchPayment(paymentId, { transaction_id: result.transaction_id });
    }
    if (isFailureStatus(result.status)) {
      await patchPayment(paymentId, { status: "failed" });
    }
    return res.json({
      ok: true,
      payment_id: paymentId,
      order_id: orderId,
      transaction_id: result.transaction_id,
      status: result.status,
      message: result.message
        || "Confirmez la transaction sur votre téléphone (code USSD ou notification mobile money).",
      // Wave operators: URL to open in the Wave app for payment confirmation
      wave_redirect_url: safeCheckoutUrl(result.redirect_url),
      payment_redirect_url: safeCheckoutUrl(result.redirect_url),
      // Fee info for the frontend to display
      credit_amount: amount,
      fee_amount: feeAmount,
      charge_amount: chargeAmount,
    });
  } catch (err) {
    // A rejected request is not an accepted payment. But a transport failure,
    // rate limit or server error may arrive AFTER AfribaPAY accepted the PAYIN.
    // Never invite a second charge by losing its merchant reference.
    const rejected = err instanceof AfribapayNotConfiguredError
      || (err instanceof AfribapayApiError && [400, 401, 403, 404, 422].includes(err.status));
    if (rejected) {
      await patchPayment(paymentId, { status: "failed" }).catch(() => undefined);
      return handleAfribapayError(err, res);
    }
    logger.warn({ paymentId, event: "PAYIN_RESULT_UNCONFIRMED" }, "AfribaPAY initiation requires reconciliation");
    return res.status(202).json({
      ok: true, payment_id: paymentId, order_id: orderId, status: "UNKNOWN",
      message: "La réponse du prestataire n’a pas pu être confirmée. Votre dépôt est en cours de vérification ; ne lancez pas un second paiement.",
    });
  }
});

// ---------------------------------------------------------------------------
// GET /api/payments/status/:orderId — polling
// ---------------------------------------------------------------------------
router.get("/payments/status/:orderId", requireUser, async (req: AuthedRequest, res) => {
  const orderId = String(req.params["orderId"] || "");
  if (!orderId) return res.status(400).json({ error: "order_id manquant" });

  const local = await findPaymentByOrderId(orderId);
  if (!local) return res.status(404).json({ error: "Paiement introuvable" });
  if (local.user_id !== req.userId) {
    return res.status(403).json({ error: "Accès refusé" });
  }
  if (local.provider === "bizconnectpay") {
    try { return res.json(await reconcileBizPayment(local)); }
    catch (err) { return bizError(err, res); }
  }
  if (local.provider === "izipay") return res.status(409).json({ error: "Utilisez le suivi du dépôt crypto" });

  // Already terminal → just return
  if (local.status === "completed") {
    return res.json({ status: "completed", credited: true });
  }
  if (local.status === "failed" || local.status === "rejected") {
    return res.json({ status: local.status, credited: false });
  }

  // Still pending → ask AfribaPay
  if (!isAfribapayConfigured()) {
    return res.json({ status: "pending", credited: false });
  }
  try {
    const remote = await getPaymentStatus(local);
    await persistAfribapayProviderFees(local.id, remote.raw, "status");
    // Persist transaction_id whenever we learn it (idempotent)
    if (remote.transaction_id && !local.transaction_id) {
      await patchPayment(local.id, { transaction_id: remote.transaction_id }).catch(() => undefined);
    }
    // Sécurité (audit 2026-12, M4) : statut ET montant vérifiés avant crédit.
    if (isSuccessStatus(remote.status) && await afribapayCreditAllowed(local, remote)) {
      const result = await creditDeposit(local.id);
      if (result.ok) {
        return res.json({
          status: "completed",
          credited: true,
          already_credited: result.alreadyCredited,
          amount_credited: result.amountCredited,
          bonus_credited: result.bonusCredited,
          transaction_id: remote.transaction_id,
        });
      }
      logger.error({ paymentId: local.id, err: result.error }, "status: creditDeposit failed");
      return res.json({ status: "pending", credited: false });
    }
    if (isFailureStatus(remote.status)) {
      await markPaymentStatus(local.id, "failed").catch(() => undefined);
      return res.json({ status: "failed", credited: false });
    }
    return res.json({ status: "pending", credited: false, provider_status: remote.status });
  } catch (err) {
    return handleAfribapayError(err, res);
  }
});

// ---------------------------------------------------------------------------
// POST /api/payments/webhook — public, signed by AfribaPay
// ---------------------------------------------------------------------------
router.post("/payments/webhook", async (req: Request & { rawBody?: string }, res) => {
  if (!isAfribapayConfigured()) {
    logger.warn("AfribaPay webhook hit but service not configured");
    return res.status(503).json({ ok: false });
  }
  const sign = (req.headers["afribapay-sign"] as string | undefined)
    || (req.headers["Afribapay-Sign"] as unknown as string | undefined)
    || (req.headers["x-afribapay-sign"] as string | undefined);
  const raw = req.rawBody ?? JSON.stringify(req.body ?? {});
  if (!verifyWebhookSignature(raw, sign)) {
    logger.warn({ ip: req.ip }, "AfribaPay webhook: invalid signature");
    return res.status(401).json({ ok: false, error: "Signature invalide" });
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const inner = (body["data"] && typeof body["data"] === "object") ? (body["data"] as Record<string, unknown>) : body;
  const orderId = String(inner["order_id"] ?? body["order_id"] ?? "");
  const rawStatus = String(inner["status"] ?? body["status"] ?? "");

  if (!orderId) {
    logger.warn({ body }, "AfribaPay webhook: missing order_id");
    return res.status(400).json({ ok: false, error: "order_id manquant" });
  }

  const local = await findPaymentByOrderId(orderId);
  if (!local) {
    logger.warn({ orderId }, "AfribaPay webhook: payment not found");
    return res.status(200).json({ ok: false, error: "Paiement introuvable" });
  }
  if (local.provider && local.provider !== "afribapay") return res.status(409).json({ error: "Agrégateur incorrect" });

  await persistAfribapayProviderFees(local.id, body, "webhook");

  // Update transaction_id if newly known
  const txId = inner["transaction_id"] || inner["transactionId"];
  if (txId) {
      await patchPayment(local.id, { transaction_id: String(txId) }).catch(() => undefined);
  }

  try {
    // Webhook reçu = l'opérateur a répondu : on nettoie tout cooldown
    // associé pour qu'il réapparaisse immédiatement aux autres utilisateurs.
    const opCode = String(local["operator"] ?? "");
    const opCountry = String(local["country"] ?? "");
    if (opCode && opCountry && isSuccessStatus(rawStatus)) {
      try {
        const { markOperatorOk } = await import("../lib/operator-health");
        markOperatorOk(opCountry, opCode);
      } catch { /* best effort */ }
    }
    if (isSuccessStatus(rawStatus)) {
      // Sécurité (audit 2026-12, M4) : le webhook seul ne suffit pas, on relit
      // le paiement chez AfribaPay et on compare le montant avant de créditer.
      if (!(await afribapayCreditAllowed(local))) {
        return res.status(200).json({ ok: false, error: "Vérification du dépôt requise" });
      }
      const result = await creditDeposit(local.id);
      if (!result.ok) {
        logger.error({ paymentId: local.id, err: result.error }, "webhook: creditDeposit failed");
        return res.status(200).json({ ok: false, error: result.error });
      }
      // Defensive lookup just to hydrate the response (tests rely on these fields).
      const fresh = await fetchPayment(local.id).catch(() => null);
      return res.json({
        ok: true,
        already_credited: result.alreadyCredited,
        amount_credited: result.amountCredited,
        bonus_credited: result.bonusCredited,
        status: fresh?.status ?? "completed",
      });
    }
    if (isFailureStatus(rawStatus)) {
      const result = await markPaymentStatus(local.id, "failed");
      if (!result.ok) {
        logger.error({ paymentId: local.id, err: result.error }, "webhook: markPaymentStatus failed");
        return res.status(200).json({ ok: false, error: result.error });
      }
      return res.json({ ok: true, marked: "failed" });
    }
    return res.json({ ok: true, ignored: true, status: rawStatus });
  } catch (err) {
    logger.error({ err, orderId }, "AfribaPay webhook: unexpected error");
    return res.status(200).json({ ok: false, error: "Erreur interne" });
  }
});

// ---------------------------------------------------------------------------
// Admin: AfribaPay token diagnostics & reset
// Protected by API_SERVICE_ROLE_KEY header (server-to-server only).
// ---------------------------------------------------------------------------

router.get("/admin/token-status", requireServiceRole, (_req, res) => {
  res.json({ ok: true, ...getTokenDiagnostics() });
});

router.post("/admin/reset-token", requireServiceRole, (_req, res) => {
  resetTokenState();
  res.json({ ok: true, message: "Token state cleared — next request will fetch a fresh token" });
});

// ---------------------------------------------------------------------------
// GET /api/payments/operator-logos — public, no auth needed
// Returns a map of operatorCode → logo URL for all operators that have a
// custom logo configured by the admin.
// Cache HTTP agressif (5 min frais + 1 h stale-while-revalidate) car les
// logos changent très rarement et sont chargés sur chaque visite de la home.
// ---------------------------------------------------------------------------
router.get("/payments/operator-logos", async (_req, res) => {
  try {
    const logos = await fetchOperatorLogos();
    res.set("Cache-Control", "public, max-age=300, stale-while-revalidate=3600");
    return res.json({ logos });
  } catch (err) {
    res.set("Cache-Control", "no-store");
    return res.json({ logos: {} });
  }
});

router.get("/payments/operator-logos/file/:filename", (req, res) => {
  const filePath = operatorLogoPath(String(req.params["filename"] || ""));
  if (!filePath) return res.status(404).end();
  res.set("Cache-Control", "public, max-age=3600");
  // Sécurité (audit 2026-12, M3) : un ancien logo SVG ouvert directement ne
  // peut exécuter aucun script ni charger de ressource.
  res.set("Content-Security-Policy", "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
  res.set("X-Content-Type-Options", "nosniff");
  return res.sendFile(filePath, (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
});

export { BONUS_THRESHOLD_FCFA, BONUS_AMOUNT_FCFA, isEligibleForBonus };

export default router;
