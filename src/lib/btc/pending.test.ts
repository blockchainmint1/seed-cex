import { expect, test } from "bun:test";
import { confirmationsNeeded, nextSettleStep, sentLegState } from "@/lib/settle/confirm-rules";
import { CHAINS, getPair, retiredLegProblem, retiredMarketProblem, nativeBtcMarketProblem } from "@/lib/chains";
import { POCKET_SPECS } from "@/lib/pockets/coins";
import { WRAP_ASSETS, getWrapAsset } from "@/lib/wrap-config";
import { pathStatesForFile } from "@/lib/paths/use-states.test";
pathStatesForFile("open");

test("all three TEXITcoin wraps are unavailable, without retiring unrelated Ethereum assets", () => {
  for (const id of ["wbtc", "weth", "wltc"]) expect(retiredLegProblem(id)).not.toBeNull();
  expect(retiredLegProblem("btc")).toBeNull();
  expect(CHAINS.find((c) => c.id === "txc")!.assets.map((a) => a.symbol)).toEqual(["TXC", "TSD"]);
  expect(POCKET_SPECS.TXC.covers).toEqual(["TXC", "TSD"]);
  expect(WRAP_ASSETS).toEqual([]);
  for (const coin of ["BTC", "ETH", "LTC"]) expect(() => getWrapAsset(coin)).toThrow(/retired/);
});
test("the BTC / TSD book is open (Dec 25 2026) and can be paused again; ETH's retired book stays paused", () => {
  expect(getPair("BTC_TSD").baseLeg).toBe("btc");
  expect(retiredMarketProblem(getPair("BTC_TSD"))).toBeNull();
  expect(nativeBtcMarketProblem("review")).toContain("real Bitcoin");
  expect(retiredMarketProblem(getPair("ETH_TSD"))).toContain("no longer exists");
  expect(nativeBtcMarketProblem("open")).toBeNull();
});
test("Bitcoin must have two blocks before the other side pays, and both sides must confirm", () => {
  expect(confirmationsNeeded("btc")).toBe(2);
  const check = (depth: number) => sentLegState({ kind: "utxo", found: true, confirmations: depth, rejected: false, ageMs: 0 }, confirmationsNeeded("btc"));
  const legs = (depth: number) => [{ leg: "btc", sent: true, state: check(depth) }, { leg: "tsd", sent: false, state: null }];
  expect(nextSettleStep(legs(1))).toEqual({ action: "wait" });
  expect(nextSettleStep(legs(2))).toEqual({ action: "send_second" });
  expect(nextSettleStep([{ leg: "btc", sent: true, state: "confirmed" }, { leg: "tsd", sent: true, state: "waiting" }])).toEqual({ action: "wait" });
});
