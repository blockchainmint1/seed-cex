import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { getHomeCoinMarkets } from "@/lib/market.functions";
import { useServerFn } from "@tanstack/react-start";
import { getMyHmeLink } from "@/lib/hme-link.functions";
import { getAddressStats } from "@/lib/txc.functions";
import { getTsdBalance } from "@/lib/omni.functions";
import { getUtxoBalances } from "@/lib/utxo.functions";
import { getBtcBalance } from "@/lib/wrap.functions";
import { getEvmPortfolio } from "@/lib/evm.functions";
import { getMyExtraPocketBalances } from "@/lib/pockets/pockets.functions";
import { getReferencePrices } from "@/lib/cmc.functions";
import { DEPOSIT_ASSETS, pocketBalanceKey, type DepositAsset, type DepositNetwork } from "@/lib/account/deposit-options";
import { arrivingShown } from "@/lib/account/arriving";
import { staleBalances } from "@/lib/account/balance-as-of";

/** The member's active HME Wallet link (shared cache with the link card). */
export function usePocketLink() {
  const fetchLink = useServerFn(getMyHmeLink);
  return useQuery({ queryKey: ["hme-link"], queryFn: () => fetchLink() });
}

type Raw = {
  // `asOf` = set by the server only when the balance is an older copy (audit BL1).
  txc: { online: boolean; confirmed: number; arriving?: number; asOf?: number | null } | null;
  tsd: { online: boolean; balance: number; arriving?: number; asOf?: number | null } | null;
  utxo: { symbol: string; online: boolean; balance: number; arriving?: number; asOf?: number | null }[];
  btc: { online: boolean; confirmed: number; arriving?: number; asOf?: number | null } | null;
  evm: { chain: string; symbol: string; online: boolean; balance: number; asOf?: number | null }[];
  extra: { coin: string; address?: string; balance: number | null; arriving?: number }[];
};

export type BalanceRow = {
  asset: DepositAsset;
  net: DepositNetwork;
  address: string;
  balance: number | null;
  usd: number | null;
  /**
   * Coins seen on their way here but not in a block yet (0 = none). Shown as a grey
   * note only: never part of balance, usd, the total, "Available" or any spend.
   */
  arriving: number;
};

const EXTRA = ["DOGE", "BCH", "ZEC", "XRP", "TRX", "SOL", "XMR", "XLM", "TON", "SUI"];

/** Live balances of every coin at the pocket's receive addresses, plus USD estimates. */
export function usePocketBalances(addresses: Record<string, string> | undefined, linkId: string | undefined) {
  const txcRead = useServerFn(getAddressStats);
  const tsdRead = useServerFn(getTsdBalance);
  const utxoRead = useServerFn(getUtxoBalances);
  const btcRead = useServerFn(getBtcBalance);
  const evmRead = useServerFn(getEvmPortfolio);
  const extraRead = useServerFn(getMyExtraPocketBalances);
  const priceRead = useServerFn(getReferencePrices);
  const a = addresses ?? {};
  const hasExtra = EXTRA.some((c) => Boolean(a[c]));
  // Balances come from Seeds' shared copy (up to a minute old); Refresh asks the chains again.
  const freshNext = useRef(false);

  const balances = useQuery({
    queryKey: ["hme-pocket-balances", linkId, addresses],
    enabled: Boolean(linkId && addresses),
    refetchInterval: 120_000,
    queryFn: async (): Promise<Raw> => {
      const fresh = freshNext.current;
      freshNext.current = false;
      const r = await Promise.allSettled([
        a.TXC ? txcRead({ data: { address: a.TXC, fresh } }) : Promise.resolve(null),
        a.TXC ? tsdRead({ data: { address: a.TXC, fresh } }) : Promise.resolve(null),
        utxoRead({ data: { ltcAddress: a.LTC, iskAddress: a.ISK, fresh } }),
        a.BTC ? btcRead({ data: { address: a.BTC, fresh } }) : Promise.resolve(null),
        a.EVM ? evmRead({ data: { address: a.EVM, fresh } }) : Promise.resolve(null),
        hasExtra ? extraRead({ data: { fresh } }) : Promise.resolve([]),
      ]);
      const v = <T,>(x: PromiseSettledResult<T>, d: T) => (x.status === "fulfilled" ? x.value : d);
      const extra = v(r[5], []);
      return {
        txc: v(r[0], null) as Raw["txc"],
        tsd: v(r[1], null) as Raw["tsd"],
        utxo: (v(r[2], []) ?? []) as Raw["utxo"],
        btc: v(r[3], null) as Raw["btc"],
        evm: (v(r[4], []) ?? []) as Raw["evm"],
        extra: Array.isArray(extra) ? (extra as Raw["extra"]) : [],
      };
    },
  });
  const prices = useQuery({ queryKey: ["reference-prices"], queryFn: () => priceRead(), staleTime: 60_000, refetchInterval: 120_000 });
  // ISK/ZCU (no CoinMarketCap price) are valued at Seeds' own order-book last trade (or book mid).
  const homeRead = useServerFn(getHomeCoinMarkets);
  const home = useQuery({ queryKey: ["home-coin-markets"], queryFn: () => homeRead(), staleTime: 60_000, refetchInterval: 120_000 });

  const d = balances.data;
  const priceOf = (symbol: string): number | null => {
    if (symbol === "TSD") return 1;
    const q = prices.data?.quotes.find((p) => p.symbol === symbol)?.price;
    if (q != null && Number.isFinite(q)) return q;
    const own = home.data?.find((m) => m.base === symbol)?.price;
    if (own != null && Number.isFinite(own) && own > 0) return own;
    return symbol === "USDC" || symbol === "USDT" ? 1 : null;
  };
  const balanceOf = (asset: DepositAsset, net: DepositNetwork): number | null => {
    if (!d) return null;
    if (net.id === "txc-omni") return d.tsd?.online ? d.tsd.balance : null;
    if (net.id === "txc") return d.txc?.online ? d.txc.confirmed : null;
    if (net.id === "btc") return d.btc?.online ? d.btc.confirmed : null;
    if (net.id === "ltc" || net.id === "isk") {
      const u = d.utxo.find((x) => x.symbol === asset.symbol);
      return u?.online ? u.balance : null;
    }
    if (net.evmChain) {
      const e = d.evm.find((x) => x.chain === net.evmChain && x.symbol === asset.symbol);
      return e?.online ? e.balance : null;
    }
    return d.extra.find((x) => x.coin === pocketBalanceKey(asset, net))?.balance ?? null;
  };
  const arrivingOf = (asset: DepositAsset, net: DepositNetwork): number => {
    if (!d) return 0;
    const sym = asset.symbol;
    if (net.id === "txc-omni") return d.tsd?.online ? arrivingShown(sym, d.tsd.arriving) : 0;
    if (net.id === "txc") return d.txc?.online ? arrivingShown(sym, d.txc.arriving) : 0;
    if (net.id === "btc") return d.btc?.online ? arrivingShown(sym, d.btc.arriving) : 0;
    if (net.id === "ltc" || net.id === "isk") {
      const u = d.utxo.find((x) => x.symbol === sym);
      return u?.online ? arrivingShown(sym, u.arriving) : 0;
    }
    // EVM networks settle in seconds; Seeds reads them as they land.
    if (net.evmChain) return 0;
    const x = d.extra.find((e) => e.coin === pocketBalanceKey(asset, net));
    return x && x.balance != null ? arrivingShown(sym, x.arriving) : 0;
  };

  const rows: BalanceRow[] = [];
  for (const asset of DEPOSIT_ASSETS)
    for (const net of asset.networks) {
      const address = a[net.pocket];
      if (!address) continue;
      const balance = balanceOf(asset, net);
      const price = priceOf(asset.symbol);
      rows.push({ asset, net, address, balance, usd: balance != null && price != null ? balance * price : null, arriving: arrivingOf(asset, net) });
    }
  const total = rows.reduce((s, r) => s + (r.usd ?? 0), 0);
  const unpriced = rows.some((r) => (r.balance ?? 0) > 0 && r.usd == null);
  const refreshNow = () => {
    freshNext.current = true;
    return balances.refetch();
  };
  // Balances that are an older copy because the network couldn't be read (audit BL1).
  const stale = d ? staleBalances([
    d.txc && { symbol: "TXC", ...d.txc },
    d.tsd && { symbol: "TSD", ...d.tsd },
    d.btc && { symbol: "BTC", ...d.btc },
    ...d.utxo,
    ...d.evm,
  ]) : null;
  return { balances, prices, rows, total, unpriced, refreshNow, stale };
}

export const fmtCoin = (n: number | null) => (n == null ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: 8 }));
export const fmtUsd = (n: number | null) =>
  n == null ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n < 1 && n > 0 ? 4 : 2 });
