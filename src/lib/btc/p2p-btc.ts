/**
 * Real Bitcoin on P2P (pure, tested). A P2P Bitcoin sale sends BTC on the Bitcoin
 * network from the seller's own BTC pocket; the retired wBTC token is never used.
 */

/** The most one P2P Bitcoin release may pay in network fee (agent-chosen starting value, Bobby to confirm). Over it → refuse before anything is sent. */
export const BTC_MAX_SEND_FEE = 0.0001;

/** Why a signed Bitcoin release can't go out, or null. */
export function btcFeeProblem(feeSats: number): string | null {
  if (!Number.isFinite(feeSats) || feeSats <= 0) return "Couldn't work out the Bitcoin network fee. Nothing was sent.";
  if (feeSats > Math.round(BTC_MAX_SEND_FEE * 1e8)) {
    return `The Bitcoin network fee right now (${(feeSats / 1e8).toFixed(8)} BTC) is above Seeds' limit of ${BTC_MAX_SEND_FEE} BTC for one send. Nothing was sent. Try again when the network is quieter.`;
  }
  return null;
}

/** Real-Bitcoin P2P opens in stages, like Monero: beta testers first until a funded send test and the audit are done. */
export type P2pBtcStage = "testers" | "open";
export function p2pBtcStage(): P2pBtcStage { return "testers"; }
export function p2pBtcBlocker(tester = false, stage: P2pBtcStage = p2pBtcStage()): string | null {
  if (stage === "open" || tester) return null;
  return "Bitcoin on P2P is open to beta testers first while live send tests are completed.";
}
