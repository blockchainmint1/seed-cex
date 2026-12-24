/** Pure rules for the TXC display balance's node fallback (audit BL1, tested). */

/** Whole-coin total of a coin list, rounded to 8 places so float noise never shows. */
export function coinTotal(coins: ReadonlyArray<{ amount: number }>): number {
  const units = coins.reduce((sum, c) => sum + Math.round(c.amount * 1e8), 0);
  return units / 1e8;
}

/** The explorer answer is used when it is online; otherwise the node is asked, one scan at a time. */
export function txcBalanceSource(explorer: { online: boolean } | null, scanRunning: boolean): "explorer" | "node" | "unavailable" {
  if (explorer?.online) return "explorer";
  return scanRunning ? "unavailable" : "node";
}

/**
 * Audit TF1: the node runs one full coin scan at a time for the whole deployment, not one
 * per server instance. The shared lease answer decides; `null` means there was no database
 * to ask, so this instance's own flag is the only guard left.
 */
export function nodeScanAllowed(lease: boolean | null, instanceBusy: boolean): boolean {
  if (lease === false) return false;
  return !instanceBusy;
}
