import crypto from "node:crypto";
import { enqueueUserNotification, notificationsEnabled } from "./notification-outbox";
import { createDepositInvoiceAttachment } from "./deposit-invoice";
import type { RowDataPacket } from "mysql2/promise";
import { getMysqlPool } from "./mysql";
import { logger } from "./logger";

type Intent = {
  id: string; status: string; merchantReference?: string;
  requestedCurrencyType: string; currencyRequested: string; amountRequested: string;
  paymentResult?: string | null; irregularStatus?: string | null;
  paymentLink?: string; paymentUrl?: string;
};

export const CRYPTO_DEPOSIT_FEE_BPS = 150;
const RETRIEVE_SPACING_MS = 1_500;
let retrieveQueue: Promise<void> = Promise.resolve();
let nextRetrieveAt = 0;
let retrieveCooldownUntil = 0;

async function paceIntentRetrieval(): Promise<void> {
  let release!: () => void;
  const previous = retrieveQueue;
  retrieveQueue = new Promise<void>(resolve => { release = resolve; });
  await previous;
  try {
    const delay = Math.max(nextRetrieveAt, retrieveCooldownUntil) - Date.now();
    if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
    nextRetrieveAt = Date.now() + RETRIEVE_SPACING_MS;
  } finally {
    release();
  }
}

function noteRateLimit(response: Response): void {
  const retryAfter = response.headers.get("retry-after");
  const seconds = retryAfter == null ? NaN : Number(retryAfter);
  const milliseconds = Number.isFinite(seconds)
    ? seconds * 1_000
    : retryAfter ? Date.parse(retryAfter) - Date.now() : NaN;
  const delay = Number.isFinite(milliseconds) ? Math.min(Math.max(milliseconds, 0), 5 * 60_000) : 60_000;
  retrieveCooldownUntil = Math.max(retrieveCooldownUntil, Date.now() + delay);
}

export function quoteCryptoDeposit(amountMinor: number) {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new Error("Montant USD invalide");
  const feeMinor = Math.round(amountMinor * CRYPTO_DEPOSIT_FEE_BPS / 10_000);
  return { feeMinor, chargeMinor: amountMinor + feeMinor };
}

export function storedCryptoCharge(amountMinor: number, feeMinor: number, chargeMinor: number | null): number {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 || !Number.isSafeInteger(feeMinor) || feeMinor < 0 ||
      !Number.isSafeInteger(amountMinor + feeMinor) || (chargeMinor == null ? feeMinor !== 0 : chargeMinor !== amountMinor + feeMinor)) {
    throw new Error("Montants du paiement incohérents");
  }
  return chargeMinor ?? amountMinor;
}

export function parseUsdMinor(value: unknown): number | null {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, cents = ""] = value.split(".");
  const minor = Number(whole) * 100 + Number(cents.padEnd(2, "0"));
  return minor > 0 && Number.isSafeInteger(minor) ? minor : null;
}

function apiBase(): string {
  const key = process.env["IZIPAY_API_KEY"];
  if (!key || !/^sk_(test|live)_/.test(key)) throw new Error("Clé IziChange Pay non configurée");
  return key.startsWith("sk_test_") ? "https://api.sandbox-pay.izichange.com" : "https://api.pay.izichange.com";
}
async function api(path: string, init?: { method: string; body: unknown; idempotencyKey: string }): Promise<Intent> {
  const base = apiBase();
  const response = await fetch(`${base}/v1/payment-intents${path}`, {
    method: init?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${process.env["IZIPAY_API_KEY"]}`,
      ...(init ? { "Content-Type": "application/json", "Idempotency-Key": init.idempotencyKey } : {}),
    },
    body: init ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    if (response.status === 429 && !init) noteRateLimit(response);
    throw new Error(`IziChange Pay a répondu ${response.status}`);
  }
  const value: unknown = await response.json();
  if (!value || typeof value !== "object" || typeof (value as Intent).id !== "string") throw new Error("Réponse IziChange Pay invalide");
  return value as Intent;
}
export function createIntent(amountMinor: number, reference: string, returnUrl: string, email: string) {
  return api("", {
    method: "POST",
    idempotencyKey: reference,
    body: {
      requestedCurrencyType: "fiat", currencyRequested: "USD",
      amountRequested: `${Math.floor(amountMinor / 100)}.${String(amountMinor % 100).padStart(2, "0")}`,
      merchantReference: reference, idempotencyKey: reference,
      returnUrl, customerEmail: email, collectCustomerInformation: true,
      expiresInMinutes: 30, language: "fr",
    },
  });
}
export async function retrieveIntent(id: string) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error("Identifiant d'intention invalide");
  await paceIntentRetrieval();
  return api(`/${encodeURIComponent(id)}`);
}
export function verifyIzipayWebhook(raw: string | undefined, header: string | undefined): { event: string; data: { intentId: string }; stale: boolean } {
  const secret = process.env["IZIPAY_WEBHOOK_SECRET"];
  if (!secret || !raw || !header || !/^sha256=[0-9a-f]{64}$/i.test(header)) throw new Error("Signature absente");
  const expected = crypto.createHmac("sha256", secret).update(raw).digest();
  const actual = Buffer.from(header.slice(7), "hex");
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) throw new Error("Signature invalide");
  const body = JSON.parse(raw);
  if (!Number.isInteger(body.timestamp)) throw new Error("Webhook sans horodatage");
  if (typeof body.event !== "string" || typeof body.data?.intentId !== "string") throw new Error("Webhook invalide");
  // A provider retry can carry the original signed timestamp. Never perform
  // immediate work for a stale signed body; the durable scanner retrieves the
  // current provider state without relying on the old webhook payload.
  return { event: body.event, data: { intentId: body.data.intentId }, stale: Math.abs(Date.now() / 1000 - body.timestamp) > 300 };
}

export async function reconcileCryptoPayment(paymentId: string) {
  const db = getMysqlPool();
  const [rows] = await db.execute<RowDataPacket[]>("SELECT * FROM payments WHERE id=? AND provider='izipay'", [paymentId]);
  const payment = rows[0];
  if (!payment || !payment.provider_reference) throw new Error("Intention crypto introuvable");
  // Older pending deposits have no surcharge and a NULL charge_minor.
  const chargedMinor = storedCryptoCharge(Number(payment.amount_minor), Number(payment.fee_minor),
    payment.charge_minor == null ? null : Number(payment.charge_minor));
  const intent = await retrieveIntent(String(payment.provider_reference));
  if (intent.id !== payment.provider_reference || intent.merchantReference !== payment.order_id ||
      intent.currencyRequested !== "USD" || intent.requestedCurrencyType !== "fiat" ||
      parseUsdMinor(intent.amountRequested) !== chargedMinor) {
    throw new Error("Incohérence entre le paiement et l'intention IziChange Pay");
  }
  // An irregular payment may be manually encashed later. Never automatically grant
  // a fixed USD credit for a different amount, even if its status becomes completed.
  const irregular = intent.status === "irregular" ||
    (intent.paymentResult != null && intent.paymentResult !== "exact") ||
    (intent.irregularStatus != null && !["none", ""].includes(intent.irregularStatus));
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [locked] = await conn.execute<RowDataPacket[]>("SELECT * FROM payments WHERE id=? FOR UPDATE", [paymentId]);
    const row = locked[0];
    if (!row || row.provider !== "izipay" || row.provider_reference !== intent.id ||
        row.order_id !== payment.order_id || Number(row.amount_minor) !== Number(payment.amount_minor) ||
        Number(row.fee_minor) !== Number(payment.fee_minor) ||
        storedCryptoCharge(Number(row.amount_minor), Number(row.fee_minor),
          row.charge_minor == null ? null : Number(row.charge_minor)) !== chargedMinor) {
      throw new Error("Paiement modifié");
    }
    if (row.credited_at) { await conn.commit(); return "completed"; }
    if (irregular) {
      await conn.execute("UPDATE payments SET status='irregular' WHERE id=?", [paymentId]);
      await conn.commit(); return "irregular";
    }
    if (intent.status === "completed") {
      const [profiles] = await conn.execute<RowDataPacket[]>("SELECT balance_usd_minor,username FROM profiles WHERE user_id=? FOR UPDATE", [row.user_id]);
      if (!profiles[0]) throw new Error("Profil introuvable");
      const before = Number(profiles[0].balance_usd_minor), after = before + Number(row.amount_minor);
      await conn.execute("UPDATE profiles SET balance_usd_minor=? WHERE user_id=?", [after, row.user_id]);
      await conn.execute("INSERT INTO wallet_transactions (id,user_id,amount_minor,balance_after_minor,currency,type,reference_type,reference_id) VALUES (?,?,?,?, 'USD','deposit','payment',?)",
        [crypto.randomUUID(), row.user_id, row.amount_minor, after, paymentId]);
      await conn.execute("INSERT INTO balance_audit_log (user_id,previous_balance_minor,new_balance_minor,reason) VALUES (?,?,?,'crypto_usd_deposit')", [row.user_id, before, after]);
      await conn.execute("UPDATE payments SET status='completed',credited_at=NOW(),completed_at=NOW(),balance_before_minor=?,balance_after_minor=? WHERE id=?",
        [before, after, paymentId]);
      if (notificationsEnabled()) {
        const [accounts] = await conn.execute<RowDataPacket[]>(
          "SELECT email FROM users WHERE id=? FOR UPDATE", [row.user_id],
        );
        if (!accounts[0]?.email) throw new Error("Adresse e-mail du client introuvable");
        const amount = Number(row.amount_minor) / 100;
        const method = String(row.method || "crypto");
        const reference = String(row.reference || paymentId);
        const invoice = await createDepositInvoiceAttachment({
          id: paymentId,
          createdAt: row.created_at,
          customerName: profiles[0].username,
          customerEmail: String(accounts[0].email),
          method,
          reference,
          transactionId: row.transaction_id,
          orderId: row.order_id,
          depositedAmount: amount,
          depositedCurrency: "USD",
          creditedAmount: amount,
          creditedCurrency: "USD",
        });
        const formattedAmount = `${amount.toLocaleString("fr-FR", {
          minimumFractionDigits: 2, maximumFractionDigits: 2,
        })} USD`;
        await enqueueUserNotification(conn, row.user_id, `payment-confirmed-${paymentId}`, {
          subject: "Confirmation de dépôt — BUZZ BOOSTER",
          title: "Votre dépôt est confirmé",
          category: "Paiement",
          message: "Votre dépôt a été confirmé et votre portefeuille USD a été crédité.",
          details: {
            "Montant du dépôt": formattedAmount,
            "Montant crédité": formattedAmount,
            "Méthode": method,
            "Référence": reference,
          },
          note: "Votre facture de dépôt est jointe à cet e-mail au format PDF.",
          attachments: [invoice],
        });
      }
      await conn.commit(); return "completed";
    }
    const status = ["expired", "failed", "canceled", "cancelled"].includes(intent.status) ? intent.status : "pending";
    await conn.execute("UPDATE payments SET status=? WHERE id=?", [status, paymentId]);
    await conn.commit(); return status;
  } catch (err) { await conn.rollback(); throw err; } finally { conn.release(); }
}

export interface ManualCryptoCreditResult {
  ok: boolean; alreadyCredited?: boolean; amountUsd?: number; newBalanceUsd?: number | null;
  error?: string; status?: number;
}

/**
 * Sécurité (fonctionnalité 2026-12) : crédit USD d'un dépôt crypto décidé à la
 * main par un administrateur, sans attendre la confirmation du service de
 * paiement (cas d'un dépôt que l'admin a vérifié lui-même). Mêmes garanties que
 * le crédit automatique : verrou de ligne, crédit une seule fois (credited_at +
 * clé unique de wallet_transactions), journal du solde avec l'admin qui a agi,
 * et la contrainte « solde jamais négatif » reste respect\u00e9e (on ajoute).
 * Cette route est prot\u00e9g\u00e9e par le code d'action admin c\u00f4t\u00e9 route.
 */
export async function creditCryptoDepositManually(
  paymentId: string,
  actorUserId: string,
  amountUsdOverride?: number,
): Promise<ManualCryptoCreditResult> {
  const conn = await getMysqlPool().getConnection();
  try {
    await conn.beginTransaction();
    const [locked] = await conn.execute<RowDataPacket[]>("SELECT * FROM payments WHERE id=? FOR UPDATE", [paymentId]);
    const row = locked[0];
    if (!row) { await conn.rollback(); return { ok: false, error: "Paiement introuvable", status: 404 }; }
    if (row.provider !== "izipay") { await conn.rollback(); return { ok: false, error: "Ce dépôt n'est pas un dépôt crypto", status: 400 }; }
    if (row.credited_at) { await conn.commit(); return { ok: true, alreadyCredited: true, amountUsd: 0, newBalanceUsd: null }; }
    const requestedMinor = Number(row.amount_minor);
    if (!Number.isFinite(requestedMinor) || requestedMinor <= 0) { await conn.rollback(); return { ok: false, error: "Montant de dépôt invalide", status: 400 }; }
    // Sécurité (re-scan 2026-12-21) : sur un « écart de montant », le client a payé
    // un montant DIFFÉRENT de celui demandé. Créditer le montant demandé pouvait
    // donner plus que ce qui a été reçu. L'admin doit alors saisir le montant
    // réellement reçu (visible chez IziChange Pay), plafonné au montant demandé.
    let amountMinor = requestedMinor;
    if (amountUsdOverride !== undefined) {
      const m = Math.round(Number(amountUsdOverride) * 100);
      if (!Number.isFinite(m) || m <= 0 || m > requestedMinor) {
        await conn.rollback();
        return { ok: false, error: `Montant invalide : entre 0,01 et ${(requestedMinor / 100).toFixed(2)} USD`, status: 400 };
      }
      amountMinor = m;
    } else if (String(row.status) === "irregular") {
      await conn.rollback();
      return { ok: false, error: "Écart de montant : indiquez le montant réellement reçu avant de créditer", status: 400 };
    }
    const [profiles] = await conn.execute<RowDataPacket[]>("SELECT balance_usd_minor,username FROM profiles WHERE user_id=? FOR UPDATE", [row.user_id]);
    if (!profiles[0]) { await conn.rollback(); return { ok: false, error: "Profil introuvable", status: 404 }; }
    const before = Number(profiles[0].balance_usd_minor); const after = before + amountMinor;
    const [ins] = await conn.execute(
      "INSERT IGNORE INTO wallet_transactions (id,user_id,amount_minor,balance_after_minor,currency,type,reference_type,reference_id) VALUES (?,?,?,?, 'USD','deposit','payment',?)",
      [crypto.randomUUID(), row.user_id, amountMinor, after, paymentId],
    );
    if ((ins as { affectedRows?: number }).affectedRows === 0) { await conn.commit(); return { ok: true, alreadyCredited: true, amountUsd: 0, newBalanceUsd: null }; }
    await conn.execute("UPDATE profiles SET balance_usd_minor=? WHERE user_id=?", [after, row.user_id]);
    await conn.execute(
      "INSERT INTO balance_audit_log (user_id,previous_balance_minor,new_balance_minor,reason,actor_user_id) VALUES (?,?,?,'crypto_usd_deposit_manual',?)",
      [row.user_id, before, after, actorUserId],
    );
    await conn.execute(
      "UPDATE payments SET status='completed',credited_at=NOW(),completed_at=NOW(),balance_before_minor=?,balance_after_minor=? WHERE id=?",
      [before, after, paymentId],
    );
    if (notificationsEnabled()) {
      const [accounts] = await conn.execute<RowDataPacket[]>("SELECT email FROM users WHERE id=? FOR UPDATE", [row.user_id]);
      if (!accounts[0]?.email) throw new Error("Adresse e-mail du client introuvable");
      const amount = amountMinor / 100;
      const method = String(row.method || "crypto");
      const reference = String(row.provider_reference || paymentId);
      const invoice = await createDepositInvoiceAttachment({
        id: paymentId, createdAt: row.created_at, customerName: profiles[0].username,
        customerEmail: String(accounts[0].email), method, reference,
        transactionId: row.transaction_id, orderId: row.order_id,
        depositedAmount: amount, depositedCurrency: "USD", creditedAmount: amount, creditedCurrency: "USD",
      });
      const formatted = `${amount.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`;
      await enqueueUserNotification(conn, row.user_id, `payment-confirmed-${paymentId}`, {
        subject: "Confirmation de dépôt — BUZZ BOOSTER",
        title: "Votre dépôt est confirmé",
        category: "Paiement",
        message: "Votre dépôt a été confirmé et votre portefeuille USD a été crédité.",
        details: { "Montant du dépôt": formatted, "Montant crédité": formatted, "Méthode": method, "Référence": reference },
        note: "Votre facture de dépôt est jointe à cet e-mail au format PDF.",
        attachments: [invoice],
      });
    }
    await conn.commit();
    return { ok: true, alreadyCredited: false, amountUsd: amountMinor / 100, newBalanceUsd: after / 100 };
  } catch (err) {
    await conn.rollback(); logger.error({ err, paymentId }, "manual crypto credit failed");
    return { ok: false, error: "Crédit du solde USD échoué (réessayez)", status: 500 };
  } finally { conn.release(); }
}

/** Marque un dépôt crypto comme échec/rejeté, seulement s'il n'a pas déjà été crédité. */
export async function rejectCryptoDeposit(paymentId: string, status: "failed" | "rejected"): Promise<{ ok: boolean; error?: string; status?: number }> {
  const [result] = await getMysqlPool().execute(
    "UPDATE payments SET status=? WHERE id=? AND provider='izipay' AND credited_at IS NULL",
    [status, paymentId],
  );
  if ((result as { affectedRows?: number }).affectedRows) return { ok: true };
  const [rows] = await getMysqlPool().execute<RowDataPacket[]>("SELECT credited_at FROM payments WHERE id=? AND provider='izipay'", [paymentId]);
  if (!rows[0]) return { ok: false, error: "Dépôt crypto introuvable", status: 404 };
  return { ok: false, error: "Ce dépôt a déjà été crédité — un remboursement manuel est nécessaire.", status: 409 };
}