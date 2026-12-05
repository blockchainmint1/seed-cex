import { getPair } from "@/lib/chains";

export const ACTIVITY_TABS = ["all", "open", "orders", "trades", "swaps", "p2p", "deposits", "withdrawals", "ai"] as const;
export type ActivityTab = (typeof ACTIVITY_TABS)[number];
export type ActivitySearch = { tab?: ActivityTab; coin?: string };

export function activitySearch(s: Record<string, unknown>): ActivitySearch {
  const result: ActivitySearch = {};
  if (typeof s['tab'] === "string" && (ACTIVITY_TABS as readonly string[]).includes(s['tab'])) result.tab = s['tab'] as ActivityTab;
  if (typeof s['coin'] === "string") {
    const coin = s['coin'].trim().toUpperCase();
    if (coin && coin.length <= 80 && !/[\x00-\x1f\x7f]/.test(coin)) result.coin = coin;
  }
  return result;
}

export function activityPairMatches(pair: string, coin: string): boolean {
  if (!coin) return true;
  try {
    const p = getPair(pair);
    return [p.base, p.quote].some((symbol) => symbol.toUpperCase() === coin.trim().toUpperCase());
  } catch {
    return false;
  }
}