import { describe, expect, it } from "bun:test";
import { NATIVE_USDC, type EvmBridgePair } from "@/lib/bridge";
import { previewCircle } from "./quote.server";

const valid: EvmBridgePair = { originNetwork: "ethereum", destinationNetwork: "base", tokenIn: NATIVE_USDC.ethereum, tokenOut: NATIVE_USDC.base };

describe("Circle preview request guard", () => {
  it("rejects an unsupported token before any provider or market request", async () => {
    let calls = 0;
    const read = async () => { calls++; return []; };
    await expect(previewCircle({ ...valid, tokenOut: "0x1111111111111111111111111111111111111111" }, "300", read)).rejects.toThrow("Previews support native USDC");
    expect(calls).toBe(0);
  });

  it("rejects a same-network pair before any provider or market request", async () => {
    let calls = 0;
    const read = async () => { calls++; return []; };
    await expect(previewCircle({ originNetwork: "ethereum", destinationNetwork: "ethereum", tokenIn: NATIVE_USDC.ethereum, tokenOut: NATIVE_USDC.ethereum }, "300", read)).rejects.toThrow("Previews support native USDC");
    expect(calls).toBe(0);
  });
});


describe("Circle execution price-read classification", () => {
  const fees = async () => [{ finalityThreshold: 2000, minimumFee: 0 }, { finalityThreshold: 1000, minimumFee: 1 }];
  it("unavailable dollar pricing is retryable but malformed terms still refuse", async () => {
    const { BridgeReadUnavailable } = await import("../evm-bridge/recovery");
    await expect(previewCircle(valid, "300", fees, async () => null)).rejects.toBeInstanceOf(BridgeReadUnavailable);
    await expect(previewCircle(valid, "300", async () => [], async () => null)).rejects.toThrow("both Standard and Fast");
  });
});
