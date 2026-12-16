import { beforeEach, describe, expect, mock, test } from "bun:test";
import { SOL_TOKEN_PROGRAM, SOL_USDC_MINT, solAssociatedTokenAddress } from "./solana-spl";

const FROM = "4jUDa9gFRtwua6GDHhfnLRZRv7XZr1dLexxEbQ6VeR3M";
const TO = "vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg";
const source = solAssociatedTokenAddress(FROM, SOL_USDC_MINT), destination = solAssociatedTokenAddress(TO, SOL_USDC_MINT);
let signatureStatus: unknown;
const calls: string[] = [];

mock.module("@/lib/xchain/send-io.server", () => ({
  solSigStatus: async () => { calls.push("status"); return signatureStatus; },
  sol: async (method: string) => {
    calls.push(method);
    if (method !== "getTransaction") throw new Error(`Unexpected ${method}`);
    // Real getTransaction shape: no confirmationStatus at root or in meta.
    return { meta: { err: null }, transaction: { message: { instructions: [{ program: "spl-token", programId: SOL_TOKEN_PROGRAM, parsed: {
      type: "transferChecked", info: { source, destination, mint: SOL_USDC_MINT, owner: FROM, tokenAmount: { amount: "1234567", decimals: 6 } },
    } }] } } };
  },
  solBlockhash: async () => { throw new Error("not used"); },
  solLamports: async () => { throw new Error("not used"); },
}));

const { solSplTxStatus } = await import("./solana-spl.server");

describe("Solana SPL finalized delivery", () => {
  beforeEach(() => { calls.length = 0; signatureStatus = { confirmationStatus: "finalized", err: null }; });

  test("uses getSignatureStatuses for finality, then the real getTransaction shape for the exact transfer", async () => {
    expect(await solSplTxStatus("signature", FROM, TO, "USDC", 1_234_567n)).toEqual({ confirmations: 1, success: true });
    expect(calls).toEqual(["status", "getTransaction"]);
  });

  test("a finalized execution failure is terminal without claiming a token transfer", async () => {
    signatureStatus = { confirmationStatus: "finalized", err: { InstructionError: [1, "Custom"] } };
    expect(await solSplTxStatus("signature", FROM, TO, "USDC", 1_234_567n)).toEqual({ confirmations: 1, success: false });
    expect(calls).toEqual(["status"]);
  });

  test("confirmed but not finalized keeps waiting", async () => {
    signatureStatus = { confirmationStatus: "confirmed", err: null };
    expect(await solSplTxStatus("signature", FROM, TO, "USDC", 1_234_567n)).toEqual({ confirmations: 0, success: null });
    expect(calls).toEqual(["status"]);
  });
});
