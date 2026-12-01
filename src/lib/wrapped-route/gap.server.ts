/** Read-only Uniswap quotes for wTXC / wISK / wZCU against USDC on Ethereum. Never signs or sends. */
import { ECOSYSTEM_TOKENS } from "@/lib/dex/ecosystem-tokens";
import { fromUnits, quoteRoutes, toUnits } from "@/lib/dex/quote.server";
import { DEX_NETWORKS } from "@/lib/dex/venues";
import { fetchOrderBook } from "@/lib/market.server";
import { compareGap, type GapVerdict, type WrappedSymbol } from "./gap-rules";

export const REFERENCE_USD = 100;
const PAIR_FOR: Record<WrappedSymbol, string> = { TXC: "TSD_TXC", ISK: "ISK_TSD", ZCU: "ZCU_TSD" };

export type WrappedGap = GapVerdict & {
  coin: WrappedSymbol;
  wrapped: string;
  seedsAsk: number | null;
  seedsBid: number | null;
  poolBuy: number | null;
  poolSell: number | null;
  referenceUsd: number;
};

export async function readWrappedGap(coin: WrappedSymbol): Promise<WrappedGap> {
  const token = ECOSYSTEM_TOKENS.find((t) => t.symbol === `w${coin}`);
  const usdc = DEX_NETWORKS.ethereum.hubs[0];
  const book = await fetchOrderBook(PAIR_FOR[coin]).catch(() => null);
  const seedsAsk = book?.asks.length ? Math.min(...book.asks.map((a) => a.price)) : null;
  const seedsBid = book?.bids.length ? Math.max(...book.bids.map((b) => b.price)) : null;
  let poolBuy: number | null = null;
  let poolSell: number | null = null;
  if (token && usdc) {
    try {
      const usdIn = toUnits(String(REFERENCE_USD), 6);
      const buy = (await quoteRoutes("ethereum", usdc, token.address, usdIn))[0];
      if (buy && buy.amountOut > 0n) {
        const coins = fromUnits(buy.amountOut, token.decimals);
        if (coins > 0) poolBuy = REFERENCE_USD / coins;
        const sell = (await quoteRoutes("ethereum", token.address, usdc, buy.amountOut))[0];
        if (sell && coins > 0) poolSell = fromUnits(sell.amountOut, 6) / coins;
      }
    } catch (e) {
      console.warn("[wrapped-gap] pool quote failed", coin, e);
    }
  }
  return { coin, wrapped: `w${coin}`, seedsAsk, seedsBid, poolBuy, poolSell, referenceUsd: REFERENCE_USD, ...compareGap({ seedsAsk, seedsBid, poolBuy, poolSell }) };
}
