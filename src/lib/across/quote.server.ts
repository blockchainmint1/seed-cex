import { z } from "zod";
import { requireEthereumMinimum } from "@/lib/swap/minimum";
import { ACROSS_ACCESS_BLOCKER, ACROSS_API, acrossChainId, acrossQuoteBody, acrossToken, acrossUnits, checkedAcrossPreview, checkedCapabilities, type AcrossPair } from "./rules";

/** Only capability and noncommitting price calls. No execution endpoint exists here. */
export async function acrossRead(path: string, body?: unknown): Promise<unknown> {
  const key = process.env["ACROSS_API_KEY"];
  if (!key) throw new Error(ACROSS_ACCESS_BLOCKER);
  const response = await fetch(`${ACROSS_API}${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json", "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: "manual", signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    // Never expose raw bodies: providers can echo request credentials or pocket data.
    if (response.status === 401 || response.status === 403) throw new Error("Across refused Seeds' developer access. The team needs to check the connection. No coins were sent.");
    if (response.status === 429) throw new Error("Across is busy with too many price requests. Wait a minute and get a new price. No coins were sent.");
    throw new Error(`Across could not price this pair (response ${response.status}). Try another coin or try again shortly. No coins were sent.`);
  }
  return response.json();
}

type AcrossReader = (path: string, body?: unknown) => Promise<unknown>;
/** The sample pocket is used for public previews only and can never authorize a transfer. */
const PREVIEW_POCKET = "0x000000000000000000000000000000000000dEaD";
export async function previewAcross(pair: AcrossPair, amount: string, read: AcrossReader = acrossRead) {
  if (pair.originNetwork === pair.destinationNetwork) throw new Error("Across cross-network prices need two different networks.");
  try {
    const params = new URLSearchParams({
      originChainId: String(acrossChainId(pair.originNetwork)), destinationChainId: String(acrossChainId(pair.destinationNetwork)),
      originToken: acrossToken(pair.tokenIn), destinationToken: acrossToken(pair.tokenOut), include: "tokens",
    });
    const metadata = checkedCapabilities(await read(`/v1/capabilities?${params}`), pair);
    const input = acrossUnits(amount, metadata.input.decimals);
    const result = checkedAcrossPreview(await read("/v1/quotes", acrossQuoteBody(pair, input, PREVIEW_POCKET)), pair, input, PREVIEW_POCKET, metadata);
    requireEthereumMinimum(true, result.inputUsd);
    return result;
  } catch (error) {
    if (error instanceof z.ZodError) throw new Error("Across returned incomplete price information. Seeds refused the price; try again shortly. No coins were sent.");
    throw error;
  }
}