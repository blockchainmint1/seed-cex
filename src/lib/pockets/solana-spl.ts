/**
 * Official Solana USDC/USDT identity, associated token addresses and a legacy
 * TransferChecked message. No keys or network access here; signing stays in
 * sol-sign.server.ts. Cross-checked byte-for-byte with @solana/web3.js and
 * @solana/spl-token in solana-spl.test.ts.
 */
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { base58 } from "@scure/base";
import { concat } from "./encode";

export const SOL_SYSTEM_PROGRAM = "11111111111111111111111111111111";
export const SOL_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const SOL_TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const SOL_ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
export const SOL_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const SOL_USDT_MINT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
export const SOL_SPL_ACCOUNT_BYTES = 165;
export const SOL_SPL_MAX_FEE_LAMPORTS = 3_000_000n; // 0.003 SOL hard ceiling, including a new recipient token account.

export type SolSplSymbol = "USDC" | "USDT";
export type SolSplToken = { symbol: SolSplSymbol; mint: string; decimals: 6; asset: string };
export const SOL_SPL_TOKENS: Record<SolSplSymbol, SolSplToken> = {
  USDC: { symbol: "USDC", mint: SOL_USDC_MINT, decimals: 6, asset: `SOL.USDC-${SOL_USDC_MINT}` },
  USDT: { symbol: "USDT", mint: SOL_USDT_MINT, decimals: 6, asset: `SOL.USDT-${SOL_USDT_MINT}` },
};

export function solSplToken(symbol: string): SolSplToken | null {
  return symbol === "USDC" || symbol === "USDT" ? SOL_SPL_TOKENS[symbol] : null;
}

export function solBytes(address: string): Uint8Array {
  const bytes = base58.decode(address);
  if (bytes.length !== 32) throw new Error("Bad Solana address");
  return bytes;
}

function onCurve(bytes: Uint8Array): boolean {
  try { ed25519.Point.fromHex(bytesToHex(bytes)); return true; } catch { return false; }
}

/** The one canonical associated token account for owner + mint (legacy SPL Token). */
export function solAssociatedTokenAddress(owner: string, mint: string): string {
  const ownerBytes = solBytes(owner), mintBytes = solBytes(mint), token = solBytes(SOL_TOKEN_PROGRAM);
  const marker = new TextEncoder().encode("ProgramDerivedAddress");
  for (let bump = 255; bump >= 0; bump--) {
    const candidate = sha256(concat(ownerBytes, token, mintBytes, Uint8Array.of(bump), solBytes(SOL_ATA_PROGRAM), marker));
    if (!onCurve(candidate)) return base58.encode(candidate);
  }
  throw new Error("No associated token address");
}

export function solSplDestinationProblem(to: string, own?: string): string | null {
  try {
    solBytes(to);
    if (own && to === own) return "That's your trading pocket's own address.";
    if ([SOL_USDC_MINT, SOL_USDT_MINT, SOL_TOKEN_PROGRAM, SOL_TOKEN_2022_PROGRAM, SOL_ATA_PROGRAM].includes(to)) return "That's a Solana token program or mint, not a receiving wallet.";
    if (to === SOL_SYSTEM_PROGRAM || /^1{32}$/.test(to)) return "That's the empty Solana address, not a receiving wallet.";
    return null;
  } catch { return "That isn't a valid Solana address."; }
}

function shortvec(n: number): Uint8Array {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("Invalid Solana list length");
  const out: number[] = [];
  do { let b = n & 0x7f; n >>= 7; if (n) b |= 0x80; out.push(b); } while (n);
  return Uint8Array.from(out);
}
function u64(n: bigint): Uint8Array {
  if (n <= 0n || n >= 1n << 64n) throw new Error("Invalid Solana token amount");
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, true);
  return b;
}

type Meta = { key: Uint8Array; signer: boolean; writable: boolean };
type Instruction = { program: Uint8Array; accounts: Meta[]; data: Uint8Array };
const meta = (address: string, signer: boolean, writable: boolean): Meta => ({ key: solBytes(address), signer, writable });

/** A create-idempotent + TransferChecked message; it never uses an arbitrary token program or mint. */
export function buildSolSplMessage(p: { from: string; to: string; symbol: SolSplSymbol; units: bigint; recentBlockhash: string }): { message: Uint8Array; source: string; destination: string } {
  const why = solSplDestinationProblem(p.to, p.from);
  if (why) throw new Error(why);
  const token = solSplToken(p.symbol);
  if (!token) throw new Error("Unsupported Solana token");
  solBytes(p.from);
  const blockhash = solBytes(p.recentBlockhash);
  const source = solAssociatedTokenAddress(p.from, token.mint);
  const destination = solAssociatedTokenAddress(p.to, token.mint);
  const create: Instruction = {
    program: solBytes(SOL_ATA_PROGRAM),
    accounts: [meta(p.from, true, true), meta(destination, false, true), meta(p.to, false, false), meta(token.mint, false, false), meta(SOL_SYSTEM_PROGRAM, false, false), meta(SOL_TOKEN_PROGRAM, false, false)],
    data: Uint8Array.of(1), // CreateIdempotent: an existing correct recipient account is left alone.
  };
  const transfer: Instruction = {
    program: solBytes(SOL_TOKEN_PROGRAM),
    accounts: [meta(source, false, true), meta(token.mint, false, false), meta(destination, false, true), meta(p.from, true, false)],
    data: concat(Uint8Array.of(12), u64(p.units), Uint8Array.of(token.decimals)), // TransferChecked pins mint + decimals.
  };
  const instructions = [create, transfer];
  const accounts: Meta[] = [meta(p.from, true, true)];
  for (const ix of instructions) for (const item of [...ix.accounts, { key: ix.program, signer: false, writable: false }]) {
    const encoded = base58.encode(item.key);
    const existing = accounts.find((a) => base58.encode(a.key) === encoded);
    if (existing) { existing.signer ||= item.signer; existing.writable ||= item.writable; }
    else accounts.push({ ...item });
  }
  const rank = (a: Meta) => a.signer ? (a.writable ? 0 : 1) : (a.writable ? 2 : 3);
  const options = { localeMatcher: "best fit", usage: "sort", sensitivity: "variant", ignorePunctuation: false, numeric: false, caseFirst: "lower" } as const;
  accounts.sort((a, b) => rank(a) - rank(b) || base58.encode(a.key).localeCompare(base58.encode(b.key), "en", options));
  const signers = accounts.filter((a) => a.signer).length;
  const readonlySigned = accounts.filter((a) => a.signer && !a.writable).length;
  const readonlyUnsigned = accounts.filter((a) => !a.signer && !a.writable).length;
  const index = (key: Uint8Array) => {
    const i = accounts.findIndex((a) => base58.encode(a.key) === base58.encode(key));
    if (i < 0 || i > 255) throw new Error("Too many Solana accounts");
    return Uint8Array.of(i);
  };
  const encoded = instructions.map((ix) => concat(
    index(ix.program), shortvec(ix.accounts.length), ...ix.accounts.map((a) => index(a.key)), shortvec(ix.data.length), ix.data,
  ));
  return {
    message: concat(Uint8Array.of(signers, readonlySigned, readonlyUnsigned), shortvec(accounts.length), ...accounts.map((a) => a.key), blockhash, shortvec(instructions.length), ...encoded),
    source,
    destination,
  };
}

/** An unsigned transaction with one zero signature, for sigVerify:false simulation only. */
export function unsignedSolSplTransaction(p: Parameters<typeof buildSolSplMessage>[0]): string {
  const { message } = buildSolSplMessage(p);
  const tx = concat(shortvec(1), new Uint8Array(64), message);
  return btoa(String.fromCharCode(...tx));
}

export type SolSplParsedTransaction = {
  meta?: { err?: unknown; confirmationStatus?: unknown } | null;
  transaction?: { message?: { instructions?: unknown[] } };
};

/** Only a transaction independently proven finalized, with the exact official-mint transfer, proves delivery. */
export function readSolSplTransaction(j: unknown, from: string, to: string, symbol: SolSplSymbol, units: bigint, finalized: boolean): { confirmations: number; success: boolean | null } | null {
  if (!finalized) return { confirmations: 0, success: null };
  if (!j || typeof j !== "object") return null;
  const tx = j as SolSplParsedTransaction;
  if (!tx.meta || typeof tx.meta !== "object" || !("err" in tx.meta)) return null;
  if (tx.meta.err != null) return { confirmations: 1, success: false };
  const token = solSplToken(symbol);
  if (!token || units <= 0n) return null;
  const source = solAssociatedTokenAddress(from, token.mint), destination = solAssociatedTokenAddress(to, token.mint);
  const instructions = tx.transaction?.message?.instructions ?? [];
  const matches = instructions.filter((raw) => {
    if (!raw || typeof raw !== "object") return false;
    const ix = raw as { program?: unknown; programId?: unknown; parsed?: { type?: unknown; info?: Record<string, unknown> } };
    if (ix.program !== "spl-token" || ix.programId !== SOL_TOKEN_PROGRAM || ix.parsed?.type !== "transferChecked") return false;
    const info = ix.parsed.info ?? {};
    const amount = typeof info.tokenAmount === "object" && info.tokenAmount ? (info.tokenAmount as { amount?: unknown }).amount : info.amount;
    const decimals = typeof info.tokenAmount === "object" && info.tokenAmount ? (info.tokenAmount as { decimals?: unknown }).decimals : info.decimals;
    return info.source === source && info.destination === destination && info.mint === token.mint
      && (info.owner === from || info.authority === from || info.multisigAuthority === from)
      && amount === units.toString() && decimals === token.decimals;
  });
  return matches.length === 1 ? { confirmations: 1, success: true } : null;
}
