import { z } from "zod";
import { BridgeReadUnavailable, bridgeFetch } from "@/lib/evm-bridge/recovery";
import { isNativeUsdcPair, type EvmBridgeNetwork, type EvmBridgePair } from "@/lib/bridge";
import { requireEthereumMinimum } from "@/lib/swap/minimum";
import { tokenMarket } from "@/lib/dex/market.server";
import { CCTP_DOMAIN, CIRCLE_IRIS_API, checkedCirclePreview, circleUnits } from "./rules";

export async function circleFeeRead(origin: EvmBridgeNetwork, destination: EvmBridgeNetwork): Promise<unknown> {
  const response = await bridgeFetch(`${CIRCLE_IRIS_API}/v2/burn/USDC/fees/${CCTP_DOMAIN[origin]}/${CCTP_DOMAIN[destination]}`, {
    headers: { Accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    if (response.status === 429) throw new Error("Circle is busy with too many price requests. Wait a minute and try again. No coins were sent.");
    throw new Error(`Circle could not price this CCTP transfer (response ${response.status}). Try again shortly. No coins were sent.`);
  }
  return response.json();
}

export async function previewCircle(pair: EvmBridgePair, amount: string, read: typeof circleFeeRead = circleFeeRead, readMarket: typeof tokenMarket = tokenMarket) {
  if (!isNativeUsdcPair(pair)) throw new Error("Previews support native USDC between Ethereum and Base only.");
  const units = circleUnits(amount);
  try {
    const [raw, market] = await Promise.all([
      read(pair.originNetwork, pair.destinationNetwork),
      readMarket(pair.originNetwork, pair.tokenIn, { fresh: true }),
    ]);
    const price = market?.priceUsd;
    const inputUsd = price != null && Number.isFinite(price) && price > 0 ? Number(amount) * price : null;
    const result = checkedCirclePreview(raw, pair, units, inputUsd);
    if (inputUsd == null) throw new BridgeReadUnavailable("Circle could not read the transfer’s dollar value. No coins were sent.");
    requireEthereumMinimum(true, inputUsd);
    return result;
  } catch (error) {
    if (error instanceof z.ZodError) throw new Error("Circle returned incomplete CCTP fee information. Seeds refused the price. No coins were sent.");
    throw error;
  }
}
