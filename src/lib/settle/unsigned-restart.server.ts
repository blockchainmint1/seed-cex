import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { fenceUnsignedRestart, type UnsignedLeg } from "./unsigned-restart";

/** Fail closed on every read. Never discard signed evidence or an active worker's claim. */
export async function fenceUnsignedTrade(tradeId: string): Promise<boolean> {
  return fenceUnsignedRestart({
    now: Date.now,
    read: async () => {
      const [esc, ap] = await Promise.all([
        supabaseAdmin.from("escrows").select("id, claimed_at, release_txid, funding_txid, sent_raw, sent_at, confirmed_at, funded_amount").eq("trade_id", tradeId),
        supabaseAdmin.from("send_approvals").select("id", { count: "exact", head: true }).eq("purpose", "trade_leg").eq("ref_id", tradeId).not("txid", "is", null),
      ]);
      if (esc.error || ap.error || !esc.data || ap.count == null) throw new Error("Couldn't verify that nothing was signed. The trade stays on hold.");
      return { legs: esc.data as UnsignedLeg[], approvalTxids: ap.count };
    },
    release: async l => {
      const { data, error } = await supabaseAdmin.from("escrows").update({ claimed_at: null })
        .eq("id", l.id).eq("trade_id", tradeId).eq("claimed_at", l.claimed_at!)
        .is("release_txid", null).is("funding_txid", null).is("sent_raw", null).is("sent_at", null).is("confirmed_at", null).eq("funded_amount", 0).select("id");
      return !error && data?.length === 1;
    },
  });
}
