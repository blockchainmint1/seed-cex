import { z } from "zod";
import type { EvmBridgePair } from "@/lib/bridge";
import type { EvmBridgePlan } from "@/lib/evm-bridge/plan";
import { lifiRead } from "./quote.server";
import { checkedLifiExecution, checkedLifiPreview, LIFI_API, lifiUnits } from "./rules";

const chainId = (network: EvmBridgePair["originNetwork"]) => network === "ethereum" ? 1 : 8453;

export async function lifiExecutionPlan(pair: EvmBridgePair, amount: string, pocket: string): Promise<EvmBridgePlan> {
  const units = lifiUnits(amount);
  if (BigInt(units) > 10_000_000_000_000n) throw new Error("Use 10 million USDC or less for one LI.FI transfer.");
  const params = new URLSearchParams({
    fromChain: String(chainId(pair.originNetwork)), toChain: String(chainId(pair.destinationNetwork)),
    fromToken: pair.tokenIn.toLowerCase(), toToken: pair.tokenOut.toLowerCase(), fromAmount: units,
    fromAddress: pocket.toLowerCase(), toAddress: pocket.toLowerCase(), integrator: "seeds-honest-money", fee: "0", allowExchanges: "none", allowBridges: "across",
  });
  const raw = await lifiRead(params);
  const preview = checkedLifiPreview(raw, pair, units, pocket);
  const checked = checkedLifiExecution(raw, pair, units, pocket);
  if (preview.inputUsd == null || preview.inputUsd <= 0) throw new Error("LI.FI could not value this transfer. Nothing was sent.");
  return {
    provider: "lifi", tool: checked.tool, pair, amount, amountUnits: units,
    expectedUnits: checked.expectedUnits.toString(), minimumUnits: checked.minimumUnits.toString(), shownOut: preview.expectedOut,
    amountUsd: preview.inputUsd, approvalAddress: checked.approvalAddress, originCall: checked.call,
    terms: { rail: preview.rail, feeCosts: preview.fees, gasUsd: preview.gasUsd },
  };
}

const statusAnswer = z.object({
  status: z.string(),
  sending: z.object({ txHash: z.string().optional() }).optional(),
  receiving: z.object({
    txHash: z.string().regex(/^0x[0-9a-f]{64}$/i).optional(), amount: z.string().regex(/^\d+$/).optional(),
    token: z.object({ address: z.string(), chainId: z.number().int(), decimals: z.number().int() }).optional(),
  }).optional(),
});

export async function readLifiStatus(tool: string, pair: EvmBridgePair, originTxid: string) {
  const params = new URLSearchParams({ txHash: originTxid, fromChain: String(chainId(pair.originNetwork)), toChain: String(chainId(pair.destinationNetwork)), bridge: tool });
  const key = process.env["LIFI_KEY"];
  const response = await fetch(`${LIFI_API}/v1/status?${params}`, {
    headers: { Accept: "application/json", ...(key ? { "x-lifi-api-key": key } : {}) }, redirect: "manual", signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error("LI.FI could not answer the transfer status check. It will be checked again.");
  const answer = statusAnswer.parse(await response.json());
  if (answer.sending?.txHash && answer.sending.txHash.toLowerCase() !== originTxid.toLowerCase()) throw new Error("LI.FI returned a different origin payment. The transfer needs review.");
  return answer;
}
