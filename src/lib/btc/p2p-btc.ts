import { pathStage } from "@/lib/paths/state";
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

/** Real-Bitcoin P2P opened in stages, like Monero. Bobby, Dec 25 2026: open to all members. */
export type P2pBtcStage = "review" | "testers" | "open";
export function p2pBtcStage(): P2pBtcStage { return pathStage("p2p_btc"); }
export function p2pBtcBlocker(tester = false, stage: P2pBtcStage = p2pBtcStage()): string | null {
  if (stage === "open" || (stage === "testers" && tester)) return null;
  return "Bitcoin on P2P isn't open to all members right now.";
}
