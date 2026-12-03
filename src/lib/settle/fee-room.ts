/** Native sends must leave the worst-case network fee, not merely a positive balance. */
export function evmFeeRoomProblem(have: number | null, amount: number, native: boolean, fee: number | null, symbol: string) {
  if (have == null || fee == null || !Number.isFinite(have) || !Number.isFinite(fee) || fee <= 0) return "Couldn't check the network fee. Nothing was sent.";
  return have - (native ? amount : 0) + 1e-12 < fee
    ? `Leave about ${fee.toPrecision(3)} ${symbol} for the network fee, or add more first.` : null;
}