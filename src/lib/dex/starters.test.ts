import { expect, test } from "bun:test";
import { matchingStarters } from "./starters";
import { NATIVE } from "./venues";

test("BNB search preserves native BNB independently of external results", () => {
  expect(matchingStarters("bsc", "BNB")).toContainEqual({ address: NATIVE, symbol: "BNB", name: "BNB" });
});
test("BNB Chain USDT is found by ticker, Tether name and exact contract", () => {
  for (const q of ["USDT", "Tether", "0x55D398326f99059fF775485246999027B3197955"]) {
    expect(matchingStarters("bsc", q).map((c) => c.address.toLowerCase())).toContain("0x55d398326f99059ff775485246999027b3197955");
  }
});