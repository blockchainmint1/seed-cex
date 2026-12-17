import { z } from "zod";
import { cleanEmail } from "./email-admin";
import { isPlaceholderEmail } from "./key-signin/rules";

export const COIN_CONSENT = "Email me about SEEDS coin pre-orders. This is not an order or payment.";
export const COIN_JOINED = "Check your inbox for a confirmation link. Only confirmed addresses receive coin updates. If you're already confirmed or unsubscribed, no new confirmation is sent. Another link can be requested after 24 hours. This isn't an order or payment.";

export function coinEmailStatus(row: { confirmed_at: string | null; unsubscribed_at: string | null }): string {
  return row.unsubscribed_at ? "Unsubscribed" : row.confirmed_at ? "Confirmed" : "Awaiting confirmation";
}
export const coinWaitlistInput = z.object({
  email: z.string().max(254).transform((v, ctx) => {
    const email = cleanEmail(v);
    if (!email || isPlaceholderEmail(email) || /\.(invalid|local|test)$/.test(email)) {
      ctx.addIssue({ code: "custom", message: "Enter a valid email address." });
      return z.NEVER;
    }
    return email;
  }),
  consent: z.literal(true, { errorMap: () => ({ message: "Please agree to receive SEEDS coin emails." }) }),
  website: z.string().max(200).default(""),
});

/** Only the dedicated audience may use the coin list; general news stays separate. */
export function isCoinAudience(audience: string): boolean { return audience === "coin_waitlist"; }