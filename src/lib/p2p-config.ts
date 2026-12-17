import type { LegId } from "@/lib/chains";

/** Coins sellers can list. Every coin settles on its own network: BTC is real Bitcoin from the BTC pocket (rules: btc/p2p-btc.ts). */
export const P2P_ASSETS = {
  TSD: { leg: "tsd" as LegId, family: "txc", name: "Texas Stable Dollar", decimals: 2 },
  TXC: { leg: "txc" as LegId, family: "txc", name: "TEXITcoin", decimals: 4 },
  ISK: { leg: "isk" as LegId, family: "txc", name: "Iskandercoin", decimals: 8 },
  ZCU: { leg: "zcu" as LegId, family: "evm", name: "ZeroChill", decimals: 8 },
  BTC: { leg: "btc" as LegId, family: "btc", name: "Bitcoin", decimals: 8 },
  USDC: { leg: "usdc" as LegId, family: "evm", name: "USD Coin", decimals: 2 },
  USDT: { leg: "usdt" as LegId, family: "evm", name: "Tether", decimals: 2 },
  // P2P reservation accounting uses 8 decimal places; the Monero signer still uses exact 12-decimal base units.
  XMR: { leg: "xmr" as LegId, family: "xmr", name: "Monero", decimals: 8 },
} as const;
export type P2pAsset = keyof typeof P2P_ASSETS;

/** A coin's dollar price, readable even for sub-cent coins. */
export function fmtCoinPrice(price: number): string {
  if (!Number.isFinite(price)) return "—";
  return price >= 1 ? price.toLocaleString("en-US", { maximumFractionDigits: 2 }) : price.toLocaleString("en-US", { maximumSignificantDigits: 4 });
}
export const P2P_ASSET_IDS = Object.keys(P2P_ASSETS) as [P2pAsset, ...P2pAsset[]];

export const PAYMENT_METHODS = [
  "Zelle",
  "Venmo",
  "Cash App",
  "PayPal",
  "Bank transfer (ACH)",
  "Wire transfer",
  "Cash in person",
] as const;

export const STATUS_LABEL: Record<string, string> = {
  open: "Waiting for payment",
  paid: "Buyer says paid",
  released: "Completed",
  cancelled: "Cancelled",
  disputed: "In dispute",
};

export function scoreTone(score: number) {
  if (score >= 80) return "text-primary";
  if (score >= 55) return "text-foreground";
  return "text-destructive";
}

/** Anti-scam tips shown in the trade room for each payment method. */
export const METHOD_TIPS: Record<string, string[]> = {
  Zelle: ["Zelle can't be reversed by the sender, but check the name matches the trader.", "Never accept 'Zelle pending' emails — check your actual bank app."],
  Venmo: ["Venmo payments can be disputed after you receive them. Confirm the money is in your balance and keep limits low with new buyers.", "Ignore screenshots — open the Venmo app."],
  "Cash App": ["Confirm the payment in the Cash App activity tab, not a screenshot.", "Watch for fake 'pending' emails from look-alike addresses."],
  PayPal: ["PayPal payments can be disputed for months, and PayPal's rules restrict currency exchange. See the payment training before you accept it.", "Check the payment shows 'Completed' in your PayPal account."],
  "Bank transfer (ACH)": ["ACH can bounce for days. Wait until the money is no longer 'pending'.", "The sender's name should match the trader's."],
  "Wire transfer": ["Wires are final once received. Confirm with your bank, not an email."],
  "Cash in person": ["Meet in a public place — bank lobbies or police-station safe-trade zones are best.", "Count the cash and check bills before releasing."],
};
export const GENERAL_TIPS = [
  "Seeds will never ask you to pay or release outside this trade room.",
  "Keep every message here — the jury can only see this chat.",
  "Seller: never release until the money is actually in your account.",
];

/** A seller counts as online when seen in the last 10 minutes. */
export function onlineNow(lastSeen?: string | null) {
  return Boolean(lastSeen && Date.now() - new Date(lastSeen).getTime() < 10 * 60_000);
}
