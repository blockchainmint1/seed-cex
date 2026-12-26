import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "./admin-guard";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { addSubscribers, campaignDetail, confirmAccepted, createCampaign, emailHistory, emailOverview, emailTemplates, listSubscribers, previewDraft, previewTemplate, recoverCampaign, sendCampaignBatch, sendTest, setSubscriber } from "./email-admin.server";
import { RECOVERY_ACTIONS } from "./email-admin";

const draft = z.object({ subject: z.string().max(400), body: z.string().max(20_000), eyebrow: z.string().max(200), buttonLabel: z.string().max(200), buttonUrl: z.string().max(2000) });
const kind = z.enum(["class", "news"]);
const uuid = z.string().uuid();

export const getEmailOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => { await requireAdmin(context as never); return emailOverview(); });

export const previewEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ draft, kind, coinUpdates: z.boolean().optional(), account: z.boolean().optional() }).parse(d))
  .handler(async ({ data, context }) => { await requireAdmin(context as never); return previewDraft(data.draft, data.kind, data.coinUpdates, data.account); });

export const sendEmailTest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ draft, kind, coinUpdates: z.boolean().optional(), account: z.boolean().optional() }).parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const { loadRecipient } = await import("./email/send.server");
    const me = await loadRecipient(context.userId);
    if (!me) throw new Error("Your account has no email address to send a test to.");
    await sendTest(data.draft, data.kind, { userId: context.userId, email: me.email, name: me.name }, data.coinUpdates, data.account);
    return { to: me.email };
  });

export const startEmailCampaign = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ draft, audience: z.string().max(60), trackLinks: z.boolean(), expect: z.string().max(64).optional() }).parse(d))
  .handler(async ({ data, context }) => { await requireAdmin(context as never); return createCampaign({ ...data.draft, audience: data.audience, trackLinks: data.trackLinks, expect: data.expect }, context.userId); });

export const sendEmailBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ campaignId: uuid }).parse(d))
  .handler(async ({ data, context }) => { await requireAdmin(context as never); return sendCampaignBatch(data.campaignId); });

/** A send that didn't finish: cancel the lines never sent, or mark the ones cut off mid-send as not sent. */
export const recoverEmailCampaign = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ campaignId: uuid, action: z.enum(RECOVERY_ACTIONS), lines: z.array(z.object({ id: uuid, claimedAt: z.string().min(10).max(40) })).max(2000).optional() }).parse(d))
  .handler(async ({ data, context }) => { await requireAdmin(context as never); return recoverCampaign(data.campaignId, data.action, context.userId, data.lines ?? []); });

/** Emails the mail service accepted but whose result could not be saved: record them as sent, with the receipt the send step returned. */
export const confirmEmailsAccepted = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ campaignId: uuid, lines: z.array(z.object({ id: uuid, receipt: z.string().min(10).max(400) })).min(1).max(200) }).parse(d))
  .handler(async ({ data, context }) => { await requireAdmin(context as never); return confirmAccepted(data.campaignId, data.lines, context.userId); });

export const getEmailCampaign = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: uuid }).parse(d))
  .handler(async ({ data, context }) => { await requireAdmin(context as never); return campaignDetail(data.id); });

export const getEmailHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ q: z.string().max(100) }).parse(d))
  .handler(async ({ data, context }) => { await requireAdmin(context as never); return emailHistory(data.q); });

export const getEmailSubscribers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ q: z.string().max(100) }).parse(d))
  .handler(async ({ data, context }) => { await requireAdmin(context as never); return listSubscribers(data.q); });

export const addEmailSubscribers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ text: z.string().max(200_000) }).parse(d))
  .handler(async ({ data, context }) => { await requireAdmin(context as never); return addSubscribers(data.text, context.userId); });

export const setEmailSubscriber = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ email: z.string().max(254), subscribed: z.boolean(), reason: z.string().max(2000).optional() }).parse(d))
  .handler(async ({ data, context }) => { await requireAdmin(context as never); await setSubscriber(data.email, data.subscribed, context.userId, data.reason); return { ok: true }; });

/** Admin → Communication → Email → Templates: the list of every email Seeds can send. */
export const getEmailTemplates = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => { await requireAdmin(context as never); return { templates: emailTemplates() }; });

/** One template rendered with sample data. Sends nothing. */
export const previewEmailTemplate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ name: z.string().min(1).max(60) }).parse(d))
  .handler(async ({ data, context }) => { await requireAdmin(context as never); return previewTemplate(data.name); });
