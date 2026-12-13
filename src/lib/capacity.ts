export type CapacityOwner = { kind: string; id: string };

export type CapacityHoldRow = {
  id: string;
  user_id: string;
  owner_kind: string;
  owner_id: string;
  phase: string;
  asset: string;
  source_address: string;
  amount: number | string;
  released_at: string | null;
};

export type CapacityItem = {
  phase: string;
  asset: string;
  address: string;
  amount: number;
  /** Replace a remaining-fee estimate after a prior transaction confirms. */
  replace?: boolean;
  readBalance: () => Promise<number | null>;
};

export type ObservedCapacityItem = {
  phase: string;
  asset: string;
  source_address: string;
  amount: string;
  observed_balance: string;
  session: string;
  replace?: boolean;
};

export const capacityAsset = (asset: string) => asset.trim().toUpperCase();
export const capacityAddress = (address: string) => {
  const clean = address.trim();
  return /^0x[0-9a-fA-F]+$/.test(clean) ? clean.toLowerCase() : clean;
};
export const capacityKey = (asset: string, address: string) => `${capacityAsset(asset)}\0${capacityAddress(address)}`;

/** Exact 18-decimal accounting, rounding every reserved amount up. */
function decimalUnits(value: number) {
  if (!Number.isFinite(value) || value < 0) throw new Error("Invalid capacity amount");
  const [mantissa = "0", exponent = "0"] = value.toString().toLowerCase().split("e");
  const [whole = "0", fraction = ""] = mantissa.split(".");
  const digits = BigInt(whole + fraction), power = 18 + Number(exponent) - fraction.length;
  if (power >= 0) return digits * 10n ** BigInt(power);
  const divisor = 10n ** BigInt(-power);
  return digits / divisor + (digits % divisor !== 0n ? 1n : 0n);
}

export function capacityHeldForAsset(
  rows: CapacityHoldRow[],
  asset: string,
  opts: { address?: string; exceptRouteId?: string; exceptOwner?: CapacityOwner } = {},
) {
  const wanted = capacityAsset(asset);
  const address = opts.address === undefined ? undefined : capacityAddress(opts.address);
  const units = rows.filter((row) => row.released_at === null)
    .filter((row) => capacityAsset(row.asset) === wanted)
    .filter((row) => address === undefined || capacityAddress(row.source_address) === address)
    .filter((row) => !(opts.exceptRouteId && row.owner_kind === "tsd_route" && row.owner_id === opts.exceptRouteId))
    .filter((row) => !(opts.exceptOwner && row.owner_kind === opts.exceptOwner.kind && row.owner_id === opts.exceptOwner.id))
    .reduce((sum, row) => sum + decimalUnits(Number(row.amount)), 0n);
  return Number(units) / 1e18;
}
