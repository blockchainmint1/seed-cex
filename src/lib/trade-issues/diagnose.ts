/**
 * Plain-English case files for held exchange trades (Bobby, Dec 4 2026: "learn from every
 * trade that went wrong"). Pure, tested. Decides what went wrong (a cause from CAUSES), what
 * the team should do next, and which safe action the Issues page offers. Never moves coins.
 */

export type CauseId =
  | "pocket_busy" | "approval_ended" | "fee_short" | "not_enough_coins" | "payment_unconfirmed"
  | "payment_vanished" | "coins_promised" | "worker_cut_off" | "network_error" | "setup_missing" | "below_network_minimum" | "other";

export const CAUSES: Record<CauseId, { label: string; explain: string; appFix: string }> = {
  pocket_busy: {
    label: "Pocket was busy",
    explain: "The member's pocket was already sending another payment, so this side couldn't go out at that moment.",
    appFix: "Since Dec 4 the second side retries every minute instead of stopping. Repeats here mean the retry needs a longer window.",
  },
  approval_ended: {
    label: "Approval ran out",
    explain: "The member's approval ended before this side was sent.",
    appFix: "Keep the order's approval reserved for the whole trade; repeats mean a path still spends it too late.",
  },
  fee_short: {
    label: "No coins left for the network fee",
    explain: "The pocket held exactly the amount owed, with nothing left over for the network fee.",
    appFix: "Order checks keep a fee reserve; repeats mean a check that skips it.",
  },
  not_enough_coins: {
    label: "Not enough coins",
    explain: "The pocket no longer held enough coins to pay this side.",
    appFix: "Coins in trades must be set aside; repeats mean coins left the pocket while a trade was open.",
  },
  coins_promised: {
    label: "Coins belonged to another payment",
    explain: "The pocket held the coins, but some of them were already promised to another payment, such as the member's unfinished swap.",
    appFix: "Since Dec 17 orders and fills refuse coins that belong to an unfinished swap; repeats mean another kind of promise isn't counted when an order is placed.",
  },
  payment_unconfirmed: {
    label: "Payment still clearing",
    explain: "A payment was sent but its network hasn't confirmed it yet.",
    appFix: "Usually nothing to fix; repeats on one network mean its confirmation check needs attention.",
  },
  payment_vanished: {
    label: "Payment vanished or was replaced",
    explain: "A payment that was sent is no longer on its network (replaced, dropped or rejected).",
    appFix: "Review the payer: this can be a deliberate double-spend.",
  },
  worker_cut_off: {
    label: "Seeds was cut off mid-send",
    explain: "Seeds stopped partway through and didn't record the next step, so the trade waited for the team.",
    appFix: "Repeats mean a send step still needs to record its progress before moving on.",
  },
  network_error: {
    label: "A blockchain server didn't answer",
    explain: "One of the blockchain servers Seeds uses didn't answer in time.",
    appFix: "Repeats mean that network needs a backup server.",
  },
  setup_missing: {
    label: "Member setup missing",
    explain: "The member's pocket, Telegram or receiving address wasn't ready.",
    appFix: "Place order should refuse members whose setup isn't complete.",
  },
  below_network_minimum: {
    label: "Amount below the network's minimum",
    explain: "The amount owed is smaller than the smallest payment the coin's network accepts, so it can never be sent.",
    appFix: "Order minimums sit above every network's floor since Dec 12 (tested in utxo/dust.test.ts); a repeat means a path that matches below the minimum.",
  },
  other: {
    label: "Other",
    explain: "Seeds couldn't name the cause automatically.",
    appFix: "Read the history below and set the right cause when you close the case.",
  },
};

/** The cause behind one error message. */
export function causeFromError(message: string | null | undefined): CauseId | null {
  const m = (message ?? "").trim();
  if (!m) return null;
  if (/already committed to another payment|belongs to a swap|promised to your TSD swap/i.test(m)) return "coins_promised";
  if (/already being sent|going out right now|already in progress|pocket is busy/i.test(m)) return "pocket_busy";
  if (/hasn't been approved|approval ended|approval (was )?already used|just ended|expired/i.test(m)) return "approval_ended";
  if (/need [\d.]+ \w+, have|fee/i.test(m) && /fee|0000\d/i.test(m)) return "fee_short";
  if (/insufficient|not enough|can't cover|cannot cover/i.test(m)) return "not_enough_coins";
  if (/timed? ?out|timeout|didn't answer|fetch failed|ECONNRESET|50[234]|rate limit|server/i.test(m)) return "network_error";
  if (/connect telegram|no valid .* address|isn't ready|not linked|no paying side|no receiving side/i.test(m)) return "setup_missing";
  return null;
}

export type CaseLeg = {
  leg: string; symbol: string; amount: number;
  payer: string; receiver: string;
  sent: boolean; confirmed: boolean;
  /** Last error recorded on this side's approval, if it never went out. */
  error: string | null;
};
export type CaseEvent = { event: string; detail: Record<string, unknown> | null };

export type CaseAction =
  | { kind: "ask_to_finish"; leg: string }
  | { kind: "call_off" }
  | { kind: "wait" }
  | { kind: "review" };

export type CaseFile = { cause: CauseId; summary: string; nextStep: string; action: CaseAction };

const amt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 8 });

function eventCause(events: CaseEvent[]): CauseId | null {
  for (const e of events) { // newest first
    if (e.event === "payment_vanished") return "payment_vanished";
    const err = typeof e.detail?.["error"] === "string" ? (e.detail["error"] as string) : null;
    const c = causeFromError(err);
    if (c && /failed|unsure|stuck/.test(e.event)) return c;
    if (e.event === "settlement_stuck" && e.detail?.["why"] === "nothing_sent") return "worker_cut_off";
  }
  return null;
}

/** The case file for one held trade. `events` newest first. */
export function diagnoseTrade(legs: CaseLeg[], allEvents: CaseEvent[]): CaseFile {
  // Audit SI1 follow-up: once the team archived a payment proved dead (dead_payment_replaced),
  // the evidence before it is settled history. Anything recorded after it still counts.
  const archived = allEvents.findIndex((e) => e.event === "dead_payment_replaced");
  const events = archived >= 0 ? allEvents.slice(0, archived) : allEvents;
  const sent = legs.filter((l) => l.sent);
  const owed = legs.filter((l) => !l.sent);
  const fromEvents = eventCause(events);

  // Hard evidence always wins, regardless of which newer diagnostic error eventCause found.
  if (events.some((e) => e.event === "payment_vanished")) {
    return { cause: "payment_vanished", action: { kind: "review" },
      summary: "A payment that Seeds recorded is no longer on its network. The payer's trading is frozen until the team reviews it.",
      nextStep: "Check the payment evidence below, contact the payer, and decide on a refund or ruling. Don't ask anyone to pay again until it's clear." };
  }
  if (events.some((e) => e.event === "payment_needs_review")) {
    return { cause: fromEvents ?? "other", action: { kind: "review" },
      summary: "Settlement stopped before both payments were confirmed.",
      nextStep: "Check payment evidence and recorded errors. A saved payment reference is not proof of network delivery; do not send again without review." };
  }

  if (sent.length === 0) {
    const cause = causeFromError(owed.find((l) => l.error)?.error) ?? fromEvents ?? "worker_cut_off";
    return { cause, action: { kind: "call_off" },
      summary: `Nothing was sent by either side, so nobody is owed anything. What went wrong: ${CAUSES[cause].label.toLowerCase()}.`,
      nextStep: "Call the trade off. Both members keep their coins; their limit orders go back on the order book, market orders are cancelled." };
  }

  // A slow first payment may have been held for hours and confirmed since. In that one case,
  // fall through to the normal confirmed/owed decision so the team can finish the other side.
  // Every other stopped payment remains fail-closed for evidence review.
  if (events.some((e) => e.event === "settlement_stuck" && !(typeof e.detail?.["leg"] === "string"
      && legs.some((leg) => leg.leg === e.detail?.["leg"] && leg.sent)))) {
    return {
      cause: fromEvents ?? "other",
      action: { kind: "review" },
      summary: "Settlement stopped before both payments were confirmed.",
      nextStep: "Check payment evidence and recorded errors. A saved payment reference is not proof of network delivery; do not send again without review.",
    };
  }

  const unconfirmed = sent.find((l) => !l.confirmed);
  if (owed.length === 0) {
    return unconfirmed
      ? { cause: "payment_unconfirmed", action: { kind: "wait" },
          summary: `Both sides were sent; the ${unconfirmed.symbol} payment is still clearing.`,
          nextStep: "Use Check payments. Once it confirms, the trade finishes on its own." }
      : { cause: fromEvents ?? "other", action: { kind: "review" },
          summary: "Both sides were sent and confirmed, but the trade is still held.",
          nextStep: "Check payments, then add a note; this trade may only need its status cleared." };
  }

  const paid = sent[0]!;
  const due = owed[0]!;
  const paidLine = `${paid.payer} sent ${amt(paid.amount)} ${paid.symbol} to ${paid.receiver}`;
  if (unconfirmed) {
    return { cause: "payment_unconfirmed", action: { kind: "wait" },
      summary: `${paidLine}, and it's still clearing. ${due.payer} owes ${amt(due.amount)} ${due.symbol} once it confirms.`,
      nextStep: "Use Check payments. When the payment confirms, ask the owing member to finish." };
  }
  const cause = causeFromError(due.error) ?? fromEvents ?? "other";
  return { cause, action: { kind: "ask_to_finish", leg: due.leg },
    summary: `${paidLine} (confirmed). ${due.payer} still owes ${amt(due.amount)} ${due.symbol} to ${due.receiver}. What went wrong: ${CAUSES[cause].explain}`,
    nextStep: cause === "fee_short" || cause === "not_enough_coins"
      ? `Ask ${due.payer} to add a little ${due.symbol} to their pocket, then use Ask to finish. If they can't, refund ${paid.receiver === due.payer ? due.payer : paid.payer} by hand.`
      : `Use Ask to finish: ${due.payer} gets one approval for exactly ${amt(due.amount)} ${due.symbol}, and the trade completes when they approve.` };
}
