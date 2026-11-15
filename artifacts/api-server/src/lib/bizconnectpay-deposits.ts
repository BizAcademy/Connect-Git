import type { RowDataPacket } from "mysql2/promise";
import { bizConfigured, bizStatus, assertBizPayment } from "./bizconnectpay";
import { creditDeposit, fetchPayment, markPaymentStatus, type PaymentRow } from "./deposits";
import { getMysqlPool } from "./mysql";
import { logger } from "./logger";

export async function reconcileBizPayment(local: PaymentRow, suppliedRemote?: any) {
  if (local.provider !== "bizconnectpay") throw new Error("Agrégateur incorrect");
  if (!local.transaction_id && !suppliedRemote) return { status: "pending", credited: false, provider_status: "UNKNOWN" };
  const remote = suppliedRemote ?? await bizStatus(local.transaction_id!);
  assertBizPayment(remote, local);
  await getMysqlPool().execute(
    "UPDATE payments SET transaction_id=COALESCE(transaction_id,?),provider_reference=COALESCE(provider_reference,?),reference=COALESCE(reference,?) WHERE id=? AND provider='bizconnectpay'",
    [remote.id, remote.reference ?? null, remote.reference ?? null, local.id],
  );
  if (remote.status === "COMPLETED") {
    const result = await creditDeposit(local.id, { verifiedBizPayment: true });
    if (!result.ok) throw new Error("Crédit du dépôt indisponible");
    // An already-credited poll must report the original FCFA credit, not zero
    // (which the browser would otherwise interpret as the original USD amount).
    let amount = result.amountCredited, bonus = result.bonusCredited;
    if (result.alreadyCredited) {
      const [rows] = await getMysqlPool().execute<RowDataPacket[]>(
        "SELECT amount_minor FROM wallet_transactions WHERE reference_type='payment' AND reference_id=? AND type='deposit' LIMIT 1", [local.id],
      );
      const fresh = await fetchPayment(local.id);
      if (!rows[0] || !fresh?.credited_at) throw new Error("Crédit de dépôt introuvable");
      bonus = Number(fresh.bonus_amount || 0);
      amount = Number(rows[0].amount_minor) / 100 - bonus;
    }
    return { status: "completed", credited: true, amount_credited: amount, bonus_credited: bonus, already_credited: result.alreadyCredited };
  }
  if (["FAILED", "CANCELLED", "EXPIRED"].includes(remote.status)) {
    if (!local.credited_at) await markPaymentStatus(local.id, "failed");
    return { status: local.credited_at ? "completed" : "failed", credited: Boolean(local.credited_at) };
  }
  return { status: "pending", credited: false, provider_status: remote.status };
}

let cursor = "";
export async function scanBizDeposits(): Promise<void> {
  if (!bizConfigured()) return;
  const [rows] = await getMysqlPool().execute<RowDataPacket[]>(
    "SELECT id FROM payments WHERE provider='bizconnectpay' AND credited_at IS NULL AND status='pending' AND transaction_id IS NOT NULL AND id>? ORDER BY id LIMIT 20", [cursor],
  );
  cursor = rows.length === 20 ? String(rows.at(-1)!.id) : "";
  for (const row of rows) {
    try {
      const local = await fetchPayment(String(row.id));
      if (local) await reconcileBizPayment(local);
    } catch { logger.warn({ paymentId: row.id }, "BizConnectPay deposit reconciliation deferred"); }
  }
}
