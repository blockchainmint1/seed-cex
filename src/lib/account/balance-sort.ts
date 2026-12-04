export type BalanceSortColumn = "coin" | "balance" | "inTrades" | "available" | "value";
export type BalanceSort = { column: BalanceSortColumn; direction: "asc" | "desc" };
export type BalanceSortValues = {
  coin: string;
  balance: number | null;
  inTrades: number | null;
  available: number | null;
  value: number | null;
};

export function nextBalanceSort(current: BalanceSort | null, column: BalanceSortColumn): BalanceSort {
  return { column, direction: current?.column === column ? (current.direction === "asc" ? "desc" : "asc") : column === "coin" ? "asc" : "desc" };
}

/** Sort the complete filtered list before pagination; unavailable amounts stay last. */
export function sortBalances<T>(rows: readonly T[], sort: BalanceSort | null, values: (row: T) => BalanceSortValues): T[] {
  if (!sort) return [...rows];
  return rows.map((row, index) => ({ row, index, value: values(row)[sort.column] })).sort((a, b) => {
    const av = typeof a.value === "number" && !Number.isFinite(a.value) ? null : a.value;
    const bv = typeof b.value === "number" && !Number.isFinite(b.value) ? null : b.value;
    if (av == null) return bv == null ? a.index - b.index : 1;
    if (bv == null) return -1;
    const comparison = typeof av === "string" && typeof bv === "string" ? av.localeCompare(bv, "en", { sensitivity: "base", numeric: true }) : Number(av) - Number(bv);
    return (sort.direction === "asc" ? comparison : -comparison) || a.index - b.index;
  }).map(({ row }) => row);
}