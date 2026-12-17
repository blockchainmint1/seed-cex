import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

/** Separate, opaque 256-bit bearer token; only its digest is stored. */
export function coinConfirmationHash(token: string): string | null {
  return /^[0-9a-f]{64}$/.test(token) ? bytesToHex(sha256(new TextEncoder().encode(`seeds-coin-confirm:${token}`))) : null;
}

export function newCoinConfirmation(): { token: string; hash: string } {
  const token = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  return { token, hash: coinConfirmationHash(token)! };
}