/**
 * Audit LN2: only one send at a time from an Ethereum-style pocket, across every swap engine.
 * Held from reading the pocket's next transaction number (nonce) until the signed transaction is
 * broadcast, so two engines can never sign with the same number. Lease in evm_sign_locks; it
 * expires on its own if a worker dies. Busy → EvmSignBusy is thrown before anything is signed.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { ChainId } from "@/lib/chains";

const TTL_S = 90;
const WAIT_MS = 20_000;
export const EVM_SIGN_BUSY = "Another send from your pocket is going out right now. Nothing was sent yet; retrying.";
export class EvmSignBusy extends Error {
  constructor() { super(EVM_SIGN_BUSY); }
}

export const evmSignKey = (chain: string, address: string) => `${chain}:${address.toLowerCase()}`;

/** A provider may briefly return a nonce for which Seeds already holds signed evidence. */
export async function assertEvmNonceAvailable(chain: string, address: string, nonce: number): Promise<void> {
  const { data, error } = await supabaseAdmin.from("escrows").select("id")
    .eq("sent_network", chain).ilike("sent_from", address).eq("sent_nonce", nonce).limit(1);
  if (error) throw new Error("Couldn't check earlier payment evidence. Nothing was sent.");
  if (data?.length) throw new EvmSignBusy();
  const { data: swaps, error: swapError } = await supabaseAdmin.from("swap_payment_evidence").select("swap_id")
    .eq("network", chain).ilike("source_address", address).eq("nonce", nonce).limit(1);
  if (swapError) throw new Error("Couldn't check earlier swap payment evidence. Nothing was sent.");
  if (swaps?.length) throw new EvmSignBusy();
  if (chain === "ethereum") {
    const { data: tsd, error: tsdError } = await supabaseAdmin.from("tsd_routes").select("id")
      .ilike("evm_address", address).eq("usdc_nonce", nonce).limit(1);
    if (tsdError) throw new Error("Couldn't check earlier TSD payment evidence. Nothing was sent.");
    if (tsd?.length) throw new EvmSignBusy();
  }
  const { data: bridges, error: bridgeError } = await supabaseAdmin.from("evm_bridge_payment_evidence").select("transfer_id")
    .eq("network", chain).ilike("source_address", address).eq("nonce", nonce).limit(1);
  if (bridgeError) throw new Error("Couldn't check earlier bridge payment evidence. Nothing was sent.");
  if (bridges?.length) throw new EvmSignBusy();
}

export type EvmSignSession = {
  /** Database lease identity, for engines whose payment recorder checks it atomically. */
  key: string;
  token: string;
  /** The next provider nonce, refused when Seeds already has payment evidence for it. */
  nextNonce: () => Promise<number>;
  /** Fail if this worker's signer lease expired or was replaced before a critical write/broadcast. */
  assertOwner: () => Promise<void>;
};

export async function withEvmSignLock<T>(chain: ChainId, address: string, fn: (session: EvmSignSession) => Promise<T>): Promise<T> {
  const key = evmSignKey(chain, address);
  const token = crypto.randomUUID();
  const until = Date.now() + WAIT_MS;
  for (;;) {
    const { data, error } = await supabaseAdmin.rpc("claim_evm_sign_lock", { _key: key, _token: token, _ttl_seconds: TTL_S });
    if (error) throw new EvmSignBusy();
    if (data === true) break;
    if (Date.now() > until) throw new EvmSignBusy();
    await new Promise((r) => setTimeout(r, 400));
  }
  try {
    // Every EVM signer gets its nonce here, under the shared lock. A stale provider
    // answer must never let a swap, withdrawal or relay sign over an escrow payment.
    const { fetchNonce } = await import("@/lib/evm.server");
    const first = await fetchNonce(chain, address);
    if (first == null) throw new EvmSignBusy();
    let next = first;
    return await fn({
      key,
      token,
      nextNonce: async () => {
        const nonce = next++;
        await assertEvmNonceAvailable(chain, address, nonce);
        return nonce;
      },
      assertOwner: async () => {
        const { data, error } = await supabaseAdmin.rpc("assert_evm_sign_lock", { _key: key, _token: token });
        if (error || data !== true) throw new EvmSignBusy();
      },
    });
  } finally {
    await supabaseAdmin.rpc("release_evm_sign_lock", { _key: key, _token: token }).then(() => undefined, () => undefined);
  }
}
