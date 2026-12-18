import { expect, test } from "bun:test";
import { capacityAddress, capacityHeldForAsset, type CapacityHoldRow } from "./capacity";
import { tsdCapacityExpectations, type TsdCapacityRoute } from "./xchain/tsd-capacity";
import { TSD_USDC_ASSET } from "./xchain/tsd-holds";

const row = (over: Partial<CapacityHoldRow> = {}): CapacityHoldRow => ({
  id: crypto.randomUUID(), user_id: "member", owner_kind: "swap_send", owner_id: "one", phase: "input",
  asset: "TSD", source_address: "pocket", amount: 60, released_at: null, ...over,
});

test("two 60-unit sends cannot both claim 100, but the exact remainder is available", () => {
  const rows = [row()];
  expect(capacityHeldForAsset(rows, "TSD") + 60 > 100).toBe(true);
  rows.push(row({ owner_id: "two", amount: 40 }));
  expect(capacityHeldForAsset(rows, "TSD")).toBe(100);
});

test("canonical asset, source, route and operation exclusions are explicit", () => {
  const usdc = "ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48";
  const rows = [row({ asset: usdc, source_address: "0xABCDEF", amount: 25, owner_kind: "tsd_route", owner_id: "route" })];
  expect(capacityHeldForAsset(rows, usdc.toLowerCase(), { address: "0xabcdef" })).toBe(25);
  expect(capacityHeldForAsset(rows, usdc, { exceptRouteId: "route" })).toBe(0);
  expect(capacityHeldForAsset(rows, usdc, { exceptOwner: { kind: "tsd_route", id: "other" } })).toBe(25);
  expect(capacityAddress("0xABCDEF")).toBe("0xabcdef");
  expect(capacityAddress("txcCaseSensitive")).toBe("txcCaseSensitive");
});

test("route expectations keep principal and fee phases separate, then hand off observed USDC", () => {
  const route: TsdCapacityRoute = {
    id: "route", direction: "buy", coin: "BTC", coin_asset: "BTC.BTC", stage: "reserved", amount_in: 350,
    shown_usdc: 350, usdc_amount: null, tsd_txid: null, usdc_txid: null, swap_send_id: null,
    input_final_at: null, usdc_final_at: null, child_final_at: null, bridge_out_txid: null,
    fee_eth_hold: 0.001, fee_txc_hold: 0.01, txc_address: "txc", evm_address: "0xABC", coin_address: "btc",
  };
  expect(tsdCapacityExpectations(route)).toEqual([
    { phase: "input", asset: "TSD", source_address: "txc", amount: 350 },
    { phase: "fee_eth", asset: "ETH.ETH", source_address: "0xabc", amount: 0.001 },
    { phase: "fee_txc", asset: "TXC", source_address: "txc", amount: 0.01 },
  ]);
  expect(tsdCapacityExpectations({ ...route, input_final_at: "confirmed", usdc_amount: 349 })).toContainEqual(
    { phase: "usdc", asset: TSD_USDC_ASSET, source_address: "0xabc", amount: 349 },
  );
});

test("a mirrored P2P route never double-counts the trade's TSD reservation", () => {
  const route: TsdCapacityRoute = {
    id: "mirror", direction: "buy", coin: "USDC", coin_asset: TSD_USDC_ASSET, stage: "reserved", amount_in: 101.02,
    shown_usdc: 100, usdc_amount: null, tsd_txid: null, usdc_txid: null, swap_send_id: null,
    input_final_at: null, usdc_final_at: null, child_final_at: null, bridge_out_txid: null,
    fee_eth_hold: 0, fee_txc_hold: 0.01, txc_address: "txc", evm_address: "0xABC", coin_address: "0xABC",
    approval_origin: "p2p_mirror",
  };
  expect(tsdCapacityExpectations(route)).toEqual([
    { phase: "fee_txc", asset: "TXC", source_address: "txc", amount: 0.01 },
  ]);
});

test("a native-ETH sell keeps principal and gas in distinct phases", () => {
  const route: TsdCapacityRoute = {
    id: "eth-sell", direction: "sell", coin: "ETH", coin_asset: "ETH.ETH", stage: "reserved", amount_in: 2,
    shown_usdc: 4000, usdc_amount: 4000, tsd_txid: null, usdc_txid: null, swap_send_id: null,
    input_final_at: null, usdc_final_at: null, child_final_at: null, bridge_out_txid: null,
    fee_eth_hold: 0.003, fee_txc_hold: 0, txc_address: "txc", evm_address: "0xABC", coin_address: "0xABC",
  };
  expect(tsdCapacityExpectations(route)).toEqual(expect.arrayContaining([
    { phase: "input", asset: "ETH.ETH", source_address: "0xabc", amount: 2 },
    { phase: "fee_eth", asset: "ETH.ETH", source_address: "0xabc", amount: 0.003 },
  ]));
  expect(tsdCapacityExpectations(route).filter(h => h.phase === "input")).toHaveLength(1);
});
