import { logger } from "./logger";
import { getPaymentStatus, isSuccessStatus, type StatusResponse } from "./afribapay";

/**
 * Sécurité (audit 2026-12, M4) : avant de créditer un dépôt AfribaPay, on
 * vérifie auprès d'AfribaPay que le paiement est bien réussi ET que le
 * montant payé est celui attendu (montant + frais envoyé au moment du PAYIN).
 *
 * Deux modes, pour ne bloquer aucun client par erreur :
 *  - observation (par défaut) : un écart est écrit dans les logs
 *    ("AfribaPay: dépôt incohérent") mais le crédit a lieu comme avant ;
 *  - blocage (AFRIBAPAY_ENFORCE_AMOUNT=1) : un écart bloque le crédit
 *    automatique. Le dépôt reste en attente et l'admin peut le traiter.
 * Passer en blocage après une semaine de logs sans fausse alerte.
 */
export function afribapayAmountEnforced(): boolean {
  return process.env["AFRIBAPAY_ENFORCE_AMOUNT"] === "1";
}

type LocalPayment = {
  id: string;
  amount: number;
  charge_amount?: number;
  order_id?: string | null;
  transaction_id?: string | null;
};

export async function afribapayCreditAllowed(local: LocalPayment, remote?: StatusResponse): Promise<boolean> {
  const enforce = afribapayAmountEnforced();
  let confirmed = remote;
  if (!confirmed) {
    try {
      confirmed = await getPaymentStatus(local);
    } catch (err) {
      logger.warn({ err, paymentId: local.id }, "AfribaPay: vérification du dépôt impossible");
      return !enforce;
    }
  }
  const expected = local.charge_amount ?? local.amount;
  // Montant BRUT débité au client (original_amount), et non `amount` qui est le
  // net après frais AfribaPay : comparer le net (988) au montant facturé (1020)
  // bloquait à tort tous les dépôts réussis quand AFRIBAPAY_ENFORCE_AMOUNT=1.
  const remoteAmount = confirmed.gross_amount ?? confirmed.amount;
  const statusOk = isSuccessStatus(confirmed.status);
  const amountOk = typeof remoteAmount === "number" && Number.isFinite(remoteAmount)
    && Math.round(remoteAmount) === Math.round(expected);
  if (statusOk && amountOk) return true;
  logger.error(
    { paymentId: local.id, expected, remoteAmount, remoteStatus: confirmed.status, enforce },
    "AfribaPay: dépôt incohérent",
  );
  return !enforce;
}
