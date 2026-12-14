import { EVM_BRIDGE_LOST_TX_MINUTES } from "./rules";

/** Only explicitly identified unavailable reads may retry; validation errors never do. */
export class BridgeReadUnavailable extends Error {}
export const BRIDGE_READ_RETRIES = 3;
const prefix = "[bridge-read:";
export const isBridgeReadRetry = (error: string | null) => error?.startsWith(prefix) === true;
export const bridgeClaimError = (status: string, error: string | null): string | null =>
  status === "needs_review" || isBridgeReadRetry(error) ? error : null;

export function bridgeEvidenceState(input: { ageMinutes: number; confirmations: number | null; required: number; canonical: boolean; success: boolean | null }): "pending" | "confirmed" | "failed" | "review" {
  if (input.canonical && input.confirmations != null && input.confirmations >= input.required) {
    if (input.success === true) return "confirmed";
    if (input.success === false) return "failed";
  }
  return input.ageMinutes >= EVM_BRIDGE_LOST_TX_MINUTES ? "review" : "pending";
}

/** Persist the consecutive read counter in the existing server-only error field. */
export async function bridgeRead<T>(stage: string, previous: string | null, read: () => Promise<T>): Promise<
  { kind: "ok"; value: T } | { kind: "retry"; error: string; delayMs: number } | { kind: "review"; error: string }
> {
  try { return { kind: "ok", value: await read() }; }
  catch (error) {
    if (!(error instanceof BridgeReadUnavailable)) throw error;
    const marker = `${prefix}${stage}:`;
    const prior = previous?.startsWith(marker) ? Number(previous.slice(marker.length).split("]")[0]) : 0;
    const count = (Number.isInteger(prior) && prior >= 0 ? prior : 0) + 1;
    if (count > BRIDGE_READ_RETRIES) return { kind: "review", error: "The bridge service could not be read after three retries. The team must check this transfer; any saved payments and reserved coins are kept." };
    return { kind: "retry", error: `${marker}${count}] The bridge service is temporarily unavailable. Retrying read ${count} of ${BRIDGE_READ_RETRIES}; no new payment was signed.`, delayMs: 15_000 * 2 ** (count - 1) };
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
