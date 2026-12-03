import { describe, expect, test } from "bun:test";
import { tapTokenLabel } from "./chain-rules";

describe("tapTokenLabel (audit TK1)", () => {
  test("real USDC keeps its name", () => {
    expect(tapTokenLabel("USDC", "0xA0b86991c6218b36c1d19d4a2e9eb0ce3606eB48")).toBe("USDC");
  });
  test("a fake token calling itself USDC is marked unverified with its address", () => {
    expect(tapTokenLabel("USDC", "0x1111111111111111111111111111111111112222")).toBe("USDC (unverified 0x1111…2222)");
  });
  test("odd characters in a token's name are stripped", () => {
    expect(tapTokenLabel("US\u200bDC ✅", "0x1111111111111111111111111111111111112222")).toBe("USDC (unverified 0x1111…2222)");
  });
});
