/**
 * TXC balance for display (audit BL1). The explorer's address totals are read first;
 * when it can't answer, the coin list the money paths trust (loadUtxosFor: Seeds'
 * indexer checked against our node, else the node's own scan) is added up instead.
 *
 * Display only — nothing here decides a send. The node's scan takes ~10 s and runs one
 * at a time, so this server instance starts at most one fallback read at once; anyone
 * else sees "unavailable" until their next read rather than queueing behind it.
 * The fallback total counts coins spendable now: it leaves out coins already committed
 * to a signed Seeds payment and includes the pocket's own change waiting for a block.
 */
import { fetchAddressStats, type AddressStats } from "./txc.server";
import { coinTotal, txcBalanceSource } from "./txc-balance";

let scanRunning = false;

export async function txcDisplayStats(address: string): Promise<AddressStats> {
  const explorer = await fetchAddressStats(address).catch(() => null);
  const offline: AddressStats = { address, confirmed: 0, unconfirmed: 0, txCount: 0, online: false };
  const source = txcBalanceSource(explorer, scanRunning);
  if (source === "explorer" && explorer) return explorer;
  if (source !== "node") return offline;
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
  }
}
