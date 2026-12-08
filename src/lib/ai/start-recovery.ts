/** An unavailable read is never proof that a swap was not created. */
export function currentAiMessage(saved: number | null, tapped: number | undefined): boolean {
  return saved !== null && saved === tapped;
}

/** Do not round a send above the move's approved input amount. */
export function planSwapAmount(side: "buy" | "sell", amount: number): string {
  const decimals = side === "buy" ? 2 : 8;
  const scale = 10 ** decimals;
  return (Math.floor(amount * scale) / scale).toFixed(decimals);
}

/**
 * A start whose request died before the route row existed sent nothing:
 * reserve_ai_tsd_route writes the tsd_routes row and the move's link in one
 * transaction, and a send only ever happens from that row. So an unrecorded
 * start is safe to try again instead of stopping the member's whole day.
 */
export const INTERRUPT_RETRY_AFTER_MS = 3 * 60_000;
export const INTERRUPT_GIVE_UP_AFTER_MS = 24 * 60 * 60_000;
export const INTERRUPT_NOTE = "Waiting: the last start was interrupted before any swap was recorded. Nothing was sent; Seeds tries again on its own for up to 24 hours.";

export type InterruptedStartDecision = "wait" | "review" | "retry" | "stop";

export function interruptedStartDecision(input: {
  lookupOk: boolean;
  matchingRoutes: number;
  ageMs: number;
  sinceCreatedMs: number;
}): InterruptedStartDecision {
  if (!input.lookupOk) return "wait";
  if (input.matchingRoutes > 0) return "review";
  if (input.ageMs <= INTERRUPT_RETRY_AFTER_MS) return "wait";
  return input.sinceCreatedMs < INTERRUPT_GIVE_UP_AFTER_MS ? "retry" : "stop";
}

/** Visibility only; the server repeats all checks and also excludes untracked swaps. */
export function canRequestDayRetry(status: string, moves: { status: string; routeId: string | null }[]): boolean {
  return status === "cancelled" && moves.some((m) => m.status === "failed")
    && moves.every((m) => m.routeId === null && ["failed", "cancelled"].includes(m.status));
}

/** A lost response after reservation must not fail/requeue a trade whose swap exists. */
export async function runAiStart(io: {
  start: () => Promise<unknown>;
  readLink: () => Promise<{ ok: boolean; routeId: string | null }>;
  fail: (reason: string) => Promise<void>;
}): Promise<boolean> {
  try { await io.start(); return true; }
  catch (error) {
    const link = await io.readLink();
    if (!link.ok || link.routeId) return Boolean(link.routeId);
    await io.fail(error instanceof Error ? error.message : "Couldn't start the plan trade.");
    return false;
  }
}