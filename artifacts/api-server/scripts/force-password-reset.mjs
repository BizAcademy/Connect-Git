// Sécurité (audit 2026-12, C1) : force un nouveau mot de passe pour une liste
// de comptes. Chaque mot de passe est remplacé par une valeur aléatoire que
// personne ne connaît, et toutes les sessions du compte sont fermées.
// L'utilisateur reprend la main avec « Mot de passe oublié » (code par email).
//
// Usage, depuis artifacts/api-server (variables MYSQL_* de production chargées) :
//   node scripts/force-password-reset.mjs /chemin/vers/comptes-exposes.txt          → simulation
//   node scripts/force-password-reset.mjs /chemin/vers/comptes-exposes.txt --apply  → exécution
//   Ajouter --only-unchanged pour ne viser que les comptes qui n'ont pas changé
//   leur mot de passe depuis la migration 016 (colonne password_changed_at).
//
// Le fichier contient un identifiant de compte (UUID) par ligne. Ne le placez
// JAMAIS dans le dépôt Git.
import fs from "node:fs";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import mysql from "mysql2/promise";

const [file, ...flags] = process.argv.slice(2);
if (!file || flags.some((flag) => !["--apply", "--only-unchanged"].includes(flag))) {
  console.error("Usage : node scripts/force-password-reset.mjs <fichier-identifiants> [--apply] [--only-unchanged]");
  process.exit(1);
}
const apply = flags.includes("--apply");
const onlyUnchanged = flags.includes("--only-unchanged");
const ids = [...new Set(fs.readFileSync(file, "utf8").split(/\s+/).filter(Boolean))];
const invalid = ids.filter((id) => !/^[0-9a-f-]{36}$/i.test(id));
if (invalid.length) {
  console.error(`${invalid.length} identifiant(s) invalide(s), arrêt. Exemple : ${invalid[0]}`);
  process.exit(1);
}

const db = await mysql.createConnection({
  host: process.env.MYSQL_HOST?.trim(),
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER?.trim(),
  password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DATABASE?.trim(),
});

try {
  const [rows] = await db.query(
    onlyUnchanged
      ? "SELECT id FROM users WHERE id IN (?) AND password_changed_at IS NULL"
      : "SELECT id FROM users WHERE id IN (?)",
    [ids],
  );
  const found = new Set(rows.map((row) => String(row.id)));
  console.log(`${ids.length} identifiants lus, ${found.size} comptes ${onlyUnchanged ? "sans changement de mot de passe" : "trouvés dans la base"}.`);
  if (!apply) {
    console.log("Simulation seulement. Ajoutez --apply pour réinitialiser ces comptes.");
    process.exit(0);
  }
  let done = 0;
  for (const id of found) {
    const hash = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 12);
    await db.beginTransaction();
    await db.execute("UPDATE users SET password_hash=? WHERE id=?", [hash, id]);
    await db.execute("UPDATE auth_sessions SET revoked_at=NOW() WHERE user_id=? AND revoked_at IS NULL", [id]);
    await db.commit();
    done += 1;
    if (done % 50 === 0) console.log(`${done}/${found.size}…`);
  }
  console.log(`${done} comptes réinitialisés. Ils doivent passer par « Mot de passe oublié ».`);
} finally {
  await db.end();
}
