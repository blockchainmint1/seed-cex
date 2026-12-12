/**
 * EVM chain reads and broadcasts (Ethereum, Base, BNB Chain, PulseChain, ZeroChill).
 *
 * Server-side JSON-RPC. Paid providers first (Alchemy, NowNodes — see nodes.server.ts),
 * free public servers as backup. No wallet keys are ever used here; provider keys are
 * read inside each call and endpoint URLs are never logged (Alchemy's key is in the path).
 */
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { getChain, type ChainId } from "@/lib/chains";
import { nodeEndpoints, shouldFailOver, type NodeNetwork } from "@/lib/nodes.server";

const NODE_NETWORK: Partial<Record<ChainId, NodeNetwork>> = {
  ethereum: "ethereum",
  base: "base",
  bsc: "bsc",
  pulsechain: "pulsechain",
  hyperevm: "hyperevm",
  avalanche: "avalanche",
};

/** backupOnly = a second address for a machine already listed (never counts as a second opinion). */
type Endpoint = { url: string; headers: Record<string, string>; backupOnly?: boolean };

/**
 * Every endpoint we may try for one EVM chain, best first. ZeroChill runs on
 * our own authenticated node, so its credentials come from the environment.
 */
function endpoints(chain: ChainId): Endpoint[] {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (chain === "zcu") {
    const url = process.env["ZCU_RPC_URL"];
    if (!url) return [];
    const user = process.env["ZCU_RPC_USER"];
    const pass = process.env["ZCU_RPC_PASS"];
    if (user && pass) {
      headers["authorization"] = `Basic ${btoa(`${user}:${pass}`)}`;
    }
    return [{ url, headers }];
  }
  const net = NODE_NETWORK[chain];
  return net ? nodeEndpoints(net).map(({ url, headers: h, backupOnly }) => ({ url, headers: h, ...(backupOnly ? { backupOnly } : {}) })) : [];
}

/** True when we have a usable endpoint for the chain. */
export function evmChainConfigured(chain: ChainId): boolean {
  return endpoints(chain).length > 0;
}

async function callOnce<T>(
  ep: Endpoint,
  method: string,
  params: unknown[],
): Promise<{ ok: true; value: T | null } | { ok: false }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(ep.url, {
      method: "POST",
      signal: controller.signal,
      headers: ep.headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (!res.ok) return { ok: false };
    const json = (await res.json()) as { result?: T; error?: { message: string } };
    if (json.error) return { ok: false };
    return { ok: true, value: json.result ?? null };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

/** Try each endpoint in turn; only give up when every one fails. */
async function rpc<T>(chain: ChainId, method: string, params: unknown[]): Promise<T | null> {
  const list = endpoints(chain);
  for (const ep of list) {
    const attempt = await callOnce<T>(ep, method, params);
    if (attempt.ok) return attempt.value;
  }
  console.error(`[evm:${chain}] ${method} failed on all ${list.length} endpoint(s)`);
  return null;
}



function fromWei(hex: string | null, decimals: number): number {
  if (!hex || hex === "0x") return 0;
  const raw = BigInt(hex);
  const base = 10n ** BigInt(decimals);
  const whole = raw / base;
  const frac = raw % base;
  return Number(whole) + Number(frac) / Number(base);
}

export type AssetBalance = {
  chain: ChainId;
  chainName: string;
  symbol: string;
  balance: number;
  online: boolean;
};

/** Native coin + every listed token for one address on one chain. */
export async function fetchEvmBalances(
  chainId: ChainId,
  address: string,
): Promise<AssetBalance[]> {
  const chain = getChain(chainId);
  const out = await Promise.all(
    chain.assets.map(async (asset) => {
      let hex: string | null;
      if (asset.contract === null) {
        hex = await rpc<string>(chainId, "eth_getBalance", [address, "latest"]);
      } else {
        // balanceOf(address) selector 0x70a08231, address left-padded to 32 bytes
        const data = `0x70a08231${address.toLowerCase().replace(/^0x/, "").padStart(64, "0")}`;
        hex = await rpc<string>(chainId, "eth_call", [
          { to: asset.contract, data },
          "latest",
        ]);
      }
      return {
        chain: chainId,
        chainName: chain.name,
        symbol: asset.symbol,
        balance: fromWei(hex, asset.decimals),
        online: hex !== null,
      };
    }),
  );
  return out;
}

export type EvmChainStatus = { chain: ChainId; name: string; blockNumber: number | null };

export async function fetchEvmStatus(chainId: ChainId): Promise<EvmChainStatus> {
  const hex = await rpc<string>(chainId, "eth_blockNumber", []);
  return {
    chain: chainId,
    name: getChain(chainId).name,
    blockNumber: hex ? Number(BigInt(hex)) : null,
  };
}

/* ------------------------------ write helpers ----------------------------- */

/** Escape hatch for settlement: raw JSON-RPC against one chain. Server-only. */
export async function evmRpc<T>(chain: ChainId, method: string, params: unknown[]) {
  return rpc<T>(chain, method, params);
}

/**
 * eth_call that tells a refusal apart from an unreachable node: a revert is the same on
 * every server, so the first answer counts; only a server that didn't answer is skipped.
 */
export async function evmCallDetailed(
  chain: ChainId,
  tx: { from: string; to: string; data: string; value?: string },
): Promise<{ ok: true; result: string } | { ok: false; error: string } | null> {
  for (const ep of endpoints(chain)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch(ep.url, {
        method: "POST",
        signal: controller.signal,
        headers: ep.headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ ...tx, value: tx.value ?? "0x0" }, "latest"] }),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as { result?: string; error?: { message?: string } };
      if (json.error) return { ok: false, error: String(json.error.message ?? "refused").slice(0, 200) };
      if (typeof json.result === "string") return { ok: true, result: json.result };
    } catch {
      /* next server */
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export async function fetchNonce(chain: ChainId, address: string): Promise<number | null> {
  const hex = await rpc<string>(chain, "eth_getTransactionCount", [address, "pending"]);
  return hex ? Number(BigInt(hex)) : null;
}

/** Transactions from this address already in blocks (the next nonce, ignoring the mempool). Null = no answer. */
export async function fetchConfirmedNonce(chain: ChainId, address: string): Promise<number | null> {
  try {
    const hex = await rpc<string>(chain, "eth_getTransactionCount", [address, "latest"]);
    return hex ? Number(BigInt(hex)) : null;
  } catch {
    return null;
  }
}

/**
 * Settlement guard (audit #3 follow-up): the confirmed nonce plus, from the SAME server,
 * whether it holds a receipt for our hash. A lagging server elsewhere can miss our send
 * while this one counts it in the nonce; a receipt here means the send is ours, not replaced.
 */
export async function confirmedNonceWithReceipt(
  chain: ChainId, address: string, hash: string,
): Promise<{ nonce: number; receipt: boolean } | null> {
  for (const ep of endpoints(chain)) {
    const n = await callOnce<string>(ep, "eth_getTransactionCount", [address, "latest"]);
    if (!n.ok || !n.value) continue;
    const r = await callOnce<{ blockNumber: string | null }>(ep, "eth_getTransactionReceipt", [hash]);
    // A failed read is unknown evidence, never proof that the receipt is absent (QA-0115).
    if (!r.ok) continue;
    return { nonce: Number(BigInt(n.value)), receipt: Boolean(r.value?.blockNumber) };
  }
  return null;
}

/**
 * Settlement lookup: asks every independent server (backup addresses of a listed machine
 * don't count) and returns each one's answer, so "not found" can require two servers.
 * Stops at the first server that has the transaction in a block.
 */
export async function evmTxLookupEach(
  chain: ChainId, hash: string,
): Promise<{ answers: Array<"found" | "missing" | "error">; confirmations: number | null; success: boolean | null }> {
  const answers: Array<"found" | "missing" | "error"> = [];
  let confirmations: number | null = null;
  let success: boolean | null = null;
  for (const ep of endpoints(chain).filter((e) => !e.backupOnly)) {
    const r = await callOnce<{ blockNumber: string | null; status: string }>(ep, "eth_getTransactionReceipt", [hash]);
    if (!r.ok) { answers.push("error"); continue; }
    if (r.value?.blockNumber) {
      const head = await callOnce<string>(ep, "eth_blockNumber", []);
      confirmations = head.ok && head.value ? Number(BigInt(head.value) - BigInt(r.value.blockNumber)) + 1 : null;
      success = r.value.status === "0x1";
      answers.push("found");
      break;
    }
    const t = await callOnce<{ hash: string }>(ep, "eth_getTransactionByHash", [hash]);
    if (!t.ok) { answers.push("error"); continue; }
    if (t.value) {
      answers.push("found");
      if (confirmations == null) confirmations = 0;
    } else {
      answers.push("missing");
    }
  }
  return { answers, confirmations, success };
}

const BSC_MIN_FEE = 1_000_000_000n;

export type EvmFees = { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };

/**
 * EIP-1559 fee suggestion: base fee of the latest block, doubled for headroom,
 * plus a priority tip. Falls back to eth_gasPrice on chains without 1559 data.
 */
export async function suggestFees(chain: ChainId): Promise<EvmFees | null> {
  const block = await rpc<{ baseFeePerGas?: string }>(chain, "eth_getBlockByNumber", [
    "latest",
    false,
  ]);
  const tipHex = await rpc<string>(chain, "eth_maxPriorityFeePerGas", []);
  const tip = tipHex ? BigInt(tipHex) : 1_500_000_000n;

  if (block?.baseFeePerGas) {
    const base = BigInt(block.baseFeePerGas);
    const fees = { maxFeePerGas: base * 2n + tip, maxPriorityFeePerGas: tip };
    // Audit BN1: BSC reports a zero base fee, so a low tip answer would be
    // underpriced. Floor BSC at max(eth_gasPrice, 1 gwei).
    if (chain === "bsc" && fees.maxFeePerGas < BSC_MIN_FEE) {
      const gp = await rpc<string>(chain, "eth_gasPrice", []);
      const floor = gp && BigInt(gp) > BSC_MIN_FEE ? BigInt(gp) : BSC_MIN_FEE;
      return { maxFeePerGas: floor, maxPriorityFeePerGas: floor };
    }
    return fees;
  }

  const gasPrice = await rpc<string>(chain, "eth_gasPrice", []);
  if (!gasPrice) return null;
  const price = BigInt(gasPrice);
  return { maxFeePerGas: price, maxPriorityFeePerGas: price };
}

export async function estimateGas(
  chain: ChainId,
  tx: { from: string; to: string; data: string; value?: string },
): Promise<bigint | null> {
  const hex = await rpc<string>(chain, "eth_estimateGas", [{ ...tx, value: tx.value ?? "0x0" }]);
  return hex ? BigInt(hex) : null;
}

export async function sendRawTransaction(chain: ChainId, raw: string): Promise<string> {
  const list = endpoints(chain);
  if (!list.length) throw new Error(`No RPC endpoint for ${chain}`);
  // Next server only when this one didn't answer; a real refusal is final.
  for (const ep of list) {
    let res: Response;
    try {
      res = await fetch(ep.url, {
        method: "POST",
        headers: ep.headers,
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_sendRawTransaction", params: [raw] }),
      });
    } catch {
      continue;
    }
    if (shouldFailOver(res.status)) continue;
    const json = (await res.json().catch(() => null)) as { result?: string; error?: { message: string } } | null;
    if (!json) continue;
    // An earlier server took it before timing out: same signed transaction, same hash.
    if (json.error && /already known|known transaction/i.test(json.error.message)) return `0x${bytesToHex(keccak_256(hexToBytes(raw.replace(/^0x/, ""))))}`;
    if (json.error) throw new Error(`Broadcast rejected: ${json.error.message}`);
    if (!json.result) throw new Error("Broadcast returned no transaction hash");
    return json.result;
  }
  throw new Error(`No ${chain} server answered the broadcast`);
}

export type EvmTxStatus = { confirmations: number | null; success: boolean | null };

export async function fetchEvmTxStatus(chain: ChainId, hash: string): Promise<EvmTxStatus> {
  const receipt = await rpc<{ blockNumber: string; status: string } | null>(
    chain,
    "eth_getTransactionReceipt",
    [hash],
  );
  if (!receipt) return { confirmations: 0, success: null };
  const head = await rpc<string>(chain, "eth_blockNumber", []);
  if (!head) return { confirmations: null, success: receipt.status === "0x1" };
  const confirmations = Number(BigInt(head) - BigInt(receipt.blockNumber)) + 1;
  return { confirmations, success: receipt.status === "0x1" };
}

/**
 * Settlement watcher lookup (audit #3 A1). `found`: true = a server has the transaction
 * (mined or pending), false = a server that answered has never heard of it (replaced or
 * dropped), null = no server answered. Never reads an outage as "gone".
 */
export async function evmTxLookup(chain: ChainId, hash: string): Promise<{ found: boolean | null; confirmations: number | null; success: boolean | null }> {
  const first = async <T>(method: string, params: unknown[]) => {
    for (const ep of endpoints(chain)) {
      const a = await callOnce<T>(ep, method, params);
      if (a.ok) return a;
    }
    return null;
  };
  const r = await first<{ blockNumber: string | null; status: string }>("eth_getTransactionReceipt", [hash]);
  if (!r) return { found: null, confirmations: null, success: null };
  if (r.value && r.value.blockNumber) {
    const head = await rpc<string>(chain, "eth_blockNumber", []);
    const confirmations = head ? Number(BigInt(head) - BigInt(r.value.blockNumber)) + 1 : null;
    return { found: true, confirmations, success: r.value.status === "0x1" };
  }
  const t = await first<{ hash: string }>("eth_getTransactionByHash", [hash]);
  if (!t) return { found: null, confirmations: null, success: null };
  return t.value ? { found: true, confirmations: 0, success: null } : { found: false, confirmations: null, success: null };
}

/** Token balance in whole units for one asset on one chain. */
export async function fetchTokenBalance(
  chain: ChainId,
  contract: string | null,
  address: string,
  decimals: number,
): Promise<number | null> {
  let hex: string | null;
  if (contract === null) {
    hex = await rpc<string>(chain, "eth_getBalance", [address, "latest"]);
  } else {
    const data = `0x70a08231${address.toLowerCase().replace(/^0x/, "").padStart(64, "0")}`;
    hex = await rpc<string>(chain, "eth_call", [{ to: contract, data }, "latest"]);
  }
  return hex === null ? null : fromWei(hex, decimals);
}
