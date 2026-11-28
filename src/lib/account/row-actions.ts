/**
 * Which actions a Balances row can actually perform (pure, tested).
 *
 * A row's link must never open a screen that then refuses the member — a click that
 * goes nowhere is how someone ends up trading the wrong coin. Each action follows the
 * one rule its own screen applies:
 *  - Deposit: a network opens only when the coins can leave again
 *    (src/lib/account/deposit-options.ts). The deposit screen still re-checks
 *    member-level readiness (stage, holds, sender checks) and explains it there.
 *  - Withdraw: only coins Seeds has a tested signer for (src/lib/withdraw/catalog.ts).
 *  - Swap: only the pair the swap form can actually plan (src/lib/account/swap-link.ts).
 */
import { withdrawRoute, type DepositAsset, type DepositNetwork } from "./deposit-options";
import { withdrawCoin } from "@/lib/withdraw/catalog";
import { swapPairForRow, type SwapPair } from "./swap-link";

export type RowActions = { deposit: boolean; withdraw: boolean; swap: SwapPair | null };

/** The actions this coin on this network really has, for a member holding `held` of it. */
export function rowActions(asset: DepositAsset, net: DepositNetwork, held: number): RowActions {
  return {
    deposit: withdrawRoute(net) !== "none",
    withdraw: withdrawCoin(asset.symbol, net.id) !== null,
    swap: swapPairForRow(asset.symbol, net.id, held),
  };
}
