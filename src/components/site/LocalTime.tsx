import { useSyncExternalStore } from "react";

const noop = () => () => {};

/** True only in the browser after hydration; false during server render and the first client pass. */
export function useHydrated() {
  return useSyncExternalStore(noop, () => true, () => false);
}

/**
 * Shows a date in the visitor's own time zone. The server doesn't know that zone,
 * so it renders a blank placeholder and the browser fills it in after hydration
 * (avoids React hydration error #418).
 */
export function LocalTime({ value, options, fallback = "—" }: { value: string | number | Date | null | undefined; options?: Intl.DateTimeFormatOptions; fallback?: string }) {
  const hydrated = useHydrated();
  if (value == null || value === "") return <>{fallback}</>;
  if (!hydrated) return <span suppressHydrationWarning>&nbsp;</span>;
  const d = new Date(value);
  return <>{Number.isNaN(d.getTime()) ? fallback : d.toLocaleString(undefined, options)}</>;
}
