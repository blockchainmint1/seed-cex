import { expect, test } from "bun:test";
import { WITHDRAW_COINS } from "./catalog";
import { swapCoinByAsset } from "@/lib/xchain/assets";

test("every withdrawal coin with address rules resolves to a known coin", () => {
  for (const c of WITHDRAW_COINS) if (c.addressAsset) expect(swapCoinByAsset(c.addressAsset)?.asset).toBe(c.addressAsset);
});
