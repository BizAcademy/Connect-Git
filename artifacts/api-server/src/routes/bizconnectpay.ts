import { Router, type Request, type Response, type RequestHandler } from "express";
import type { RowDataPacket } from "mysql2/promise";
import { requireUser, requireAdmin, type AuthedRequest } from "../lib/auth";
import { depositGateway } from "../lib/deposit-gateway";
import { bizConfigured, bizCountries, bizRequest, bizStatus, bizSignature, assertBizPayment, BizError } from "../lib/bizconnectpay";
import { createPayment, fetchPaymentByOrderId, fetchPayment, markPaymentStatus } from "../lib/deposits";
import { reconcileBizPayment } from "../lib/bizconnectpay-deposits";
import { getMysqlPool } from "../lib/mysql";
import { logger } from "../lib/logger";

const router = Router();
const adminSameOrigin: RequestHandler = (req, res, next) => {
  const origin = req.get("origin");
  if (origin !== `${req.protocol}://${req.get("host")}` || req.get("sec-fetch-site") === "cross-site") {
    return res.status(403).json({ error: "Origine non autorisée" });
  }
  if (!req.is("application/json")) return res.status(415).json({ error: "Format JSON requis" });
  return next();
};
export function bizError(err: unknown, res: Response) {
  logger.warn({ event: "BIZCONNECTPAY_UNAVAILABLE" }, "BizConnectPay request could not be confirmed");
  // Toujours 503 : Cloudflare remplace les 502 de l'origine par sa page HTML,
  // ce qui masquait ce message d'erreur au client.
  return res.status(503)
    .json({ error: err instanceof BizError ? err.message : "Vérification BizConnectPay temporairement indisponible. Ne relancez pas le dépôt." });
}
router.get("/admin/deposit-gateway", requireUser, requireAdmin, async (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ gateway: await depositGateway(), bizconnectpay_configured: bizConfigured() && Boolean(process.env.BIZCONNECTPAY_WEBHOOK_SECRET),
    webhook_path: "/api/payments/bizconnectpay/webhook" });
});
router.put("/admin/deposit-gateway", requireUser, requireAdmin, adminSameOrigin, async (req: AuthedRequest, res) => {
  const gateway = req.body?.gateway;
  if (!["afribapay", "bizconnectpay"].includes(gateway)) return res.status(400).json({ error: "Agrégateur invalide" });
  if (gateway === "bizconnectpay" && (!bizConfigured() || !process.env.BIZCONNECTPAY_WEBHOOK_SECRET)) {
    return res.status(409).json({ error: "Configurez les identifiants serveur et le secret webhook BizConnectPay avant activation." });
  }
  if (gateway === "bizconnectpay") {
    try {
      if (!(await bizCountries()).length) return res.status(409).json({ error: "Aucun moyen Mobile Money ou carte disponible." });
    } catch (err) { return bizError(err, res); }
  }
  await getMysqlPool().execute(
    "INSERT INTO settings (`key`,`value`,updated_by) VALUES ('deposit_gateway',?,?) ON DUPLICATE KEY UPDATE `value`=VALUES(`value`),updated_by=VALUES(updated_by)",
    [gateway, req.userId!],
  );
  return res.json({ gateway });
});

export async function initiateBiz(req: AuthedRequest, res: Response) {
  const amount = Number(req.body?.amount), country = String(req.body?.country || ""), operator = String(req.body?.operator || "");
  const phone = String(req.body?.phone_number || "").replace(/\s/g, "");
  const requestId = req.body?.checkout_request_id;
  if (typeof requestId !== "string" || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(requestId)) {
    return res.status(400).json({ error: "Référence de tentative manquante. Rechargez le formulaire." });
  }
  const otp = typeof req.body?.otp_code === "string" ? req.body.otp_code.trim() : "";
  let currency: string, otpRequired: boolean;
  try {
    const countries = await bizCountries();
    const entry = countries.find(c => c.code === country);
    const method = entry?.operators.find(o => o.code === operator);
    if (!entry || !method) return res.status(409).json({ error: "Moyen indisponible ou agrégateur modifié. Rechargez la liste des pays." });
    currency = method.currency!;
    otpRequired = method.otp_required;
  } catch (err) { return bizError(err, res); }
  const minimum = currency === "USD" ? 1 : 500;
  if (!Number.isFinite(amount) || amount < minimum || amount > (currency === "USD" ? 10000 : 10_000_000) || Math.abs(Math.round(amount * 100) - amount * 100) > 0.000001
    || !/^\+?\d{7,15}$/.test(phone)) return res.status(400).json({ error: `Montant (minimum ${minimum} ${currency}) ou téléphone invalide` });
  if (operator === "card" && !/^\+[1-9]\d{6,14}$/.test(phone)) {
    return res.status(400).json({ error: "Pour la carte, saisissez le téléphone au format international, avec + et l’indicatif pays." });
  }
  if (otpRequired && (!otp || otp.length > 32)) return res.status(400).json({ error: "Saisissez le code OTP de paiement fourni par votre opérateur (32 caractères maximum)." });
  const publicUrl = process.env.PUBLIC_API_URL;
  if (!publicUrl || !/^https:\/\//.test(publicUrl) || !process.env.BIZCONNECTPAY_WEBHOOK_SECRET) {
    return res.status(503).json({ error: "Configuration serveur du paiement incomplète" });
  }
  // Re-check the persisted selection immediately before creating a financial operation.
  if (await depositGateway() !== "bizconnectpay") return res.status(409).json({ error: "L’agrégateur a changé. Rechargez la page." });
  const fee = currency === "USD" ? Math.ceil(amount * 2) / 100 : Math.ceil(amount * 0.02);
  const charged = Math.round((amount + fee) * 100) / 100;
  const orderId = `BB-${req.userId!}-${requestId}`;
  const existing = await fetchPaymentByOrderId(orderId);
  if (existing) {
    if (existing.user_id !== req.userId || existing.provider !== "bizconnectpay" || existing.amount !== amount
      || existing.country !== country || existing.operator !== operator || existing.phone_number !== phone) {
      return res.status(409).json({ error: "Cette référence appartient à une autre tentative. Rechargez le formulaire." });
    }
    return res.json({ ok: true, order_id: orderId, payment_id: existing.id, transaction_id: existing.transaction_id, status: "UNKNOWN",
      message: "Cette tentative existe déjà. Vérifiez son statut ; ne relancez pas le paiement." });
  }
  let id: string;
  try {
    id = await createPayment({ userId: req.userId!, provider: "bizconnectpay", amount, feeAmount: fee, chargeAmount: charged,
      orderId, country, operator, phoneNumber: phone, currency });
  } catch (err) {
    // A concurrent replay can only win the unique order_id insert once.
    if ((err as { code?: string }).code === "ER_DUP_ENTRY") {
      const saved = await fetchPaymentByOrderId(orderId);
      if (saved && saved.user_id === req.userId) return res.status(202).json({ ok: true, order_id: orderId, payment_id: saved.id, status: "UNKNOWN",
        message: "Tentative déjà enregistrée. Vérifiez son statut." });
    }
    throw err;
  }
  const returnUrl = new URL("/dashboard/deposit", publicUrl);
  returnUrl.searchParams.set("payment", orderId);
  try {
    const remote = await bizRequest("/payments", {
      amount: charged.toFixed(2), currency, country: country.split(":")[0], operation: "COLLECTION", payment_method: operator,
      payer: { phone_number: phone, lang: "fr", return_url: returnUrl.href, ...(otpRequired ? { otp_code: otp } : {}) },
      description: `Dépôt Buzz Booster ${orderId}`, metadata: { client_reference: orderId },
    }, orderId);
    const local = (await fetchPayment(id))!;
    // Verify identity, amount, currency and metadata even before storing an upstream ID.
    assertBizPayment(remote, local);
    await getMysqlPool().execute(
      "UPDATE payments SET transaction_id=COALESCE(transaction_id,?),provider_reference=COALESCE(provider_reference,?),reference=COALESCE(reference,?) WHERE id=? AND provider='bizconnectpay'",
      [remote.id, remote.reference ?? null, remote.reference ?? null, id],
    );
    const failed = ["FAILED", "CANCELLED", "EXPIRED"].includes(remote.status);
    if (failed) await markPaymentStatus(id, "failed");
    let redirect: string | undefined;
    if (remote.redirect_url) {
      const url = new URL(remote.redirect_url);
      if (url.protocol !== "https:" || url.username || url.password) throw new Error("Invalid checkout URL");
      redirect = url.href;
    }
    return res.json({ ok: true, order_id: orderId, payment_id: id, transaction_id: remote.id,
      status: failed ? "FAILED" : remote.status,
      payment_redirect_url: redirect, credit_amount: amount, fee_amount: fee, charge_amount: charged,
      message: redirect ? "Ouvrez la page sécurisée pour terminer le paiement." : "Suivez les instructions de votre opérateur. Le dépôt reste suivi avec cette référence." });
  } catch (err) {
    const rejected = err instanceof BizError && [400, 401, 403, 404, 422].includes(err.status);
    if (rejected) {
      await markPaymentStatus(id, "failed");
      return res.status(400).json({ error: "Paiement refusé. Vérifiez les informations et, si nécessaire, obtenez un nouveau code OTP." });
    }
    // An uncertain response must never invite an automatic replacement charge.
    return res.status(202).json({ ok: true, order_id: orderId, payment_id: id, status: "UNKNOWN",
      message: "Dépôt enregistré, résultat en cours de vérification. Ne lancez pas un second paiement." });
  }
}

router.post("/payments/bizconnectpay/webhook", async (req: Request & { rawBody?: string }, res) => {
  if (!process.env.BIZCONNECTPAY_WEBHOOK_SECRET) return res.sendStatus(503);
  if (!bizSignature(req.rawBody, req.headers["x-bizconnectpay-timestamp"], req.headers["x-bizconnectpay-signature"], process.env.BIZCONNECTPAY_WEBHOOK_SECRET)) return res.sendStatus(401);
  const body = req.body;
  if (typeof body?.id !== "string" || body.id.length > 100 || req.headers["x-bizconnectpay-event-id"] !== body.id
    || req.headers["x-bizconnectpay-event"] !== body.type) return res.sendStatus(400);
  if (!["bizconnectpay.transaction.completed.v1", "bizconnectpay.transaction.failed.v1"].includes(body.type)) return res.json({ received: true });
  if (typeof body.data?.payment_intent_id !== "string" || !/^[\da-f-]{36}$/i.test(body.data.payment_intent_id)
    || body.data.operation !== "COLLECTION") return res.sendStatus(400);
  try {
    const [events] = await getMysqlPool().execute<RowDataPacket[]>("SELECT event_id FROM bizconnectpay_webhook_events WHERE event_id=?", [body.id]);
    if (events.length) return res.json({ received: true });
    // Trust neither the callback amount nor its reported success: re-read the intent.
    const remote = await bizStatus(body.data.payment_intent_id);
    const local = typeof remote.metadata?.client_reference === "string" ? await fetchPaymentByOrderId(remote.metadata.client_reference) : null;
    if (!local || local.provider !== "bizconnectpay" || remote.id !== body.data.payment_intent_id
      || body.data.currency !== remote.currency || Number(body.data.amount) !== Number(remote.amount)
      || body.data.environment !== remote.environment
      || body.data.status !== remote.status
      || (body.type.endsWith("completed.v1") ? remote.status !== "COMPLETED" : remote.status !== "FAILED")) return res.sendStatus(409);
    await reconcileBizPayment(local, remote);
    // Store only after successful business processing. Retries and concurrent callbacks
    // are additionally protected by the payment row lock and unique wallet movement.
    await getMysqlPool().execute("INSERT IGNORE INTO bizconnectpay_webhook_events (event_id,payment_id) VALUES (?,?)", [body.id, local.id]);
    return res.json({ received: true });
  } catch {
    logger.warn({ event: "BIZCONNECTPAY_WEBHOOK_RETRY" }, "Webhook processing deferred");
    return res.sendStatus(503);
  }
});
export default router;
