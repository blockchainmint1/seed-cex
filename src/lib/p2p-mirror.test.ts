import { describe, expect, test } from "bun:test";
import {
  ERC20_TRANSFER_TOPIC, P2P_MIRROR_CUSHION_BPS, P2P_MIRROR_KIND, p2pMirrorOpen,
  mirrorApprovalProblem, mirrorAvailableUsdc, mirrorBridgePayoutUnits, mirrorDeliveryAllowed,
  mirrorHoldsTerminal, mirrorMemberActionProblem, mirrorOfferProblem, mirrorPayoutProblem, mirrorReserveAmount, mirrorTsdInput, mirrorWaitError,
} from "./p2p-mirror";
import { BRIDGE_USDC_CONTRACT } from "./xchain/tsd-route";
import { pathStatesForFile } from "@/lib/paths/use-states.test";
pathStatesForFile("open");

const seller = `0x${"12".repeat(20)}`;
const txc = "Tseller";

describe("P2P USDC mirror terms", () => {
  test("only a TSD sell ad can mirror; the delivery gate is open (Dec 25 2026)", () => {
    expect(mirrorOfferProblem({ side: "sell", asset: "TSD", mirrorUsdc: true })).toBeNull();
    expect(mirrorOfferProblem({ side: "buy", asset: "TSD", mirrorUsdc: true })).toMatch(/Only a TSD sell/);
    expect(mirrorOfferProblem({ side: "sell", asset: "USDC", mirrorUsdc: true })).toMatch(/Only a TSD sell/);
    expect(p2pMirrorOpen()).toBe(true);
    expect(mirrorDeliveryAllowed({ side: "sell", offerAsset: "TSD", deliveryAsset: "USDC", mirrorUsdc: true })).toBe(true);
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

describe("supervised restart after a bridge refund (audit MR1)", () => {
  const refund = "cd".repeat(32);
  const good = {
    tradeStatus: "paid", routeStage: "bridging", tsdTxid: "ef".repeat(32), deliveryTxid: null, approvalTxid: null,
    bridgeRefunded: true, refundTxid: refund,
    transfer: { found: true, confirmations: 1, valid: true, to: "Tseller", propertyId: 39, amount: 2020.21 },
    sellerTxc: "Tseller", tsdPropertyId: 39,
  };
  test("a confirmed valid TSD refund back to the seller's own pocket allows one restart", async () => {
    const { mirrorRetryProblem } = await import("./p2p-mirror");
    expect(mirrorRetryProblem(good)).toBeNull();
  });
  test("everything else keeps waiting", async () => {
    const { mirrorRetryProblem } = await import("./p2p-mirror");
    expect(mirrorRetryProblem({ ...good, tradeStatus: "released" })).toMatch(/already finished/);
    expect(mirrorRetryProblem({ ...good, approvalTxid: `0x${"11".repeat(32)}` })).toMatch(/never replaced/);
    expect(mirrorRetryProblem({ ...good, deliveryTxid: `0x${"11".repeat(32)}` })).toMatch(/never replaced/);
    expect(mirrorRetryProblem({ ...good, routeStage: "swapping" })).toMatch(/not waiting on TSD Bridge/);
    expect(mirrorRetryProblem({ ...good, tsdTxid: null })).toMatch(/not waiting on TSD Bridge/);
    expect(mirrorRetryProblem({ ...good, bridgeRefunded: false })).toMatch(/has not reported a refund/);
    expect(mirrorRetryProblem({ ...good, refundTxid: `0x${"cd".repeat(32)}` })).toMatch(/has not reported a refund/);
    expect(mirrorRetryProblem({ ...good, refundTxid: good.tsdTxid })).toMatch(/own TSD payment/);
    expect(mirrorRetryProblem({ ...good, transfer: null })).toMatch(/could not find/);
    expect(mirrorRetryProblem({ ...good, transfer: { ...good.transfer, found: null } })).toMatch(/could not find/);
    expect(mirrorRetryProblem({ ...good, transfer: { ...good.transfer, confirmations: 0 } })).toMatch(/not confirmed/);
    expect(mirrorRetryProblem({ ...good, transfer: { ...good.transfer, valid: false } })).toMatch(/not confirmed/);
    expect(mirrorRetryProblem({ ...good, transfer: { ...good.transfer, propertyId: 31 } })).toMatch(/not a TSD transfer/);
    expect(mirrorRetryProblem({ ...good, transfer: { ...good.transfer, amount: 0 } })).toMatch(/not a TSD transfer/);
    expect(mirrorRetryProblem({ ...good, transfer: { ...good.transfer, to: "Tsomeoneelse" } })).toMatch(/seller's own pocket/);
  });
  test("MR5: a short refund lowers what a restart may send, for good", async () => {
    const { mirrorRetryCeiling } = await import("./p2p-mirror");
    expect(mirrorRetryCeiling(2060, 0, 2020.21, 2020.21)).toBe(2060);
    expect(mirrorRetryCeiling(2060, 0, 2020.21, 1990.21)).toBe(2030);
    expect(mirrorRetryCeiling(2060, 30, 2020.21, 2005.21)).toBe(2015);
    // A refund larger than what was sent never raises the ceiling.
    expect(mirrorRetryCeiling(2060, 0, 2020.21, 2500)).toBe(2060);
    expect(mirrorRetryCeiling(2060, 0, 2020.21, 0)).toBe(0);
    expect(mirrorRetryCeiling(2060, 2100, 2020.21, 2020.21)).toBe(0);
    expect(mirrorRetryCeiling(2060, 0, 2020.21, Number.NaN)).toBe(0);
  });
  test("the team is alerted when a hold starts or changes, not on every check", async () => {
    const { mirrorHoldAlertDue, mirrorWaitError } = await import("./p2p-mirror");
    const held = mirrorWaitError("TSD Bridge returned the TSD.");
    expect(mirrorHoldAlertDue(null, held)).toBe(true);
    expect(mirrorHoldAlertDue(held, held)).toBe(false);
    expect(mirrorHoldAlertDue(held, mirrorWaitError("Something else."))).toBe(true);
  });
});

describe("P2P USDC payout: early access, and open trades always finish (second audit round)", () => {
  test("the switch has three stages; in early access both the buyer and the seller must be in the group", async () => {
    const { p2pMirrorOpenTo, p2pMirrorStage, p2pMirrorOpen } = await import("./p2p-mirror");
    const { withPathStates } = await import("./paths/state");
    const both = { buyerEarlyAccess: true, sellerEarlyAccess: true };
    for (const [state, stage] of [["off", "review"], ["testers", "testers"], ["open", "open"]] as const) {
      withPathStates({ p2p_mirror: state }, () => {
        expect(p2pMirrorStage()).toBe(stage);
        expect(p2pMirrorOpen()).toBe(state === "open");
        expect(p2pMirrorOpenTo(both)).toBe(state !== "off");
        expect(p2pMirrorOpenTo({ buyerEarlyAccess: true, sellerEarlyAccess: false })).toBe(state === "open");
        expect(p2pMirrorOpenTo({ buyerEarlyAccess: false, sellerEarlyAccess: true })).toBe(state === "open");
        expect(p2pMirrorOpenTo({ buyerEarlyAccess: false, sellerEarlyAccess: false })).toBe(state === "open");
      });
    }
  });
  test("taking a listing as USDC needs the caller's own answer; without one only 'open to every member' counts", async () => {
    const { mirrorDeliveryAllowed } = await import("./p2p-mirror");
    const { withPathStates } = await import("./paths/state");
    const ask = { side: "sell" as const, offerAsset: "TSD" as const, deliveryAsset: "USDC" as const, mirrorUsdc: true };
    withPathStates({ p2p_mirror: "testers" }, () => {
      expect(mirrorDeliveryAllowed(ask)).toBe(false);
      expect(mirrorDeliveryAllowed({ ...ask, open: true })).toBe(true);
      expect(mirrorDeliveryAllowed({ ...ask, open: false })).toBe(false);
      // The listing itself must still offer it, whoever asks.
      expect(mirrorDeliveryAllowed({ ...ask, open: true, mirrorUsdc: false })).toBe(false);
      expect(mirrorDeliveryAllowed({ ...ask, deliveryAsset: "TSD" })).toBe(true);
    });
    // Only a TSD sell listing with the option on, and only as USDC, whatever the switch says.
    withPathStates({ p2p_mirror: "open" }, () => {
      expect(mirrorDeliveryAllowed(ask)).toBe(true);
      expect(mirrorDeliveryAllowed({ ...ask, mirrorUsdc: false })).toBe(false);
      expect(mirrorDeliveryAllowed({ ...ask, side: "buy" })).toBe(false);
      expect(mirrorDeliveryAllowed({ ...ask, offerAsset: "TXC" })).toBe(false);
      expect(mirrorDeliveryAllowed({ ...ask, offerAsset: "TXC", mirrorUsdc: false })).toBe(false);
      expect(mirrorDeliveryAllowed({ ...ask, deliveryAsset: "BTC" as never })).toBe(false);
    });
    withPathStates({ p2p_mirror: "off" }, () => expect(mirrorDeliveryAllowed({ ...ask, open: false })).toBe(false));
  });
  test("a restart after a bridge refund does not depend on the switch: an open trade finishes", async () => {
    const { mirrorRetryProblem } = await import("./p2p-mirror");
    const { withPathStates } = await import("./paths/state");
    const waiting = {
      tradeStatus: "paid", routeStage: "bridging", tsdTxid: "ef".repeat(32), deliveryTxid: null, approvalTxid: null,
      bridgeRefunded: true, refundTxid: "ab".repeat(32),
      transfer: { found: true, confirmations: 1, valid: true, to: "Tseller", propertyId: 39, amount: 2020.21 },
      sellerTxc: "Tseller", tsdPropertyId: 39,
    };
    for (const state of ["off", "testers", "open"] as const) withPathStates({ p2p_mirror: state }, () => expect(mirrorRetryProblem(waiting)).toBeNull());
  });
  test("release, the conversion and the restart never ask the switch; opening a trade asks it for both sides", async () => {
    const { readFileSync } = await import("node:fs");
    const release = readFileSync("src/lib/p2p.server.ts", "utf8"), conversion = readFileSync("src/lib/p2p-mirror.server.ts", "utf8");
    for (const src of [release, conversion]) {
      expect(src).not.toMatch(/p2pMirrorOpen|P2P_MIRROR_PAUSED|pathOpen\(|p2pMirrorStage/);
    }
    // The conversion's own stop is still there: TSD Bridge paused means the buyer waits.
    expect(conversion).toContain('if (!settings.live) throw new Error("TSD Bridge is paused. The buyer keeps waiting for USDC.");');
    const open = readFileSync("src/lib/p2p.functions.ts", "utf8");
    expect(open).toContain('pathOpenToAll("p2p_mirror", [buyerId, sellerId])');
    expect(open).toContain("mirrorUsdc: o.mirror_usdc, open: mirrorOpen");
    const list = readFileSync("src/lib/p2p-offers.server.ts", "utf8");
    expect(list).toContain('p2pMirrorOpenTo({ buyerEarlyAccess: viewer?.earlyAccess === true, sellerEarlyAccess: mirrorSellers?.has(o.seller_id) === true }, mirrorStage)');
    // The public feed and the public seller page pass no viewer, so they show USDC payout only when it is open to everyone.
    expect(readFileSync("src/lib/p2p-public.server.ts", "utf8")).toContain("await marketOffers(filters)");
  });
  test("the seller's page says who can see the USDC version", async () => {
    const { mirrorWording } = await import("./p2p-mirror");
    expect(mirrorWording("open", false)).toEqual({ note: "", formNote: "" });
    expect(mirrorWording("testers", true).note).toMatch(/only early-access buyers see it/);
    expect(mirrorWording("testers", false).note).toMatch(/not open to buyers yet/);
    expect(mirrorWording("review", true).formNote).toMatch(/Preview setup only/);
  });
});
