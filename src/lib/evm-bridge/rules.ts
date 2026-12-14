import type { EvmBridgeNetwork } from "@/lib/bridge";

/** Deliberately closed until independent review and owner-funded transfers pass. */
export const EVM_BRIDGE_EXECUTION_OPEN = false;
export const EVM_BRIDGE_SIGNING_OPEN = false;
export const LIFI_EXECUTION_OPEN = false;
export const LIFI_EXECUTION_PAUSED = "LI.FI execution remains disabled until its exact Across deposit can be matched to the destination fill event. Price previews remain available.";
export const EVM_BRIDGE_PAUSED = "Circle and LI.FI transfers are built but remain paused for independent review and small funded tests. No coins were sent.";
export const EVM_BRIDGE_REQUOTE_TOLERANCE_BPS = 100;
export const EVM_BRIDGE_MAX_SLIPPAGE_BPS = 100;
export const EVM_BRIDGE_LOST_TX_MINUTES = 20;
export const EVM_BRIDGE_FINAL_CONFIRMATIONS: Record<EvmBridgeNetwork, number> = { ethereum: 12, base: 60 };

export const EVM_BRIDGE_CHAIN_ID: Record<EvmBridgeNetwork, number> = { ethereum: 1, base: 8453 };
export const EVM_BRIDGE_NATIVE_ASSET: Record<EvmBridgeNetwork, string> = { ethereum: "ETH.ETH", base: "BASE.ETH" };
export const EVM_BRIDGE_USDC_ASSET: Record<EvmBridgeNetwork, string> = {
  ethereum: "ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48",
  base: "BASE.USDC-0X833589FCD6EDB6E08F4C7C32D4F71B54BDA02913",
};

export const EVM_BRIDGE_OPEN_STATUSES = ["initializing", "awaiting_approval", "approved", "ready", "origin_sent", "attesting", "destination_ready", "destination_sent", "tracking", "needs_review"] as const;
export const EVM_BRIDGE_TERMINAL_STATUSES = ["done", "failed", "declined", "expired", "cancelled"] as const;
export type EvmBridgeStatus = typeof EVM_BRIDGE_OPEN_STATUSES[number] | typeof EVM_BRIDGE_TERMINAL_STATUSES[number];
export const isEvmBridgeTerminal = (status: string) => (EVM_BRIDGE_TERMINAL_STATUSES as readonly string[]).includes(status);

export function requoteAllowed(shownMinimum: bigint, freshMinimum: bigint): boolean {
  return shownMinimum > 0n && freshMinimum > 0n
    && freshMinimum * 10_000n >= shownMinimum * BigInt(10_000 - EVM_BRIDGE_REQUOTE_TOLERANCE_BPS);
}

export function nextBridgeAttemptDelayMs(attemptCount: number): number {
  return Math.min(300_000, 5_000 * 2 ** Math.min(Math.max(0, attemptCount), 6));
}

export type EvmBridgeTransactionKind = "reset" | "approve" | "origin" | "destination";
export const EVM_BRIDGE_TRANSACTION_KINDS: readonly EvmBridgeTransactionKind[] = ["reset", "approve", "origin", "destination"];

export const EVM_BRIDGE_STATUS_LABEL: Record<EvmBridgeStatus, string> = {
  initializing: "Preparing your approval",
  awaiting_approval: "Waiting for your approval",
  approved: "Approved — preparing",
  ready: "Preparing the first payment",
  origin_sent: "First payment sent",
  attesting: "Waiting for Circle’s attestation",
  destination_ready: "Preparing the destination mint",
  destination_sent: "Destination mint sent",
  tracking: "Waiting for the destination payout",
  needs_review: "Needs a team check",
  done: "Delivered",
  failed: "Stopped",
  declined: "Declined",
  expired: "Not approved in time",
  cancelled: "Cancelled",
};
