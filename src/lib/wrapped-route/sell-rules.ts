import { amountToUnits, WRAPPED_NATIVES, type WrappedNative } from "./chain-rules";
import { pathOpen, pathOpenTo } from "@/lib/paths/state";

/**
 * Native TXC / ISK / ZCU sell-back to TSD. Bobby, Dec 25 2026 ("open every path we can possibly offer"): enabled.
 * It had no independent review and no funded round trip when it was enabled. Set to false to close it again.
 */
export const wrappedSellOpenTo = (tester: boolean): boolean => pathOpenTo("wrapped_sell", tester);
/** Open to every member (used where the caller is unknown, e.g. a suggested swap link). */
export const wrappedSellOpen = (): boolean => pathOpen("wrapped_sell");

export function wrapOrderProblem(coin: WrappedNative, o: { depositAddress?: string; depositChain?: string; expectedOut?: string; status?: string; expiresAt?: string }, units: bigint, now: number): string | null {
  const address = o.depositAddress ?? "";
  const valid = coin === "ZCU" ? /^0x[0-9a-fA-F]{40}$/.test(address) && !/^0x0{40}$/i.test(address) : coin === "TXC" ? /^T[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(address) : /^I[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(address);
  if (!valid) return `The ${WRAPPED_NATIVES[coin].wrapped} bridge did not give a valid ${coin} deposit address.`;
  if (o.depositChain?.toLowerCase() !== coin.toLowerCase()) return "The bridge requested the wrong deposit network.";
  if (amountToUnits(o.expectedOut ?? "") !== units) return "The bridge's wrap amount differs from the agreed amount; the fee must be 0%.";
  if (o.status !== "awaiting_deposit") return "The bridge is not waiting for this deposit.";
  if (!o.expiresAt || Date.parse(o.expiresAt) <= now + 60_000) return "The bridge deposit window is about to expire.";
  return null;
}

export function confirmedWrappedReceipt(p: { status: string | null; confirmations: number; amountsToPocket: bigint[]; expected: bigint }): boolean {
  return p.status === "0x1" && p.confirmations >= 2 && p.amountsToPocket.reduce((a, b) => a + b, 0n) === p.expected && p.expected > 0n;
}
/** Audit NS1: a second read of the bridge order must name the same order and deposit terms before signing. */
export function sameWrapOrder(first: { id: string; depositAddress?: string; depositChain?: string; expectedOut?: string }, again: { id: string; depositAddress?: string; depositChain?: string; expectedOut?: string } | null): string | null {
  if (!again) return "The bridge didn't confirm this order on a second check. Nothing was sent.";
  if (again.id !== first.id || again.depositAddress !== first.depositAddress || again.depositChain?.toLowerCase() !== first.depositChain?.toLowerCase() || again.expectedOut !== first.expectedOut) return "The bridge gave different deposit details on a second check. Nothing was sent.";
  return null;
}

export const SELL_REBROADCAST_AFTER_MS = 10 * 60_000;

/** Audit NS2: rebroadcast the saved bytes at most every 10 minutes while the bridge still waits. */
export function rebroadcastDue(lastIso: string | null | undefined, now: number): boolean {
  const t = lastIso ? Date.parse(lastIso) : NaN;
  return !Number.isFinite(t) || now - t >= SELL_REBROADCAST_AFTER_MS;
}

/** Audit NS3: a native send still not made this long after approval (e.g. fee-short dust) stops for good. */
export const SELL_SEND_GIVE_UP_MS = 30 * 60_000;
export function sellSendGaveUp(sinceIso: string | null | undefined, now: number): boolean {
  const t = sinceIso ? Date.parse(sinceIso) : NaN;
  return Number.isFinite(t) && now - t >= SELL_SEND_GIVE_UP_MS;
}
