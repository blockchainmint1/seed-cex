import { z } from "zod";
import { isNativeUsdcPair, type BridgePreview, type EvmBridgePair } from "@/lib/bridge";
import { checkAcrossLifiCalldata } from "./across-calldata";

export const LIFI_API = "https://li.quest";
export const LIFI_EXECUTION_BLOCKER = "LI.FI is price-preview only while its approval, transaction, status and independent payout checks undergo independent review. No coins were sent.";

const address = z.string().regex(/^0x[0-9a-f]{40}$/i);
const units = z.string().regex(/^\d{1,78}$/);
const token = z.object({ address, chainId: z.number().int(), symbol: z.string().min(1).max(30), decimals: z.number().int().min(0).max(36) });
const feeCost = z.object({
  name: z.string().min(1).max(100), amount: units, amountUSD: z.string().optional(), token,
  feeSplit: z.object({ integratorFee: units.optional() }).optional(),
});
const gasCost = z.object({ amountUSD: z.string().optional() });
const quote = z.object({
  type: z.literal("lifi"), tool: z.string().min(1).max(80),
  toolDetails: z.object({ name: z.string().min(1).max(100) }).optional(),
  action: z.object({
    fromChainId: z.number().int(), toChainId: z.number().int(), fromToken: token, toToken: token,
    fromAmount: units, fromAddress: address, toAddress: address,
  }),
  estimate: z.object({
    approvalAddress: address, fromAmount: units, toAmount: units, toAmountMin: units,
    fromAmountUSD: z.string(), executionDuration: z.number().finite().nonnegative().optional(),
    feeCosts: z.array(feeCost), gasCosts: z.array(gasCost),
  }),
  transactionRequest: z.object({
    from: address, to: address, chainId: z.number().int(), data: z.string().regex(/^0x[0-9a-f]+$/i), value: z.string().regex(/^0x[0-9a-f]+$/i),
  }),
});

const chainId = (network: EvmBridgePair["originNetwork"]) => network === "ethereum" ? 1 : 8453;
const finite = (value: string | undefined): number | null => {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

export const LIFI_EXECUTION_TOOLS = new Set(["across"]);
export const LIFI_DIAMOND: Record<EvmBridgePair["originNetwork"], string> = {
  ethereum: "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE",
  base: "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE",
};

export type LifiExecutionTerms = {
  tool: string;
  approvalAddress: string;
  call: { to: string; data: string; value: bigint };
  minimumUnits: bigint;
  expectedUnits: bigint;
};

/** A separately validated execution offer; a display preview is never consent. */
export function checkedLifiExecution(raw: unknown, pair: EvmBridgePair, amountUnits: string, pocket: string): LifiExecutionTerms {
  const preview = checkedLifiPreview(raw, pair, amountUnits, pocket);
  const q = quote.parse(raw);
  if (!LIFI_EXECUTION_TOOLS.has(q.tool)) throw new Error(`LI.FI selected ${q.tool}, which Seeds has not qualified for execution. Nothing was sent.`);
  if (q.transactionRequest.value !== "0x0") throw new Error("LI.FI asked for native coins in addition to USDC. Nothing was sent.");
  const target = q.transactionRequest.to.toLowerCase();
  const spender = q.estimate.approvalAddress.toLowerCase();
  const own = pocket.toLowerCase();
  const qualifiedTarget = LIFI_DIAMOND[pair.originNetwork].toLowerCase();
  if (target !== qualifiedTarget || spender !== qualifiedTarget) throw new Error("LI.FI returned an unqualified transaction target or approval spender. Nothing was sent.");
  if (q.transactionRequest.data.length < 10 || q.transactionRequest.data.length > 40_002) throw new Error("LI.FI returned transaction instructions Seeds cannot safely check. Nothing was sent.");
  if (q.tool === "across") checkAcrossLifiCalldata({ data: q.transactionRequest.data, pair, amountUnits: BigInt(amountUnits), minimumUnits: BigInt(q.estimate.toAmountMin), pocket, nowSeconds: Math.floor(Date.now() / 1000) });
  else throw new Error("LI.FI's non-Across execution calldata has not been qualified yet. Nothing was sent.");
  void preview;
  return {
    tool: q.tool,
    approvalAddress: q.estimate.approvalAddress,
    call: { to: q.transactionRequest.to, data: q.transactionRequest.data, value: 0n },
    minimumUnits: BigInt(q.estimate.toAmountMin), expectedUnits: BigInt(q.estimate.toAmount),
  };
}

export function lifiUnits(amount: string): string {
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(amount)) throw new Error("Enter a valid USDC amount with at most 6 decimal places.");
  const [whole = "0", fraction = ""] = amount.split(".");
  const units = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0") || "0");
  if (units <= 0n) throw new Error("Enter an amount above zero.");
  return units.toString();
}

/** Validates the complete provider offer, then returns display terms only — never its transaction. */
export function checkedLifiPreview(raw: unknown, pair: EvmBridgePair, amountUnits: string, pocket: string): BridgePreview {
  if (!isNativeUsdcPair(pair)) throw new Error("This LI.FI route supports native USDC between Ethereum and Base only.");
  const q = quote.parse(raw);
  const origin = chainId(pair.originNetwork), destination = chainId(pair.destinationNetwork);
  const own = pocket.toLowerCase();
  const matches = (t: z.infer<typeof token>, chain: number, expected: string) => t.chainId === chain && t.address.toLowerCase() === expected.toLowerCase() && t.decimals === 6;
  if (q.action.fromChainId !== origin || q.action.toChainId !== destination
    || !matches(q.action.fromToken, origin, pair.tokenIn) || !matches(q.action.toToken, destination, pair.tokenOut)
    || q.action.fromAmount !== amountUnits || q.estimate.fromAmount !== amountUnits) throw new Error("LI.FI returned different coins, networks or amounts. Seeds refused the price.");
  if (q.action.fromAddress.toLowerCase() !== own || q.action.toAddress.toLowerCase() !== own) throw new Error("LI.FI would move coins from, or pay them to, an address that is not your pocket.");
  if (q.transactionRequest.from.toLowerCase() !== own || q.transactionRequest.chainId !== origin) throw new Error("LI.FI returned an unsafe origin transaction. Nothing was sent.");
  if (q.estimate.feeCosts.some((f) => f.feeSplit?.integratorFee != null && f.feeSplit.integratorFee !== "0")) throw new Error("LI.FI added an unexpected Seeds fee. Nothing was sent.");
  const out = BigInt(q.estimate.toAmount), minimum = BigInt(q.estimate.toAmountMin);
  if (out <= 0n || minimum <= 0n || minimum > out) throw new Error("LI.FI returned an invalid payout minimum. Nothing was sent.");
  const inputUsd = finite(q.estimate.fromAmountUSD);
  if (inputUsd == null || inputUsd <= 0) throw new Error("LI.FI did not return a usable dollar value for this transfer.");
  const fees = q.estimate.feeCosts.map((f) => ({
    label: f.name, amount: Number(f.amount) / 10 ** f.token.decimals, symbol: f.token.symbol, usd: finite(f.amountUSD),
  }));
  const gasParts = q.estimate.gasCosts.map((g) => finite(g.amountUSD));
  const gasUsd = gasParts.length === 0 ? 0 : gasParts.every((n): n is number => n != null) ? gasParts.reduce((a, b) => a + b, 0) : null;
  return {
    provider: "lifi",
    rail: `LI.FI via ${q.toolDetails?.name ?? q.tool}`,
    expectedOut: Number(out) / 1e6,
    minimumOut: Number(minimum) / 1e6,
    inputUsd,
    fees,
    gasUsd,
    seconds: q.estimate.executionDuration ?? null,
    executable: false,
    blocker: LIFI_EXECUTION_BLOCKER,
    note: "LI.FI is the aggregator; the named provider is the underlying rail. The price includes the returned route fees, not a Seeds fee.",
  };
}
