// Gives every qualifying Honest.Money miner their one free month of Seeds Pro (rules: miner-gift.ts).
// Hash amounts are private member information: they are read, compared and dropped, never stored or returned.
import { MINER_GIFT_GROUP, MINER_GIFT_MONTHS, MINER_GIFT_NOTE, MINER_GIFT_PLAN, hadMinerGift, minerTotalMhs, nextMinerBatch, qualifiesForMinerGift, type MinerGiftSummary } from "./miner-gift";
import { grantUntil } from "./plan-grants";

const HME_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE = 1000;

/** Total recorded MH/s per Seeds account id; accounts Honest.Money didn't answer for are left out. */
async function minerTotals(members: { id: string; hmeId: string }[]): Promise<Map<string, number>> {
  const { signedHmeHeaders } = await import("../hme-auth.server");
  const out = new Map<string, number>();
  for (let i = 0; i < members.length; i += 10) {
    const chunk = members.slice(i, i + 10);
    try {
      const body = JSON.stringify({ members: chunk.map((m) => m.hmeId) });
      const res = await fetch("https://honest.money/api/public/hme/members/mining", {
        method: "POST", headers: await signedHmeHeaders(body), redirect: "manual", body, signal: AbortSignal.timeout(15000),
      });
      if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) continue;
      const answer: unknown = await res.json();
      for (const m of chunk) {
        const total = minerTotalMhs(m.hmeId, answer);
        if (total != null) out.set(m.id, total);
      }
    } catch (e) {
      console.warn("[miner-gift] lookup failed for a group", e instanceof Error ? e.message : e);
    }
  }
  return out;
}

/**
 * Checks one group of open Honest.Money accounts (account-id order, starting after `after`) and gives the ones with
 * 100+ MH/s one free month of Pro through admin_grant_plan (which re-checks the admin and never takes time away).
 * The caller repeats with the returned `next` until it is null, so the whole list is walked however long it is
 * (audit MG1). Safe to run again: a member who already had the miner gift is skipped. `notify` emails each member.
 */
export async function runMinerGift(opts: { actorId: string; notify: boolean; after?: string | null }): Promise<MinerGiftSummary> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const had = new Set<string>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabaseAdmin.from("plan_grant_events").select("user_id, action, note")
      .eq("action", "grant").eq("note", MINER_GIFT_NOTE).order("id").range(from, from + PAGE - 1);
    if (error) throw new Error("Couldn't read the free-plan record.");
    for (const e of data ?? []) if (hadMinerGift([e])) had.add(e.user_id);
    if ((data?.length ?? 0) < PAGE) break;
  }

  // Members who already had the gift are not asked about again (Honest.Money logs every lookup in the member's own history).
  const members: { id: string; hmeId: string }[] = [];
  let after = opts.after ?? null;
  let next: string | null = null;
  for (;;) {
    let q = supabaseAdmin.from("profiles").select("id, hm_member_id").not("hm_member_id", "is", null).is("closed_at", null).order("id").limit(PAGE);
    if (after) q = q.gt("id", after);
    const { data, error } = await q;
    if (error) throw new Error("Couldn't read the member list.");
    const page = data ?? [];
    const step = nextMinerBatch(page, (p) => !!p.hm_member_id && HME_ID.test(p.hm_member_id) && !had.has(p.id), MINER_GIFT_GROUP - members.length);
    for (const p of step.take) if (p.hm_member_id) members.push({ id: p.id, hmeId: p.hm_member_id });
    if (step.lastSeen) after = step.lastSeen;
    if (members.length >= MINER_GIFT_GROUP) { next = after; break; }
    if (page.length === 0 || !step.lastSeen) break;
  }

  const totals = await minerTotals(members);
  const until = grantUntil(MINER_GIFT_MONTHS);
  const s: MinerGiftSummary = { checked: members.length, qualified: 0, given: 0, alreadyGiven: had.size, alreadyCovered: 0, unanswered: members.length - totals.size, next, until };
  const givenTo: string[] = [];
  for (const m of members) {
    if (!qualifiesForMinerGift(totals.get(m.id))) continue;
    s.qualified += 1;
    const { data: code, error } = await supabaseAdmin.rpc("admin_grant_plan", { _actor: opts.actorId, _user: m.id, _plan: MINER_GIFT_PLAN, _until: until, _note: MINER_GIFT_NOTE });
    if (error) throw new Error(`Stopped after ${s.given} gifts: the database refused one. Run it again to finish; nobody gets it twice.`);
    if (code === "not_admin") throw new Error("Only admins can give a plan.");
    if (code === "ok") { s.given += 1; givenTo.push(m.id); } else s.alreadyCovered += 1;
  }
  console.info("[miner-gift] run finished", { ...s, by: opts.actorId });

  if (opts.notify) {
    const { emailUser } = await import("../email/send.server");
    for (const id of givenTo) {
      await emailUser(id, "account-change", (r) => ({
        name: r.name, thing: "Seeds plan", at: new Date().toISOString(), timezone: r.timezone,
        headline: `You have Seeds Pro, free, until ${until.slice(0, 10)}.`,
        changes: [
          "A thank-you for mining: every Honest.Money miner with 100 MH/s or more gets one free month of Seeds Pro. Nothing was charged.",
          "With Pro you can post your own offers on the P2P marketplace at seeds.honest.money/p2p/sell.",
          "Seeds never charges automatically. When the free month ends you can keep Pro by paying in Account → Billing, or do nothing and go back to Seeds Free.",
        ],
        ifNotYou: "tell the Seeds team at support@honest.money.",
      }), { dedupe: "miner-gift" }).catch((e: unknown) => console.error("[miner-gift] email failed", e));
    }
  }
  return s;
}
