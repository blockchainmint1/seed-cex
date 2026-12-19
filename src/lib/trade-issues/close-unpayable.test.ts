import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { NODE_DUST_FLOOR_UNITS } from "@/lib/utxo/dust";
import { DEAD_REPLACE_CONFIRMATIONS, type ReplaceLeg } from "./replace-dead";
import { CLOSED_UNPAYABLE_STATUS, closeUnpayableProblem, closureNotice, coinUnits, unpayableFloorUnits, unpayableSide } from "./close-unpayable";
import { resolvedIssueOutcome } from "@/components/admin/resolved-issues";
import { TRADE_LABEL, tradeTone } from "@/lib/activity/activity-rules";
import { CAUSES } from "./diagnose";

const OLD = "a".repeat(64), CONFLICT = "b".repeat(64), COIN = "c".repeat(64);
const dead: ReplaceLeg = { id: "2", leg: "txc", releaseTxid: OLD, hasRaw: true, network: "txc", confirmed: false };
const ok = {
  tradeStatus: "disputed", adminId: "admin", makerId: "maker" as string | null, takerId: "taker" as string | null, leg: dead as ReplaceLeg | null,
  fence: { deadReason: `conflict:${COIN}:1`, confirmed: false, sameBytes: true } as { deadReason: string | null; confirmed: boolean; sameBytes: boolean } | null,
  alreadyReplaced: false as boolean | null, otherPayment: false as boolean | null, conflictTxid: CONFLICT, txIndexSynced: true, oldUnknownToNode: true as boolean | null,
  conflict: { confirmations: DEAD_REPLACE_CONFIRMATIONS, spends: [{ txid: COIN, vout: 1 }] } as { confirmations: number; spends: Array<{ txid: string; vout: number }> } | null,
  owedAmount: 0.00005452 as number | null, recordedAmount: "0.00005452" as number | string | null, ownerApproval: "Bobby, Dec 19 2026: Yes, close it",
};

describe("closing an unpayable trade (audit DN1 follow-up, report 16)", () => {
  test("trade 406b9c91: 0.00005452 TXC owed, old payment proved dead: allowed", () => expect(closeUnpayableProblem(ok)).toBeNull());

  test("an amount the network can carry is never closed", () => {
    for (const a of [0.0000546, 0.00005461, 0.0001, 19.313]) expect(closeUnpayableProblem({ ...ok, owedAmount: a, recordedAmount: a })).toMatch(/can still be paid/);
    expect(closeUnpayableProblem({ ...ok, owedAmount: 0.00005459, recordedAmount: 0.00005459 })).toBeNull();
    expect(unpayableSide(dead, 0.00005459)).toBe(true);
    expect(unpayableSide(dead, 0.0000546)).toBe(false);
  });

  test("only native TXC or ISK: a TSD side on the TXC network is not dust", () => {
    expect(unpayableFloorUnits("txc")).toBe(5_460);
    expect(unpayableFloorUnits("isk")).toBe(5_460);
    for (const leg of ["tsd", "ltc", "usdc", "btc", null]) expect(unpayableFloorUnits(leg)).toBeNull();
    expect(closeUnpayableProblem({ ...ok, leg: { ...dead, leg: "tsd" } })).toMatch(/native TXC or ISK/);
    expect(closeUnpayableProblem({ ...ok, leg: { ...dead, network: "isk" } })).toMatch(/native TXC or ISK/);
    expect(unpayableSide({ leg: "tsd", network: "txc" }, 0.00000327)).toBe(false);
  });

  test("the amount must come from the trade's own terms and match the record", () => {
    expect(closeUnpayableProblem({ ...ok, owedAmount: null })).toMatch(/couldn't confirm the amount/);
    expect(closeUnpayableProblem({ ...ok, recordedAmount: null })).toMatch(/couldn't confirm the amount/);
    expect(closeUnpayableProblem({ ...ok, recordedAmount: 0.00001 })).toMatch(/couldn't confirm the amount/);
    expect(coinUnits("0")).toBeNull();
    expect(coinUnits(-1)).toBeNull();
    expect(coinUnits(0.00005452)).toBe(5_452);
  });

  test("the owner's approval must be recorded", () => {
    for (const ownerApproval of ["", "ok", "x".repeat(501)]) expect(closeUnpayableProblem({ ...ok, ownerApproval })).toMatch(/owner's approval/);
  });

  test("every proof replacing a dead payment needs is needed here too", () => {
    expect(closeUnpayableProblem({ ...ok, tradeStatus: "both_funded" })).toMatch(/Only a held trade/);
    expect(closeUnpayableProblem({ ...ok, adminId: "maker" })).toMatch(/your own trade/);
    expect(closeUnpayableProblem({ ...ok, leg: null })).toMatch(/no unconfirmed TXC or ISK payment/);
    expect(closeUnpayableProblem({ ...ok, fence: null })).toMatch(/signed-coin record/);
    expect(closeUnpayableProblem({ ...ok, fence: { deadReason: null, confirmed: false, sameBytes: true } })).toMatch(/may still arrive/);
    expect(closeUnpayableProblem({ ...ok, alreadyReplaced: true })).toMatch(/already replaced/);
    expect(closeUnpayableProblem({ ...ok, otherPayment: true })).toMatch(/Another approval or payment/);
    expect(closeUnpayableProblem({ ...ok, otherPayment: null })).toMatch(/couldn't read/);
    expect(closeUnpayableProblem({ ...ok, txIndexSynced: false })).toMatch(/not synced/);
    expect(closeUnpayableProblem({ ...ok, oldUnknownToNode: null })).toMatch(/may still confirm/);
    expect(closeUnpayableProblem({ ...ok, conflict: null })).toMatch(/doesn't know the transaction/);
    expect(closeUnpayableProblem({ ...ok, conflict: { confirmations: DEAD_REPLACE_CONFIRMATIONS - 1, spends: [{ txid: COIN, vout: 1 }] } })).toMatch(/confirmations first/);
    expect(closeUnpayableProblem({ ...ok, conflict: { confirmations: 99, spends: [{ txid: COIN, vout: 0 }] } })).toMatch(/does not spend/);
    expect(closeUnpayableProblem({ ...ok, conflictTxid: OLD })).toMatch(/dead payment itself/);
  });

  test("the database rule holds the same floor as the app", () => {
    const sql = readFileSync(`drizzle/migrations/${readdirSync("drizzle/migrations").find((f) => f.endsWith("_close_unpayable_trade.sql"))}`, "utf8");
    expect(sql).toContain(`WHEN 'txc' THEN ${NODE_DUST_FLOOR_UNITS.txc} WHEN 'isk' THEN ${NODE_DUST_FLOOR_UNITS.isk} END`);
    expect(sql).toContain(`status='${CLOSED_UNPAYABLE_STATUS}'`);
  });

  test("the final state reads as closed, not settled and not waiting", () => {
    expect(CLOSED_UNPAYABLE_STATUS).toBe("arbitrated");
    expect(resolvedIssueOutcome("arbitrated")).toBe("Closed by the team");
    expect(TRADE_LABEL["arbitrated"]).toBe("Closed by the Seeds team");
    expect(tradeTone("arbitrated")).toBe("stopped");
    expect(CAUSES.below_network_minimum.label).toBe("Amount below the network's minimum");
  });

  test("the member who already paid is told plainly that their coins stay with the receiver, and why", () => {
    const base = { tradeRef: "406b9c91", paidAmount: 0.00000327, paidSymbol: "TSD", owedAmount: 0.00005452, owedSymbol: "TXC", floorUnits: 5_460 };
    const sent = closureNotice({ ...base, to: "sent" });
    expect(sent.subject).toBe("Trade 406b9c91 was closed by the Seeds team");
    expect(sent.message).toContain("You sent 0.00000327 TSD");
    expect(sent.message).toContain("stays with them");
    expect(sent.message).toContain("you will not receive the 0.00005452 TXC");
    expect(sent.message).toContain("smallest payment the TXC network accepts (0.0000546 TXC)");
    const owed = closureNotice({ ...base, to: "owed" });
    expect(owed.message).toContain("will not ask you for the 0.00005452 TXC");
    expect(owed.message).toContain("stays with you");
    for (const n of [sent, owed]) { expect(n.subject.length).toBeLessThanOrEqual(120); expect(n.message.length).toBeLessThanOrEqual(2000); }
  });
});
