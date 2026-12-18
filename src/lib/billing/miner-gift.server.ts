// Member-requested miner month; eligibility alone never starts a gift.
// Hash amounts are private member information: they are read, compared and dropped, never stored or returned.
import { MINER_GIFT_NOTE, minerTotalMhs, type MinerMonthStatus } from "./miner-gift";
import { activateMinerMonth } from "./miner-month";

const HME_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

/** Database-only status: visiting Billing never starts a gift or asks HME for mining data. */
export async function myMinerMonthStatus(userId: string): Promise<MinerMonthStatus> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const [profile, events] = await Promise.all([
    supabaseAdmin.from("profiles").select("hm_member_id").eq("id", userId).is("closed_at", null).maybeSingle(),
    supabaseAdmin.from("plan_grant_events").select("id").eq("user_id", userId).eq("action", "grant").eq("note", MINER_GIFT_NOTE).limit(1),
  ]);
  if (profile.error || events.error) return "unavailable";
  if (events.data?.length) return "used";
  return profile.data?.hm_member_id && HME_ID.test(profile.data.hm_member_id) ? "available" : "no_hme";
}

/** Authenticated member's explicit activation only. Never called on signup or by the admin batch action. */
export async function startMyMinerMonth(userId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const status = await myMinerMonthStatus(userId);
  const result = await activateMinerMonth(status, {
    total: async () => {
      const { data, error } = await supabaseAdmin.from("profiles").select("hm_member_id").eq("id", userId).is("closed_at", null).maybeSingle();
      if (error || !data?.hm_member_id || !HME_ID.test(data.hm_member_id)) return null;
      return (await minerTotals([{ id: userId, hmeId: data.hm_member_id }])).get(userId) ?? null;
    },
    claim: async () => {
      const { data, error } = await supabaseAdmin.rpc("claim_miner_pro_month", { _user: userId });
      if (error) { console.error("[miner-gift] activation failed", error.message); return "unavailable"; }
      return String(data);
    },
  });
  if (result.ok) {
    const { emailUser } = await import("../email/send.server");
    await emailUser(userId, "account-change", (r) => ({
      name: r.name, thing: "Seeds plan", at: new Date().toISOString(), timezone: r.timezone,
      headline: "You started your complimentary month of Seeds Pro.",
      changes: [
        "A thank-you for mining. Nothing was charged. Your plan end date is in Account → Billing.",
        "You can now post your own P2P offers. Any plan time you already had is preserved.",
        "Seeds never charges automatically. When Pro ends, renew yourself or return to Seeds Free.",
      ], ifNotYou: "tell the Seeds team at support@honest.money.",
    }), { dedupe: "miner-gift" }).catch((e: unknown) => console.error("[miner-gift] email failed", e));
    const { tellListingAdmins } = await import("../listing-pay.server");
    await tellListingAdmins("🎁 <b>Miner month started</b>\nA qualifying member chose to activate their complimentary Pro month.").catch(() => {});
  }
  return result;
}
