import { describe, expect, test } from "bun:test";
import { NATIVE_USDC, type EvmBridgePair } from "@/lib/bridge";
import { checkedLifiExecution } from "./rules";

const pocket = "0x000000000000000000000000000000000000dEaD";
const pair: EvmBridgePair = { originNetwork: "ethereum", destinationNetwork: "base", tokenIn: NATIVE_USDC.ethereum, tokenOut: NATIVE_USDC.base };
const token = (address: string, chainId: number) => ({ address, chainId, symbol: "USDC", decimals: 6 });
const target = "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE";
const spender = target;
const other = "0x2222222222222222222222222222222222222222";
const word = (value: bigint | number) => BigInt(value).toString(16).padStart(64, "0");
const addr = (value: string) => value.slice(2).toLowerCase().padStart(64, "0");
const stringTail = (value: string) => {
  const hex = [...new TextEncoder().encode(value)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return word(hex.length / 2) + hex.padEnd(Math.ceil(hex.length / 64) * 64, "0");
};
function simpleCalldata(): string {
  const bridgeTail = stringTail("across") + stringTail("seeds-honest-money");
  const bridge = word(0) + word(320) + word(384) + addr(`0x${"0".repeat(40)}`) + addr(pair.tokenIn) + addr(pocket)
    + word(300000000) + word(8453) + word(0) + word(0) + bridgeTail;
  const now = BigInt(Math.floor(Date.now() / 1000));
  const across = addr(pocket) + addr(pocket) + addr(pair.tokenIn) + addr(pair.tokenOut) + word(299250000) + word(10n ** 18n)
    + word(0) + word(now - 10n) + word(now + 1000n) + word(0) + word(352) + word(0);
  return `0xa1f1ce43${word(64)}${word(64 + bridge.length / 2)}${bridge}${across}`;
}
const quote = () => ({
  type: "lifi", tool: "across", toolDetails: { name: "AcrossV4" },
  action: { fromChainId: 1, toChainId: 8453, fromToken: token(pair.tokenIn, 1), toToken: token(pair.tokenOut, 8453), fromAmount: "300000000", fromAddress: pocket, toAddress: pocket },
  estimate: {
    approvalAddress: spender, fromAmount: "300000000", toAmount: "299250000", toAmountMin: "299250000", fromAmountUSD: "300", executionDuration: 1080,
    feeCosts: [{ name: "Bridge fee", amount: "750000", amountUSD: "0.75", token: token(pair.tokenIn, 1), feeSplit: { integratorFee: "0" } }], gasCosts: [{ amountUSD: "1" }],
  },
  transactionRequest: { from: pocket, to: target, chainId: 1, data: simpleCalldata(), value: "0x0" },
});

describe("LI.FI execution terms", () => {
  test("accepts the qualified own-pocket single-transaction offer", () => {
    const result = checkedLifiExecution(quote(), pair, "300000000", pocket);
    expect(result.tool).toBe("across");
    expect(result.minimumUnits).toBe(299250000n);
    expect(result.call.value).toBe(0n);
  });
  test("refuses a different calldata recipient even when the display action still names the pocket", () => {
    const q = quote();
    q.transactionRequest.data = simpleCalldata().replace(addr(pocket), addr(other));
    expect(() => checkedLifiExecution(q, pair, "300000000", pocket)).toThrow(/recipient|pocket/i);
  });
  test.each([
    ["unknown tool", (q: ReturnType<typeof quote>) => { q.tool = "mystery"; }],
    ["native value", (q: ReturnType<typeof quote>) => { q.transactionRequest.value = "0x1"; }],
    ["token target", (q: ReturnType<typeof quote>) => { q.transactionRequest.to = pair.tokenIn; }],
    ["own-pocket spender", (q: ReturnType<typeof quote>) => { q.estimate.approvalAddress = pocket; }],
    ["arbitrary target", (q: ReturnType<typeof quote>) => { q.transactionRequest.to = other; }],
    ["integrator fee", (q: ReturnType<typeof quote>) => { q.estimate.feeCosts[0]!.feeSplit.integratorFee = "1"; }],
    ["changed recipient", (q: ReturnType<typeof quote>) => { q.action.toAddress = spender; }],
  ])("refuses %s", (_name, change) => {
    const q = quote(); change(q);
    expect(() => checkedLifiExecution(q, pair, "300000000", pocket)).toThrow();
  });
});
