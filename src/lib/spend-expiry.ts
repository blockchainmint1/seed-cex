// Member-chosen expiry of Seeds' spending access to a linked pocket. Pure rules (tested in spend-expiry.test.ts);
// Web Crypto only, so it runs in the browser, the Worker and bun.
//
// "Expiry" erases Seeds' sealed key and keeps the link active as view-only: balances and history stay,
// nothing can be signed until the member links the wallet again. While the key is still there,
// moving the date is only a row change, so the owner can do it from their own trusted Telegram chat.

export const SPEND_EXPIRY_CHOICES = [0, 7, 30, 90] as const; // days; 0 = never
export const SPEND_EXTEND_CHOICES = [7, 30] as const;
export type SpendExtendDays = (typeof SPEND_EXTEND_CHOICES)[number];
export const SPEND_REMIND_MS = 48 * 3600_000;
export const SPEND_LAST_CALL_MS = 6 * 3600_000;
export const SPEND_CANCEL_REASON = "spend_access_ended";
const DAY = 86_400_000;

export function isSpendExpiryChoice(d: unknown): d is (typeof SPEND_EXPIRY_CHOICES)[number] {
  return (SPEND_EXPIRY_CHOICES as readonly unknown[]).includes(d);
}

/** The end time for a choice made now (whole seconds, so signed buttons can bind to it). Never = null. */
export function expiryFromChoice(days: number, nowMs: number): string | null {
  if (!isSpendExpiryChoice(days)) throw new Error("Pick never, 7, 30 or 90 days.");
  return days === 0 ? null : new Date(Math.floor((nowMs + days * DAY) / 1000) * 1000).toISOString();
}

/** Extending adds the days to the scheduled end, or to now when that has already passed. */
export function extendedExpiry(currentIso: string, days: number, nowMs: number): string {
  if (!(SPEND_EXTEND_CHOICES as readonly number[]).includes(days)) throw new Error("Extend by 7 or 30 days.");
  const cur = Date.parse(currentIso);
  if (!Number.isFinite(cur)) throw new Error("No end date to extend.");
  return new Date(Math.floor((Math.max(cur, nowMs) + days * DAY) / 1000) * 1000).toISOString();
}

export type SpendStage = "never" | "scheduled" | "waiting" | "ended";

/** never: no end date · scheduled: ends later · waiting: time is up but the key is kept until trades finish · ended: key erased. */
export function spendStage(i: { expiresAt: string | null; expiredAt: string | null; hasKey: boolean; nowMs: number }): SpendStage {
  if (i.expiredAt) return "ended";
  if (!i.expiresAt || !i.hasKey) return "never";
  return Date.parse(i.expiresAt) <= i.nowMs ? "waiting" : "scheduled";
}

/** Which reminder is owed for this end date: one inside 48 hours, a last call inside 6. Each is sent once. */
export function reminderDue(i: { expiresAt: string; alertedAt: string | null; nowMs: number }): "first" | "last" | null {
  const end = Date.parse(i.expiresAt);
  if (!Number.isFinite(end) || end <= i.nowMs || end - i.nowMs > SPEND_REMIND_MS) return null;
  const alerted = i.alertedAt ? Date.parse(i.alertedAt) : null;
  if (alerted == null) return end - i.nowMs <= SPEND_LAST_CALL_MS ? "last" : "first";
  return end - i.nowMs <= SPEND_LAST_CALL_MS && alerted < end - SPEND_LAST_CALL_MS ? "last" : null;
}

export type SpendActivity = { openOrders: number; p2pListings: number; running: number };

/** "2 open orders, 1 P2P listing and 1 trade or swap in progress" — or null when nothing is open. */
export function activityLine(a: SpendActivity): string | null {
  const n = (c: number, one: string, many: string) => (c > 0 ? `${c} ${c === 1 ? one : many}` : null);
  const bits = [n(a.openOrders, "open order", "open orders"), n(a.p2pListings, "P2P listing", "P2P listings"), n(a.running, "trade or swap in progress", "trades or swaps in progress")]
    .filter((b): b is string => b != null);
  if (!bits.length) return null;
  return bits.length === 1 ? bits[0]! : `${bits.slice(0, -1).join(", ")} and ${bits[bits.length - 1]}`;
}

/** "in 2 days" / "in 5 hours" / "in under an hour". */
export function timeLeft(expiresAt: string, nowMs: number): string {
  const ms = Date.parse(expiresAt) - nowMs;
  if (!(ms > 0)) return "now";
  if (ms >= 36 * 3600_000) return `in ${Math.round(ms / DAY)} days`;
  if (ms >= 3600_000) { const h = Math.round(ms / 3600_000); return `in ${h} hour${h === 1 ? "" : "s"}`; }
  return "in under an hour";
}

export function utcStamp(iso: string): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}, ${d.toISOString().slice(11, 16)} UTC`;
}

/** Shown wherever a send is refused because the key is gone. */
export const SPEND_ENDED_MESSAGE = "Seeds' spending access to your pocket has ended, so nothing can be sent. You can still see balances and history. Link your wallet again in Account → Security to trade.";

/** Replaces the "approve-every-trade" wording for an instant-access link whose key was erased. */
export function noKeyMessage(link: { mode: string; hasKey: boolean } | null, fallback: string): string {
  return link && link.mode === "access" && !link.hasKey ? SPEND_ENDED_MESSAGE : fallback;
}

// ---- Signed Telegram buttons -------------------------------------------------------------------------
// callback_data = "<prefix>:<link id>:<sig>" (≤ 64 bytes). The signature covers the choice, the link, its owner
// AND the end time the alert was about, so an old button can't stack extensions or act on a later schedule.

export type ExtendChoice = SpendExtendDays | 0; // 0 = let it end
const PREFIX: Record<ExtendChoice, string> = { 7: "xe7", 30: "xe3", 0: "xe0" };
const CHOICE: Record<string, ExtendChoice> = { xe7: 7, xe3: 30, xe0: 0 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SIG_LEN = 16;
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function sign(key: string, choice: ExtendChoice, linkId: string, userId: string, expiresAt: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const msg = `seeds-spend-extend|${choice}|${linkId}|${userId}|${Date.parse(expiresAt)}`;
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg)))).slice(0, SIG_LEN);
}

export async function extendButtonData(key: string, choice: ExtendChoice, linkId: string, userId: string, expiresAt: string): Promise<string> {
  if (!key || !UUID.test(linkId) || !Number.isFinite(Date.parse(expiresAt))) throw new Error("bad extend button");
  return `${PREFIX[choice]}:${linkId}:${await sign(key, choice, linkId, userId, expiresAt)}`;
}

export function parseExtendData(data: unknown): { choice: ExtendChoice; linkId: string; sig: string } | null {
  if (typeof data !== "string" || data.length > 64) return null;
  const [p, linkId, sig, ...rest] = data.split(":");
  const choice = p ? CHOICE[p] : undefined;
  if (choice === undefined || rest.length || !UUID.test(linkId ?? "") || !sig || sig.length !== SIG_LEN) return null;
  return { choice, linkId: linkId!, sig };
}

export async function extendSignatureOk(key: string, d: { choice: ExtendChoice; linkId: string; sig: string }, userId: string, expiresAt: string | null): Promise<boolean> {
  if (!key || !expiresAt || !Number.isFinite(Date.parse(expiresAt))) return false;
  const want = await sign(key, d.choice, d.linkId, userId, expiresAt);
  let diff = want.length ^ d.sig.length;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ (d.sig.charCodeAt(i) || 0);
  return diff === 0;
}

export type ExtendDecision = "refuse" | "ended" | "stale" | "keep" | "extend";

/** What a tap may do. Only the owner's own verified, trusted private chat counts; an ended link can't be extended;
 *  a button for an earlier end date is stale. */
export function extendDecision(i: {
  choice: ExtendChoice;
  signatureOk: boolean;
  privateChat: boolean;
  tapChatId: string;
  ownerChatId: string | null;
  ownerChatTrusted: boolean;
  linkActive: boolean;
  hasKey: boolean;
}): ExtendDecision {
  if (!i.privateChat || !i.ownerChatTrusted || !i.ownerChatId || i.ownerChatId !== i.tapChatId) return "refuse";
  if (!i.linkActive || !i.hasKey) return "ended";
  if (!i.signatureOk) return "stale";
  return i.choice === 0 ? "keep" : "extend";
}
