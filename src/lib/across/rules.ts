import { z } from "zod";
import { NATIVE, type DexNetwork } from "@/lib/dex/venues";

export const ACROSS_API = "https://api.across.to";
export const ACROSS_ACCESS_BLOCKER = "The direct Across connection is not enabled: Seeds needs approved Across developer access for this separate price. Circle and LI.FI may still offer routes, including an Across-backed LI.FI route. No coins were sent.";
export const ACROSS_EXECUTION_BLOCKER = "Across price preview only. Transfers stay off until the connection, wallet protections and delivery checks pass independent review. No coins were sent.";
export type AcrossNetwork = "ethereum" | "base";
export type AcrossPair = { originNetwork: AcrossNetwork; destinationNetwork: AcrossNetwork; tokenIn: string; tokenOut: string };
export const acrossChainId = (network: AcrossNetwork) => network === "ethereum" ? 1 : 8453;
/** v1 uses the zero address for native coins; the pool picker uses Eeee. */
export const acrossToken = (address: string) => address.toLowerCase() === NATIVE ? "0x0000000000000000000000000000000000000000" : address.toLowerCase();
export const acrossNetwork = (network: DexNetwork): network is AcrossNetwork => network === "ethereum" || network === "base";

const address = z.string().regex(/^0x[0-9a-f]{40}$/i);
const chain = z.object({ chainId: z.number().int() });
const token = z.object({ chainId: z.number().int(), address, decimals: z.number().int().min(0).max(36) });
const account = z.object({ address, chain });
const units = z.string().regex(/^\d{1,78}$/);
const availability = z.object({ status: z.enum(["available", "degraded", "unavailable"]) });
const capabilityToken = token.extend({ availability: z.object({ status: z.enum(["available", "degraded", "unavailable", "incompatible"]) }) });
const capabilities = z.object({
  originTokens: z.array(capabilityToken), destinationTokens: z.array(capabilityToken),
  capabilities: z.object({ availability, amountTypes: z.array(z.string()) }),
});

/** Resolve metadata for exactly the requested assets, never by ticker or guessed decimals. */
export function checkedCapabilities(raw: unknown, pair: AcrossPair) {
  const c = capabilities.parse(raw);
  const input = c.originTokens.find((t) => t.chainId === acrossChainId(pair.originNetwork) && t.address.toLowerCase() === acrossToken(pair.tokenIn));
  const output = c.destinationTokens.find((t) => t.chainId === acrossChainId(pair.destinationNetwork) && t.address.toLowerCase() === acrossToken(pair.tokenOut));
  if (!input || !output) throw new Error("Across did not return metadata for these exact coins and networks. Try another pair.");
  if ([c.capabilities.availability, input.availability, output.availability].some((a) => a.status === "unavailable" || a.status === "incompatible") || !c.capabilities.amountTypes.includes("exact_input")) {
    throw new Error("Across is not quoting this pair right now. Choose another receiving coin or try again later. No coins were sent.");
  }
  return { input, output };
}

export function acrossUnits(amount: string, decimals: number): string {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36 || !/^\d{1,12}(\.\d{1,36})?$/.test(amount)) throw new Error("Enter a valid amount.");
  const [whole = "0", fraction = ""] = amount.split(".");
  if (fraction.length > decimals) throw new Error(`This coin allows at most ${decimals} decimal places. Reduce the amount's decimal places.`);
  const value = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0") || "0");
  if (value <= 0n) throw new Error("Enter an amount above zero.");
  return value.toString();
}

export function acrossQuoteBody(pair: AcrossPair, amount: string, pocket: string) {
  address.parse(pocket);
  if (/^0x0{40}$/i.test(pocket)) throw new Error("A nonzero pocket address is required.");
  return {
    origin: { token: { chainId: acrossChainId(pair.originNetwork), address: acrossToken(pair.tokenIn) }, amount, depositor: pocket },
    destination: { token: { chainId: acrossChainId(pair.destinationNetwork), address: acrossToken(pair.tokenOut) }, recipient: pocket, refundAddress: pocket },
    amountType: "exact_input",
    capabilities: { operations: [{ kind: "approve_token", ecosystem: "evm" }, { kind: "send_transaction", ecosystem: "evm" }] },
    authorizationPolicy: { allowedTypes: ["approval"] },
  };
}

const quote = z.object({
  orderId: z.string().min(1).max(200), amountType: z.literal("exact_input"), expiresAt: z.string().datetime({ offset: true }),
  expectedFillTimeMs: z.number().int().nonnegative(),
  origin: z.object({ token, amount: units, maxAmount: units, amountUsd: z.string().optional(), depositor: account }),
  destination: z.object({ token, amount: units, minAmount: units, recipient: account }),
  refundTo: z.array(z.object({ token, refundAddress: account })).min(1),
  fee: z.object({ totalFee: z.object({ amountUsd: z.string().optional() }), appFee: z.object({ amount: units }) }),
});

/** Display-only terms. Executable actions are deliberately neither returned nor signed. */
export function checkedAcrossPreview(raw: unknown, pair: AcrossPair, amount: string, pocket: string, metadata: ReturnType<typeof checkedCapabilities>, now = Date.now()) {
  const q = quote.parse(raw);
  const matches = (t: z.infer<typeof token>, network: AcrossNetwork, expected: string, decimals: number) =>
    t.chainId === acrossChainId(network) && t.address.toLowerCase() === acrossToken(expected) && t.decimals === decimals;
  const own = (a: z.infer<typeof account>, network: AcrossNetwork) => a.address.toLowerCase() === pocket.toLowerCase() && a.chain.chainId === acrossChainId(network);
  if (!matches(q.origin.token, pair.originNetwork, pair.tokenIn, metadata.input.decimals) || !matches(q.destination.token, pair.destinationNetwork, pair.tokenOut, metadata.output.decimals)
    || q.origin.amount !== amount || q.origin.maxAmount !== amount || !own(q.origin.depositor, pair.originNetwork) || !own(q.destination.recipient, pair.destinationNetwork)
    || q.refundTo.some((r) => r.refundAddress.address.toLowerCase() !== pocket.toLowerCase() || ![1, 8453].includes(r.refundAddress.chain.chainId) || r.token.chainId !== r.refundAddress.chain.chainId)) {
    throw new Error("Across returned different coins, amounts, networks or payout/refund addresses. Seeds refused the price. No coins were sent.");
  }
  if (Date.parse(q.expiresAt) <= now || BigInt(q.destination.minAmount) <= 0n || BigInt(q.destination.amount) < BigInt(q.destination.minAmount) || BigInt(q.fee.appFee.amount) !== 0n) throw new Error("Across returned an expired price, invalid minimum or unexpected Seeds fee. Get a fresh price.");
  const inputUsd = q.origin.amountUsd == null ? null : Number(q.origin.amountUsd);
  const feeUsd = q.fee.totalFee.amountUsd == null ? null : Number(q.fee.totalFee.amountUsd);
  return {
    expectedOut: Number(q.destination.amount) / 10 ** metadata.output.decimals,
    minimumOut: Number(q.destination.minAmount) / 10 ** metadata.output.decimals,
    inputUsd: inputUsd != null && Number.isFinite(inputUsd) && inputUsd > 0 ? inputUsd : null,
    feeUsd: feeUsd != null && Number.isFinite(feeUsd) && feeUsd >= 0 ? feeUsd : null,
    seconds: Math.ceil(q.expectedFillTimeMs / 1000), expiresAt: q.expiresAt,
    executable: false as const, blocker: ACROSS_EXECUTION_BLOCKER,
  };
}