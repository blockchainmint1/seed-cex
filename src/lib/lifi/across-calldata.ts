import type { EvmBridgePair } from "@/lib/bridge";

const START = "0xa1f1ce43";
const SWAP_AND_START = "0x1794958f";
const ZERO = `0x${"0".repeat(40)}`;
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

/** Decode and qualify LI.FI's AcrossFacetV4 call, including any source-fee calls. */
export function checkAcrossLifiCalldata(input: {
  data: string; pair: EvmBridgePair; amountUnits: bigint; minimumUnits: bigint; pocket: string; nowSeconds?: number;
}): void {
  const selector = input.data.slice(0, 10).toLowerCase();
  if (selector !== START) {
    if (selector === SWAP_AND_START) throw new Error("LI.FI's source-fee call variant is not qualified for execution. Ask for a simple Across transfer. Nothing was sent.");
    throw new Error("LI.FI's Across route uses an unrecognised transaction. Nothing was sent.");
  }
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
  if (abi.bool(bridge, 8) || abi.bool(bridge, 9)) throw new Error("LI.FI's transaction contains unapproved swap or destination-call steps.");
  if (abi.string(bridge, 1).toLowerCase() !== "across") throw new Error("LI.FI's calldata names a different bridge.");
  if (abi.string(bridge, 2) !== "seeds-honest-money") throw new Error("LI.FI's transaction has a different integrator identity.");

  if (abi.word(across, 0) !== ownWord(input.pocket) || abi.word(across, 1) !== ownWord(input.pocket)) throw new Error("Across would pay or refund somewhere other than your pocket.");
  if (abi.word(across, 2) !== ownWord(input.pair.tokenIn) || abi.word(across, 3) !== ownWord(input.pair.tokenOut)) throw new Error("Across calldata contains the wrong USDC contracts.");
  if (abi.uint(across, 4) < input.minimumUnits || input.minimumUnits <= 0n) throw new Error("Across calldata does not protect the agreed minimum payout.");
  if (abi.bytes(across, 10) !== "") throw new Error("Across added a destination contract call. Nothing was sent.");
  const fillDeadline = abi.uint(across, 8);
  if (input.nowSeconds != null && fillDeadline <= BigInt(input.nowSeconds)) throw new Error("This Across transaction has expired. Get a fresh quote.");

}
