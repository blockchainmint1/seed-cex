// Starter bundles: a matching P2P seller supplies the coins; Seeds facilitates, never sells them (Bobby, Dec 17 2026).
// Contents are dollar allocations; a seller's fixed quote must bind exact coin amounts before payment. Pure rules, tested in bundles.test.ts.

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
    id: "starter", name: "Starter", priceUsd: 99,
    blurb: "TSD for your first trades, plus network-fee money.",
    items: [
      { coin: "TXC", network: "texitcoin", usd: 5, label: "TXC" },
      { coin: "ETH", network: "ethereum", usd: 4, label: "ETH on Ethereum" },
      { coin: "ETH", network: "base", usd: 1, label: "ETH on Base" },
      { coin: "TSD", network: "texitcoin", usd: 89, label: "TSD" },
    ],
    extras: [],
  },
  {
    id: "trader", name: "Trader", priceUsd: 399,
    blurb: "A funded pocket in the three ecosystem coins, plus the class and a month of Seeds Starter.",
    items: [
      { coin: "TXC", network: "texitcoin", usd: 100, label: "TXC" },
      { coin: "ISK", network: "iskcoin", usd: 100, label: "ISK" },
      { coin: "ZCU", network: "zerochill", usd: 100, label: "ZCU" },
      { coin: "TSD", network: "texitcoin", usd: 64, label: "TSD" },
      { coin: "ETH", network: "ethereum", usd: 25, label: "ETH on Ethereum" },
      { coin: "ETH", network: "base", usd: 10, label: "ETH on Base" },
    ],
    extras: ["The next To the Moon class, free", "Bundle coins cover the class trade deposit — nothing extra to pay", "One month of Seeds Starter"],
  },
];

export const bundleById = (id: string | null | undefined): Bundle | null => BUNDLES.find((b) => b.id === id) ?? null;
/** Dollars of coins in a bundle. */
export const bundleCoinValue = (b: Bundle) => b.items.reduce((s, i) => s + i.usd, 0);

/**
 * Bundles are shown but cannot be bought until seller matching, all-coin funding checks, fixed quotes,
 * delivery and recovery are built and the auditor has cleared them. Seeds never supplies the coins.
 */
export const BUNDLES_ON_SALE = false;
export const bundleBuyable = (b: Bundle) => BUNDLES_ON_SALE && b.priceUsd != null && b.priceUsd > 0;

/** Team approval is separate from the live all-coin funding check required for every order. */
export type BundleSellerStatus = "requested" | "approved" | "paused" | "declined";
export type BundleSellerReview = "approve" | "pause" | "decline";
export const BUNDLE_SELLER_STATUS_LABEL: Record<BundleSellerStatus, string> = {
  requested: "Waiting for review",
  approved: "Approved",
  paused: "Paused",
  declined: "Not approved",
};
export const canRequestBundleSeller = (status: BundleSellerStatus | null) => status === null || status === "paused" || status === "declined";
export function bundleSellerReviewProblem(action: BundleSellerReview, note: string): string | null {
  if ((action === "pause" || action === "decline") && note.trim().length < 3) return "Add a short reason for the seller.";
  return null;
}

/** Existing P2P ad asset for a bundle item, or null when P2P cannot list that coin/network yet. */
export function p2pAssetForBundleItem(item: BundleItem): "TXC" | "ISK" | "ZCU" | "TSD" | null {
  if (item.coin === "TXC" && item.network === "texitcoin") return "TXC";
  if (item.coin === "ISK" && item.network === "iskcoin") return "ISK";
  if (item.coin === "ZCU" && item.network === "zerochill") return "ZCU";
  if (item.coin === "TSD" && item.network === "texitcoin") return "TSD";
  return null; // Native ETH on Ethereum/Base needs its own network-aware P2P delivery leg.
}

/** A checklist only: active ads do not prove funds. The order path must price and reserve every item live. */
export function bundleListingCoverage(bundle: Bundle, activeAssets: readonly string[]) {
  const available = new Set(activeAssets);
  const missing = bundle.items.filter((item) => {
    const asset = p2pAssetForBundleItem(item);
    return !asset || !available.has(asset);
  });
  return { listed: bundle.items.length - missing.length, total: bundle.items.length, missing: missing.map((i) => i.label) };
}
