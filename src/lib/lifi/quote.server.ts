import { z } from "zod";
import { isNativeUsdcPair, type EvmBridgePair } from "@/lib/bridge";
import { requireEthereumMinimum } from "@/lib/swap/minimum";
import { LIFI_API, checkedLifiPreview, lifiUnits } from "./rules";

const PREVIEW_POCKET = "0x000000000000000000000000000000000000dead";
const chainId = (network: EvmBridgePair["originNetwork"]) => network === "ethereum" ? 1 : 8453;

export async function lifiRead(params: URLSearchParams): Promise<unknown> {
  const key = process.env["LIFI_KEY"];
  const response = await fetch(`${LIFI_API}/v1/quote?${params}`, {
    headers: { Accept: "application/json", ...(key ? { "x-lifi-api-key": key } : {}) },
    redirect: "manual", signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    if (response.status === 404) throw new Error("LI.FI has no route for this pair and amount right now. No coins were sent.");
    if (response.status === 429) throw new Error("LI.FI is busy with too many price requests. Wait a minute and try again. No coins were sent.");
    if (response.status === 401 || response.status === 403) throw new Error("LI.FI refused this price request. No coins were sent.");
    throw new Error(`LI.FI could not price this transfer (response ${response.status}). Try again shortly. No coins were sent.`);
  }
  return response.json();
}

export async function previewLifi(pair: EvmBridgePair, amount: string, read: typeof lifiRead = lifiRead) {
  if (!isNativeUsdcPair(pair)) throw new Error("Previews support native USDC between Ethereum and Base only.");
  const units = lifiUnits(amount);
  const params = new URLSearchParams({
    fromChain: String(chainId(pair.originNetwork)), toChain: String(chainId(pair.destinationNetwork)),
    fromToken: pair.tokenIn.toLowerCase(), toToken: pair.tokenOut.toLowerCase(), fromAmount: units,
    fromAddress: PREVIEW_POCKET, toAddress: PREVIEW_POCKET, integrator: "seeds-honest-money",
    fee: "0", allowExchanges: "none", allowBridges: "across",
  });
  try {
    const result = checkedLifiPreview(await read(params), pair, units, PREVIEW_POCKET);
    requireEthereumMinimum(true, result.inputUsd);
    return result;
  } catch (error) {
    if (error instanceof z.ZodError) throw new Error("LI.FI returned incomplete or changed route information. Seeds refused the price. No coins were sent.");
    throw error;
  }
}
