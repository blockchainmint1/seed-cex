/**
 * Wording rules for account emails (pure, tested in notices.test.ts).
 *
 * Two kinds of security email exist, and they must not be mixed up:
 *   account-change  the member edited one of their own settings. The subject is
 *                   "You changed your {thing}", so {thing} must be a settings noun from CHANGE_THINGS.
 *   account-notice  something happened: a withdrawal, a cancelled order, a security event,
 *                   or a change made by the Seeds team. The headline is a full sentence.
 * (Dec 25 2026: a sent withdrawal went out as "You changed your Withdrawal sent".)
 */
import type { AccountNoticeProps } from "./templates/account-notice";

/** Everything that may follow "You changed your …". */
export const CHANGE_THINGS = [
  "notification settings", "trading preferences", "account settings", "API keys", "HME Wallet link",
  "Telegram alerts", "P2P one-tap approval", "sign-in method", "account email", "trading pocket spending access",
] as const;
export type ChangeThing = typeof CHANGE_THINGS[number];

/** A notice as callers write it; the sender adds the member's name, time zone and the time. */
export type AccountNotice = Omit<AccountNoticeProps, "name" | "at" | "timezone">;

/** First problem with a notice's wording, or null. Keeps "You changed your …" and label-style headlines out. */
export function noticeProblem(n: AccountNotice): string | null {
  const h = n.headline.trim();
  if (!h) return "A notice needs a headline.";
  if (/^you changed your/i.test(h)) return "A notice is not a settings change. Say what happened.";
  if (/[.!?:]$/.test(h)) return "The headline gets its full stop from the template.";
  if (h.split(/\s+/).length < 3) return "The headline must be a sentence, not a label.";
  if (!n.intro.trim()) return "A notice needs one sentence under the headline.";
  if (!n.rows.length) return "A notice needs at least one detail row.";
  return null;
}

export type WithdrawalEvent = "asked" | "approved" | "cancelled" | "sent" | "checking" | "not_sent";
export type WithdrawalDetails = {
  amount: string | number;
  symbol: string;
  to: string;
  /** Where the button goes: the member's withdrawals. */
  url: string;
  network?: string | null;
  tag?: string | number | null;
  note?: string | null;
  usd?: string | number | null;
  /** asked: what Seeds is waiting for, e.g. "your Approve tap in Telegram". */
  waitingFor?: string;
  /** asked / approved: hours Seeds waits after approval before sending (0 = none). */
  holdHours?: number;
  /** approved: when it will be sent, as text. */
  sendsAt?: string;
  /** sent: the network transaction id. */
  txid?: string;
  /** not_sent: why. */
  reason?: string;
};

const CANCEL_FIRST = "cancel it on Seeds right away, revoke your trading pocket in HME Wallet, then contact support@honest.money.";
const REVOKE_NOW = "revoke your trading pocket in HME Wallet right away, then contact support@honest.money.";

/** The email for each step of a withdrawal. Only "sent" says coins moved. */
export function withdrawalNotice(event: WithdrawalEvent, d: WithdrawalDetails): AccountNotice {
  const rows: [string, string][] = [
    ["Amount", `${d.amount} ${d.symbol}${d.usd != null ? ` (about $${d.usd})` : ""}`],
    ["To", `${d.to}${d.tag != null ? ` (tag ${d.tag})` : ""}`],
    ...(d.network ? [["Network", d.network] as [string, string]] : []),
    ...(d.note ? [["Note", d.note] as [string, string]] : []),
  ];
  const wait = d.holdHours && d.holdHours > 0
    ? `Seeds then waits ${d.holdHours} hours before sending, and you can cancel during that time.`
    : "Seeds sends it a few minutes after you approve.";
  const base = { eyebrow: "Withdrawal", cta: { href: d.url, label: "View your withdrawals" } };
  switch (event) {
    case "asked":
      return {
        ...base, headline: "You asked for a withdrawal", intro: "Nothing has been sent. This withdrawal waits for your approval.",
        rows: [...rows, ["Waiting for", d.waitingFor ?? "your approval"]], closing: `${wait} You can cancel it on Seeds until it is sent.`, ifNotYou: CANCEL_FIRST,
      };
    case "approved":
      return {
        ...base, headline: "Your withdrawal is approved", intro: "Nothing has been sent yet. Seeds sends this withdrawal after the wait.",
        rows: [...rows, ["Sends", d.sendsAt ?? `after the ${d.holdHours ?? 0}-hour wait`]], closing: "You can cancel it on Seeds until it is sent.", ifNotYou: CANCEL_FIRST,
      };
    case "cancelled":
      return { ...base, headline: "Your withdrawal was cancelled", intro: "Nothing was sent. Your coins are still in your trading pocket.", rows, ifNotYou: REVOKE_NOW };
    case "sent":
      return {
        ...base, headline: "Your withdrawal was sent", intro: "Seeds sent this withdrawal from your trading pocket.",
        rows: [...rows, ...(d.txid ? [["Transaction", d.txid] as [string, string]] : [])], closing: "It shows at the destination once the network confirms it.", ifNotYou: REVOKE_NOW,
      };
    case "checking":
      return {
        ...base, headline: "Seeds is checking your withdrawal", intro: "The network didn't confirm that it received this withdrawal, so Seeds is checking it by hand.",
        rows, closing: "Please don't ask for it again until you hear from us. Asking twice could send it twice.", ifNotYou: REVOKE_NOW,
      };
    case "not_sent":
      return {
        ...base, headline: "Your withdrawal was not sent", intro: "This withdrawal stopped before any coins left your trading pocket.",
        rows: [...rows, ["Why", d.reason ?? "The send did not go through."]], closing: "You can ask for it again on Seeds.", ifNotYou: REVOKE_NOW,
      };
  }
}

/** A short security notice with one line of detail, used for PIN, approval-method and wallet-link warnings. */
export function securityNotice(headline: string, line: string, ifNotYou?: string): AccountNotice {
  return { eyebrow: "Security alert", headline, intro: "We're letting you know about a security event on your Seeds account.", rows: [["What happened", line]], ifNotYou };
}
