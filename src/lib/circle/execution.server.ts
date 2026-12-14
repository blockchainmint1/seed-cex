import { z } from "zod";
import { BridgeReadUnavailable } from "@/lib/evm-bridge/recovery";
import type { EvmBridgeNetwork, EvmBridgePair } from "@/lib/bridge";
import type { EvmBridgePlan } from "@/lib/evm-bridge/plan";
import { previewCircle } from "./quote.server";
import { CCTP_DOMAIN, CIRCLE_IRIS_API, circleUnits } from "./rules";
import { bindCircleAttestedMessage, circleBurnCall, circleContractAnswersOk, circleMessageReceivedMatches, circleMintCall, LOCAL_MESSAGE_TRANSMITTER_CALL, MESSAGE_RECEIVED_TOPIC, MESSAGE_TRANSMITTER_V2, selector, TOKEN_MESSENGER_V2, usedNoncesCall } from "./execution-rules";

const IMPLEMENTATION_CALL = `0x${selector("implementation()")}`;
async function verifyCircleNetwork(network: EvmBridgeNetwork): Promise<void> {
  const { evmRpc } = await import("@/lib/evm.server");
  const implementationCode = async (contract: string) => {
    const answer = await evmRpc<string>(network, "eth_call", [{ to: contract, data: IMPLEMENTATION_CALL }, "latest"]);
    if (answer == null) throw new BridgeReadUnavailable("Circle contract lookup is temporarily unavailable.");
    const implementation = answer ? `0x${answer.slice(-40)}` : null;
    if (!implementation || BigInt(implementation) === 0n) return { implementation: null, code: null };
    const code = await evmRpc<string>(network, "eth_getCode", [implementation, "latest"]);
    if (code == null) throw new BridgeReadUnavailable("Circle implementation code lookup is temporarily unavailable.");
    return { implementation, code };
  };
  const [tokenMessengerCode, messageTransmitterCode, localMessageTransmitter] = await Promise.all([
    implementationCode(TOKEN_MESSENGER_V2),
    implementationCode(MESSAGE_TRANSMITTER_V2),
    evmRpc<string>(network, "eth_call", [{ to: TOKEN_MESSENGER_V2, data: LOCAL_MESSAGE_TRANSMITTER_CALL }, "latest"]),
  ]);
  if (localMessageTransmitter == null) throw new BridgeReadUnavailable("Circle messenger lookup is temporarily unavailable.");
  if (!circleContractAnswersOk({
    tokenMessengerCode: tokenMessengerCode?.code ?? null, messageTransmitterCode: messageTransmitterCode?.code ?? null,
    tokenMessengerImplementation: tokenMessengerCode?.implementation ?? null, messageTransmitterImplementation: messageTransmitterCode?.implementation ?? null,
    localMessageTransmitter,
  })) {
    throw new Error(`Circle's official contracts could not be verified on ${network}. Nothing was sent.`);
  }
}

function circleFeeUnitsFromPreview(amountUnits: bigint, expectedOut: number): bigint {
  const expectedUnits = BigInt(Math.round(expectedOut * 1e6));
  if (expectedUnits <= 0n || expectedUnits > amountUnits) throw new Error("Circle returned an invalid payout. Nothing was sent.");
  return amountUnits - expectedUnits;
}

export async function circleExecutionPlan(pair: EvmBridgePair, amount: string, pocket: string): Promise<EvmBridgePlan> {
  await Promise.all([verifyCircleNetwork(pair.originNetwork), verifyCircleNetwork(pair.destinationNetwork)]);
  const preview = await previewCircle(pair, amount);
  if (preview.inputUsd == null || preview.inputUsd <= 0) throw new BridgeReadUnavailable("Circle could not value this transfer. Nothing was sent.");
  const amountUnits = BigInt(circleUnits(amount));
  if (amountUnits > 10_000_000_000_000n) throw new Error("Circle's single-transfer maximum is 10 million USDC. Use a smaller amount.");
  const expectedUnits = amountUnits - circleFeeUnitsFromPreview(amountUnits, preview.expectedOut);
  const maxFeeUnits = amountUnits - expectedUnits;
  const originCall = circleBurnCall({ amountUnits, origin: pair.originNetwork, destination: pair.destinationNetwork, burnToken: pair.tokenIn, pocket, maxFeeUnits });
  return {
    provider: "circle", tool: "CCTP v2 Standard", pair, amount, amountUnits: amountUnits.toString(),
    expectedUnits: expectedUnits.toString(), minimumUnits: expectedUnits.toString(), shownOut: preview.expectedOut,
    amountUsd: preview.inputUsd, approvalAddress: TOKEN_MESSENGER_V2, originCall,
    terms: { maxFeeUnits: maxFeeUnits.toString(), finalityThreshold: 2000, destinationCaller: "zero" },
  };
}

// Circle answers a still-confirming burn with attestation "PENDING" and message null.
const hexOrPending = z.string().regex(/^(0x[0-9a-f]+|pending)$/i);
const attestationAnswer = z.object({ messages: z.array(z.object({
  status: z.string(), message: z.string().regex(/^0x[0-9a-f]+$/i).nullable().optional(), attestation: hexOrPending.nullable().optional(),
  eventNonce: z.string().optional(),
})) });

export async function readCircleAttestation(origin: EvmBridgeNetwork, destination: EvmBridgeNetwork, burnTxid: string, sourceMessage: string, expected: { burnToken: string; pocket: string; amountUnits: bigint; maxFeeUnits: bigint }): Promise<{ status: "pending" } | { status: "complete"; attestation: string; attestedMessage: string; nonce: string }> {
  const params = new URLSearchParams({ transactionHash: burnTxid });
  const response = await fetch(`${CIRCLE_IRIS_API}/v2/messages/${CCTP_DOMAIN[origin]}?${params}`, {
    headers: { Accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 404) return { status: "pending" };
  if (!response.ok) throw new Error("Circle's attestation service could not answer. The saved burn will be checked again.");
  const parsed = attestationAnswer.parse(await response.json());
  const matches = parsed.messages.filter((m) => {
    if (!m.message) return false;
    try {
      bindCircleAttestedMessage(sourceMessage, m.message, { originDomain: CCTP_DOMAIN[origin], destinationDomain: CCTP_DOMAIN[destination], ...expected });
      return true;
    } catch { return false; }
  });
  if (!matches.length) return { status: "pending" };
  if (matches.length !== 1) throw new Error("Circle returned duplicate messages for this burn. The transfer needs review.");
  const match = matches[0]!;
  if (match.status !== "complete") return { status: "pending" };
  if (!match.attestation || !match.message || !/^0x[0-9a-f]+$/i.test(match.attestation)) throw new Error("Circle says the message is complete but supplied no attestation. The transfer needs review.");
  const bound = bindCircleAttestedMessage(sourceMessage, match.message, { originDomain: CCTP_DOMAIN[origin], destinationDomain: CCTP_DOMAIN[destination], ...expected });
  return { status: "complete", attestation: match.attestation, attestedMessage: bound.attestedMessage, nonce: bound.nonce };
}

export function circleDestinationCall(message: string, attestation: string) {
  return circleMintCall(message, attestation);
}

/** Reconcile a permissionless third-party mint by Circle's used nonce and exact MessageReceived event. */
export async function findCircleDestinationMint(destination: EvmBridgeNetwork, input: { nonce: string; sourceDomain: number; attestedMessage: string }): Promise<string | null> {
  const { evmRpc } = await import("@/lib/evm.server");
  const used = await evmRpc<string>(destination, "eth_call", [{ to: MESSAGE_TRANSMITTER_V2, data: usedNoncesCall(input.nonce) }, "latest"]);
  if (!used || BigInt(used) === 0n) return null;
  const headHex = await evmRpc<string>(destination, "eth_blockNumber", []);
  if (!headHex) throw new Error("Could not check Circle's destination mint.");
  const head = BigInt(headHex), from = head > 200_000n ? head - 200_000n : 0n;
  const logs = await evmRpc<Array<{ address: string; topics: string[]; data: string; transactionHash: string }>>(destination, "eth_getLogs", [{
    address: MESSAGE_TRANSMITTER_V2, topics: [MESSAGE_RECEIVED_TOPIC, null, input.nonce], fromBlock: `0x${from.toString(16)}`, toBlock: "latest",
  }]);
  if (!logs) throw new Error("Circle's nonce is used but the destination event could not be read. The transfer needs review.");
  const matches = logs.filter((log) => circleMessageReceivedMatches(log, input));
  if (matches.length !== 1) throw new Error("Circle's destination event is missing or ambiguous. The transfer needs review.");
  return matches[0]!.transactionHash;
}
