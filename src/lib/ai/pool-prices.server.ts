import { poolAddressOf, poolDayRows } from "./pool-prices";

type Admin = (typeof import("@/integrations/supabase/client.server"))["supabaseAdmin"];

/** Saves finished daily closes for every active pool-priced coin. Returns rows saved. */
export async function syncPoolPrices(db: Admin, nowMs = Date.now()): Promise<number> {
  const { data: coins } = await db.from("ai_coins").select("id, swap_coin").eq("active", true).like("swap_coin", "POOL:%");
  let saved = 0;
  for (const c of coins ?? []) {
    const pool = poolAddressOf(c.swap_coin);
    if (!pool) continue;
    try {
      const res = await fetch(`https://api.geckoterminal.com/api/v2/networks/eth/pools/${pool}/ohlcv/day?limit=1000&currency=usd&token=base`, { redirect: "manual", headers: { accept: "application/json" } });
      if (!res.ok) continue;
      const body = (await res.json()) as { data?: { attributes?: { ohlcv_list?: unknown } } };
      const rows = poolDayRows(c.id, body.data?.attributes?.ohlcv_list, nowMs);
      if (!rows.length) continue;
      const { error } = await db.from("ai_daily_prices").upsert(rows, { onConflict: "coin_id,day" });
      if (!error) saved += rows.length;
    } catch (e) { console.error("[ai] pool prices failed", c.id, e); }
  }
  return saved;
}
