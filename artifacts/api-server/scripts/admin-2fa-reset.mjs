// Sécurité (audit 2026-12) : procédure de secours de la double authentification
// admin. À utiliser seulement si l'admin a perdu son téléphone ET ses codes de
// secours. Désactive la 2FA du compte, supprime ses codes de secours et ferme
// toutes ses sessions. L'admin se reconnecte avec son mot de passe, puis
// réactive la 2FA dans Admin → Paramètres.
//
// Usage (Plesk → Node.js → Run script, variables MYSQL_* de production chargées) :
//   run admin-2fa-reset -- --email=admin@exemple.com           → simulation
//   run admin-2fa-reset -- --email=admin@exemple.com --apply   → exécution
//
// Si ADMIN_2FA_REQUIRED=1, le compte n'aura accès qu'à la page d'activation
// jusqu'à ce que la 2FA soit réactivée.
import mysql from "mysql2/promise";

const args = process.argv.slice(2);
const emailArg = args.find((arg) => arg.startsWith("--email="));
const unknown = args.filter((arg) => arg !== "--apply" && !arg.startsWith("--email="));
const email = emailArg?.slice("--email=".length).trim().toLowerCase();
if (!email || unknown.length) {
  console.error("Usage : node scripts/admin-2fa-reset.mjs --email=<email de l'admin> [--apply]");
  process.exit(1);
}
const apply = args.includes("--apply");

const db = await mysql.createConnection({
  host: process.env.MYSQL_HOST?.trim(),
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER?.trim(),
  password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DATABASE?.trim(),
});

try {
  const [rows] = await db.execute(
    `SELECT u.id, u.totp_enabled_at,
            EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role = 'admin') AS is_admin
       FROM users u WHERE LOWER(u.email) = ? LIMIT 1`,
    [email],
  );
  const user = rows[0];
  if (!user) {
    console.error("Aucun compte avec cet email.");
    process.exit(1);
  }
  if (!Number(user.is_admin)) {
    console.error("Ce compte n'est pas administrateur : rien à faire.");
    process.exit(1);
  }
  console.log(`Compte admin trouvé. Double authentification : ${user.totp_enabled_at ? "active" : "inactive"}.`);
  if (!apply) {
    console.log("Simulation seulement. Ajoutez --apply pour désactiver la 2FA de ce compte et fermer ses sessions.");
    process.exit(0);
  }
  await db.beginTransaction();
  await db.execute(
    "UPDATE users SET totp_secret_enc=NULL, totp_pending_secret_enc=NULL, totp_enabled_at=NULL, totp_last_step=NULL WHERE id=?",
    [user.id],
  );
  await db.execute("DELETE FROM admin_recovery_codes WHERE user_id=?", [user.id]);
  await db.execute("UPDATE auth_sessions SET revoked_at=NOW() WHERE user_id=? AND revoked_at IS NULL", [user.id]);
  await db.commit();
  console.log("2FA désactivée, codes de secours supprimés, sessions fermées. Réactivez-la dans Admin → Paramètres.");
} catch (err) {
  if (err?.code === "ER_BAD_FIELD_ERROR" || err?.code === "ER_NO_SUCH_TABLE") {
    console.error("La migration 017 n'est pas appliquée : la 2FA n'existe pas encore dans cette base.");
    process.exit(1);
  }
  throw err;
} finally {
  await db.end();
}
