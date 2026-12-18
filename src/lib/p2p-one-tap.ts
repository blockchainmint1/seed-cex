// One-tap P2P approval in Telegram (Bobby, Dec 18 2026). Pure rules, no I/O.
// When the buyer marks a trade paid, the seller's Telegram alert IS the signed approval
// request: one tap sends the coins, with no sign-in. It is the same send_approvals row and
// the same owner-chat checks as a release started on the trade page; only who starts it changes.

/** How long the seller's "Tap to Approve" button works (agent-chosen, for Bobby to confirm). */
export const P2P_ONE_TAP_TTL_MS = 24 * 60 * 60_000;
export const P2P_ONE_TAP_APPROVE_LABEL = "✅ Tap to Approve";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** "24 hours" / "15 minutes" for the line that says when a request ends. */
export function ttlWords(ms: number): string {
  const mins = Math.round(ms / 60_000);
  if (mins >= 120 && mins % 60 === 0) return `${mins / 60} hours`;
  return `${mins} minute${mins === 1 ? "" : "s"}`;
}

/** The whole Telegram message (HTML). Every value shown is the trade's own stored term. */
export function oneTapText(i: {
  fiat: number; method: string; amount: string; asset: string; to: string;
  /** Extra exact terms (mirror conversion, outside-Seeds delivery). */
  what: string; tradeUrl: string;
}): string {
  return (
    `💵 <b>Buyer says they paid. Approve the release?</b>\n` +
    `The buyer says they sent <b>$${i.fiat.toFixed(2)}</b> by ${esc(i.method)}.\n\n` +
    `⚠️ <b>Check that the money is really in your account first.</b> A screenshot or message from the buyer is not proof.\n\n` +
    `Tap to Approve sends <b>${esc(i.amount)} ${esc(i.asset)}</b> from your trading pocket\n` +
    `to <code>${esc(i.to)}</code>\n` +
    `${esc(i.what)}\n\n` +
    `Nothing moves until you tap. Money not there yet? Just wait, the coins stay reserved. Decline only if you want to stop this request.\n` +
    `📎 Optional: reply to this message with a screenshot of the payment you received and Seeds adds it to the trade record.\n` +
    `<a href="${i.tradeUrl}">Open the trade</a>`
  );
}

/* ------------------------- payment screenshots sent in Telegram ------------------------- */

export const TELEGRAM_RECEIPT_MAX_BYTES = 8 * 1024 * 1024; // same 8 MB as the trade page
export const TELEGRAM_RECEIPTS_PER_TRADE = 10;
/** A seller may still add their proof for a day after the coins went out. */
export const TELEGRAM_RECEIPT_AFTER_RELEASE_MS = 24 * 60 * 60_000;

export type ReceiptKind = { type: string; ext: string };

/** Trust the bytes, not the name: only real PNG, JPEG, WebP, GIF or PDF files are stored. */
export function sniffReceipt(b: Uint8Array): ReceiptKind | null {
  const at = (i: number) => b[i] ?? -1;
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return { type: "image/png", ext: "png" };
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return { type: "image/jpeg", ext: "jpg" };
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x38) return { type: "image/gif", ext: "gif" };
  if (at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return { type: "image/webp", ext: "webp" };
  if (at(0) === 0x25 && at(1) === 0x50 && at(2) === 0x44 && at(3) === 0x46) return { type: "application/pdf", ext: "pdf" };
  return null;
}

export type TelegramFileMessage = {
  photo?: Array<{ file_id?: string; file_size?: number; width?: number }>;
  document?: { file_id?: string; file_size?: number; mime_type?: string };
};

/** The file to fetch from a Telegram message: the largest photo size, or an attached image/PDF. */
export function pickTelegramFile(m: TelegramFileMessage): { fileId: string } | { problem: string } | null {
  const photos = (m.photo ?? []).filter((p) => typeof p.file_id === "string" && p.file_id);
  const best = photos.sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0];
  const pick = best ?? (m.document?.file_id ? m.document : null);
  if (!pick?.file_id) return null;
  if ((pick.file_size ?? 0) > TELEGRAM_RECEIPT_MAX_BYTES) return { problem: "That file is over 8 MB. Send a smaller screenshot." };
  return { fileId: pick.file_id };
}

export type ReceiptTrade = { id: string; status: string; releasedAt: string | null };

function receiptOpen(t: ReceiptTrade, nowMs: number): boolean {
  if (t.status === "open" || t.status === "paid" || t.status === "disputed") return true;
  return t.status === "released" && t.releasedAt != null && nowMs - Date.parse(t.releasedAt) <= TELEGRAM_RECEIPT_AFTER_RELEASE_MS;
}

/**
 * Which of the seller's own trades a screenshot belongs to. A reply to a trade's approval
 * message names that trade; otherwise it is accepted only when exactly one trade could be meant.
 */
export function receiptTradeChoice(i: { replied: ReceiptTrade | null; repliedToSomething: boolean; candidates: ReceiptTrade[]; nowMs: number }):
  { tradeId: string } | { problem: string } {
  if (i.replied) {
    return receiptOpen(i.replied, i.nowMs) ? { tradeId: i.replied.id } : { problem: "That trade is closed, so nothing was added." };
  }
  const open = i.candidates.filter((t) => receiptOpen(t, i.nowMs));
  if (open.length === 1 && !i.repliedToSomething) return { tradeId: open[0]!.id };
  if (!open.length) return { problem: "You have no P2P sale waiting for a payment screenshot, so nothing was saved." };
  return { problem: "To add a payment screenshot, reply with it to the trade's “Buyer says they paid” message, so Seeds knows which trade it belongs to." };
}

/* ------------------------------ the seller's own switch ------------------------------ */

/**
 * One-tap is each seller's choice and starts off (Bobby, Dec 18): with it on, their Telegram
 * alone can release a sale to that trade's buyer. Switching it ON needs a fresh authenticator
 * code and a connected Telegram; switching it off is always allowed.
 */
export function oneTapChangeProblem(i: { on: boolean; hasProfile: boolean; codeFresh: boolean; telegramReady: boolean }): string | null {
  if (!i.hasProfile) return "Create your trader profile first.";
  if (!i.on) return null;
  if (!i.telegramReady) return "Connect Telegram first (Account → Alerts). One-tap approval arrives there.";
  if (!i.codeFresh) return "Enter a new 6-digit code from your authenticator app to switch this on.";
  return null;
}
