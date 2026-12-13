import { z } from "zod";
import { isNativeUsdcPair, type BridgePreview, type EvmBridgeNetwork, type EvmBridgePair } from "@/lib/bridge";

export const CIRCLE_IRIS_API = "https://iris-api.circle.com";
export const CCTP_DOMAIN: Record<EvmBridgeNetwork, number> = { ethereum: 0, base: 6 };
export const CCTP_STANDARD_FINALITY = 2000;
export const CCTP_FAST_FINALITY = 1000;
export const CCTP_EXECUTION_BLOCKER = "Circle CCTP is price-preview only while its approval, burn, attestation, destination mint and recovery checks undergo independent review. No coins were sent.";

const feeAnswer = z.array(z.object({
  finalityThreshold: z.number().int(),
  minimumFee: z.number().finite().nonnegative().max(10_000),
}));

export function circleUnits(amount: string): string {
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(amount)) throw new Error("Enter a valid USDC amount with at most 6 decimal places.");
  const [whole = "0", fraction = ""] = amount.split(".");
  const units = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0") || "0");
  if (units <= 0n) throw new Error("Enter an amount above zero.");
  return units.toString();
}

/** Circle returns fee rates in basis points, including decimals such as 1.3. */
export function circleFeeUnits(amount: bigint, basisPoints: number): bigint {
  const text = String(basisPoints);
  if (!/^\d{1,5}(\.\d{1,6})?$/.test(text)) throw new Error("Circle returned a fee Seeds could not verify.");
  const [whole = "0", fraction = ""] = text.split(".");
  const scale = BigInt(fraction.length);
  const numerator = BigInt(whole) * 10n ** scale + BigInt(fraction || "0");
  const denominator = 10_000n * 10n ** scale;
  const product = amount * numerator;
  // Round the fee up, never the member's expected payout up.
  return product === 0n ? 0n : (product + denominator - 1n) / denominator;
}

export function checkedCirclePreview(raw: unknown, pair: EvmBridgePair, amountUnits: string, inputUsd: number | null): BridgePreview {
  if (!isNativeUsdcPair(pair)) throw new Error("Circle CCTP here supports native USDC between Ethereum and Base only.");
  const answers = feeAnswer.parse(raw);
  const standard = answers.find((f) => f.finalityThreshold === CCTP_STANDARD_FINALITY);
  const fast = answers.find((f) => f.finalityThreshold === CCTP_FAST_FINALITY);
  if (!standard || !fast) throw new Error("Circle did not return both Standard and Fast transfer terms. No coins were sent.");
  const amount = BigInt(amountUnits);
  const fee = circleFeeUnits(amount, standard.minimumFee);
  if (fee > amount) throw new Error("Circle returned a fee larger than the transfer. No coins were sent.");
  const out = amount - fee;
  return {
    provider: "circle",
    rail: "Circle CCTP v2 Standard",
    expectedOut: Number(out) / 1e6,
    minimumOut: Number(out) / 1e6,
    inputUsd,
    fees: [{ label: "Circle Standard transfer fee", amount: Number(fee) / 1e6, symbol: "USDC", usd: null }],
    gasUsd: null,
    seconds: null,
    executable: false,
    blocker: CCTP_EXECUTION_BLOCKER,
    note: `Official Circle burn-and-mint route. Standard typically takes about 15–19 minutes for attestation (not a deadline); its current Circle transfer fee is ${standard.minimumFee} basis points and network gas is separate. Circle's current Fast Transfer rate is ${fast.minimumFee} basis points.`,
  };
}
