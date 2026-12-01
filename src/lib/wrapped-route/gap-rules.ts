/**
 * Pure rules for comparing a Seeds order book with the wrapped coin's Uniswap pool (tested).
 * Display only: nothing here signs, sends or routes an order.
 */
export type WrappedSymbol = "TXC" | "ISK" | "ZCU";

/** Bridge fees Seeds pays to wrap/unwrap, in basis points. Seeds' private bridge route is agreed at 0% both ways. */
export const SEEDS_BRIDGE_FEE_BPS = { wrap: 0, unwrap: 0 } as const;

/** A gap smaller than this (after fees) is not worth a route: network fees and drift eat it. */
export const MIN_EDGE_PCT = 1;

export type GapInput = {
  /** Cheapest Seeds sell order, TSD (= $1) per coin. */
  seedsAsk: number | null;
  /** Best Seeds buy order, TSD per coin. */
  seedsBid: number | null;
  /** USDC paid per coin when buying the reference size on Uniswap. */
  poolBuy: number | null;
  /** USDC received per coin when selling the reference size on Uniswap. */
  poolSell: number | null;
  wrapFeeBps?: number;
  unwrapFeeBps?: number;
};

export type GapVerdict = {
  /** Effective cost per coin buying via Uniswap + unwrap. */
  poolBuyCost: number | null;
  /** Effective proceeds per coin via wrap + Uniswap sell. */
  poolSellProceeds: number | null;
  /** % cheaper to buy via Uniswap vs Seeds (positive = Uniswap better). */
  buyEdgePct: number | null;
  /** % more received selling via Uniswap vs Seeds (positive = Uniswap better). */
  sellEdgePct: number | null;
  bestBuy: "seeds" | "pool" | "unknown";
  bestSell: "seeds" | "pool" | "unknown";
};

const ok = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

export function compareGap(i: GapInput): GapVerdict {
  const unwrap = (i.unwrapFeeBps ?? SEEDS_BRIDGE_FEE_BPS.unwrap) / 10_000;
  const wrap = (i.wrapFeeBps ?? SEEDS_BRIDGE_FEE_BPS.wrap) / 10_000;
  // Buying via the pool: the unwrap fee shrinks the coins received, so each real coin costs more.
  const poolBuyCost = ok(i.poolBuy) && unwrap < 1 ? i.poolBuy / (1 - unwrap) : null;
  // Selling via the pool: the wrap fee shrinks the coins that reach the pool.
  const poolSellProceeds = ok(i.poolSell) && wrap < 1 ? i.poolSell * (1 - wrap) : null;
  const buyEdgePct = ok(i.seedsAsk) && poolBuyCost != null ? ((i.seedsAsk - poolBuyCost) / i.seedsAsk) * 100 : null;
  const sellEdgePct = ok(i.seedsBid) && poolSellProceeds != null ? ((poolSellProceeds - i.seedsBid) / i.seedsBid) * 100 : null;
  const pick = (edge: number | null, poolOk: boolean, seedsOk: boolean): GapVerdict["bestBuy"] => {
    if (edge != null) return edge >= MIN_EDGE_PCT ? "pool" : "seeds";
    if (poolOk && !seedsOk) return "pool";
    if (seedsOk && !poolOk) return "seeds";
    return "unknown";
  };
  return {
    poolBuyCost,
    poolSellProceeds,
    buyEdgePct,
    sellEdgePct,
    bestBuy: pick(buyEdgePct, poolBuyCost != null, ok(i.seedsAsk)),
    bestSell: pick(sellEdgePct, poolSellProceeds != null, ok(i.seedsBid)),
  };
}
