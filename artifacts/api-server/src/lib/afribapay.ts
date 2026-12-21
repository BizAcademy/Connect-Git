import crypto from "node:crypto";
import type { RowDataPacket } from "mysql2/promise";
import { Agent } from "undici";
import { logger } from "./logger";
import { getMysqlPool } from "./mysql";
import {
  isOperatorAvailabilityError,
  isOperatorUnavailable,
  isUserSideError,
  markOperatorFailure,
  markOperatorOk,
} from "./operator-health";

const API_USER = process.env["AFRIBAPAY_API_USER"] ?? "";
const API_KEY = process.env["AFRIBAPAY_API_KEY"] ?? "";
const MERCHANT_KEY = process.env["AFRIBAPAY_MERCHANT_KEY"] ?? "";
const API_BASE = (process.env["AFRIBAPAY_API_BASE"] || "https://api.afribapay.com").replace(/\/+$/, "");

const EXCLUDED_COUNTRIES = new Set<string>([]);

export class AfribapayNotConfiguredError extends Error {
  constructor() {
    super("Service de paiement non configuré");
    this.name = "AfribapayNotConfiguredError";
  }
}

export class AfribapayApiError extends Error {
  status: number;
  payload: unknown;
  constructor(status: number, payload: unknown, message?: string) {
    super(message || `Erreur de paiement HTTP ${status}`);
    this.status = status;
    this.payload = payload;
  }
}

export function isAfribapayConfigured(): boolean {
  return Boolean(API_USER && API_KEY && MERCHANT_KEY);
}

function ensureConfigured(): void {
  if (!isAfribapayConfigured()) throw new AfribapayNotConfiguredError();
}

export function isCountryExcluded(code: string | undefined | null): boolean {
  if (!code) return false;
  return EXCLUDED_COUNTRIES.has(String(code).toUpperCase());
}

// ---------------------------------------------------------------------------
// Token cache (Bearer)
// ---------------------------------------------------------------------------
interface TokenEntry {
  token: string;
  expiresAt: number; // epoch ms
}
let cachedToken: TokenEntry | null = null;
// Single in-flight promise shared across all concurrent callers (prevents token flood)
let tokenInflight: Promise<TokenEntry> | null = null;
// After a 401/auth failure, back off for this long before retrying
let tokenBackoffUntil = 0;
const TOKEN_BACKOFF_MS = 20_000; // 20 s cooldown after auth failure

// Délai maximal pour TOUT appel réseau vers AfribaPay. Sans lui, un AfribaPay
// lent ou injoignable depuis le serveur bloquait la requête jusqu'au 502 de
// Cloudflare, et figeait les promesses « inflight » partagées (token/pays), ce
// qui cassait /payments/countries pour tout le monde jusqu'au redémarrage.
const AFRIBAPAY_TIMEOUT_MS = 12_000;

// AfribaPay filtre les appels par adresse IP (liste blanche). Le serveur est en
// double pile IPv4/IPv6 et api.afribapay.com publie des adresses IPv6 : les
// appels partaient donc en IPv6 (2a01:…), adresse absente de la liste blanche,
// et AfribaPay refusait le jeton. On force l'IPv4 — l'adresse inscrite chez
// AfribaPay — pour CES appels uniquement ; BizConnectPay et les autres services
// gardent leur comportement réseau actuel.
const afribapayIpv4Agent = new Agent({
  connect: { family: 4, autoSelectFamily: false } as unknown as Agent.Options["connect"],
});

async function afribapayFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AFRIBAPAY_TIMEOUT_MS);
  try {
    // fetch intégré à Node (undici 6.x) + agent IPv4 passé en `dispatcher` :
    // même comportement réseau, et les tests peuvent toujours remplacer
    // globalThis.fetch pour simuler AfribaPay.
    return await globalThis.fetch(url, {
      ...init,
      signal: controller.signal,
      dispatcher: afribapayIpv4Agent,
    } as RequestInit);
  } catch (err) {
    if ((err as { name?: string } | null)?.name === "AbortError") {
      throw new AfribapayApiError(504, null, "Le service de paiement met trop de temps à répondre");
    }
    throw new AfribapayApiError(502, null, "Service de paiement momentanément injoignable");
  } finally {
    clearTimeout(timer);
  }
}

async function fetchNewToken(): Promise<TokenEntry> {
  ensureConfigured();
  const basic = Buffer.from(`${API_USER}:${API_KEY}`).toString("base64");
  const r = await afribapayFetch(`${API_BASE}/v1/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/json",
    },
  });
  let body: any = null;
  try { body = await r.json(); } catch { /* ignore */ }
  if (!r.ok) {
    logger.error({ status: r.status }, "AfribaPay token fetch failed");
    // Activate backoff so concurrent/subsequent callers don't immediately retry
    tokenBackoffUntil = Date.now() + TOKEN_BACKOFF_MS;
    throw new AfribapayApiError(r.status, body, "Échec récupération du jeton de paiement");
  }
  const token = body?.access_token || body?.token || body?.data?.access_token;
  const expiresIn = Number(body?.expires_in || body?.data?.expires_in || 90000);
  if (!token) {
    throw new AfribapayApiError(500, body, "Jeton de paiement introuvable dans la réponse");
  }
  // Renew 60s before actual expiry
  return { token, expiresAt: Date.now() + Math.max(30, expiresIn - 60) * 1000 };
}

async function getToken(): Promise<string> {
  // Valid cached token
  if (cachedToken && cachedToken.expiresAt > Date.now()) {
    return cachedToken.token;
  }
  // Back off after a recent failure — don't hammer AfribaPay
  if (Date.now() < tokenBackoffUntil) {
    const waitSec = Math.ceil((tokenBackoffUntil - Date.now()) / 1000);
    throw new AfribapayApiError(503, null, `Authentification de paiement en attente (${waitSec}s)`);
  }
  // Share a single inflight request among all concurrent callers
  if (tokenInflight) return tokenInflight.then((e) => e.token);
  tokenInflight = fetchNewToken()
    .then((entry) => { cachedToken = entry; return entry; })
    .finally(() => { tokenInflight = null; });
  return tokenInflight.then((e) => e.token);
}

/**
 * Clear all cached token state and backoff.
 * Call this after manually confirming credentials are valid to force a fresh token fetch.
 */
export function resetTokenState(): void {
  cachedToken = null;
  tokenInflight = null;
  tokenBackoffUntil = 0;
  logger.info("AfribaPay token state reset — next request will fetch a fresh token");
}

/** Returns current token backoff state (for diagnostics). */
export function getTokenDiagnostics(): { hasToken: boolean; tokenExpiresAt: number | null; backoffUntil: number; backoffActive: boolean } {
  return {
    hasToken: cachedToken !== null && cachedToken.expiresAt > Date.now(),
    tokenExpiresAt: cachedToken?.expiresAt ?? null,
    backoffUntil: tokenBackoffUntil,
    backoffActive: Date.now() < tokenBackoffUntil,
  };
}

async function authedFetch(path: string, init: RequestInit = {}): Promise<any> {
  ensureConfigured();
  const token = await getToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    Accept: "application/json",
    ...((init.headers as Record<string, string>) || {}),
  };
  const r = await afribapayFetch(`${API_BASE}${path}`, { ...init, headers });
  let body: any = null;
  const text = await r.text();
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }

  // Token might have been revoked — try once more with a fresh token.
  if (r.status === 401 && cachedToken) {
    cachedToken = null;
    const token2 = await getToken();
    headers.Authorization = `Bearer ${token2}`;
    const r2 = await afribapayFetch(`${API_BASE}${path}`, { ...init, headers });
    const text2 = await r2.text();
    let body2: any = null;
    try { body2 = text2 ? JSON.parse(text2) : null; } catch { body2 = text2; }
    if (!r2.ok) throw new AfribapayApiError(r2.status, body2);
    return body2;
  }

  if (!r.ok) throw new AfribapayApiError(r.status, body);
  return body;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface CountryOperator {
  code: string;          // operator code, e.g. "orange-ci"
  name: string;          // display name
  otp_required: boolean;
  currency?: string;
  ussd_code?: string;
}
export interface CountryEntry {
  code: string;          // ISO2, e.g. "CI"
  name: string;
  prefix?: string;       // dial prefix, e.g. "+225"
  currency?: string;
  operators: CountryOperator[];
}

// ---------------------------------------------------------------------------
// Countries cache — AfribaPay's /v1/countries reflects live operator
// availability (an operator that goes offline disappears or gets a
// status/enabled=false flag). We cache for a short window so a recovered
// operator reappears in the UI within ~1 minute, but high traffic doesn't
// hammer their API.
// ---------------------------------------------------------------------------
const COUNTRIES_TTL_MS = 60_000;
let countriesCache: { value: CountryEntry[]; expiresAt: number } | null = null;
let countriesInflight: Promise<CountryEntry[]> | null = null;

export function bustCountriesCache(): void {
  countriesCache = null;
  countriesInflight = null;
}

/**
 * Decide if an operator advertised by AfribaPay is currently usable.
 * AfribaPay uses several flag names depending on the endpoint version:
 *   - `enabled` / `active` / `available` (boolean or 0/1/"1")
 *   - `status` ("active", "online", "available", "down", "disabled", ...)
 * When NO flag is present, default to AVAILABLE (preserves historical
 * behaviour — the operator wouldn't be in the response otherwise).
 */
function isOperatorAvailable(op: any): boolean {
  const truthy = (v: unknown) => v === true || v === 1 || v === "1" || v === "true";
  const falsy = (v: unknown) => v === false || v === 0 || v === "0" || v === "false";

  if (op == null) return false;

  // Explicit positive flags win.
  if (op.enabled !== undefined && falsy(op.enabled)) return false;
  if (op.active !== undefined && falsy(op.active)) return false;
  if (op.available !== undefined && falsy(op.available)) return false;
  if (op.is_active !== undefined && falsy(op.is_active)) return false;
  if (op.is_enabled !== undefined && falsy(op.is_enabled)) return false;
  if (op.payin !== undefined && (falsy(op.payin) || String(op.payin).toLowerCase() === "no")) return false;
  // Boolean truthy short-circuits (in case other fields are missing)
  if (truthy(op.enabled) || truthy(op.active) || truthy(op.available)) return true;

  const status = String(op.status ?? op.state ?? "").toLowerCase().trim();
  if (status) {
    const okStates = new Set(["active", "available", "online", "up", "enabled", "operational", "ok"]);
    const koStates = new Set([
      "inactive", "unavailable", "offline", "down", "disabled",
      "suspended", "maintenance", "closed", "ko",
    ]);
    if (koStates.has(status)) return false;
    if (okStates.has(status)) return true;
    // Unknown status string → don't hide the operator (fail-open).
  }

  return true;
}

// Instantané persistant (table settings) de la dernière liste pays/opérateurs
// obtenue avec succès. Sert de repli quand AfribaPay est momentanément
// injoignable : les moyens de paiement restent affichés à partir de la dernière
// liste connue au lieu d'un écran en erreur. Survit aux redémarrages (contrairement
// au cache mémoire, qui était vidé à chaque déploiement).
const COUNTRIES_SNAPSHOT_KEY = "afribapay_countries_snapshot";
async function loadCountriesSnapshot(): Promise<CountryEntry[] | null> {
  try {
    const [rows] = await getMysqlPool().execute<RowDataPacket[]>(
      "SELECT `value` FROM settings WHERE `key`=? LIMIT 1",
      [COUNTRIES_SNAPSHOT_KEY],
    );
    const raw = rows[0]?.value;
    if (!raw) return null;
    const parsed = JSON.parse(String(raw));
    return Array.isArray(parsed) && parsed.length ? (parsed as CountryEntry[]) : null;
  } catch {
    return null;
  }
}
async function saveCountriesSnapshot(value: CountryEntry[]): Promise<void> {
  if (!value.length) return;
  try {
    await getMysqlPool().execute(
      "INSERT INTO settings (`key`,`value`) VALUES (?,?) ON DUPLICATE KEY UPDATE `value`=VALUES(`value`)",
      [COUNTRIES_SNAPSHOT_KEY, JSON.stringify(value)],
    );
  } catch (err) {
    logger.warn({ err }, "AfribaPay: échec de sauvegarde de l'instantané pays");
  }
}

export async function listCountries(forceRefresh = false): Promise<CountryEntry[]> {
  // Cache hit
  if (!forceRefresh && countriesCache && countriesCache.expiresAt > Date.now()) {
    return countriesCache.value;
  }
  // Coalesce concurrent requests
  if (!forceRefresh && countriesInflight) return countriesInflight;

  const run = (async (): Promise<CountryEntry[]> => {
    try {
      const value = await fetchCountriesFresh();
      countriesCache = { value, expiresAt: Date.now() + COUNTRIES_TTL_MS };
      void saveCountriesSnapshot(value);
      return value;
    } catch (err) {
      // AfribaPay injoignable/lent : plutôt que de casser le dépôt, on ressert la
      // dernière liste connue — cache mémoire expiré, sinon instantané en base.
      if (countriesCache && countriesCache.value.length) {
        logger.warn({ err }, "AfribaPay pays: échec du rafraîchissement, repli sur cache mémoire");
        return countriesCache.value;
      }
      const snapshot = await loadCountriesSnapshot();
      if (snapshot && snapshot.length) {
        logger.warn({ err }, "AfribaPay pays: échec du rafraîchissement, repli sur instantané en base");
        // Réamorce un cache court pour ne pas re-solliciter AfribaPay à chaque requête.
        countriesCache = { value: snapshot, expiresAt: Date.now() + COUNTRIES_TTL_MS };
        return snapshot;
      }
      throw err;
    }
  })();
  // Keep the inflight reference on the original promise so concurrent callers
  // receive the same promise and can catch rejections themselves.
  // The .finally() cleanup runs on its own chain; .catch(() => {}) prevents
  // an unhandledRejection when AfribaPay is not configured.
  countriesInflight = run;
  run.finally(() => { countriesInflight = null; }).catch(() => {});
  return run;
}

async function fetchCountriesFresh(): Promise<CountryEntry[]> {
  const data = await authedFetch("/v1/countries", { method: "GET" });
  return normalizeCountries(data);
}

/** Merge documented new PAYIN methods, without overriding explicit outages. */
export function normalizeCountries(data: any): CountryEntry[] {
  // Normalize to a flat array of raw country rows regardless of API shape:
  //   • array:  [{country_code, operators, ...}, ...]          (production)
  //   • object: {BF: {country_code, currencies: {XOF: {operators}}, ...}, ...} (sandbox)
  //   • {data: <one of the above>}                             (both envs)
  const inner = data?.data ?? data;
  let rows: any[];
  if (Array.isArray(inner)) {
    rows = inner;
  } else if (inner && typeof inner === "object") {
    // sandbox: keys are ISO-2 country codes, values are country objects
    rows = Object.entries(inner).map(([code, row]) =>
      row && typeof row === "object" ? { country_code: code, ...row } : row);
  } else {
    rows = [];
  }

  const normalized: CountryEntry[] = rows.filter(isOperatorAvailable).map((row: any) => {
    const code = String(row.code || row.country_code || row.iso2 || "").toUpperCase();

    // Operators may live directly on row.operators OR nested inside row.currencies.<CUR>.operators
    let ops: any[] = [];
    if (Array.isArray(row.operators)) {
      ops = row.operators;
    } else if (row.currencies && typeof row.currencies === "object") {
      // Pick first currency's operators (sandbox structure)
      const firstCur = Object.values(row.currencies)[0] as any;
      ops = Array.isArray(firstCur?.operators) ? firstCur.operators : [];
    } else if (Array.isArray(row.providers)) {
      ops = row.providers;
    } else if (row.operators && typeof row.operators === "object") {
      ops = Object.entries(row.operators).map(([operator_code, op]) => ({ operator_code, ...(op as object) }));
    }

    // Derive currency
    let currency: string | undefined;
    if (row.currency) {
      currency = String(row.currency);
    } else if (row.currencies && typeof row.currencies === "object") {
      currency = Object.keys(row.currencies)[0];
    }

    // Codes are those documented in PAYIN Djamo, PAYMENT METHODS and
    // PAYIN with Wallet OTP (not the inconsistent wallet label in its response).
    const additions: Record<string, CountryOperator[]> = {
      CI: [{ code: "djamo", name: "Djamo", otp_required: false, currency: "XOF" }],
      BF: [
        { code: "wave", name: "Wave Money", otp_required: false, currency: "XOF" },
        { code: "wligdicash", name: "Wallet LigdiCash", otp_required: true, currency: "XOF" },
      ],
    };
    const advertised = new Set(ops.map((op) =>
      String(op.code || op.operator_code || op.id || op.name || "").toLowerCase()));
    for (const op of additions[code] || []) {
      // An advertised disabled entry must stay disabled. Never replace it.
      const walletAlias = op.code === "wligdicash"
        && [...advertised].some((value) => /ligdicash/.test(value));
      if (!advertised.has(op.code) && !walletAlias) ops.push(op);
    }

    return {
      code,
      name: String(row.name || row.country_name || code),
      prefix: String(row.prefix || row.dial_code || row.phone_prefix || "").replace(/^0+/, "") || undefined,
      currency,
      operators: ops
        .filter((op: any) => isOperatorAvailable(op))
        .map((op: any) => ({
          code: String(op.code || op.operator_code || op.id || op.name || ""),
          name: String(op.name || op.operator_name || op.display_name || op.code || ""),
          otp_required: Boolean(
            op.otp_required === true || op.otp_required === 1 || op.otp_required === "1",
          ),
          currency,
          ussd_code: typeof op.ussd_code === "string" ? op.ussd_code : undefined,
        }))
        .filter((op) => op.code),
    };
  }).filter((c) => c.code && c.operators.length > 0);

  return normalized;
}

export async function listAllowedCountries(forceRefresh = false): Promise<CountryEntry[]> {
  const all = await listCountries(forceRefresh);
  return all
    .filter((c) => !isCountryExcluded(c.code))
    .map((c) => ({
      ...c,
      // Filtre dynamique : opérateurs marqués "en panne" via le circuit
      // breaker (échecs récents de payin) sont masqués jusqu'à expiration
      // du cooldown.
      operators: c.operators.filter((op) => !isOperatorUnavailable(c.code, op.code)),
    }))
    .filter((c) => c.operators.length > 0);
}

export async function getBalance(): Promise<unknown> {
  return authedFetch("/v1/balance", { method: "GET" });
}

export interface PayinParams {
  operator: string;
  country: string;
  phone_number: string;
  amount: number;
  currency: string;
  order_id: string;
  notify_url: string;
  otp_code?: string;
  return_url?: string;
  cancel_url?: string;
}
export interface PayinResponse {
  transaction_id?: string;
  order_id?: string;
  status?: string;
  message?: string;
  /** Checkout URL returned by Wave operators — open in Wave app to confirm */
  redirect_url?: string;
  raw?: unknown;
}

export async function payin(params: PayinParams): Promise<PayinResponse> {
  ensureConfigured();
  if (isCountryExcluded(params.country)) {
    throw new AfribapayApiError(400, null, "Pays non supporté");
  }
  const body: Record<string, unknown> = {
    operator: params.operator,
    country: String(params.country).toUpperCase(),
    phone_number: params.phone_number,
    amount: params.amount,
    currency: params.currency,
    order_id: params.order_id,
    merchant_key: MERCHANT_KEY,
    notify_url: params.notify_url,
  };
  if (params.otp_code) body["otp_code"] = params.otp_code;
  if (params.return_url) body["return_url"] = params.return_url;
  if (params.cancel_url) body["cancel_url"] = params.cancel_url;
  body["lang"] = "fr";

  let data: any;
  try {
    data = await authedFetch("/v1/pay/payin", {
      method: "POST",
      body: JSON.stringify(body),
    });
  } catch (err) {
    // Circuit breaker : échec côté opérateur/AfribaPay → masquer l'opérateur.
    if (err instanceof AfribapayApiError) {
      const isUserErr = isUserSideError({ message: err.message, payload: err.payload });
      if (!isUserErr && isOperatorAvailabilityError({ httpStatus: err.status, message: err.message, payload: err.payload })) {
        markOperatorFailure(params.country, params.operator, err.message);
      }
    } else if (err instanceof Error) {
      // Erreurs réseau (ECONNREFUSED, ETIMEDOUT, ...) → opérateur/infra suspect
      markOperatorFailure(params.country, params.operator, err.message);
    }
    throw err;
  }

  const inner = data?.data ?? data;
  const status = inner?.status || data?.status || undefined;
  const message = inner?.message || data?.message || undefined;

  // Le payload peut être HTTP 200 mais signaler un échec opérateur (ex.
  // status="FAILED" avec message d'indisponibilité). On l'attrape ici.
  const statusUpper = String(status || "").toUpperCase();
  if (statusUpper === "FAILED" || statusUpper === "ERROR") {
    if (isOperatorAvailabilityError({ message, payload: data })) {
      markOperatorFailure(params.country, params.operator, String(message || "operator failure"));
    }
  } else {
    // Succès (PENDING / SUCCESS) — l'opérateur répond, on nettoie tout cooldown.
    markOperatorOk(params.country, params.operator);
  }

  // Official Wave and Djamo examples both use data.provider_link.
  const redirectUrl: string | undefined =
    inner?.provider_link || inner?.payment_link || inner?.payment_url || inner?.checkout_url || inner?.redirect_url ||
    inner?.wave_url || inner?.paymentUrl || inner?.checkoutUrl ||
    data?.provider_link || data?.payment_link || data?.payment_url || data?.checkout_url || data?.redirect_url || undefined;

  return {
    transaction_id: inner?.transaction_id || inner?.transactionId || undefined,
    order_id: inner?.order_id || params.order_id,
    status,
    message,
    redirect_url: safeCheckoutUrl(redirectUrl),
    raw: data,
  };
}

export function safeCheckoutUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

export async function requestOtp(params: {
  operator: string; country: string; phone_number: string; amount: number; currency: string;
}): Promise<unknown> {
  ensureConfigured();
  if (isCountryExcluded(params.country)) {
    throw new AfribapayApiError(400, null, "Pays non supporté");
  }
  try {
    const res = await authedFetch("/v1/pay/otp", {
      method: "POST",
      body: JSON.stringify({
        operator: params.operator,
        country: String(params.country).toUpperCase(),
        phone_number: params.phone_number,
        amount: params.amount,
        currency: params.currency,
        merchant_key: MERCHANT_KEY,
      }),
    });
    markOperatorOk(params.country, params.operator);
    return res;
  } catch (err) {
    if (err instanceof AfribapayApiError) {
      const isUserErr = isUserSideError({ message: err.message, payload: err.payload });
      if (!isUserErr && isOperatorAvailabilityError({ httpStatus: err.status, message: err.message, payload: err.payload })) {
        markOperatorFailure(params.country, params.operator, err.message);
      }
    } else if (err instanceof Error) {
      markOperatorFailure(params.country, params.operator, err.message);
    }
    throw err;
  }
}

export interface StatusResponse {
  status: string;     // raw provider status
  transaction_id?: string;
  order_id?: string;
  /** Champ `amount` d'AfribaPay = montant NET reçu par le marchand, après les
   *  frais/taxes AfribaPay (ex. 988 pour 1020 débités). */
  amount?: number;
  /** Montant BRUT débité au client (original_amount, sinon amount_total).
   *  C'est lui qu'il faut comparer au montant facturé (charge) avant crédit. */
  gross_amount?: number;
  raw?: unknown;
}

/** Montant brut débité au client, selon les champs renvoyés par AfribaPay. */
function afribapayGrossAmount(inner: Record<string, unknown> | null | undefined): number | undefined {
  for (const key of ["original_amount", "amount_total", "amount"]) {
    const v = inner?.[key];
    if (v != null && v !== "" && Number.isFinite(Number(v))) return Number(v);
  }
  return undefined;
}

export type StatusLookupBy = "order_id" | "transaction_id";

export async function getStatus(
  identifier: string,
  lookupBy: StatusLookupBy = /^(PIM|POM)[A-Za-z0-9_-]+$/.test(identifier) ? "transaction_id" : "order_id",
): Promise<StatusResponse> {
  if (!identifier || (lookupBy === "transaction_id" && !/^(PIM|POM)[A-Za-z0-9_-]+$/.test(identifier))) {
    throw new AfribapayApiError(400, null, "Identifiant de transaction AfribaPAY invalide");
  }
  let data: any;
  const fallbackOrderId = lookupBy === "order_id" ? identifier : undefined;
  const fallbackTransactionId = lookupBy === "transaction_id" ? identifier : undefined;
  try {
    data = await authedFetch(`/v1/status?${lookupBy}=${encodeURIComponent(identifier)}`, { method: "GET" });
  } catch (err) {
    // AfribaPay sandbox returns HTTP 429 for finalized transactions but
    // still embeds the real status inside payload.data — extract it.
    if (err instanceof AfribapayApiError && err.status === 429) {
      const p = err.payload as Record<string, any> | null;
      const inner = p?.data ?? p;
      if (inner && typeof inner === "object") {
        const s = String((inner as any).status || "").toUpperCase();
        if (["SUCCESS", "FAILED", "PENDING"].includes(s)) {
          return {
            status: s,
            transaction_id: (inner as any).transaction_id || (inner as any).transactionId || fallbackTransactionId,
            order_id: (inner as any).order_id || fallbackOrderId,
            amount: (inner as any).amount != null ? Number((inner as any).amount) : undefined,
            gross_amount: afribapayGrossAmount(inner as Record<string, unknown>),
            raw: p,
          };
        }
      }
    }
    throw err;
  }
  const inner = data?.data ?? data;
  return {
    status: String(inner?.status || data?.status || "").toUpperCase(),
    transaction_id: inner?.transaction_id || inner?.transactionId || fallbackTransactionId,
    order_id: inner?.order_id || fallbackOrderId,
    amount: inner?.amount != null ? Number(inner.amount) : undefined,
    gross_amount: afribapayGrossAmount(inner),
    raw: data,
  };
}

/** Prefer AfribaPAY's transaction ID; old rows can still use merchant order_id.
 * Cross-check the response before any caller can credit a deposit. */
export async function getPaymentStatus(payment: {
  order_id?: string | null; transaction_id?: string | null;
}): Promise<StatusResponse> {
  const transactionId = payment.transaction_id?.trim() || "";
  const orderId = payment.order_id?.trim() || "";
  const useTransaction = /^(PIM|POM)[A-Za-z0-9_-]+$/.test(transactionId);
  const remote = await getStatus(
    useTransaction ? transactionId : orderId,
    useTransaction ? "transaction_id" : "order_id",
  );
  if ((orderId && remote.order_id && remote.order_id !== orderId)
    || (useTransaction && remote.transaction_id && remote.transaction_id !== transactionId)) {
    throw new AfribapayApiError(502, null, "Références AfribaPAY incohérentes");
  }
  return remote;
}

// ---------------------------------------------------------------------------
// Webhook signature verification (HMAC-SHA256 of raw body, secret = API_KEY)
// ---------------------------------------------------------------------------
export function verifyWebhookSignature(rawBody: string | Buffer, headerSign: string | undefined | null): boolean {
  if (!API_KEY) return false;
  if (!headerSign) return false;
  const data = typeof rawBody === "string" ? rawBody : rawBody.toString("utf8");
  const computed = crypto.createHmac("sha256", API_KEY).update(data, "utf8").digest("hex");
  const a = Buffer.from(computed, "utf8");
  const b = Buffer.from(String(headerSign).trim().toLowerCase(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// Status mapping
// ---------------------------------------------------------------------------
export function isSuccessStatus(s: string | undefined | null): boolean {
  if (!s) return false;
  const x = String(s).toUpperCase();
  return x === "SUCCESS";
}
export function isFailureStatus(s: string | undefined | null): boolean {
  if (!s) return false;
  const x = String(s).toUpperCase();
  return x === "FAILED";
}
