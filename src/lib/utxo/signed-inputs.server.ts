/**
 * Audit SI1: the one fence for signed TXC / ISK / LTC payments. Every such payment passes
 * reserveSignedInputs before a node sees it (rpc() itself calls it for sendrawtransaction, and
 * broadcastFor for Litecoin), and loadUtxosFor never offers a held coin to a new payment.
 * Every read and write fails closed: when the record can't be reached, nothing is sent.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { btcSignedEvidence } from "@/lib/btc/payment.server";
import { heldCoinAddressesKnown, SIGNED_COIN_HELD, SIGNED_TX_MAX_INPUTS_CHECKED, SIGNED_TX_SWEEP_BATCH, nodeLookupMiss, permanentRejectReason, SIGNED_RELEASE_MAX_COINS, signedReleaseProblem, signedTxOutcome, withoutHeldCoins, type SignedInputFact } from "./signed-inputs";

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
    if (/can never confirm/.test(said)) throw new Error("This payment was closed as one that can never confirm, so Seeds never sends it again. Nothing was sent.");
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
          // -5 is a definite "no such transaction" only on a node with a synced transaction index (audit SI2); anything else is a failed read.
          const code = e instanceof RpcError ? e.code : undefined;
          const { txIndexOn } = await import("@/lib/settle/confirm.server");
          confirmations = nodeLookupMiss(code, code === -5 && (await txIndexOn(chain)));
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

/** Signed payments still holding coins, oldest first, for Admin → Team issues. */
export async function heldSignedPayments(): Promise<Array<{ chain: FencedChain; txid: string; createdAt: string; checkedAt: string | null; coins: number }>> {
  const { data, error } = await supabaseAdmin.from("utxo_signed_transactions").select("chain,txid,created_at,checked_at")
    .is("confirmed_at", null).is("dead_at", null).lt("created_at", new Date(Date.now() - 30 * 60_000).toISOString())
    .order("created_at").limit(50);
  if (error || !data) throw new Error("Couldn't read the payments holding coins.");
  const out = [];
  for (const t of data) {
    const { count } = await supabaseAdmin.from("utxo_signed_inputs").select("id", { count: "exact", head: true })
      .eq("chain", t.chain).eq("txid", t.txid).is("released_at", null);
    out.push({ chain: t.chain as FencedChain, txid: t.txid, createdAt: t.created_at, checkedAt: t.checked_at, coins: count ?? 0 });
  }
  return out;
}

type PrevTx = { vout?: Array<{ n: number; scriptPubKey?: { address?: string; addresses?: string[] } }> };

/**
 * Audit SI3: a supervised way out for coins held by a payment no node will accept. Reads every
 * proof from Seeds' own node, never broadcasts anything, and closes the payment as dead so its
 * bytes are refused forever. Called only by an admin with a fresh code.
 */
export async function releaseRefusedSignedPayment(chainIn: string, txid: string, adminId: string): Promise<{ ok: true; reason: string; coins: number }> {
  const { data: t, error } = await supabaseAdmin.from("utxo_signed_transactions").select("chain,txid,raw,confirmed_at,dead_at")
    .eq("chain", chainIn).eq("txid", txid).maybeSingle();
  if (error) throw new Error("Couldn't read this payment. Nothing was released.");
  if (!t) throw new Error("Seeds has no signed payment with this id.");
  const facts: Parameters<typeof signedReleaseProblem>[0] = {
    chain: t.chain, settled: Boolean(t.confirmed_at || t.dead_at), txIndexSynced: false, unknownToNode: null, coinsUnspent: [], accept: null, owners: null, adminId,
  };
  const early = t.chain !== "txc" && t.chain !== "isk" || facts.settled;
  if (early) throw new Error(signedReleaseProblem(facts) ?? "Nothing was released.");
  const chain = t.chain as "txc" | "isk";
  const { RpcError, rpc } = await import("@/lib/rpc.server");
  const { txIndexOn } = await import("@/lib/settle/confirm.server");
  facts.txIndexSynced = await txIndexOn(chain);
  try {
    await rpc<unknown>(chain, "getrawtransaction", [t.txid, true]);
    facts.unknownToNode = false;
  } catch (e) {
    facts.unknownToNode = e instanceof RpcError && e.code === -5 ? true : null;
  }
  const { data: held, error: he } = await supabaseAdmin.from("utxo_signed_inputs").select("prev_txid,vout")
    .eq("chain", chain).eq("txid", t.txid).is("released_at", null).order("id").limit(SIGNED_RELEASE_MAX_COINS + 1);
  if (he || !held) throw new Error("Couldn't read this payment's held coins. Nothing was released.");
  const addresses = new Set<string>();
  let traced = held.length > 0 && held.length <= SIGNED_RELEASE_MAX_COINS;
  if (facts.txIndexSynced && facts.unknownToNode === true && traced) {
    for (const h of held) {
      let unspent: boolean | null = null;
      try {
        unspent = (await rpc<unknown>(chain, "gettxout", [h.prev_txid, h.vout, false])) !== null;
        const made = await rpc<PrevTx>(chain, "getrawtransaction", [h.prev_txid, true]);
        const spk = made.vout?.find((o) => o.n === h.vout)?.scriptPubKey;
        const address = spk?.address ?? (spk?.addresses?.length === 1 ? spk.addresses[0] : undefined);
        if (address) addresses.add(address); else traced = false;
      } catch { traced = false; }
      facts.coinsUnspent.push(unspent);
    }
    try {
      const [answer] = await rpc<Array<{ allowed?: boolean; "reject-reason"?: string }>>(chain, "testmempoolaccept", [[t.raw]]);
      if (answer && typeof answer.allowed === "boolean") facts.accept = { allowed: answer.allowed, reason: answer["reject-reason"] };
    } catch { /* an unanswered test proves nothing */ }
    if (traced) {
      const list = [...addresses];
      const { data: owners, error: oe } = await supabaseAdmin.from("pocket_addresses").select("user_id,address").in("address", list);
      // Audit SI6: an address with no pocket row must be one Seeds itself operates (the gift wallet's recorded funding address).
      const { data: seeds, error: se } = await supabaseAdmin.from("txc_welcome_gifts").select("funding_address").in("funding_address", list).limit(list.length);
      if (!oe && owners && !se && seeds && heldCoinAddressesKnown(list, owners.map((o) => o.address), seeds.flatMap((g) => g.funding_address ? [g.funding_address] : []))) {
        facts.owners = [...new Set(owners.map((o) => o.user_id))];
      }
    }
  }
  const problem = signedReleaseProblem(facts);
  if (problem) throw new Error(problem);
  const reason = permanentRejectReason(facts.accept!.reason)!;
  const { data: done, error: re } = await supabaseAdmin.rpc("release_refused_utxo_signed_tx", { _chain: chain, _txid: t.txid, _admin: adminId, _reason: reason, _owners: facts.owners! });
  if (re || done !== "released") {
    console.error("[signed-inputs] supervised release refused", chain, t.txid, re?.message ?? done);
    throw new Error(done === "dead" ? "This payment was already closed." : "Seeds couldn't record the release. Nothing was released.");
  }
  const { alertAdmins } = await import("@/lib/alerts.server");
  await alertAdmins(`⚠️ <b>Held ${chain.toUpperCase()} coins released by an admin</b>\n${t.txid}\nThe node refuses this payment for good (${reason}). Its ${held.length} coin${held.length === 1 ? " is" : "s are"} free again and its bytes will never be sent. Admin ${adminId.slice(0, 8)}.`).catch(() => undefined);
  return { ok: true, reason, coins: held.length };
}
