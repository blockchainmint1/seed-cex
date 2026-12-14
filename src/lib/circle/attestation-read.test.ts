import { describe, expect, it, afterEach } from "bun:test";
import { NATIVE_USDC } from "@/lib/bridge";
import { readCircleAttestation } from "./execution.server";

const BURN_TXID = "0xd83a30e4b09b0ba0473b9506674369021b7b75cd8fd732d5e602fa4c524024f6";
const SOURCE_MESSAGE = `0x${"00".repeat(400)}`;
const EXPECTED = {
  burnToken: NATIVE_USDC.base,
  pocket: "0x90C75cd3F9880b2Ce09b4FF620181c7c31d3b781",
  amountUnits: 23_000_000n,
  maxFeeUnits: 0n,
};

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

const answer = (body: unknown, status = 200) => {
  globalThis.fetch = (async () => new Response(JSON.stringify(body), {
    status, headers: { "content-type": "application/json" },
  })) as typeof fetch;
};

describe("Circle attestation read", () => {
  it("treats Circle's still-confirming answer as pending instead of an error", async () => {
    // The exact answer Iris gave for a burn that had not reached its finality threshold.
    answer({
      messages: [{
        attestation: "PENDING", message: null,
        eventNonce: "0xd4089faa6341397eccefb0d3b5c8fcc8d6995f093e347010d7639e78fe23869d",
        cctpVersion: 2, status: "pending_confirmations", decodedMessage: null, delayReason: null,
      }],
      sourceTxHash: BURN_TXID,
    });
    expect(await readCircleAttestation("base", "ethereum", BURN_TXID, SOURCE_MESSAGE, EXPECTED)).toEqual({ status: "pending" });
  });

  it("treats a message the service has not indexed yet as pending", async () => {
    globalThis.fetch = (async () => new Response("", { status: 404 })) as typeof fetch;
    expect(await readCircleAttestation("base", "ethereum", BURN_TXID, SOURCE_MESSAGE, EXPECTED)).toEqual({ status: "pending" });
  });

  it("treats a message that does not bind to this burn as pending", async () => {
    answer({ messages: [{ status: "complete", message: `0x${"11".repeat(400)}`, attestation: `0x${"22".repeat(100)}` }] });
    expect(await readCircleAttestation("base", "ethereum", BURN_TXID, SOURCE_MESSAGE, EXPECTED)).toEqual({ status: "pending" });
  });

  it("refuses a service outage so the saved burn is checked again", async () => {
    answer({ error: "boom" }, 500);
    await expect(readCircleAttestation("base", "ethereum", BURN_TXID, SOURCE_MESSAGE, EXPECTED))
      .rejects.toThrow("attestation service could not answer");
  });
});
