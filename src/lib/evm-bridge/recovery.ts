import { EVM_BRIDGE_LOST_TX_MINUTES } from "./rules";

/** Only explicitly identified unavailable reads may retry; validation errors never do. */
export class BridgeReadUnavailable extends Error {}
export const BRIDGE_READ_RETRIES = 3;
export type BridgeRetryState = Record<string, number>;
export type BridgeResumeStage = "ready" | "origin_sent" | "attesting" | "destination_sent";
export type BridgeEvidenceState = "pending" | "confirmed" | "failed" | "review";
export const bridgeClaimError = (status: string, error: string | null): string | null => status === "needs_review" ? error : null;
export const bridgeDisplayError = (error: string | null): string | null => error?.replace(/^\[bridge-read:[^\]]*\]\s*/, "") ?? null;

export function bridgeRetryState(raw: unknown): BridgeRetryState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: BridgeRetryState = {};
  for (const stage of ["allowance", "requote", "burn_receipt"]) {
    const count = (raw as Record<string, unknown>)[stage];
    if (typeof count === "number" && Number.isInteger(count) && count >= 0 && count <= BRIDGE_READ_RETRIES) out[stage] = count;
  }
  return out;
}

export function bridgeEvidenceState(input: { ageMinutes: number; confirmations: number | null; required: number; canonical: boolean; success: boolean | null }): BridgeEvidenceState {
  if (input.canonical && input.confirmations != null && input.confirmations >= input.required) {
    if (input.success === true) return "confirmed";
    if (input.success === false) return "failed";
  }
  // Mined transactions continue toward finality. Only missing/mempool transactions hit the deadline.
  if ((input.confirmations ?? 0) > 0) return "pending";
  return input.ageMinutes >= EVM_BRIDGE_LOST_TX_MINUTES ? "review" : "pending";
}

/** Resume only a tagged temporary review, never a refused payment or a validation mismatch. */
export function bridgeReviewTarget(stage: string | null, states: Partial<Record<"reset" | "approve" | "origin" | "destination", BridgeEvidenceState>>, readyReadsOk = false): BridgeResumeStage | null {
  if (!["ready", "origin_sent", "attesting", "destination_sent"].includes(stage ?? "")) return null;
  if (stage === "destination_sent") return states.destination === "confirmed" ? "destination_sent" : null;
  if (states.origin) return states.origin === "confirmed" ? (stage === "attesting" ? "attesting" : "origin_sent") : null;
  if (stage !== "ready" || !readyReadsOk) return null;
  if (Object.values(states).some((state) => state !== "confirmed")) return null;
  return "ready";
}

/** Counters live outside free-text errors and survive unrelated exception logging. */
export async function bridgeRead<T>(stage: string, previous: unknown, read: () => Promise<T>): Promise<
  { kind: "ok"; value: T; readRetry: BridgeRetryState } | { kind: "retry"; error: string; delayMs: number; readRetry: BridgeRetryState } | { kind: "review"; error: string; readRetry: BridgeRetryState }
> {
  const counts = bridgeRetryState(previous);
  try { const value = await read(); delete counts[stage]; return { kind: "ok", value, readRetry: counts }; }
  catch (error) {
    if (!(error instanceof BridgeReadUnavailable)) throw error;
    const count = (counts[stage] ?? 0) + 1;
    if (count > BRIDGE_READ_RETRIES) return { kind: "review", readRetry: counts, error: "The bridge service could not be read after three retries. The team must check this transfer; any saved payments and reserved coins are kept." };
    counts[stage] = count;
    return { kind: "retry", readRetry: counts, error: `The bridge service is temporarily unavailable. Retrying read ${count} of ${BRIDGE_READ_RETRIES}; no new payment was signed.`, delayMs: 15_000 * 2 ** (count - 1) };
  }
}

export async function bridgeFetch(url: string, init: RequestInit, read: typeof fetch = fetch): Promise<Response> {
  let response: Response;
  try { response = await read(url, init); }
  catch { throw new BridgeReadUnavailable("The bridge service did not answer."); }
  if (response.status === 408 || response.status === 429 || response.status >= 500) throw new BridgeReadUnavailable("The bridge service is temporarily unavailable.");
  return response;
}

/** A verified payout may win, but a failed lookup or nonfinal third-party mint cannot hide an expired signed payment. */
export async function bridgeDestinationRecovery(state: "review" | "failed", reconcile: () => Promise<"none" | "pending" | "done">): Promise<"pending" | "review" | "done"> {
  let payout: "none" | "pending" | "done";
  try { payout = await reconcile(); }
  catch (error) { if (state === "review") return "review"; throw error; }
  if (payout === "done") return "done";
  return state !== "review" && payout === "pending" ? "pending" : "review";
}

export type BridgeReadyCheck = { kind: "ready" } | { kind: "retry" } | { kind: "failed"; error: string };

/** No signing or replacement capability is supplied; only a no-burn definitive failure may become terminal. */
export async function resumeBridgeReview(stage: string | null, actions: {
  readStates: () => Promise<Partial<Record<"reset" | "approve" | "origin" | "destination", BridgeEvidenceState>>>;
  readyReads: () => Promise<BridgeReadyCheck>;
  failWithoutBurn: (error: string) => Promise<void>;
  reconcilePayout: () => Promise<"none" | "pending" | "done">;
  resume: (target: BridgeResumeStage) => Promise<void>;
}): Promise<boolean> {
  if (!["ready", "origin_sent", "attesting", "destination_sent"].includes(stage ?? "")) return false;
  let states: Partial<Record<"reset" | "approve" | "origin" | "destination", BridgeEvidenceState>>;
  try { states = await actions.readStates(); }
  catch {
    if (stage !== "destination_sent") return false;
    try { return await actions.reconcilePayout() === "done"; } catch { return false; }
  }
  let readyCheck: BridgeReadyCheck = { kind: "retry" };
  if (stage === "ready" && !states.origin) {
    const refused = (["reset", "approve"] as const).find((kind) => states[kind] === "failed");
    if (refused) {
      await actions.failWithoutBurn(`The ${refused} transaction was refused. No bridge payment was sent.`);
      return true;
    }
    if (Object.values(states).every((state) => state === "confirmed")) {
      readyCheck = await actions.readyReads();
      if (readyCheck.kind === "failed") {
        await actions.failWithoutBurn(readyCheck.error);
        return true;
      }
    }
  }
  const target = bridgeReviewTarget(stage, states, readyCheck.kind === "ready");
  if (target) { await actions.resume(target); return true; }
  if (stage === "destination_sent") {
    try { return await actions.reconcilePayout() === "done"; } catch { return false; }
  }
  return false;
}

/** Read only the payment network that can prove the tagged recovery stage. */
export async function loadBridgeReviewStates<T>(stage: string, load: (kind: "reset" | "approve" | "origin" | "destination") => Promise<T | null>, follow: (payment: T) => Promise<BridgeEvidenceState>): Promise<Partial<Record<"reset" | "approve" | "origin" | "destination", BridgeEvidenceState>>> {
  const states: Partial<Record<"reset" | "approve" | "origin" | "destination", BridgeEvidenceState>> = {};
  const first = stage === "destination_sent" ? "destination" : "origin";
  const payment = await load(first);
  if (payment) { states[first] = await follow(payment); return states; }
  if (stage === "ready") for (const kind of ["reset", "approve"] as const) {
    const saved = await load(kind);
    if (saved) states[kind] = await follow(saved);
  }
  return states;
}
