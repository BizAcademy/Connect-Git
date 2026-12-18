// Sécurité (audit 2026-12) : liste tous les comptes qui ont le rôle admin, en
// lecture seule. Pour chaque compte : depuis quand il est admin, double
// authentification, dernière connexion et sessions ouvertes.
//
// Usage (Plesk → Node.js → Run Node.js commands, variables MYSQL_* chargées) :
//   run admin-list                      → les comptes admin
//   run admin-list -- --journal         → + les 20 dernières actions admin
import mysql from "mysql2/promise";

const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--journal")) {
  console.error("Usage : node scripts/admin-list.mjs [--journal]");
  process.exit(1);
}

const db = await mysql.createConnection({
  host: process.env.MYSQL_HOST?.trim(),
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER?.trim(),
  password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DATABASE?.trim(),
  dateStrings: true,
});

const listQuery = (withTotp) => `
  SELECT u.email, p.username, u.created_at AS compte_cree, r.created_at AS admin_depuis,
         ${withTotp ? "u.totp_enabled_at" : "NULL"} AS totp,
         (SELECT MAX(s.created_at) FROM auth_sessions s WHERE s.user_id = u.id) AS derniere_connexion,
         (SELECT s.ip_address FROM auth_sessions s WHERE s.user_id = u.id ORDER BY s.created_at DESC LIMIT 1) AS derniere_ip,
         (SELECT COUNT(*) FROM auth_sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > NOW()) AS sessions_ouvertes
    FROM user_roles r
    JOIN users u ON u.id = r.user_id
    LEFT JOIN profiles p ON p.user_id = u.id
   WHERE r.role = 'admin'
   ORDER BY r.created_at`;

try {
  let rows;
  try {
    [rows] = await db.query(listQuery(true));
  } catch (err) {
    if (err?.code !== "ER_BAD_FIELD_ERROR") throw err;
    [rows] = await db.query(listQuery(false));
  }
  console.log(`${rows.length} compte(s) admin :`);
  for (const row of rows) {
    console.log("");
    console.log(`- ${row.email}${row.username ? ` (${row.username})` : ""}`);
    console.log(`  admin depuis : ${row.admin_depuis} · compte créé : ${row.compte_cree}`);
    console.log(`  double authentification : ${row.totp ? `active depuis ${row.totp}` : "INACTIVE"}`);
    console.log(`  dernière connexion : ${row.derniere_connexion ?? "aucune"}${row.derniere_ip ? ` depuis ${row.derniere_ip}` : ""} · sessions ouvertes : ${row.sessions_ouvertes}`);
  }
  console.log("");
  console.log("Un compte inconnu ? Retirez-lui le rôle (DELETE FROM user_roles WHERE role='admin' AND user_id=…) puis changez les mots de passe de Plesk et de MySQL.");

  if (args.includes("--journal")) {
    const [log] = await db.query(
      `SELECT l.created_at, COALESCE(u.email, l.actor_user_id, 'inconnu') AS auteur, l.method, l.path, l.status, l.ip
         FROM admin_audit_log l LEFT JOIN users u ON u.id = l.actor_user_id
        ORDER BY l.id DESC LIMIT 20`,
    );
    console.log("");
    console.log("20 dernières actions sur /api/admin :");
    for (const entry of log) {
      console.log(`  ${entry.created_at}  ${entry.status}  ${entry.method} ${entry.path}  par ${entry.auteur}  (${entry.ip ?? "IP inconnue"})`);
    }
  }
} finally {
  await db.end();
}
