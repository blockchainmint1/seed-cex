import { poolDayRows, poolRef } from "./pool-prices";

type Admin = (typeof import("@/integrations/supabase/client.server"))["supabaseAdmin"];

/** Saves finished daily closes for every active pool-priced coin. Returns rows saved. */
export async function syncPoolPrices(db: Admin, nowMs = Date.now(), onlyId?: string): Promise<number> {
  let q = db.from("ai_coins").select("id, swap_coin").eq("active", true).like("swap_coin", "POOL:%");
  if (onlyId) q = q.eq("id", onlyId);
  const { data: coins } = await q;
  let saved = 0;
  for (const c of coins ?? []) {
    const ref = poolRef(c.swap_coin);
    if (!ref) continue;
    try {
      const res = await fetch(`https://api.geckoterminal.com/api/v2/networks/${ref.net}/pools/${ref.pool}/ohlcv/day?limit=1000&currency=usd&token=${ref.token}`, { redirect: "manual", headers: { accept: "application/json" } });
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

/** GeckoTerminal's pools for one coin (read-only, no key). */
export async function tokenPools(net: string, token: string): Promise<unknown> {
  const res = await fetch(`https://api.geckoterminal.com/api/v2/networks/${net}/tokens/${token}/pools?page=1`, { redirect: "manual", headers: { accept: "application/json" } });
  if (!res.ok) return null;
  return ((await res.json()) as { data?: unknown }).data ?? null;
}
