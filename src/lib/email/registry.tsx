/**
 * Template registry: subject line, footer category and sample data for every
 * Seeds email. Pure (no network) so previews and tests can render it.
 */
import * as React from "react";
import { WelcomeEmail, type WelcomeProps } from "./templates/welcome";
import { TradeConfirmationEmail, type TradeConfirmationProps } from "./templates/trade-confirmation";
import { P2pOrderEmail, type P2pOrderProps } from "./templates/p2p-order";
import { AccountChangeEmail, type AccountChangeProps } from "./templates/account-change";
import { AccountNoticeEmail, type AccountNoticeProps } from "./templates/account-notice";
import { SecurityCodeEmail, type SecurityCodeProps } from "./templates/security-code";
import { WeeklyUpdateEmail, type WeeklyUpdateProps } from "./templates/weekly-update";
import { PeerPayRequestEmail, type PeerPayRequestProps } from "./templates/peer-pay-request";
import { PeerPayPaidEmail, type PeerPayPaidProps } from "./templates/peer-pay-paid";
import { IgniteSeatConfirmedEmail, type IgniteSeatConfirmedProps } from "./templates/ignite-seat-confirmed";
import { LegacyLinkEmail, type LegacyLinkProps } from "./templates/legacy-link";
import { AccountReminderEmail, type AccountReminderProps } from "./templates/account-reminder";
import { IgniteReminderEmail, type IgniteReminderProps } from "./templates/ignite-reminder";
import { IgniteMessageEmail, type IgniteMessageProps } from "./templates/ignite-message";
import { IgniteInterestEmail, type IgniteInterestProps } from "./templates/ignite-interest";
import { WithdrawalCodeEmail, type WithdrawalCodeProps } from "./templates/withdrawal-code";
import { CloseAccountCodeEmail, type CloseAccountCodeProps } from "./templates/close-account-code";
import { fmt, usd } from "./components";
import { MemberMessageEmail, type MemberMessageProps } from "./templates/member-message";
import { AnnouncementEmail, type AnnouncementProps } from "./templates/announcement";
import { CoinConfirmationEmail, type CoinConfirmationProps } from "./templates/coin-confirmation";
import { PlanReceiptEmail, type PlanReceiptProps } from "./templates/plan-receipt";
import { PlanReminderEmail, planReminderSubject, type PlanReminderProps } from "./templates/plan-reminder";

export type TemplateProps = {
  "plan-receipt": PlanReceiptProps;
  "plan-reminder": PlanReminderProps;
  "coin-confirmation": CoinConfirmationProps;
  announcement: AnnouncementProps;
  "member-message": MemberMessageProps;
  welcome: WelcomeProps;
  "trade-confirmation": TradeConfirmationProps;
  "p2p-order": P2pOrderProps;
  "account-change": AccountChangeProps;
  "account-notice": AccountNoticeProps;
  "security-code": SecurityCodeProps;
  "weekly-update": WeeklyUpdateProps;
  "peer-pay-request": PeerPayRequestProps;
  "peer-pay-paid": PeerPayPaidProps;
  "ignite-seat-confirmed": IgniteSeatConfirmedProps;
  "legacy-link": LegacyLinkProps;
  "account-reminder": AccountReminderProps;
  "ignite-reminder": IgniteReminderProps;
  "ignite-message": IgniteMessageProps;
  "ignite-interest": IgniteInterestProps;
  "withdrawal-code": WithdrawalCodeProps;
  "close-account-code": CloseAccountCodeProps;
};
export type TemplateName = keyof TemplateProps;
/** security = always sent; trades = email_trade_confirmations; weekly = email_weekly_update; welcome = once; receipt = always (payment receipts); invite = to a non-member, sent by direct delivery; ignite = sent by an admin to an Ignite registrant's registration email; announcement = written in Admin → Communication. */
export type Category = "welcome" | "trades" | "security" | "weekly" | "receipt" | "invite" | "ignite" | "announcement";

type Def<K extends TemplateName> = {
  label: string;
  /** When Seeds sends it, in one plain sentence (shown on Admin → Communication → Email → Templates). */
  sentWhen: string;
  category: Category;
  subject: (p: TemplateProps[K]) => string;
  render: (p: TemplateProps[K]) => React.ReactElement;
  sample: TemplateProps[K];
};

export const TEMPLATES: { [K in TemplateName]: Def<K> } = {
  "plan-receipt": {
    label: "Plan payment receipt",
    sentWhen: "A member's plan payment is confirmed.",
    category: "receipt",
    subject: (p) => `Your Seeds ${p.planName} plan is active`,
    render: (p) => <PlanReceiptEmail {...p} />,
    sample: { name: "Alex", planName: "Starter", term: "1 month", amount: 9, paidUntil: "2027-02-10T15:00:00Z", timezone: "America/Chicago" },
  },
  "plan-reminder": {
    label: "Plan renewal reminder",
    sentWhen: "A member's paid plan is about to end, or has just ended.",
    category: "receipt",
    subject: (p) => planReminderSubject(p),
    render: (p) => <PlanReminderEmail {...p} />,
    sample: { name: "Alex", planName: "Pro", stage: 1, paidUntil: "2027-02-10T15:00:00Z", timezone: "America/Chicago", monthly: 99, yearly: 1188 },
  },
  "coin-confirmation": {
    label: "Confirm SEEDS coin email",
    sentWhen: "Someone joins the SEEDS coin waitlist and needs to confirm their address.",
    category: "invite",
    subject: () => "Confirm your SEEDS coin waitlist email",
    render: (p) => <CoinConfirmationEmail {...p} />,
    sample: { confirmationUrl: "https://seeds.honest.money/api/public/email/coin-confirm?t=sample" },
  },
  announcement: {
    label: "Announcement from Seeds",
    sentWhen: "An admin sends news to a class or to the news list from Admin → Communication → Email.",
    category: "announcement",
    subject: (p) => p.subject,
    render: (p) => <AnnouncementEmail {...p} />,
    sample: { subject: "Class reunion tomorrow", eyebrow: "To the Moon · Ignite", kind: "class", blocks: [{ t: "p", lines: [[{ text: "Hi Alex," }]] }, { t: "ul", items: [[{ text: "Points:", bold: true }, { text: " let's talk." }]] }] },
  },
  "member-message": {
    label: "Message from Seeds",
    sentWhen: "An admin writes to one member from the admin console.",
    category: "receipt",
    subject: (p) => p.subject,
    render: (p) => <MemberMessageEmail {...p} />,
    sample: { subject: "Help with your swap", message: "Please open My swaps to see the latest status." },
  },
  "withdrawal-code": {
    label: "Withdrawal code",
    sentWhen: "A member asks for a withdrawal that needs an email code.",
    category: "security",
    subject: (p) => `Seeds withdrawal code ${p.code} for ${p.amount} ${p.symbol}`,
    render: (p) => <WithdrawalCodeEmail {...p} />,
    sample: { name: "Alex", code: "482913", amount: "250", symbol: "TSD", network: "TEXITcoin · Omni #39", to: "TKx8sample3Fh9zQyW2m7cR1vB4nD6pLaEo", minutes: 10 },
  },
  "close-account-code": {
    label: "Close account code",
    sentWhen: "A member asks to close their account.",
    category: "security",
    subject: (p) => `Seeds code ${p.code} to close your account`,
    render: (p) => <CloseAccountCodeEmail {...p} />,
    sample: { name: "Alex", code: "482913", minutes: 10 },
  },
  welcome: {
    label: "Welcome to Seeds",
    sentWhen: "Once, when a member first has a real email address on their account.",
    category: "welcome",
    subject: () => "Welcome to Seeds",
    render: (p) => <WelcomeEmail {...p} />,
    sample: { name: "Alex" },
  },
  "trade-confirmation": {
    label: "Trade confirmation",
    sentWhen: "An exchange trade settles (members can turn this off).",
    category: "trades",
    subject: (p) => `Trade settled: ${p.side === "buy" ? "bought" : "sold"} ${fmt(p.amount)} ${p.baseSymbol} at ${fmt(p.price)} ${p.quoteSymbol}`,
    render: (p) => <TradeConfirmationEmail {...p} />,
    sample: {
      name: "Alex", tradeId: "3f9c2a1e-8b7d-4c11-9e55-0a1b2c3d4e5f", pair: "TXC / TSD", side: "buy",
      amount: 1250, baseSymbol: "TXC", price: 0.0412, quoteSymbol: "TSD", settledAt: "2026-11-17T15:42:00Z", timezone: "America/Chicago",
      legs: [
        { label: "You received", amount: 1250, symbol: "TXC", txid: "9a4c1f0e7b2d3c4e5f60718293a4b5c6d7e8f90112233445566778899aabbccd" },
        { label: "You sent", amount: 51.5, symbol: "TSD", txid: "e1d2c3b4a5968778695a4b3c2d1e0f1a2b3c4d5e6f708192a3b4c5d6e7f80911" },
      ],
    },
  },
  "p2p-order": {
    label: "P2P order confirmation",
    sentWhen: "A P2P order opens, to the buyer and to the seller (members can turn this off).",
    category: "trades",
    subject: (p) => p.role === "buyer" ? `P2P order open: ${fmt(p.cryptoAmount)} ${p.asset} for ${usd(p.fiatAmount)}` : `New P2P buyer: ${fmt(p.cryptoAmount)} ${p.asset} for ${usd(p.fiatAmount)}`,
    render: (p) => <P2pOrderEmail {...p} />,
    sample: {
      name: "Alex", role: "buyer", tradeId: "7d1e4b2a-1c3d-4e5f-8a9b-0c1d2e3f4a5b", asset: "TSD", cryptoAmount: 250, fiatAmount: 252.5,
      price: 1.01, paymentMethod: "Zelle", counterparty: "lonestar_trades", expiresAt: "2026-11-17T16:30:00Z", timezone: "America/Chicago",
    },
  },
  "account-change": {
    label: "You changed a setting",
    sentWhen: "A member changes one of their own settings: preferences, alerts, API keys, wallet link, sign-in or approval method.",
    category: "security",
    subject: (p) => p.headline ?? `You changed your ${p.thing}`,
    render: (p) => <AccountChangeEmail {...p} />,
    sample: {
      name: "Alex", thing: "trading preferences", changes: ["Default market: TXC/TSD → BTC/TSD", "Confirm before every order: on → off"],
      at: "2026-11-17T15:50:00Z", timezone: "America/Chicago",
    },
  },
  "account-notice": {
    label: "Something happened on your account",
    sentWhen: "A withdrawal is asked for, approved, sent, cancelled or fails; Seeds cancels orders it can't cover; spending access is ending; a PIN or trading-pocket security event; or the Seeds team changes something on the account.",
    category: "security",
    subject: (p) => p.headline,
    render: (p) => <AccountNoticeEmail {...p} />,
    sample: {
      name: "Alex", eyebrow: "Withdrawal", headline: "Your withdrawal was sent", intro: "Seeds sent this withdrawal from your trading pocket.",
      rows: [["Amount", "250 TSD"], ["To", "TKx8sample3Fh9zQyW2m7cR1vB4nD6pLaEo"], ["Network", "TEXITcoin · Omni #39"], ["Transaction", "9a4c1f0e7b2d3c4e5f60718293a4b5c6d7e8f90112233445566778899aabbccd"]],
      at: "2026-11-17T15:50:00Z", timezone: "America/Chicago", closing: "It shows at the destination once the network confirms it.",
      ifNotYou: "revoke your trading pocket in HME Wallet right away, then contact support@honest.money.",
      cta: { href: "https://seeds.honest.money/account/balances", label: "View your withdrawals" },
    },
  },
  "security-code": {
    label: "Security code",
    sentWhen: "A member needs a one-time code: to pass a security check before a sensitive change, or to confirm a new account email.",
    category: "security",
    subject: (p) => `Your Seeds code is ${p.code}`,
    render: (p) => <SecurityCodeEmail {...p} />,
    sample: { name: "Alex", code: "482913", purpose: "confirm this email address", minutes: 10 },
  },
  "weekly-update": {
    label: "Weekly account update",
    sentWhen: "Once a week, to members who keep the weekly update on.",
    category: "weekly",
    subject: (p) => `Your week on Seeds · ${p.weekLabel}`,
    render: (p) => <WeeklyUpdateEmail {...p} />,
    sample: {
      name: "Alex", weekLabel: "Nov 10 – Nov 16", exchangeTrades: 4, p2pTrades: 1, openOrders: 2,
      volumeByPair: [
        { pair: "TXC / TSD", amount: 3400, baseSymbol: "TXC", quoteTotal: 140.08, quoteSymbol: "TSD" },
        { pair: "BTC / TSD", amount: 0.0125, baseSymbol: "BTC", quoteTotal: 1162.5, quoteSymbol: "TSD" },
      ],
      p2pVolumeUsd: 252.5, pocket: { linked: true, account: 1106, mode: "access" },
      attention: ["One order on BTC/TSD has been open for 6 days."],
      unsubscribeUrl: "https://seeds.honest.money/api/public/email/unsubscribe?t=sample",
    },
  },
  "peer-pay-request": {
    label: "Peer Pay request (to a friend)",
    sentWhen: "A registrant asks a friend to pay for their To the Moon seat.",
    category: "invite",
    subject: (p) => `${p.registrantName} asked you to pay their To the Moon seat`,
    render: (p) => <PeerPayRequestEmail {...p} />,
    sample: { registrantName: "Alex Rivera", amount: 400, payUrl: "https://seeds.honest.money/pay/sample", expiresAt: "2026-11-24T18:00:00Z" },
  },
  "peer-pay-paid": {
    label: "Peer Pay received",
    sentWhen: "A friend pays for a registrant's To the Moon seat.",
    category: "receipt",
    subject: (p) => `${p.payerName} paid your To the Moon seat`,
    render: (p) => <PeerPayPaidEmail {...p} />,
    sample: { name: "Alex", payerName: "Jordan Lee", amount: 400, paidAt: "2026-11-18T15:10:00Z", timezone: "America/Chicago" },
  },
  "ignite-seat-confirmed": {
    label: "To the Moon seat confirmed",
    sentWhen: "A To the Moon seat is paid for.",
    category: "receipt",
    subject: () => "Your To the Moon seat is reserved",
    render: (p) => <IgniteSeatConfirmedEmail {...p} />,
    sample: { name: "Alex", amount: 499, paidBy: null, paidWith: "TSD on TXC", confirmedAt: "2026-11-18T15:10:00Z", timezone: "America/Chicago", referralUrl: "https://seeds.honest.money/invite/alex", className: "Spark", classSlug: "spark", dates: "January 16–17, 2027", time: "1:00–5:00 PM CST", feeUsd: 99, minerDiscountUsd: 0, depositUsd: 400 },
  },
  "account-reminder": {
    label: "Which account your wallet belongs to",
    sentWhen: "Someone tries to link an HME Wallet that already belongs to another Seeds account.",
    category: "security",
    subject: () => "Your HME Wallet already has a Seeds account",
    render: (p) => <AccountReminderEmail {...p} />,
    sample: { name: "Alex", signInWith: "Honest.Money", accountName: "alex" },
  },
  "legacy-link": {
    label: "Link your older account",
    sentWhen: "A member asks to join an older Seeds account to their Honest.Money membership.",
    category: "security",
    subject: () => "Confirm your older Seeds account",
    render: (p) => <LegacyLinkEmail {...p} />,
    sample: { name: "Alex", linkUrl: "https://seeds.honest.money/link-account?token=sample", expiresAt: "2026-11-18T15:40:00Z", timezone: "America/Chicago" },
  },
  "ignite-reminder": {
    label: "To the Moon: finish your registration",
    sentWhen: "An admin reminds a registrant to finish reserving a To the Moon seat.",
    category: "ignite",
    subject: () => "Finish reserving your To the Moon seat",
    render: (p) => <IgniteReminderEmail {...p} />,
    sample: { name: "Alex", amount: 499, dates: "January 16–17, 2027", time: "1:00–5:00 PM CST", seatsLeft: 42, className: "Spark", classSlug: "spark" },
  },
  "ignite-message": {
    label: "To the Moon: message from Seeds",
    sentWhen: "An admin writes to a To the Moon registrant.",
    category: "ignite",
    subject: (p) => p.subject,
    render: (p) => <IgniteMessageEmail {...p} />,
    sample: { subject: "Your Zoom link for Monday", paragraphs: ["Hi Alex,", "Here's everything you need for the first session.\nSee you Monday."] },
  },
  "ignite-interest": {
    label: "To the Moon: new class news (interest list)",
    sentWhen: "An admin tells the interest list about a new To the Moon class.",
    category: "ignite",
    subject: (p) => p.subject,
    render: (p) => <IgniteInterestEmail {...p} />,
    sample: { subject: "A new To the Moon class just opened", paragraphs: ["Hi Alex,", "Spark runs January 16–17, 1–5 PM Central. Seats are limited."], classSlug: "spark", unsubscribeUrl: "https://seeds.honest.money/api/public/email/unsubscribe?t=sample" },
  },
};

export const TEMPLATE_NAMES = Object.keys(TEMPLATES) as TemplateName[];

export async function renderTemplate<K extends TemplateName>(name: K, props: TemplateProps[K]) {
  const { render } = await import("@react-email/render");
  const def = TEMPLATES[name];
  const el = def.render(props);
  const [html, text] = await Promise.all([render(el), render(el, {
    plainText: true,
    htmlToTextOptions: { selectors: [{ selector: "img", format: "skip" }, { selector: "h1", options: { uppercase: false } }, { selector: "a", options: { hideLinkHrefIfSameAsText: true } }] },
  })]);
  return { subject: def.subject(props), html, text };
}
