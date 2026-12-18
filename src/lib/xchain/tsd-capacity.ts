import { capacityAddress, capacityAsset } from "@/lib/capacity";
import { tsdCoinHolds, type TsdHoldRoute } from "./tsd-holds";

export type TsdCapacityRoute = TsdHoldRoute & {
  txc_address: string;
  evm_address: string;
  coin_address: string;
  approval_origin?: string;
};

/** The current durable claims for one route. New claims must be acquired separately. */
export function tsdCapacityExpectations(r: TsdCapacityRoute) {
  return tsdCoinHolds(r).filter((hold) =>
    // A mirrored sale's TSD input is already held by its P2P trade, never twice.
    !(r.approval_origin === "p2p_mirror" && hold.role === "input" && hold.asset === "TSD")
  ).map((hold) => {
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
