import { z } from "zod";

export const memberMessageSchema = z.object({
  userId: z.string().uuid(),
  requestId: z.string().uuid(),
  channel: z.enum(["email", "telegram"]),
  subject: z.string().trim().min(1).max(120).refine((s) => !/[\r\n]/.test(s), "Subject must be one line."),
  message: z.string().trim().min(1).max(2000),
}).strict();
export type MemberMessage = z.infer<typeof memberMessageSchema>;

export function messageChannelProblem(channel: MemberMessage["channel"], contact: { email: string | null; telegram: boolean }): string | null {
  if (channel === "email" && !contact.email) return "This member has no confirmed contact email.";
  if (channel === "telegram" && !contact.telegram) return "This member has not connected a verified Telegram chat.";
  return null;
}

/** Matches log_admin_member_message (migration 0149). Agent-chosen. */
export const ADMIN_MESSAGE_DAILY_CAP = 20;

export function messageAuditKey(actorId: string, requestId: string): string {
  return `${actorId}:${requestId}`;
}