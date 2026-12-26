/**
 * Chain + asset registry.
 *
 * Client-safe: addresses, decimals, and labels only. RPC calls live in
 * `evm.server.ts` / `rpc.server.ts` so browser tabs never hammer endpoints
 * directly.
 */

import { ECOSYSTEM_TOKENS } from "@/lib/dex/ecosystem-tokens";
import { pathStage } from "@/lib/paths/state";

export type ChainId = "txc" | "ethereum" | "base" | "bsc" | "ltc" | "isk" | "zcu" | "btc" | "pulsechain" | "hyperevm" | "avalanche";

/** Every settlement leg Seeds can deliver on-chain. */
export type LegId =
  | "txc"
  | "tsd"
  | "usdc"
  | "usdt"
  | "pyusd"
  | "ltc"
  | "isk"
  | "zcu"
  | "wbtc"
  | "wltc"
  | "weth"
  | "pls"
  | "hex"
  | "phex"
  | "hype"
  | "avax"
  | "xmr"
  /** Real Bitcoin on the Bitcoin network, for P2P and the native BTC/TSD order book. */
  | "btc";

/** HEX's contract: the same address on Ethereum and PulseChain, but two separate coins with their own prices. */
export const HEX_CONTRACT = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
/** PayPal USD on Ethereum, verified against Paxos' registry and the contract's own name, symbol and decimals. */
export const PYUSD_CONTRACT = "0x6c3ea9036406852006290770BEdFcAbA0e23A0e8";

export type AssetDef = {
  symbol: string;
  /** null = the chain's native coin */
  contract: string | null;
  decimals: number;
  /** Omni Layer property id, for tokens that live on the TEXITcoin L2. */
  omniPropertyId?: number;
};

export type ChainDef = {
  id: ChainId;
  name: string;
  /** EVM numeric chain id; null for UTXO chains */
  evmChainId: number | null;
  nativeSymbol: string;
  /** base58 P2PKH version byte — legacy UTXO chains only */
  p2pkhVersion?: number;
  /** bech32 HRP — native-segwit UTXO chains only (BTC) */
  bech32Hrp?: string;
  /** BIP-44 branch used for the *shared* trading account on this chain. */
  sharedPath: string;
  assets: AssetDef[];
  explorer: string;
};

/** Litecoin's SLIP-0044 coin type. ISK is a Litecoin fork and inherits it. */
const LTC_COIN_TYPE = 2;

export const CHAINS: ChainDef[] = [
  {
    id: "txc",
    name: "TEXITcoin",
    evmChainId: null,
    nativeSymbol: "TXC",
    p2pkhVersion: 66,
    // SLIP-0044 coin type 696969, matching wallet.texitcoin.org
    sharedPath: "m/44'/696969'/1106'/0/0",
    assets: [
      { symbol: "TXC", contract: null, decimals: 8 },
      // Texas Stable Dollar — Omni Layer property #39 on TEXITcoin.
      { symbol: "TSD", contract: null, decimals: 8, omniPropertyId: 39 },
      // TEXITcoin wrapped BTC/ETH/LTC are retired; retain their leg ids only for history.
    ],
    explorer: "https://mempool.texitcoin.org/address/",
  },
  {
    id: "base",
    name: "Base",
    evmChainId: 8453,
    nativeSymbol: "ETH",
    sharedPath: "m/44'/60'/9'/0/0",
    assets: [
      { symbol: "ETH", contract: null, decimals: 18 },
      { symbol: "USDC", contract: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6 },
      { symbol: "USDT", contract: "0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2", decimals: 6 },
    ],
    explorer: "https://basescan.org/address/",
  },
  {
    id: "ethereum",
    name: "Ethereum",
    evmChainId: 1,
    nativeSymbol: "ETH",
    sharedPath: "m/44'/60'/9'/0/0",
    assets: [
      { symbol: "ETH", contract: null, decimals: 18 },
      { symbol: "USDC", contract: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", decimals: 6 },
      { symbol: "USDT", contract: "0xdAC17F958D2ee523a2206206994597C13D831ec7", decimals: 6 },
      { symbol: "PYUSD", contract: PYUSD_CONTRACT, decimals: 6 },
      { symbol: "HEX", contract: HEX_CONTRACT, decimals: 8 },
      ...ECOSYSTEM_TOKENS.map((t) => ({ symbol: t.symbol, contract: t.address, decimals: t.decimals })),
    ],
    explorer: "https://etherscan.io/address/",
  },
  {
    id: "bsc",
    name: "BNB Chain",
    evmChainId: 56,
    nativeSymbol: "BNB",
    sharedPath: "m/44'/60'/9'/0/0",
    assets: [
      { symbol: "BNB", contract: null, decimals: 18 },
      { symbol: "USDC", contract: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", decimals: 18 },
      { symbol: "USDT", contract: "0x55d398326f99059fF775485246999027B3197955", decimals: 18 },
    ],
    explorer: "https://bscscan.com/address/",
  },
  {
    id: "ltc",
    name: "Litecoin",
    evmChainId: null,
    nativeSymbol: "LTC",
    p2pkhVersion: 48,
    sharedPath: `m/44'/${LTC_COIN_TYPE}'/9'/0/0`,
    assets: [{ symbol: "LTC", contract: null, decimals: 8 }],
    explorer: "https://blockchair.com/litecoin/address/",
  },
  {
    id: "isk",
    name: "Iskandercoin",
    evmChainId: null,
    nativeSymbol: "ISK",
    p2pkhVersion: 45,
    sharedPath: "m/44'/969696'/1106'/0/0",
    assets: [{ symbol: "ISK", contract: null, decimals: 8 }],
    explorer: "https://explorer.iskandercoin.com/address/",
  },
  {
    // Bitcoin mainnet, BIP-84 native segwit. Sends use the owner's Bitcoin pocket, never a wrap issuer.
    id: "btc",
    name: "Bitcoin",
    evmChainId: null,
    nativeSymbol: "BTC",
    bech32Hrp: "bc",
    sharedPath: "m/84'/0'/9'/0/0",
    assets: [{ symbol: "BTC", contract: null, decimals: 8 }],
    explorer: "https://mempool.space/address/",
  },
  {
    id: "zcu",
    name: "ZeroChill",
    evmChainId: 90031273,
    nativeSymbol: "ZCU",
    sharedPath: "m/44'/60'/9'/0/0",
    assets: [{ symbol: "ZCU", contract: null, decimals: 18 }],
    explorer: "https://explorer.zerochill.com/address/",
  },
  {
    // PulseChain: an EVM network (chain 369), so the member's one EVM pocket address works here too.
    // HEX on PulseChain is shown as "pHEX" so it is never confused with HEX on Ethereum.
    id: "pulsechain",
    name: "PulseChain",
    evmChainId: 369,
    nativeSymbol: "PLS",
    sharedPath: "m/44'/60'/9'/0/0",
    assets: [
      { symbol: "PLS", contract: null, decimals: 18 },
      { symbol: "pHEX", contract: HEX_CONTRACT, decimals: 8 },
    ],
    explorer: "https://scan.pulsechain.com/address/",
  },
  {
    // HyperEVM: Hyperliquid's Ethereum-style network (chain 999). HYPE is its native coin, and the
    // member's one EVM pocket address works here too. HyperCore (Hyperliquid's own order-book chain)
    // is not supported: Seeds only reads and sends HYPE on HyperEVM.
    id: "hyperevm",
    name: "HyperEVM (Hyperliquid)",
    evmChainId: 999,
    nativeSymbol: "HYPE",
    sharedPath: "m/44'/60'/9'/0/0",
    assets: [{ symbol: "HYPE", contract: null, decimals: 18 }],
    explorer: "https://hyperevmscan.io/address/",
  },
  {
    // Avalanche C-Chain: Ethereum-style (chain 43114); same EVM pocket address. X/P-Chains are not supported.
    id: "avalanche",
    name: "Avalanche C-Chain",
    evmChainId: 43114,
    nativeSymbol: "AVAX",
    sharedPath: "m/44'/60'/9'/0/0",
    assets: [{ symbol: "AVAX", contract: null, decimals: 18 }],
    explorer: "https://snowtrace.io/address/",
  },
];

export const CHAIN_IDS = CHAINS.map((c) => c.id) as [ChainId, ...ChainId[]];

export function getChain(id: string): ChainDef {
  const chain = CHAINS.find((c) => c.id === id);
  if (!chain) throw new Error(`Unknown chain: ${id}`);
  return chain;
}

export function isEvmChain(id: string): boolean {
  return getChain(id).evmChainId !== null;
}

/** UTXO chains Seeds can build and sign legacy P2PKH spends on. */
export const UTXO_CHAIN_IDS = ["txc", "ltc", "isk"] as const;
export type UtxoChainId = (typeof UTXO_CHAIN_IDS)[number];

export function isUtxoChain(id: string): id is UtxoChainId {
  return (UTXO_CHAIN_IDS as readonly string[]).includes(id);
}

/** Preset authorization windows. Short by default — that is the whole point. */
export const EXPIRY_PRESETS = [
  { label: "1 hour", hours: 1 },
  { label: "6 hours", hours: 6 },
  { label: "24 hours", hours: 24 },
  { label: "3 days", hours: 72 },
  { label: "7 days", hours: 168 },
  { label: "30 days", hours: 720 },
] as const;

/* ---------------------------------- legs ---------------------------------- */

export type LegKind = "utxo" | "omni" | "evm" | "xmr" | "btc";

export type LegDef = {
  id: LegId;
  symbol: string;
  kind: LegKind;
  /** For utxo/omni legs: the single chain it settles on. */
  chain?: ChainId;
  /** For EVM legs: which chains can deliver it. */
  evmChains?: ChainId[];
  /** EVM native-coin leg (ZCU) rather than an ERC-20 transfer. */
  native?: boolean;
};

export const LEGS: Record<LegId, LegDef> = {
  txc: { id: "txc", symbol: "TXC", kind: "utxo", chain: "txc" },
  ltc: { id: "ltc", symbol: "LTC", kind: "utxo", chain: "ltc" },
  isk: { id: "isk", symbol: "ISK", kind: "utxo", chain: "isk" },
  tsd: { id: "tsd", symbol: "TSD", kind: "omni", chain: "txc" },
  usdc: { id: "usdc", symbol: "USDC", kind: "evm", evmChains: ["base", "ethereum", "bsc"] },
  usdt: { id: "usdt", symbol: "USDT", kind: "evm", evmChains: ["base", "ethereum", "bsc"] },
  pyusd: { id: "pyusd", symbol: "PYUSD", kind: "evm", evmChains: ["ethereum"] },
  zcu: { id: "zcu", symbol: "ZCU", kind: "evm", evmChains: ["zcu"], native: true },
  wbtc: { id: "wbtc", symbol: "wBTC", kind: "omni", chain: "txc" },
  wltc: { id: "wltc", symbol: "wLTC", kind: "omni", chain: "txc" },
  weth: { id: "weth", symbol: "wETH", kind: "omni", chain: "txc" },
  pls: { id: "pls", symbol: "PLS", kind: "evm", evmChains: ["pulsechain"], native: true },
  hex: { id: "hex", symbol: "HEX", kind: "evm", evmChains: ["ethereum"] },
  phex: { id: "phex", symbol: "pHEX", kind: "evm", evmChains: ["pulsechain"] },
  hype: { id: "hype", symbol: "HYPE", kind: "evm", evmChains: ["hyperevm"], native: true },
  avax: { id: "avax", symbol: "AVAX", kind: "evm", evmChains: ["avalanche"], native: true },
  xmr: { id: "xmr", symbol: "XMR", kind: "xmr" },
  btc: { id: "btc", symbol: "BTC", kind: "btc", chain: "btc" },
};

/** Every leg that settles as an Omni property on TEXITcoin. */
export const OMNI_LEG_IDS = ["tsd", "wbtc", "wltc", "weth"] as const;
export type OmniLegId = (typeof OMNI_LEG_IDS)[number];

export function isOmniLeg(id: string): id is OmniLegId {
  return (OMNI_LEG_IDS as readonly string[]).includes(id);
}

/** Symbol + Omni property id for a leg that lives on the TEXITcoin L2. */
export function omniLegAsset(leg: OmniLegId): { symbol: string; propertyId: number } {
  const retired = retiredLegProblem(leg);
  if (retired) throw new Error(retired);
  const symbol = LEGS[leg].symbol;
  const asset = getChain("txc").assets.find((a) => a.symbol === symbol);
  if (!asset?.omniPropertyId) throw new Error(`No Omni property configured for ${symbol}`);
  return { symbol, propertyId: asset.omniPropertyId };
}

export function getLeg(id: string): LegDef {
  const leg = LEGS[id as LegId];
  if (!leg) throw new Error(`Unknown settlement leg: ${id}`);
  return leg;
}

/**
 * Coins that no longer exist (Bobby, Dec 17 2026: all three TEXITcoin wraps are gone). Old records keep the id;
 * nothing new may be promised or settled in one.
 */
export const RETIRED_LEG_IDS: readonly LegId[] = ["wbtc", "weth", "wltc"];

export function retiredLegProblem(leg: string): string | null {
  return (RETIRED_LEG_IDS as readonly string[]).includes(leg)
    ? "TEXITcoin wrapped Bitcoin, Ether and Litecoin are retired. Use the coin on its own network instead. Nothing was sent."
    : null;
}

/**
 * BTC / TSD order book with real Bitcoin settlement. The owner's "btc_market" switch (Admin → Trading → Paths):
 * off, early-access accounts only, or every member. Never audited and never run with real Bitcoin when the
 * early-access stage was added (Dec 25 2026, second audit round).
 */
export type NativeBtcMarketStage = "review" | "testers" | "open";
export function nativeBtcMarketStage(): NativeBtcMarketStage { return pathStage("btc_market"); }
/** `earlyAccess`: the member placing the order is in the early-access group. */
export function nativeBtcMarketProblem(earlyAccess = false, stage: NativeBtcMarketStage = nativeBtcMarketStage()): string | null {
  if (stage === "open" || (stage === "testers" && earlyAccess)) return null;
  return stage === "testers"
    ? "The BTC / TSD order book is open to early-access accounts only while real Bitcoin settlement is tested. An order you placed here earlier is off the book until it reopens; it is still yours and you can cancel it. Nothing was placed."
    : "The BTC / TSD order book is paused while real Bitcoin settlement is reviewed and tested. Bitcoin will be sent on the Bitcoin network, not TEXITcoin. Nothing was placed.";
}

/**
 * The switch on a two-sided market, asked for one leg of a matched trade (pure). Before any payment
 * has left, a closed market refuses the leg and both sides keep their coins. Once the first payment
 * is on its way the switch is no longer asked: the second payment must still go out.
 */
export function legGateProblem(p: { firstSentAt: string | null; problem: string | null }): string | null {
  return p.firstSentAt ? null : p.problem;
}

/** Why this market can't take this member's new orders, or null. Pure; the server refuses on it and the trade page shows it. */
export function retiredMarketProblem(pair: { label: string; baseLeg: string; quoteLeg: string }, earlyAccess = false): string | null {
  if (pair.baseLeg === "btc" || pair.quoteLeg === "btc") return nativeBtcMarketProblem(earlyAccess);
  const gone = [pair.baseLeg, pair.quoteLeg].find((l) => (RETIRED_LEG_IDS as readonly string[]).includes(l));
  if (!gone) return null;
  return `The ${pair.label} order book is paused. It settled in ${LEGS[gone as LegId].symbol}, which no longer exists. Nothing was placed. Use Swap for supported coins on their own networks.`;
}

/* ---------------------------------- pairs --------------------------------- */

/** The Omni property id of TSD, the exchange's native settlement dollar. */
export const TSD_PROPERTY_ID = 39;

export type PairId =
  | "TSD_TXC"
  | "TSD_USDC"
  | "LTC_TSD"
  | "ISK_TSD"
  | "ZCU_TSD"
  | "BTC_TSD"
  | "ETH_TSD"
  | "PLS_TSD"
  | "HEX_TSD"
  | "PHEX_TSD"
  | "HYPE_TSD"
  | "AVAX_TSD";

/** Coins with an exchange order-book pair. XMR is P2P-only and PYUSD is pool-only, not exchange escrow legs. */
export type ExchangeLegId = Exclude<LegId, "xmr" | "pyusd">;

export type PairDef = {
  id: PairId;
  /** URL segment under /trade */
  slug: string;
  label: string;
  /** The asset being bought and sold — order sizes are denominated in it. */
  base: string;
  /** The asset the price is quoted in. */
  quote: string;
  /** Escrow leg that delivers the base asset. */
  baseLeg: ExchangeLegId;
  /** Escrow leg that delivers the quote asset. */
  quoteLeg: ExchangeLegId;
  blurb: string;
  /** Both legs settle on the TEXITcoin chain. */
  native: boolean;
  /** Decimal places for prices (tiny-priced coins like PLS need more). Default 5. */
  priceDigits?: number;
};

export const PAIRS: PairDef[] = [
  {
    id: "TSD_TXC",
    slug: "tsd-txc",
    label: "TXC / TSD",
    base: "TXC",
    quote: "TSD",
    baseLeg: "txc",
    quoteLeg: "tsd",
    blurb:
      "TEXITcoin against the Texas Stable Dollar — both legs settle on the TEXITcoin chain, no bridge in the middle.",
    native: true,
  },
  {
    id: "TSD_USDC",
    slug: "tsd-usdc",
    label: "TSD / USDC",
    base: "TSD",
    quote: "USDC",
    baseLeg: "tsd",
    quoteLeg: "usdc",
    blurb: "The Texas Stable Dollar against USDC — Omni #39 on one side, EVM stablecoin on the other.",
    native: false,
  },
  {
    id: "LTC_TSD",
    slug: "ltc-tsd",
    label: "LTC / TSD",
    base: "LTC",
    quote: "TSD",
    baseLeg: "ltc",
    quoteLeg: "tsd",
    blurb: "Litecoin priced in Texas Stable Dollars, settled peer to peer on both chains.",
    native: false,
  },
  {
    id: "ISK_TSD",
    slug: "isk-tsd",
    label: "ISK / TSD",
    base: "ISK",
    quote: "TSD",
    baseLeg: "isk",
    quoteLeg: "tsd",
    blurb: "Iskandercoin priced in Texas Stable Dollars, settled through our own ISK node.",
    native: false,
  },
  {
    id: "ZCU_TSD",
    slug: "zcu-tsd",
    label: "ZCU / TSD",
    base: "ZCU",
    quote: "TSD",
    baseLeg: "zcu",
    quoteLeg: "tsd",
    blurb: "ZeroChill priced in Texas Stable Dollars — native ZCU transfers on the ZeroChill network.",
    native: false,
  },
  {
    id: "BTC_TSD",
    slug: "btc-tsd",
    label: "BTC / TSD",
    base: "BTC",
    quote: "TSD",
    baseLeg: "btc",
    quoteLeg: "tsd",
    blurb: "Real Bitcoin priced in Texas Stable Dollars — BTC on Bitcoin, TSD on TEXITcoin. Opening waits for review and a funded test.",
    native: false,
  },
  {
    id: "ETH_TSD",
    slug: "eth-tsd",
    label: "ETH / TSD",
    base: "ETH",
    quote: "TSD",
    baseLeg: "weth",
    quoteLeg: "tsd",
    blurb: "ETH/TSD is paused: its TEXITcoin wrapped Ether is retired. Native ETH deposits, withdrawals and supported swaps remain separate.",
    native: false,
  },
  {
    id: "PLS_TSD",
    slug: "pls-tsd",
    label: "PLS / TSD",
    base: "PLS",
    quote: "TSD",
    baseLeg: "pls",
    quoteLeg: "tsd",
    blurb: "PulseChain's PLS priced in Texas Stable Dollars — native PLS transfers on PulseChain, TSD on TEXITcoin.",
    native: false,
    priceDigits: 10,
  },
  {
    id: "HEX_TSD",
    slug: "hex-tsd",
    label: "HEX / TSD",
    base: "HEX",
    quote: "TSD",
    baseLeg: "hex",
    quoteLeg: "tsd",
    blurb: "HEX on Ethereum priced in Texas Stable Dollars — the original HEX token, sent on Ethereum.",
    native: false,
    priceDigits: 8,
  },
  {
    id: "PHEX_TSD",
    slug: "phex-tsd",
    label: "pHEX / TSD",
    base: "pHEX",
    quote: "TSD",
    baseLeg: "phex",
    quoteLeg: "tsd",
    blurb: "HEX on PulseChain (pHEX) priced in Texas Stable Dollars — a separate coin from Ethereum HEX, sent on PulseChain.",
    native: false,
    priceDigits: 8,
  },
  {
    id: "HYPE_TSD",
    slug: "hype-tsd",
    label: "HYPE / TSD",
    base: "HYPE",
    quote: "TSD",
    baseLeg: "hype",
    quoteLeg: "tsd",
    blurb: "Hyperliquid (HYPE) priced in Texas Stable Dollars — the real HYPE, sent on HyperEVM (never the Solana copycats).",
    native: false,
    priceDigits: 4,
  },
  {
    id: "AVAX_TSD",
    slug: "avax-tsd",
    label: "AVAX / TSD",
    base: "AVAX",
    quote: "TSD",
    baseLeg: "avax",
    quoteLeg: "tsd",
    blurb: "Avalanche (AVAX) priced in Texas Stable Dollars — sent on Avalanche's C-Chain.",
    native: false,
    priceDigits: 4,
  },
];

export const PAIR_IDS = PAIRS.map((p) => p.id) as [PairId, ...PairId[]];

export function getPair(id: string): PairDef {
  const pair = PAIRS.find((p) => p.id === id || p.slug === id);
  if (!pair) throw new Error(`Unknown pair: ${id}`);
  return pair;
}

/** Decimals a pair's prices are shown with wherever a price appears (terminal, activity, admin, home). */
export const DEFAULT_PRICE_DIGITS = 5;
export function priceDigitsFor(pairId: string): number {
  return PAIRS.find((p) => p.id === pairId)?.priceDigits ?? DEFAULT_PRICE_DIGITS;
}
/** SEEDS-006: a price in its own pair's precision, so two order prices that differ never render the same. */
export function fmtPairPrice(value: number | string, pairId: string): string {
  const n = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(n)) return "—";
  // Orders are stored to 8 decimals. Show the pair's precision, and more when this price needs it.
  const needed = (n.toFixed(8).replace(/0+$/, "").split(".")[1] ?? "").length;
  return n.toFixed(Math.max(priceDigitsFor(pairId), needed));
}
/** SEEDS-011: what a pair's price is quoted in, read from the pair itself: "TSD per TXC". */
export function priceUnitLabel(pairId: string): string {
  const p = PAIRS.find((x) => x.id === pairId);
  return p ? `${p.quote} per ${p.base}` : "";
}
/** The market whose last price the home pages show. */
export const HOME_PRICE_PAIR: PairId = "TSD_TXC";
