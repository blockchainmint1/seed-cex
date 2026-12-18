import { describe, expect, test } from "bun:test";
import { DEAD_REPLACE_CONFIRMATIONS, deadReplacementProblem, replaceableLeg, spentCoinOf, type ReplaceLeg } from "./replace-dead";

const OLD = "a".repeat(64), CONFLICT = "b".repeat(64), COIN = "c".repeat(64);
const paid: ReplaceLeg = { id: "1", leg: "usdc", releaseTxid: "0x" + "d".repeat(64), hasRaw: true, network: "ethereum", confirmed: true };
const dead: ReplaceLeg = { id: "2", leg: "tsd", releaseTxid: OLD, hasRaw: true, network: "txc", confirmed: false };
const ok = {
  tradeStatus: "disputed", adminId: "admin", makerId: "maker" as string | null, takerId: "taker" as string | null, leg: dead as ReplaceLeg | null,
  fence: { deadReason: `conflict:${COIN}:1`, confirmed: false, sameBytes: true } as { deadReason: string | null; confirmed: boolean; sameBytes: boolean } | null,
  alreadyReplaced: false as boolean | null, otherPayment: false as boolean | null, conflictTxid: CONFLICT, txIndexSynced: true, oldUnknownToNode: true as boolean | null,
  conflict: { confirmations: DEAD_REPLACE_CONFIRMATIONS, spends: [{ txid: COIN, vout: 1 }] } as { confirmations: number; spends: Array<{ txid: string; vout: number }> } | null,
};

describe("replacing a dead trade payment (audit SI1 follow-up)", () => {
  test("every proof present: allowed", () => expect(deadReplacementProblem(ok)).toBeNull());
  test("only the fence's conflict outcome counts as dead", () => {
    expect(spentCoinOf(`conflict:${COIN}:7`)).toEqual({ txid: COIN, vout: 7 });
    expect(spentCoinOf("released:someone:dust")).toBeNull();
    expect(spentCoinOf(null)).toBeNull();
    for (const deadReason of [null, "released:x:dust"]) expect(deadReplacementProblem({ ...ok, fence: { deadReason, confirmed: false, sameBytes: true } })).toMatch(/may still arrive/);
    expect(deadReplacementProblem({ ...ok, fence: null })).toMatch(/signed-coin record/);
    expect(deadReplacementProblem({ ...ok, fence: { ...ok.fence!, sameBytes: false } })).toMatch(/signed-coin record/);
    expect(deadReplacementProblem({ ...ok, fence: { ...ok.fence!, confirmed: true } })).toMatch(/confirmed/);
  });
  test("the named transaction must spend the recorded coin with six confirmations", () => {
    expect(deadReplacementProblem({ ...ok, conflict: { confirmations: DEAD_REPLACE_CONFIRMATIONS - 1, spends: [{ txid: COIN, vout: 1 }] } })).toMatch(/6 confirmations/);
    expect(deadReplacementProblem({ ...ok, conflict: { confirmations: 99, spends: [{ txid: COIN, vout: 0 }] } })).toMatch(/does not spend/);
    expect(deadReplacementProblem({ ...ok, conflict: null })).toMatch(/doesn't know the transaction/);
    expect(deadReplacementProblem({ ...ok, conflictTxid: OLD })).toMatch(/dead payment itself/);
    expect(deadReplacementProblem({ ...ok, conflictTxid: "nope" })).toMatch(/64-character/);
  });
  test("the old payment must be unknown to a node with a synced index", () => {
    expect(deadReplacementProblem({ ...ok, txIndexSynced: false })).toMatch(/index is not synced/);
    expect(deadReplacementProblem({ ...ok, oldUnknownToNode: false })).toMatch(/may still confirm/);
    expect(deadReplacementProblem({ ...ok, oldUnknownToNode: null })).toMatch(/may still confirm/);
  });
  test("a party to the trade, a second replacement, or another payment for the side all refuse", () => {
    expect(deadReplacementProblem({ ...ok, adminId: "maker" })).toMatch(/Another admin/);
    expect(deadReplacementProblem({ ...ok, adminId: "taker" })).toMatch(/Another admin/);
    expect(deadReplacementProblem({ ...ok, alreadyReplaced: true })).toMatch(/already replaced once/);
    expect(deadReplacementProblem({ ...ok, alreadyReplaced: null })).toMatch(/couldn't read/);
    expect(deadReplacementProblem({ ...ok, otherPayment: true })).toMatch(/Another approval or payment/);
    expect(deadReplacementProblem({ ...ok, otherPayment: null })).toMatch(/couldn't read/);
    expect(deadReplacementProblem({ ...ok, tradeStatus: "settled" })).toMatch(/Only a held trade/);
  });
  test("only one unconfirmed TXC or ISK side, with the other side confirmed, can be replaced", () => {
    expect(replaceableLeg([paid, dead])).toEqual(dead);
    expect(replaceableLeg([{ ...paid, confirmed: false }, dead])).toBeNull();
    expect(replaceableLeg([paid, { ...dead, network: "ethereum" }])).toBeNull();
    expect(replaceableLeg([paid, { ...dead, hasRaw: false }])).toBeNull();
    expect(replaceableLeg([paid, { ...dead, releaseTxid: null }])).toBeNull();
    expect(replaceableLeg([paid, { ...dead, confirmed: true }])).toBeNull();
    expect(replaceableLeg([dead])).toBeNull();
    expect(deadReplacementProblem({ ...ok, leg: null })).toMatch(/no unconfirmed TXC or ISK payment/);
  });
});
