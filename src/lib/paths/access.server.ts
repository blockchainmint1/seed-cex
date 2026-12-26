/**
 * Launch paths: is this member allowed on a path right now? (server-only)
 *
 * "Early access" is the database role "beta", plus every admin. A failed lookup answers no:
 * a path in its early-access stage stays closed to anyone we can't confirm.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { PathKey } from "./registry";
import { pathState } from "./state";
import { collectByKey } from "@/lib/market-stats";

export async function isEarlyAccess(userId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.from("user_roles").select("role").eq("user_id", userId).in("role", ["admin", "beta"]).limit(1);
  return !error && Boolean(data?.length);
}

/** Which of these members are in early access. Asked in small groups; a failed group counts nobody in. */
export async function earlyAccessAmong(ids: string[]): Promise<Set<string>> {
  const unique = [...new Set(ids)];
  const out = new Set<string>();
  for (let i = 0; i < unique.length; i += 100) {
    const group = unique.slice(i, i + 100);
    const { data, error } = await supabaseAdmin.from("user_roles").select("user_id").in("user_id", group).in("role", ["admin", "beta"]).limit(1000);
    if (error) continue;
    for (const r of data ?? []) out.add(r.user_id);
  }
  return out;
}

/** May this member use the path? Looks the member up only when the path is in its early-access stage. */
export async function pathOpenToUser(key: PathKey, userId: string): Promise<boolean> {
  const s = pathState(key);
  if (s === "open") return true;
  if (s === "off") return false;
  return isEarlyAccess(userId);
}

/** May these members use the path together (both sides of one trade)? */
export async function pathOpenToAll(key: PathKey, userIds: string[]): Promise<boolean> {
  const s = pathState(key);
  if (s === "open") return true;
  if (s === "off") return false;
  const inGroup = await earlyAccessAmong(userIds);
  return userIds.every((id) => inGroup.has(id));
}

/** Every member in early access. Read whole; throws when it can't be, so a caller never works from part of the group. */
export async function earlyAccessMembers(): Promise<string[]> {
  const got = await collectByKey<{ user_id: string }>(async (after, limit) => {
    const q = supabaseAdmin.from("user_roles").select("user_id").in("role", ["admin", "beta"]).order("user_id").limit(limit);
    const page = await (after ? q.gt("user_id", after) : q);
    return page.error ? null : (page.data ?? []);
  }, (r) => r.user_id);
  if (!got.ok) throw new Error("Couldn't read who is in early access.");
  return got.rows.map((r) => r.user_id);
}
