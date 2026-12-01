// Pure signing for the Honest Money bridges' Seeds partner route (no I/O — unit tested).
// Protocols differ per bridge; both bind the exact method, path, timestamp, nonce and body.
import { createHash, createHmac } from "node:crypto";

export type WrappedCoin = "TXC" | "ZCU" | "ISK";

/** Only bridges whose partner route exists. Hosts are fixed, never user-supplied. */
export const BRIDGES: Record<WrappedCoin, { host: string; secretEnv: string }> = {
  TXC: { host: "https://wtxc.texitcoin.org", secretEnv: "WTXC_SECRET" },
  ZCU: { host: "https://wzcu.zerochill.com", secretEnv: "WZCU_SECRET" },
  // wISK signs timestamp + "." + raw body only (handoff e71c1e9); never the ZCU five-line signer.
  ISK: { host: "https://wisk.iskandercoin.com", secretEnv: "WISK_SECRET" },
};

export function signBridge(secret: string, method: "GET" | "POST", path: string, timestamp: string, nonce: string, rawBody: string): string {
  const bodyHash = createHash("sha256").update(rawBody, "utf8").digest("hex");
  return createHmac("sha256", secret).update(`${method}\n${path}\n${timestamp}\n${nonce}\n${bodyHash}`, "utf8").digest("hex");
}

export function bridgeHeaders(secret: string, method: "GET" | "POST", path: string, rawBody: string, nowMs: number, nonce: string, coin: WrappedCoin = "ZCU"): Record<string, string> {
  const ts = String(Math.floor(nowMs / 1000));
  if (coin === "ISK") {
    return {
      "content-type": "application/json",
      "x-seeds-timestamp": ts,
      "x-seeds-nonce": nonce,
      "x-seeds-signature": createHmac("sha256", secret).update(`${ts}.${rawBody}`, "utf8").digest("hex"),
    };
  }
  if (coin === "TXC") {
    return {
      "content-type": "application/json",
      "x-seeds-timestamp": ts,
      "x-seeds-nonce": nonce,
      "x-seeds-signature": createHmac("sha256", secret).update(`${ts}.${rawBody}`, "utf8").digest("hex"),
      "x-seeds-request-signature": createHmac("sha256", secret).update([ts, nonce, method, path, rawBody].join("."), "utf8").digest("hex"),
    };
  }
  return {
    "content-type": "application/json",
    "x-seeds-timestamp": ts,
    "x-seeds-nonce": nonce,
    "x-seeds-signature": signBridge(secret, method, path, ts, nonce, rawBody),
  };
}

/** Stable per-leg reference so a retry can never create a second order or change the payout. */
export function bridgeRef(routeId: string, leg: number): string {
  if (!/^[A-Za-z0-9-]{8,80}$/.test(routeId) || !Number.isInteger(leg) || leg < 0 || leg > 9) {
    throw new Error("bad bridge ref");
  }
  return `seeds-${routeId}-${leg}`;
}
