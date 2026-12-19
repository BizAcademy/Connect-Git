// Sécurité (audit 2026-12) : liste tous les comptes qui ont le rôle admin, en
// lecture seule. Pour chaque compte : depuis quand il est admin, double
// authentification, dernière connexion et sessions ouvertes. Affiche aussi
// l'état des alertes de sécurité (surveillance des admins, emails envoyés).
//
// Usage (Plesk → Node.js → Run Node.js commands, variables de l'application chargées) :
//   run admin-list                      → les comptes admin + l'état des alertes
//   run admin-list -- --journal         → + les 20 dernières actions admin
//   run admin-list -- --test-email      → + envoie un email de test à chaque admin
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import mysql from "mysql2/promise";

const FLAGS = ["--journal", "--test-email"];
const args = process.argv.slice(2);
if (args.some((arg) => !FLAGS.includes(arg))) {
  console.error("Usage : node scripts/admin-list.mjs [--journal] [--test-email]");
  process.exit(1);
}

// Même chiffrement que la file d'emails du serveur (notification-outbox.ts) :
// le serveur en marche relit et envoie ce que ce script dépose.
const mailToken = process.env.MAILTRAP_API_TOKEN?.trim();
const mailKey = mailToken
  ? createHash("sha256").update("bizpanel-notification-outbox-v1\0").update(mailToken).digest()
  : null;
const encrypt = (payload) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", mailKey, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((part) => part.toString("base64")).join(".");
};
const recipientOf = (value) => {
  try {
    const [iv, tag, body] = String(value).split(".").map((part) => Buffer.from(part, "base64"));
    const decipher = createDecipheriv("aes-256-gcm", mailKey, iv);
    decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8")).recipient_email;
  } catch {
    return null;
  }
};
const alertEmail = (() => {
  const value = process.env.SECURITY_ALERT_EMAIL?.trim().toLowerCase();
  return value && /^[^\s@]{1,64}@[^\s@]{1,255}$/.test(value) ? value : null;
})();
const typeOf = (key) =>
  key.startsWith("admin-watch-") ? "surveillance" : key.startsWith("admin-login-") ? "connexion admin" : key.startsWith("admin-test-") ? "test" : "autre";
const STATUS = { pending: "en attente", sending: "en cours d'envoi", sent: "accepté par Mailtrap", failed: "ÉCHEC", expired: "expiré" };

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

  // ── État des alertes de sécurité ───────────────────────────────────────
  console.log("");
  console.log("État des alertes de sécurité :");
  console.log(`  envoi d'emails (Mailtrap) : ${mailKey && process.env.MAILTRAP_FROM_EMAIL?.trim() ? "configuré" : "NON CONFIGURÉ : aucune alerte ne peut partir"}`);
  console.log(`  copie des alertes (SECURITY_ALERT_EMAIL) : ${alertEmail ?? "non définie"}`);
  try {
    const [[watch]] = await db.query(
      "SELECT COUNT(*) AS n, MIN(first_seen_at) AS depuis, MAX(updated_at) AS maj FROM security_admin_watch",
    );
    console.log(Number(watch.n)
      ? `  surveillance des admins : active depuis ${watch.depuis} (${watch.n} admin(s) connus, dernière mise à jour ${watch.maj})`
      : "  surveillance des admins : PAS ENCORE PASSÉE. Le site doit tourner : faites Restart, ouvrez buzzbooster.site, attendez 1 minute et relancez ce script.");
  } catch (err) {
    if (err?.code !== "ER_NO_SUCH_TABLE") throw err;
    console.log("  surveillance des admins : migration 018 absente (run migrate:mysql -- --from=018 --to=018)");
  }

  if (args.includes("--test-email")) {
    if (!mailKey) {
      console.log("  email de test : impossible, MAILTRAP_API_TOKEN est absent des variables de l'application.");
    } else {
      const recipients = new Set(rows.map((row) => String(row.email).toLowerCase()));
      if (alertEmail) recipients.add(alertEmail);
      const testId = randomUUID();
      let index = 0;
      for (const email of recipients) {
        const payload = {
          recipient_email: email,
          subject: "BUZZ BOOSTER : test des alertes de sécurité",
          title: "Test des alertes de sécurité",
          message: "Cet email confirme que les alertes de sécurité du panneau admin arrivent dans cette boîte. Il n'y a rien à faire.",
          category: "security",
          warning: "Email de test lancé depuis Plesk avec « run admin-list -- --test-email ».",
          details: { "Envoyé le": new Date().toISOString().replace("T", " ").slice(0, 19) + " UTC", "Destinataire": email },
        };
        await db.execute(
          "INSERT INTO notification_outbox (event_key, payload_encrypted, expires_at) VALUES (?, ?, NULL)",
          [`admin-test-${testId}-${index++}`, encrypt(payload)],
        );
      }
      console.log(`  email de test : déposé pour ${[...recipients].join(", ")}. Le site l'envoie dans les secondes qui suivent…`);
      // Le serveur en marche vide la file toutes les 5 secondes : on attend son passage.
      for (let i = 0; i < 6; i++) {
        await new Promise((resolve) => setTimeout(resolve, 5000));
        const [pending] = await db.query(
          "SELECT COUNT(*) AS n FROM notification_outbox WHERE event_key LIKE ? AND status IN ('pending','sending')",
          [`admin-test-${testId}-%`],
        );
        if (!Number(pending[0].n)) break;
      }
    }
  }

  const [recent] = await db.query(
    `SELECT event_key, status, attempts, last_http_status, created_at, finished_at, payload_encrypted
       FROM notification_outbox WHERE event_key LIKE 'admin-%' ORDER BY created_at DESC LIMIT 12`,
  );
  console.log("");
  console.log(recent.length ? "Derniers emails de sécurité :" : "Derniers emails de sécurité : aucun pour l'instant.");
  for (const mail of recent) {
    const to = mail.payload_encrypted && mailKey ? recipientOf(mail.payload_encrypted) : null;
    const http = mail.last_http_status ? ` · réponse Mailtrap ${mail.last_http_status}` : "";
    console.log(`  ${mail.created_at}  ${typeOf(mail.event_key)}  →  ${STATUS[mail.status] ?? mail.status}${http} · essais ${mail.attempts}${to ? ` · pour ${to}` : ""}`);
  }
  const [day] = await db.query(
    "SELECT status, COUNT(*) AS n FROM notification_outbox WHERE created_at > NOW() - INTERVAL 1 DAY GROUP BY status",
  );
  console.log(`  tous les emails du site sur 24 h : ${day.map((d) => `${STATUS[d.status] ?? d.status} ${d.n}`).join(", ") || "aucun"}`);
  console.log("");
  console.log("« accepté par Mailtrap » = l'email est parti : s'il n'est pas dans la boîte de réception, regardez les spams de l'adresse indiquée.");
} finally {
  await db.end();
}
