import { createClient } from "@supabase/supabase-js";

/** Platform total from the daily snapshots, via the public totals-only function. */
export async function fetchPlatformBalanceTotal(): Promise<{ usd: number; wallets: number; asOf: string | null }> {
  const sb = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false } });
  const { data, error } = await sb.rpc("platform_balance_total");
  if (error) throw new Error("platform total unavailable");
  const row = Array.isArray(data) ? data[0] : null;
  return { usd: Number(row?.usd_total ?? 0), wallets: row?.wallets ?? 0, asOf: row?.as_of ?? null };
}
