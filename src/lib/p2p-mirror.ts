/**
 * P2P USDC mirror sales (pure, tested; no I/O).
 *
 * A Pro seller's TSD ad may also be shown as USDC. The buyer's USDC amount is
 * fixed; the seller reserves TSD plus a cushion and approves one exact payout.
 * Ordinary swap limits do not apply to this dedicated P2P route.
 */
import { keccak_256 } from "@noble/hashes/sha3.js";
import { pathOpen, pathStage } from "@/lib/paths/state";
import { bytesToHex } from "@noble/hashes/utils.js";
import { BRIDGE_USDC_CONTRACT } from "@/lib/xchain/tsd-route";
import type { P2pAsset } from "./p2p-config";

/**
 * The owner's "p2p_mirror" switch (Admin → Trading → Paths): off, early-access accounts only, or every member.
 * Never enabled by browser input. It had no independent review and no funded test when the early-access stage was
 * added (Dec 25 2026, second audit round).
 *
 * The switch decides who may OPEN a USDC-payout trade. It never stops a trade that is already open: the buyer may
 * already have paid, and the conversion at release is the only way that buyer gets coins. To stop conversions
 * themselves there is the TSD Bridge pause.
 */
export type P2pMirrorStage = "review" | "testers" | "open";
export const p2pMirrorStage = (): P2pMirrorStage => pathStage("p2p_mirror");
/** Open to every member: what a public list may show. */
export const p2pMirrorOpen = (): boolean => pathOpen("p2p_mirror");
/** May these two open a USDC-payout trade together? In the early-access stage both the buyer and the seller must be in the group. */
export function p2pMirrorOpenTo(p: { buyerEarlyAccess: boolean; sellerEarlyAccess: boolean }, stage: P2pMirrorStage = p2pMirrorStage()): boolean {
  return stage === "open" || (stage === "testers" && p.buyerEarlyAccess && p.sellerEarlyAccess);
}
/** What a seller's own page says about the USDC version of a listing. The server decides who may open such a trade. */
export function mirrorWording(stage: P2pMirrorStage, earlyAccess: boolean): { note: string; formNote: string } {
  if (stage === "open") return { note: "", formNote: "" };
  if (stage === "testers" && earlyAccess) return { note: " · early access: only early-access buyers see it", formNote: " Early access: only buyers in the early-access group can see and take the USDC version for now." };
  return { note: " · not open to buyers yet", formNote: " Preview setup only: buyers can't take the USDC version until Seeds opens it." };
}
export const P2P_MIRROR_CUSHION_BPS = 300;
export const P2P_MIRROR_KIND = "usdc_from_tsd";
export const P2P_MIRROR_PAUSED = "USDC payout on this listing isn't open to your account yet. No trade or payment was opened.";

const centsUp = (n: number) => Math.ceil((n - 1e-9) * 100) / 100;
const centsDown = (n: number) => Math.floor((n + 1e-9) * 100) / 100;

/** Maximum TSD reserved for the fixed USDC payout. Unused cushion stays with the seller. */
export function mirrorReserveAmount(usdc: number): number {
  if (!(usdc > 0) || !Number.isFinite(usdc)) return 0;
  return centsUp(usdc * (1 + P2P_MIRROR_CUSHION_BPS / 10_000));
}

/** Exact TSD input needed at the current bridge fee, rounded up so the buyer is not shortchanged. */
export function mirrorTsdInput(usdc: number, feeBps: number): number {
  if (!(usdc > 0) || !Number.isFinite(usdc) || !Number.isInteger(feeBps) || feeBps < 0 || feeBps >= 10_000) return 0;
  return centsUp((usdc * 10_000) / (10_000 - feeBps));
}

/** TSD-backed USDC range uses the same pot, discounted by the cushion; never a second reservation. */
export function mirrorAvailableUsdc(freeTsd: number): number {
  return Number.isFinite(freeTsd) && freeTsd > 0 ? centsDown(freeTsd / (1 + P2P_MIRROR_CUSHION_BPS / 10_000)) : 0;
}

export function mirrorOfferProblem(p: { side: "sell" | "buy"; asset: P2pAsset; mirrorUsdc: boolean }): string | null {
  if (!p.mirrorUsdc) return null;
  if (p.side !== "sell" || p.asset !== "TSD") return "Only a TSD sell listing can also offer USDC.";
  return null;
}

/** `open`: the switch allows this buyer and this seller (p2pMirrorOpenTo). Left out, only "open to every member" counts. */
export function mirrorDeliveryAllowed(p: { side: "sell" | "buy"; offerAsset: P2pAsset; deliveryAsset: P2pAsset; mirrorUsdc: boolean; open?: boolean }): boolean {
  if (p.deliveryAsset === p.offerAsset) return true;
  // The seller must have chosen it on this very listing: a TSD sell listing with the USDC option on.
  // (Before the second audit round a listing without the option passed this check; the path was off, so it was never reachable.)
  return (p.open ?? p2pMirrorOpen()) && p.mirrorUsdc === true && p.side === "sell" && p.offerAsset === "TSD" && p.deliveryAsset === "USDC";
}

export function isMirrorTrade(t: { asset: string; reserve_asset?: string | null }): boolean {
  return t.asset === "USDC" && t.reserve_asset === "TSD";
}

/** Extra terms bound into the ordinary exact-USDC P2P release approval. */
export function mirrorApprovalMeta(p: { reserveAmount: number; txcAddress: string; evmAddress: string }) {
  return {
    mirror_kind: P2P_MIRROR_KIND,
    reserve_asset: "TSD",
    reserve_amount: p.reserveAmount.toFixed(2),
    txc_address: p.txcAddress,
    evm_address: p.evmAddress.toLowerCase(),
  };
}

export function mirrorApprovalProblem(p: {
  meta: unknown;
  reserveAmount: number;
  txcAddress: string;
  evmAddress: string;
}): string | null {
  const m = p.meta && typeof p.meta === "object" ? p.meta as Record<string, unknown> : {};
  const want = mirrorApprovalMeta(p);
  const matches = m["mirror_kind"] === want.mirror_kind
    && m["reserve_asset"] === want.reserve_asset
    && Number(m["reserve_amount"]) === p.reserveAmount
    && m["txc_address"] === p.txcAddress
    && typeof m["evm_address"] === "string" && m["evm_address"].toLowerCase() === want.evm_address;
  return matches ? null : "The approval does not match the mirrored sale's maximum TSD spend and pockets. Nothing was sent.";
}

/** Only a confirmed final USDC delivery may close a mirror route; every other terminal outcome holds. */
export function mirrorHoldsTerminal(origin: string, stage: string): boolean {
  return origin === "p2p_mirror" && ["failed", "refunded", "kept_usdc"].includes(stage);
}

/** A terminal non-delivery patch becomes a held, retryable state for mirror routes only. */
export function mirrorWaitError(reason: string | null | undefined): string {
  return `USDC delivery is still pending. The buyer's TSD-backed reservation stays in place; no TSD substitute or second payment is allowed.${reason ? ` ${reason}` : ""}`.slice(0, 500);
}

/** Audit MR1: the team is told once, when a mirror route first enters (or changes) a held state. */
export function mirrorHoldAlertDue(previousError: string | null | undefined, nextError: string): boolean {
  return (previousError ?? "") !== nextError;
}

export type MirrorRefundTransfer = {
  found: boolean | null; confirmations: number | null; valid: boolean | null;
  to: string | null; propertyId: number | null; amount: number | null;
};

/**
 * Audit MR1: the one supervised way out. A fresh conversion may start only when TSD Bridge reports
 * the old order refunded and Seeds' own node shows that refund confirmed back in the seller's pocket,
 * with no buyer payment ever recorded. Everything else keeps waiting.
 */
export function mirrorRetryProblem(p: {
  tradeStatus: string;
  routeStage: string;
  tsdTxid: string | null;
  deliveryTxid: string | null;
  approvalTxid: string | null;
  bridgeRefunded: boolean;
  refundTxid: string | null;
  transfer: MirrorRefundTransfer | null;
  sellerTxc: string;
  tsdPropertyId: number;
}): string | null {
  if (!["open", "paid", "disputed"].includes(p.tradeStatus)) return "This trade is already finished. Nothing was restarted.";
  if (p.deliveryTxid || p.approvalTxid) return "A USDC payment to the buyer is already recorded for this sale. It is never replaced; nothing was restarted.";
  if (p.routeStage !== "bridging" || !p.tsdTxid) return "This conversion is not waiting on TSD Bridge with its TSD already sent. Nothing was restarted.";
  if (!p.bridgeRefunded || !p.refundTxid || !/^[0-9a-f]{64}$/.test(p.refundTxid)) return "TSD Bridge has not reported a refund for this conversion. Nothing was restarted.";
  if (p.refundTxid === p.tsdTxid) return "The refund transaction can't be the seller's own TSD payment. Nothing was restarted.";
  const t = p.transfer;
  if (!t || t.found !== true) return "Seeds' own node could not find the refund transaction yet. Nothing was restarted.";
  if (!((t.confirmations ?? 0) >= 1) || t.valid !== true) return "The refund is not confirmed as a valid TSD transfer yet. Nothing was restarted.";
  if (t.propertyId !== p.tsdPropertyId || !(Number(t.amount) > 0)) return "The refund transaction is not a TSD transfer. Nothing was restarted.";
  if (!p.sellerTxc || t.to !== p.sellerTxc) return "The refund did not go back to the seller's own pocket. Nothing was restarted.";
  return null;
}

/**
 * Audit MR5: the most TSD a restart may send. Whatever the bridge kept from this refund and from
 * every earlier one comes off the seller's approved maximum, so all attempts together never cost
 * the seller more than they approved.
 */
export function mirrorRetryCeiling(reserveAmount: number, priorShortfall: number, oldAmountIn: number, refundAmount: number): number {
  if (![reserveAmount, priorShortfall, oldAmountIn, refundAmount].every(Number.isFinite) || !(refundAmount > 0) || priorShortfall < 0) return 0;
  const short = Math.max(0, oldAmountIn - refundAmount);
  return Math.max(0, Math.round((reserveAmount - priorShortfall - short) * 1e8) / 1e8);
}

/** A mirror is controlled by its paid P2P trade, never by the generic swap stop/reprice actions. */
export function mirrorMemberActionProblem(origin: string | null | undefined): string | null {
  return origin === "p2p_mirror" ? mirrorWaitError("Use the P2P trade page to follow this delivery.") : null;
}

export const ERC20_TRANSFER_TOPIC = `0x${bytesToHex(keccak_256(new TextEncoder().encode("Transfer(address,address,uint256)")))}`;
const addressTopic = (address: string) => `0x${address.slice(2).toLowerCase().padStart(64, "0")}`;

export type MirrorTransferLog = { address: string; topics: string[]; data: string };

/** Actual native-USDC paid to the seller in the bridge receipt, in 6-decimal base units. */
export function mirrorBridgePayoutUnits(logs: MirrorTransferLog[], sellerEvm: string): bigint {
  if (!/^0x[0-9a-f]{40}$/i.test(sellerEvm)) return 0n;
  const recipient = addressTopic(sellerEvm);
  let total = 0n;
  for (const log of logs) {
    if (log.address.toLowerCase() !== BRIDGE_USDC_CONTRACT.toLowerCase()) continue;
    if (log.topics[0]?.toLowerCase() !== ERC20_TRANSFER_TOPIC) continue;
    if (log.topics[2]?.toLowerCase() !== recipient) continue;
    if (!/^0x[0-9a-f]{64}$/i.test(log.data)) continue;
    total += BigInt(log.data);
  }
  return total;
}

export function mirrorPayoutProblem(p: { receiptStatus: string | null; paidUnits: bigint; buyerUsdc: number }): string | null {
  if (p.receiptStatus !== "0x1") return "The bridge payout is not confirmed yet. The buyer keeps waiting for USDC.";
  const needed = BigInt(Math.round(p.buyerUsdc * 1e6));
  if (p.paidUnits < needed) return "The proved bridge payout does not cover the buyer's exact USDC amount. Nothing was forwarded.";
  return null;
}
