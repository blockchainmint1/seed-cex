/**
 * Pure rules for the /admin/accounts table. Search, sort and paging run in the
 * database (admin_accounts_page) so only the rows on screen leave the server;
 * TSD balances are read only for those rows.
 */
export type AccountSortKey = "displayName" | "createdAt" | "hasVault" | "activeAuthorizations" | "authorizedCap" | "openOrders" | "trades" | "tradedQuoteValue" | "lastActivity";
export const SORT_KEYS: readonly AccountSortKey[] = ["displayName", "createdAt", "hasVault", "activeAuthorizations", "authorizedCap", "openOrders", "trades", "tradedQuoteValue", "lastActivity"];
export const PAGE_SIZES = [25, 50, 100] as const;
/**
 * The page opens on join date, newest first: the database picks those rows first and
 * only totals up the page. Activity sorts (Value, Trades…) total every member first.
 */
export const DEFAULT_SORT: { key: AccountSortKey; dir: "asc" | "desc" } = { key: "createdAt", dir: "desc" };
/** Matches called off before anything moved. They never traded, so no count or value includes them (same as the public tape). */
export const CALLED_OFF_TRADE_STATUSES = ["timed_out", "refunded"] as const;
/** The same list as a PostgREST `not.in` filter value. */
export const CALLED_OFF_FILTER = `(${CALLED_OFF_TRADE_STATUSES.join(",")})`;
/** A broken link (no address can be worked out from its keys) is retried once a day, not every 5 minutes. */
export const LINK_ADDRESS_RETRY_MS = 24 * 60 * 60 * 1000;

/** Whether a trade counts in "trades" and "traded value" figures. */
export function countsAsTraded(status: string): boolean {
  return !(CALLED_OFF_TRADE_STATUSES as readonly string[]).includes(status);
}
/** Most TSD balances one request may read: the biggest page. */
export const MAX_TSD_READS = 100;

/** Display-only TSD ordering for the loaded page; unreadable/unlinked balances stay last. */
export function sortPageByTsd<T extends { userId: string; linked: boolean }>(rows: readonly T[], balances: Record<string, number | null> | undefined, dir: "asc" | "desc"): T[] {
  const value = (r: T) => {
    const n = r.linked ? balances?.[r.userId] : null;
    return typeof n === "number" && Number.isFinite(n) ? n : null;
  };
  return [...rows].sort((a, b) => {
    const av = value(a), bv = value(b);
    if (av === null) return bv === null ? 0 : 1;
    if (bv === null) return -1;
    return dir === "asc" ? av - bv : bv - av;
  });
}
/** Shortest text that also searches addresses (shorter would match nearly every address of a coin). */
export const MIN_ADDRESS_SEARCH = 6;
/** Most members one address search may hand to the page query. */
export const MAX_ADDRESS_HITS = 200;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isSortKey(k: unknown): k is AccountSortKey {
  return typeof k === "string" && (SORT_KEYS as readonly string[]).includes(k);
}

/** Numbers and dates start biggest/newest first; names start A→Z. */
export function defaultDir(k: AccountSortKey): "asc" | "desc" {
  return k === "displayName" ? "asc" : "desc";
}

/** Rows per page: one of PAGE_SIZES, anything else falls back to the smallest. */
export function pageSize(n: unknown): number {
  return (PAGE_SIZES as readonly number[]).includes(n as number) ? (n as number) : PAGE_SIZES[0];
}

/** The lowercase start of an address to look up, or null when the text can't be (part of) an address. */
export function addressSearchTerm(q: string): string | null {
  const s = q.trim().toLowerCase();
  return s.length >= MIN_ADDRESS_SEARCH && s.length <= 120 && /^[a-z0-9]+$/.test(s) ? s : null;
}

/** Page numbers from the total and the offset the server actually used (it snaps back past the end). */
export function pageInfo(total: number, offset: number, size: number, shown: number): { page: number; pages: number; from: number; to: number } {
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Math.max(0, Math.floor(offset / size)), pages - 1);
  return { page, pages, from: shown ? offset + 1 : 0, to: offset + shown };
}

/** Member ids whose TSD may be read in one request: valid ids only, no repeats, at most one page. */
export function tsdReadIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.filter((i): i is string => typeof i === "string" && UUID.test(i)))].slice(0, MAX_TSD_READS);
}

/** Client-side paging for smaller admin tables: clamp so a shrinking search never leaves you on an empty page. */
export function pageOf<T>(rows: T[], page: number, size: number): { rows: T[]; page: number; pages: number; from: number; to: number } {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const p = Math.min(Math.max(0, Math.floor(page)), pages - 1);
  const slice = rows.slice(p * size, p * size + size);
  return { rows: slice, page: p, pages, from: slice.length ? p * size + 1 : 0, to: p * size + slice.length };
}

/** Trade states that are still in progress (admin overview "Open trades"). */
export const OPEN_TRADE_STATUSES = ["matched", "maker_funded", "taker_funded", "both_funded", "disputed"] as const;

/**
 * SEEDS-007: admin overview totals from every trade, never from the "recent trades" list.
 * Called-off matches (timed out / refunded) never traded, so they are left out of the traded
 * counts and value; that is the one intended difference from a raw row count. Unlike the public
 * tape, a trade counts here from the moment it is matched, not from its first payment.
 */
export type TradeTotalRow = { status: string; price: number | string; amount: number | string; created_at: string };
export function tradeTotals(rows: TradeTotalRow[], sinceIso: string) {
  let openTrades = 0, tradesAll = 0, trades24h = 0, valueAll = 0, value24h = 0;
  for (const t of rows) {
    if ((OPEN_TRADE_STATUSES as readonly string[]).includes(t.status)) openTrades++;
    if (!countsAsTraded(t.status)) continue;
    const v = Number(t.price) * Number(t.amount);
    tradesAll++; valueAll += v;
    if (Date.parse(t.created_at) >= Date.parse(sinceIso)) { trades24h++; value24h += v; }
  }
  return { openTrades, tradesAll, trades24h, tradedQuoteValueAll: valueAll, tradedQuoteValue24h: value24h };
}

/** The same totals from the database's own count (admin_trade_totals, migration 0287): one read over every trade. */
export function totalsFromDatabase(r: { open_trades: number | string; trades_all: number | string; trades_24h: number | string; traded_quote_value_all: number | string; traded_quote_value_24h: number | string }): ReturnType<typeof tradeTotals> {
  return {
    openTrades: Number(r.open_trades), tradesAll: Number(r.trades_all), trades24h: Number(r.trades_24h),
    tradedQuoteValueAll: Number(r.traded_quote_value_all), tradedQuoteValue24h: Number(r.traded_quote_value_24h),
  };
}

/** A failed read must never look like zero activity: name what failed and stop. */
export function overviewReadProblem(reads: Record<string, { error: unknown } | null>): string | null {
  const failed = Object.entries(reads).filter(([, r]) => r == null || r.error).map(([name]) => name);
  return failed.length ? `Couldn't read ${failed.join(", ")}. The overview is unavailable, not zero.` : null;
}
