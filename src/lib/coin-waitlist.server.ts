import { cleanSearch } from "./email-admin";

export async function listCoinWaitlist(qRaw: string, page: number) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  let query = supabaseAdmin.from("seeds_coin_waitlist").select("id, email, created_at, unsubscribed_at, confirmed_at, consent_text", { count: "exact" })
    .order("created_at", { ascending: false }).order("id", { ascending: false });
  const q = cleanSearch(qRaw);
  if (q) query = query.ilike("email", `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  const { data, error, count } = await query.range(page * 50, page * 50 + 49);
  if (error) throw new Error("Couldn't load the coin waitlist.");
  return { rows: data ?? [], total: count ?? 0 };
}