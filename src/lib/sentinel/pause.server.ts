/**
 * HME Sentinel receiving side, database calls (rules in ./pause.ts; table rules in migration 0284).
 * Service-role only. Nothing here touches a key, an order, a trade or a link.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { SentinelNotice } from "@/lib/aws-alarm/sentinel";
import { SENTINEL_APP, pauseProblem, spendPauseProblem, type OpenPause, type RecordOutcome } from "./pause";

/** Record a verified notice and pause trading for it, in one transaction. Null when recording failed. */
export async function recordSentinelNotice(topicArn: string, n: SentinelNotice): Promise<RecordOutcome | null> {
  const { data, error } = await supabaseAdmin.rpc("record_sentinel_notice", {
    _source_topic: topicArn, _app: SENTINEL_APP, _incident_id: n.id, _notice_type: n.type, _notice: n,
  });
  if (error || (data !== "relay" && data !== "busy" && data !== "done")) {
    console.error("[sentinel] could not record notice", n.type, n.id, error?.message ?? data);
    return null;
  }
  return data;
}

export async function markSentinelNoticeRelayed(topicArn: string, n: SentinelNotice): Promise<boolean> {
  const { error } = await supabaseAdmin.rpc("mark_sentinel_notice_relayed", { _source_topic: topicArn, _app: SENTINEL_APP, _incident_id: n.id, _notice_type: n.type });
  if (error) console.error("[sentinel] could not mark notice relayed", n.type, n.id, error.message);
  return !error;
}

export async function readOpenPauses(): Promise<{ ok: true; open: OpenPause[] } | { ok: false }> {
  // Any failure, thrown or returned, reads as "unknown", and unknown refuses orders.
  const { data, error } = await Promise.resolve().then(() => supabaseAdmin.rpc("sentinel_open_pauses"))
    .catch((e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) } }));
  if (error || !Array.isArray(data)) {
    console.error("[sentinel] could not read the trading pause", error?.message);
    return { ok: false };
  }
  return { ok: true, open: data.map((r) => ({ incidentId: r.incident_id, noticeType: r.notice_type as OpenPause["noticeType"], pausedAt: r.paused_at })) };
}

/** The refusal for a new order or a match while Sentinel has trading paused; null when open. */
export async function sentinelPauseProblem(): Promise<string | null> {
  return pauseProblem(await readOpenPauses());
}

/** The refusal for anything that would spend from a trading pocket while Sentinel has a pause open; null when open. */
export async function sentinelSpendPauseProblem(): Promise<string | null> {
  return spendPauseProblem(await readOpenPauses());
}

/** Lift every open pause. The caller has already passed requireAdmin; the database checks the role again. */
export async function liftSentinelPauses(adminId: string, note: string): Promise<number> {
  const { data, error } = await supabaseAdmin.rpc("lift_sentinel_pauses", { _admin: adminId, _note: note });
  if (error || typeof data !== "number") throw new Error("Couldn't lift the pause. Nothing was changed.");
  return data;
}
