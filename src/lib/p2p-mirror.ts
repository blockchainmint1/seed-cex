/**
 * P2P USDC mirror sales (pure, tested; no I/O).
 *
 * A Pro seller's TSD ad may also be shown as USDC. The buyer's USDC amount is
 * fixed; the seller reserves TSD plus a cushion and approves one exact payout.
 * Ordinary swap limits do not apply to this dedicated P2P route.
 */
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { BRIDGE_USDC_CONTRACT } from "@/lib/xchain/tsd-route";
import type { P2pAsset } from "./p2p-config";

/** Closed until independent review and a funded test. Never enabled by browser input. */
export const P2P_MIRROR_OPEN = false;
export const P2P_MIRROR_CUSHION_BPS = 300;
export const P2P_MIRROR_KIND = "usdc_from_tsd";
export const P2P_MIRROR_PAUSED = "USDC mirror sales are waiting for independent review and a small funded test. No trade or payment was opened.";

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

export function mirrorDeliveryAllowed(p: { side: "sell" | "buy"; offerAsset: P2pAsset; deliveryAsset: P2pAsset; mirrorUsdc: boolean }): boolean {
  if (p.deliveryAsset === p.offerAsset) return true;
  return P2P_MIRROR_OPEN && mirrorOfferProblem({ side: p.side, asset: p.offerAsset, mirrorUsdc: p.mirrorUsdc }) === null && p.deliveryAsset === "USDC";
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
