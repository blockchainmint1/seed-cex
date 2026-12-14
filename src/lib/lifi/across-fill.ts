/**
 * Match an Across deposit (origin SpokePool FundsDeposited) to its destination fill (FilledRelay).
 * Pure: takes receipt logs, returns the proven fill or throws. Event signatures and SpokePool
 * addresses were checked against live Ethereum and Base logs on Dec 14 2026.
 */
export const ACROSS_SPOKE_POOL = {
  ethereum: "0x5c7bcd6e7de5423a257d81b442095a1a6ced35c5",
  base: "0x09aea4b2242abc8bb4bb78d537a67a245a7bec64",
} as const;
export const FUNDS_DEPOSITED = "0x32ed1a409ef04c7b0227189c3a103dc5ac10e775a15b785dcc510201f7c25ad3";
export const FILLED_RELAY = "0x44b559f101f8fbcc8a0ea43fa91a05a729a5ea6e14a7c75aa750374690137208";

type Network = keyof typeof ACROSS_SPOKE_POOL;
export type AcrossLog = { address: string; topics: string[]; data: string };
export type AcrossDeposit = { depositId: string; inputToken: string; outputToken: string; inputAmount: bigint; outputAmount: bigint; fillDeadline: string; depositor: string; recipient: string };

const CHAIN: Record<Network, bigint> = { ethereum: 1n, base: 8453n };
const ZERO_WORD = "0".repeat(64);
const words = (data: string, min: number) => {
  if (!/^0x[0-9a-f]*$/i.test(data) || (data.length - 2) % 64) throw new Error("Across event data is malformed.");
  const out = (data.slice(2).toLowerCase().match(/.{64}/g) ?? []);
  if (out.length < min) throw new Error("Across event data is truncated.");
  return out;
};
const addr = (w: string) => { if (!w.startsWith("0".repeat(24))) throw new Error("Across event names a non-EVM address."); return `0x${w.slice(24)}`; };
const word = (a: string) => a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
const topic = (t: string | undefined) => (t ?? "").toLowerCase().replace(/^0x/, "");

/** The single Across deposit in the origin receipt, from the pinned origin SpokePool to the right destination. */
export function acrossDepositFromLogs(logs: AcrossLog[], origin: Network, destination: Network): AcrossDeposit {
  const found = logs.filter((l) => l.address.toLowerCase() === ACROSS_SPOKE_POOL[origin] && l.topics[0]?.toLowerCase() === FUNDS_DEPOSITED);
  if (found.length !== 1) throw new Error(found.length ? "The origin payment holds more than one Across deposit. The transfer needs review." : "The origin payment holds no Across deposit. The transfer needs review.");
  const l = found[0]!;
  if (l.topics.length !== 4 || BigInt(`0x${topic(l.topics[1])}`) !== CHAIN[destination]) throw new Error("The Across deposit names the wrong destination network. The transfer needs review.");
  const w = words(l.data, 10);
  return { depositId: topic(l.topics[2]), inputToken: addr(w[0]!), outputToken: addr(w[1]!), inputAmount: BigInt(`0x${w[2]}`), outputAmount: BigInt(`0x${w[3]}`),
    fillDeadline: w[5]!, depositor: addr(topic(l.topics[3])), recipient: addr(w[7]!) };
}

/** Prove the destination receipt fills exactly this deposit and pays the member's pocket at least the minimum. */
export function matchAcrossFill(input: { logs: AcrossLog[]; deposit: AcrossDeposit; origin: Network; destination: Network; tokenIn: string; tokenOut: string; pocket: string; minimumUnits: bigint }): { outputAmount: bigint } {
  const { deposit: d } = input;
  const pocket = input.pocket.toLowerCase();
  if (d.recipient !== pocket || d.inputToken !== input.tokenIn.toLowerCase() || d.outputToken !== input.tokenOut.toLowerCase() || d.outputAmount < input.minimumUnits) {
    throw new Error("The Across deposit does not match the agreed coin, pocket or minimum. The transfer needs review.");
  }
  const fills = input.logs.filter((l) => l.address.toLowerCase() === ACROSS_SPOKE_POOL[input.destination] && l.topics[0]?.toLowerCase() === FILLED_RELAY
    && BigInt(`0x${topic(l.topics[1]) || "0"}`) === CHAIN[input.origin] && topic(l.topics[2]) === d.depositId);
  if (fills.length !== 1) throw new Error("The destination payment is not the Across delivery of this deposit. The transfer needs review.");
  const w = words(fills[0]!.data, 15);
  const same = w[0] === word(d.inputToken) && w[1] === word(d.outputToken) && BigInt(`0x${w[2]}`) === d.inputAmount && BigInt(`0x${w[3]}`) === d.outputAmount
    && w[5] === d.fillDeadline && w[8] === word(d.depositor) && w[9] === word(d.recipient);
  if (!same) throw new Error("The Across delivery differs from the deposit. The transfer needs review.");
  if (w[10] !== ZERO_WORD || w[12] !== ZERO_WORD) throw new Error("The Across delivery carried a contract call. The transfer needs review.");
  if (w[11] !== word(pocket)) throw new Error("The Across delivery paid a different address. The transfer needs review.");
  const paid = BigInt(`0x${w[13]}`);
  if (paid < input.minimumUnits) throw new Error("The Across delivery paid less than the agreed minimum. The transfer needs review.");
  return { outputAmount: paid };
}
