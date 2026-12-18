import { describe, expect, test } from "bun:test";
import { SIGNED_TX_BURIED_CONFIRMATIONS, SIGNED_TX_DEAD_MIN_AGE_MS, signedTxOutcome, withoutHeldCoins, type SignedInputFact } from "./signed-inputs";

const OLD = SIGNED_TX_DEAD_MIN_AGE_MS + 1;
const spentInBlock: SignedInputFact = { txid: "a".repeat(64), vout: 1, unspentInChain: false, createdConfirmations: 12, outputExists: true };
const stillThere: SignedInputFact = { txid: "b".repeat(64), vout: 0, unspentInChain: true, createdConfirmations: null, outputExists: null };

describe("audit SI1: when a signed payment stops holding its coins", () => {
  test("only a buried payment counts as confirmed", () => {
    expect(signedTxOutcome({ ageMs: OLD, confirmations: SIGNED_TX_BURIED_CONFIRMATIONS, inputs: null })).toEqual({ kind: "confirmed" });
    expect(signedTxOutcome({ ageMs: OLD, confirmations: SIGNED_TX_BURIED_CONFIRMATIONS - 1, inputs: null })).toEqual({ kind: "waiting" });
    expect(signedTxOutcome({ ageMs: OLD, confirmations: 0, inputs: [spentInBlock] })).toEqual({ kind: "waiting" });
  });
  test("a payment the node has never heard of is dead only when one of its coins was spent in a block", () => {
    expect(signedTxOutcome({ ageMs: OLD, confirmations: "unknown", inputs: [stillThere, spentInBlock] })).toEqual({ kind: "dead", spent: { txid: spentInBlock.txid, vout: 1 } });
    expect(signedTxOutcome({ ageMs: OLD, confirmations: "unknown", inputs: [stillThere] })).toEqual({ kind: "waiting" });
  });
  test("time alone never frees a coin", () => {
    expect(signedTxOutcome({ ageMs: 365 * 86_400_000, confirmations: "unknown", inputs: [stillThere] })).toEqual({ kind: "waiting" });
    expect(signedTxOutcome({ ageMs: 365 * 86_400_000, confirmations: "unknown", inputs: [] })).toEqual({ kind: "waiting" });
  });
  test("a failed read, a young payment or an unproven coin all keep waiting", () => {
    expect(signedTxOutcome({ ageMs: OLD, confirmations: null, inputs: [spentInBlock] })).toEqual({ kind: "waiting" });
    expect(signedTxOutcome({ ageMs: SIGNED_TX_DEAD_MIN_AGE_MS - 1, confirmations: "unknown", inputs: [spentInBlock] })).toEqual({ kind: "waiting" });
    expect(signedTxOutcome({ ageMs: OLD, confirmations: "unknown", inputs: null })).toEqual({ kind: "waiting" });
    expect(signedTxOutcome({ ageMs: OLD, confirmations: "unknown", inputs: [{ ...spentInBlock, unspentInChain: null }] })).toEqual({ kind: "waiting" });
    // The coin's own transaction is not in a block, or never had that output: "spent" proves nothing.
    expect(signedTxOutcome({ ageMs: OLD, confirmations: "unknown", inputs: [{ ...spentInBlock, createdConfirmations: 0 }] })).toEqual({ kind: "waiting" });
    expect(signedTxOutcome({ ageMs: OLD, confirmations: "unknown", inputs: [{ ...spentInBlock, createdConfirmations: null }] })).toEqual({ kind: "waiting" });
    expect(signedTxOutcome({ ageMs: OLD, confirmations: "unknown", inputs: [{ ...spentInBlock, outputExists: false }] })).toEqual({ kind: "waiting" });
  });
  test("held coins are never offered to another payment", () => {
    const coins = [{ txid: "A".repeat(64), vout: 0, amount: 1 }, { txid: "a".repeat(64), vout: 1, amount: 2 }, { txid: "c".repeat(64), vout: 0, amount: 3 }];
    expect(withoutHeldCoins(coins, [{ prev_txid: "a".repeat(64), vout: 0 }]).map((c) => c.amount)).toEqual([2, 3]);
    expect(withoutHeldCoins(coins, [])).toBe(coins);
  });
});
