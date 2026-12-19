/** Only terminal outcomes are resolved; a sent payment alone is not completion. */
export function resolvedIssueOutcome(status: string): "Completed" | "Called off" | "Refunded" | "Closed by the team" | null {
  if (status === "settled") return "Completed";
  if (status === "timed_out") return "Called off";
  if (status === "refunded") return "Refunded";
  // Closed by a team ruling without both sides paid (close-unpayable.ts).
  if (status === "arbitrated") return "Closed by the team";
  return null;
}