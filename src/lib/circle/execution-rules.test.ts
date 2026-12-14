import { describe, expect, test } from "bun:test";
import { NATIVE_USDC } from "@/lib/bridge";
import { CCTP_DOMAIN, CCTP_STANDARD_FINALITY } from "./rules";
import {
  bindCircleAttestedMessage, circleBurnCall, circleContractAnswersOk, circleMessageReceivedMatches, circleMintCall, LOCAL_MESSAGE_TRANSMITTER_CALL,
  MESSAGE_RECEIVED_TOPIC, MESSAGE_SENT_TOPIC, messageFromLogs, selector, TOKEN_MESSENGER_V2, MESSAGE_TRANSMITTER_V2, usdcPaidFromLogs,
} from "./execution-rules";

const pocket = "0x1234567890abcdef1234567890abcdef12345678";
const word = (n: bigint | number) => BigInt(n).toString(16).padStart(64, "0");
const bytesTail = (body: string) => word(body.length / 2) + body.padEnd(Math.ceil(body.length / 64) * 64, "0");

describe("Circle execution calldata", () => {
  test("burn pins amount, destination, own recipient, zero caller, exact fee and Standard finality", () => {
    const call = circleBurnCall({ amountUnits: 123_456789n, origin: "ethereum", destination: "base", burnToken: NATIVE_USDC.ethereum, pocket, maxFeeUnits: 17n });
    expect(call.to).toBe(TOKEN_MESSENGER_V2);
    expect(call.value).toBe(0n);
    expect(call.data).toContain(word(123_456789n));
    expect(call.data).toContain(word(CCTP_DOMAIN.base));
    expect(call.data).toContain(pocket.slice(2).padStart(64, "0"));
    expect(call.data).toContain(NATIVE_USDC.ethereum.slice(2).padStart(64, "0"));
    expect(call.data).toContain(word(17n));
    expect(call.data.endsWith(word(CCTP_STANDARD_FINALITY))).toBe(true);
    expect(call.data).toContain("0".repeat(64));
  });

  test("mint uses both exact dynamic byte strings", () => {
    const message = `0x${"11".repeat(70)}`, attestation = `0x${"22".repeat(65)}`;
    const call = circleMintCall(message, attestation);
    expect(call.to).toBe(MESSAGE_TRANSMITTER_V2);
    expect(call.data.startsWith(`0x${selector("receiveMessage(bytes,bytes)")}${word(64)}${word(192)}`)).toBe(true);
    expect(call.data.endsWith(bytesTail(attestation.slice(2)))).toBe(true);
    expect(call.data).toContain(bytesTail(message.slice(2)));
  });

  test("local transmitter selector is the documented public getter", () => {
    expect(LOCAL_MESSAGE_TRANSMITTER_CALL).toBe(`0x${selector("localMessageTransmitter()")}`);
  });
});

describe("Circle receipt evidence", () => {
  test("reads only one MessageSent log from the pinned transmitter", () => {
    const message = "aabbcc";
    const log = { address: MESSAGE_TRANSMITTER_V2, topics: [MESSAGE_SENT_TOPIC], data: `0x${word(32)}${bytesTail(message)}` };
    expect(messageFromLogs([log])).toBe(`0x${message}`);
    expect(messageFromLogs([{ ...log, address: pocket }])).toBeNull();
    expect(messageFromLogs([log, log])).toBeNull();
  });

  test("sums only USDC transfers to the member", () => {
    const topic = `0x${"0".repeat(24)}${pocket.slice(2)}`;
    const logs = [
      { address: NATIVE_USDC.base, topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", `0x${word(1)}`, topic], data: `0x${word(50n)}` },
      { address: NATIVE_USDC.base, topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", `0x${word(1)}`, topic], data: `0x${word(25n)}` },
      { address: pocket, topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", `0x${word(1)}`, topic], data: `0x${word(999n)}` },
    ];
    expect(usdcPaidFromLogs(logs, NATIVE_USDC.base, pocket)).toBe(75n);
  });
});

describe("Circle v2 attested-message recovery", () => {
  const u32 = (n: number) => n.toString(16).padStart(8, "0");
  const own = pocket.slice(2).padStart(64, "0");
  const messenger = TOKEN_MESSENGER_V2.slice(2).toLowerCase().padStart(64, "0");
  const burn = NATIVE_USDC.ethereum.slice(2).padStart(64, "0");
  const body = u32(1) + burn + own + word(123_456789n) + own + word(17n) + word(0) + word(0);
  const source = `0x${u32(1)}${u32(0)}${u32(6)}${"0".repeat(64)}${messenger}${messenger}${"0".repeat(64)}${u32(2000)}${u32(0)}${body}`;
  const replace = (message: string, byte: number, value: string) => `0x${message.slice(2, 2 + byte * 2)}${value}${message.slice(2 + byte * 2 + value.length)}`;
  const nonce = `0x${"ab".repeat(32)}`;
  const attested = replace(replace(replace(replace(source, 12, nonce.slice(2)), 144, u32(2000)), 148 + 164, word(17n)), 148 + 196, word(999n));
  const terms = { originDomain: 0, destinationDomain: 6, burnToken: NATIVE_USDC.ethereum, pocket, amountUnits: 123_456789n, maxFeeUnits: 17n };

  test("accepts only Iris-populated nonce, finality, executed fee and expiration changes", () => {
    expect(bindCircleAttestedMessage(source, attested, terms)).toEqual({ nonce, attestedMessage: attested });
    expect(() => bindCircleAttestedMessage(source, replace(attested, 148 + 68, word(123_456788n)), terms)).toThrow(/burn body/i);
    expect(() => bindCircleAttestedMessage(source, replace(attested, 148 + 164, word(18n)), terms)).toThrow(/fee/i);
  });

  test("matches a third-party mint by nonce, transmitter, source domain and exact body", () => {
    const eventBody = attested.slice(298);
    const data = `0x${word(0)}${messenger}${word(96)}${word(eventBody.length / 2)}${eventBody}`;
    const log = { address: MESSAGE_TRANSMITTER_V2, topics: [MESSAGE_RECEIVED_TOPIC, `0x${own}`, nonce], data };
    expect(circleMessageReceivedMatches(log, { nonce, sourceDomain: 0, attestedMessage: attested })).toBe(true);
    expect(circleMessageReceivedMatches(log, { nonce: `0x${"00".repeat(32)}`, sourceDomain: 0, attestedMessage: attested })).toBe(false);
  });
});

describe("Circle contract verification", () => {
  const burnSelector = selector("depositForBurn(uint256,uint32,bytes32,address,bytes32,uint256,uint32)");
  const mintSelector = selector("receiveMessage(bytes,bytes)");
  test("requires code, both selectors and the pinned transmitter relationship", () => {
    expect(circleContractAnswersOk({
      tokenMessengerCode: `0x${"00".repeat(60)}${burnSelector}`,
      messageTransmitterCode: `0x${"00".repeat(60)}${mintSelector}`,
      tokenMessengerImplementation: "0x555e272506c06e7e559d57418563742afe363ec8",
      messageTransmitterImplementation: "0xa30c41865729c248067704d4db9f38385cbe1186",
      localMessageTransmitter: `0x${word(BigInt(MESSAGE_TRANSMITTER_V2))}`,
    })).toBe(true);
    expect(circleContractAnswersOk({ tokenMessengerCode: "0x", messageTransmitterCode: "0x1234", tokenMessengerImplementation: null, messageTransmitterImplementation: null, localMessageTransmitter: null })).toBe(false);
  });
});
