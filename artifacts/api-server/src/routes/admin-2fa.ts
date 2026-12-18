import { Router, type IRouter } from "express";
import crypto from "node:crypto";
import QRCode from "qrcode";
import type mysql from "mysql2/promise";
import { getMysqlPool } from "../lib/mysql";
import { requireAdmin, requireUser, type AuthedRequest } from "../lib/auth";
import { generateTotpSecret, otpauthUri, verifyTotp } from "../lib/totp";
import {
  consumeRecoveryCode, consumeTotpCode, decryptTotpSecret, encryptTotpSecret, loadTwoFactorState,
  replaceRecoveryCodes, twoFactorKeyConfigured,
} from "../lib/admin-2fa";

/**
 * Sécurité (audit 2026-12) : activation et gestion de la double
 * authentification des comptes admin. Toutes ces routes passent par le
 * journal admin_audit_log ; les codes envoyés y sont masqués.
 */
const router: IRouter = Router();
const ISSUER = "BUZZ BOOSTER";
const MIGRATION_MISSING = { error: "Double authentification indisponible : lancez d'abord la migration 017." };
const KEY_MISSING = { error: "Clé de chiffrement absente : ajoutez TOTP_ENCRYPTION_KEY (ou SESSION_SECRET) dans les variables Node.js." };

function codeFrom(body: unknown, field: string): string {
  const value = (body as Record<string, unknown> | undefined)?.[field];
  return typeof value === "string" ? value.trim().slice(0, 32) : "";
}

router.get("/admin/2fa/status", requireUser, requireAdmin, async (req: AuthedRequest, res) => {
  const state = await loadTwoFactorState(getMysqlPool(), req.userId!);
  if (!state) return res.json({ available: false, enabled: false, key_configured: twoFactorKeyConfigured() });
  const [rows] = await getMysqlPool().execute<mysql.RowDataPacket[]>(
    "SELECT COUNT(*) AS left_count FROM admin_recovery_codes WHERE user_id = ? AND used_at IS NULL", [req.userId!],
  );
  return res.json({
    available: true,
    enabled: Boolean(state.enabledAt),
    enabled_at: state.enabledAt,
    recovery_codes_left: Number(rows[0]?.["left_count"] ?? 0),
    key_configured: twoFactorKeyConfigured(),
    required: process.env["ADMIN_2FA_REQUIRED"] === "1",
  });
});

router.post("/admin/2fa/setup", requireUser, requireAdmin, async (req: AuthedRequest, res) => {
  if (!twoFactorKeyConfigured()) return res.status(503).json(KEY_MISSING);
  const db = getMysqlPool();
  const state = await loadTwoFactorState(db, req.userId!);
  if (!state) return res.status(503).json(MIGRATION_MISSING);
  if (state.enabledAt) return res.status(409).json({ error: "La double authentification est déjà active sur ce compte." });
  const [users] = await db.execute<mysql.RowDataPacket[]>("SELECT email FROM users WHERE id = ? LIMIT 1", [req.userId!]);
  const secret = generateTotpSecret();
  await db.execute("UPDATE users SET totp_pending_secret_enc = ? WHERE id = ?", [encryptTotpSecret(secret), req.userId!]);
  const uri = otpauthUri(secret, String(users[0]?.["email"] ?? "admin"), ISSUER);
  const qr = await QRCode.toDataURL(uri, { margin: 1, width: 240, errorCorrectionLevel: "M" });
  return res.json({ secret, otpauth_uri: uri, qr_data_url: qr });
});

router.post("/admin/2fa/enable", requireUser, requireAdmin, async (req: AuthedRequest, res) => {
  const code = codeFrom(req.body, "code");
  const connection = await getMysqlPool().getConnection();
  try {
    await connection.beginTransaction();
    const state = await loadTwoFactorState(connection, req.userId!, true);
    if (!state) { await connection.rollback(); return res.status(503).json(MIGRATION_MISSING); }
    if (state.enabledAt) { await connection.rollback(); return res.status(409).json({ error: "La double authentification est déjà active." }); }
    const pending = state.pendingSecretEnc ? decryptTotpSecret(state.pendingSecretEnc) : null;
    if (!pending) { await connection.rollback(); return res.status(400).json({ error: "Recommencez l'activation : aucun QR code en attente." }); }
    const step = verifyTotp(pending, code);
    if (step === null) { await connection.rollback(); return res.status(400).json({ error: "Code incorrect. Vérifiez l'heure de votre téléphone et réessayez." }); }
    await connection.execute(
      "UPDATE users SET totp_secret_enc = totp_pending_secret_enc, totp_pending_secret_enc = NULL, totp_enabled_at = NOW(3), totp_last_step = ? WHERE id = ?",
      [step, req.userId!],
    );
    const recoveryCodes = await replaceRecoveryCodes(connection, req.userId!);
    // Les autres sessions ouvertes sans double authentification sont fermées ;
    // celle qui vient de prouver la possession du téléphone est conservée.
    const token = req.cookies?.["bb_session"];
    const currentHash = typeof token === "string" ? crypto.createHash("sha256").update(token).digest("hex") : "";
    await connection.execute(
      "UPDATE auth_sessions SET revoked_at = NOW() WHERE user_id = ? AND revoked_at IS NULL AND token_hash <> ?",
      [req.userId!, currentHash],
    );
    await connection.commit();
    return res.json({ ok: true, recovery_codes: recoveryCodes });
  } catch (err) {
    await connection.rollback().catch(() => undefined);
    req.log.error({ err }, "admin 2FA enable failed");
    return res.status(500).json({ error: "Activation impossible pour le moment." });
  } finally {
    connection.release();
  }
});

async function withVerifiedSecondFactor(
  req: AuthedRequest,
  action: (connection: mysql.PoolConnection) => Promise<unknown>,
): Promise<{ status: number; body: unknown }> {
  const code = codeFrom(req.body, "code");
  const recovery = codeFrom(req.body, "recovery_code");
  const connection = await getMysqlPool().getConnection();
  try {
    await connection.beginTransaction();
    const state = await loadTwoFactorState(connection, req.userId!, true);
    if (!state) { await connection.rollback(); return { status: 503, body: MIGRATION_MISSING }; }
    if (!state.enabledAt) { await connection.rollback(); return { status: 409, body: { error: "La double authentification n'est pas active." } }; }
    const ok = code
      ? await consumeTotpCode(connection, req.userId!, state, code)
      : recovery ? await consumeRecoveryCode(connection, req.userId!, recovery) : false;
    if (!ok) { await connection.rollback(); return { status: 400, body: { error: "Code incorrect." } }; }
    const body = await action(connection);
    await connection.commit();
    return { status: 200, body };
  } catch (err) {
    await connection.rollback().catch(() => undefined);
    req.log.error({ err }, "admin 2FA change failed");
    return { status: 500, body: { error: "Opération impossible pour le moment." } };
  } finally {
    connection.release();
  }
}

router.post("/admin/2fa/recovery-codes", requireUser, requireAdmin, async (req: AuthedRequest, res) => {
  const result = await withVerifiedSecondFactor(req, async (connection) => ({
    ok: true, recovery_codes: await replaceRecoveryCodes(connection, req.userId!),
  }));
  return res.status(result.status).json(result.body);
});

router.post("/admin/2fa/disable", requireUser, requireAdmin, async (req: AuthedRequest, res) => {
  if (process.env["ADMIN_2FA_REQUIRED"] === "1") {
    return res.status(409).json({ error: "La double authentification est obligatoire (ADMIN_2FA_REQUIRED=1) : elle ne peut pas être désactivée." });
  }
  const result = await withVerifiedSecondFactor(req, async (connection) => {
    await connection.execute(
      "UPDATE users SET totp_secret_enc = NULL, totp_pending_secret_enc = NULL, totp_enabled_at = NULL, totp_last_step = NULL WHERE id = ?",
      [req.userId!],
    );
    await connection.execute("DELETE FROM admin_recovery_codes WHERE user_id = ?", [req.userId!]);
    return { ok: true };
  });
  return res.status(result.status).json(result.body);
});

export default router;
