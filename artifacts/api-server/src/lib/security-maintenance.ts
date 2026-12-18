import { getMysqlPool } from "./mysql";
import { logger } from "./logger";

/**
 * Sécurité (audit 2026-12) : nettoyage régulier des données devenues
 * inutiles. Moins de données gardées, c'est moins de données exposées en cas
 * de fuite. Chaque passe supprime au plus 5 000 lignes par table pour ne
 * jamais bloquer la base longtemps.
 */
const INTERVAL_MS = 6 * 60 * 60 * 1000;
const BATCH = 5000;

const CLEANUPS: Array<{ label: string; sql: string }> = [
  {
    label: "auth_sessions",
    sql: `DELETE FROM auth_sessions
           WHERE expires_at < NOW() - INTERVAL 30 DAY
              OR (revoked_at IS NOT NULL AND revoked_at < NOW() - INTERVAL 30 DAY)
           LIMIT ${BATCH}`,
  },
  {
    label: "password_reset_tokens",
    sql: `DELETE FROM password_reset_tokens WHERE expires_at < NOW(3) - INTERVAL 7 DAY LIMIT ${BATCH}`,
  },
  {
    label: "password_reset_throttles",
    sql: `DELETE FROM password_reset_throttles WHERE next_allowed_at < NOW(3) - INTERVAL 1 DAY LIMIT ${BATCH}`,
  },
  {
    label: "admin_audit_log",
    sql: `DELETE FROM admin_audit_log WHERE created_at < NOW(3) - INTERVAL 730 DAY LIMIT ${BATCH}`,
  },
];

export async function runSecurityMaintenance(): Promise<Record<string, number>> {
  const removed: Record<string, number> = {};
  for (const { label, sql } of CLEANUPS) {
    try {
      const [result] = await getMysqlPool().execute(sql);
      removed[label] = (result as { affectedRows?: number }).affectedRows ?? 0;
    } catch (err) {
      logger.error({ err, table: label }, "security maintenance cleanup failed");
    }
  }
  if (Object.values(removed).some((count) => count > 0)) logger.info({ removed }, "security maintenance cleanup");
  return removed;
}

export function startSecurityMaintenance(): void {
  const run = () => { void runSecurityMaintenance(); };
  setTimeout(run, 60_000).unref();
  setInterval(run, INTERVAL_MS).unref();
}
