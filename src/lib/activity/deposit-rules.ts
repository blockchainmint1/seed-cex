/**
 * Deposit history rules (pure, tested). Pockets belong to members, so a deposit is
 * simply coins arriving at a pocket address from somewhere else.
 *
 * - Chain history (TXC + its Omni tokens, ISK, ZeroChill, Ethereum, Base, BNB Chain):
 *   every incoming transaction, past and new, with its transaction id.
 * - Every other coin: Seeds records a rise in the pocket balance from now on
 *   ("watch"), less what Seeds' own swaps delivered in the same window.
 * A transaction that is a Seeds swap, trade or P2P delivery is labelled, not hidden.
 */

/** Networks whose full history Seeds reads (cheap: own indexer, Esplora, Alchemy). */
export const HISTORY_NETWORKS = ["txc", "isk", "ethereum", "base", "bsc"] as const;
export type HistoryNetwork = (typeof HISTORY_NETWORKS)[number];

/** Every network read from chain history rather than a balance watch (QA-0147 added ZeroChill). */
export const CHAIN_HISTORY_NETWORKS: readonly string[] = ["txc-omni", "zcu", ...HISTORY_NETWORKS];

/**
 * A balance-watch row on a network Seeds now reads transaction by transaction is
 * hidden when history is shown: the real transactions replace it, so nothing lists twice.
 * The stored row is never changed.
 */
export function supersededWatchRow(row: { network: string; txid: string }): boolean {
  return row.txid.startsWith("watch:") && CHAIN_HISTORY_NETWORKS.includes(row.network);
}

export const NETWORK_LABEL: Record<string, string> = {
  txc: "TEXITcoin", "txc-omni": "TEXITcoin · Omni", isk: "Iskandercoin", ethereum: "Ethereum", base: "Base", bsc: "BNB Chain",
  ltc: "Litecoin", btc: "Bitcoin", zcu: "ZeroChill", pulsechain: "PulseChain", hyperevm: "HyperEVM", avalanche: "Avalanche", doge: "Dogecoin", bch: "Bitcoin Cash",
  xrp: "XRP Ledger", trx: "TRON", sol: "Solana",
};

export type FoundDeposit = { txid: string; coin: string; amount: number; blockTime: string | null; from: string | null; tokenAddress?: string | null };

/* ------------------------------ Esplora (TXC / ISK) ------------------------------ */

export type EsploraTx = {
  txid: string;
  vin?: Array<{ prevout?: { scriptpubkey_address?: string; value?: number } | null; is_coinbase?: boolean }>;
  vout?: Array<{ scriptpubkey?: string; scriptpubkey_type?: string; scriptpubkey_address?: string; value: number }>;
  status?: { confirmed?: boolean; block_time?: number };
};

const OMNI_MARKER = "6f6d6e69"; // "omni"

/** The transaction carries an Omni Layer message (an OP_RETURN starting with "omni"). */
export function isOmniCarrier(tx: EsploraTx): boolean {
  return (tx.vout ?? []).some((o) => (o.scriptpubkey_type === "op_return" || (o.scriptpubkey ?? "").startsWith("6a")) && (o.scriptpubkey ?? "").includes(OMNI_MARKER));
}

/** Coins this transaction paid INTO `address` from somewhere else (confirmed only). Sends from the address are not deposits. */
export function esploraDeposit(tx: EsploraTx, address: string, coin: string): FoundDeposit | null {
  if (!tx.status?.confirmed) return null;
  const vin = tx.vin ?? [];
  if (vin.some((i) => i.prevout?.scriptpubkey_address === address)) return null;
  const sats = (tx.vout ?? []).filter((o) => o.scriptpubkey_address === address).reduce((s, o) => s + (Number(o.value) || 0), 0);
  if (!(sats > 0)) return null;
  const from = vin.find((i) => i.prevout?.scriptpubkey_address)?.prevout?.scriptpubkey_address ?? null;
  return { txid: tx.txid, coin, amount: sats / 1e8, blockTime: tx.status.block_time ? new Date(tx.status.block_time * 1000).toISOString() : null, from };
}

export type OmniTx = { txid?: string; valid?: boolean; type?: string; type_int?: number; sendingaddress?: string; referenceaddress?: string; propertyid?: number; amount?: string; blocktime?: number; confirmations?: number };

/** A valid Omni "simple send" of a known token to `address` from another address. */
export function omniDeposit(t: OmniTx, address: string, tokens: Record<number, string>): FoundDeposit | null {
  if (!t.valid || !t.txid || t.referenceaddress !== address || !t.sendingaddress || t.sendingaddress === address) return null;
  if (t.type_int !== undefined && t.type_int !== 0) return null;
  const coin = t.propertyid != null ? tokens[t.propertyid] : undefined;
  const amount = Number(t.amount);
  if (!coin || !(amount > 0) || !(Number(t.confirmations ?? 1) > 0)) return null;
  return { txid: t.txid, coin, amount, blockTime: t.blocktime ? new Date(t.blocktime * 1000).toISOString() : null, from: t.sendingaddress };
}

/** Failed lookups leave history incomplete; valid receipts in the same batch can still be saved. */
export function omniDepositBatch(replies: readonly (OmniTx | Error | null)[], address: string, tokens: Record<number, string>): { rows: FoundDeposit[]; complete: boolean } {
  const rows: FoundDeposit[] = [];
  let complete = true;
  for (const reply of replies) {
    if (!reply || reply instanceof Error) { complete = false; continue; }
    const deposit = omniDeposit(reply, address, tokens);
    if (deposit) rows.push(deposit);
  }
  return { rows, complete };
}

/* ------------------------------ Alchemy (EVM) ------------------------------ */

export type AlchemyTransfer = {
  hash: string;
  from?: string;
  to?: string;
  value?: number | null;
  asset?: string | null;
  category?: string;
  rawContract?: { address?: string | null; value?: string | null; decimal?: string | null };
  metadata?: { blockTimestamp?: string };
};

/**
 * Incoming transfers of the coins Seeds lists on that network only — anyone can airdrop
 * look-alike tokens to an address, and those must never show as a deposit.
 */
export function alchemyDeposits(list: AlchemyTransfer[], address: string, known: { native: string; tokens: Record<string, { symbol: string; decimals: number }> }): FoundDeposit[] {
  const me = address.toLowerCase();
  const out: FoundDeposit[] = [];
  for (const t of list) {
    if ((t.to ?? "").toLowerCase() !== me || (t.from ?? "").toLowerCase() === me) continue;
    let coin: string | null = null, amount = 0, tokenAddress: string | null = null;
    if (t.category === "external" || t.category === "internal") {
      coin = known.native;
      amount = Number(t.value ?? 0);
    } else if (t.category === "erc20") {
      const c = (t.rawContract?.address ?? "").toLowerCase();
      const k = known.tokens[c];
      if (!k) continue;
      coin = k.symbol;
      tokenAddress = c;
      const raw = t.rawContract?.value;
      amount = raw ? Number(BigInt(raw)) / 10 ** k.decimals : Number(t.value ?? 0);
    }
    if (!coin || !(amount > 0) || !Number.isFinite(amount)) continue;
    out.push({ txid: t.hash, coin, amount, blockTime: t.metadata?.blockTimestamp ?? null, from: t.from ?? null, tokenAddress });
  }
  return out;
}

/* ------------------------------ ZeroChill explorer ------------------------------ */

/** One row of the ZeroChill explorer's address history (/api/v1/address/{address}). */
export type ZcuExplorerTx = { hash?: string; from?: string | null; to?: string | null; value?: string | null; status?: number | null; timestamp?: number | null };

/**
 * QA-0147: ZCU paid INTO `address` by someone else in a successful transaction. The pocket's
 * own sends, failed transactions and zero-value calls are never deposits.
 */
export function zcuDeposits(list: readonly ZcuExplorerTx[], address: string): FoundDeposit[] {
  const me = address.toLowerCase();
  const out: FoundDeposit[] = [];
  for (const t of list) {
    if (!t.hash || !/^0x[0-9a-f]{64}$/i.test(t.hash) || t.status !== 1) continue;
    if ((t.to ?? "").toLowerCase() !== me || (t.from ?? "").toLowerCase() === me) continue;
    if (typeof t.value !== "string" || !/^\d{1,60}$/.test(t.value)) continue;
    const amount = Number(BigInt(t.value)) / 1e18;
    if (!(amount > 0) || !Number.isFinite(amount)) continue;
    const ts = Number(t.timestamp);
    out.push({ txid: t.hash.toLowerCase(), coin: "ZCU", amount, blockTime: ts > 0 ? new Date(ts * 1000).toISOString() : null, from: t.from ?? null });
  }
  return out;
}

/* ------------------------------ balance watch ------------------------------ */

/**
 * A balance rise that wasn't Seeds' own doing: what went up, less what Seeds swaps
 * delivered in the same window. Null on the first look (no starting point yet), a
 * fall, or anything within 2% of what Seeds delivered.
 */
export function watchedDeposit(prev: number | null, now: number | null, delivered: number): number | null {
  if (prev == null || now == null || !Number.isFinite(prev) || !Number.isFinite(now)) return null;
  const rise = now - prev;
  if (!(rise > 0)) return null;
  const left = rise - Math.max(0, delivered);
  if (left <= Math.max(rise * 0.02, 1e-9)) return null;
  return left;
}

/* ------------------------------ Seeds deliveries ------------------------------ */

export type SeedsTx = Record<string, string>;

/** "Seeds swap" / "Seeds trade" / "P2P trade" / "TSD Bridge" when this transaction is one Seeds made, else null. */
export function seedsLabel(txid: string, known: SeedsTx): string | null {
  return known[txid.toLowerCase()] ?? null;
}

/** How long a member's deposit history waits before Seeds looks again. */
export const SYNC_EVERY_MS = 2 * 60_000;
/** Most history pages read on the first look (25 transactions each on Esplora, 100 on Alchemy). */
export const FIRST_PAGES = 8;
/** Audit ZD1: a ZCU pocket's first read keeps paging to its oldest deposit (40 pages = 1,000 transactions). */
export const ZCU_FIRST_PAGES = 40;

/**
 * QA-0012 address poisoning: a deposit whose sender looks like an address the member sent to
 * (same first 4 and last 4 characters after any 0x, case-insensitive) but isn't it. Scammers send
 * dust from such lookalikes hoping the member copies the wrong address from their history.
 */
export function lookalikeOf(from: string | null | undefined, sentTo: readonly string[]): string | null {
  if (!from) return null;
  const norm = (a: string) => a.trim().replace(/^0x/i, "").toLowerCase();
  const f = norm(from);
  if (f.length < 12) return null;
  for (const raw of sentTo) {
    const t = norm(raw);
    if (t.length < 12 || t === f) continue;
    if (t.slice(0, 4) === f.slice(0, 4) && t.slice(-4) === f.slice(-4)) return raw;
  }
  return null;
}

/** AP2: a lookalike address shown in a warning is cut to first 6 and last 4 so it can't be copied whole. */
export function shortAddr(a: string): string {
  const t = a.trim();
  return t.length <= 12 ? t : `${t.slice(0, 6)}…${t.slice(-4)}`;
}

/** Deposits worth a Telegram note: not Seeds' own deliveries, not first-time history backfill, and seen in the last day (QA 4650402c). */
export const DEPOSIT_ALERT_MAX_AGE_MS = 24 * 3600_000;
/** Alert-only dust filter. Never use this to hide history or decide spendable balances.
 * Stablecoins have a known unit scale; native coins must not share this cutoff.
 * Bobby (Dec 24, 2026): silence stablecoin deposits below ten cents.
 */
export const STABLE_DEPOSIT_ALERT_MIN = 0.1;
/** Amounts are compared in whole 1e-8 units, never as floating-point dollars (SEEDS-001). */
const UNITS = 1e8;
const toUnits = (n: number) => Math.round(n * UNITS);
/**
 * How much a balance rose, exact to 8 decimals. 10.10 - 10.00 is 0.09999999999999964 in floating
 * point; in units it is exactly ten cents.
 */
export function balanceRise(prior: number, now: number): number {
  return (toUnits(now) - toUnits(prior)) / UNITS;
}
export function quietDepositDust(coin: string, amount: number | string): boolean {
  if (!["USDC", "USDT", "TSD"].includes(coin.toUpperCase())) return false;
  const n = Number(amount);
  return Number.isFinite(n) && n >= 0 && toUnits(n) < toUnits(STABLE_DEPOSIT_ALERT_MIN);
}

export function depositsToAlert<T extends { network: string; coin: string; amount: number | string; from_seeds: string | null; block_time: string | null; source: string }>(
  rows: T[], backfilledBefore: Record<string, boolean>, nowMs: number,
): T[] {
  return rows.filter((r) => {
    if (r.from_seeds) return false;
    if (quietDepositDust(r.coin, r.amount)) return false;
    const key = r.network === "txc-omni" ? "txc" : r.network;
    if (r.source === "chain" && !backfilledBefore[key]) return false;
    if (r.block_time && nowMs - Date.parse(r.block_time) > DEPOSIT_ALERT_MAX_AGE_MS) return false;
    return true;
  });
}
