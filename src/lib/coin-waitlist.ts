import { z } from "zod";
import { cleanEmail } from "./email-admin";
import { isPlaceholderEmail } from "./key-signin/rules";

export const COIN_CONSENT = "Email me about SEEDS coin pre-orders. This is not an order or payment.";
export const COIN_JOINED = "Thanks! Your request has been received. Pre-orders aren't open yet. This isn't an order or payment. If you previously unsubscribed, this won't switch emails back on.";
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