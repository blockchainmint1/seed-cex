import { supabaseAdmin } from "@/integrations/supabase/client.server";

/**
 * The opposing live book for approval and matching. Self-orders are excluded in
 * the database query, before the 25-row cutoff, so approval and execution see
 * the same available offers. The caller's already-approved price remains the
 * matching bound; this helper never reprices it.
 */
export async function opposingBook(
  userId: string,
  pair: string,
  opposite: "buy" | "sell",
  takerSide: "buy" | "sell",
  limitPrice: number | null,
) {
  let query = supabaseAdmin
    .from("orders")
    .select("id, user_id, side, price, amount, filled, status, created_at")
    .eq("pair", pair)
    .eq("side", opposite)
    .in("status", ["open", "partial"])
    .neq("user_id", userId);
  if (pair === "BTC_TSD") query = query.eq("settlement_model", "native_btc");
  if (limitPrice != null) {
    query = takerSide === "buy" ? query.lte("price", limitPrice) : query.gte("price", limitPrice);
  }
  const { data, error } = await query
    .order("price", { ascending: takerSide === "buy" })
    .order("created_at", { ascending: true })
    .limit(25);
  if (error) throw new Error(error.message);
  return data ?? [];
}
