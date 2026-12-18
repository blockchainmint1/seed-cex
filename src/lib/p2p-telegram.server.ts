/**
 * A payment screenshot sent to the Seeds bot by a P2P seller (Bobby, Dec 18 2026).
 * Server-only. The photo is accepted only from the seller's own verified private chat,
 * only for one of their own trades, and is stored exactly like a trade-page upload.
 * It is a record for the trade chat; it never releases, cancels or changes a trade.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { pickTelegramFile, receiptTradeChoice, sniffReceipt, TELEGRAM_RECEIPT_MAX_BYTES, TELEGRAM_RECEIPTS_PER_TRADE, type ReceiptTrade, type TelegramFileMessage } from "./p2p-one-tap";

export type TelegramPhotoMessage = TelegramFileMessage & {
  caption?: string;
  chat?: { id?: number; type?: string };
  reply_to_message?: { message_id?: number };
};

const TRADE_COLS = "id, seller_id, buyer_id, status, released_at";

/** Returns an outcome label, or null when the message carries no file. Never throws. */
export async function handleP2pScreenshot(msg: TelegramPhotoMessage): Promise<string | null> {
  const picked = pickTelegramFile(msg);
  if (!picked) return null;
  const chatId = msg.chat?.id;
  if (!chatId || msg.chat?.type !== "private") return "ignored";
  const { sendTelegram, telegramFile } = await import("./telegram.server");
  const say = (text: string) => sendTelegram(String(chatId), `🌱 <b>Seeds P2P</b>\n${text}`).catch(() => {});
  try {
    const { data: owners } = await supabaseAdmin.from("profiles").select("id")
      .eq("telegram_chat_id", String(chatId)).eq("telegram_verified", true).limit(5);
    const ids = (owners ?? []).map((o) => o.id);
    if (!ids.length) return "ignored"; // not a member's chat: say nothing
    if ("problem" in picked) { await say(picked.problem); return "refused"; }

    const asTrade = (r: { id: string; status: string; released_at: string | null }): ReceiptTrade => ({ id: r.id, status: r.status, releasedAt: r.released_at });
    const replyId = msg.reply_to_message?.message_id;
    let replied: ReceiptTrade | null = null;
    if (replyId) {
      const { data: ap } = await supabaseAdmin.from("send_approvals").select("ref_id, user_id")
        .eq("purpose", "p2p_release").eq("telegram_chat_id", String(chatId)).eq("telegram_message_id", replyId)
        .in("user_id", ids).limit(1).maybeSingle();
      if (ap) {
        const { data: row } = await supabaseAdmin.from("p2p_trades").select(TRADE_COLS).eq("id", ap.ref_id).eq("seller_id", ap.user_id).maybeSingle();
        if (row) replied = asTrade(row);
      }
    }
    const since = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
    const { data: rows } = replied ? { data: [] } : await supabaseAdmin.from("p2p_trades").select(TRADE_COLS)
      .in("seller_id", ids).or(`status.in.(open,paid,disputed),and(status.eq.released,released_at.gte.${since})`).limit(20);
    const choice = receiptTradeChoice({ replied, repliedToSomething: Boolean(replyId), candidates: (rows ?? []).map(asTrade), nowMs: Date.now() });
    if ("problem" in choice) { await say(choice.problem); return "refused"; }

    const { data: t } = await supabaseAdmin.from("p2p_trades").select(TRADE_COLS).eq("id", choice.tradeId).maybeSingle();
    if (!t || !ids.includes(t.seller_id)) { await say("That trade wasn't found, so nothing was saved."); return "refused"; }
    const { count } = await supabaseAdmin.from("p2p_messages").select("id", { count: "exact", head: true })
      .eq("trade_id", t.id).eq("sender_id", t.seller_id).not("attachment_path", "is", null);
    if ((count ?? 0) >= TELEGRAM_RECEIPTS_PER_TRADE) { await say("This trade already has the most files it can hold. Nothing was added."); return "refused"; }

    const bytes = await telegramFile(picked.fileId, TELEGRAM_RECEIPT_MAX_BYTES);
    const kind = bytes ? sniffReceipt(bytes) : null;
    if (!bytes || !kind) { await say("Seeds can only save a photo (PNG, JPG, WebP, GIF) or a PDF under 8 MB. Nothing was added."); return "refused"; }

    const path = `${t.id}/${crypto.randomUUID()}.${kind.ext}`;
    const { error } = await supabaseAdmin.storage.from("p2p-receipts").upload(path, bytes, { contentType: kind.type });
    if (error) throw new Error(error.message);
    const caption = (msg.caption ?? "").trim().slice(0, 500);
    const { error: saveError } = await supabaseAdmin.from("p2p_messages").insert({
      trade_id: t.id, sender_id: t.seller_id,
      body: caption || "📎 Payment screenshot sent from Telegram",
      attachment_path: path, attachment_name: `telegram-screenshot.${kind.ext}`,
    });
    if (saveError) {
      await supabaseAdmin.storage.from("p2p-receipts").remove([path]);
      throw new Error(saveError.message);
    }
    const { p2pAlert } = await import("./p2p.server");
    await p2pAlert(t.buyer_id, t.id, "📎 The seller added a payment screenshot to the trade.");
    await say(`Saved. Your screenshot is in the record of trade ${t.id.slice(0, 8)}, where only you, the buyer and Seeds reviewers can see it.`);
    return "saved";
  } catch (e) {
    console.error("[p2p-telegram] screenshot failed", e instanceof Error ? e.message : e);
    await say("Seeds couldn't save that screenshot. Nothing was added; you can upload it on the trade page instead.");
    return "failed";
  }
}
