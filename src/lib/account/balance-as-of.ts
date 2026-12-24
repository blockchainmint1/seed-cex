/**
 * Audit BL1 (pure, tested): which balances on screen are an older copy, and from when.
 * The server sets `asOf` only when the copy it returned was past its fresh time, so a
 * current balance never gets a note.
 */
export type AsOfEntry = { symbol: string; online?: boolean; asOf?: number | null } | null | undefined;
export type StaleBalances = { at: number; symbols: string[] };

export function staleBalances(entries: ReadonlyArray<AsOfEntry>): StaleBalances | null {
  const symbols: string[] = [];
  let at: number | null = null;
  for (const e of entries) {
    // An offline row shows "—", not a number, so there is nothing to date.
    if (!e || e.online === false) continue;
    const t = e.asOf;
    if (typeof t !== "number" || !Number.isFinite(t) || t <= 0) continue;
    if (!symbols.includes(e.symbol)) symbols.push(e.symbol);
    at = at == null ? t : Math.min(at, t);
  }
  return at == null ? null : { at, symbols };
}

/** "TXC", "TXC and TSD", "TXC, TSD and 3 more". */
export function staleSymbolsText(symbols: ReadonlyArray<string>): string {
  if (symbols.length <= 1) return symbols[0] ?? "";
  if (symbols.length === 2) return `${symbols[0]} and ${symbols[1]}`;
  if (symbols.length === 3) return `${symbols[0]}, ${symbols[1]} and ${symbols[2]}`;
  return `${symbols[0]}, ${symbols[1]} and ${symbols.length - 2} more`;
}
