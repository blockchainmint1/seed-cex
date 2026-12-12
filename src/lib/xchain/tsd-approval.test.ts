import { describe, expect, test } from "bun:test";
import { observedTsdNextStage, tsdApprovalMeta, tsdStepNeedsAuthorization } from "./tsd-approval";

describe("TSD owner approval", () => {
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
  test("an already-signed USDC payment can be monitored but not signed again", () => {
    expect(tsdStepNeedsAuthorization({ ...r, direction: "sell", stage: "minting", usdc_txid: "recorded" })).toBe(false);
  });
  test("already-sent child and bridge payouts remain monitorable", () => {
    expect(tsdStepNeedsAuthorization({ ...r, stage: "swap_sent" })).toBe(false);
    expect(tsdStepNeedsAuthorization({ ...r, stage: "bridging" })).toBe(false);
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