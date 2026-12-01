/** Enrollment only. This credential cannot approve orders, sends or withdrawals. */
export const PIN_DIGITS = 6;
export const PIN_EXECUTION_ENABLED = false;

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

/** The setup alternative is offered only when Telegram isn't connected. */
export function canChoosePin(telegramConnected: boolean): boolean {
  return !telegramConnected;
}