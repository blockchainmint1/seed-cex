import { ADMIN_MESSAGE_DAILY_CAP, messageChannelProblem, type MemberMessage } from "./admin-member-message";
import { isPlaceholderEmail } from "./key-signin/rules";

export async function memberContact(userId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const [{ data: profile, error }, auth] = await Promise.all([
    supabaseAdmin.from("profiles").select("telegram_chat_id, telegram_verified").eq("id", userId).maybeSingle(),
    supabaseAdmin.auth.admin.getUserById(userId),
  ]);
  if (error || auth.error) throw new Error("Couldn't load member contact details.");
  if (!profile || !auth.data.user) throw new Error("No such member.");
  const address = auth.data.user.email;
  const email = address && auth.data.user.email_confirmed_at && !isPlaceholderEmail(address) ? address : null;
  return { email, telegram: profile.telegram_verified === true && Boolean(profile.telegram_chat_id), chatId: profile.telegram_chat_id };
}

type Contact = { email: string | null; telegram: boolean; chatId: string | null };
export type MemberMessageIO = {
  contact: (userId: string) => Promise<Contact>;
  configured: (channel: MemberMessage["channel"]) => Promise<boolean>;
  claim: (actorId: string, input: MemberMessage) => Promise<"ok" | "duplicate" | "cap">;
  deliver: (contact: Contact, input: MemberMessage) => Promise<void>;
};
const delivery: MemberMessageIO = {
  contact: memberContact,
  configured: async (channel) => {
    if (channel === "email") return (await import("./email/ses.server")).sesConfigured();
    return (await import("./telegram.server")).telegramConfigured();
  },
  claim: async (actorId, input) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Audit AM1: append-only log of who sent what to whom, capped per admin per day, written before any provider call.
    const { data, error } = await supabaseAdmin.rpc("log_admin_member_message", {
      _actor: actorId, _user: input.userId, _request: input.requestId, _channel: input.channel, _subject: input.subject, _message: input.message,
    });
    if (error || (data !== "ok" && data !== "duplicate" && data !== "cap")) throw new Error("Couldn't record the message. Nothing was sent.");
    if (data === "cap") {
      const { alertAdmins } = await import("./alerts.server");
      await alertAdmins(`⚠️ Seeds: an admin reached the daily limit of ${ADMIN_MESSAGE_DAILY_CAP} member messages. Further messages are blocked for 24 hours. Check Admin if this wasn't expected.`).catch(() => undefined);
    }
    return data;
  },
  deliver: async (contact, input) => {
    if (input.channel === "email" && contact.email) {
      const { deliver } = await import("./email/send.server");
      await deliver(contact.email, "member-message", { subject: input.subject, message: input.message });
    } else if (input.channel === "telegram" && contact.chatId) {
      const { telegramCall } = await import("./telegram.server");
      // Plain text: admin input cannot become HTML or an approval button.
      await telegramCall("sendMessage", { chat_id: contact.chatId, text: `Seeds team\n${input.subject}\n\n${input.message}` });
    } else throw new Error("Member contact changed.");
  },
};

/** Called only after requireAdmin. Optional I/O isolates delivery tests without module mocks. */
export async function sendMemberMessage(actorId: string, input: MemberMessage, io: MemberMessageIO = delivery) {
  const contact = await io.contact(input.userId);
  const problem = messageChannelProblem(input.channel, contact);
  if (problem) throw new Error(problem);
  if (!await io.configured(input.channel)) throw new Error("This delivery service is not configured.");
  // Claim before calling a provider. Keep the claim on uncertain delivery; no automatic retry.
  const claim = await io.claim(actorId, input);
  if (claim === "cap") throw new Error(`Daily limit reached: ${ADMIN_MESSAGE_DAILY_CAP} member messages per admin in 24 hours. Nothing was sent.`);
  if (claim !== "ok") throw new Error("This message was already attempted. Check with the member before sending another.");
  try {
    await io.deliver(contact, input);
    return { accepted: true as const, channel: input.channel };
  } catch {
    throw new Error("Delivery could not be confirmed. Check with the member before sending again.");
  }
}
