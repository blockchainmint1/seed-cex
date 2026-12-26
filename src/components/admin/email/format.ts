/** Wording and date format shared by the email archive's table and its recovery list. */
import { CUT_OFF_LABEL, STATUS_LABEL } from "@/lib/email-admin";

export const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** What the status cell says. A cut-off email is not shown as a failure: its outcome isn't known. */
export function statusText(m: { status: string; cutOff?: boolean }): string {
  return m.cutOff ? CUT_OFF_LABEL : STATUS_LABEL[m.status] ?? m.status;
}
