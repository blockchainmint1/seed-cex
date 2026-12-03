import { describe, expect, test } from "bun:test";
import { NATIVE } from "@/lib/dex/venues";
import { acrossQuoteBody, acrossUnits, checkedAcrossPreview, checkedCapabilities, type AcrossPair } from "./rules";
import { previewAcross } from "./quote.server";

// Synthetic provider fixtures: these are not claims about live prices or contracts.
const pocket = "0x000000000000000000000000000000000000dEaD";
const zero = "0x0000000000000000000000000000000000000000";
const usdc = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const pair: AcrossPair = { originNetwork: "ethereum", destinationNetwork: "base", tokenIn: usdc, tokenOut: NATIVE };
const capToken = (chainId: number, address: string, decimals: number) => ({ chainId, address, decimals, availability: { status: "available" } });
const input = capToken(1, usdc, 6), output = capToken(8453, zero, 18);
const caps = () => ({ originTokens: [input], destinationTokens: [output], capabilities: { availability: { status: "available" }, amountTypes: ["exact_input"] } });
const account = (chainId: number) => ({ address: pocket, chain: { chainId } });
const fixture = () => ({
  orderId: "fixture-not-live", amountType: "exact_input", expiresAt: "2099-01-01T00:00:00Z", expectedFillTimeMs: 5000,
  origin: { token: input, amount: "150000000", maxAmount: "150000000", amountUsd: "150", depositor: account(1) },
  destination: { token: output, amount: "40000000000000000", minAmount: "39000000000000000", recipient: account(8453) },
  refundTo: [{ token: input, refundAddress: account(1) }], fee: { totalFee: { amountUsd: "1.25" }, appFee: { amount: "0" } },
  nextActions: [{ kind: "send_transaction", data: "not-for-signing" }],
});
const check = (raw: unknown) => checkedAcrossPreview(raw, pair, "150000000", pocket, checkedCapabilities(caps(), pair));

describe("Across quote preparation", () => {
  test("150 USDC uses discovered six decimals; native ETH uses Across's zero sentinel", () => {
    expect(acrossUnits("150", 6)).toBe("150000000");
    expect(acrossQuoteBody(pair, "150000000", pocket)).toMatchObject({ origin: { amount: "150000000", depositor: pocket }, destination: { token: { chainId: 8453, address: zero }, recipient: pocket, refundAddress: pocket } });
    expect(() => acrossUnits("0.0000001", 6)).toThrow();
  });
  test("same-wallet payout, guaranteed floor and zero Seeds fee are checked, but actions are never exposed", () => {
    const result = check(fixture());
    expect(result.expectedOut).toBe(0.04);
    expect(result.minimumOut).toBe(0.039);
    expect(result.executable).toBe(false);
    expect(result).not.toHaveProperty("nextActions");
    expect(result).not.toHaveProperty("orderId");
    const bad = fixture(); bad.fee.appFee.amount = "1";
    expect(() => check(bad)).toThrow();
  });
  test("another recipient or refund recipient is refused", () => {
    const payout = fixture(); payout.destination.recipient.address = usdc;
    expect(() => check(payout)).toThrow();
    const refund = fixture(); const target = refund.refundTo[0];
    if (!target) throw new Error("Missing fixture refund");
    target.refundAddress.address = usdc;
    expect(() => check(refund)).toThrow();
  });
  test("wrong network, token, decimals or input funding cap is refused", () => {
    const network = fixture(); network.destination.token = { ...output, chainId: 1 };
    expect(() => check(network)).toThrow();
    const coin = fixture(); coin.destination.token = { ...output, address: usdc };
    expect(() => check(coin)).toThrow();
    const decimals = fixture(); decimals.origin.token = { ...input, decimals: 18 };
    expect(() => check(decimals)).toThrow();
    const amount = fixture(); amount.origin.maxAmount = "150000001";
    expect(() => check(amount)).toThrow();
  });
  test("unavailable routes and unknown tokens cannot be priced", () => {
    const paused = caps(); paused.capabilities.availability.status = "unavailable";
    expect(() => checkedCapabilities(paused, pair)).toThrow();
    const wrong = caps(); wrong.originTokens = [{ ...input, address: zero }];
    expect(() => checkedCapabilities(wrong, pair)).toThrow();
  });
  test("expired quotes and invalid output floors are refused", () => {
    const old = fixture(); old.expiresAt = "2000-01-01T00:00:00Z";
    expect(() => check(old)).toThrow();
    const low = fixture(); low.destination.minAmount = "0";
    expect(() => check(low)).toThrow();
  });
  test("the $10 Ethereum input-value minimum is enforced server-side on the preview", async () => {
    const q = fixture(); q.origin.amountUsd = "9.99";
    await expect(previewAcross(pair, "150", async (path) => path.startsWith("/v1/capabilities") ? caps() : q)).rejects.toThrow("at least $10");
    q.origin.amountUsd = "10";
    expect((await previewAcross(pair, "150", async (path) => path.startsWith("/v1/capabilities") ? caps() : q)).inputUsd).toBe(10);
  });
  test("no token actions run: discovery precedes quote and only two read-only calls exist", async () => {
    const paths: string[] = [];
    const result = await previewAcross(pair, "150", async (path, body) => {
      paths.push(path);
      if (path.startsWith("/v1/capabilities")) return caps();
      expect(body).toMatchObject({ amountType: "exact_input", origin: { amount: "150000000" } });
      return fixture();
    });
    expect(paths).toHaveLength(2);
    expect(paths[0]).toContain("originChainId=1");
    expect(paths[1]).toBe("/v1/quotes");
    expect(result.executable).toBe(false);
  });
});