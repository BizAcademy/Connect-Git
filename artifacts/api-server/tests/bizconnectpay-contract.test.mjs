import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test, after } from "node:test";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

// No network, database, SMS or financial operation is used in this suite.
const directory = await mkdtemp(path.join(tmpdir(), "bcp-contract-"));
const root = fileURLToPath(new URL("..", import.meta.url));
const output = path.join(directory, "test.mjs");
const originalFetch = globalThis.fetch;
process.env.BIZCONNECTPAY_CLIENT_ID = "fixture-id";
process.env.BIZCONNECTPAY_CLIENT_SECRET = "fixture-secret";
process.env.BIZCONNECTPAY_WEBHOOK_SECRET = "fixture-webhook-secret";
process.env.BIZCONNECTPAY_ENVIRONMENT = "LIVE";
process.env.PUBLIC_API_URL = "https://merchant.example";
globalThis.__bizHandlers = new Map();
const stubs = {
  express: `export const Router=()=>({
    get(p,...h){globalThis.__bizHandlers.set('GET '+p,h);},
    put(p,...h){globalThis.__bizHandlers.set('PUT '+p,h);},
    post(p,...h){globalThis.__bizHandlers.set('POST '+p,h);}
  });`,
  auth: `export const requireUser=(req,res,next)=>req.userId?next():res.status(401).json({});
    export const requireAdmin=(req,res,next)=>req.isAdmin?next():res.status(403).json({});`,
  logger: "export const logger={info(){},warn(){},error(){}};",
  mysql: `export const getMysqlPool=()=>({execute:async(sql,args=[])=>globalThis.__bizSql(sql,args)});`,
  deposits: `
    export const createPayment=async args=>{
      const s=globalThis.__bizState;
      const row={id:'local-'+s.rows.length,user_id:args.userId,amount:args.amount,charge_amount:args.chargeAmount,
        currency:args.currency,country:args.country,operator:args.operator,phone_number:args.phoneNumber,
        provider:args.provider,order_id:args.orderId,status:'pending'};
      s.rows.push(row);return row.id;
    };
    export const fetchPayment=async id=>globalThis.__bizState.rows.find(r=>r.id===id)||null;
    export const fetchPaymentByOrderId=async id=>globalThis.__bizState.rows.find(r=>r.order_id===id)||null;
    export const markPaymentStatus=async(id,status)=>{const r=await fetchPayment(id);r.status=status;return {ok:true};};
    export const creditDeposit=async(id,opts)=>{
      if(!opts?.verifiedBizPayment) throw Error('Unverified credit');
      const s=globalThis.__bizState,r=await fetchPayment(id);
      const duplicate=Boolean(r.credited_at);
      if(!duplicate){s.credits++;r.credited_at='now';r.status='completed';}
      return {ok:true,alreadyCredited:duplicate,amountCredited:duplicate?0:r.amount,bonusCredited:0};
    };`,
};
await build({
  stdin: { contents: `export * from "./src/lib/bizconnectpay"; export * from "./src/lib/bizconnectpay-deposits";
    export * from "./src/routes/bizconnectpay";`, resolveDir: root, loader: "ts" },
  outfile: output, bundle: true, platform: "node", format: "esm", logLevel: "silent",
  plugins: [{
    name: "fixture-isolation",
    setup(b) {
      b.onResolve({ filter: /^(express|(?:\.\.\/lib\/|\.\/)(auth|logger|mysql|deposits))$/ },
        args => ({ path: args.path.split("/").at(-1), namespace: "stub" }));
      b.onLoad({ filter: /.*/, namespace: "stub" }, args => ({ contents: stubs[args.path], loader: "js" }));
    },
  }],
});
const api = await import(pathToFileURL(output).href);
after(async () => { globalThis.fetch = originalFetch; await rm(directory, { recursive: true, force: true }); });
const service = (overrides = {}) => ({
  country: { code: "CM", name: "Cameroun" }, currency: { code: "XAF" },
  operation: "COLLECTION", payment_method: "mtn_momo", method_type: "MOBILE_MONEY",
  otp_required: false, available: true, ...overrides,
});
const card = service({ country: { code: "XI" }, currency: { code: "USD" }, payment_method: "card", method_type: "CARD" });
const intentId = "c5420e62-f80a-48a8-bec8-06eabf59e486";
let requestCounter = 0;
function fixture(services = [service(), card]) {
  const state = { rows: [], credits: 0, events: new Set(), gateway: "bizconnectpay", calls: [], services, remote: null, failure: null };
  globalThis.__bizState = state;
  globalThis.__bizSql = async (sql, args) => {
    if (sql.includes("SELECT `value`")) return [[{ value: state.gateway }]];
    if (sql.includes("INSERT INTO settings")) { state.gateway = args[0]; return [{}]; }
    if (sql.startsWith("UPDATE payments")) {
      const row = state.rows.find(r => r.id === args[3]);
      row.transaction_id ??= args[0]; row.reference ??= args[1]; return [{}];
    }
    if (sql.startsWith("SELECT event_id")) return [state.events.has(args[0]) ? [{ event_id: args[0] }] : []];
    if (sql.startsWith("INSERT IGNORE INTO bizconnectpay")) { state.events.add(args[0]); return [{}]; }
    if (sql.startsWith("SELECT amount_minor FROM wallet_transactions")) return [[{ amount_minor: state.rows.find(r => r.id === args[0]).amount * 100 }]];
    throw Error("Unexpected SQL: " + sql);
  };
  globalThis.fetch = async (input, init) => {
    const url = new URL(input), body = init?.body ? JSON.parse(init.body) : undefined;
    if (url.hostname === "account.bizconnectpay.com") return Response.json({
      success: true, data: { access_token: "fixture-token", expires_in: 86400, environment: "LIVE" },
    });
    state.calls.push({ url, init, body });
    if (url.pathname.endsWith("/services")) return Response.json({ success: true, data: { services: state.services } });
    if (url.pathname.endsWith("/payments")) {
      if (state.failure === "network") throw Error("Uncertain network");
      if (state.failure === "reject") return Response.json({ success: false }, { status: 422 });
      state.remote = { id: intentId, reference: "BCP-FIXTURE", ...body, status: "PROCESSING", environment: "LIVE", redirect_url: "https://checkout.example/pay" };
      return Response.json({ success: true, data: state.remote }, { status: 201 });
    }
    if (url.pathname.endsWith(`/${intentId}`)) return Response.json({ success: true, data: state.remote });
    throw Error("Unexpected network request: " + url);
  };
  return state;
}
function response() {
  return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, sendStatus(c) { this.code = c; return this; }, set() { return this; } };
}
async function route(method, endpoint, req = {}) {
  const handlers = globalThis.__bizHandlers.get(`${method} ${endpoint}`);
  assert.ok(handlers, endpoint);
  const res = response();
  req = { protocol: "https", get: key => ({ origin: "https://merchant.example", host: "merchant.example" })[key], is: () => true, ...req };
  async function next(i = 0) { if (handlers[i]) await handlers[i](req, res, () => next(i + 1)); }
  await next();
  return res;
}
function request(overrides = {}) {
  requestCounter++;
  return { userId: "fixture-member", body: { amount: 1000, country: "CM:XAF", operator: "mtn_momo", phone_number: "+237690000000",
    checkout_request_id: `00000000-0000-4000-8000-${String(requestCounter).padStart(12, "0")}`, ...overrides } };
}
async function initiate(req) { const res = response(); await api.initiateBiz(req, res); return res; }
function webhook(state, overrides = {}) {
  const data = { payment_intent_id: intentId, status: state.remote.status, amount: state.remote.amount,
    currency: state.remote.currency, environment: "LIVE", operation: "COLLECTION", ...overrides };
  const body = { id: "event-fixture", type: "bizconnectpay.transaction.completed.v1", data };
  const rawBody = JSON.stringify(body), timestamp = String(Math.floor(Date.now() / 1000));
  const signature = "v1=" + crypto.createHmac("sha256", process.env.BIZCONNECTPAY_WEBHOOK_SECRET).update(`${timestamp}.${rawBody}`).digest("hex");
  return { body, rawBody, headers: { "x-bizconnectpay-timestamp": timestamp, "x-bizconnectpay-signature": signature,
    "x-bizconnectpay-event-id": body.id, "x-bizconnectpay-event": body.type } };
}

test("catalog excludes crypto, OTHER, payouts, disabled services and undocumented card routes", () => {
  const countries = api.normalizeBizServices([service(), card,
    service({ method_type: "CRYPTO" }), service({ method_type: "OTHER" }),
    service({ operation: "PAYOUT" }), service({ available: false }),
    { ...card, country: { code: "CM" } }]);
  assert.equal(countries.length, 2);
  assert.equal(countries[0].code, "CM:XAF");
  assert.equal(countries[1].code, "XI:USD");
});
test("duplicate methods merge OTP requirements without duplicating operators", () => {
  const countries = api.normalizeBizServices([service(), service({ otp_required: true })]);
  assert.equal(countries[0].operators.length, 1);
  assert.equal(countries[0].operators[0].otp_required, true);
});
test("only a fresh signature of the exact raw bytes is accepted", () => {
  const raw = '{"exact": true}', ts = String(Math.floor(Date.now() / 1000)), secret = "fixture";
  const sign = "v1=" + crypto.createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex");
  assert.equal(api.bizSignature(raw, ts, sign, secret), true);
  for (const args of [[undefined, ts, sign, secret], [raw.trim() + " ", ts, sign, secret], [raw, "0", sign, secret],
    [raw, ts, "v1=abc", secret], [raw, ts, sign, "wrong"], [raw, ts, sign, undefined]]) assert.equal(api.bizSignature(...args), false);
});
test("server creates only the selected method with exact documented payload and stable idempotency key", async () => {
  const state = fixture(), req = request();
  const res = await initiate(req);
  assert.equal(res.code, 200);
  const call = state.calls.find(c => c.init.method === "POST");
  assert.equal(call.url.href, "https://api.bizconnectpay.com/api/v1/payments");
  assert.equal(call.body.amount, "1020.00");
  assert.equal(call.body.country, "CM");
  assert.equal(call.body.operation, "COLLECTION");
  assert.equal(call.body.payer.phone_number, "+237690000000");
  assert.equal(call.body.metadata.client_reference, res.body.order_id);
  assert.equal(call.init.headers["Idempotency-Key"], res.body.order_id);
  assert.equal(state.credits, 0);
  const replay = await initiate(req);
  assert.equal(replay.body.order_id, res.body.order_id);
  assert.equal(state.calls.filter(c => c.init.method === "POST").length, 1);
});
test("cards use XI/USD/card and hosted checkout, never PAN/CVV", async () => {
  const state = fixture();
  const result = await initiate(request({ amount: 10, country: "XI:USD", operator: "card", card_number: "must-not-forward", cvv: "xxx" }));
  assert.equal(result.code, 200);
  const payload = state.calls.find(c => c.body)?.body;
  assert.equal(payload.amount, "10.20");
  assert.equal(payload.currency, "USD");
  assert.equal(payload.country, "XI");
  assert.equal(payload.card_number, undefined);
  assert.equal(payload.cvv, undefined);
  assert.equal(result.body.payment_redirect_url, "https://checkout.example/pay");
});
test("card payments require an international phone number before payment creation", async () => {
  const state = fixture();
  const result = await initiate(request({ amount: 10, country: "XI:USD", operator: "card", phone_number: "620000000" }));
  assert.equal(result.code, 400);
  assert.equal(state.rows.length, 0);
  assert.equal(state.calls.some(c => c.init.method === "POST"), false);
});
test("unavailable methods, wrong country and invalid OTP fail before creating a local payment", async () => {
  for (const overrides of [{ operator: "crypto" }, { country: "CI:XOF" }, { amount: -1 }, { phone_number: "" }]) {
    const state = fixture();
    const result = await initiate(request(overrides));
    assert.ok(result.code >= 400); assert.equal(state.rows.length, 0);
  }
  const state = fixture([service({ otp_required: true })]);
  assert.equal((await initiate(request())).code, 400);
  assert.equal((await initiate(request({ otp_code: "12345" }))).code, 200);
  assert.equal(state.calls.find(c => c.body)?.body.payer.otp_code, "12345");
  assert.equal(state.rows[0].otp_code, undefined);
});
test("uncertain initiation preserves the original pending reference; explicit rejection is failed", async () => {
  const state = fixture(); state.failure = "network";
  const result = await initiate(request());
  assert.equal(result.code, 202); assert.equal(state.rows[0].status, "pending"); assert.ok(result.body.order_id);
  const rejected = fixture(); rejected.failure = "reject";
  assert.equal((await initiate(request())).code, 400);
  assert.equal(rejected.rows[0].status, "failed");
});
test("server refuses a stale gateway and administrator endpoints enforce role and persist selection", async () => {
  const state = fixture(); state.gateway = "afribapay";
  assert.equal((await initiate(request())).code, 409);
  assert.equal(state.rows.length, 0);
  assert.equal((await route("PUT", "/admin/deposit-gateway", { body: { gateway: "bizconnectpay" } })).code, 401);
  assert.equal((await route("PUT", "/admin/deposit-gateway", { userId: "member", body: { gateway: "bizconnectpay" } })).code, 403);
  assert.equal((await route("PUT", "/admin/deposit-gateway", { userId: "admin", isAdmin: true, body: { gateway: "bizconnectpay" } })).code, 200);
  assert.equal((await route("GET", "/admin/deposit-gateway", { userId: "admin", isAdmin: true })).body.gateway, "bizconnectpay");
});
test("only COMPLETED credits; pending/unknown states and provider switching do not reroute existing deposits", async () => {
  const state = fixture(); await initiate(request());
  state.gateway = "afribapay";
  for (const status of ["CREATED", "PENDING", "PROCESSING", "REQUIRES_ACTION", "UNKNOWN", "SUCCESS"]) {
    state.remote.status = status;
    assert.equal((await api.reconcileBizPayment(state.rows[0])).credited, false);
    assert.equal(state.credits, 0);
  }
  state.remote.status = "COMPLETED";
  assert.equal((await api.reconcileBizPayment(state.rows[0])).credited, true);
  await api.reconcileBizPayment(state.rows[0]);
  assert.equal(state.credits, 1);
});
test("mismatched financial fields, reference and environment never credit", async () => {
  for (const change of [{ amount: "1021" }, { amount: "1019.9999" }, { currency: "USD" }, { country: "GN" }, { id: "wrong" },
    { payment_method: "card" }, { metadata: { client_reference: "another-user" } }, { operation: "PAYOUT" }, { environment: "SANDBOX" }]) {
    const state = fixture(); await initiate(request());
    Object.assign(state.remote, change, { status: "COMPLETED" });
    await assert.rejects(api.reconcileBizPayment(state.rows[0]));
    assert.equal(state.credits, 0);
  }
});
test("gateway changes reject cross-origin requests even for an authenticated administrator", async () => {
  const state = fixture(); state.gateway = "afribapay";
  const result = await route("PUT", "/admin/deposit-gateway", {
    userId: "admin", isAdmin: true, body: { gateway: "bizconnectpay" },
    get: name => ({ origin: "https://another.example", host: "merchant.example" })[name],
  });
  assert.equal(result.code, 403); assert.equal(state.gateway, "afribapay");
});
test("signed webhook re-reads intent and handles duplicate deliveries without another credit", async () => {
  const state = fixture(); await initiate(request()); state.remote.status = "COMPLETED";
  const req = webhook(state);
  assert.equal((await route("POST", "/payments/bizconnectpay/webhook", req)).code, 200);
  assert.equal((await route("POST", "/payments/bizconnectpay/webhook", req)).code, 200);
  assert.equal(state.credits, 1); assert.equal(state.events.size, 1);
});
test("forged, mismatched and cross-provider webhooks do not credit or consume event IDs", async () => {
  const state = fixture(); await initiate(request()); state.remote.status = "COMPLETED";
  const forged = webhook(state); forged.rawBody += " ";
  assert.equal((await route("POST", "/payments/bizconnectpay/webhook", forged)).code, 401);
  assert.equal((await route("POST", "/payments/bizconnectpay/webhook", webhook(state, { amount: "1" }))).code, 409);
  state.rows[0].provider = "afribapay";
  assert.equal((await route("POST", "/payments/bizconnectpay/webhook", webhook(state))).code, 409);
  assert.equal(state.credits, 0); assert.equal(state.events.size, 0);
});
test("webhook recovers the deposit if the initial provider response was lost", async () => {
  const state = fixture(); await initiate(request());
  state.rows[0].transaction_id = null; state.remote.status = "COMPLETED";
  assert.equal((await route("POST", "/payments/bizconnectpay/webhook", webhook(state))).code, 200);
  assert.equal(state.rows[0].transaction_id, intentId);
  assert.equal(state.credits, 1);
});
