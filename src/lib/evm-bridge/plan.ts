import type { EvmBridgePair } from "@/lib/bridge";

export type EvmBridgeProvider = "circle" | "lifi";
export type EvmBridgeCall = { to: string; data: string; value: bigint };
export type EvmBridgePlan = {
  provider: EvmBridgeProvider;
  tool: string;
  pair: EvmBridgePair;
  amount: string;
  amountUnits: string;
  expectedUnits: string;
  minimumUnits: string;
  shownOut: number;
  amountUsd: number;
  approvalAddress: string;
  originCall: EvmBridgeCall;
  terms: Record<string, unknown>;
};

export const evmBridgeJson = (plan: EvmBridgePlan): Record<string, unknown> => ({
  ...plan.terms,
  originCall: { to: plan.originCall.to, data: plan.originCall.data, value: `0x${plan.originCall.value.toString(16)}` },
  approvalAddress: plan.approvalAddress,
});
