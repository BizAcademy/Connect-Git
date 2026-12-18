// Tests des corrections de l'audit de sécurité de décembre 2026.
// Aucun accès réseau ni base de données : les dépendances sont simulées.
import assert from "node:assert/strict";
import { test, after } from "node:test";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const dir = await mkdtemp(path.join(tmpdir(), "buzzbooster-security-"));
after(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => undefined));

const mocks = {
  "./logger": "export const logger={info(){},warn(){},error(){globalThis.__errors=(globalThis.__errors||0)+1;}};",
  "./mysql": "export const getMysqlPool=()=>{throw new Error('Live DB prohibited');};",
  "./afribapay": `
    export const isSuccessStatus=s=>String(s).toUpperCase()==='SUCCESS';
    export const getPaymentStatus=async()=>{
      if(globalThis.__remoteFails) throw new Error('provider down');
      return globalThis.__remote;
    };`,
};

async function load(entry, name) {
  const outfile = path.join(dir, `${name}.mjs`);
  await build({
    entryPoints: [path.join(root, entry)], outfile, bundle: true, platform: "node", format: "esm", logLevel: "silent",
    plugins: [{
      name: "mocks",
      setup(b) {
        b.onResolve({ filter: /^\.\/(logger|mysql|afribapay)$/ }, args => ({ path: args.path, namespace: "mock" }));
        b.onLoad({ filter: /.*/, namespace: "mock" }, args => ({ contents: mocks[args.path], loader: "js" }));
      },
    }],
  });
  return import(pathToFileURL(outfile).href);
}

const signature = await load("src/lib/file-signature.ts", "file-signature");
const verify = await load("src/lib/afribapay-verify.ts", "afribapay-verify");
const auth = await load("src/lib/auth.ts", "auth");

const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const jpeg = Buffer.concat([Buffer.from("ffd8ffe000104a464946", "hex"), Buffer.alloc(4)]);

test("une image n'est acceptée que si son contenu correspond au type annoncé", () => {
  assert.equal(signature.contentMatchesMime(png, "image/png"), true);
  assert.equal(signature.contentMatchesMime(jpeg, "image/jpeg"), true);
  assert.equal(signature.contentMatchesMime(png, "image/jpeg"), false);
  const html = Buffer.from("<html><script>alert(1)</script></html>");
  assert.equal(signature.contentMatchesMime(html, "image/png"), false);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  assert.equal(signature.contentMatchesMime(svg, "image/svg+xml"), false);
});

const local = { id: "p1", amount: 5000, charge_amount: 5100, order_id: "BB-1" };

test("AfribaPay : montant exact et statut réussi autorisent le crédit", async () => {
  delete process.env.AFRIBAPAY_ENFORCE_AMOUNT;
  globalThis.__remoteFails = false;
  assert.equal(await verify.afribapayCreditAllowed(local, { status: "SUCCESS", amount: 5100 }), true);
});

test("AfribaPay en observation : un écart est journalisé sans bloquer", async () => {
  delete process.env.AFRIBAPAY_ENFORCE_AMOUNT;
  globalThis.__errors = 0;
  assert.equal(await verify.afribapayCreditAllowed(local, { status: "SUCCESS", amount: 500 }), true);
  assert.equal(globalThis.__errors, 1);
});

test("AfribaPay en blocage : montant différent, absent ou statut non réussi refusent le crédit", async () => {
  process.env.AFRIBAPAY_ENFORCE_AMOUNT = "1";
  try {
    assert.equal(await verify.afribapayCreditAllowed(local, { status: "SUCCESS", amount: 500 }), false);
    assert.equal(await verify.afribapayCreditAllowed(local, { status: "SUCCESS" }), false);
    assert.equal(await verify.afribapayCreditAllowed(local, { status: "PENDING", amount: 5100 }), false);
    globalThis.__remote = { status: "SUCCESS", amount: 5100 };
    assert.equal(await verify.afribapayCreditAllowed(local), true, "relit le paiement quand le webhook seul est reçu");
    globalThis.__remoteFails = true;
    assert.equal(await verify.afribapayCreditAllowed(local), false, "AfribaPay injoignable : pas de crédit automatique");
  } finally {
    delete process.env.AFRIBAPAY_ENFORCE_AMOUNT;
    globalThis.__remoteFails = false;
  }
});

function run(middleware, headers) {
  let status = 200, nextCalled = false;
  const res = { status(code) { status = code; return this; }, json() { return this; } };
  middleware({ headers }, res, () => { nextCalled = true; });
  return { status, nextCalled };
}

test("les pages de diagnostic exigent la clé de service exacte", () => {
  delete process.env.API_SERVICE_ROLE_KEY;
  assert.deepEqual(run(auth.requireServiceRole, { "x-service-role-key": "anything" }), { status: 403, nextCalled: false });
  process.env.API_SERVICE_ROLE_KEY = "cle-de-service-test";
  try {
    assert.deepEqual(run(auth.requireServiceRole, {}), { status: 403, nextCalled: false });
    assert.deepEqual(run(auth.requireServiceRole, { "x-service-role-key": "mauvaise" }), { status: 403, nextCalled: false });
    assert.deepEqual(run(auth.requireServiceRole, { "x-service-role-key": "cle-de-service-test" }), { status: 200, nextCalled: true });
  } finally {
    delete process.env.API_SERVICE_ROLE_KEY;
  }
});

const policy = await load("src/lib/password-policy.ts", "password-policy");

test("les mots de passe évidents sont refusés, les autres acceptés", () => {
  for (const weak of ["12345678", "Azerty123", "motdepasse", "aaaaaaaa", "23456789"]) {
    assert.ok(policy.weakPasswordReason(weak), `${weak} devrait être refusé`);
  }
  assert.ok(policy.weakPasswordReason("jeanpaul2026", "jeanpaul@example.com"), "contient l'adresse email");
  assert.equal(policy.weakPasswordReason("Mangue-Verte-42!", "client@example.com"), null);
  assert.equal(policy.weakPasswordReason("another-password"), null);
});

const audit = await load("src/lib/admin-audit.ts", "admin-audit");

test("le journal admin masque les secrets et raccourcit les gros contenus", () => {
  const details = JSON.parse(audit.auditDetails({
    balance: 2000,
    password: "Secret-123",
    nested: { api_key: "abc", label: "ok" },
    image: "data:image/png;base64," + "A".repeat(5000),
  }));
  assert.equal(details.balance, 2000);
  assert.equal(details.password, "[masqué]");
  assert.equal(details.nested.api_key, "[masqué]");
  assert.equal(details.nested.label, "ok");
  assert.match(details.image, /\[5022 caractères\]$/);
  assert.equal(audit.auditDetails({}), null);
});

const totp = await load("src/lib/totp.ts", "totp");
const twoFactor = await load("src/lib/admin-2fa.ts", "admin-2fa");

test("TOTP respecte les vecteurs de test officiels (RFC 6238, SHA-1)", () => {
  const secret = Buffer.from("12345678901234567890", "ascii");
  const vectors = [[59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"], [1234567890, "89005924"], [2000000000, "69279037"], [20000000000, "65353130"]];
  for (const [seconds, expected] of vectors) assert.equal(totp.hotp(secret, Math.floor(seconds / 30), 8), expected);
  assert.equal(totp.base32Decode(totp.base32Encode(secret)).toString("ascii"), "12345678901234567890");
});

test("TOTP accepte le code courant et voisin, refuse les autres", () => {
  const secretB32 = totp.generateTotpSecret();
  const now = 1_800_000_000_000;
  const step = totp.totpStep(now);
  const secret = totp.base32Decode(secretB32);
  assert.equal(totp.verifyTotp(secretB32, totp.hotp(secret, step), now), step);
  assert.equal(totp.verifyTotp(secretB32, totp.hotp(secret, step - 1), now), step - 1);
  assert.equal(totp.verifyTotp(secretB32, totp.hotp(secret, step - 3), now), null);
  assert.equal(totp.verifyTotp(secretB32, "12ab56", now), null);
});

test("le secret admin est chiffré et illisible sans la bonne clé", () => {
  const before = { TOTP_ENCRYPTION_KEY: process.env.TOTP_ENCRYPTION_KEY, SESSION_SECRET: process.env.SESSION_SECRET };
  try {
    delete process.env.TOTP_ENCRYPTION_KEY; delete process.env.SESSION_SECRET;
    assert.equal(twoFactor.twoFactorKeyConfigured(), false);
    process.env.TOTP_ENCRYPTION_KEY = "cle-de-test-tres-longue-1234567890";
    const stored = twoFactor.encryptTotpSecret("JBSWY3DPEHPK3PXP");
    assert.ok(stored.startsWith("v1:") && !stored.includes("JBSWY3DPEHPK3PXP"));
    assert.equal(twoFactor.decryptTotpSecret(stored), "JBSWY3DPEHPK3PXP");
    process.env.TOTP_ENCRYPTION_KEY = "une-autre-cle-tres-longue-0987654321";
    assert.equal(twoFactor.decryptTotpSecret(stored), null);
  } finally {
    for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test("les codes de secours sont uniques, lisibles et hachés", () => {
  const codes = twoFactor.generateRecoveryCodes();
  assert.equal(new Set(codes).size, 10);
  for (const code of codes) assert.match(code, /^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
  assert.equal(twoFactor.hashRecoveryCode(codes[0]), twoFactor.hashRecoveryCode(codes[0].toLowerCase().replace("-", " ")));
  assert.notEqual(twoFactor.hashRecoveryCode(codes[0]), twoFactor.hashRecoveryCode(codes[1]));
});
