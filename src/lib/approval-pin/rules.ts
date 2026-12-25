import { pathOpenTo } from "@/lib/paths/state";
export const PIN_DIGITS = 6;
/** Master switch for PIN approvals. Off = every approval is a Telegram tap. */
export const PIN_EXECUTION_ENABLED = true;
/** Bobby, Dec 25 2026: PIN approvals are open to all members. Set to true to limit them to admins and the early-access group again. */
/** May this account approve with a PIN? */
export const pinOpenTo = (tester: boolean): boolean => pathOpenTo("pin", tester);
export const PIN_MAX_TRIES = 5;
export const PIN_LOCK_MINUTES = 60;
/** A PIN may be set or changed only this long after the member's wallet link was made. */
export const PIN_LINK_WINDOW_MS = 15 * 60_000;

export type TradeApprovalMethod = "telegram" | "pin" | "both";
export const TRADE_APPROVAL_METHODS: TradeApprovalMethod[] = ["pin", "telegram", "both"];

/** Which checks one send request needs. Trades and withdrawals follow the same choice (Bobby, Dec 4: PIN or Telegram, either one). */
export function approvalFactors(method: TradeApprovalMethod, _purpose: string): { pin: boolean; tap: boolean } {
  return { pin: method !== "telegram", tap: method !== "pin" };
}

/** The member's choice only takes effect when everything it needs is in place; otherwise Telegram (today's rule). */
export function effectiveMethod(i: { chosen: string | null | undefined; tester: boolean; pinSet: boolean }): TradeApprovalMethod {
  const m = i.chosen === "pin" || i.chosen === "both" ? i.chosen : "telegram";
  if (m === "telegram" || !PIN_EXECUTION_ENABLED || !pinOpenTo(i.tester) || !i.pinSet) return "telegram";
  return m;
}

/** Can this member approve sends at all? */
export function canApprove(method: TradeApprovalMethod, telegramReady: boolean): boolean {
  return method === "pin" ? true : telegramReady;
}

/** Why a member can't switch to this method, or null. */
export function methodChangeProblem(i: { method: TradeApprovalMethod; tester: boolean; pinSet: boolean; telegramReady: boolean }): string | null {
  if (i.method !== "telegram" && !pinOpenTo(i.tester)) return "PIN approvals aren't open to all members right now.";
  if (i.method !== "telegram" && !i.pinSet) return "Set your Seeds PIN first.";
  if (i.method !== "pin" && !i.telegramReady) return "Connect and confirm Telegram first.";
  return null;
}

/** Set or change a PIN only right after linking the wallet (on or after the screen opened). */
export function pinLinkFresh(linkCreatedMs: number | null, openedMs: number, nowMs: number): boolean {
  return linkCreatedMs != null && linkCreatedMs >= openedMs - PIN_LINK_WINDOW_MS && nowMs - linkCreatedMs <= PIN_LINK_WINDOW_MS;
}

/** True once every check the request needs has been given. */
export function approvalComplete(r: { needsPin: boolean; needsTap: boolean; pinAt: string | null; tapAt: string | null }): boolean {
  return (!r.needsPin || r.pinAt != null) && (!r.needsTap || r.tapAt != null);
}

/** No coerced numbers: leading zeroes are part of the member's PIN. */
export function pinProblem(pin: unknown): string | null {
  if (typeof pin !== "string" || !/^\d{6}$/.test(pin)) return "Choose a 6-digit PIN.";
  if (/^(\d)\1{5}$/.test(pin) || /^(\d{2})\1{2}$/.test(pin) || /^(\d{3})\1$/.test(pin)) {
    return "Choose a PIN without repeating digits or patterns.";
  }
  const ascending = "012345678901234";
  const descending = "987654321098765";
  if (ascending.includes(pin) || descending.includes(pin)) return "Choose a PIN without consecutive digits.";
  return null;
}

/** Every member may set a PIN (Bobby, Dec 1: set during the wallet link, Telegram or not). */
export function canChoosePin(_telegramConnected: boolean): boolean {
  return true;
}
/** "Forgot my PIN": the new PIN waits this long, announced with a one-tap cancel (audit PA2). */
export const PIN_RESET_HOLD_HOURS = 24;

/** Any change except one to "both" needs the current PIN once a PIN exists (audit PA1). */
export function methodChangeNeedsPin(i: { pinSet: boolean; from: TradeApprovalMethod; to: TradeApprovalMethod }): boolean {
  return i.pinSet && i.to !== i.from && i.to !== "both";
}

/** First PIN: "both" becomes the choice when Telegram is ready, otherwise PIN (audit PA3). An explicit choice is kept. */
export function methodAfterFirstPin(chosen: TradeApprovalMethod, telegramReady: boolean): TradeApprovalMethod {
  if (chosen !== "telegram") return chosen;
  return telegramReady ? "both" : "pin";
}
