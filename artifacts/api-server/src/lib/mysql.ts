import mysql, { type Pool, type PoolOptions } from "mysql2/promise";

let pool: Pool | undefined;

function config(multipleStatements = false): PoolOptions {
  const host = process.env["MYSQL_HOST"]?.trim();
  const database = process.env["MYSQL_DATABASE"]?.trim();
  const user = process.env["MYSQL_USER"]?.trim();
  const password = process.env["MYSQL_PASSWORD"];
  const rawPort = process.env["MYSQL_PORT"]?.trim();
  if (!host || !database || !user || password === undefined) {
    throw new Error("MYSQL_HOST, MYSQL_DATABASE, MYSQL_USER and MYSQL_PASSWORD are required");
  }
  const port = rawPort ? Number(rawPort) : 3306;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("MYSQL_PORT must be a valid TCP port");
  }
  // Sécurité (audit 2026-12, F3) : l'application n'envoie jamais plusieurs
  // requêtes à la fois. Seules les migrations en ont besoin, via leur propre
  // connexion (createMysqlMigrationPool).
  return { host, port, database, user, password, waitForConnections: true, connectionLimit: 10, multipleStatements };
}

export function getMysqlPool(): Pool {
  pool ??= mysql.createPool(config());
  return pool;
}

/** Separate pool for SQL migration files, which contain several statements. */
export function createMysqlMigrationPool(): Pool {
  // Sécurité (audit 2026-12) : si MYSQL_MIGRATION_USER est défini, les
  // migrations utilisent ce compte (droits de structure) et l'application
  // garde un compte limité à la lecture et à l'écriture des données.
  const base = config(true);
  const user = process.env["MYSQL_MIGRATION_USER"]?.trim();
  return mysql.createPool({
    ...base,
    connectionLimit: 1,
    ...(user ? { user, password: process.env["MYSQL_MIGRATION_PASSWORD"] ?? "" } : {}),
  });
}

export async function checkMysqlConnection(): Promise<void> {
  await getMysqlPool().query("SELECT 1");
}

export async function closeMysqlPool(): Promise<void> {
  if (!pool) return;
  const current = pool;
  pool = undefined;
  await current.end();
}