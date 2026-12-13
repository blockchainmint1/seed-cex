import { describe, expect, it } from "bun:test";
import { checkAcrossExecution, type AcrossExecutionCheck } from "./execution-rules";

const USDC_ETH = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71B54bdA02913";
const POCKET = "0x1111111111111111111111111111111111111111";
const SPENDER = "0x2222222222222222222222222222222222222222";
const SIGNER = "0x3333333333333333333333333333333333333333";
const NOW = Date.parse("2026-12-13T00:00:00Z");

const approval = { kind: "approve_token", id: "approval", chainId: 1, tokenAddress: USDC_ETH, spender: SPENDER, amount: "300000000", ecosystem: "evm" };
const store = { kind: "send_transaction", id: "prefunded-store", chainId: 1, to: SPENDER, data: "0x1234", value: "0", ecosystem: "evm" };
const submit = { kind: "submit_execution", id: "submit-execution", inputs: ["approval", "prefunded-store"] };

function quote(over: Record<string, unknown> = {}) {
  return {
    orderId: "order-1",
    amountType: "exact_input",
    expiresAt: new Date(NOW + 600_000).toISOString(),
    origin: { token: { chainId: 1, address: USDC_ETH, decimals: 6 }, amount: "300000000", maxAmount: "300000000", depositor: { address: POCKET, chain: { chainId: 1 } } },
    destination: { token: { chainId: 8453, address: USDC_BASE, decimals: 6 }, amount: "299900000", minAmount: "299000000", recipient: { address: POCKET, chain: { chainId: 8453 } } },
    refundTo: [{ token: { chainId: 1, address: USDC_ETH, decimals: 6 }, refundAddress: { address: POCKET, chain: { chainId: 1 } } }],
    fee: { appFee: { amount: "0" } },
    nextActions: [approval, store, submit],
    attestation: { scheme: "eip712", signer: SIGNER, signature: `0x${"ab".repeat(65)}`, typedData: { types: {}, primaryType: "Quote", domain: {}, message: {} } },
    ...over,
  };
}

function check(over: Partial<AcrossExecutionCheck> = {}) {
  return checkAcrossExecution({
    quote: quote(),
    pair: { originNetwork: "ethereum", destinationNetwork: "base", tokenIn: USDC_ETH, tokenOut: USDC_BASE },
    amount: "300000000",
    pocket: POCKET,
    pinnedSigner: SIGNER,
    recoveredSigner: SIGNER,
    now: NOW,
    ...over,
  });
}

describe("Across execution gate", () => {
  it("accepts a signed offer whose steps end in a submission", () => {
    const plan = check();
    expect(plan.orderId).toBe("order-1");
    expect(plan.needsSubmission).toBe(true);
    expect(plan.actions.map((a) => a.kind)).toEqual(["approve_token", "send_transaction", "submit_execution"]);
  });

  it("accepts an approval-plus-store offer with no submission step", () => {
    const plan = check({ quote: quote({ nextActions: [approval, store] }) });
    expect(plan.needsSubmission).toBe(false);
  });

  it("refuses an unknown step instead of guessing it", () => {
    expect(() => check({ quote: quote({ nextActions: [approval, { kind: "do_something_else", id: "x" }, submit] }) })).toThrow("step Seeds doesn't recognise");
  });

  it("refuses when the payout address is not the member's pocket", () => {
    expect(() => check({ quote: quote({ destination: { ...quote().destination, recipient: { address: SPENDER, chain: { chainId: 8453 } } } }) })).toThrow("not your pocket");
  });

  it("refuses when the refund address is not the member's pocket", () => {
    expect(() => check({ quote: quote({ refundTo: [{ token: { chainId: 1, address: USDC_ETH, decimals: 6 }, refundAddress: { address: SPENDER, chain: { chainId: 1 } } }] }) })).toThrow("refund to an address that is not your pocket");
  });

  it("refuses an expired offer", () => {
    expect(() => check({ quote: quote({ expiresAt: new Date(NOW - 1000).toISOString() }) })).toThrow("expired");
  });

  it("refuses when Seeds has no pinned Across signing key", () => {
    expect(() => check({ pinnedSigner: null })).toThrow("no Across signing key pinned");
  });

  it("refuses when the recovered signer is not the pinned one", () => {
    expect(() => check({ recoveredSigner: SPENDER })).toThrow("does not match the key Seeds trusts");
  });

  it("refuses an unsigned offer", () => {
    expect(() => check({ quote: quote({ attestation: undefined }) })).toThrow("did not sign this offer");
  });

  it("refuses an allowance larger than the approved amount", () => {
    expect(() => check({ quote: quote({ nextActions: [{ ...approval, amount: "300000001" }, store, submit] }) })).toThrow("allowance larger than the amount you approved");
  });

  it("refuses an approval for a different coin", () => {
    expect(() => check({ quote: quote({ nextActions: [{ ...approval, tokenAddress: USDC_BASE }, store, submit] }) })).toThrow("coin other than the one you are sending");
  });

  it("refuses a step on a network other than the origin", () => {
    expect(() => check({ quote: quote({ nextActions: [approval, { ...store, chainId: 8453 }, submit] }) })).toThrow("network other than the one your coins are on");
  });

  it("refuses a submission step that is not last", () => {
    expect(() => check({ quote: quote({ nextActions: [approval, submit, store] }) })).toThrow("middle of the order");
  });

  it("refuses a submission that refers to a step the offer never asked for", () => {
    expect(() => check({ quote: quote({ nextActions: [approval, store, { ...submit, inputs: ["approval", "ghost"] }] }) })).toThrow("step that isn't in the offer");
  });

  it("refuses a Seeds fee on the offer", () => {
    expect(() => check({ quote: quote({ fee: { appFee: { amount: "1" } } }) })).toThrow("Seeds fee");
  });

  it("refuses a different amount than the one approved", () => {
    expect(() => check({ amount: "299999999" })).toThrow("different amount than the one you approved");
  });

  it("refuses the allowance reset after the approval", () => {
    const reset = { ...approval, id: "approval-reset" };
    expect(() => check({ quote: quote({ nextActions: [approval, reset, store, submit] }) })).toThrow("reset after the approval");
  });
});
