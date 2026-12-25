// Seeds opened to every member on Dec 25 2026 (Bobby). The Jan 1 2027 date is kept for records and class schedules; the site no longer counts down to it.
export const LAUNCH_DATE_LABEL = "January 1, 2027";
export const LAUNCH_UTC = "2027-01-01T00:00:00Z";

/** Days/hours/minutes left until `targetUtc`, never negative. */
export function timeLeft(now: number, targetUtc: string) {
  const ms = Math.max(0, new Date(targetUtc).getTime() - now);
  const days = Math.floor(ms / 86_400_000);
  const hours = Math.floor((ms % 86_400_000) / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  return { days, hours, minutes, done: ms === 0 };
}
