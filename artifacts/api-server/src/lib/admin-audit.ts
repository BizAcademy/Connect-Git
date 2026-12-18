import type { NextFunction, Request, Response } from "express";
import { getMysqlPool } from "./mysql";
import { logger } from "./logger";

/**
 * Sécurité (audit 2026-12) : chaque action d'écriture sur /api/admin est
 * enregistrée dans la table admin_audit_log, qu'elle réussisse ou non :
 * qui l'a faite, sur quelle adresse, avec quel résultat, depuis quelle IP.
 * Les mots de passe, codes et secrets envoyés ne sont jamais enregistrés.
 */
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const SECRET_KEY = /pass|secret|token|code|key|signature|otp|pin/i;
const MAX_VALUE_CHARS = 120;
const MAX_DETAILS_CHARS = 4000;

function redact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return value.length > MAX_VALUE_CHARS ? `${value.slice(0, 40)}…[${value.length} caractères]` : value;
  }
  if (typeof value !== "object") return value;
  if (depth >= 3) return "[…]";
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => redact(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>).slice(0, 40)) {
    out[key] = SECRET_KEY.test(key) ? "[masqué]" : redact(inner, depth + 1);
  }
  return out;
}

export function auditDetails(body: unknown): string | null {
  if (body === undefined || body === null || (typeof body === "object" && Object.keys(body as object).length === 0)) return null;
  const text = JSON.stringify(redact(body));
  return text.length > MAX_DETAILS_CHARS ? `${text.slice(0, MAX_DETAILS_CHARS)}…` : text;
}

export function adminAuditLog(req: Request, res: Response, next: NextFunction): void {
  if (!WRITE_METHODS.has(req.method)) return next();
  const details = auditDetails(req.body);
  res.on("finish", () => {
    const actor = (req as Request & { userId?: string }).userId ?? null;
    const path = req.originalUrl.split("?")[0]!.slice(0, 255);
    getMysqlPool()
      .execute(
        "INSERT INTO admin_audit_log (actor_user_id, method, path, status, ip, user_agent, details) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [actor, req.method, path, res.statusCode, (req.ip || "").slice(0, 64) || null,
          String(req.get("user-agent") || "").slice(0, 255) || null, details],
      )
      .catch((err) => logger.error({ err, path }, "admin audit log write failed"));
  });
  next();
}
