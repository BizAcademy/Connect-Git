import { randomUUID } from "node:crypto";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { getMysqlPool } from "./mysql";
import { logger } from "./logger";
import { enqueueDirectNotification, enqueueUserNotification, notificationsEnabled } from "./notification-outbox";

/**
 * Sécurité (audit 2026-12) : personne ne doit pouvoir devenir admin sans que
 * le propriétaire le sache. Toutes les 5 minutes, la liste des admins de
 * user_roles est comparée à la dernière liste connue (security_admin_watch).
 * Tout admin ajouté ou retiré, tout email d'admin changé et toute double
 * authentification coupée déclenche un email d'alerte, même si le changement
 * a été fait directement dans la base (phpMyAdmin, script, accès MySQL).
 *
 * Les alertes partent vers les admins déjà connus (à l'adresse connue avant le
 * changement) et vers SECURITY_ALERT_EMAIL si cette variable est définie.
 */
const INTERVAL_MS = 5 * 60 * 1000;
const FIRST_RUN_DELAY_MS = 30 * 1000;
const LOCK_NAME = "buzzbooster_admin_watch";
const ALERT_WARNING = "Alerte de sécurité : lisez-la jusqu'au bout. BUZZ BOOSTER ne vous demandera jamais votre mot de passe ni vos codes.";

export interface WatchedAdmin { user_id: string; email: string; totp: boolean }
export interface AdminChanges {
  added: WatchedAdmin[];
  removed: WatchedAdmin[];
  emailChanged: Array<{ before: WatchedAdmin; after: WatchedAdmin }>;
  twoFactorOff: WatchedAdmin[];
}

export function diffAdmins(known: WatchedAdmin[], current: WatchedAdmin[]): AdminChanges {
  const before = new Map(known.map((admin) => [admin.user_id, admin]));
  const now = new Map(current.map((admin) => [admin.user_id, admin]));
  return {
    added: current.filter((admin) => !before.has(admin.user_id)),
    removed: known.filter((admin) => !now.has(admin.user_id)),
    emailChanged: current
      .filter((admin) => before.has(admin.user_id) && before.get(admin.user_id)!.email !== admin.email)
      .map((admin) => ({ before: before.get(admin.user_id)!, after: admin })),
    twoFactorOff: current.filter((admin) => before.get(admin.user_id)?.totp === true && !admin.totp),
  };
}

export function hasChanges(changes: AdminChanges): boolean {
  return Object.values(changes).some((list) => list.length > 0);
}

export function alertEmailFromEnv(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = env["SECURITY_ALERT_EMAIL"]?.trim().toLowerCase();
  return value && /^[^\s@]{1,64}@[^\s@]{1,255}$/.test(value) ? value : null;
}

export function alertTime(date = new Date()): string {
  const timeZone = process.env["ALERT_TIMEZONE"]?.trim() || "Africa/Douala";
  try {
    return date.toLocaleString("fr-FR", { timeZone, dateStyle: "full", timeStyle: "medium" }) + ` (${timeZone})`;
  } catch {
    return date.toISOString();
  }
}

/** Le texte de l'alerte, sans aucun secret : emails des comptes et date. */
export function describeChanges(changes: AdminChanges): { lines: Record<string, string>; summary: string } {
  const lines: Record<string, string> = {};
  const parts: string[] = [];
  if (changes.added.length) {
    lines["Nouveau(x) admin(s)"] = changes.added.map((a) => a.email).join(", ");
    parts.push(`${changes.added.length} compte(s) admin ajouté(s)`);
  }
  if (changes.removed.length) {
    lines["Admin(s) retiré(s)"] = changes.removed.map((a) => a.email).join(", ");
    parts.push(`${changes.removed.length} compte(s) admin retiré(s)`);
  }
  if (changes.emailChanged.length) {
    lines["Email d'admin modifié"] = changes.emailChanged.map((c) => `${c.before.email} → ${c.after.email}`).join(", ");
    parts.push("un email d'admin modifié");
  }
  if (changes.twoFactorOff.length) {
    lines["Double authentification coupée"] = changes.twoFactorOff.map((a) => a.email).join(", ");
    parts.push("une double authentification désactivée");
  }
  lines["Détecté le"] = alertTime();
  return { lines, summary: parts.join(", ") };
}

async function currentAdmins(conn: PoolConnection): Promise<WatchedAdmin[]> {
  const query = (withTotp: boolean) => conn.execute<RowDataPacket[]>(
    `SELECT u.id AS user_id, u.email, ${withTotp ? "u.totp_enabled_at IS NOT NULL" : "0"} AS totp
       FROM user_roles r JOIN users u ON u.id = r.user_id
      WHERE r.role = 'admin' ORDER BY u.id`,
  );
  let rows: RowDataPacket[];
  try {
    [rows] = await query(true);
  } catch (err) {
    if ((err as { code?: string }).code !== "ER_BAD_FIELD_ERROR") throw err;
    [rows] = await query(false);
  }
  return rows.map((row) => ({ user_id: String(row["user_id"]), email: String(row["email"]).toLowerCase(), totp: Number(row["totp"]) === 1 }));
}

export type WatchOutcome = "initialized" | "changed" | "unchanged" | "skipped";

export async function runAdminWatch(): Promise<WatchOutcome> {
  const conn = await getMysqlPool().getConnection();
  let locked = false;
  try {
    const [lockRows] = await conn.query<RowDataPacket[]>("SELECT GET_LOCK(?, 0) AS ok", [LOCK_NAME]);
    locked = Number(lockRows[0]?.["ok"]) === 1;
    if (!locked) return "skipped"; // un autre processus du site fait déjà la vérification
    await conn.beginTransaction();
    const [knownRows] = await conn.execute<RowDataPacket[]>(
      "SELECT user_id, email, totp_enabled FROM security_admin_watch ORDER BY user_id",
    );
    const known = knownRows.map((row) => ({ user_id: String(row["user_id"]), email: String(row["email"]), totp: Number(row["totp_enabled"]) === 1 }));
    const current = await currentAdmins(conn);
    const firstRun = known.length === 0;
    const changes = diffAdmins(known, current);
    if (!firstRun && !hasChanges(changes)) {
      await conn.commit();
      return "unchanged";
    }

    // Destinataires : les admins connus AVANT le changement, à leur adresse
    // connue (un email modifié en douce reste prévenu), et SECURITY_ALERT_EMAIL.
    const recipients = new Set((firstRun ? current : known).map((admin) => admin.email));
    const extra = alertEmailFromEnv();
    if (extra) recipients.add(extra);

    const runId = randomUUID();
    const content = firstRun
      ? {
          subject: "BUZZ BOOSTER : surveillance des comptes admin activée",
          title: "Surveillance des comptes admin activée",
          message: `Le site surveille désormais les comptes admin. Voici les ${current.length} compte(s) qui ont le rôle admin aujourd'hui. Si un de ces comptes ne vous dit rien, retirez-lui le rôle admin tout de suite.`,
          category: "security",
          warning: ALERT_WARNING,
          details: { "Comptes admin": current.map((a) => a.email).join(", ") || "aucun", "Vérifié le": alertTime() },
          note: "Vous recevrez un email à chaque admin ajouté ou retiré, à chaque email d'admin modifié et à chaque double authentification désactivée.",
        }
      : (() => {
          const { lines, summary } = describeChanges(changes);
          return {
            subject: "Alerte sécurité BUZZ BOOSTER : comptes admin modifiés",
            title: "Les comptes admin ont changé",
            message: `Changement détecté : ${summary}. Si ce n'est pas vous, quelqu'un a accès à votre base de données ou à votre hébergement.`,
            category: "security",
            warning: ALERT_WARNING,
            details: lines,
            note: "Si ce n'est pas vous : retirez le rôle admin en trop (table user_roles), changez les mots de passe de Plesk, de la base MySQL et de votre compte admin, puis lancez « run admin-list » dans Plesk pour vérifier.",
          };
        })();
    let index = 0;
    for (const email of recipients) {
      await enqueueDirectNotification(conn, email, `admin-watch-${runId}-${index++}`, content);
    }

    await conn.execute("DELETE FROM security_admin_watch");
    for (const admin of current) {
      await conn.execute(
        "INSERT INTO security_admin_watch (user_id, email, totp_enabled) VALUES (?, ?, ?)",
        [admin.user_id, admin.email, admin.totp ? 1 : 0],
      );
    }
    await conn.commit();
    if (firstRun) logger.info({ admins: current.length }, "admin watch initialized");
    else logger.warn({ ...describeChanges(changes).lines, notified: recipients.size }, "admin accounts changed");
    if (!notificationsEnabled()) logger.warn("admin watch: email notifications are not configured, alert only in logs");
    return firstRun ? "initialized" : "changed";
  } catch (err) {
    await conn.rollback().catch(() => undefined);
    throw err;
  } finally {
    if (locked) await conn.query("SELECT RELEASE_LOCK(?)", [LOCK_NAME]).catch(() => undefined);
    conn.release();
  }
}

let warnedMissingTable = false;
export function startAdminWatch(): void {
  const tick = () => {
    runAdminWatch().catch((err) => {
      if ((err as { code?: string }).code === "ER_NO_SUCH_TABLE") {
        if (!warnedMissingTable) logger.warn("admin watch disabled until migration 018 is applied");
        warnedMissingTable = true;
        return;
      }
      logger.error({ err }, "admin watch failed");
    });
  };
  setTimeout(tick, FIRST_RUN_DELAY_MS).unref();
  setInterval(tick, INTERVAL_MS).unref();
}

/**
 * Email envoyé à l'admin à chaque connexion réussie au panneau admin, dans la
 * même transaction que la création de la session. ADMIN_LOGIN_ALERTS=0 le coupe.
 */
export async function queueAdminLoginAlert(
  conn: PoolConnection,
  user: { id: string; email: string },
  context: { ip?: string; userAgent?: string; method: "totp" | "recovery" | "password" },
): Promise<void> {
  if (process.env["ADMIN_LOGIN_ALERTS"] === "0") return;
  const method = {
    totp: "mot de passe + code de l'application",
    recovery: "mot de passe + code de secours",
    password: "mot de passe seul (double authentification inactive)",
  }[context.method];
  const content = {
    subject: "Connexion au panneau admin BUZZ BOOSTER",
    title: "Nouvelle connexion admin",
    message: "Une connexion au compte admin vient de réussir. Si c'est vous, il n'y a rien à faire.",
    category: "security",
    warning: ALERT_WARNING,
    details: {
      Compte: user.email,
      Date: alertTime(),
      "Adresse IP": (context.ip || "inconnue").slice(0, 64),
      Navigateur: (context.userAgent || "inconnu").slice(0, 160),
      Vérification: method,
    },
    note: "Si ce n'est pas vous : utilisez tout de suite « Mot de passe oublié » pour changer le mot de passe (toutes les sessions seront fermées), puis régénérez vos codes de secours dans Admin → Paramètres.",
  };
  const id = randomUUID();
  await enqueueUserNotification(conn, user.id, `admin-login-${id}`, content);
  const extra = alertEmailFromEnv();
  if (extra && extra !== user.email.toLowerCase()) await enqueueDirectNotification(conn, extra, `admin-login-${id}-copy`, content);
}
