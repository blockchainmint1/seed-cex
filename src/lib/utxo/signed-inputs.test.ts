import { describe, expect, test } from "bun:test";
import { backfillDecision, heldCoinAddressesKnown, nodeLookupMiss, permanentRejectReason, SIGNED_RELEASE_MAX_COINS, signedReleaseProblem, SIGNED_TX_BURIED_CONFIRMATIONS, SIGNED_TX_DEAD_MIN_AGE_MS, signedTxOutcome, withoutHeldCoins, type SignedInputFact } from "./signed-inputs";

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

describe("audit SI2: 'no such transaction' is proof only with a synced transaction index", () => {
  test("index synced: the payment is unknown", () => expect(nodeLookupMiss(-5, true)).toBe("unknown"));
  test("index off or unreadable: a failed read, so the payment keeps waiting", () => {
    expect(nodeLookupMiss(-5, false)).toBeNull();
    expect(signedTxOutcome({ ageMs: 10 * SIGNED_TX_DEAD_MIN_AGE_MS, confirmations: nodeLookupMiss(-5, false), inputs: [{ txid: "a".repeat(64), vout: 0, unspentInChain: false, createdConfirmations: 9, outputExists: true }] }).kind).toBe("waiting");
  });
  test("any other node error is never 'unknown'", () => {
    expect(nodeLookupMiss(-28, true)).toBeNull();
    expect(nodeLookupMiss(undefined, true)).toBeNull();
  });
});

describe("audit SI3: supervised release of coins held by a refused payment", () => {
  const admin = "11111111-1111-4111-8111-111111111111", member = "22222222-2222-4222-8222-222222222222";
  const ok = { chain: "txc", settled: false, txIndexSynced: true, unknownToNode: true as boolean | null, coinsUnspent: [true, true] as Array<boolean | null>, accept: { allowed: false, reason: "dust" as unknown } as { allowed: boolean; reason: unknown } | null, owners: [member] as string[] | null, adminId: admin };

  test("every proof present: allowed", () => expect(signedReleaseProblem(ok)).toBeNull());
  test("permanent reasons are recognised with the node's extras stripped", () => {
    expect(permanentRejectReason("dust")).toBe("dust");
    expect(permanentRejectReason("64: dust")).toBe("dust");
    expect(permanentRejectReason("min relay fee not met")).toBe("min relay fee not met");
    expect(permanentRejectReason("mandatory-script-verify-flag-failed (Signature must be zero for failed CHECK(MULTI)SIG operation)")).toBe("mandatory-script-verify-flag-failed");
    expect(permanentRejectReason("bad-txns-in-belowout")).toBe("bad-txns-in-belowout");
  });
  test("refusals that can change, or mean it was sent, never release", () => {
    for (const r of ["missing-inputs", "bad-txns-inputs-missingorspent", "txn-mempool-conflict", "too-long-mempool-chain", "mempool min fee not met", "insufficient fee", "txn-already-known", "txn-already-in-mempool", "non-final", "bad-txns-premature-spend-of-coinbase", "", undefined, 64]) {
      expect(permanentRejectReason(r)).toBeNull();
      expect(signedReleaseProblem({ ...ok, accept: { allowed: false, reason: r } })).toMatch(/not a permanent one/);
    }
  });
  test("the node must not know the payment, with its index synced", () => {
    expect(signedReleaseProblem({ ...ok, txIndexSynced: false })).toMatch(/index is not synced/);
    expect(signedReleaseProblem({ ...ok, unknownToNode: false })).toMatch(/may still confirm/);
    expect(signedReleaseProblem({ ...ok, unknownToNode: null })).toMatch(/may still confirm/);
  });
  test("every held coin must be read and still unspent", () => {
    expect(signedReleaseProblem({ ...ok, coinsUnspent: [true, null] })).toMatch(/could not be read/);
    expect(signedReleaseProblem({ ...ok, coinsUnspent: [true, false] })).toMatch(/already spent in a block/);
    expect(signedReleaseProblem({ ...ok, coinsUnspent: [] })).toMatch(/could not all be checked/);
    expect(signedReleaseProblem({ ...ok, coinsUnspent: Array(SIGNED_RELEASE_MAX_COINS + 1).fill(true) })).toMatch(/could not all be checked/);
  });
  test("a payment the node would accept, or could not test, is not released", () => {
    expect(signedReleaseProblem({ ...ok, accept: { allowed: true, reason: undefined } })).toMatch(/would accept/);
    expect(signedReleaseProblem({ ...ok, accept: null })).toMatch(/could not test/);
  });
  test("the admin must not own the coins, and the owners must be traceable", () => {
    expect(signedReleaseProblem({ ...ok, owners: [member, admin] })).toMatch(/Another admin/);
    expect(signedReleaseProblem({ ...ok, owners: null })).toMatch(/could not trace/);
    expect(signedReleaseProblem({ ...ok, owners: [] })).toBeNull();
  });
  test("audit SI6: a held coin from an address that is neither a member pocket nor Seeds' own fails the trace", () => {
    expect(heldCoinAddressesKnown(["Tmember", "Tgift"], ["Tmember"], ["Tgift"])).toBe(true);
    expect(heldCoinAddressesKnown(["Tgift"], [], ["Tgift"])).toBe(true);
    expect(heldCoinAddressesKnown(["Tmember", "Tstranger"], ["Tmember"], ["Tgift"])).toBe(false);
    expect(heldCoinAddressesKnown(["Tstranger"], [], [])).toBe(false);
    expect(heldCoinAddressesKnown([], ["Tmember"], [])).toBe(false);
  });
  test("Litecoin and settled payments are out", () => {
    expect(signedReleaseProblem({ ...ok, chain: "ltc" })).toMatch(/needs a Seeds node/);
    expect(signedReleaseProblem({ ...ok, settled: true })).toMatch(/final outcome/);
  });
});

describe("audit SI4: loading payments signed before the fence", () => {
  test("a buried payment is skipped; anything younger, unknown or unreadable is loaded", () => {
    expect(backfillDecision({ alreadyRecorded: false, confirmations: SIGNED_TX_BURIED_CONFIRMATIONS })).toBe("confirmed");
    expect(backfillDecision({ alreadyRecorded: false, confirmations: SIGNED_TX_BURIED_CONFIRMATIONS - 1 })).toBe("load");
    expect(backfillDecision({ alreadyRecorded: false, confirmations: 0 })).toBe("load");
    expect(backfillDecision({ alreadyRecorded: false, confirmations: null })).toBe("load");
  });
  test("a payment already in the record is left alone", () =>
    expect(backfillDecision({ alreadyRecorded: true, confirmations: null })).toBe("already_recorded"));
});
