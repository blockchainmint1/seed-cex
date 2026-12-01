// Pure signing for the Honest Money bridges' Seeds partner route (no I/O — unit tested).
// Matches the bridge side: hex HMAC-SHA256 of `${timestamp}.${rawBody}`; GET signs "".
import { createHmac } from "node:crypto";

export type WrappedCoin = "ZCU";

/** Only bridges whose partner route exists. Hosts are fixed, never user-supplied. */
export const BRIDGES: Record<WrappedCoin, { host: string; secretEnv: string }> = {
  ZCU: { host: "https://wzcu.zerochill.com", secretEnv: "WZCU_SECRET" },
};

export function signBridge(secret: string, timestamp: string, rawBody: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}

export function bridgeHeaders(secret: string, rawBody: string, nowMs: number, nonce: string) {
  const ts = String(Math.floor(nowMs / 1000));
  return {
    "content-type": "application/json",
    "x-seeds-timestamp": ts,
    "x-seeds-nonce": nonce,
    "x-seeds-signature": signBridge(secret, ts, rawBody),
  };
}

/** Stable per-leg reference so a retry can never create a second order or change the payout. */
export function bridgeRef(routeId: string, leg: number): string {
  if (!/^[A-Za-z0-9-]{8,80}$/.test(routeId) || !Number.isInteger(leg) || leg < 0 || leg > 9) {
    throw new Error("bad bridge ref");
  }
  return `seeds-${routeId}-${leg}`;
}
