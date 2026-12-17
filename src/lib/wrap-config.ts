/**
 * Historical TEXITcoin wrap desk types. All three assets are retired.
 * Never use these records to offer new wraps or deposits; native coins use
 * their own networks. Stored order history remains unchanged.
 */

export type WrapAssetDef = {
  /** Native asset the user actually holds, e.g. BTC. */
  baseSymbol: string;
  /** Tradable wrapped asset on TEXITcoin/Omni, e.g. wBTC. */
  wrappedSymbol: string;
  name: string;
  decimals: number;
  /** Omni property id of the wrapped asset on TEXITcoin. */
  omniPropertyId: number;
  /** Human note on where the native coin sits while wrapped. */
  custodyNote: string;
  /** Block explorer for the *native* chain, address view. */
  nativeExplorer: string;
  /** Confirmations the issuer waits for before minting. */
  confirmations: number;
  /** Smallest wrap the desk accepts, in native units. */
  minAmount: number;
  /** Address format hint for the native-chain payout/refund field. */
  addressHint: string;
};

/** All former TEXITcoin wrapped assets are retired. History remains readable. */
export const WRAP_ASSETS: WrapAssetDef[] = [];

export function getWrapAsset(baseSymbol: string): WrapAssetDef {
  const found = WRAP_ASSETS.find(
    (a) => a.baseSymbol.toLowerCase() === baseSymbol.toLowerCase(),
  );
  if (!found) throw new Error(`TEXITcoin wraps are retired; no wrap or unwrap is available for ${baseSymbol}`);
  return found;
}

export const WRAP_BASE_SYMBOLS = WRAP_ASSETS.map((a) => a.baseSymbol) as [
  string,
  ...string[],
];

export type WrapDirection = "wrap" | "unwrap";

export type WrapStatus =
  | "created"
  | "awaiting_deposit"
  | "deposit_detected"
  | "deposit_confirmed"
  | "processing"
  | "complete"
  | "failed"
  | "expired";

export const WRAP_STATUS_LABELS: Record<WrapStatus, string> = {
  created: "Created",
  awaiting_deposit: "Awaiting deposit",
  deposit_detected: "Deposit seen",
  deposit_confirmed: "Deposit confirmed",
  processing: "Issuing",
  complete: "Complete",
  failed: "Failed",
  expired: "Expired",
};

export function isTerminalWrapStatus(status: WrapStatus): boolean {
  return status === "complete" || status === "failed" || status === "expired";
}
