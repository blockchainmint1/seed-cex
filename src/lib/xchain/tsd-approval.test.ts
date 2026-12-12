import { describe, expect, test } from "bun:test";
import { approvedTsdLegOutput, canReviseTsdRoute, observedTsdNextStage, tsdApprovalMeta, tsdRevisionMeta, tsdStepNeedsAuthorization } from "./tsd-approval";

describe("TSD owner approval", () => {
  test("historical swaps cannot offer an unusable revised-price action", () => {
    const r = { approval_origin: "standalone", authorized_at: "approved", fresh_out: 50, revision_approval_id: null };
    expect(canReviseTsdRoute(r)).toBe(true);
    expect(canReviseTsdRoute({ ...r, approval_origin: "legacy" })).toBe(false);
    expect(canReviseTsdRoute({ ...r, authorized_at: null })).toBe(false);
    expect(canReviseTsdRoute({ ...r, revision_approval_id: "requested" })).toBe(false);
  });
  test("binds the complete route, exact amount, own pockets, accepted price and fee ceiling", () => {
    expect(tsdApprovalMeta({ direction: "buy", coin: "BTC", coin_asset: "BTC.BTC", amount_in: 350,
      shown_usdc: 350, shown_out: 0.0076, bridge_fee_bps: 0,
      txc_address: "txc-pocket", evm_address: "evm-pocket", coin_address: "btc-pocket" })).toEqual({
      route_kind: "tsd_route", direction: "buy", coin: "BTC", coin_asset: "BTC.BTC", amount_in: 350,
      shown_usdc: 350, shown_out: 0.0076, bridge_fee_bps: 0,
      txc_address: "txc-pocket", evm_address: "evm-pocket", coin_address: "btc-pocket",
    });
  });
  const r = { direction: "buy", stage: "reserved", tsd_txid: null, usdc_txid: null };
  for (const stage of ["reserved", "swapping", "gas_pending", "sending_tsd", "minting"]) {
    test(`${stage} cannot make a new payment without durable approval`, () => {
      expect(tsdStepNeedsAuthorization({ ...r, stage })).toBe(true);
    });
  }
  test("an already-signed TSD payment can be monitored but not signed again", () => {
    expect(tsdStepNeedsAuthorization({ ...r, stage: "sending_tsd", tsd_txid: "recorded" })).toBe(false);
  });
  test("an already-sent Seeds gas top-up can be monitored while later payments stay gated", () => {
    expect(tsdStepNeedsAuthorization({ ...r, stage: "gas_pending", gas_txid: "recorded" })).toBe(false);
    expect(tsdStepNeedsAuthorization({ ...r, stage: "gas_pending", gas_txid: null })).toBe(true);
  });
  test("an already-signed USDC payment can be monitored but not signed again", () => {
    expect(tsdStepNeedsAuthorization({ ...r, direction: "sell", stage: "minting", usdc_txid: "recorded" })).toBe(false);
  });
  test("already-sent child and bridge payouts remain monitorable", () => {
    expect(tsdStepNeedsAuthorization({ ...r, stage: "swap_sent" })).toBe(false);
    expect(tsdStepNeedsAuthorization({ ...r, stage: "bridging" })).toBe(false);
  });
  test("a revised price is separate immutable consent tied to the original route", () => {
    const original = { direction: "buy", coin: "BTC", coin_asset: "BTC.BTC", amount_in: 350,
      shown_usdc: 346.5, shown_out: 0.0076, bridge_fee_bps: 100,
      txc_address: "txc-pocket", evm_address: "evm-pocket", coin_address: "btc-pocket" };
    expect(tsdRevisionMeta({ id: "route-1", approved_fresh_out: 0.0072, original })).toEqual({
      route_kind: "tsd_route_revision", route_id: "route-1", revision: 1, fresh_out: 0.0072,
      revision_target: "swapping", original: tsdApprovalMeta(original),
    });
  });
  test("the next leg uses a revised price only after it is recorded as approved", () => {
    const r = { direction: "buy", amount_in: 350, shown_usdc: 346.5, shown_out: 0.0076, approved_fresh_out: null as number | null };
    expect(approvedTsdLegOutput(r, 340)).toBeCloseTo((0.0076 * 340) / 346.5);
    expect(approvedTsdLegOutput({ ...r, approved_fresh_out: 0.0072 }, 340)).toBe(0.0072);
    expect(approvedTsdLegOutput({ ...r, direction: "sell" }, 350)).toBe(346.5);
  });
  test("a historical buy records its bridge payout but stops before the coin payment", () => {
    expect(observedTsdNextStage(null, "swapping")).toBe("needs_ok");
    expect(observedTsdNextStage("authorized", "swapping")).toBe("swapping");
  });
  test("a historical sell records its USDC payout but stops before the bridge payment", () => {
    expect(observedTsdNextStage(null, "minting")).toBe("needs_ok");
    expect(observedTsdNextStage("authorized", "minting")).toBe("minting");
  });
});