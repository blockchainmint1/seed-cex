import { pinProblem } from "./rules";

// WebCrypto on workerd supports PBKDF2. A server-only pepper makes a leaked
// database alone insufficient to enumerate the million possible six-digit PINs.
export const PIN_HASH_ITERATIONS = 100_000;
export type PinHash = { salt: string; hash: string; scheme: "pbkdf2-sha256-hmac-v1" };
const hex = (b: Uint8Array) => Array.from(b, (v) => v.toString(16).padStart(2, "0")).join("");

export async function hashPin(pin: string, userId: string, pepper: string, salt?: string): Promise<PinHash> {
  const problem = pinProblem(pin);
  if (problem) throw new Error(problem);
  if (pepper.length < 64) throw new Error("PIN setup is unavailable right now.");
  const actualSalt = salt ?? hex(crypto.getRandomValues(new Uint8Array(32)));
  if (!/^[a-f0-9]{64}$/.test(actualSalt)) throw new Error("PIN setup is unavailable right now.");
  const encoder = new TextEncoder();
  const input = await crypto.subtle.importKey("raw", encoder.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const derived = new Uint8Array(await crypto.subtle.deriveBits({
    name: "PBKDF2", hash: "SHA-256", salt: encoder.encode(`seeds-approval-pin-v1|${userId}|${actualSalt}`), iterations: PIN_HASH_ITERATIONS,
  }, input, 256));
  const key = await crypto.subtle.importKey("raw", encoder.encode(pepper), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const hash = hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, derived)));
  return { salt: actualSalt, hash, scheme: "pbkdf2-sha256-hmac-v1" };
}