// Full public launch is separate from live beta trading and class schedules.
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
