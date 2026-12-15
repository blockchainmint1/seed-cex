import type { EvmBridgePair } from "@/lib/bridge";

const START = "0xa1f1ce43";
const SWAP_AND_START = "0x1794958f";
const ZERO = `0x${"0".repeat(40)}`;
/** LI.FI's published FeeForwarder (lifinance/contracts deployments, same address on Ethereum and Base). */
export const LIFI_FEE_FORWARDER = "0xde2b920506ee931a6a2abdf566526220214fbbae";
/** forwardERC20Fees(address,(address,uint256)[]) */
const FORWARD_ERC20_FEES = "332d746b";
/** LI.FI's own fee may never take more than this share of the amount (its fixed fee is 0.25%). */
export const LIFI_MAX_SOURCE_FEE_BPS = 100n;
const MULTIPLIER_BASE = 10n ** 18n;

/**
 * The only source step Seeds accepts before the Across deposit: one call to LI.FI's FeeForwarder that
 * moves an exact, capped amount of the same coin. Returns the total fee it takes.
 */
function checkedSourceFee(abi: AbiReader, swaps: number, tokenIn: string, amountUnits: bigint): bigint {
  if (abi.uint(swaps, 0) !== 1n) throw new Error("LI.FI added more than one source step. Nothing was sent.");
  const items = swaps + 64;
  const s = abi.offset(items, items, 0);
  const token = tokenIn.toLowerCase();
  if (abi.address(s, 0) !== LIFI_FEE_FORWARDER || abi.address(s, 1) !== LIFI_FEE_FORWARDER) throw new Error("LI.FI's source step calls a contract Seeds has not qualified. Nothing was sent.");
  if (abi.address(s, 2) !== token || abi.address(s, 3) !== token) throw new Error("LI.FI's source step changes the coin. Nothing was sent.");
  if (abi.uint(s, 4) !== amountUnits) throw new Error("LI.FI's source step takes a different amount than you approved. Nothing was sent.");
  if (!abi.bool(s, 6)) throw new Error("LI.FI's source step is not a plain deposit. Nothing was sent.");
  const call = abi.bytes(s, 5);
  const words = (call.length - 8) / 64;
  if (call.slice(0, 8).toLowerCase() !== FORWARD_ERC20_FEES || !Number.isInteger(words) || words < 5) throw new Error("LI.FI's source step is not its fee collection. Nothing was sent.");
  const at = (i: number) => call.slice(8 + i * 64, 72 + i * 64);
  const count = BigInt(`0x${at(2)}`);
  if (at(0) !== ownWord(token) || BigInt(`0x${at(1)}`) !== 64n || count < 1n || count > 3n || BigInt(words) !== 3n + count * 2n) throw new Error("LI.FI's fee collection has an unexpected shape. Nothing was sent.");
  let total = 0n;
  for (let i = 0; i < Number(count); i++) {
    const recipient = at(3 + i * 2), amount = BigInt(`0x${at(4 + i * 2)}`);
    if (!/^0{24}/.test(recipient) || /^0+$/.test(recipient) || amount <= 0n || amount > amountUnits) throw new Error("LI.FI's fee collection has an invalid entry. Nothing was sent.");
    total += amount;
  }
  if (total * 10_000n > amountUnits * LIFI_MAX_SOURCE_FEE_BPS) throw new Error("LI.FI's fee is higher than Seeds allows. Nothing was sent.");
  return total;
}
const ownWord = (address: string) => address.slice(2).toLowerCase().padStart(64, "0");

class AbiReader {
  readonly body: string;
  constructor(data: string) {
    if (!/^0x[0-9a-f]+$/i.test(data) || data.length < 10 || (data.length - 10) % 64) throw new Error("LI.FI returned malformed calldata.");
    this.body = data.slice(10);
  }
  word(start: number, index: number): string {
    const at = start + index * 64;
    if (!Number.isSafeInteger(at) || at < 0 || at + 64 > this.body.length) throw new Error("LI.FI calldata is truncated.");
    return this.body.slice(at, at + 64);
  }
  uint(start: number, index: number): bigint { return BigInt(`0x${this.word(start, index)}`); }
  offset(base: number, start: number, index: number): number {
    const bytes = this.uint(start, index);
    const chars = Number(bytes * 2n);
    if (!Number.isSafeInteger(chars) || chars < 0 || chars > this.body.length) throw new Error("LI.FI calldata offset is invalid.");
    return base + chars;
  }
  address(start: number, index: number): string { return `0x${this.word(start, index).slice(-40)}`.toLowerCase(); }
  bool(start: number, index: number): boolean {
    const value = this.uint(start, index);
    if (value !== 0n && value !== 1n) throw new Error("LI.FI returned an invalid boolean.");
    return value === 1n;
  }
  bytes(start: number, index: number): string {
    const tail = this.offset(start, start, index);
    const length = Number(this.uint(tail, 0));
    if (!Number.isSafeInteger(length) || length < 0 || tail + 64 + length * 2 > this.body.length) throw new Error("LI.FI byte field is invalid.");
    return this.body.slice(tail + 64, tail + 64 + length * 2);
  }
  string(start: number, index: number): string {
    const hex = this.bytes(start, index);
    if (hex.length > 400) throw new Error("LI.FI text field is too long.");
    return new TextDecoder().decode(new Uint8Array((hex.match(/../g) ?? []).map((x) => parseInt(x, 16))));
  }
}

/** Decode and qualify LI.FI's AcrossFacetV4 call: the plain deposit, or the deposit after one LI.FI fee collection. */
export function checkAcrossLifiCalldata(input: {
  data: string; pair: EvmBridgePair; amountUnits: bigint; minimumUnits: bigint; pocket: string; nowSeconds?: number;
}): void {
  const selector = input.data.slice(0, 10).toLowerCase();
  if (selector !== START && selector !== SWAP_AND_START) throw new Error("LI.FI's Across route uses an unrecognised transaction. Nothing was sent.");
  const withFee = selector === SWAP_AND_START;
  const abi = new AbiReader(input.data);
  const bridge = Number(abi.uint(0, 0) * 2n);
  const across = Number(abi.uint(0, selector === START ? 1 : 2) * 2n);
  if (bridge < 0 || across < 0 || bridge >= abi.body.length || across >= abi.body.length) throw new Error("LI.FI bridge offsets are invalid.");
  if (abi.address(bridge, 3) !== ZERO) throw new Error("LI.FI added a referrer. Nothing was sent.");
  if (abi.address(bridge, 4) !== input.pair.tokenIn.toLowerCase()) throw new Error("LI.FI's transaction sends the wrong coin.");
  if (abi.address(bridge, 5) !== input.pocket.toLowerCase()) throw new Error("LI.FI's transaction names a different recipient.");
  const bridgeAmount = abi.uint(bridge, 6);
  if ((selector === START && bridgeAmount !== input.amountUnits) || bridgeAmount <= 0n || bridgeAmount > input.amountUnits || bridgeAmount < input.minimumUnits) {
    throw new Error("LI.FI's transaction amount changed or falls below the agreed minimum.");
  }
  const destinationChain = input.pair.destinationNetwork === "ethereum" ? 1n : 8453n;
  if (abi.uint(bridge, 7) !== destinationChain) throw new Error("LI.FI's transaction uses the wrong destination network.");
  if (abi.bool(bridge, 8) !== withFee || abi.bool(bridge, 9)) throw new Error("LI.FI's transaction contains unapproved swap or destination-call steps.");
  if (withFee) {
    // The contract refuses unless at least bridgeAmount is left after the fee, then deposits what is left.
    const fee = checkedSourceFee(abi, abi.offset(0, 0, 1), input.pair.tokenIn, input.amountUnits);
    if (bridgeAmount + fee !== input.amountUnits) throw new Error("LI.FI's fee and bridged amount do not add up to what you approved. Nothing was sent.");
    // On this path the contract ignores the stated payout and pays (amount left × multiplier) / 1e18.
    const multiplier = abi.uint(across, 5);
    if (multiplier <= 0n || multiplier > MULTIPLIER_BASE || (bridgeAmount * multiplier) / MULTIPLIER_BASE < input.minimumUnits) throw new Error("Across calldata does not protect the agreed minimum payout.");
  }
  if (abi.string(bridge, 1).toLowerCase() !== "across") throw new Error("LI.FI's calldata names a different bridge.");
  if (abi.string(bridge, 2) !== "seeds-honest-money") throw new Error("LI.FI's transaction has a different integrator identity.");

  if (abi.word(across, 0) !== ownWord(input.pocket) || abi.word(across, 1) !== ownWord(input.pocket)) throw new Error("Across would pay or refund somewhere other than your pocket.");
  if (abi.word(across, 2) !== ownWord(input.pair.tokenIn) || abi.word(across, 3) !== ownWord(input.pair.tokenOut)) throw new Error("Across calldata contains the wrong USDC contracts.");
  if (abi.uint(across, 4) < input.minimumUnits || input.minimumUnits <= 0n) throw new Error("Across calldata does not protect the agreed minimum payout.");
  if (abi.bytes(across, 10) !== "") throw new Error("Across added a destination contract call. Nothing was sent.");
  const fillDeadline = abi.uint(across, 8);
  if (input.nowSeconds != null && fillDeadline <= BigInt(input.nowSeconds)) throw new Error("This Across transaction has expired. Get a fresh quote.");

}
