import { expect, test } from "bun:test";
import { tsdCoinHolds, tsdHeldForAsset, tsdHeldSpendProblem, tsdNetworkHoldProblem, tsdUnknownNetworkHoldProblem, tsdEvmAsset, tsdFinalPaymentFailure, TSD_USDC_ASSET, type TsdHoldRoute } from "./tsd-holds";
const r: TsdHoldRoute = { id:"route",direction:"buy",coin:"BTC",coin_asset:"BTC.BTC",stage:"reserved",amount_in:350,shown_usdc:350,usdc_amount:null,tsd_txid:null,usdc_txid:null,swap_send_id:null,input_final_at:null,usdc_final_at:null,child_final_at:null,bridge_out_txid:null,fee_eth_hold:0.001,fee_txc_hold:0.01 };
test("hold only the swap's coins and fee budget; unrelated coins remain available", () => {
  expect(tsdHeldForAsset([r],"TSD")).toBe(350);
  expect(tsdHeldForAsset([r],TSD_USDC_ASSET)).toBe(0);
  expect(tsdHeldForAsset([r],"ETH.ETH")).toBe(0.001);
  expect(tsdHeldForAsset([r],"TXC")).toBe(0.01);
  expect(tsdHeldForAsset([r],"BTC.BTC")).toBe(0);
  expect(tsdHeldForAsset([r],"BASE.USDC-OTHER")).toBe(0);
});
test("used approval and an uncertain signed payment do not release promised input", () => {
  expect(tsdHeldForAsset([{...r,stage:"sending_tsd",tsd_txid:"signed"}],"TSD")).toBe(350);
  expect(tsdHeldForAsset([{...r,stage:"failed",tsd_txid:"signed"}],"TSD")).toBe(350);
  expect(tsdCoinHolds({...r,stage:"failed"})).toEqual([]);
});
test("confirmed input frees only input coins, leaving the next payment held", () => {
  const paid = {...r,stage:"swapping",tsd_txid:"signed",input_final_at:"confirmed",usdc_amount:349};
  expect(tsdHeldForAsset([paid],"TSD")).toBe(0);
  expect(tsdHeldForAsset([paid],TSD_USDC_ASSET)).toBe(349);
  expect(tsdHeldForAsset([paid],"TXC")).toBe(0);
});
test("only the owning route can omit its own hold; other routes stay protected", () => {
  expect(tsdHeldForAsset([r,{...r,id:"other",amount_in:25}],"TSD","route")).toBe(25);
});
test("a 350-TSD promise leaves exactly 150 of a 500-TSD balance spendable", () => {
  expect(tsdHeldSpendProblem(500,350,150)).toBeNull();
  expect(tsdHeldSpendProblem(500,350,150.00000001)).not.toBeNull();
  expect(tsdHeldSpendProblem(null,350,1)).not.toBeNull();
  expect(tsdHeldSpendProblem(null,0,1)).toBeNull();
});
test("a direct USDC sell holds its input once, not twice", () => {
  const sell={...r,direction:"sell",coin:"USDC",coin_asset:TSD_USDC_ASSET};
  expect(tsdHeldForAsset([sell],TSD_USDC_ASSET)).toBe(350);
});
test("null, empty and omitted held-network balances all refuse; Base is unrelated", () => {
  const arrived={...r,usdc_amount:350};
  for (const balances of [null,[],[{network:"base",balance:1000}]]) expect(tsdNetworkHoldProblem([arrived],TSD_USDC_ASSET,balances,"ethereum",1)).not.toBeNull();
  const base=tsdEvmAsset("base","USDC","0x833589fcd6edb6e08f4c7c32d4f71b54bda02913")!;
  expect(tsdNetworkHoldProblem([r],base,[{network:"base",balance:1000}],"base",1000)).toBeNull();
});
test("SH1: an unnamed EVM network fails closed when any matching asset is held", () => {
  const arrived={...r,usdc_amount:350}, eth={asset:TSD_USDC_ASSET,network:"ethereum"};
  expect(tsdUnknownNetworkHoldProblem([arrived],[eth],null,1)).toMatch(/Could not check/);
  expect(tsdUnknownNetworkHoldProblem([arrived],[{asset:"BASE.USDC-OTHER",network:"base"}],null,1)).toBeNull();
  expect(tsdUnknownNetworkHoldProblem([arrived],[eth],[{network:"base",balance:1000}],1)).toMatch(/Could not check/);
  expect(tsdUnknownNetworkHoldProblem([arrived],[eth],[{network:"ethereum",balance:1000}],1)).toBeNull();
  expect(tsdUnknownNetworkHoldProblem([arrived],[eth],null,1,"route")).toBeNull();
});
test("gas is checked separately and the outgoing fee cannot consume another route's ETH", () => {
  expect(tsdHeldSpendProblem(0.003,0.001,0.002)).toBeNull();
  expect(tsdHeldSpendProblem(0.003,0.001,0.002000000000000001)).not.toBeNull();
  expect(tsdHeldSpendProblem(0.02,0.01,0.01)).toBeNull();
  expect(tsdHeldSpendProblem(0.02,0.01,0.01000001)).not.toBeNull();
});
test("permission evidence without a parent backlink survives a failed label", () => {
  const crash={...r,stage:"failed",child_has_artifacts:true,child_usdc_amount:350};
  expect(tsdHeldForAsset([crash],TSD_USDC_ASSET)).toBe(350);
  expect(tsdHeldForAsset([crash],"TSD")).toBe(350);
});
test("a terminal label alone does not prove signed child funds are free", () => {
  expect(tsdHeldForAsset([{...r,stage:"done",child_has_artifacts:true,child_usdc_amount:350}],TSD_USDC_ASSET)).toBe(350);
  expect(tsdCoinHolds({...r,stage:"done",child_final_at:"confirmed"})).toEqual([]);
  expect(tsdCoinHolds({...r,stage:"kept_usdc",child_has_artifacts:true,child_outcome_final:true})).toEqual([]);
});
test("OP1: a provably unsigned failed child releases every parent hold, and only after its parent closes", () => {
  const closed={...r,stage:"kept_usdc",swap_send_id:"child",child_artifact_free_failed:true,child_has_artifacts:false,usdc_amount:349};
  expect(tsdCoinHolds(closed)).toEqual([]);
  expect(tsdCoinHolds({...closed,stage:"failed",direction:"sell"})).toEqual([]);
  expect(tsdHeldForAsset([{...closed,stage:"swap_sent"}],TSD_USDC_ASSET)).toBe(349);
  expect(tsdCoinHolds({...closed,child_artifact_free_failed:false}).length).toBeGreaterThan(0);
});
test("after a native Ethereum sell is confirmed, hold only its remaining USDC-transfer fee phase", () => {
  const sell={...r,direction:"sell",coin:"ETH",coin_asset:"ETH.ETH",amount_in:1,shown_usdc:350,fee_eth_hold:0.005,input_final_at:"confirmed"};
  expect(tsdHeldForAsset([sell],"ETH.ETH")).toBe(0.002);
  expect(tsdHeldForAsset([{...sell,usdc_final_at:"confirmed"}],"ETH.ETH")).toBe(0);
});
test("decimal sums do not mistake the exact remainder for an overrun", () => {
  expect(tsdHeldForAsset([{...r,amount_in:0.1},{...r,id:"two",amount_in:0.2}],"TSD")).toBe(0.3);
  expect(tsdHeldSpendProblem(0.3,0.2,0.1)).toBeNull();
});
test("quoted future USDC does not freeze existing USDC before the bridge pays", () => {
  expect(tsdHeldForAsset([r],TSD_USDC_ASSET)).toBe(0);
  expect(tsdHeldForAsset([{...r,usdc_amount:349}],TSD_USDC_ASSET)).toBe(349);
});
test("a failed receipt needs positive confirmations before any finality is recorded", () => {
  for (const confirmations of [null,undefined,-1,0]) expect(tsdFinalPaymentFailure(false,confirmations)).toBe(false);
  expect(tsdFinalPaymentFailure(false,1)).toBe(true);
  expect(tsdFinalPaymentFailure(true,1)).toBe(false);
});