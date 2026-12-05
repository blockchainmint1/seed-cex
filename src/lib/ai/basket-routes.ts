/** Which kind of swap a basket move needs, and what a linked swap's status means for the move (pure, tested). */
import { DEX_TERMINAL } from "@/lib/dex/swap-rules";
import { WRAPPED_TERMINAL } from "@/lib/wrapped-route/chain-rules";

export type BasketRouteKind = "tsd_route" | "pool" | "wrapped";
export const WRAPPED_BASKET_COINS = new Set(["TXC", "ISK", "ZCU"]);

/** TSD route coins are the existing path; TXC/ISK/ZCU use the wrapped chain (buy) or native sell-back (sell); POOL: coins use a pool swap. */
export function basketRouteKind(swapCoin: string, tsdRoutable: boolean): BasketRouteKind | null {
  if (WRAPPED_BASKET_COINS.has(swapCoin)) return "wrapped";
  if (swapCoin.startsWith("POOL:")) return "pool";
  return tsdRoutable ? "tsd_route" : null;
}

export type MoveOutcome = "running" | "done" | "failed";
/** A linked swap only counts as done when it fully finished; every other ending stops the day. */
export function linkedOutcome(kind: BasketRouteKind, status: string): MoveOutcome {
  if (status === "done") return "done";
  const terminal: readonly string[] = kind === "pool" ? DEX_TERMINAL : kind === "wrapped" ? WRAPPED_TERMINAL : ["refunded", "kept_usdc", "failed"];
  return terminal.includes(status) ? "failed" : "running";
}

/** Plain words for a linked swap that ended without finishing. */
export function linkedFailText(kind: BasketRouteKind, status: string, error: string | null): string {
  if (error) return error;
  if (status === "kept_mid" || status === "kept_usdc") return "The swap stopped partway; the coins are in your own pocket.";
  if (kind !== "tsd_route" && ["declined", "expired", "cancelled"].includes(status)) return "The swap didn't start. Nothing was sent.";
  return "The swap failed.";
}
