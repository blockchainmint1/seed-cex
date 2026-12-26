/**
 * The BTC / TSD book while its switch is "early access only" (audit SEEDS-018). Server-only.
 *
 * Orders can be on the book from members who are not in early access: placed while the book was
 * open to everyone, or by a member who has since left the group. While the book is in early access
 * those orders are not part of it: they are never chosen for a match and never shown as depth, so
 * what a tester sees is what can actually trade. They stay the owner's, can be cancelled, and
 * return to the book untouched if it opens to everyone again.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { collectByKey } from "@/lib/market-stats";
import { earlyAccessMembers } from "@/lib/paths/access.server";
import { pathState } from "@/lib/paths/state";

export const BTC_BOOK_PAIR = "BTC_TSD";

/** Does the early-access rule apply to this pair right now? */
export function earlyAccessBook(pair: string): boolean {
  return pair === BTC_BOOK_PAIR && pathState("btc_market") === "testers";
}

/** The members whose resting orders may be matched on this pair, or null when every order may. Throws when it can't be read. */
export async function matchableOwners(pair: string): Promise<string[] | null> {
  return earlyAccessBook(pair) ? earlyAccessMembers() : null;
}

/** The ids of open orders that are part of this pair's book right now, or null when every open order is. Throws when it can't be read. */
export async function bookOrderIds(pair: string): Promise<Set<string> | null> {
  if (!earlyAccessBook(pair)) return null;
  const owners = new Set(await earlyAccessMembers());
  const orders = await collectByKey<{ id: string; user_id: string | null }>(async (after, limit) => {
    const q = supabaseAdmin.from("orders").select("id, user_id").eq("pair", pair).eq("settlement_model", "native_btc").in("status", ["open", "partial"]).order("id").limit(limit);
    const page = await (after ? q.gt("id", after) : q);
    return page.error ? null : (page.data ?? []);
  }, (o) => o.id);
  if (!orders.ok) throw new Error("Couldn't read who owns the open orders.");
  return new Set(orders.rows.filter((o) => o.user_id !== null && owners.has(o.user_id)).map((o) => o.id));
}
