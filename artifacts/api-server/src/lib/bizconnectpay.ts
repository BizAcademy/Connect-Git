import crypto from "node:crypto";
import type { CountryEntry } from "./afribapay";

const API = "https://api.bizconnectpay.com/api/v1";
const AUTH = "https://account.bizconnectpay.com/api/v1/auth/application/token";
let token: { value: string; until: number } | undefined;
let tokenPromise: Promise<string> | undefined;
const clientId = () => process.env.BIZCONNECTPAY_CLIENT_ID || process.env.CLIENT_ID;
const clientSecret = () => process.env.BIZCONNECTPAY_CLIENT_SECRET || process.env.CLIENT_SECRET;
export const bizConfigured = () => Boolean(clientId() && clientSecret());
export class BizError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
async function getToken(): Promise<string> {
  if (token && token.until > Date.now()) return token.value;
  if (tokenPromise) return tokenPromise;
  tokenPromise = (async () => {
    if (!bizConfigured()) throw new BizError(503, "BizConnectPay n’est pas configuré");
    const response = await fetch(AUTH, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ client_id: clientId(), client_secret: clientSecret() }),
      signal: AbortSignal.timeout(20_000),
    });
    const body = await response.json() as { success?: boolean; data?: { access_token?: string; expires_in?: number; environment?: string } };
    const data = body.data;
    if (!response.ok || body.success !== true || typeof data?.access_token !== "string"
      || data.environment !== (process.env.BIZCONNECTPAY_ENVIRONMENT || "LIVE")) {
      throw new BizError(503, "Authentification BizConnectPay indisponible");
    }
    token = { value: data.access_token, until: Date.now() + Math.max(0, Math.min(Number(data.expires_in) || 86400, 86400) - 60) * 1000 };
    return token.value;
  })();
  try { return await tokenPromise; } finally { tokenPromise = undefined; }
}
export async function bizRequest(path: string, body?: unknown, idempotencyKey?: string): Promise<any> {
  const access = await getToken();
  const response = await fetch(`${API}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Accept: "application/json", Authorization: `Bearer ${access}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(25_000),
  });
  if (response.status === 401) token = undefined;
  const payload = await response.json().catch(() => null) as { success?: boolean; data?: any } | null;
  if (!response.ok || payload?.success !== true || !payload.data) {
    // Do not expose raw upstream data (OTP, phone, credentials) in logs or errors.
    throw new BizError(response.status >= 400 ? response.status : 502, "La demande BizConnectPay n’a pas pu être confirmée");
  }
  return payload.data;
}
export function normalizeBizServices(services: unknown): CountryEntry[] {
  if (!Array.isArray(services)) throw new BizError(502, "Catalogue BizConnectPay invalide");
  const countries = new Map<string, CountryEntry>();
  for (const service of services) {
    if (service?.available !== true || service.operation !== "COLLECTION"
      || !["MOBILE_MONEY", "CARD"].includes(service.method_type)) continue;
    const code = service.country?.code, currency = service.currency?.code;
    if (typeof code !== "string" || typeof currency !== "string" || typeof service.payment_method !== "string") continue;
    // Never apply the legacy 1:1 fallback to a currency with no wallet conversion.
    if (!["XAF", "XOF", "CDF", "GNF", "GMD", "USD"].includes(currency)) continue;
    // Cards only use the explicitly documented hosted checkout. Never collect PAN/CVV.
    if (service.method_type === "CARD" && (code !== "XI" || currency !== "USD" || service.payment_method !== "card")) continue;
    const key = `${code}:${currency}`;
    let entry = countries.get(key);
    if (!entry) {
      entry = { code: key, name: code === "XI" ? "Carte Visa / Mastercard (USD)" : `${service.country.name || code} (${currency})`, currency, operators: [] };
      countries.set(key, entry);
    }
    const existing = entry.operators.find(op => op.code === service.payment_method);
    if (existing) { existing.otp_required ||= service.otp_required === true; continue; }
    entry.operators.push({ code: service.payment_method, name: service.method_type === "CARD" ? "Visa / Mastercard" : service.payment_method,
      currency, otp_required: service.otp_required === true });
  }
  return [...countries.values()];
}
export async function bizCountries(): Promise<CountryEntry[]> {
  return normalizeBizServices((await bizRequest("/services")).services);
}
export const bizStatus = (id: string) => bizRequest(`/payments/${encodeURIComponent(id)}`);
export function bizSignature(raw: string | undefined, timestamp: unknown, signature: unknown, secret: string | undefined): boolean {
  if (!secret || raw === undefined || typeof timestamp !== "string" || !/^\d+$/.test(timestamp)
    || typeof signature !== "string" || !/^v1=[a-f0-9]{64}$/.test(signature)
    || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = "v1=" + crypto.createHmac("sha256", secret).update(`${timestamp}.${raw}`).digest("hex");
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}
export function assertBizPayment(remote: any, local: {
  order_id?: string | null; transaction_id?: string | null; amount: number; currency?: string | null;
  country?: string | null; operator?: string | null; charge_amount?: number;
}): void {
  const expectedCountry = local.country?.split(":")[0];
  const expectedAmount = local.charge_amount ?? local.amount;
  if (!remote || typeof remote.id !== "string" || (local.transaction_id && remote.id !== local.transaction_id)
    || remote.metadata?.client_reference !== local.order_id || remote.operation !== "COLLECTION"
    || remote.country !== expectedCountry || remote.payment_method !== local.operator
    || remote.currency !== local.currency || !Number.isFinite(Number(remote.amount))
    || Number(remote.amount) !== expectedAmount
    || remote.environment !== (process.env.BIZCONNECTPAY_ENVIRONMENT || "LIVE")) {
    throw new BizError(502, "Réponse BizConnectPay incohérente avec ce dépôt");
  }
}
