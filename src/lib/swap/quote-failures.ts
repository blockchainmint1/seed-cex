/** Retain every provider's refusal instead of losing it when there is no best quote. */
export function quoteFailures(input: {
  error?: string | null;
  routes?: readonly { error?: string | null; blockedReason?: string | null }[];
}): string[] {
  const reasons = [input.error, ...(input.routes ?? []).map((r) => r.error || r.blockedReason)]
    .filter((r): r is string => typeof r === "string" && r.trim().length > 0)
    .map((r) => r.trim());
  return [...new Set(reasons)];
}