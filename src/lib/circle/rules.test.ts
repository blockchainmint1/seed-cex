import { describe, expect, it } from "bun:test";
import { NATIVE_USDC, type EvmBridgePair } from "@/lib/bridge";
import { checkedCirclePreview, circleFeeUnits, circleUnits } from "./rules";

const pair: EvmBridgePair = { originNetwork: "ethereum", destinationNetwork: "base", tokenIn: NATIVE_USDC.ethereum, tokenOut: NATIVE_USDC.base };
const fees = [{ finalityThreshold: 1000, minimumFee: 1 }, { finalityThreshold: 2000, minimumFee: 0 }];

describe("Circle CCTP preview", () => {
  it("quotes the official Standard route with no Circle transfer fee", () => {
    const q = checkedCirclePreview(fees, pair, "300000000", 300.24);
    expect(q.rail).toBe("Circle CCTP v2 Standard");
    expect(q.expectedOut).toBe(300);
    expect(q.minimumOut).toBe(300);
    expect(q.fees[0]?.amount).toBe(0);
    expect(q.note).toContain("Fast Transfer rate is 1 basis points");
    expect(q.executable).toBe(false);
  });

  it("supports the reverse direction by exact native USDC contract", () => {
    const reverse = { originNetwork: "base", destinationNetwork: "ethereum", tokenIn: NATIVE_USDC.base, tokenOut: NATIVE_USDC.ethereum } as const;
    expect(checkedCirclePreview([{ finalityThreshold: 1000, minimumFee: 1.3 }, { finalityThreshold: 2000, minimumFee: 0 }], reverse, "10000000", 10).expectedOut).toBe(10);
  });

  it("converts decimal basis points to USDC base units without treating them as whole USDC", () => {
    expect(circleFeeUnits(300_000_000n, 1.3)).toBe(39_000n);
    expect(circleFeeUnits(1n, 1.3)).toBe(1n);
    const q = checkedCirclePreview([{ finalityThreshold: 1000, minimumFee: 1 }, { finalityThreshold: 2000, minimumFee: 1.3 }], pair, "300000000", 300);
    expect(q.expectedOut).toBe(299.961);
    expect(q.note).toContain("current Circle transfer fee is 1.3 basis points");
    expect(q.note).not.toContain("has no Circle transfer fee");
  });

  it("refuses bridged USDC.e or another lookalike contract", () => {
    expect(() => checkedCirclePreview(fees, { ...pair, tokenOut: "0x1111111111111111111111111111111111111111" }, "300000000", 300)).toThrow("native USDC");
  });

  it("refuses a missing Standard fee answer", () => {
    expect(() => checkedCirclePreview([fees[0]], pair, "300000000", 300)).toThrow("both Standard and Fast");
  });

  it("parses exactly six-decimal USDC amounts", () => {
    expect(circleUnits("1.234567")).toBe("1234567");
    expect(() => circleUnits("0.0000001")).toThrow("at most 6");
    expect(() => circleUnits("0")).toThrow("above zero");
  });
});
