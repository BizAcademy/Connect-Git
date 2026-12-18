import type mysql from "mysql2/promise";

/**
 * Enregistre un nouveau mot de passe choisi par l'utilisateur (ou fixé par
 * l'admin) et date le changement (colonne password_changed_at, migration 016).
 * Si la migration n'a pas encore été lancée, le mot de passe est quand même
 * enregistré : un retard de migration ne bloque jamais une réinitialisation.
 */
export async function storeNewPasswordHash(
  db: mysql.Pool | mysql.PoolConnection,
  userId: string,
  passwordHash: string,
): Promise<number> {
  try {
    const [result] = await db.execute(
      "UPDATE users SET password_hash = ?, password_changed_at = NOW(3) WHERE id = ?", [passwordHash, userId],
    );
    return (result as { affectedRows?: number }).affectedRows ?? 0;
  } catch (err) {
    if ((err as { code?: string }).code !== "ER_BAD_FIELD_ERROR") throw err;
    const [result] = await db.execute("UPDATE users SET password_hash = ? WHERE id = ?", [passwordHash, userId]);
    return (result as { affectedRows?: number }).affectedRows ?? 0;
  }
}
