/** Recovery may submit only the original bytes to an order still able to receive them. */
export function tsdReplayAllowed(p: { raw: string | null; txid: string | null; orderStatus: string; expiresAt: string | null; lastReplay: string | null }, now: number) {
  return Boolean(p.raw && p.txid) && p.orderStatus === "awaiting_deposit"
    && (p.expiresAt === null || Date.parse(p.expiresAt) - now >= 600_000)
    && (p.lastReplay === null || now - Date.parse(p.lastReplay) >= 600_000);
}

/** An absent lookup never proves that a signed payment cannot still spend. */
export async function replayTsdBytes(raw: string, submit: (bytes: string) => Promise<unknown>) {
  await submit(raw);
}