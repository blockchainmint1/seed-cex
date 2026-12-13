import { describe, expect, it } from "bun:test";
import { NATIVE_USDC, type EvmBridgePair } from "@/lib/bridge";
import { checkedLifiPreview, lifiUnits } from "./rules";

const POCKET = "0x000000000000000000000000000000000000dEaD";
const SPENDER = "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE";
const pair: EvmBridgePair = { originNetwork: "ethereum", destinationNetwork: "base", tokenIn: NATIVE_USDC.ethereum, tokenOut: NATIVE_USDC.base };
const token = (address: string, chainId: number) => ({ address, chainId, symbol: "USDC", decimals: 6 });

function fixture() {
  return {
    type: "lifi", tool: "polymerStandard", toolDetails: { name: "Polymer" },
    action: { fromChainId: 1, toChainId: 8453, fromToken: token(NATIVE_USDC.ethereum, 1), toToken: token(NATIVE_USDC.base, 8453), fromAmount: "300000000", fromAddress: POCKET, toAddress: POCKET },
    estimate: {
      approvalAddress: SPENDER, fromAmount: "300000000", toAmount: "299250000", toAmountMin: "299250000", fromAmountUSD: "300.2375", executionDuration: 1080,
      feeCosts: [{ name: "LIFI Fixed Fee", amount: "750000", amountUSD: "0.7506", token: token(NATIVE_USDC.ethereum, 1), feeSplit: { integratorFee: "0" } }],
      gasCosts: [{ amountUSD: "0.0327" }],
    },
    transactionRequest: { from: POCKET, to: SPENDER, chainId: 1, data: "0x17917a4e1234", value: "0x0" },
  };
}
const check = (raw: unknown = fixture()) => checkedLifiPreview(raw, pair, "300000000", POCKET);

describe("LI.FI preview", () => {
  it("names the actual underlying bridge and strips the transaction from display terms", () => {
    const q = check();
    expect(q.rail).toBe("LI.FI via Polymer");
    expect(q.expectedOut).toBe(299.25);
    expect(q.minimumOut).toBe(299.25);
    expect(q.inputUsd).toBe(300.2375);
    expect(q.fees).toEqual([{ label: "LIFI Fixed Fee", amount: 0.75, symbol: "USDC", usd: 0.7506 }]);
    expect(q.gasUsd).toBe(0.0327);
    expect(q.seconds).toBe(1080);
    expect(q.executable).toBe(false);
    expect(q).not.toHaveProperty("transactionRequest");
  });

  it("refuses a payout to anyone but the member's pocket", () => {
    const q = fixture(); q.action.toAddress = SPENDER;
    expect(() => check(q)).toThrow("not your pocket");
  });

  it("refuses an unexpected integrator fee", () => {
    const q = fixture(); q.estimate.feeCosts[0]!.feeSplit.integratorFee = "1";
    expect(() => check(q)).toThrow("unexpected Seeds fee");
  });

  it("refuses an origin transaction on the wrong network", () => {
    const q = fixture(); q.transactionRequest.chainId = 8453;
    expect(() => check(q)).toThrow("unsafe origin transaction");
  });

  it("does not assume the approval spender and transaction target are the same contract", () => {
    const q = fixture(); q.transactionRequest.to = POCKET;
    expect(check(q).rail).toBe("LI.FI via Polymer");
  });

  it("refuses a different input amount", () => {
    const q = fixture(); q.action.fromAmount = "300000001";
    expect(() => check(q)).toThrow("different coins, networks or amounts");
  });

  it("accepts six decimals and rejects extra precision", () => {
    expect(lifiUnits("299.25")).toBe("299250000");
    expect(() => lifiUnits("0.0000001")).toThrow("at most 6");
  });
});
