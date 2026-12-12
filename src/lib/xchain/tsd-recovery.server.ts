import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import { replayTsdBytes, tsdReplayAllowed } from "./tsd-recovery";

type Row = Database["public"]["Tables"]["tsd_routes"]["Row"];

export async function recordTsdPayment(r: Row, step: "tsd" | "usdc", txid: string, raw: string, nonce?: number) {
  if (!r.working_until) throw new Error("The TSD worker no longer owns this step. Nothing was broadcast.");
  const { data, error } = await supabaseAdmin.rpc("record_tsd_signed_payment", {
    _id: r.id, _user: r.user_id, _lease: r.working_until, _step: step, _txid: txid, _raw: raw,
    ...(nonce === undefined ? {} : { _nonce: nonce }),
  });
  if (error || data !== true) throw new Error("Could not safely record this TSD payment. Nothing was broadcast.");
}

/** Never recreate a signature, infer non-delivery, or replay into a closed bridge order. */
export async function recoverTsdPayment(r: Row, step: "tsd" | "usdc") {
  const raw = step === "tsd" ? r.tsd_raw : r.usdc_raw;
  const txid = step === "tsd" ? r.tsd_txid : r.usdc_txid;
  if (!raw || !txid || !r.bridge_order_id || !r.working_until) return;
  const { getBridgeOrder } = await import("./tsd-bridge.server");
  const order = await getBridgeOrder(r.bridge_order_id);
  const now = Date.now();
  if (!tsdReplayAllowed({ raw, txid, orderStatus: order.status ?? "", expiresAt: order.expiresAt ?? null, lastReplay: r.payment_rebroadcast_at }, now)) return;
  const { data, error } = await supabaseAdmin.from("tsd_routes").update({ payment_rebroadcast_at: new Date(now).toISOString() })
    .eq("id", r.id).eq("working_until", r.working_until).gt("working_until", new Date(now).toISOString())
    .or(`payment_rebroadcast_at.is.null,payment_rebroadcast_at.lt.${new Date(now - 600_000).toISOString()}`).select("id");
  if (error || !data?.length) return;
  if (step === "tsd") {
    const { rpc } = await import("@/lib/rpc.server");
    await replayTsdBytes(raw, bytes => rpc("txc", "sendrawtransaction", [bytes]));
  } else {
    const { sendRawTransaction } = await import("@/lib/evm.server");
    await replayTsdBytes(raw, bytes => sendRawTransaction("ethereum", bytes));
  }
}