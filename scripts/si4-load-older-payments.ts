/**
 * Audit SI4, one time: load TXC / ISK / LTC payments Seeds signed before the signed-coin fence
 * (migration 0275) into it, so their coins are held until each payment is buried or proved dead.
 *
 *   bun run scripts/si4-load-older-payments.ts            dry run: reads only, prints counts
 *   bun run scripts/si4-load-older-payments.ts --apply    records the ones the dry run lists
 *
 * Run only after the fence code is published. The script is not trusted: record_utxo_signed_inputs
 * hashes the bytes and parses the coins itself. A refusal "already reserved by another Seeds
 * payment" means two saved payments share a coin; that is resolved by hand, never forced.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { btcSignedEvidence } from "@/lib/btc/payment.server";
import { backfillDecision } from "@/lib/utxo/signed-inputs";

type Chain = "txc" | "isk" | "ltc";
type Saved = { chain: Chain; raw: string; source: string };
const apply = process.argv.includes("--apply");
const LEGACY = /^0[12]000000[0-9a-f]+$/;

async function pages<T>(table: string, cols: string, key: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; ) {
    const { data, error } = await supabaseAdmin.from(table as never).select(cols).order(key).range(from, from + 499);
    if (error || !data) throw new Error(`Couldn't read ${table}: ${error?.message ?? "no data"}`);
    out.push(...(data as T[]));
    if (data.length < 500) return out;
    from += data.length;
  }
}

async function collect(): Promise<Saved[]> {
  const saved: Saved[] = [];
  const add = (chain: string | null | undefined, raw: string | null | undefined, source: string) => {
    const hex = String(raw ?? "").toLowerCase();
    if ((chain === "txc" || chain === "isk" || chain === "ltc") && LEGACY.test(hex)) saved.push({ chain, raw: hex, source });
  };
  for (const e of await pages<{ id: string; sent_network: string | null; sent_raw: string | null }>("escrows", "id,sent_network,sent_raw", "id")) add(e.sent_network, e.sent_raw, `escrow ${e.id}`);
  for (const r of await pages<{ id: string; tsd_raw: string | null }>("tsd_routes", "id,tsd_raw", "id")) add("txc", r.tsd_raw, `tsd route ${r.id}`);
  for (const s of await pages<{ swap_id: string; step: string; network: string | null; raw: string | null }>("swap_payment_evidence", "swap_id,step,network,raw", "swap_id")) add(s.network, s.raw, `swap ${s.swap_id} ${s.step}`);
  for (const m of await pages<{ id: string; chain: string | null; raw: string | null }>("p2p_mirror_payments", "id,chain,raw", "id")) add(m.chain, m.raw, `mirror payment ${m.id}`);
  for (const g of await pages<{ id: string; raw_hex: string | null }>("txc_welcome_gifts", "id,raw_hex", "id")) add("txc", g.raw_hex, `welcome gift ${g.id}`);
  for (const l of await pages<{ id: string; creation_hex: string | null }>("token_launches", "id,creation_hex", "id")) add("txc", l.creation_hex, `token launch ${l.id}`);
  for (const w of await pages<{ id: string; send_raw: string | null }>("wrapped_chains", "id,send_raw", "id")) add("txc", w.send_raw, `wrapped ${w.id}`);
  return saved;
}

async function confirmations(chain: Chain, txid: string): Promise<number | null> {
  try {
    if (chain === "ltc") return await (await import("@/lib/utxo/io.server")).confirmationsFor("ltc", txid);
    const { rpc } = await import("@/lib/rpc.server");
    return (await rpc<{ confirmations?: number }>(chain, "getrawtransaction", [txid, true])).confirmations ?? 0;
  } catch {
    return null;
  }
}

const saved = await collect();
const seen = new Map<string, Saved & { txid: string }>();
let unreadable = 0;
for (const s of saved) {
  try {
    const txid = btcSignedEvidence(s.raw).txid;
    if (!seen.has(`${s.chain}:${txid}`)) seen.set(`${s.chain}:${txid}`, { ...s, txid });
  } catch { unreadable++; }
}
const recorded = new Set((await pages<{ chain: string; txid: string }>("utxo_signed_transactions", "chain,txid", "txid")).map((r) => `${r.chain}:${r.txid}`));
const counts = { saved: saved.length, distinct: seen.size, unreadable, already_recorded: 0, confirmed: 0, load: 0, loaded: 0, refused_shared_coin: 0, refused_other: 0 };
const toLoad: Array<Saved & { txid: string; confirmations: number | null }> = [];
const list = [...seen.values()];
for (let i = 0; i < list.length; i += 8) {
  await Promise.all(list.slice(i, i + 8).map(async (s) => {
    const already = recorded.has(`${s.chain}:${s.txid}`);
    const conf = already ? null : await confirmations(s.chain, s.txid);
    const d = backfillDecision({ alreadyRecorded: already, confirmations: conf });
    counts[d]++;
    if (d === "load") toLoad.push({ ...s, confirmations: conf });
  }));
}
for (const s of toLoad) {
  console.log(`${apply ? "load" : "would load"} ${s.chain} ${s.txid} (${s.source}; ${s.confirmations === null ? "node could not answer or does not know it" : `${s.confirmations} confirmations`})`);
  if (!apply) continue;
  const { data, error } = await supabaseAdmin.rpc("record_utxo_signed_inputs", { _chain: s.chain, _txid: s.txid, _raw: s.raw });
  if (!error && data === true) counts.loaded++;
  else if (/already reserved by another Seeds payment/.test(error?.message ?? "")) { counts.refused_shared_coin++; console.log(`  REFUSED, shares a coin with another saved payment: resolve by hand`); }
  else { counts.refused_other++; console.log(`  refused: ${error?.message ?? "no answer"}`); }
}
console.log(apply ? "APPLIED" : "DRY RUN (nothing recorded)", JSON.stringify(counts));
process.exit(0);
