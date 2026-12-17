// Starter bundles: coins Seeds sends to a member's own trading pocket for one price (Bobby, Dec 17 2026).
// Contents are dollar amounts at the moment of delivery. Pure rules, tested in bundles.test.ts.

export type BundleItem = { coin: "TXC" | "ISK" | "ZCU" | "TSD" | "ETH"; network: "texitcoin" | "iskcoin" | "zerochill" | "ethereum" | "base"; usd: number; label: string };
export type Bundle = {
  id: "starter" | "trader";
  name: string;
  /** Dollars charged, or null while Bobby has not set it. */
  priceUsd: number | null;
  blurb: string;
  items: readonly BundleItem[];
  /** Non-coin extras that come with the bundle. */
  extras: readonly string[];
};

export const BUNDLES: readonly Bundle[] = [
  {
    id: "starter", name: "Starter", priceUsd: 10,
    blurb: "Enough network-fee money to make your first trades.",
    items: [
      { coin: "TXC", network: "texitcoin", usd: 5, label: "TXC" },
      { coin: "ETH", network: "ethereum", usd: 4, label: "ETH on Ethereum" },
      { coin: "ETH", network: "base", usd: 1, label: "ETH on Base" },
    ],
    extras: [],
  },
  {
    id: "trader", name: "Trader", priceUsd: 399,
    blurb: "A funded pocket in the three ecosystem coins, plus the class and a month of Plus.",
    items: [
      { coin: "TXC", network: "texitcoin", usd: 100, label: "TXC" },
      { coin: "ISK", network: "iskcoin", usd: 100, label: "ISK" },
      { coin: "ZCU", network: "zerochill", usd: 100, label: "ZCU" },
      { coin: "TSD", network: "texitcoin", usd: 64, label: "TSD" },
      { coin: "ETH", network: "ethereum", usd: 25, label: "ETH on Ethereum" },
      { coin: "ETH", network: "base", usd: 10, label: "ETH on Base" },
    ],
    extras: ["The next To the Moon class, free", "Bundle coins cover the class trade deposit — nothing extra to pay", "One month of Seeds Plus"],
  },
];

export const bundleById = (id: string | null | undefined): Bundle | null => BUNDLES.find((b) => b.id === id) ?? null;
/** Dollars of coins in a bundle. */
export const bundleCoinValue = (b: Bundle) => b.items.reduce((s, i) => s + i.usd, 0);

/**
 * Bundles are shown but cannot be bought until every price is set, the wallet Seeds sends from is funded,
 * delivery is built and the auditor has cleared it. Never take a bundle payment before then.
 */
export const BUNDLES_ON_SALE = false;
export const bundleBuyable = (b: Bundle) => BUNDLES_ON_SALE && b.priceUsd != null && b.priceUsd > 0;
