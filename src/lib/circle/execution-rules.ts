import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { CCTP_DOMAIN, CCTP_STANDARD_FINALITY } from "./rules";
import type { EvmBridgeNetwork } from "@/lib/bridge";

/** Circle's documented mainnet CCTP v2 contracts; never inferred from a quote. */
export const TOKEN_MESSENGER_V2 = "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d";
export const MESSAGE_TRANSMITTER_V2 = "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64";
export const ZERO_BYTES32 = `0x${"0".repeat(64)}`;

const textBytes = new TextEncoder();
export function selector(signature: string): string {
  return bytesToHex(keccak_256(textBytes.encode(signature)).subarray(0, 4));
}
const word = (value: bigint | number) => BigInt(value).toString(16).padStart(64, "0");
const addressWord = (address: string) => {
  if (!/^0x[0-9a-f]{40}$/i.test(address)) throw new Error("Circle transfer has an invalid pocket address.");
  return address.slice(2).toLowerCase().padStart(64, "0");
};
const bytes32Address = (address: string) => `0x${addressWord(address)}`;
const bytesTail = (hex: string) => {
  const body = hex.replace(/^0x/, "");
  if (!/^[0-9a-f]*$/i.test(body) || body.length % 2) throw new Error("Invalid Circle message bytes.");
  return word(body.length / 2) + body.padEnd(Math.ceil(body.length / 64) * 64, "0");
};

export type CircleBurnTerms = {
  amountUnits: bigint;
  origin: EvmBridgeNetwork;
  destination: EvmBridgeNetwork;
  burnToken: string;
  pocket: string;
  maxFeeUnits: bigint;
};

/** depositForBurn(uint256,uint32,bytes32,address,bytes32,uint256,uint32). */
export function circleBurnCall(t: CircleBurnTerms): { to: string; data: string; value: bigint } {
  if (t.origin === t.destination || t.amountUnits <= 0n || t.maxFeeUnits < 0n || t.maxFeeUnits > t.amountUnits) {
    throw new Error("Circle transfer terms are invalid. Nothing was sent.");
  }
  return {
    to: TOKEN_MESSENGER_V2,
    value: 0n,
    data: `0x${selector("depositForBurn(uint256,uint32,bytes32,address,bytes32,uint256,uint32)")}`
      + word(t.amountUnits) + word(CCTP_DOMAIN[t.destination]) + bytes32Address(t.pocket).slice(2)
      + addressWord(t.burnToken) + ZERO_BYTES32.slice(2) + word(t.maxFeeUnits) + word(CCTP_STANDARD_FINALITY),
  };
}

/** receiveMessage(bytes,bytes), with the exact message Circle attested. */
export function circleMintCall(message: string, attestation: string): { to: string; data: string; value: bigint } {
  for (const value of [message, attestation]) {
    if (!/^0x[0-9a-f]+$/i.test(value) || value.length < 4 || value.length % 2) throw new Error("Circle attestation bytes are invalid.");
  }
  const messageOffset = 64;
  const attestationOffset = messageOffset + 32 + Math.ceil((message.length - 2) / 64) * 32;
  return {
    to: MESSAGE_TRANSMITTER_V2,
    value: 0n,
    data: `0x${selector("receiveMessage(bytes,bytes)")}${word(messageOffset)}${word(attestationOffset)}${bytesTail(message)}${bytesTail(attestation)}`,
  };
}

export const MESSAGE_SENT_TOPIC = `0x${bytesToHex(keccak_256(textBytes.encode("MessageSent(bytes)")))}`;
export const MESSAGE_RECEIVED_TOPIC = `0x${bytesToHex(keccak_256(textBytes.encode("MessageReceived(address,uint32,bytes32,bytes32,uint32,bytes)")))}`;
export const ERC20_TRANSFER_TOPIC = `0x${bytesToHex(keccak_256(textBytes.encode("Transfer(address,address,uint256)")))}`;
export const LOCAL_MESSAGE_TRANSMITTER_CALL = `0x${selector("localMessageTransmitter()")}`;
export const usedNoncesCall = (nonce: string) => `0x${selector("usedNonces(bytes32)")}${nonce.replace(/^0x/, "").padStart(64, "0")}`;

const messageHex = (message: string) => {
  const hex = message.replace(/^0x/, "");
  if (!/^[0-9a-f]*$/i.test(hex) || hex.length < 752 || hex.length % 2) throw new Error("Circle message is malformed.");
  return hex;
};
const uint32At = (hex: string, byte: number) => Number(BigInt(`0x${hex.slice(byte * 2, byte * 2 + 8)}`));
const fieldAt = (hex: string, byte: number, length = 32) => hex.slice(byte * 2, (byte + length) * 2);

/** Bind Iris's populated v2 message to the source event and approved burn; only four documented fields may change. */
export function bindCircleAttestedMessage(sourceMessage: string, attestedMessage: string, expected: {
  originDomain: number; destinationDomain: number; burnToken: string; pocket: string; amountUnits: bigint; maxFeeUnits: bigint;
}): { nonce: string; attestedMessage: string } {
  const source = messageHex(sourceMessage), attested = messageHex(attestedMessage);
  if (source.length !== attested.length) throw new Error("Circle's attested message has a different size.");
  const own = expected.pocket.slice(2).toLowerCase().padStart(64, "0");
  const messenger = TOKEN_MESSENGER_V2.slice(2).toLowerCase().padStart(64, "0");
  for (const byte of [0, 4, 8, 44, 76, 108, 140]) if (fieldAt(source, byte, byte === 140 ? 4 : byte === 0 || byte === 4 || byte === 8 ? 4 : 32) !== fieldAt(attested, byte, byte === 140 ? 4 : byte === 0 || byte === 4 || byte === 8 ? 4 : 32)) throw new Error("Circle changed an invariant message header.");
  if (uint32At(source, 0) !== uint32At(attested, 0) || uint32At(source, 4) !== expected.originDomain || uint32At(source, 8) !== expected.destinationDomain) throw new Error("Circle message domains are wrong.");
  if (fieldAt(source, 12) !== "0".repeat(64) || fieldAt(attested, 12) === "0".repeat(64)) throw new Error("Circle did not populate the attested nonce.");
  if (fieldAt(source, 44) !== messenger || fieldAt(source, 76) !== messenger || fieldAt(source, 108) !== "0".repeat(64)) throw new Error("Circle message contracts or destination caller are wrong.");
  if (uint32At(source, 140) !== CCTP_STANDARD_FINALITY || uint32At(source, 144) !== 0 || uint32At(attested, 144) < CCTP_STANDARD_FINALITY) throw new Error("Circle finality does not match Standard transfer terms.");
  for (const byte of [0, 4, 36, 68, 100, 132]) if (fieldAt(source, 148 + byte) !== fieldAt(attested, 148 + byte)) throw new Error("Circle changed the approved burn body.");
  if (fieldAt(source, 148 + 4) !== expected.burnToken.slice(2).toLowerCase().padStart(64, "0") || fieldAt(source, 148 + 36) !== own || fieldAt(source, 148 + 100) !== own) throw new Error("Circle burn token, recipient or sender is wrong.");
  if (BigInt(`0x${fieldAt(source, 148 + 68)}`) !== expected.amountUnits || BigInt(`0x${fieldAt(source, 148 + 132)}`) !== expected.maxFeeUnits) throw new Error("Circle burn amount or maximum fee changed.");
  if (BigInt(`0x${fieldAt(source, 148 + 164)}`) !== 0n || BigInt(`0x${fieldAt(attested, 148 + 164)}`) > expected.maxFeeUnits) throw new Error("Circle executed an unexpected fee.");
  if (BigInt(`0x${fieldAt(source, 148 + 196)}`) !== 0n || fieldAt(source, 376, source.length / 2 - 376) !== "" || fieldAt(attested, 376, attested.length / 2 - 376) !== "") throw new Error("Circle added hook data or a source expiration.");
  return { nonce: `0x${fieldAt(attested, 12)}`, attestedMessage: `0x${attested}` };
}

/** Match a destination MessageReceived log to the attested nonce, contracts and body. */
export function circleMessageReceivedMatches(log: BridgeLog, input: { nonce: string; sourceDomain: number; attestedMessage: string }): boolean {
  if (log.address.toLowerCase() !== MESSAGE_TRANSMITTER_V2.toLowerCase() || log.topics[0]?.toLowerCase() !== MESSAGE_RECEIVED_TOPIC || log.topics[2]?.toLowerCase() !== input.nonce.toLowerCase()) return false;
  const data = log.data.replace(/^0x/, "");
  if (data.length < 256) return false;
  const sourceDomain = Number(BigInt(`0x${data.slice(0, 64)}`));
  const sender = data.slice(64, 128);
  const offset = Number(BigInt(`0x${data.slice(128, 192)}`)) * 2;
  if (offset + 64 > data.length) return false;
  const length = Number(BigInt(`0x${data.slice(offset, offset + 64)}`)) * 2;
  const body = data.slice(offset + 64, offset + 64 + length);
  return sourceDomain === input.sourceDomain && sender === TOKEN_MESSENGER_V2.slice(2).toLowerCase().padStart(64, "0")
    && body === messageHex(input.attestedMessage).slice(148 * 2);
}

export type BridgeLog = { address: string; topics: string[]; data: string; transactionHash?: string };
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const topicAddress = (topic: string | undefined) => topic ? `0x${topic.slice(-40)}`.toLowerCase() : "";

/** The ABI-encoded dynamic bytes in MessageSent(bytes), with strict bounds. */
export function messageFromLogs(logs: BridgeLog[]): string | null {
  const matches = logs.filter((log) => same(log.address, MESSAGE_TRANSMITTER_V2) && log.topics[0]?.toLowerCase() === MESSAGE_SENT_TOPIC);
  if (matches.length !== 1) return null;
  const data = matches[0]!.data.replace(/^0x/, "");
  if (!/^[0-9a-f]*$/i.test(data) || data.length < 128) return null;
  const offset = Number(BigInt(`0x${data.slice(0, 64)}`)) * 2;
  if (offset + 64 > data.length) return null;
  const length = Number(BigInt(`0x${data.slice(offset, offset + 64)}`)) * 2;
  if (!Number.isSafeInteger(length) || length <= 0 || offset + 64 + length > data.length) return null;
  return `0x${data.slice(offset + 64, offset + 64 + length)}`;
}

/** Actual native-USDC paid to the member in a confirmed destination receipt. */
export function usdcPaidFromLogs(logs: BridgeLog[], token: string, recipient: string): bigint {
  let paid = 0n;
  for (const log of logs) {
    if (!same(log.address, token) || log.topics[0]?.toLowerCase() !== ERC20_TRANSFER_TOPIC) continue;
    if (topicAddress(log.topics[2]) !== recipient.toLowerCase()) continue;
    const amount = log.data.replace(/^0x/, "").slice(0, 64);
    if (/^[0-9a-f]{64}$/i.test(amount)) paid += BigInt(`0x${amount}`);
  }
  return paid;
}

/** Code and relationship checks required before the pinned contracts may be called. */
const QUALIFIED_TOKEN_IMPLEMENTATIONS = new Set(["0x555e272506c06e7e559d57418563742afe363ec8"]);
const QUALIFIED_MESSAGE_IMPLEMENTATIONS = new Set(["0xa30c41865729c248067704d4db9f38385cbe1186", "0x7db629f6acc20be49a0a7565c21cc178e9ac21e3"]);
export function circleContractAnswersOk(input: {
  tokenMessengerCode: string | null;
  messageTransmitterCode: string | null;
  tokenMessengerImplementation: string | null;
  messageTransmitterImplementation: string | null;
  localMessageTransmitter: string | null;
}): boolean {
  const code = (value: string | null) => value?.replace(/^0x/, "").toLowerCase() ?? "";
  const messenger = code(input.tokenMessengerCode), transmitter = code(input.messageTransmitterCode);
  const returned = input.localMessageTransmitter?.replace(/^0x/, "").slice(-40).toLowerCase();
  return QUALIFIED_TOKEN_IMPLEMENTATIONS.has(input.tokenMessengerImplementation?.toLowerCase() ?? "")
    && QUALIFIED_MESSAGE_IMPLEMENTATIONS.has(input.messageTransmitterImplementation?.toLowerCase() ?? "")
    && messenger.length > 100 && transmitter.length > 100
    && messenger.includes(selector("depositForBurn(uint256,uint32,bytes32,address,bytes32,uint256,uint32)"))
    && transmitter.includes(selector("receiveMessage(bytes,bytes)"))
    && returned === MESSAGE_TRANSMITTER_V2.slice(2).toLowerCase();
}
