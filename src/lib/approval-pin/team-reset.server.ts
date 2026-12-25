/**
 * Team reset of Seeds PINs (server-only). Callers have already been checked as unlocked admins
 * (team-reset.functions.ts); the database function checks the admin role again and logs every wipe.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { isPlaceholderEmail } from "@/lib/key-signin/rules";
import type { Person } from "@/lib/email-admin";
import { pinResetProblem } from "./team-reset";

/** Member ids with a stored PIN now, and member ids whose PIN the team has wiped. */
async function resetIds(): Promise<{ withPin: string[]; wiped: string[] }> {
  const [pins, events] = await Promise.all([
    supabaseAdmin.from("approval_pins").select("user_id").limit(5000),
    supabaseAdmin.from("approval_pin_events").select("user_id").eq("action", "reset_by_team").limit(5000),
  ]);
  if (pins.error || events.error) throw new Error("Couldn't read the PIN list.");
  return { withPin: [...new Set((pins.data ?? []).map((r) => r.user_id))], wiped: [...new Set((events.data ?? []).map((r) => r.user_id))] };
}

export async function pinResetStatus(): Promise<{ withPin: number; wiped: number }> {
  const ids = await resetIds();
  return { withPin: ids.withPin.length, wiped: ids.wiped.length };
}

/**
 * Who gets the reset notice: every member whose PIN the team wiped, plus anyone who still has
 * a stored PIN, so the notice reaches the same people whether it is sent before or after the wipe.
 * `unreachable` counts members with no real email address on their account.
 */
export async function pinResetPeople(): Promise<{ people: Person[]; unreachable: number }> {
  const ids = await resetIds();
  const all = [...new Set([...ids.wiped, ...ids.withPin])];
  if (!all.length) return { people: [], unreachable: 0 };
  const { data: profiles } = await supabaseAdmin.from("profiles").select("id, display_name").in("id", all);
  const names = new Map((profiles ?? []).map((p) => [p.id, p.display_name]));
  const people: Person[] = [];
  let unreachable = 0;
  for (const id of all) {
    const { data } = await supabaseAdmin.auth.admin.getUserById(id);
    const email = data?.user?.email?.trim().toLowerCase();
    if (!email || isPlaceholderEmail(email)) { unreachable++; continue; }
    people.push({ email, name: names.get(id) ?? null, userId: id });
  }
  return { people, unreachable };
}

/** Wipes every stored PIN. Returns how many were wiped. */
export async function resetAllPins(adminId: string, input: { confirm: string; reason: string }): Promise<{ wiped: number }> {
  const problem = pinResetProblem(input);
  if (problem) throw new Error(problem);
  const { data, error } = await supabaseAdmin.rpc("team_reset_approval_pins", { _actor: adminId, _reason: input.reason.trim() });
  if (error || data == null) {
    console.error("[pin-reset] team reset failed", error?.message);
    throw new Error("Couldn't reset the PINs. Nothing was changed.");
  }
  console.info("[pin-reset] team reset", { by: adminId, wiped: data });
  return { wiped: data };
}
