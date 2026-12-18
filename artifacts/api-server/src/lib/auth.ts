import type { Request, Response, NextFunction } from "express";
import { logger } from "./logger";
import crypto from "node:crypto";
import type { RowDataPacket } from "mysql2/promise";
import { getMysqlPool } from "./mysql";

export interface AuthedRequest extends Request {
  userId?: string;
  /** Legacy archive-route compatibility; custom sessions never set this. */
  userToken?: string;
  isAdmin?: boolean;
}

export async function requireUser(req: AuthedRequest, res: Response, next: NextFunction) {
  const token = req.cookies?.["bb_session"];
  if (!token) { res.status(401).json({ error: "Authentification requise" }); return; }
  try {
    const hash = crypto.createHash("sha256").update(token).digest("hex");
    const [rows] = await getMysqlPool().execute<(RowDataPacket & { user_id: string })[]>(
      `SELECT s.user_id FROM auth_sessions s
       INNER JOIN users u ON u.id=s.user_id
         AND (u.email_verified_at IS NOT NULL OR EXISTS (
           SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role='admin'
         ))
       WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > NOW()
         AND u.disabled_at IS NULL LIMIT 1`,
      [hash],
    );
    if (!rows[0]?.user_id) { res.status(401).json({ error: "Session invalide" }); return; }
    req.userId = rows[0].user_id;
    next();
  } catch (err) {
    logger.error({ err }, "auth verification failed");
    res.status(500).json({ error: "Auth verification failed" });
    return;
  }
}

/**
 * Server-to-server endpoints (diagnostics, token reset). The caller must send
 * the API_SERVICE_ROLE_KEY secret in the x-service-role-key header. Without the
 * secret configured, these endpoints stay closed.
 */
export function requireServiceRole(req: Request, res: Response, next: NextFunction) {
  const expected = process.env["API_SERVICE_ROLE_KEY"];
  const provided = req.headers["x-service-role-key"];
  if (!expected || typeof provided !== "string") { res.status(403).json({ error: "Forbidden" }); return; }
  const a = crypto.createHash("sha256").update(provided, "utf8").digest();
  const b = crypto.createHash("sha256").update(expected, "utf8").digest();
  if (!crypto.timingSafeEqual(a, b)) { res.status(403).json({ error: "Forbidden" }); return; }
  next();
}

export async function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.userId) {
    res.status(401).json({ error: "Authentification requise" });
    return;
  }
  try {
    const [rows] = await getMysqlPool().execute<(RowDataPacket & { role: string })[]>(
      "SELECT role FROM user_roles WHERE user_id = ? AND role = 'admin' LIMIT 1", [req.userId],
    );
    if (!rows[0]) { res.status(403).json({ error: "Accès admin requis" }); return; }
    // Sécurité (audit 2026-12) : avec ADMIN_2FA_REQUIRED=1, un admin sans
    // double authentification active n'a accès qu'aux routes qui l'activent.
    if (process.env["ADMIN_2FA_REQUIRED"] === "1" && !req.originalUrl.startsWith("/api/admin/2fa/")) {
      let factor: (RowDataPacket & { totp_enabled_at: Date | null })[];
      try {
        [factor] = await getMysqlPool().execute<(RowDataPacket & { totp_enabled_at: Date | null })[]>(
          "SELECT totp_enabled_at FROM users WHERE id = ? LIMIT 1", [req.userId],
        );
      } catch (err) {
        if ((err as { code?: string }).code !== "ER_BAD_FIELD_ERROR") throw err;
        // Obligation demandée mais migration 017 absente : on reste fermé, avec un message clair.
        res.status(503).json({ code: "ADMIN_2FA_MIGRATION_MISSING", error: "ADMIN_2FA_REQUIRED=1 exige la migration 017 (migrate:mysql)." });
        return;
      }
      if (!factor[0]?.totp_enabled_at) {
        res.status(403).json({ code: "ADMIN_2FA_REQUIRED", error: "Activez la double authentification dans Paramètres pour accéder au panneau admin." });
        return;
      }
    }
    req.isAdmin = true;
    next();
  } catch (err) {
    logger.error({ err }, "admin role verification failed");
    res.status(500).json({ error: "Role verification failed" });
    return;
  }
}
