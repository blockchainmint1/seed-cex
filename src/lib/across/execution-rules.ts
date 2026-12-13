import { z } from "zod";
import { acrossChainId, acrossToken, type AcrossPair } from "./rules";

const address = z.string().regex(/^0x[0-9a-f]{40}$/i);
const units = z.string().regex(/^\d{1,78}$/);
const hexData = z.string().regex(/^0x[0-9a-f]*$/i);
const evmOnly = z.literal("evm").optional();

/** One step Across asks the member's pocket to take. Anything Seeds doesn't recognise fails closed. */
const action = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("approve_token"), id: z.enum(["approval", "approval-reset"]), chainId: z.number().int(), tokenAddress: address, spender: address, amount: units, ecosystem: evmOnly }),
  z.object({ kind: z.literal("sign_typed_data"), id: z.string().min(1).max(60), chainId: z.number().int(), ecosystem: z.enum(["evm", "solana", "tron"]).optional() }),
  z.object({ kind: z.literal("send_transaction"), id: z.string().min(1).max(60), chainId: z.number().int(), to: address, data: hexData, value: units, ecosystem: evmOnly }),
  z.object({ kind: z.literal("submit_execution"), id: z.literal("submit-execution"), inputs: z.array(z.string().min(1).max(60)) }),
]);

export type AcrossAction = z.infer<typeof action>;

const tokenRef = z.object({ chainId: z.number().int(), address, decimals: z.number().int().min(0).max(36) });
const account = z.object({ address, chain: z.object({ chainId: z.number().int() }) });

const quote = z.object({
  orderId: z.string().min(1).max(200),
  amountType: z.literal("exact_input"),
  expiresAt: z.string().datetime({ offset: true }),
  origin: z.object({ token: tokenRef, amount: units, maxAmount: units, depositor: account }),
  destination: z.object({ token: tokenRef, amount: units, minAmount: units, recipient: account }),
  refundTo: z.array(z.object({ token: tokenRef, refundAddress: account })).min(1),
  fee: z.object({ appFee: z.object({ amount: units }) }),
  nextActions: z.array(z.unknown()).min(1),
  attestation: z.object({
    scheme: z.literal("eip712"),
    signer: address,
    signature: z.string().regex(/^0x[0-9a-f]{130}$/i),
    typedData: z.unknown(),
  }).optional(),
});

export type AcrossExecutionCheck = {
  quote: unknown;
  pair: AcrossPair;
  /** Input amount in base units, exactly what the member approved. */
  amount: string;
  /** The member's own EVM pocket: it must be the sender, the receiver and the refund target. */
  pocket: string;
  /** Across' attestation signer, pinned in Seeds' own settings. Never taken from the response. */
  pinnedSigner: string | null;
  /** Address recovered from the quote's signature over its own typed data. */
  recoveredSigner: string | null;
  now?: number;
};

export type AcrossExecutionPlan = {
  orderId: string;
  expiresAt: string;
  actions: AcrossAction[];
  /** True when the results must be POSTed to Across' executions endpoint. */
  needsSubmission: boolean;
};

const REFUSED = "Across returned terms Seeds could not verify. Nothing was sent.";

/**
 * Pure gate: turns a quoted offer into an ordered plan, or refuses.
 * No network, no keys, no sends — the caller supplies the signature it already recovered.
 */
export function checkAcrossExecution(input: AcrossExecutionCheck): AcrossExecutionPlan {
  let q: z.infer<typeof quote>;
  try {
    q = quote.parse(input.quote);
  } catch {
    throw new Error(REFUSED);
  }
  const now = input.now ?? Date.now();
  const pocket = input.pocket.toLowerCase();
  const originChain = acrossChainId(input.pair.originNetwork);
  const destinationChain = acrossChainId(input.pair.destinationNetwork);

  if (!input.pinnedSigner) throw new Error("Seeds has no Across signing key pinned yet, so it cannot check the offer's signature. Nothing was sent.");
  if (!q.attestation) throw new Error("Across did not sign this offer, so Seeds cannot check it. Nothing was sent.");
  if (!input.recoveredSigner) throw new Error("Seeds could not recover the signature on this offer. Nothing was sent.");
  if (input.recoveredSigner.toLowerCase() !== input.pinnedSigner.toLowerCase()) throw new Error("Across' signature on this offer does not match the key Seeds trusts. Nothing was sent.");

  const same = (t: z.infer<typeof tokenRef>, chain: number, expected: string) => t.chainId === chain && t.address.toLowerCase() === acrossToken(expected);
  const own = (a: z.infer<typeof account>, chain: number) => a.address.toLowerCase() === pocket && a.chain.chainId === chain;

  if (!same(q.origin.token, originChain, input.pair.tokenIn) || !same(q.destination.token, destinationChain, input.pair.tokenOut)) throw new Error(REFUSED);
  if (q.origin.amount !== input.amount || q.origin.maxAmount !== input.amount) throw new Error("Across priced a different amount than the one you approved. Nothing was sent.");
  if (!own(q.origin.depositor, originChain) || !own(q.destination.recipient, destinationChain)) throw new Error("Across would move coins from, or pay them to, an address that is not your pocket. Nothing was sent.");
  if (q.refundTo.some((r) => !own(r.refundAddress, r.refundAddress.chain.chainId) || r.token.chainId !== r.refundAddress.chain.chainId)) throw new Error("Across would refund to an address that is not your pocket. Nothing was sent.");
  if (BigInt(q.destination.minAmount) <= 0n || BigInt(q.destination.amount) < BigInt(q.destination.minAmount)) throw new Error("Across returned an invalid minimum payout. Nothing was sent.");
  if (BigInt(q.fee.appFee.amount) !== 0n) throw new Error("Across added a Seeds fee to this offer. Nothing was sent.");
  if (Date.parse(q.expiresAt) <= now) throw new Error("This Across offer has expired. Get a fresh price. Nothing was sent.");

  const actions: AcrossAction[] = [];
  for (const raw of q.nextActions) {
    const parsed = action.safeParse(raw);
    if (!parsed.success) throw new Error("Across asked for a step Seeds doesn't recognise. Nothing was sent.");
    if (parsed.data.kind !== "submit_execution" && parsed.data.ecosystem && parsed.data.ecosystem !== "evm") throw new Error("Across asked for a step on a network Seeds doesn't sign for. Nothing was sent.");
    actions.push(parsed.data);
  }

  const last = actions[actions.length - 1];
  if (!last) throw new Error("Across returned no steps to carry out. Nothing was sent.");
  const submitIndex = actions.findIndex((a) => a.kind === "submit_execution");
  if (submitIndex >= 0 && submitIndex !== actions.length - 1) throw new Error("Across put its submission step in the middle of the order. Nothing was sent.");
  const needsSubmission = submitIndex === actions.length - 1;

  const second = actions[1];
  const prefundedOnly = actions.length === 2 && actions[0]?.kind === "approve_token" && second !== undefined && second.kind === "send_transaction" && second.id === "prefunded-store";
  if (!needsSubmission && !prefundedOnly) throw new Error("Across returned a set of steps Seeds doesn't know how to complete. Nothing was sent.");

  const ids = new Set<string>();
  for (const a of actions) {
    if (a.kind === "submit_execution") continue;
    if (ids.has(a.id)) throw new Error("Across repeated the same step twice. Nothing was sent.");
    ids.add(a.id);
    if (a.chainId !== originChain) throw new Error("Across asked for a step on a network other than the one your coins are on. Nothing was sent.");
  }

  const resetIndex = actions.findIndex((a) => a.kind === "approve_token" && a.id === "approval-reset");
  const approvalIndex = actions.findIndex((a) => a.kind === "approve_token" && a.id === "approval");
  if (resetIndex >= 0 && approvalIndex >= 0 && resetIndex > approvalIndex) throw new Error("Across asked for the allowance reset after the approval. Nothing was sent.");

  for (const a of actions) {
    if (a.kind !== "approve_token") continue;
    if (a.tokenAddress.toLowerCase() !== acrossToken(input.pair.tokenIn)) throw new Error("Across asked to approve a coin other than the one you are sending. Nothing was sent.");
    if (BigInt(a.amount) > BigInt(q.origin.maxAmount)) throw new Error("Across asked for an allowance larger than the amount you approved. Nothing was sent.");
    if (/^0x0{40}$/i.test(a.spender)) throw new Error("Across asked to approve an empty spending address. Nothing was sent.");
  }

  if (needsSubmission && last.kind === "submit_execution") {
    for (const id of last.inputs) if (!ids.has(id)) throw new Error("Across's submission step refers to a step that isn't in the offer. Nothing was sent.");
  }

  return { orderId: q.orderId, expiresAt: q.expiresAt, actions, needsSubmission };
}
