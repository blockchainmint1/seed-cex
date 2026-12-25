// Member-chosen expiry of Seeds' spending access (rules: spend-expiry.ts). Setting, extending, reminding and ending.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  SPEND_CANCEL_REASON, SPEND_REMIND_MS, activityLine, expiryFromChoice, extendButtonData, extendDecision, extendSignatureOk,
  extendedExpiry, parseExtendData, reminderDue, timeLeft, utcStamp, type SpendActivity, type SpendExtendDays,
} from "./spend-expiry";

const ENDED_WHY = "Seeds' spending access to your pocket ended on the date you chose.";

/** Account → Security: choose never, 7, 30 or 90 days from now. Only a live link that still has its key can be scheduled. */
export async function setSpendExpiry(userId: string, days: number): Promise<{ expiresAt: string | null }> {
  const expiresAt = expiryFromChoice(days, Date.now());
  const { data, error } = await supabaseAdmin.from("hme_links")
    .update({ spend_expires_at: expiresAt, spend_expiry_alerted_at: null })
    .eq("user_id", userId).eq("status", "active").not("key_ciphertext", "is", null).is("spend_expired_at", null)
    .select("id, account");
  if (error) throw new Error("Could not save that. Nothing was changed. Try again.");
  if (!data?.length) throw new Error("There's no pocket Seeds can currently spend from. Link your wallet first.");
  const { warnOwner } = await import("@/lib/approval-pin/method.server");
  await warnOwner(userId, expiresAt ? "Seeds' spending access to your trading pocket now has an end date" : "Seeds' spending access to your trading pocket no longer has an end date",
    expiresAt
      ? `Seeds' spending access to your trading pocket is now set to end on ${utcStamp(expiresAt)}. After that you can still sign in and see balances, and trade again by linking your wallet.`
      : "Seeds' spending access to your trading pocket no longer has an end date. It lasts until you revoke it.").catch(() => undefined);
  return { expiresAt };
}

/** Moves the end date, only if it is still the one the caller saw (so two taps can't stack). */
export async function extendSpendAccess(linkId: string, userId: string, expected: string, days: SpendExtendDays): Promise<string | null> {
  const next = extendedExpiry(expected, days, Date.now());
  const { data, error } = await supabaseAdmin.from("hme_links")
    .update({ spend_expires_at: next, spend_expiry_alerted_at: null })
    .eq("id", linkId).eq("user_id", userId).eq("status", "active").not("key_ciphertext", "is", null)
    .eq("spend_expires_at", expected).select("id");
  if (error) throw new Error("Could not extend. Nothing was changed.");
  return data?.length ? next : null;
}

const head = { count: "exact" as const, head: true };

async function openCounts(userId: string): Promise<SpendActivity & { failed: boolean }> {
  try {
    const { oldAccountActivity } = await import("./move-link.server");
    const [a, orders, ads] = await Promise.all([
      oldAccountActivity(userId),
      supabaseAdmin.from("orders").select("id", head).eq("user_id", userId).in("status", ["open", "partial"]),
      supabaseAdmin.from("p2p_offers").select("id", head).eq("seller_id", userId).eq("active", true),
    ]);
    if (orders.error || ads.error) throw new Error("count");
    return {
      openOrders: orders.count ?? 0, p2pListings: ads.count ?? 0,
      running: a.swapsRunning + a.tradesSettling + a.p2pRunning + a.loansOpen + a.withdrawalsRunning, failed: false,
    };
  } catch {
    return { openOrders: 0, p2pListings: 0, running: 0, failed: true };
  }
}

type DueLink = { id: string; user_id: string; account: number; spend_expires_at: string | null; spend_expiry_alerted_at: string | null };

async function remind(l: DueLink, which: "first" | "last"): Promise<boolean> {
  const end = l.spend_expires_at!;
  // Claim the reminder first, so two runs can't both send it.
  const claim = supabaseAdmin.from("hme_links").update({ spend_expiry_alerted_at: new Date().toISOString() })
    .eq("id", l.id).eq("spend_expires_at", end);
  const { data: claimed } = await (l.spend_expiry_alerted_at
    ? claim.eq("spend_expiry_alerted_at", l.spend_expiry_alerted_at)
    : claim.is("spend_expiry_alerted_at", null)).select("id");
  if (!claimed?.length) return false;
  const counts = await openCounts(l.user_id);
  const open = counts.failed ? null : activityLine(counts);
  const left = timeLeft(end, Date.now());
  const what = open
    ? `You have ${open}, but Seeds' key to pocket #${l.account} is scheduled to expire ${left} (${utcStamp(end)}).`
    : `Seeds' key to pocket #${l.account} is scheduled to expire ${left} (${utcStamp(end)}).`;
  const after = "When it expires, open orders are cancelled and P2P listings come off the marketplace. You can still sign in and see balances; to trade again you link your wallet.";
  const { data: prof } = await supabaseAdmin.from("profiles").select("telegram_chat_id, telegram_verified").eq("id", l.user_id).maybeSingle();
  const { chatTrusted } = await import("@/lib/step-up/step-up.server");
  const chat = prof?.telegram_verified && prof.telegram_chat_id && await chatTrusted(l.user_id, prof.telegram_chat_id) ? String(prof.telegram_chat_id) : null;
  const { telegramActionKey, sendTelegram } = await import("@/lib/telegram.server");
  const key = chat ? await telegramActionKey() : "";
  if (chat && key) {
    try {
      await sendTelegram(chat, `⏳ <b>${which === "last" ? "Last call: " : ""}Keep Seeds trading for you?</b>\n${what}\n\n${after}\n\nDo you want to extend?`, {
        inline_keyboard: [
          [
            { text: "Extend 7 days", callback_data: await extendButtonData(key, 7, l.id, l.user_id, end) },
            { text: "Extend 30 days", callback_data: await extendButtonData(key, 30, l.id, l.user_id, end) },
          ],
          [{ text: "Let it expire", callback_data: await extendButtonData(key, 0, l.id, l.user_id, end) }],
        ],
      });
      return true;
    } catch { /* fall through to email */ }
  }
  const { emailAccountNotice } = await import("@/lib/email/send.server");
  await emailAccountNotice(l.user_id, {
    eyebrow: "Trading pocket", headline: "Seeds' spending access to your trading pocket ends soon", intro: "You set an end date for Seeds' access to your trading pocket, and it is close.",
    rows: [["What ends", what], ["After that", after]], closing: "To keep trading, open Account → Security on Seeds and choose a later end date.",
    ifNotYouLead: "If you don't recognise this: ", ifNotYou: "revoke Seeds' access in Account → Security, sign out of Honest.Money everywhere and contact support@honest.money.",
  }).catch(() => undefined);
  return true;
}

/** Ends spending access for one due link: nothing may be mid-flight, the key is erased under the member's spend lock,
 *  then everything that would need the key is closed. Returns what happened. */
async function endOne(l: DueLink): Promise<"ended" | "waiting" | "skipped"> {
  const { oldAccountActivity } = await import("./move-link.server");
  const { moveBlockProblem } = await import("./move-link-rules");
  const { withPocketSpendLock } = await import("@/lib/set-asides.server");
  const end = l.spend_expires_at!;
  // New buyers stop finding the listings right away, even while an open deal keeps the key a little longer.
  await supabaseAdmin.from("p2p_offers").update({ active: false }).eq("seller_id", l.user_id).eq("active", true);
  const erased = await withPocketSpendLock(l.user_id, async () => {
    // A read error counts as "something is running" (oldAccountActivity throws), so a paid buyer is never stranded.
    if (moveBlockProblem(await oldAccountActivity(l.user_id))) return "waiting" as const;
    const { data, error } = await supabaseAdmin.from("hme_links")
      .update({ key_ciphertext: null, spend_expired_at: new Date().toISOString() })
      .eq("id", l.id).eq("status", "active").eq("spend_expires_at", end).lte("spend_expires_at", new Date().toISOString())
      .not("key_ciphertext", "is", null).select("id");
    if (error) throw new Error("erase failed");
    return data?.length ? ("ended" as const) : ("skipped" as const);
  });
  if (erased !== "ended") return erased;

  await supabaseAdmin.from("hme_trade_proposals").update({ status: "expired" }).eq("link_id", l.id).eq("status", "pending");
  const { data: orders } = await supabaseAdmin.from("orders").update({ status: "cancelled", cancel_reason: SPEND_CANCEL_REASON })
    .eq("user_id", l.user_id).in("status", ["open", "partial"]).select("id");
  if (orders?.length) {
    const { endOrderApprovals } = await import("@/lib/order-approval/order-approval.server");
    await endOrderApprovals(orders.map((o) => o.id), ENDED_WHY).catch(() => undefined);
  }
  const { cancelApprovals } = await import("@/lib/pocket-send/approvals.server");
  await cancelApprovals({ userId: l.user_id }, ENDED_WHY).catch(() => 0);
  const { pauseAiBuying } = await import("./move-link.server");
  await pauseAiBuying(l.user_id).catch(() => undefined);
  const { warnOwner } = await import("@/lib/approval-pin/method.server");
  await warnOwner(l.user_id, "Seeds' spending access to your trading pocket has ended",
    `Seeds' spending access to pocket #${l.account} ended on the date you chose, and Seeds erased its key. Open orders were cancelled, P2P listings were taken off the marketplace and Seeds AI real buying was switched off. Your coins did not move. You can still sign in and see balances and history; to trade again, link your wallet in Account → Security.`).catch(() => undefined);
  return "ended";
}

/** Every 5 minutes (send-approvals job): send due reminders, then end access for links whose time is up. Never throws per link. */
export async function runSpendExpiry(): Promise<{ reminded: number; ended: number; waiting: number; errors: number }> {
  const now = Date.now();
  const { data, error } = await supabaseAdmin.from("hme_links")
    .select("id, user_id, account, spend_expires_at, spend_expiry_alerted_at")
    .eq("status", "active").not("key_ciphertext", "is", null).not("spend_expires_at", "is", null)
    .lte("spend_expires_at", new Date(now + SPEND_REMIND_MS).toISOString())
    .order("spend_expires_at", { ascending: true }).order("id", { ascending: true }).limit(200);
  if (error) throw new Error("Could not read links due to expire.");
  const out = { reminded: 0, ended: 0, waiting: 0, errors: 0 };
  for (const l of data ?? []) {
    try {
      if (Date.parse(l.spend_expires_at!) <= now) {
        const r = await endOne(l);
        if (r === "ended") out.ended++;
        else if (r === "waiting") out.waiting++;
        continue;
      }
      const which = reminderDue({ expiresAt: l.spend_expires_at!, alertedAt: l.spend_expiry_alerted_at, nowMs: now });
      if (which && await remind(l, which)) out.reminded++;
    } catch (e) {
      out.errors++;
      console.error("spend expiry", l.id.slice(0, 8), e instanceof Error ? e.message : e);
    }
  }
  return out;
}

type CallbackQuery = { id?: string; data?: string; message?: { message_id?: number; chat?: { id?: number; type?: string } } };

/** A tap on "Extend 7 days / Extend 30 days / Let it expire". Returns null when the button isn't one of these. */
export async function handleSpendExpiryTap(cq: CallbackQuery): Promise<string | null> {
  const parsed = parseExtendData(cq.data);
  if (!parsed) return null;
  const { telegramActionKey, telegramCall } = await import("@/lib/telegram.server");
  const answer = (text: string, alert = false) =>
    cq.id ? telegramCall("answerCallbackQuery", { callback_query_id: cq.id, text, show_alert: alert }).catch(() => {}) : Promise.resolve();
  const chatId = cq.message?.chat?.id;
  const messageId = cq.message?.message_id;
  const edit = (text: string) =>
    chatId && messageId ? telegramCall("editMessageText", { chat_id: chatId, message_id: messageId, text, parse_mode: "HTML" }).catch(() => {}) : Promise.resolve();

  const { data: link } = await supabaseAdmin.from("hme_links")
    .select("id, user_id, status, account, key_ciphertext, spend_expires_at").eq("id", parsed.linkId).maybeSingle();
  const { data: owner } = link
    ? await supabaseAdmin.from("profiles").select("telegram_chat_id, telegram_verified").eq("id", link.user_id).maybeSingle()
    : { data: null };
  const decision = extendDecision({
    choice: parsed.choice,
    signatureOk: link ? await extendSignatureOk(await telegramActionKey(), parsed, link.user_id, link.spend_expires_at) : false,
    privateChat: cq.message?.chat?.type === "private",
    tapChatId: String(chatId ?? ""),
    ownerChatId: owner?.telegram_chat_id ? String(owner.telegram_chat_id) : null,
    ownerChatTrusted: owner?.telegram_verified === true && link != null
      && await (await import("@/lib/step-up/step-up.server")).chatTrusted(link.user_id, owner?.telegram_chat_id),
    linkActive: link?.status === "active",
    hasKey: Boolean(link?.key_ciphertext),
  });
  if (decision === "refuse" || !link) {
    await answer("This button isn't valid for this chat.", true);
    return "spend_refused";
  }
  if (decision === "ended") {
    await edit("<b>Seeds</b>\nSpending access to this pocket has already ended, so there is nothing to extend. To trade again, link your wallet in Account → Security.");
    await answer("Already ended. Link your wallet again to trade.", true);
    return "spend_ended";
  }
  if (decision === "stale") {
    await answer("This button is out of date. Check the newest message, or Account → Security.", true);
    return "spend_stale";
  }
  if (decision === "keep") {
    await edit(`<b>Seeds</b>\nOK. Nothing changed: spending access to pocket #${link.account} ends ${utcStamp(link.spend_expires_at!)}.`);
    await answer("Nothing changed.");
    return "spend_kept";
  }
  const days = parsed.choice as SpendExtendDays;
  const next = await extendSpendAccess(link.id, link.user_id, link.spend_expires_at!, days).catch(() => null);
  if (!next) {
    await answer("That didn't go through. Nothing was changed. Try the newest message, or Account → Security.", true);
    return "spend_stale";
  }
  await edit(`✅ <b>Seeds</b>\nExtended ${days} days. Spending access to pocket #${link.account} now ends ${utcStamp(next)}. Your orders and listings stay up.`);
  await answer(`Extended ${days} days.`);
  const { emailAccountChange } = await import("@/lib/email/send.server");
  await emailAccountChange(link.user_id, "trading pocket spending access",
    [`Extended ${days} days from Telegram. Seeds' spending access to your trading pocket now ends on ${utcStamp(next)}.`],
    "revoke Seeds' access in Account → Security, sign out of Honest.Money everywhere and contact support@honest.money.").catch(() => undefined);
  return "spend_extended";
}
