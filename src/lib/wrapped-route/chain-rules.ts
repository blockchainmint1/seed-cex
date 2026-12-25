/**
 * One-tap TSD -> TXC through wTXC (pure, client-safe, tested in chain-rules.test.ts).
 * Step 1: an ordinary TSD pool swap (TSD Bridge -> USDC -> Uniswap -> wTXC in the member's own EVM pocket).
 * Step 2: the wTXC bridge's private Seeds route unwraps exactly the wTXC step 1 delivered, at 0%,
 * paying real TXC to the member's own TXC pocket.
 */
import { GAS, swapGasUnits } from "@/lib/dex/swap-rules";
import { pathOpenTo } from "@/lib/paths/state";
import { NODE_DUST_FLOOR_UNITS } from "@/lib/utxo/dust";

/** Opened to all members Dec 25 2026 (Bobby: the beta is over). Set back to true to close this family to everyone but admins and the early-access group. */
export const wrappedChainOpenTo = (tester: boolean): boolean => pathOpenTo("wrapped_chain", tester);

export type WrappedNative = "TXC" | "ISK" | "ZCU";
/**
 * Per coin: the wrapped token, its decimals, the bridge's smallest unwrap, and whether one-tap is switched on.
 * ISK and ZCU stay off until their bridges' own fixes are audited (wISK handoff e71c1e9; wZCU unlimited mode).
 */
export const WRAPPED_NATIVES: Record<WrappedNative, { wrapped: "wTXC" | "wISK" | "wZCU"; name: string; tokenDecimals: number; minBridge: bigint; live: boolean; pocket: "TXC" | "ISK" | "EVM" }> = {
  TXC: { wrapped: "wTXC", name: "TEXITcoin", tokenDecimals: 8, minBridge: BigInt(NODE_DUST_FLOOR_UNITS.txc), live: true, pocket: "TXC" },
  ISK: { wrapped: "wISK", name: "Iskander Coin", tokenDecimals: 8, minBridge: 10n * 10n ** 8n, live: true, pocket: "ISK" },
  ZCU: { wrapped: "wZCU", name: "ZeroChill", tokenDecimals: 18, minBridge: 1n, live: true, pocket: "EVM" },
};
export const WRAPPED_NATIVE_IDS = Object.keys(WRAPPED_NATIVES) as WrappedNative[];
export const isWrappedNative = (c: string): c is WrappedNative => c in WRAPPED_NATIVES;

/**
 * Token base units -> the amount the bridge pays, in 8-decimal bridge units (both bridges settle at 8 decimals;
 * wZCU has 18 on-chain, so the leftover below 1e-8 stays in the member's pocket). Null below the bridge minimum.
 */
export function bridgeUnitsFor(coin: WrappedNative, tokenUnits: bigint): bigint | null {
  const shift = 10n ** BigInt(WRAPPED_NATIVES[coin].tokenDecimals - WRAPPED_DECIMALS);
  const b = tokenUnits / shift;
  return b >= WRAPPED_NATIVES[coin].minBridge && b > 0n ? b : null;
}
/** 8-decimal bridge units -> token base units actually sent to the bridge. */
export function tokenUnitsFor(coin: WrappedNative, bridgeUnits: bigint): bigint {
  return bridgeUnits * 10n ** BigInt(WRAPPED_NATIVES[coin].tokenDecimals - WRAPPED_DECIMALS);
}
/** Why one-tap TSD -> coin isn't open for this coin, or null. */
export function wrappedCoinClosed(coin: WrappedNative): string | null {
  const c = WRAPPED_NATIVES[coin];
  return c.live ? null : `TSD → ${coin} in one tap opens once the ${c.wrapped} bridge finishes its safety fixes and the security review.`;
}
export const WRAPPED_DECIMALS = 8;
/** Budget a 65,000-unit ERC-20 transfer with the sender's 20% gas-limit margin. */
export const WRAPPED_UNWRAP_GAS_UNITS = 78_000n;

/** Before the USDC arrives, assume both an allowance reset and approval are needed. */
export function wrappedBuyGasUnits(kind: "v2" | "v3", hops: number): bigint {
  return swapGasUnits(kind, hops, true) + GAS.reset + WRAPPED_UNWRAP_GAS_UNITS;
}

/** Audit DN3: the TXC network refuses a payout under its dust floor (utxo/dust.ts), so no smaller unwrap is handed to the bridge. */
export const MIN_UNWRAP_UNITS = BigInt(NODE_DUST_FLOOR_UNITS.txc);

/** Smallest payout of this coin, in whole coins. */
export function wrappedMinimumOut(coin: WrappedNative): number {
  return Number(WRAPPED_NATIVES[coin].minBridge) / 10 ** WRAPPED_DECIMALS;
}
/** Why an amount of the native coin can't be paid out by its bridge, or null. Checked at quote, at start and before the unwrap. */
export function wrappedMinimumProblem(coin: WrappedNative, outCoins: number): string | null {
  const min = wrappedMinimumOut(coin);
  if (Number.isFinite(outCoins) && outCoins >= min) return null;
  return `This would deliver less than ${min.toFixed(8).replace(/\.?0+$/, "")} ${coin}, the smallest amount the ${WRAPPED_NATIVES[coin].wrapped} bridge can pay out.`;
}

export type WrappedChainStatus = "awaiting_approval" | "approved" | "pre" | "leg1" | "wrapped" | "unwrapping" | "done" | "failed" | "kept_mid" | "declined" | "expired" | "cancelled";
export const WRAPPED_TERMINAL: readonly WrappedChainStatus[] = ["done", "failed", "kept_mid", "declined", "expired", "cancelled"];
export const isWrappedTerminal = (s: string) => (WRAPPED_TERMINAL as readonly string[]).includes(s);

/** What step 2 hands to the bridge: exactly what step 1's receipt showed, and only if the pocket still holds it. */
export function unwrapUnits(received: bigint | null, balance: bigint | null): bigint | null {
  if (received == null || balance == null || received < MIN_UNWRAP_UNITS) return null;
  return balance >= received ? received : null;
}

/** Same rule for any coin, in 8-decimal bridge units (never more than step 1 delivered). */
export function unwrapBridgeUnits(coin: WrappedNative, received: bigint | null, balance: bigint | null): bigint | null {
  if (received == null || balance == null || balance < received) return null;
  return bridgeUnitsFor(coin, received);
}

/** Base units -> exact 8-decimal string for the bridge ("100.00000000"). */
export function unitsToAmount(units: bigint): string {
  if (units < 0n) throw new Error("negative amount");
  const s = units.toString().padStart(WRAPPED_DECIMALS + 1, "0");
  return `${s.slice(0, -WRAPPED_DECIMALS)}.${s.slice(-WRAPPED_DECIMALS)}`;
}

/** Exact decimal string -> base units, or null if it isn't a plain amount with at most 8 decimals. */
export function amountToUnits(s: string): bigint | null {
  const m = /^(\d{1,12})(?:\.(\d{1,8}))?$/.exec(s.trim());
  if (!m) return null;
  return BigInt(m[1]!) * 10n ** 8n + BigInt((m[2] ?? "").padEnd(8, "0"));
}

/** A bridge unwrap order Seeds may pay into: Ethereum deposit address, same amount out as in (0% fee), still open. */
export function bridgeOrderProblem(o: { depositAddress?: string; depositChain?: string; expectedOut?: string; status?: string; expiresAt?: string }, units: bigint, nowMs: number): string | null {
  if (!o.depositAddress || !/^0x[0-9a-fA-F]{40}$/.test(o.depositAddress) || /^0x0{40}$/i.test(o.depositAddress)) return "The bridge didn't give an Ethereum deposit address.";
  if (o.depositChain && !/^(eth|ethereum)$/i.test(o.depositChain)) return "The bridge asked for a deposit on the wrong network.";
  const out = o.expectedOut ? amountToUnits(o.expectedOut) : null;
  if (out == null || out !== units) return "The bridge quoted a different amount than agreed (fees must be 0%).";
  if (o.status !== "awaiting_deposit") return "The bridge order isn't waiting for a deposit.";
  if (!o.expiresAt || !(Date.parse(o.expiresAt) > nowMs + 60_000)) return "The bridge order is about to expire.";
  return null;
}

export function wrappedChainLabel(s: string, coin: WrappedNative = "TXC"): string {
  const w = WRAPPED_NATIVES[coin]?.wrapped ?? "wTXC";
  switch (s) {
    case "awaiting_approval": return "Waiting for your approval";
    case "pre": return "First swap to ETH";
    case "approved": case "leg1": return `TSD → ${w} on Uniswap`;
    case "wrapped": case "unwrapping": return `${w} → ${coin} through the ${w} bridge`;
    case "done": return "Done";
    case "kept_mid": return "Stopped — your coins are in your pocket";
    case "failed": return "Stopped";
    case "declined": return "Declined";
    case "expired": return "Not approved in time";
    case "cancelled": return "Cancelled";
    default: return s;
  }
}

export const WRAPPED_STEPS = ["TSD → USDC (TSD Bridge) → wTXC on Uniswap, into your Ethereum pocket", "wTXC → TXC at 0% through the wTXC bridge, into your TXC pocket"];

const KNOWN_TAP_TOKENS = new Set([
  "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", // ETH
  "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", // bridge USDC
  "0x9fc65df3997073b8551ffd617154b5102facbb88", // wTXC
  "0xfb38867d064df981f159b886007f1273a346b0bb", // wISK
  "0x61b1f4d5db2436c089593828c26f21e25c4a9c9d", // wZCU
]);

/** Audit TK1: a token outside Seeds' known list shows as "SYMBOL (unverified 0x1234…abcd)" in the approval, so a fake "USDC" can't pass as USDC. */
export function tapTokenLabel(symbol: string, address: string): string {
  const a = address.toLowerCase();
  if (KNOWN_TAP_TOKENS.has(a)) return symbol;
  const clean = symbol.replace(/[^A-Za-z0-9.$_-]/g, "").slice(0, 12) || "token";
  return `${clean} (unverified ${a.slice(0, 6)}…${a.slice(-4)})`;
}
