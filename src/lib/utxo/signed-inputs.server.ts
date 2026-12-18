/**
 * Audit SI1: the one fence for signed TXC / ISK / LTC payments. Every such payment passes
 * reserveSignedInputs before a node sees it (rpc() itself calls it for sendrawtransaction, and
 * broadcastFor for Litecoin), and loadUtxosFor never offers a held coin to a new payment.
 * Every read and write fails closed: when the record can't be reached, nothing is sent.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { btcSignedEvidence } from "@/lib/btc/payment.server";
import { SIGNED_COIN_HELD, SIGNED_TX_MAX_INPUTS_CHECKED, SIGNED_TX_SWEEP_BATCH, signedTxOutcome, withoutHeldCoins, type SignedInputFact } from "./signed-inputs";

export type FencedChain = "txc" | "isk" | "ltc";

/** Claim every coin these exact bytes spend. The same bytes again are fine; a different payment on a held coin is refused. */
export async function reserveSignedInputs(chain: FencedChain, hex: string): Promise<string> {
  const raw = String(hex).toLowerCase();
  let txid: string;
  try {
    txid = btcSignedEvidence(raw).txid;
  } catch {
    throw new Error("Seeds couldn't read this payment's coins, so nothing was sent.");
  }
  const { data, error } = await supabaseAdmin.rpc("record_utxo_signed_inputs", { _chain: chain, _txid: txid, _raw: raw });
  if (error || data !== true) {
    const said = error?.message ?? "";
    if (/already reserved by another Seeds payment/.test(said)) throw new Error(SIGNED_COIN_HELD);
    if (/can never confirm/.test(said)) throw new Error("This payment can never confirm: one of its coins was spent by another confirmed transaction. Nothing was sent.");
    console.error("[signed-inputs] reserve failed", chain, txid, said);
    throw new Error("Seeds couldn't reserve this payment's coins, so nothing was sent.");
  }
  return txid;
}

/** Coins no signed, unsettled Seeds payment holds. Throws when the record can't be read. */
export async function unreservedInputs<T extends { txid: string; vout: number }>(chain: FencedChain, rows: T[]): Promise<T[]> {
  if (!rows.length) return rows;
  const held: Array<{ prev_txid: string; vout: number }> = [];
  for (let from = 0; ; ) {
    const { data, error } = await supabaseAdmin.from("utxo_signed_inputs").select("prev_txid,vout")
      .eq("chain", chain).is("released_at", null).order("id").range(from, from + 499);
    if (error || !data) throw new Error("Couldn't check which coins are reserved for other payments. Nothing was sent.");
    held.push(...data);
    if (data.length < 500) break;
    from += data.length;
  }
  return withoutHeldCoins(rows, held);
}

type NodeTx = { confirmations?: number; vout?: Array<{ n: number }> };

/** Every few minutes: record final outcomes so held coins come back only when their payment is buried or proved dead. */
export async function sweepSignedInputs(): Promise<{ checked: number; confirmed: number; dead: number }> {
  const out = { checked: 0, confirmed: 0, dead: 0 };
  const { data: open, error } = await supabaseAdmin.from("utxo_signed_transactions").select("chain,txid,created_at")
    .is("confirmed_at", null).is("dead_at", null).lt("created_at", new Date(Date.now() - 120_000).toISOString())
    .order("checked_at", { ascending: true, nullsFirst: true }).order("created_at").limit(SIGNED_TX_SWEEP_BATCH);
  if (error || !open) throw new Error("Couldn't read signed payments waiting for an outcome.");
  const { RpcError, rpc } = await import("@/lib/rpc.server");
  for (const t of open) {
    const chain = t.chain as FencedChain;
    try {
      let confirmations: number | "unknown" | null = null;
      let inputs: SignedInputFact[] | null = null;
      if (chain === "ltc") {
        // Litecoin has no node of ours to prove a conflict with; it settles on confirmations only.
        const { confirmationsFor } = await import("@/lib/utxo/io.server");
        confirmations = await confirmationsFor("ltc", t.txid);
      } else {
        try {
          confirmations = (await rpc<NodeTx>(chain, "getrawtransaction", [t.txid, true])).confirmations ?? 0;
        } catch (e) {
          // -5 is the node's definite "no such mempool or blockchain transaction"; anything else is a failed read.
          confirmations = e instanceof RpcError && e.code === -5 ? "unknown" : null;
        }
        if (confirmations === "unknown") {
          const { data: held, error: he } = await supabaseAdmin.from("utxo_signed_inputs").select("prev_txid,vout")
            .eq("chain", chain).eq("txid", t.txid).is("released_at", null).order("id").limit(SIGNED_TX_MAX_INPUTS_CHECKED);
          if (he || !held) throw new Error("held coins unreadable");
          inputs = [];
          for (const h of held) {
            const fact: SignedInputFact = { txid: h.prev_txid, vout: h.vout, unspentInChain: null, createdConfirmations: null, outputExists: null };
            try {
              fact.unspentInChain = (await rpc<unknown>(chain, "gettxout", [h.prev_txid, h.vout, false])) !== null;
              if (fact.unspentInChain === false) {
                const made = await rpc<NodeTx>(chain, "getrawtransaction", [h.prev_txid, true]);
                fact.createdConfirmations = made.confirmations ?? 0;
                fact.outputExists = Array.isArray(made.vout) && made.vout.some((o) => o.n === h.vout);
              }
            } catch { /* an unreadable coin proves nothing */ }
            inputs.push(fact);
          }
        }
      }
      const outcome = signedTxOutcome({ ageMs: Date.now() - new Date(t.created_at).getTime(), confirmations, inputs });
      const { error: se } = await supabaseAdmin.rpc("settle_utxo_signed_tx", outcome.kind === "dead"
        ? { _chain: chain, _txid: t.txid, _outcome: "dead", _spent_prev: outcome.spent.txid, _spent_vout: outcome.spent.vout }
        : { _chain: chain, _txid: t.txid, _outcome: outcome.kind === "confirmed" ? "confirmed" : "checked" });
      if (se) throw new Error(se.message);
      out.checked++;
      if (outcome.kind === "confirmed") out.confirmed++;
      if (outcome.kind === "dead") {
        out.dead++;
        const { alertAdmins } = await import("@/lib/alerts.server");
        await alertAdmins(`⚠️ <b>Signed ${chain.toUpperCase()} payment can never confirm</b>\n${t.txid}\nOne of its coins (${outcome.spent.txid.slice(0, 12)}…:${outcome.spent.vout}) was spent by another confirmed transaction. Its other coins are free again; the payment it belonged to needs a look.`).catch(() => undefined);
      }
    } catch (e) {
      console.error("[signed-inputs] sweep", chain, t.txid, e instanceof Error ? e.message : String(e));
    }
  }
  return out;
}
