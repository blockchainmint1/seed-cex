import { describe, expect, test } from "bun:test";
import { matchingSendEvidence, persistBeforeBroadcast } from "./send-evidence";

describe("interrupted exchange sends", () => {
  const a = { status: "used", txid: "a".repeat(64), userId: "seller", amount: 1000, from: "pocket", to: "buyer" };
  test("only the authorized 1000 coin payment can recover its record", () => {
    expect(matchingSendEvidence(a, { payer: "seller", amount: 1000 })).toBe(true);
    expect(matchingSendEvidence(a, { payer: "someone-else", amount: 1000 })).toBe(false);
    expect(matchingSendEvidence(a, { payer: "seller", amount: 10 })).toBe(false);
    expect(matchingSendEvidence({ ...a, txid: null }, { payer: "seller", amount: 1000 })).toBe(false);
  });
  test("records signed raw evidence before the approval and network send", async () => {
    const calls: string[] = [];
    await persistBeforeBroadcast("signed-raw", async (raw) => { calls.push(raw); }, async () => { calls.push("approval"); });
    calls.push("broadcast");
    expect(calls).toEqual(["signed-raw", "approval", "broadcast"]);
  });
  test("failed evidence storage prevents broadcast", async () => {
    let broadcast = false;
    try {
      await persistBeforeBroadcast("raw", async () => { throw new Error("offline"); }, async () => {});
      broadcast = true;
    } catch {}
    expect(broadcast).toBe(false);
  });
});