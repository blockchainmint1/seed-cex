/**
 * One-tap TSD -> TXC through wTXC (pure, client-safe, tested in chain-rules.test.ts).
 * Step 1: an ordinary TSD pool swap (TSD Bridge -> USDC -> Uniswap -> wTXC in the member's own EVM pocket).
 * Step 2: the wTXC bridge's private Seeds route unwraps exactly the wTXC step 1 delivered, at 0%,
 * paying real TXC to the member's own TXC pocket.
 */
import { GAS, swapGasUnits } from "@/lib/dex/swap-rules";

export const WRAPPED_CHAIN_TESTERS_ONLY = true;
export const WRAPPED_DECIMALS = 8;
/** Budget a 65,000-unit ERC-20 transfer with the sender's 20% gas-limit margin. */
export const WRAPPED_UNWRAP_GAS_UNITS = 78_000n;

/** Before the USDC arrives, assume both an allowance reset and approval are needed. */
export function wrappedBuyGasUnits(kind: "v2" | "v3", hops: number): bigint {
  return swapGasUnits(kind, hops, true) + GAS.reset + WRAPPED_UNWRAP_GAS_UNITS;
}

/** The bridge refuses an unwrap that pays less than this much TXC (dust). */
export const MIN_UNWRAP_UNITS = 546n;

export type WrappedChainStatus = "awaiting_approval" | "approved" | "leg1" | "wrapped" | "unwrapping" | "done" | "failed" | "kept_mid" | "declined" | "expired" | "cancelled";
export const WRAPPED_TERMINAL: readonly WrappedChainStatus[] = ["done", "failed", "kept_mid", "declined", "expired", "cancelled"];
export const isWrappedTerminal = (s: string) => (WRAPPED_TERMINAL as readonly string[]).includes(s);

/** What step 2 hands to the bridge: exactly what step 1's receipt showed, and only if the pocket still holds it. */
export function unwrapUnits(received: bigint | null, balance: bigint | null): bigint | null {
  if (received == null || balance == null || received < MIN_UNWRAP_UNITS) return null;
  return balance >= received ? received : null;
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

export function wrappedChainLabel(s: string): string {
  switch (s) {
    case "awaiting_approval": return "Waiting for your Telegram tap";
    case "approved": case "leg1": return "Step 1 of 2: TSD → wTXC on Uniswap";
    case "wrapped": case "unwrapping": return "Step 2 of 2: wTXC → TXC through the wTXC bridge";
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
