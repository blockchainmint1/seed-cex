/**
 * Team reset of Seeds PINs (server-only). Callers have already been checked as unlocked admins
 * (team-reset.functions.ts); the database function checks the admin role again and logs every wipe.
 *
 * Each reset is a batch with its own member list (migration 0284). The notice is worked out per
 * batch here, in one place, so the admin panel, the audience list and the send all see the same
 * people; the send is refused when that set changed after the admin looked at it.
 */
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { isPlaceholderEmail } from "@/lib/key-signin/rules";
import type { Person } from "@/lib/email-admin";
import { deliveryCounts, notifiedMembers, pinNoticePlan, pinResetAudience, pinResetAudienceLabel, pinResetProblem, recipientSetText, type NoticeMember, type NoticePlan } from "./team-reset";

function fail(what: string): never { throw new Error(`Couldn't read ${what}.`); }

export type PinNotice = {
  batchId: string;
  audience: string;
  label: string;
  resetAt: string;
  plan: NoticePlan;
  /** Fingerprint of the exact recipients a send now would reach. */
  setKey: string;
  /** What has happened to this batch's notice so far. */
  delivery: { sent: number; failed: number; waiting: number };
};

/** The notice for one reset batch, or null when the batch doesn't exist. Any failed read throws: no partial list. */
export async function pinNoticeFor(batchId: string): Promise<PinNotice | null> {
  const { data: batch, error } = await supabaseAdmin.from("approval_pin_reset_batches").select("id, created_at").eq("id", batchId).maybeSingle();
  if (error) fail("the PIN reset");
  if (!batch) return null;
  const audience = pinResetAudience(batch.id);
  const [members, pins, camps] = await Promise.all([
    supabaseAdmin.from("approval_pin_reset_members").select("user_id").eq("batch_id", batch.id).order("user_id").limit(5000),
    supabaseAdmin.from("approval_pins").select("user_id").limit(5000),
    supabaseAdmin.from("email_campaigns").select("id").eq("audience", audience).limit(200),
  ]);
  if (members.error || pins.error || camps.error) fail("the PIN reset list");
  const ids = (members.data ?? []).map((r) => r.user_id);
  const campIds = (camps.data ?? []).map((c) => c.id);
  let sent: { user_id: string | null; status: string }[] = [];
  if (campIds.length) {
    const msgs = await supabaseAdmin.from("email_messages").select("user_id, status").in("campaign_id", campIds).limit(10000);
    if (msgs.error) fail("the sent notices");
    sent = msgs.data ?? [];
  }
  const names = new Map<string, string | null>();
  if (ids.length) {
    const profiles = await supabaseAdmin.from("profiles").select("id, display_name").in("id", ids);
    if (profiles.error) fail("the member names");
    for (const p of profiles.data ?? []) names.set(p.id, p.display_name);
  }
  const list: NoticeMember[] = [];
  for (const id of ids) {
    const { data, error: e } = await supabaseAdmin.auth.admin.getUserById(id);
    // A deleted account has no address; any other failure must not shrink the list silently.
    if (e && e.status !== 404) fail("a member's email address");
    const email = data?.user?.email?.trim().toLowerCase() ?? null;
    list.push({ userId: id, email: email && !isPlaceholderEmail(email) ? email : null, name: names.get(id) ?? null });
  }
  const plan = pinNoticePlan(list, { hasPinNow: new Set((pins.data ?? []).map((r) => r.user_id)), notified: notifiedMembers(sent) });
  return {
    batchId: batch.id, audience, label: pinResetAudienceLabel(batch.created_at), resetAt: batch.created_at, plan,
    setKey: createHash("sha256").update(recipientSetText(plan.recipients)).digest("hex").slice(0, 32),
    delivery: deliveryCounts(sent),
  };
}

/** The newest reset batches, each with its notice. */
export async function pinNotices(limit = 5): Promise<PinNotice[]> {
  const { data, error } = await supabaseAdmin.from("approval_pin_reset_batches").select("id").order("created_at", { ascending: false }).limit(limit);
  if (error) fail("the PIN resets");
  const out: PinNotice[] = [];
  for (const b of data ?? []) { const n = await pinNoticeFor(b.id); if (n) out.push(n); }
  return out;
}

export type PinResetRow = Omit<PinNotice, "plan"> & { affected: number; toSend: number; alreadySet: number; alreadySent: number; noEmail: number; recipients: Person[] };
export type PinResetStatus = {
  /** Members with a stored PIN right now. */
  withPin: number;
  /** Newest first. */
  resets: PinResetRow[];
};
export async function pinResetStatus(): Promise<PinResetStatus> {
  const [pins, notices] = await Promise.all([
    supabaseAdmin.from("approval_pins").select("user_id", { count: "exact", head: true }),
    pinNotices(),
  ]);
  if (pins.error) fail("the PIN list");
  return {
    withPin: pins.count ?? 0,
    resets: notices.map(({ plan, ...n }) => ({
      ...n, affected: plan.affected, toSend: plan.recipients.length, alreadySet: plan.alreadySet, alreadySent: plan.alreadySent, noEmail: plan.noEmail,
      recipients: plan.recipients,
    })),
  };
}

/** Wipes every stored PIN as one batch. Returns the batch and how many members it wiped. */
export async function resetAllPins(adminId: string, input: { confirm: string; reason: string }): Promise<{ batchId: string; wiped: number }> {
  const problem = pinResetProblem(input);
  if (problem) throw new Error(problem);
  const { data, error } = await supabaseAdmin.rpc("team_reset_approval_pins", { _actor: adminId, _reason: input.reason.trim() });
  if (error || !data) {
    console.error("[pin-reset] team reset failed", error?.message);
    throw new Error(error?.message?.includes("No stored PIN") ? "There is no stored PIN to reset." : "Couldn't reset the PINs. Nothing was changed.");
  }
  const { count } = await supabaseAdmin.from("approval_pin_reset_members").select("user_id", { count: "exact", head: true }).eq("batch_id", data);
  console.info("[pin-reset] team reset", { by: adminId, batch: data, wiped: count });
  return { batchId: data, wiped: count ?? 0 };
}
