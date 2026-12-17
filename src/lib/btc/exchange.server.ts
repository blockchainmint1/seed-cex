import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { fetchBtcTransaction } from "./io.server";

/** Caller must be a party; checking depth never creates a payment or changes its terms. */
export async function watchBtcExchangeLeg(userId: string, tradeId: string) {
  const { data: trade, error } = await supabaseAdmin.from("trades")
    .select("pair,maker_id,taker_id").eq("id", tradeId).maybeSingle();
  if (error) throw new Error("Couldn't read this trade.");
  if (!trade || (trade.maker_id !== userId && trade.taker_id !== userId)) throw new Error("Trade not found.");
  if (trade.pair !== "BTC_TSD") throw new Error("This is not a Bitcoin market trade.");
  const { data: escrow, error: escrowError } = await supabaseAdmin.from("escrows")
    .select("release_txid").eq("trade_id", tradeId).eq("leg", "btc").maybeSingle();
  if (escrowError) throw new Error("Couldn't read this payment.");
  const id = escrow?.release_txid ?? null;
  const tx = id ? await fetchBtcTransaction(id) : null;
  return { id, chain: "btc", confirmations: tx?.confirmations ?? null };
}
