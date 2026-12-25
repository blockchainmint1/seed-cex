/**
 * Team reset of Seeds PINs and the notice that goes with it (pure, tested; no I/O).
 *
 * After the Dec 2026 server move the stored PINs could no longer be checked, so the team wipes
 * them (database function team_reset_approval_pins, migration 0284) and tells each affected
 * member to set a new one. The notice is sent from Admin → Communication → Email so the send
 * and every recipient are kept under Sent emails.
 */
import type { Draft } from "@/lib/email-admin";

/** Audience key for "members whose Seeds PIN was reset by the team, or who still have the old one". */
export const PIN_RESET_AUDIENCE = "pin_reset";
export const PIN_RESET_AUDIENCE_LABEL = "Members whose Seeds PIN was reset";

/** Typed by the admin before the wipe runs. */
export const PIN_RESET_CONFIRM_WORDS = "RESET PINS";
export const PIN_RESET_REASON_MIN = 10;
export const PIN_RESET_REASON_MAX = 200;
export const PIN_RESET_DEFAULT_REASON = "Server move: stored Seeds PINs can no longer be checked";

/** Why the wipe can't run, or null. The database repeats the reason check. */
export function pinResetProblem(p: { confirm: string; reason: string }): string | null {
  if (p.confirm.trim() !== PIN_RESET_CONFIRM_WORDS) return `Type ${PIN_RESET_CONFIRM_WORDS} to confirm.`;
  const r = p.reason.trim();
  if (r.length < PIN_RESET_REASON_MIN) return "Say why in a few words.";
  if (r.length > PIN_RESET_REASON_MAX) return `Keep the reason under ${PIN_RESET_REASON_MAX} characters.`;
  return null;
}

/**
 * The notice, ready to load into the email form. Every step matches what the Security page asks
 * for today: a PIN can be set only within 15 minutes of linking the wallet (pinLinkFresh), and
 * sends fall back to the Telegram tap while no PIN is set (effectiveMethod).
 */
export const PIN_RESET_DRAFT: Draft = {
  subject: "Please set a new Seeds PIN",
  eyebrow: "Account notice",
  body: [
    "Hi {first},",
    "Seeds moved to new servers, and it is **much faster** now.",
    "One thing did not come across in the move: **your Seeds PIN was wiped**, so your old PIN no longer works. Your coins, your wallet and your balances were not touched.",
    "## Set a new PIN",
    [
      "- Sign in to Seeds and open **Account → Security**.",
      "- Link your trading wallet again. Linking moves no coins.",
      "- Set a new 6-digit PIN within 15 minutes of linking.",
    ].join("\n"),
    "> Until you set a new PIN, Seeds asks for your Approve tap in Telegram instead. If you approve with a PIN only and have not connected Telegram, you can't approve trades, swaps or withdrawals until your new PIN is set.",
    "Nobody from Seeds will ever ask for your PIN or your recovery phrase. If anything looks wrong, reply to this email.",
  ].join("\n\n"),
  buttonLabel: "Set my new PIN",
  buttonUrl: "https://seeds.honest.money/account/security",
};
