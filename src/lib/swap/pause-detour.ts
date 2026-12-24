/**
 * QA-0148: while one-tap TSD routes through an Ethereum pool are paused, a member holding
 * such a coin must still be shown the way out. The same swap done as two ordinary swaps
 * through USDC on Ethereum stays open, so the Swap page offers its first step instead of
 * only a "paused" notice. Pure, tested; it changes no route, limit or approval.
 */
import { availableSwapOptions, normalizeSide, planSwap, sameSide, type SwapSide } from "./plan";

const USDC: SwapSide = { kind: "coin", id: "USDC" };

export type PauseDetour = { first: { from: SwapSide; to: SwapSide }; then: { from: SwapSide; to: SwapSide } };

const open = (from: SwapSide, to: SwapSide, tsdTester: boolean) => availableSwapOptions(planSwap(from, to).options, { tsdTester }).length > 0;

/** The two open swaps that replace a paused TSD pool route, or null when the pair is open or has no such detour. */
export function pauseDetour(fromIn: SwapSide, toIn: SwapSide, { tsdTester = false }: { tsdTester?: boolean } = {}): PauseDetour | null {
  const from = normalizeSide(fromIn), to = normalizeSide(toIn);
  if (from.kind !== "tsd" && to.kind !== "tsd") return null;
  if (sameSide(from, USDC) || sameSide(to, USDC)) return null;
  const plan = planSwap(from, to);
  // Only when the pair has a route and the pause alone hides every one of them.
  if (!plan.options.length || availableSwapOptions(plan.options, { tsdTester }).length > 0) return null;
  if (!open(from, USDC, tsdTester) || !open(USDC, to, tsdTester)) return null;
  return { first: { from, to: USDC }, then: { from: USDC, to } };
}
