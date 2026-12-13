export type EvmBridgeNetwork = "ethereum" | "base";
export type EvmBridgePair = {
  originNetwork: EvmBridgeNetwork;
  destinationNetwork: EvmBridgeNetwork;
  tokenIn: string;
  tokenOut: string;
};

/** Native USDC, not bridged USDC.e or a ticker-only lookalike. */
export const NATIVE_USDC: Record<EvmBridgeNetwork, string> = {
  ethereum: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  base: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
};

export function isNativeUsdcPair(pair: EvmBridgePair): boolean {
  return pair.originNetwork !== pair.destinationNetwork
    && pair.tokenIn.toLowerCase() === NATIVE_USDC[pair.originNetwork]
    && pair.tokenOut.toLowerCase() === NATIVE_USDC[pair.destinationNetwork];
}

export type BridgeFee = { label: string; amount: number; symbol: string; usd: number | null };
export type BridgePreview = {
  provider: "circle" | "lifi";
  rail: string;
  expectedOut: number;
  minimumOut: number;
  inputUsd: number | null;
  fees: BridgeFee[];
  gasUsd: number | null;
  seconds: number | null;
  executable: false;
  blocker: string;
  note: string;
};
