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
  expect(nativeBtcMarketProblem(false, "review")).toContain("real Bitcoin");
  expect(retiredMarketProblem(getPair("ETH_TSD"))).toContain("no longer exists");
  expect(nativeBtcMarketProblem(false, "open")).toBeNull();
});
test("the BTC / TSD book has an early-access stage: only early-access accounts may place orders in it", async () => {
  const { withPathStates } = await import("@/lib/paths/state");
  const { nativeBtcMarketStage } = await import("@/lib/chains");
  expect(nativeBtcMarketProblem(true, "testers")).toBeNull();
  expect(nativeBtcMarketProblem(false, "testers")).toMatch(/early-access accounts only.*Nothing was placed/);
  // Being in the group opens nothing while the book is off.
  expect(nativeBtcMarketProblem(true, "review")).toMatch(/paused/);
  withPathStates({ btc_market: "testers" }, () => {
    expect(nativeBtcMarketStage()).toBe("testers");
    expect(retiredMarketProblem(getPair("BTC_TSD"))).toMatch(/early-access accounts only/);
    expect(retiredMarketProblem(getPair("BTC_TSD"), true)).toBeNull();
    // Early access never revives a coin that no longer exists.
    expect(retiredMarketProblem(getPair("ETH_TSD"), true)).toContain("no longer exists");
  });
  withPathStates({ btc_market: "off" }, () => expect(retiredMarketProblem(getPair("BTC_TSD"), true)).toMatch(/paused/));
});
test("a market switch stops a matched trade before its first payment only", async () => {
  const { legGateProblem } = await import("@/lib/chains");
  const paused = nativeBtcMarketProblem(false, "review");
  expect(legGateProblem({ firstSentAt: null, problem: paused })).toBe(paused);
  // One side's coins are already on the way: the other side's payment still goes out.
  expect(legGateProblem({ firstSentAt: "2026-12-25T10:00:00Z", problem: paused })).toBeNull();
  expect(legGateProblem({ firstSentAt: null, problem: null })).toBeNull();
  const { readFileSync } = await import("node:fs");
  const leg = readFileSync("src/lib/pocket-send/trade.server.ts", "utf8");
  expect(leg).toContain('pathOpenToAll("btc_market", parties)');
  expect(leg).toContain("legGateProblem({ firstSentAt: t.first_sent_at, problem: nativeBtcMarketProblem(bothAllowed) })");
  // A retired coin is never let through by that rule.
  expect(leg).toContain('if (pairDef.baseLeg !== "btc" && pairDef.quoteLeg !== "btc") marketProblem = retiredMarketProblem(pairDef);');
  // Placing an order and reaching the book both ask for the member placing it.
  for (const f of ["src/lib/order-approval/order-approval.server.ts", "src/lib/trading.server.ts"]) {
    const src = readFileSync(f, "utf8");
    expect(src).toMatch(/pair === "BTC_TSD" \? await \(await import\("@\/lib\/paths\/access\.server"\)\)\.isEarlyAccess\(userId\) : false/);
    expect(src).toMatch(/retiredMarketProblem\(getPair\(pair\), earlyAccess\)/);
  }
});
test("Bitcoin must have two blocks before the other side pays, and both sides must confirm", () => {
  expect(confirmationsNeeded("btc")).toBe(2);
  const check = (depth: number) => sentLegState({ kind: "utxo", found: true, confirmations: depth, rejected: false, ageMs: 0 }, confirmationsNeeded("btc"));
  const legs = (depth: number) => [{ leg: "btc", sent: true, state: check(depth) }, { leg: "tsd", sent: false, state: null }];
  expect(nextSettleStep(legs(1))).toEqual({ action: "wait" });
  expect(nextSettleStep(legs(2))).toEqual({ action: "send_second" });
  expect(nextSettleStep([{ leg: "btc", sent: true, state: "confirmed" }, { leg: "tsd", sent: true, state: "waiting" }])).toEqual({ action: "wait" });
});
