import { capacityAddress, capacityAsset } from "@/lib/capacity";
import { tsdCoinHolds, type TsdHoldRoute } from "./tsd-holds";

export type TsdCapacityRoute = TsdHoldRoute & {
  txc_address: string;
  evm_address: string;
  coin_address: string;
};

/** The current durable claims for one route. New claims must be acquired separately. */
export function tsdCapacityExpectations(r: TsdCapacityRoute) {
  return tsdCoinHolds(r).map((hold) => {
    const asset = capacityAsset(hold.asset);
    const phase = hold.role;
    const address = asset === "TSD" || asset === "TXC"
      ? r.txc_address
      : phase === "input"
        ? r.coin_address
        : r.evm_address;
    return { phase, asset, source_address: capacityAddress(address), amount: hold.amount };
  });
}
