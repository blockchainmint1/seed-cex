import { createHash } from "node:crypto";
import { bytesToHex } from "@noble/hashes/utils.js";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database, Json } from "@/integrations/supabase/types";
import { isNativeUsdcPair, type EvmBridgeNetwork, type EvmBridgePair } from "@/lib/bridge";
import { approvalSteps } from "@/lib/dex/swap-rules";
import type { CapacityItem } from "@/lib/capacity";
import { messageFromLogs, usdcPaidFromLogs, type BridgeLog } from "@/lib/circle/execution-rules";
import { bridgeAdmissionProblem, bridgeRoleLossProblem, bridgeSigningProblem, shortTermsHash, EVM_BRIDGE_FINAL_CONFIRMATIONS, EVM_BRIDGE_NATIVE_ASSET, EVM_BRIDGE_OPEN_STATUSES, EVM_BRIDGE_USDC_ASSET, LIFI_EXECUTION_OPEN, LIFI_EXECUTION_PAUSED, LIFI_TESTER_OPEN, isEvmBridgeTerminal, nextBridgeAttemptDelayMs, requoteAllowed, type EvmBridgeTransactionKind } from "./rules";
import { BridgeReadUnavailable, bridgeClaimError, bridgeDestinationRecovery, bridgeDisplayError, bridgeEvidenceState, bridgeRead, loadBridgeReviewStates, resumeBridgeReview, type BridgeResumeStage } from "./recovery";
import { evmBridgeJson, type EvmBridgeCall, type EvmBridgePlan, type EvmBridgeProvider } from "./plan";

type Row = Database["public"]["Tables"]["evm_bridge_transfers"]["Row"];
type Patch = Database["public"]["Tables"]["evm_bridge_transfers"]["Update"];
type Evidence = Database["public"]["Tables"]["evm_bridge_payment_evidence"]["Row"];
const capacityFor = (id: string) => ({ kind: "evm_bridge" as const, id });

async function acquireBridgeCapacity(r: Row, items: CapacityItem[]) {
  const { observeAssetCapacity, abortObservedCapacity } = await import("@/lib/capacity.server");
  const observed = await observeAssetCapacity(r.user_id, items);
  if (!observed.length) return;
  const { error } = await supabaseAdmin.rpc("acquire_evm_bridge_capacity", { _id: r.id, _claim: r.claim_token!, _holds: observed });
  if (error) {
    await abortObservedCapacity(r.user_id, observed);
    throw new Error(clean(error.message));
  }
}

const clean = (message: string) => message.replace(/^.*?ERROR:\s*/i, "").trim();
const nowIso = () => new Date().toISOString();
const minutesSince = (iso: string) => (Date.now() - Date.parse(iso)) / 60_000;
const hex = (value: bigint) => `0x${value.toString(16)}`;

const storedCall = z.object({ to: z.string().regex(/^0x[0-9a-f]{40}$/i), data: z.string().regex(/^0x[0-9a-f]+$/i), value: z.string().regex(/^0x[0-9a-f]+$/i) });
function originCall(r: Row): EvmBridgeCall {
  const terms = r.terms as Record<string, unknown>;
  const call = storedCall.parse(terms["originCall"]);
  return { to: call.to, data: call.data, value: BigInt(call.value) };
}
function pairOf(r: Row): EvmBridgePair {
  const pair = { originNetwork: r.origin_network as EvmBridgeNetwork, destinationNetwork: r.destination_network as EvmBridgeNetwork, tokenIn: r.token_in, tokenOut: r.token_out };
  if (!isNativeUsdcPair(pair)) throw new Error("Stored bridge pair is not native USDC Ethereum ↔ Base. The transfer needs review.");
  return pair;
}

async function sameLink(r: Row) {
  const { loadLink } = await import("@/lib/xchain/send.server");
  const link = await loadLink(r.user_id);
  return link?.id === r.link_id && link.hasKey && link.mode === "access" && link.addresses.EVM?.toLowerCase() === r.from_address.toLowerCase() ? link : null;
}

async function planFor(provider: EvmBridgeProvider, pair: EvmBridgePair, amount: string, pocket: string): Promise<EvmBridgePlan> {
  if (provider === "circle") return (await import("@/lib/circle/execution.server")).circleExecutionPlan(pair, amount, pocket);
  if (!LIFI_EXECUTION_OPEN && !LIFI_TESTER_OPEN) throw new Error(LIFI_EXECUTION_PAUSED);
  return (await import("@/lib/lifi/execution.server")).lifiExecutionPlan(pair, amount, pocket);
}

async function feeBudget(network: EvmBridgeNetwork, gas: bigint): Promise<{ amount: number; fees: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } }> {
  const { dexNetworkFees } = await import("@/lib/dex/swap.server");
  const fees = await dexNetworkFees(network);
  if (!fees) throw new Error(`Could not read the ${network} network fee. Nothing was sent.`);
  const reserveMultiplier = network === "base" ? 1.5 : 1.25;
  return { amount: Number(gas * fees.maxFeePerGas) / 1e18 * reserveMultiplier, fees };
}

async function reserveDestinationFee(r: Row, replace = false) {
  if (r.provider !== "circle") return;
  const budget = await feeBudget(r.destination_network as EvmBridgeNetwork, 350_000n);
  const { fetchTokenBalance } = await import("@/lib/evm.server");
  const network = r.destination_network as EvmBridgeNetwork;
  await acquireBridgeCapacity(r, [{
    phase: "fee_destination", asset: EVM_BRIDGE_NATIVE_ASSET[network], address: r.from_address, amount: budget.amount, replace,
    readBalance: () => fetchTokenBalance(network, null, r.from_address, 18),
  }]);
}

/** Reserve the complete anticipated origin sequence before the owner approves. */
async function reserveOriginFees(r: Row) {
  const network = r.origin_network as EvmBridgeNetwork;
  const terms = r.terms as Record<string, unknown>;
  const spender = z.string().regex(/^0x[0-9a-f]{40}$/i).parse(terms["approvalAddress"]);
  const { evmRpc, fetchTokenBalance } = await import("@/lib/evm.server");
  const { encAllowance, decUint } = await import("@/lib/dex/abi");
  const allowanceHex = await evmRpc<string>(network, "eth_call", [{ to: r.token_in, data: encAllowance(r.from_address, spender) }, "latest"]);
  if (!allowanceHex) throw new Error("Could not read the USDC allowance before approval. Nothing was sent.");
  const steps = approvalSteps(r.token_in, spender, decUint(allowanceHex), BigInt(r.amount_in_units));
  const gas = new Map<EvmBridgeTransactionKind, bigint>([["origin", r.provider === "circle" ? 300_000n : 500_000n]]);
  if (steps.some((s) => s.reset)) gas.set("reset", 50_000n);
  if (steps.some((s) => !s.reset)) gas.set("approve", 70_000n);
  const items: CapacityItem[] = [];
  for (const [kind, units] of gas) {
    const budget = await feeBudget(network, units);
    items.push({ phase: `fee_${kind}`, asset: EVM_BRIDGE_NATIVE_ASSET[network], address: r.from_address, amount: budget.amount,
      readBalance: () => fetchTokenBalance(network, null, r.from_address, 18) });
  }
  await acquireBridgeCapacity(r, items);
}

export async function requestEvmBridge(userId: string, tester: boolean, provider: EvmBridgeProvider, pair: EvmBridgePair, amount: string, shownOut: number) {
  const admission = bridgeAdmissionProblem(provider, tester);
  if (admission) throw new Error(admission);
  if (!isNativeUsdcPair(pair)) throw new Error("This bridge supports native USDC between Ethereum and Base only.");
  const { withPocketSpendLock } = await import("@/lib/set-asides.server");
  return withPocketSpendLock(userId, async () => {
    const { loadLink } = await import("@/lib/xchain/send.server");
    const link = await loadLink(userId);
    const pocket = link?.addresses.EVM;
    if (!link?.hasKey || link.mode !== "access" || !pocket) throw new Error("Link an instant-access EVM trading pocket first.");
    const plan = await planFor(provider, pair, amount, pocket);
    if (!(shownOut > 0) || !requoteAllowed(BigInt(Math.round(shownOut * 1e6)), BigInt(plan.minimumUnits))) throw new Error("The bridge price moved more than 1%. Check the new quote and try again.");
    const { requireEthereumMinimum } = await import("@/lib/swap/minimum");
    requireEthereumMinimum(true, plan.amountUsd);
    const { legForEvmToken } = await import("@/lib/set-asides");
    const { pocketSpendProblem } = await import("@/lib/set-asides.server");
    const inputLeg = legForEvmToken(pair.originNetwork, pair.tokenIn);
    if (!inputLeg) throw new Error("The USDC spending rule could not be resolved. Nothing was sent.");
    const spendProblem = await pocketSpendProblem(userId, inputLeg, Number(amount), { address: pocket, network: pair.originNetwork });
    if (spendProblem) throw new Error(spendProblem);
    const { assertSwapLaneFree, coinLane: _coinLane } = await import("@/lib/swap/lanes.server");
    const { tokenLane } = await import("@/lib/swap/lanes");
    void _coinLane;
    await assertSwapLaneFree(userId, { kind: "evm_bridge", lanes: [tokenLane(pair.originNetwork, pair.tokenIn), tokenLane(pair.destinationNetwork, pair.tokenOut)].filter((x): x is string => !!x) });
    const terms = evmBridgeJson(plan);
    const termsHash = createHash("sha256").update(JSON.stringify(terms)).digest("hex");
    const { swapLimitsFor } = await import("@/lib/xchain/send-rules");
    const limits = swapLimitsFor(tester);
    const row = {
      user_id: userId, link_id: link.id, provider, tool: plan.tool, origin_network: pair.originNetwork, destination_network: pair.destinationNetwork,
      token_in: pair.tokenIn, token_out: pair.tokenOut, from_address: pocket, amount_in: Number(amount), amount_in_units: plan.amountUnits,
      expected_out_units: plan.expectedUnits, min_out_units: plan.minimumUnits, shown_out: plan.shownOut, amount_usd: plan.amountUsd, terms, terms_hash: termsHash,
    };
    const { data: id, error } = await supabaseAdmin.rpc("reserve_evm_bridge", { _row: row as unknown as Json, _per_swap_max_usd: limits.perSwapUsd, _daily_max_usd: limits.dailyUsd });
    if (error || !id) throw new Error(clean(error?.message ?? "Could not reserve this bridge transfer."));
    const initializationClaim = crypto.randomUUID();
    const { data: claimed, error: claimError } = await supabaseAdmin.from("evm_bridge_transfers").update({
      claim_token: initializationClaim, working_until: new Date(Date.now() + 120_000).toISOString(), updated_at: nowIso(),
    }).eq("id", id).eq("status", "initializing").is("claim_token", null).select("id");
    if (claimError || !claimed?.length) throw new Error("This bridge initialization is already being recovered. Nothing was signed.");
    try {
      const { data: saved, error: readError } = await supabaseAdmin.from("evm_bridge_transfers").select("*").eq("id", id).single();
      if (readError || !saved) throw new Error("Could not read the reserved bridge transfer.");
      const { fetchTokenBalance } = await import("@/lib/evm.server");
      await acquireBridgeCapacity(saved, [{
        phase: "input", asset: EVM_BRIDGE_USDC_ASSET[pair.originNetwork], address: pocket, amount: Number(amount),
        readBalance: () => fetchTokenBalance(pair.originNetwork, pair.tokenIn, pocket, 6),
      }]);
      await reserveOriginFees(saved);
      await reserveDestinationFee(saved);
      const { requestSendApproval } = await import("@/lib/pocket-send/approvals.server");
      const approval = await requestSendApproval({
        userId, linkId: link.id, purpose: "evm_bridge", refId: id, leg: `${provider}:${pair.originNetwork}`,
        asset: "USDC", amount: Number(amount), from: pocket, to: pocket,
        what: `${provider === "circle" ? "Circle CCTP Standard" : `LI.FI via ${plan.tool}`}: ${amount} USDC ${pair.originNetwork} → ${pair.destinationNetwork} · terms ${shortTermsHash(termsHash)}`,
        meta: { termsHash }, text: `🌱 <b>Approve this USDC bridge?</b>\n<b>${amount} USDC</b> on ${pair.originNetwork} → at least <b>${plan.minimumUnits ? Number(plan.minimumUnits) / 1e6 : 0} USDC</b> on ${pair.destinationNetwork}\nProvider: ${provider === "circle" ? "Circle CCTP v2 Standard" : `LI.FI via ${plan.tool}`}\nYour own pocket is sender and recipient: <code>${pocket}</code>\nTerms: <code>${shortTermsHash(termsHash)}</code> (matches the Swap page)\nNetwork fees are separate. Nothing is signed until you approve.`,
      });
      const { data: initialized, error: initError } = await supabaseAdmin.from("evm_bridge_transfers")
        .update({ approval_id: approval.id, status: "awaiting_approval", claim_token: null, working_until: null, updated_at: nowIso() }).eq("id", id).eq("status", "initializing").eq("claim_token", initializationClaim).gt("working_until", nowIso()).select("id");
      if (initError || !initialized?.length) {
        const { cancelApprovals } = await import("@/lib/pocket-send/approvals.server");
        await cancelApprovals({ purpose: "evm_bridge", refId: id }, "Bridge initialization ended before the approval could be attached.");
        throw new Error("Bridge initialization ended before the approval could be attached. Nothing was signed.");
      }
      return { id, approvalExpiresAt: approval.expires_at, termsHash, minimumOut: Number(plan.minimumUnits) / 1e6, pocket };
    } catch (error) {
      await supabaseAdmin.from("evm_bridge_transfers").update({ status: "cancelled", error: clean(error instanceof Error ? error.message : String(error)).slice(0, 500), updated_at: nowIso() }).eq("id", id).eq("status", "initializing").eq("claim_token", initializationClaim).gt("working_until", nowIso());
      throw error;
    }
  });
}

async function claim(id: string, userId?: string): Promise<Row | null> {
  const now = new Date();
  let read = supabaseAdmin.from("evm_bridge_transfers").select("*").eq("id", id).in("status", [...EVM_BRIDGE_OPEN_STATUSES])
    .or(`claim_token.is.null,working_until.lt.${now.toISOString()}`);
  if (userId) read = read.eq("user_id", userId);
  read = read.lte("next_attempt_at", now.toISOString());
  const { data: current, error } = await read.maybeSingle();
  if (error || !current) return null;
  const token = crypto.randomUUID();
  let write = supabaseAdmin.from("evm_bridge_transfers").update({
    claim_token: token, working_until: new Date(now.getTime() + 120_000).toISOString(), attempt_count: current.attempt_count + 1,
    next_attempt_at: new Date(now.getTime() + nextBridgeAttemptDelayMs(current.attempt_count)).toISOString(), error: bridgeClaimError(current.status, current.error),
  }).eq("id", id).eq("attempt_count", current.attempt_count).in("status", [...EVM_BRIDGE_OPEN_STATUSES]).select("*");
  write = current.claim_token ? write.eq("claim_token", current.claim_token) : write.is("claim_token", null);
  const { data, error: writeError } = await write.maybeSingle();
  if (writeError) throw new Error(clean(writeError.message));
  return data;
}

async function updateOwned(r: Row, patch: Patch, expected = r.status): Promise<Row> {
  const { data, error } = await supabaseAdmin.from("evm_bridge_transfers").update({ ...patch, updated_at: nowIso() })
    .eq("id", r.id).eq("claim_token", r.claim_token!).eq("status", expected).gt("working_until", nowIso()).select("*");
  if (error || !data?.length) throw new Error("This bridge worker's ownership ended. No new transaction was broadcast.");
  return data[0]!;
}
const move = (status: string, extra: Patch = {}): Patch => ({ status, step_at: nowIso(), error: null,
  attempt_count: 0, next_attempt_at: nowIso(), read_retry: {}, review_resume_stage: null, ...extra });
const reviewMove = (stage: BridgeResumeStage, error: string, extra: Patch = {}): Patch => move("needs_review", { error, review_resume_stage: stage, ...extra });

async function evidence(r: Row, kind: EvmBridgeTransactionKind): Promise<Evidence | null> {
  const { data, error } = await supabaseAdmin.from("evm_bridge_payment_evidence").select("*").eq("transfer_id", r.id).eq("kind", kind).maybeSingle();
  if (error) throw new Error("Could not read saved bridge payment evidence.");
  return data;
}

async function receipt(network: EvmBridgeNetwork, txid: string) {
  const { evmRpc } = await import("@/lib/evm.server");
  const answer = await evmRpc<{ status: string; blockNumber: string | null; blockHash?: string; logs: BridgeLog[] } | null>(network, "eth_getTransactionReceipt", [txid]);
  if (!answer?.blockNumber || !answer.blockHash) return answer ? { ...answer, canonical: false } : null;
  const block = await evmRpc<{ hash: string } | null>(network, "eth_getBlockByNumber", [answer.blockNumber, false]);
  return { ...answer, canonical: block?.hash === answer.blockHash };
}

/** Confirmed, still pending, finally refused, or unsafe to assume anything about. */
async function followEvidence(r: Row, e: Evidence, replay = true): Promise<"pending" | "confirmed" | "failed" | "review"> {
  const { evmTxLookupEach } = await import("@/lib/evm.server");
  const answer = await evmTxLookupEach(e.network as EvmBridgeNetwork, e.txid);
  const finalConfirmations = EVM_BRIDGE_FINAL_CONFIRMATIONS[e.network as EvmBridgeNetwork];
  const rc = (answer.confirmations ?? 0) > 0 ? await receipt(e.network as EvmBridgeNetwork, e.txid) : null;
  const state = bridgeEvidenceState({ ageMinutes: minutesSince(e.created_at), confirmations: answer.confirmations,
    required: finalConfirmations, canonical: rc?.canonical === true, success: answer.success });
  if (state !== "pending") return state;
  if (replay && answer.answers.length > 0 && answer.answers.every((a) => a === "missing")) {
    // Replay only the exact persisted bytes; never sign a replacement.
    const { sendRawTransaction } = await import("@/lib/evm.server");
    await sendRawTransaction(e.network as EvmBridgeNetwork, e.raw).catch(() => undefined);
    await supabaseAdmin.from("evm_bridge_payment_evidence").update({ rebroadcast_at: nowIso() }).eq("transfer_id", r.id).eq("kind", e.kind).is("rebroadcast_at", null);
  }
  return "pending";
}

/** Definitive tester read: an unavailable answer throws (retried later) and is never taken as "not a tester". */
async function currentTester(userId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.from("user_roles").select("role").eq("user_id", userId).in("role", ["admin", "beta"]).limit(1);
  if (error || !data) throw new Error("Could not read the member's tester role. Nothing was signed.");
  return data.length > 0;
}

async function assertUsedApproval(r: Row) {
  if (!r.approval_id) throw new Error("This bridge has no owner approval. Nothing was signed.");
  const { data, error } = await supabaseAdmin.from("send_approvals").select("id,status,user_id,link_id,ref_id,purpose,amount,from_address,to_address,meta")
    .eq("id", r.approval_id).maybeSingle();
  if (error || !data || data.status !== "used" || data.purpose !== "evm_bridge" || data.user_id !== r.user_id || data.link_id !== r.link_id || data.ref_id !== r.id
    || Number(data.amount) !== Number(r.amount_in) || data.from_address.toLowerCase() !== r.from_address.toLowerCase() || data.to_address.toLowerCase() !== r.from_address.toLowerCase()
    || (data.meta as Record<string, unknown> | null)?.termsHash !== r.terms_hash) throw new Error("The owner approval does not match this bridge. Nothing was signed.");
}

async function signAndBroadcast(r: Row, kind: EvmBridgeTransactionKind, call: EvmBridgeCall): Promise<Evidence> {
  const { isTesterUser } = await import("@/lib/ai/execute.server");
  const signing = bridgeSigningProblem(r.provider, kind, kind === "destination" ? false : await isTesterUser(r.user_id));
  if (signing) throw new Error(signing);
  await assertUsedApproval(r);
  const link = await sameLink(r);
  if (!link) throw new Error("Your trading pocket changed. This bridge stopped before signing.");
  const network = (kind === "destination" ? r.destination_network : r.origin_network) as EvmBridgeNetwork;
  const { estimateGas, evmCallDetailed } = await import("@/lib/evm.server");
  const fallback = kind === "reset" ? 50_000n : kind === "approve" ? 70_000n : kind === "destination" ? 350_000n : r.provider === "circle" ? 300_000n : 500_000n;
  const test = await evmCallDetailed(network, { from: r.from_address, to: call.to, data: call.data, value: hex(call.value) });
  if (!test) throw new Error("The network did not answer the bridge test run. Nothing was signed.");
  if (!test.ok) throw new Error(`The bridge test run was refused (${test.error}). Nothing was signed.`);
  const estimated = await estimateGas(network, { from: r.from_address, to: call.to, data: call.data, value: hex(call.value) });
  const gas = estimated ? estimated * 13n / 10n : fallback;
  const budget = await feeBudget(network, gas);
  const { fetchTokenBalance } = await import("@/lib/evm.server");
  await acquireBridgeCapacity(r, [{
    phase: kind === "destination" ? "fee_destination" : `fee_${kind}`, asset: EVM_BRIDGE_NATIVE_ASSET[network], address: r.from_address,
    amount: budget.amount, replace: true, readBalance: () => fetchTokenBalance(network, null, r.from_address, 18),
  }]);
  const { withEvmSignLock } = await import("@/lib/evm/sign-lock.server");
  const { withPocketKey } = await import("@/lib/xchain/send.server");
  const { signEip1559 } = await import("@/lib/evm/tx.server");
  const { EVM_BRIDGE_CHAIN_ID } = await import("./rules");
  return withEvmSignLock(network, r.from_address, async ({ key, token, nextNonce, assertOwner }) => {
    await assertOwner();
    const nonce = await nextNonce();
    const signed = await withPocketKey(link, "EVM", r.from_address, async (priv) => signEip1559({
      privateKeyHex: bytesToHex(priv), chainId: EVM_BRIDGE_CHAIN_ID[network], nonce, ...budget.fees, gasLimit: gas, to: call.to, value: call.value, data: call.data,
    }));
    if (signed.from.toLowerCase() !== r.from_address.toLowerCase()) throw new Error("The stored key does not match this bridge pocket. Nothing was sent.");
    await assertOwner();
    const { data: recorded, error } = await supabaseAdmin.rpc("record_evm_bridge_payment", {
      _id: r.id, _claim: r.claim_token!, _kind: kind, _network: network, _target: call.to, _data: call.data, _value: call.value.toString(),
      _gas: gas.toString(), _max_fee: budget.fees.maxFeePerGas.toString(), _max_priority: budget.fees.maxPriorityFeePerGas.toString(),
      _nonce: nonce, _txid: signed.hash, _raw: signed.raw, _signer_key: key, _signer_token: token,
    });
    if (error || recorded !== true) throw new Error(clean(error?.message ?? "Could not save the signed bridge payment. Nothing was broadcast."));
    const saved = await evidence(r, kind);
    if (!saved || saved.raw !== signed.raw || saved.txid !== signed.hash) throw new Error("Persisted bridge evidence did not match. Nothing was broadcast.");
    await assertOwner();
    const { sendRawTransaction } = await import("@/lib/evm.server");
    await sendRawTransaction(network, saved.raw).catch(() => undefined); // receipt watcher follows the saved hash either way
    return saved;
  });
}

async function releaseOriginHolds(r: Row) {
  const { releaseAssetCapacity } = await import("@/lib/capacity.server");
  await releaseAssetCapacity(capacityFor(r.id), "Origin payment confirmed", "input");
  for (const kind of ["reset", "approve", "origin"]) await releaseAssetCapacity(capacityFor(r.id), `Origin ${kind} confirmed`, `fee_${kind}`);
}

async function finishPayout(r: Row, txid: string, logs: BridgeLog[], canonical: boolean): Promise<Row | null> {
  const { evmTxLookupEach } = await import("@/lib/evm.server");
  const status = await evmTxLookupEach(r.destination_network as EvmBridgeNetwork, txid);
  const finality = EVM_BRIDGE_FINAL_CONFIRMATIONS[r.destination_network as EvmBridgeNetwork];
  if (!canonical) return null;
  if (status.success !== true) throw new Error("The destination payout did not confirm successfully. The transfer needs review.");
  if ((status.confirmations ?? 0) < finality) return null;
  const paid = usdcPaidFromLogs(logs, r.token_out, r.from_address);
  if (paid < BigInt(r.min_out_units)) throw new Error("The destination receipt did not pay the agreed minimum in native USDC. The transfer needs review.");
  const canonicalTxid = txid.toLowerCase();
  const done = await updateOwned(r, move("done", { payout_txid: canonicalTxid, payout_units: paid.toString() }));
  const { notifyUser } = await import("@/lib/telegram.server");
  await notifyUser(r.user_id, "notify_settlement", `Bridge delivered: ${Number(paid) / 1e6} USDC on ${r.destination_network}. Transaction ${canonicalTxid}`).catch(() => undefined);
  return done;
}

async function reconcileCircleMint(r: Row): Promise<"none" | "pending" | "done"> {
  if (r.provider !== "circle" || !r.attested_message) return "none";
  const message = r.attested_message.replace(/^0x/, "");
  if (message.length < 296) throw new Error("Circle's attested message is too short.");
  const nonce = `0x${message.slice(24, 88)}`;
  const sourceDomain = Number(BigInt(`0x${message.slice(8, 16)}`));
  const txid = await (await import("@/lib/circle/execution.server")).findCircleDestinationMint(r.destination_network as EvmBridgeNetwork, { nonce, sourceDomain, attestedMessage: r.attested_message });
  if (!txid) return "none";
  const rc = await receipt(r.destination_network as EvmBridgeNetwork, txid);
  if (!rc?.logs) throw new Error("Circle's third-party mint receipt could not be read.");
  if (!rc.canonical || rc.status !== "0x1") throw new Error("Circle's matching mint is not on a successful canonical receipt yet.");
  const paid = usdcPaidFromLogs(rc.logs, r.token_out, r.from_address);
  if (paid < BigInt(r.min_out_units)) throw new Error("Circle's matching mint did not pay the agreed minimum.");
  // A found mint prevents replacement signing even before destination finality.
  if (!r.payout_txid) r = await updateOwned(r, { payout_txid: txid.toLowerCase(), payout_units: paid.toString(), error: "Matching Circle mint found; waiting for destination finality." });
  const done = await finishPayout(r, txid.toLowerCase(), rc.logs, rc.canonical);
  return done ? "done" : "pending";
}

/** Evidence-only recovery: no signing/rebroadcast/term changes; only verified final payout may finish and release holds. */
async function resumeReviewedBridge(r: Row): Promise<boolean> {
  if (!r.review_resume_stage) return false; // validation/refused-payment reviews require independent intervention
  await assertUsedApproval(r);
  return resumeBridgeReview(r.review_resume_stage, {
    readStates: () => loadBridgeReviewStates(r.review_resume_stage!, (kind) => evidence(r, kind), (saved) => followEvidence(r, saved, false)),
    readyReads: async () => {
      if (!(await sameLink(r))) return { kind: "failed" as const, error: "Your wallet link changed. No bridge payment was sent." };
      const pair = pairOf(r);
      const { evmRpc } = await import("@/lib/evm.server");
      const { encAllowance, decUint } = await import("@/lib/dex/abi");
      const spender = z.string().regex(/^0x[0-9a-f]{40}$/i).parse((r.terms as Record<string, unknown>)["approvalAddress"]);
      const allowance = await evmRpc<string>(r.origin_network as EvmBridgeNetwork, "eth_call", [{ to: r.token_in, data: encAllowance(r.from_address, spender) }, "latest"]);
      if (allowance == null) return { kind: "retry" as const };
      decUint(allowance); // malformed replies must not count as recovered
      const fresh = await planFor(r.provider as EvmBridgeProvider, pair, String(r.amount_in), r.from_address);
      if (fresh.tool !== r.tool || !requoteAllowed(BigInt(r.min_out_units), BigInt(fresh.minimumUnits))) {
        return { kind: "failed" as const, error: "The bridge route or price changed. Request a fresh quote and approval; the origin payment was not sent." };
      }
      if (fresh.originCall.to.toLowerCase() !== originCall(r).to.toLowerCase() || fresh.originCall.data !== originCall(r).data || fresh.originCall.value !== originCall(r).value) {
        return { kind: "failed" as const, error: "The approved bridge calldata changed. Request a fresh quote and approval; the origin payment was not sent." };
      }
      return { kind: "ready" as const };
    },
    failWithoutBurn: async (error) => { await updateOwned(r, move("failed", { error: clean(error).slice(0, 500) })); },
    reconcilePayout: () => reconcileCircleMint(r),
    resume: async (target) => { await updateOwned(r, move(target)); },
  });
}

async function step(input: Row): Promise<boolean> {
  let r = input;
  if (r.status === "needs_review") return resumeReviewedBridge(r);
  if (r.status === "initializing") {
    if (r.approval_id) {
      const { cancelApprovals } = await import("@/lib/pocket-send/approvals.server");
      await cancelApprovals({ purpose: "evm_bridge", refId: r.id }, "Bridge initialization was interrupted before it could finish. Nothing was signed.");
    }
    await updateOwned(r, move("cancelled", { error: "Bridge initialization was interrupted. Any coin reservations were released; nothing was signed." }));
    return true;
  }
  if (r.status === "awaiting_approval") {
    if (!r.approval_id) { await updateOwned(r, move("cancelled", { error: "The approval request is missing. Nothing was signed." })); return true; }
    const { data: approval } = await supabaseAdmin.from("send_approvals").select("status,expires_at").eq("id", r.approval_id).maybeSingle();
    if (!approval) { await updateOwned(r, move("cancelled", { error: "The approval request is missing. Nothing was signed." })); return true; }
    if (["declined", "cancelled", "expired"].includes(approval.status) || (approval.status === "pending" && Date.parse(approval.expires_at) <= Date.now())) {
      await updateOwned(r, move(approval.status === "declined" ? "declined" : approval.status === "cancelled" ? "cancelled" : "expired", { error: "The owner did not approve this bridge. Nothing was signed." })); return true;
    }
    if (approval.status === "pending") return false;
    if (approval.status === "approved") {
      if (!(await sameLink(r))) { await updateOwned(r, move("cancelled", { error: "Your wallet link changed. Nothing was signed." })); return true; }
      const { spendApproval } = await import("@/lib/pocket-send/approvals.server");
      await spendApproval({ purpose: "evm_bridge", id: r.approval_id, leg: `${r.provider}:${r.origin_network}`, userId: r.user_id, linkId: r.link_id,
        amount: Number(r.amount_in), from: r.from_address, to: r.from_address, meta: { termsHash: r.terms_hash } });
    }
    r = await updateOwned(r, move("approved")); return true;
  }
  if (r.status === "approved") { await assertUsedApproval(r); r = await updateOwned(r, move("ready")); return true; }
  if (r.status === "ready") {
    await assertUsedApproval(r);
    // A saved burn always wins: never read allowance or sign another approval first.
    const savedOrigin = await evidence(r, "origin");
    if (savedOrigin) { r = await updateOwned(r, move("origin_sent")); return true; }
    // Check saved approval payments before fresh allowance reads; an outage must not hide their deadline.
    for (const kind of ["reset", "approve"] as const) {
      const saved = await evidence(r, kind);
      if (!saved) continue;
      const state = await followEvidence(r, saved);
      if (state === "pending") return false;
      if (state === "failed") { await updateOwned(r, move("failed", { error: `The ${kind} transaction was refused. No bridge payment was sent.` })); return true; }
      if (state === "review") { await updateOwned(r, reviewMove("ready", `The ${kind} transaction is still missing or waiting to enter a block after 20 minutes. Saved signed evidence and reserved coins need review.`)); return true; }
      const { releaseAssetCapacity } = await import("@/lib/capacity.server");
      await releaseAssetCapacity(capacityFor(r.id), `${kind} confirmed`, `fee_${kind}`);
    }
    // CO1: no burn exists here and every saved approval payment is settled; a definitively lost tester role ends the row and releases its holds.
    const roleLoss = bridgeRoleLossProblem(r.provider, await currentTester(r.user_id));
    if (roleLoss) { await updateOwned(r, move("failed", { error: `${roleLoss} The bridge payment was never sent.` })); return true; }
    const pair = pairOf(r);
    const { evmRpc } = await import("@/lib/evm.server");
    const { encAllowance, decUint } = await import("@/lib/dex/abi");
    const terms = r.terms as Record<string, unknown>;
    storedCall.parse(terms["originCall"]);
    const approvalAddress = z.string().regex(/^0x[0-9a-f]{40}$/i).parse(terms["approvalAddress"]);
    const allowance = await bridgeRead("allowance", r.read_retry, async () => {
      const answer = await evmRpc<string>(r.origin_network as EvmBridgeNetwork, "eth_call", [{ to: r.token_in, data: encAllowance(r.from_address, approvalAddress) }, "latest"]);
      if (answer == null) throw new BridgeReadUnavailable("The USDC allowance is temporarily unavailable.");
      return answer;
    });
    if (allowance.kind !== "ok") {
      await updateOwned(r, allowance.kind === "retry" ? { error: allowance.error, read_retry: allowance.readRetry, next_attempt_at: new Date(Date.now() + allowance.delayMs).toISOString() }
        : reviewMove("ready", allowance.error, { read_retry: allowance.readRetry }));
      return false;
    }
    r = await updateOwned(r, { read_retry: allowance.readRetry });
    const needed = BigInt(r.amount_in_units);
    const steps = approvalSteps(r.token_in, approvalAddress, decUint(allowance.value), needed);
    for (const kind of ["reset", "approve"] as const) {
      const wanted = steps.find((s) => s.reset === (kind === "reset"));
      if (await evidence(r, kind)) continue;
      if (wanted) { await signAndBroadcast(r, kind, { to: wanted.to, data: wanted.data, value: 0n }); await updateOwned(r, { attempt_count: 0, next_attempt_at: new Date(Date.now() + 5_000).toISOString() }); return false; }
    }
    try {
      const checked = await bridgeRead("requote", r.read_retry, () => planFor(r.provider as EvmBridgeProvider, pair, String(r.amount_in), r.from_address));
      if (checked.kind !== "ok") {
        await updateOwned(r, checked.kind === "retry" ? { error: checked.error, read_retry: checked.readRetry, next_attempt_at: new Date(Date.now() + checked.delayMs).toISOString() }
          : reviewMove("ready", checked.error, { read_retry: checked.readRetry }));
        return false;
      }
      r = await updateOwned(r, { read_retry: checked.readRetry });
      const fresh = checked.value;
      if (fresh.tool !== r.tool || !requoteAllowed(BigInt(r.min_out_units), BigInt(fresh.minimumUnits))) throw new Error("The bridge route or price changed. Request a fresh quote and approval; the origin payment was not sent.");
      if (r.provider === "circle" && fresh.originCall.data !== originCall(r).data) throw new Error("Circle's approved burn terms changed. Request a fresh approval; the origin payment was not sent.");
      if (r.provider === "lifi") {
        const { checkAcrossLifiCalldata } = await import("@/lib/lifi/across-calldata");
        checkAcrossLifiCalldata({ data: originCall(r).data, pair, amountUnits: BigInt(r.amount_in_units), minimumUnits: BigInt(r.min_out_units), pocket: r.from_address, nowSeconds: Math.floor(Date.now() / 1000) });
      }
    } catch (error) {
      await updateOwned(r, move("failed", { error: clean(error instanceof Error ? error.message : String(error)).slice(0, 500) }));
      return true;
    }
    await signAndBroadcast(r, "origin", originCall(r));
    r = await updateOwned(r, move("origin_sent")); return true;
  }
  if (r.status === "origin_sent") {
    const saved = await evidence(r, "origin");
    if (!saved) { await updateOwned(r, move("needs_review", { error: "Origin payment evidence is missing." })); return true; }
    const state = await followEvidence(r, saved);
    if (state === "pending") return false;
    if (state === "failed") { await updateOwned(r, move("needs_review", { error: "The origin transaction was refused after signing. Saved evidence and any later replacement need review." })); return true; }
    if (state === "review") { await updateOwned(r, reviewMove("origin_sent", "The origin transaction is still missing or waiting to enter a block after 20 minutes. Saved signed evidence and reserved coins need review.")); return true; }
    await releaseOriginHolds(r);
    if (r.provider === "circle") r = await updateOwned(r, move("attesting"));
    else r = await updateOwned(r, move("tracking"));
    return true;
  }
  if (r.status === "attesting") {
    let message = r.message;
    if (!message) {
      const saved = await evidence(r, "origin");
      if (!saved) throw new Error("Circle burn evidence is missing.");
      const checked = await bridgeRead("burn_receipt", r.read_retry, async () => {
        const answer = await receipt(r.origin_network as EvmBridgeNetwork, saved.txid);
        if (!answer?.canonical) throw new BridgeReadUnavailable("The confirmed burn receipt is temporarily unavailable.");
        return answer;
      });
      if (checked.kind !== "ok") {
        await updateOwned(r, checked.kind === "retry" ? { error: checked.error, read_retry: checked.readRetry, next_attempt_at: new Date(Date.now() + checked.delayMs).toISOString() }
          : reviewMove("attesting", checked.error, { read_retry: checked.readRetry }));
        return false;
      }
      message = checked.value.logs ? messageFromLogs(checked.value.logs) : null;
      if (!message) { await updateOwned(r, move("needs_review", { error: "Circle's MessageSent event was not found in the confirmed burn." })); return true; }
      r = await updateOwned(r, { message, error: null, read_retry: checked.readRetry });
    }
    const saved = await evidence(r, "origin");
    if (!saved) throw new Error("Circle burn evidence is missing.");
    const terms = r.terms as Record<string, unknown>;
    const maxFeeUnits = BigInt(z.string().regex(/^\d+$/).parse(terms["maxFeeUnits"]));
    const answer = await (await import("@/lib/circle/execution.server")).readCircleAttestation(
      r.origin_network as EvmBridgeNetwork, r.destination_network as EvmBridgeNetwork, saved.txid, message,
      { burnToken: r.token_in, pocket: r.from_address, amountUnits: BigInt(r.amount_in_units), maxFeeUnits },
    );
    if (answer.status === "pending") return false;
    r = await updateOwned(r, move("destination_ready", { attestation: answer.attestation, attested_message: answer.attestedMessage })); return true;
  }
  if (r.status === "destination_ready") {
    if (!r.message || !r.attested_message || !r.attestation) { await updateOwned(r, move("needs_review", { error: "Circle source message, attested message or attestation is missing." })); return true; }
    // Saved mint evidence must enter the deadline watcher before any external lookup.
    if (await evidence(r, "destination")) { r = await updateOwned(r, move("destination_sent")); return true; }
    const thirdParty = await reconcileCircleMint(r);
    if (thirdParty === "done") return true;
    if (thirdParty === "pending") return false;
    const call = (await import("@/lib/circle/execution.server")).circleDestinationCall(r.attested_message, r.attestation);
    await signAndBroadcast(r, "destination", call);
    r = await updateOwned(r, move("destination_sent")); return true;
  }
  if (r.status === "destination_sent") {
    const saved = await evidence(r, "destination");
    if (!saved) { await updateOwned(r, move("needs_review", { error: "Destination payment evidence is missing." })); return true; }
    const state = await followEvidence(r, saved);
    if (state === "pending") {
      const thirdParty = await reconcileCircleMint(r);
      return thirdParty === "done";
    }
    if (state !== "confirmed") {
      const recovery = await bridgeDestinationRecovery(state, () => reconcileCircleMint(r));
      if (recovery === "done") return true;
      if (recovery === "pending") return false;
      await updateOwned(r, state === "review" ? reviewMove("destination_sent", "The destination mint is still missing or waiting to enter a block after 20 minutes. Saved evidence will keep being checked.") : move("needs_review", { error: "The destination mint was refused on-chain. Circle's idempotent mint and payout need review." })); return true;
    }
    const rc = await receipt(r.destination_network as EvmBridgeNetwork, saved.txid);
    if (!rc?.logs) return false;
    const done = await finishPayout(r, saved.txid, rc.logs, rc.canonical); return done != null;
  }
  if (r.status === "tracking") {
    const saved = await evidence(r, "origin");
    if (!saved) throw new Error("LI.FI origin evidence is missing.");
    const answer = await (await import("@/lib/lifi/execution.server")).readLifiStatus(r.tool, pairOf(r), saved.txid);
    if (answer.status === "FAILED") { await updateOwned(r, move("needs_review", { error: "LI.FI reports a failed route. Any payout or refund must be checked before this record is closed." })); return true; }
    if (answer.status !== "DONE") return false;
    const receiving = answer.receiving;
    // LF1: a definitive mismatch goes to the team review queue instead of retrying forever.
    const review = async (error: string) => { await updateOwned(r, move("needs_review", { error })); return true; };
    if (!receiving?.txHash || !receiving.amount || !receiving.token) return review("LI.FI says the route is done but supplied no verifiable payout. The transfer needs review.");
    if (receiving.token.chainId !== (r.destination_network === "ethereum" ? 1 : 8453) || receiving.token.address.toLowerCase() !== r.token_out.toLowerCase() || receiving.token.decimals !== 6) return review("LI.FI reported the wrong payout coin or network. The transfer needs review.");
    if (BigInt(receiving.amount) < BigInt(r.min_out_units)) return review("LI.FI reported less than the agreed minimum. The transfer needs review.");
    const rc = await receipt(r.destination_network as EvmBridgeNetwork, receiving.txHash);
    if (!rc?.blockNumber) return false;
    if (rc.status !== "0x1") { await updateOwned(r, move("needs_review", { error: "LI.FI's destination payment was refused on-chain. The transfer needs review." })); return true; }
    // LI.FI's answer only points at a payment; prove on-chain that it is Across' fill of this exact deposit.
    const originRc = await receipt(r.origin_network as EvmBridgeNetwork, saved.txid);
    if (!originRc?.logs || !originRc.canonical || originRc.status !== "0x1") return false;
    const { acrossDepositFromLogs, matchAcrossFill } = await import("@/lib/lifi/across-fill");
    try {
      const deposit = acrossDepositFromLogs(originRc.logs, r.origin_network as EvmBridgeNetwork, r.destination_network as EvmBridgeNetwork);
      matchAcrossFill({ logs: rc.logs ?? [], deposit, origin: r.origin_network as EvmBridgeNetwork, destination: r.destination_network as EvmBridgeNetwork,
        tokenIn: r.token_in, tokenOut: r.token_out, pocket: r.from_address, minimumUnits: BigInt(r.min_out_units) });
    } catch (error) {
      // Only settled receipts are definitive; a destination block that may still reorg is retried.
      if (!rc.canonical) return false;
      return review(clean(error instanceof Error ? error.message : "The Across deposit and fill do not match. The transfer needs review.").slice(0, 500));
    }
    const done = await finishPayout(r, receiving.txHash, rc.logs ?? [], rc.canonical); return done != null;
  }
  return false;
}

export async function advanceEvmBridge(id: string, userId?: string): Promise<void> {
  for (let i = 0; i < 5; i++) {
    const claimed = await claim(id, userId);
    if (!claimed) return;
    let changed = false;
    try {
      changed = await step(claimed);
    } catch (error) {
      const message = clean(error instanceof Error ? error.message : String(error)).slice(0, 500);
      console.error("EVM bridge step failed", id, claimed.status, message);
      await supabaseAdmin.from("evm_bridge_transfers").update({ error: claimed.status === "needs_review" ? claimed.error : message, updated_at: nowIso() })
        .eq("id", id).eq("claim_token", claimed.claim_token!).gt("working_until", nowIso());
    } finally {
      await supabaseAdmin.from("evm_bridge_transfers").update({ claim_token: null, working_until: null, updated_at: nowIso() }).eq("id", id).eq("claim_token", claimed.claim_token!);
    }
    if (!changed) return;
  }
}

export async function advanceOpenEvmBridges(): Promise<{ checked: number }> {
  const { data, error } = await supabaseAdmin.from("evm_bridge_transfers").select("id").in("status", [...EVM_BRIDGE_OPEN_STATUSES])
    .lte("next_attempt_at", nowIso()).order("created_at", { ascending: true }).limit(25);
  if (error) throw new Error(clean(error.message));
  for (const row of data ?? []) await advanceEvmBridge(row.id).catch((error) => console.error("EVM bridge advance failed", row.id, error));
  return { checked: data?.length ?? 0 };
}

export async function listEvmBridges(userId: string) {
  const { data: open } = await supabaseAdmin.from("evm_bridge_transfers").select("id").eq("user_id", userId).in("status", [...EVM_BRIDGE_OPEN_STATUSES]).limit(3);
  for (const row of open ?? []) await advanceEvmBridge(row.id, userId).catch(() => undefined);
  const { data, error } = await supabaseAdmin.from("evm_bridge_transfers")
    .select("id,provider,tool,terms_hash,origin_network,destination_network,token_in,token_out,amount_in,expected_out_units,min_out_units,status,error,payout_txid,payout_units,created_at,updated_at")
    .eq("user_id", userId).order("created_at", { ascending: false }).limit(20);
  if (error) throw new Error(clean(error.message));
  const ids = (data ?? []).map((r) => r.id);
  const { data: payments } = ids.length ? await supabaseAdmin.from("evm_bridge_payment_evidence").select("transfer_id,kind,network,txid,created_at").in("transfer_id", ids) : { data: [] };
  return (data ?? []).map((r) => ({ ...r, error: bridgeDisplayError(r.error), payments: (payments ?? []).filter((p) => p.transfer_id === r.id) }));
}

export async function cancelEvmBridge(id: string, userId: string) {
  const { data, error } = await supabaseAdmin.from("evm_bridge_transfers").update({ status: "cancelled", error: "Cancelled before any payment was signed.", updated_at: nowIso() })
    .eq("id", id).eq("user_id", userId).in("status", ["initializing", "awaiting_approval"]).select("id");
  if (error || !data?.length) throw new Error("This bridge can't be cancelled any more.");
  const { cancelApprovals } = await import("@/lib/pocket-send/approvals.server");
  await cancelApprovals({ purpose: "evm_bridge", refId: id }, "You cancelled this bridge transfer.");
}

export { isEvmBridgeTerminal };
