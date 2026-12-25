import { expect, test } from "bun:test";
import { BTC_MAX_SEND_FEE, btcFeeProblem, p2pBtcBlocker } from "./p2p-btc";
import { P2P_ASSETS } from "@/lib/p2p-config";
import { LEGS, OMNI_LEG_IDS, PAIRS, getPair, retiredMarketProblem } from "@/lib/chains";
import { pocketForLeg } from "@/lib/pocket-send/rules";
import { legForCoin, legForSwapAsset } from "@/lib/set-asides";
import { feeReserveFor } from "@/lib/order-readiness";
import { pathStatesForFile } from "@/lib/paths/use-states.test";
pathStatesForFile("open");

test("P2P Bitcoin is real Bitcoin from the BTC pocket, never the wrapped token", () => {
  expect(P2P_ASSETS.BTC.leg).toBe("btc");
  expect(LEGS.btc).toMatchObject({ symbol: "BTC", kind: "btc" });
  expect(pocketForLeg("btc")).toBe("BTC");
  expect((OMNI_LEG_IDS as readonly string[]).includes("btc")).toBe(false);
});

test("BTC/TSD uses real Bitcoin and no market settles in wrapped Bitcoin", () => {
  expect(getPair("BTC_TSD").baseLeg).toBe("btc");
  for (const p of PAIRS) expect(p.baseLeg as string).not.toBe("wbtc");
});

test("Bitcoin promised to a P2P sale counts against withdrawals and swaps", () => {
  expect(legForCoin("BTC", "btc")).toBe("btc");
  expect(legForSwapAsset("BTC.BTC")).toBe("btc");
  expect(legForSwapAsset("BTC.WBTC")).toBeNull();
  expect(legForCoin("wBTC", "btc")).toBeNull();
});

test("a sale keeps the fee limit free and a send over the limit is refused", () => {
  expect(feeReserveFor("btc")).toBe(BTC_MAX_SEND_FEE);
  expect(btcFeeProblem(10_000)).toBeNull();
  expect(btcFeeProblem(10_001)).toMatch(/above Seeds' limit/);
  expect(btcFeeProblem(0)).toMatch(/Nothing was sent/);
  expect(btcFeeProblem(Number.NaN)).toMatch(/Nothing was sent/);
});

test("launch (Dec 25 2026): every member can sell Bitcoin on P2P; the testers stage still refuses members", () => {
  expect(p2pBtcBlocker(false)).toBeNull();
  expect(p2pBtcBlocker(true)).toBeNull();
  expect(p2pBtcBlocker(false, "testers")).toMatch(/isn't open to all members/);
  expect(p2pBtcBlocker(true, "testers")).toBeNull();
});

test("the BTC / TSD book settles in real Bitcoin and is open; only the retired ETH book is paused", () => {
  expect(getPair("BTC_TSD").baseLeg).toBe("btc");
  for (const p of PAIRS) if (p.id !== "ETH_TSD") expect(retiredMarketProblem(p)).toBeNull();
  expect(retiredMarketProblem(getPair("ETH_TSD"))).toMatch(/no longer exists/);
});
