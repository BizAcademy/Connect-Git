import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { logger } from "./logger";
import { totpStep, verifyTotp } from "./totp";

/**
 * Sécurité (audit 2026-12) : double authentification des comptes admin.
 *
 * Le secret TOTP est chiffré en base (AES-256-GCM). La clé vient de
 * TOTP_ENCRYPTION_KEY, ou à défaut de SESSION_SECRET. Si cette clé change,
 * l'admin se connecte avec un code de secours puis réactive la double
 * authentification. Les codes de secours ne sont stockés que sous forme de
 * hash et restent valables même si la clé change.
 */
const RECOVERY_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const RECOVERY_CODE_COUNT = 10;

function encryptionKey(): Buffer | null {
  const source = process.env["TOTP_ENCRYPTION_KEY"]?.trim() || process.env["SESSION_SECRET"]?.trim();
  if (!source || source.length < 16) return null;
  return Buffer.from(crypto.hkdfSync("sha256", source, "buzzbooster-admin-2fa", "totp-secret-v1", 32));
}

export function twoFactorKeyConfigured(): boolean {
  return encryptionKey() !== null;
}

export function encryptTotpSecret(secret: string): string {
  const key = encryptionKey();
  if (!key) throw new Error("TOTP encryption key missing");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return `v1:${Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url")}`;
}

export function decryptTotpSecret(stored: string): string | null {
  const key = encryptionKey();
  if (!key || !stored.startsWith("v1:")) return null;
  try {
    const raw = Buffer.from(stored.slice(3), "base64url");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function hashRecoveryCode(code: string): string {
  return crypto.createHash("sha256").update(`buzzbooster-recovery:${normalizeRecoveryCode(code)}`).digest("hex");
}

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  const codes = new Set<string>();
  while (codes.size < count) {
    let raw = "";
    for (let i = 0; i < 10; i++) raw += RECOVERY_ALPHABET[crypto.randomInt(RECOVERY_ALPHABET.length)];
    codes.add(`${raw.slice(0, 5)}-${raw.slice(5)}`);
  }
  return [...codes];
}

export type AdminTwoFactorState = {
  secretEnc: string | null;
  pendingSecretEnc: string | null;
  enabledAt: Date | null;
  lastStep: number | null;
};

type Executor = mysql.Pool | mysql.PoolConnection;

/** Null when migration 017 has not run yet: two-factor is then treated as off. */
export async function loadTwoFactorState(db: Executor, userId: string, forUpdate = false): Promise<AdminTwoFactorState | null> {
  try {
    const [rows] = await db.execute<mysql.RowDataPacket[]>(
      `SELECT totp_secret_enc, totp_pending_secret_enc, totp_enabled_at, totp_last_step FROM users WHERE id = ? LIMIT 1${forUpdate ? " FOR UPDATE" : ""}`,
      [userId],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      secretEnc: row["totp_secret_enc"] ?? null,
      pendingSecretEnc: row["totp_pending_secret_enc"] ?? null,
      enabledAt: row["totp_enabled_at"] ?? null,
      lastStep: row["totp_last_step"] === null || row["totp_last_step"] === undefined ? null : Number(row["totp_last_step"]),
    };
  } catch (err) {
    if ((err as { code?: string }).code === "ER_BAD_FIELD_ERROR") {
      logger.warn("admin 2FA columns missing: run migration 017");
      return null;
    }
    throw err;
  }
}

/** Checks a 6-digit code against the active secret and refuses a code already used. */
export async function consumeTotpCode(db: Executor, userId: string, state: AdminTwoFactorState, code: string): Promise<boolean> {
  if (!state.secretEnc) return false;
  const secret = decryptTotpSecret(state.secretEnc);
  if (!secret) {
    logger.error({ userId }, "admin 2FA secret cannot be decrypted (encryption key changed?)");
    return false;
  }
  const step = verifyTotp(secret, code);
  if (step === null || (state.lastStep !== null && step <= state.lastStep)) return false;
  await db.execute("UPDATE users SET totp_last_step = ? WHERE id = ?", [step, userId]);
  return true;
}

export async function consumeRecoveryCode(db: Executor, userId: string, code: string): Promise<boolean> {
  if (normalizeRecoveryCode(code).length !== 10) return false;
  const [result] = await db.execute(
    "UPDATE admin_recovery_codes SET used_at = NOW(3) WHERE user_id = ? AND code_hash = ? AND used_at IS NULL",
    [userId, hashRecoveryCode(code)],
  );
  return ((result as { affectedRows?: number }).affectedRows ?? 0) === 1;
}

export async function replaceRecoveryCodes(db: Executor, userId: string): Promise<string[]> {
  const codes = generateRecoveryCodes();
  await db.execute("DELETE FROM admin_recovery_codes WHERE user_id = ?", [userId]);
  for (const code of codes) {
    await db.execute("INSERT INTO admin_recovery_codes (user_id, code_hash) VALUES (?, ?)", [userId, hashRecoveryCode(code)]);
  }
  return codes;
}

export function currentTotpStep(): number {
  return totpStep();
}
