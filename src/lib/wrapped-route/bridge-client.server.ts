// SERVER-ONLY: talks to a bridge's Seeds partner route. Moves no coins by itself.
import { randomUUID } from "node:crypto";
import { BRIDGES, bridgeHeaders, type WrappedCoin } from "./bridge-sign";

function secretFor(coin: WrappedCoin): string {
  const s = process.env[BRIDGES[coin].secretEnv];
  if (!s) throw new Error("bridge not configured");
  return s;
}

async function call(coin: WrappedCoin, method: "GET" | "POST", path: string, body?: unknown) {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const requestPath = `/api/public/partner/seeds${path}`;
  const res = await fetch(`${BRIDGES[coin].host}${requestPath}`, {
    method,
    headers: bridgeHeaders(secretFor(coin), method, requestPath, raw, Date.now(), randomUUID().replace(/-/g, ""), coin),
    body: method === "POST" ? raw : undefined,
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
}

/** Read-only handshake; authentication rejection can mean a secret OR protocol/deployment mismatch. */
export async function checkBridgeConnection(coin: WrappedCoin): Promise<"connected" | "authentication_rejected" | "unreachable"> {
  try {
    // wTXC requires a UUID even for missing-order reads.
    const { status, json } = await call(coin, "GET", "/order/00000000-0000-4000-8000-000000000000");
    if (status === 401) return "authentication_rejected";
    if (status === 404 && (json["error"] === "not_found" || json["error"] === "not found")) return "connected";
    return "unreachable";
  } catch {
    return "unreachable";
  }
}

export type BridgeOrder = { id: string; depositAddress: string; depositChain: string; expiresAt: string; expectedOut: string; status: string; payoutTxid?: string; holdReason?: string; refundTxid?: string; refundAmount?: string };

export async function createBridgeOrder(coin: WrappedCoin, input: { direction: "wrap" | "unwrap"; amount: string; payoutAddress: string; refundAddress: string; seedsRef: string }) {
  const r = await call(coin, "POST", "/order", input);
  if (r.status !== 200 && r.status !== 201) return { ok: false as const, status: r.status, error: String(r.json["error"] ?? "bridge error") };
  return { ok: true as const, order: r.json as unknown as BridgeOrder };
}

export async function getBridgeOrder(coin: WrappedCoin, id: string) {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new Error("bad order id");
  const r = await call(coin, "GET", `/order/${id}`);
  return r.status === 200 ? (r.json as unknown as BridgeOrder) : null;
}
