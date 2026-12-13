import { describe, expect, it } from "bun:test";
import { NATIVE_USDC, type EvmBridgePair } from "@/lib/bridge";
import { previewLifi } from "./quote.server";

const valid: EvmBridgePair = { originNetwork: "ethereum", destinationNetwork: "base", tokenIn: NATIVE_USDC.ethereum, tokenOut: NATIVE_USDC.base };

describe("LI.FI preview request guard", () => {
  it("rejects an unsupported token before using the provider connection or key", async () => {
    let calls = 0;
    const read = async (_params: URLSearchParams) => { calls++; return {}; };
    await expect(previewLifi({ ...valid, tokenOut: "0x1111111111111111111111111111111111111111" }, "300", read)).rejects.toThrow("Previews support native USDC");
    expect(calls).toBe(0);
  });

  it("rejects a same-network pair before using the provider connection or key", async () => {
    let calls = 0;
    const read = async (_params: URLSearchParams) => { calls++; return {}; };
    await expect(previewLifi({ originNetwork: "ethereum", destinationNetwork: "ethereum", tokenIn: NATIVE_USDC.ethereum, tokenOut: NATIVE_USDC.ethereum }, "300", read)).rejects.toThrow("Previews support native USDC");
    expect(calls).toBe(0);
  });
});
