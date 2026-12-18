import { describe, expect, test } from "bun:test";
import {
  ERC20_TRANSFER_TOPIC, P2P_MIRROR_CUSHION_BPS, P2P_MIRROR_KIND, P2P_MIRROR_OPEN,
  mirrorApprovalProblem, mirrorAvailableUsdc, mirrorBridgePayoutUnits, mirrorDeliveryAllowed,
  mirrorHoldsTerminal, mirrorMemberActionProblem, mirrorOfferProblem, mirrorPayoutProblem, mirrorReserveAmount, mirrorTsdInput, mirrorWaitError,
} from "./p2p-mirror";
import { BRIDGE_USDC_CONTRACT } from "./xchain/tsd-route";

const seller = `0x${"12".repeat(20)}`;
const txc = "Tseller";

describe("P2P USDC mirror terms", () => {
  test("only a TSD sell ad can mirror, and the delivery gate is closed before review", () => {
    expect(mirrorOfferProblem({ side: "sell", asset: "TSD", mirrorUsdc: true })).toBeNull();
    expect(mirrorOfferProblem({ side: "buy", asset: "TSD", mirrorUsdc: true })).toMatch(/Only a TSD sell/);
    expect(mirrorOfferProblem({ side: "sell", asset: "USDC", mirrorUsdc: true })).toMatch(/Only a TSD sell/);
    expect(P2P_MIRROR_OPEN).toBe(false);
    expect(mirrorDeliveryAllowed({ side: "sell", offerAsset: "TSD", deliveryAsset: "USDC", mirrorUsdc: true })).toBe(false);
    expect(mirrorDeliveryAllowed({ side: "sell", offerAsset: "TSD", deliveryAsset: "TSD", mirrorUsdc: true })).toBe(true);
  });

  test("one 3% TSD cushion covers the exact USDC payout and ordinary swap caps are not inputs", () => {
    expect(P2P_MIRROR_CUSHION_BPS).toBe(300);
    expect(mirrorReserveAmount(100)).toBe(103);
    expect(mirrorReserveAmount(0.01)).toBe(0.02);
    expect(mirrorTsdInput(100, 100)).toBe(101.02);
    expect(mirrorTsdInput(100, 0)).toBe(100);
    expect(mirrorTsdInput(100, 300)).toBeGreaterThan(mirrorReserveAmount(100));
    expect(mirrorAvailableUsdc(103)).toBe(100);
  });

  test("approval binds exact output, maximum TSD and both pockets", () => {
    const base = { reserveAmount: 103, txcAddress: txc, evmAddress: seller };
    const meta = { mirror_kind: P2P_MIRROR_KIND, reserve_asset: "TSD", reserve_amount: "103.00", txc_address: txc, evm_address: seller };
    expect(mirrorApprovalProblem({ ...base, meta })).toBeNull();
    expect(mirrorApprovalProblem({ ...base, meta: { ...meta, reserve_amount: "104" } })).toMatch(/maximum TSD/);
    expect(mirrorApprovalProblem({ ...base, meta: { ...meta, mirror_kind: "other" } })).toMatch(/maximum TSD/);
    expect(mirrorApprovalProblem({ ...base, meta: null })).toMatch(/maximum TSD/);
  });

  test("a stall keeps the original reservation and forbids substitutes", () => {
    expect(mirrorHoldsTerminal("p2p_mirror", "failed")).toBe(true);
    expect(mirrorHoldsTerminal("p2p_mirror", "refunded")).toBe(true);
    expect(mirrorHoldsTerminal("p2p_mirror", "done")).toBe(false);
    expect(mirrorHoldsTerminal("standalone", "failed")).toBe(false);
    expect(mirrorWaitError("Bridge still confirming.")).toMatch(/stays in place/);
    expect(mirrorWaitError(null)).toMatch(/no TSD substitute or second payment/);
    expect(mirrorMemberActionProblem("p2p_mirror")).toMatch(/P2P trade page/);
    expect(mirrorMemberActionProblem("standalone")).toBeNull();
  });
});

describe("bridge payout proof", () => {
  const log = (to: string, units: bigint, contract = BRIDGE_USDC_CONTRACT) => ({
    address: contract,
    topics: [ERC20_TRANSFER_TOPIC, `0x${"00".repeat(32)}`, `0x${to.slice(2).padStart(64, "0")}`],
    data: `0x${units.toString(16).padStart(64, "0")}`,
  });

  test("counts only real Ethereum USDC transferred to the seller", () => {
    const logs = [log(seller, 40n), log(`0x${"34".repeat(20)}`, 999n), log(seller, 60n), log(seller, 500n, `0x${"56".repeat(20)}`)];
    expect(mirrorBridgePayoutUnits(logs, seller)).toBe(100n);
    expect(mirrorBridgePayoutUnits(logs, "bad")).toBe(0n);
  });

  test("requires a successful receipt and at least the buyer's exact amount", () => {
    expect(mirrorPayoutProblem({ receiptStatus: "0x1", paidUnits: 100_000_000n, buyerUsdc: 100 })).toBeNull();
    expect(mirrorPayoutProblem({ receiptStatus: "0x0", paidUnits: 100_000_000n, buyerUsdc: 100 })).toMatch(/not confirmed/);
    expect(mirrorPayoutProblem({ receiptStatus: "0x1", paidUnits: 99_999_999n, buyerUsdc: 100 })).toMatch(/does not cover/);
  });
});
