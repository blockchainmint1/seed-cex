/**
 * ERC-20 tokens on Ethereum and Base shown on the Balances page (pure, tested).
 * Listed = every token Seeds can swap on those networks (the swap list) that isn't already a
 * main balance row, plus any other token the pocket actually holds (found by Seeds' paid node).
 * Found tokens are display only, labelled "not checked by Seeds", and junk-looking names are hidden.
 */
import { SWAP_COINS } from "@/lib/xchain/assets";
import { ECOSYSTEM_TOKENS } from "@/lib/dex/ecosystem-tokens";
import { PYUSD_CONTRACT } from "@/lib/chains";

export type TokenChain = "ethereum" | "base";
export type ListedToken = { chain: TokenChain; contract: string; symbol: string; name: string; swappable: boolean };
export type HeldToken = { chain: TokenChain; contract: string; symbol: string | null; name: string | null; decimals: number | null; raw: string };
export type TokenRow = ListedToken & { balance: number | null; suspectedSpam?: boolean; bought?: boolean };

/** Tokens that already have their own row (USDC, USDT, HEX). */
const MAIN_ROWS = new Set([
  "ethereum:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  "ethereum:0xdac17f958d2ee523a2206206994597c13d831ec7",
  `ethereum:${PYUSD_CONTRACT.toLowerCase()}`,
  "ethereum:0x2b591e99afe9f32eaa6214f7b7629768c40eeb39",
  "base:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
  "base:0xfde4c96c8593536e31f229ea8f37b2ada2699bb2",
  ...ECOSYSTEM_TOKENS.map((t) => `ethereum:${t.address.toLowerCase()}`),
]);

const key = (chain: string, contract: string) => `${chain}:${contract.toLowerCase()}`;

/** Swap-list tokens on Ethereum and Base. */
export const LISTED_TOKENS: ListedToken[] = SWAP_COINS.flatMap((c) => {
  const m = /^(ETH|BASE)\.[^-]+-(0X[0-9A-F]{40})$/.exec(c.asset);
  if (!m) return [];
  const chain: TokenChain = m[1] === "ETH" ? "ethereum" : "base";
  const matchedContract = m[2];
  if (!matchedContract) return [];
  const contract = matchedContract.toLowerCase();
  if (MAIN_ROWS.has(key(chain, contract))) return [];
  return [{ chain, contract, symbol: c.symbol, name: c.name, swappable: true }];
});

/** Symbols a fake token might borrow (audit T2): every listed token plus the big names with their own rows. */
const PROTECTED_SYMBOLS = new Set(["USDC", "USDT", "PYUSD", "HEX", "ETH", "WETH", "BTC", "WBTC", "CBBTC", "DAI", "TSD", "TXC", ...LISTED_TOKENS.map((t) => t.symbol.toUpperCase()), ...ECOSYSTEM_TOKENS.map((t) => t.symbol.toUpperCase())]);

/** An unlisted token using a listed coin's symbol is an impostor (only the real contract may use it). */
export function looksLikeImpostor(symbol: string | null): boolean {
  if (!symbol) return false;
  const s = symbol.toUpperCase().replace(/^\$/, "").replace(/[.\-_]E$/, "");
  return PROTECTED_SYMBOLS.has(s) || PROTECTED_SYMBOLS.has(symbol.toUpperCase());
}

/** Short contract shown on unknown rows, e.g. 0x1234…abcd. */
export function shortContract(c: string): string {
  return `${c.slice(0, 6)}…${c.slice(-4)}`;
}

/** Token names come from the token contract and can be any length; cap before rendering (audit T3). */
export function capName(name: string): string {
  return name.length > 40 ? `${name.slice(0, 39)}…` : name;
}

/** A held token's name looks like spam (links, "claim", odd characters) or is unreadable. */
export function looksLikeJunk(t: Pick<HeldToken, "symbol" | "name" | "decimals">): boolean {
  if (!t.symbol || t.decimals == null || t.decimals < 0 || t.decimals > 36) return true;
  const both = `${t.symbol} ${t.name ?? ""}`;
  if (t.symbol.length > 11 || !/^[A-Za-z0-9.$_-]+$/.test(t.symbol)) return true;
  return /https?:|www\.|\.com|\.io|\.org|\.xyz|claim|visit|reward|airdrop|\bt\.me\b/i.test(both);
}

export function tokenUnits(raw: string, decimals: number): number {
  const v = /^0x[0-9a-f]+$/i.test(raw) ? BigInt(raw) : /^\d+$/.test(raw) ? BigInt(raw) : 0n;
  return Number(v) / 10 ** decimals;
}

/**
 * Rows to show: every listed token (0 when not held, null when the network couldn't be read),
 * then held tokens that aren't listed or junk. `held` null = that network couldn't be read.
 */
/** `bought` = "chain:contract" keys the member received from a finished Seeds pool swap; those rows get a Swap action unless they look like spam. */
export function tokenRows(held: Partial<Record<TokenChain, HeldToken[] | null>>, includeSuspicious = false, bought: ReadonlySet<string> = new Set()): TokenRow[] {
  const byKey = new Map<string, HeldToken>();
  for (const ch of ["ethereum", "base"] as const) for (const h of held[ch] ?? []) byKey.set(key(ch, h.contract), h);
  const out: TokenRow[] = LISTED_TOKENS.map((t) => {
    if (held[t.chain] == null) return { ...t, balance: null };
    const h = byKey.get(key(t.chain, t.contract));
    return { ...t, balance: h && h.decimals != null ? tokenUnits(h.raw, h.decimals) : 0 };
  });
  const listed = new Set(LISTED_TOKENS.map((t) => key(t.chain, t.contract)));
  for (const [k, h] of byKey) {
    if (listed.has(k) || MAIN_ROWS.has(k) || !/^0x[0-9a-f]{40}$/i.test(h.contract)) continue;
    const suspectedSpam = looksLikeJunk(h) || looksLikeImpostor(h.symbol);
    if (suspectedSpam && !includeSuspicious) continue;
    if (!/^(0x[0-9a-f]+|\d+)$/i.test(h.raw) || BigInt(h.raw) <= 0n) continue;
    const validDecimals = h.decimals != null && h.decimals >= 0 && h.decimals <= 36;
    const balance = validDecimals && h.decimals != null ? tokenUnits(h.raw, h.decimals) : null;
    if (balance != null && (!(balance > 0) || !Number.isFinite(balance))) continue;
    const symbol = capName(h.symbol || "Unknown token");
    const isBought = bought.has(k) && !suspectedSpam;
    out.push({ chain: h.chain, contract: h.contract.toLowerCase(), symbol, name: capName(h.name ?? symbol), swappable: isBought, balance, suspectedSpam, ...(isBought ? { bought: true } : {}) });
  }
  return out;
}
