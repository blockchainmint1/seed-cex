/**
 * TXC balance for display (audit BL1). The explorer's address totals are read first;
 * when it can't answer, the coin list the money paths trust (loadUtxosFor: Seeds'
 * indexer checked against our node, else the node's own scan) is added up instead.
 *
 * Display only — nothing here decides a send. The node's scan takes ~10 s and the node
 * refuses a second one while it runs, so the whole deployment claims one shared lease
 * before scanning (audit TF1): anyone else sees "unavailable" until their next read
 * rather than queueing behind it or crowding out a scan a payment needs.
 * The fallback total counts coins spendable now: it leaves out coins already committed
 * to a signed Seeds payment and includes the pocket's own change waiting for a block.
 */
import { fetchAddressStats, type AddressStats } from "./txc.server";
import { coinTotal, nodeScanAllowed, txcBalanceSource } from "./txc-balance";

/** Audit TF1: one node scan at a time across every server instance, not one per instance. */
const SCAN_LEASE_KEY = "txc:display-node-scan";
const SCAN_LEASE_MS = 30_000;

let scanRunning = false;

/** True = this reader may scan, false = someone else holds the lease, null = no database to ask. */
async function claimNodeScan(): Promise<boolean | null> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // The lease row has to exist before it can be claimed; an existing one is left alone.
    await supabaseAdmin
      .from("shared_cache")
      .upsert(
        { key: SCAN_LEASE_KEY, value: {}, refreshed_at: new Date(0).toISOString(), lease_until: null },
        { onConflict: "key", ignoreDuplicates: true },
      );
    const { data } = await supabaseAdmin.rpc("shared_cache_claim", {
      _key: SCAN_LEASE_KEY,
      _fresh_ms: 0,
      _lease_ms: SCAN_LEASE_MS,
    });
    return data === true;
  } catch {
    return null;
  }
}

async function releaseNodeScan(): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("shared_cache").update({ lease_until: null }).eq("key", SCAN_LEASE_KEY);
  } catch {
    /* the lease expires on its own */
  }
}

export async function txcDisplayStats(address: string): Promise<AddressStats> {
  const explorer = await fetchAddressStats(address).catch(() => null);
  const offline: AddressStats = { address, confirmed: 0, unconfirmed: 0, txCount: 0, online: false };
  const source = txcBalanceSource(explorer, scanRunning);
  if (source === "explorer" && explorer) return explorer;
  if (source !== "node") return offline;
  const lease = await claimNodeScan();
  if (!nodeScanAllowed(lease, scanRunning)) {
    if (lease === true) await releaseNodeScan();
    return offline;
  }
  scanRunning = true;
  try {
    const { loadUtxosFor } = await import("./utxo/io.server");
    const coins = await loadUtxosFor("txc", address);
    console.error("[txc] explorer balance read failed for display; used the node coin list");
    return { address, confirmed: coinTotal(coins), unconfirmed: 0, txCount: 0, online: true };
  } catch (e) {
    console.error("[txc] display balance fallback failed", (e as Error).message);
    return offline;
  } finally {
    scanRunning = false;
    if (lease === true) await releaseNodeScan();
  }
}
