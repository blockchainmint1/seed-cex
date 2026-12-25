import type { EvmBridgeNetwork } from "@/lib/bridge";

/** Circle member admission and signing. Bobby, Dec 25 2026: open to all members. Set both to false to fall back to the tester-only opening below. */
export const EVM_BRIDGE_EXECUTION_OPEN = true;
export const EVM_BRIDGE_SIGNING_OPEN = true;
/** All-member LI.FI candidate: requires independent clearance and funded tests before publication. */
export const LIFI_EXECUTION_OPEN = true;
/** Tester-only Circle opening. Flip to true only after the auditor clears this exact candidate. */
export const CIRCLE_TESTER_OPEN = true;
/** Retain the independently cleared tester opening if the member opening is paused. */
export const LIFI_TESTER_OPEN = true;
export const LIFI_TESTER_ONLY = "LI.FI transfers aren't open to all members right now. No coins were sent.";
export const CIRCLE_TESTER_ONLY = "Circle transfers aren't open to all members right now. No coins were sent.";
export const LIFI_EXECUTION_PAUSED = "LI.FI transfers are built but remain paused for independent review and small funded tests. Price previews remain available.";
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

type Gates = { memberOpen: boolean; signingOpen: boolean; testerOpen: boolean; lifiOpen: boolean; lifiTesterOpen?: boolean };
const LIVE_GATES: Gates = { memberOpen: EVM_BRIDGE_EXECUTION_OPEN, signingOpen: EVM_BRIDGE_SIGNING_OPEN, testerOpen: CIRCLE_TESTER_OPEN, lifiOpen: LIFI_EXECUTION_OPEN, lifiTesterOpen: LIFI_TESTER_OPEN };

/** Who may start a bridge: LI.FI only when its own switch is on; Circle for everyone, or testers only under the tester opening. */
export function bridgeAdmissionProblem(provider: "circle" | "lifi", tester: boolean, g: Gates = LIVE_GATES): string | null {
  if (provider === "lifi") {
    if (g.lifiOpen) return null;
    if (!g.lifiTesterOpen) return LIFI_EXECUTION_PAUSED;
    return tester ? null : LIFI_TESTER_ONLY;
  }
  if (g.memberOpen) return null;
  if (!g.testerOpen) return EVM_BRIDGE_PAUSED;
  return tester ? null : CIRCLE_TESTER_ONLY;
}

/** Who may sign: reset/approve/burn need a current tester under the tester opening; the destination mint of an admitted Circle row is never refused for a later role change, so a burned coin is never stranded. */
export function bridgeSigningProblem(provider: string, kind: EvmBridgeTransactionKind, tester: boolean, g: Gates = LIVE_GATES): string | null {
  const paused = "Bridge signing is paused. Existing payments will still be tracked; no new transaction was signed.";
  if (provider !== "circle") {
    if (g.lifiOpen) return null;
    if (!g.lifiTesterOpen) return paused;
    // LI.FI has no Seeds-signed destination step; only reset/approve/origin are signed, each needing a current tester.
    return tester ? null : LIFI_TESTER_ONLY;
  }
  if (g.signingOpen) return null;
  if (!g.testerOpen) return paused;
  return kind === "destination" || tester ? null : CIRCLE_TESTER_ONLY;
}

/** CO1: a member who lost the tester role before any burn can never sign it, so the row ends instead of waiting at ready with holds. A paused switch is not role loss and returns null. */
export function bridgeRoleLossProblem(provider: string, tester: boolean, g: Gates = LIVE_GATES): string | null {
  const problem = bridgeSigningProblem(provider, "origin", tester, g);
  return problem === CIRCLE_TESTER_ONLY || problem === LIFI_TESTER_ONLY ? problem : null;
}

/** Short form of the approved terms hash shown on Swap and in the Telegram approval so both can be matched. */
export const shortTermsHash = (hash: string) => `${hash.slice(0, 8)}…${hash.slice(-8)}`;
