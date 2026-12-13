import { swapCoin } from "@/lib/xchain/assets";
import type { RouteOption } from "./plan";

/** Dollar INPUT value, never the number of coins or the net output after fees. */
export const ETHEREUM_SWAP_MIN_USD = 3;

export function routeUsesEthereum(route: RouteOption): boolean {
  switch (route.kind) {
    case "across":
    case "circle":
    case "lifi": return true;
    case "dex": return route.network === "ethereum";
    case "two": return route.network === "ethereum" || swapCoin(route.coin)?.chain === "ETH";
    case "xchain": return swapCoin(route.from)?.chain === "ETH" || swapCoin(route.to)?.chain === "ETH";
    case "tsd":
    case "relay":
    case "hype_chain":
    case "wrapped_chain": return true;
    case "ston": return false;
  }
}

export function ethereumMinimumProblem(usesEthereum: boolean, inputUsd: number | null | undefined, allowUnknownDollarValue = false): string | null {
  if (!usesEthereum) return null;
  if (inputUsd == null && allowUnknownDollarValue) return null;
  if (inputUsd == null || !Number.isFinite(inputUsd) || inputUsd <= 0) {
    return "Couldn't check this swap's dollar size (Ethereum swaps must send at least $3 worth — not about your ETH balance). Get a fresh quote and try again.";
  }
  return inputUsd < ETHEREUM_SWAP_MIN_USD
    ? "Ethereum swaps must send at least $3 worth of coins (this is the swap size, not your ETH balance). Increase the amount and get a new quote."
    : null;
}

export function requireEthereumMinimum(usesEthereum: boolean, inputUsd: number | null | undefined, allowUnknownDollarValue = false): void {
  const why = ethereumMinimumProblem(usesEthereum, inputUsd, allowUnknownDollarValue);
  if (why) throw new Error(why);
}