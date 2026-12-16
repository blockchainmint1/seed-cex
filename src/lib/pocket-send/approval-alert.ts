/**
 * Audit RF1: wording of the team alert sent when an approved send records an error.
 * Pure (no I/O), tested. Callers send it best-effort; it never blocks or changes a send.
 */
/** One alert per purpose + error text in this window, so a member retrying doesn't flood the team. */
export const APPROVAL_ALERT_QUIET_MIN = 15;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const PURPOSE: Record<string, string> = {
  p2p_release: "P2P release", trade_leg: "Exchange trade payment", withdraw: "Withdrawal", swap_out: "Swap payment",
  loan_collateral: "Loan collateral", loan_funding: "Loan funding", loan_repay: "Loan repayment", order: "Order",
};

export type FailedApproval = {
  id: string; purpose: string; refId: string | null; userId: string;
  asset: string | null; amount: number | string | null; error: string; txid: string | null;
};

export function approvalFailureAlert(a: FailedApproval): string {
  const what = PURPOSE[a.purpose] ?? a.purpose;
  const amount = a.amount != null && a.asset ? ` · ${esc(String(a.amount))} ${esc(a.asset)}` : "";
  return [
    "⚠️ <b>Seeds</b> approved send failed",
    `${esc(what)}${amount}`,
    `Request ${esc(a.id.slice(0, 8))}${a.refId ? ` · ref ${esc(a.refId.slice(0, 8))}` : ""} · member ${esc(a.userId.slice(0, 8))}`,
    esc(a.error.slice(0, 300)),
    a.txid
      ? `A transaction id was saved (${esc(a.txid.slice(0, 16))}…). Check the network before anything is retried.`
      : "No transaction id was saved.",
    `The same failure is not repeated here for ${APPROVAL_ALERT_QUIET_MIN} minutes.`,
  ].join("\n");
}
