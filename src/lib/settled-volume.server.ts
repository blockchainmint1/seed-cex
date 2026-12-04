import { createClient } from "@supabase/supabase-js";
import { settledDollarVolume } from "./market-stats";

/** Sum of settled trades' dollar value in the last 24h across all Seeds order books. */
export async function fetchSettledVolume24h(): Promise<number> {
  const supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false },
  });
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const { data, error } = await supabase
    .from("trades")
    .select("amount, price, status, created_at")
    .eq("status", "settled")
    .gte("created_at", since)
    .limit(5000);
  if (error) {
    console.error("[settled-volume] read failed", error);
    return 0;
  }
  return settledDollarVolume(
    (data ?? []).map((t) => ({ amount: Number(t.amount), price: Number(t.price), status: t.status, createdAt: t.created_at })),
  );
}
