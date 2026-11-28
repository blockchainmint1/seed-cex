import { expect, test } from "bun:test";
import { paidOut } from "./paid-out";

test("a buy records what was paid out, not the quote (QA-0023)", () => {
  const outs = [{ memo: "OUT:ABC", coins: [{ asset: "XRP.XRP", amount: "1053395900" }] }];
  expect(paidOut(outs, "XRP.XRP")).toBe(10.533959);
});
test("ignores refunds and other assets", () => {
  expect(paidOut([{ memo: "REFUND:ABC", coins: [{ asset: "SOL.SOL", amount: "13982307" }] }], "SOL.SOL")).toBeNull();
  expect(paidOut([{ memo: "OUT:ABC", coins: [{ asset: "MAYA.CACAO", amount: "100" }] }], "SOL.SOL")).toBeNull();
  expect(paidOut(undefined, "SOL.SOL")).toBeNull();
});
