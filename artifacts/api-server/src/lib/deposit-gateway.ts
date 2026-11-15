import type { RowDataPacket } from "mysql2/promise";
import { getMysqlPool } from "./mysql";
export type DepositGateway = "afribapay" | "bizconnectpay";
export async function depositGateway(): Promise<DepositGateway> {
  const [rows] = await getMysqlPool().execute<RowDataPacket[]>("SELECT `value` FROM settings WHERE `key`='deposit_gateway' LIMIT 1");
  const value = rows[0]?.value ?? "afribapay";
  if (value !== "afribapay" && value !== "bizconnectpay") throw new Error("Configuration de dépôt invalide");
  return value;
}
