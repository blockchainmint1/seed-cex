import { supabaseAdmin } from "@/integrations/supabase/client.server";

/** Only stored bytes are replayed; an expired quote or hash-only historical row is review-only. */
export async function recoverSwapPayments(userId: string) {
  const now = Date.now();
  const { data, error } = await supabaseAdmin.from("swap_payment_evidence")
    .select("swap_id,step,network,raw,txid,quote_expires_at,rebroadcast_at")
    .eq("user_id", userId).gt("quote_expires_at", new Date(now + 120_000).toISOString())
    .or(`rebroadcast_at.is.null,rebroadcast_at.lt.${new Date(now - 600_000).toISOString()}`)
    .order("created_at", { ascending: true }).limit(6);
  if (error) throw new Error("Could not read earlier signed swap payments. No new payment was made.");
  for (const e of data ?? []) {
    const { data: operation, error: opError } = await supabaseAdmin.from("swap_sends").select("status")
      .eq("id", e.swap_id).eq("user_id", userId).single();
    if (opError) throw new Error("Could not check the earlier swap operation.");
    if (!operation || !["signing", "unknown", "sent"].includes(operation.status)) continue;
    const { data: claimed, error: claimError } = await supabaseAdmin.from("swap_payment_evidence")
      .update({ rebroadcast_at: new Date(now).toISOString() }).eq("swap_id", e.swap_id).eq("step", e.step)
      .or(`rebroadcast_at.is.null,rebroadcast_at.lt.${new Date(now - 600_000).toISOString()}`).select("swap_id");
    if (claimError || !claimed?.length) continue;
    try {
      const { replayTsdBytes } = await import("./tsd-recovery");
      if (["ethereum", "base", "bsc"].includes(e.network)) {
        const { sendRawTransaction } = await import("@/lib/evm.server");
        await replayTsdBytes(e.raw, raw => sendRawTransaction(e.network as "ethereum" | "base" | "bsc", raw));
      } else if (e.network === "btc") {
        const { broadcastBtcTx } = await import("@/lib/btc/io.server");
        await replayTsdBytes(e.raw, broadcastBtcTx);
      } else if (e.network === "ltc") {
        const { broadcastFor } = await import("@/lib/utxo/io.server");
        await replayTsdBytes(e.raw, raw => broadcastFor("ltc", raw));
      } else if (["doge", "bch", "dash"].includes(e.network)) {
        const { bookBroadcast } = await import("./send-io.server");
        await replayTsdBytes(e.raw, raw => bookBroadcast(e.network.toUpperCase() as "DOGE" | "BCH" | "DASH", raw));
      }
      // Short-lived XRP/SOL/TRON/ADA payloads remain monitor-only until their
      // original ledger/block validity can be independently checked. Never re-sign.
    } catch {
      // A refusal or timeout is not proof of non-delivery. Keep all evidence.
    }
  }
}