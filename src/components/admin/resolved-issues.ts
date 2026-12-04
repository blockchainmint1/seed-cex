/** Only terminal outcomes are resolved; a sent payment alone is not completion. */
export function resolvedIssueOutcome(status: string): "Completed" | "Called off" | "Refunded" | null {
  if (status === "settled") return "Completed";
  if (status === "timed_out") return "Called off";
  if (status === "refunded") return "Refunded";
  return null;
}