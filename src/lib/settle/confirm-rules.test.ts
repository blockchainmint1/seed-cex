import { describe, expect, test } from "bun:test";
import { confirmationsNeeded, secondSendFailure, nextSettleStep, sentLegState, unstartedTradeDue, NOT_FOUND_AFTER_MS, STUCK_AFTER_MS, UNSTARTED_RETRY_AFTER_MS } from "./confirm-rules";

const MIN = 60_000;

describe("second side waits for the first side's confirmations (audit #3 A1, Bobby: yes, Nov 20)", () => {
  test("depth per network", () => {
    expect(confirmationsNeeded("txc")).toBe(2);
    expect(confirmationsNeeded("isk")).toBe(2);
    expect(confirmationsNeeded("ltc")).toBe(2);
    expect(confirmationsNeeded("ethereum")).toBe(3);
    expect(confirmationsNeeded("base")).toBe(12);
    expect(confirmationsNeeded("pulsechain")).toBe(12);
  });
  test("an unknown network waits the deepest listed depth", () => {
    expect(confirmationsNeeded("mystery")).toBe(30);
    expect(confirmationsNeeded(null)).toBe(30);
  });

  test("the seller isn't paid while the buyer's send has 0 or 1 of 2 blocks", () => {
    for (const confs of [0, 1]) {
      const first = sentLegState({ kind: "utxo", found: true, confirmations: confs, rejected: false, ageMs: 5 * MIN }, 2);
      expect(first).toBe("waiting");
      expect(nextSettleStep([{ leg: "usdc", sent: true, state: first }, { leg: "txc", sent: false, state: null }])).toEqual({ action: "wait" });
    }
  });
  test("the seller is paid once the buyer's send is 2 blocks deep", () => {
    const first = sentLegState({ kind: "utxo", found: true, confirmations: 2, rejected: false, ageMs: 5 * MIN }, 2);
    expect(first).toBe("confirmed");
    expect(nextSettleStep([{ leg: "tsd", sent: true, state: first }, { leg: "txc", sent: false, state: null }])).toEqual({ action: "send_second" });
  });

  test("a replaced send (network has never heard of it) becomes a dispute after 20 minutes, not before", () => {
    expect(sentLegState({ kind: "evm", found: false, confirmations: null, rejected: false, ageMs: NOT_FOUND_AFTER_MS - MIN }, 3)).toBe("waiting");
    const gone = sentLegState({ kind: "evm", found: false, confirmations: null, rejected: false, ageMs: NOT_FOUND_AFTER_MS + MIN }, 3);
    expect(gone).toBe("vanished");
    expect(nextSettleStep([{ leg: "usdc", sent: true, state: gone }, { leg: "txc", sent: false, state: null }])).toEqual({ action: "dispute", leg: "usdc" });
  });
  test("a send the network rejected is a dispute straight away", () => {
    expect(sentLegState({ kind: "omni", found: true, confirmations: 4, rejected: true, ageMs: MIN }, 2)).toBe("vanished");
  });
  test("our own servers being down never accuses anyone", () => {
    expect(sentLegState({ kind: "utxo", found: null, confirmations: null, rejected: false, ageMs: 48 * 60 * MIN }, 2)).toBe("waiting");
  });
  test("seen but slow (low fee) is never blamed on the payer: it waits, then goes to an admin as stuck", () => {
    expect(sentLegState({ kind: "evm", found: true, confirmations: 0, rejected: false, ageMs: 5 * 60 * MIN }, 3)).toBe("waiting");
    expect(sentLegState({ kind: "utxo", found: true, confirmations: 0, rejected: false, ageMs: 5 * 60 * MIN }, 2)).toBe("waiting");
    expect(nextSettleStep([{ leg: "usdc", sent: true, state: "waiting", ageMs: 6 * 60 * MIN + 1 }, { leg: "txc", sent: false, state: null }])).toEqual({ action: "stuck", leg: "usdc" });
  });

  test("a trade reads settled only when both sides are confirmed", () => {
    expect(nextSettleStep([{ leg: "usdc", sent: true, state: "confirmed" }, { leg: "txc", sent: true, state: "waiting" }])).toEqual({ action: "wait" });
    expect(nextSettleStep([{ leg: "usdc", sent: true, state: "confirmed" }, { leg: "txc", sent: true, state: "confirmed" }])).toEqual({ action: "settled" });
  });
  test("the second payer replacing their own send is caught too", () => {
    expect(nextSettleStep([{ leg: "usdc", sent: true, state: "confirmed" }, { leg: "txc", sent: true, state: "vanished" }])).toEqual({ action: "dispute", leg: "txc" });
  });

  test("a side our servers can't read for 6 hours goes to an admin as stuck, not as cheating", () => {
    const legs = [{ leg: "ltc", sent: true, state: "waiting" as const, ageMs: STUCK_AFTER_MS + MIN }, { leg: "tsd", sent: false, state: null }];
    expect(nextSettleStep(legs)).toEqual({ action: "stuck", leg: "ltc" });
    expect(nextSettleStep([{ ...legs[0], ageMs: STUCK_AFTER_MS - MIN }, legs[1]])).toEqual({ action: "wait" });
  });
});

import { resendOutcome } from "./confirm-rules";
describe("a dropped payment is resent once before anyone is blamed (auditor follow-up)", () => {
  const MIN = 60_000;
  test("not found after 20 minutes, Seeds still has the signed send: resend, don't freeze", () =>
    expect(sentLegState({ kind: "utxo", found: false, confirmations: null, rejected: false, ageMs: 21 * MIN, canResend: true }, 2)).toBe("resend"));
  test("already resent and still not found 20 minutes later: vanished", () =>
    expect(sentLegState({ kind: "utxo", found: false, confirmations: null, rejected: false, ageMs: 21 * MIN, canResend: false }, 2)).toBe("vanished"));
  test("EVM slot taken by another send: vanished without resending", () =>
    expect(sentLegState({ kind: "evm", found: false, confirmations: null, rejected: false, ageMs: 21 * MIN, canResend: true, replaced: true }, 3)).toBe("vanished"));
  test("EVM slot taken by another confirmed Seeds escrow: review without blaming the payer", () =>
    expect(sentLegState({ kind: "evm", found: false, confirmations: null, rejected: false, ageMs: 21 * MIN, canResend: true, seedsReplacement: true }, 3)).toBe("review"));
  test("resend answers", () => {
    expect(resendOutcome(null)).toBe("accepted");
    expect(resendOutcome("txn-already-in-mempool")).toBe("accepted");
    expect(resendOutcome("bad-txns-inputs-missingorspent")).toBe("spent_elsewhere");
    expect(resendOutcome("Broadcast rejected: nonce too low")).toBe("spent_elsewhere");
    expect(resendOutcome("No txc server answered (timeout)")).toBe("retry");
    expect(resendOutcome("sendrawtransaction: dust")).toBe("policy_rejected");
    expect(nextSettleStep([{ leg: "txc", sent: true, state: "review" }, { leg: "tsd", sent: true, state: "confirmed" }])).toEqual({ action: "review", leg: "txc" });
  });
});

import { lookupVerdict, resendDue, RESEND_RETRY_AFTER_MS, txIndexCacheMs } from "./confirm-rules";

describe("auditor follow-up 2 (Bobby: yes, all three, Nov 20)", () => {
  test("one server saying 'no such payment' is not enough to blame anyone", () => {
    expect(lookupVerdict(["missing"])).toBeNull();
    expect(lookupVerdict(["missing", "error"])).toBeNull();
    expect(lookupVerdict(["error", "error"])).toBeNull();
  });
  test("two different servers saying 'no such payment' counts as not found", () => {
    expect(lookupVerdict(["missing", "missing"])).toBe(false);
    expect(lookupVerdict(["error", "missing", "missing"])).toBe(false);
  });
  test("any server that has the payment wins over the ones that don't", () => {
    expect(lookupVerdict(["missing", "missing", "found"])).toBe(true);
  });
  test("a single-server network (ZCU) can never reach 'not found' on its own", () => {
    expect(lookupVerdict(["missing"])).not.toBe(false);
  });
  test("an unanswered resend waits 5 minutes before trying again", () => {
    const now = 1_000_000_000;
    expect(RESEND_RETRY_AFTER_MS).toBe(5 * MIN);
    expect(resendDue(null, now)).toBe(true);
    expect(resendDue(now - 1 * MIN, now)).toBe(false);
    expect(resendDue(now - 4 * MIN, now)).toBe(false);
    expect(resendDue(now - 5 * MIN, now)).toBe(true);
  });
  test("a failed TXC/ISK index check is retried after 1 minute, a real answer kept 10", () => {
    expect(txIndexCacheMs(true)).toBe(1 * MIN);
    expect(txIndexCacheMs(false)).toBe(10 * MIN);
  });
});

describe("matched trades whose payout never started are picked up again (audit O6, Bobby: make the fix, Nov 23)", () => {
  const now = Date.parse("2026-11-23T03:00:00Z");
  const base = { status: "matched", settleStartedAtMs: null, retryClaimedAtMs: null };
  test("a matched trade under two minutes old is left to the tap that is still running", () => {
    expect(UNSTARTED_RETRY_AFTER_MS).toBe(2 * MIN);
    expect(unstartedTradeDue({ ...base, createdAtMs: now - 1 * MIN }, now)).toBe(false);
  });
  test("a matched trade two minutes old with no payout started is started again", () => {
    expect(unstartedTradeDue({ ...base, createdAtMs: now - 2 * MIN }, now)).toBe(true);
    expect(unstartedTradeDue({ ...base, createdAtMs: now - 3 * 24 * 60 * MIN }, now)).toBe(true);
  });
  test("a trade whose payout already started belongs to the settlement watcher, not this pass", () => {
    expect(unstartedTradeDue({ ...base, createdAtMs: now - 10 * MIN, settleStartedAtMs: now - 9 * MIN }, now)).toBe(false);
  });
  test("cancelled, settled or disputed trades are never started", () => {
    for (const status of ["timed_out", "settled", "disputed", "refunded"]) {
      expect(unstartedTradeDue({ ...base, status, createdAtMs: now - 10 * MIN }, now)).toBe(false);
    }
  });
  test("a trade claimed by a run in the last two minutes is not taken twice", () => {
    expect(unstartedTradeDue({ ...base, createdAtMs: now - 10 * MIN, retryClaimedAtMs: now - 1 * MIN }, now)).toBe(false);
    expect(unstartedTradeDue({ ...base, createdAtMs: now - 10 * MIN, retryClaimedAtMs: now - 2 * MIN }, now)).toBe(true);
  });
  test("an unreadable creation time is never treated as old", () => {
    expect(unstartedTradeDue({ ...base, createdAtMs: Number.NaN }, now)).toBe(false);
  });
});

import { STALLED_START_RESTART_AFTER_MS, stalledStartRestartDue } from "./confirm-rules";

describe("stalledStartRestartDue (QA-0020)", () => {
  const base = { startedAtMs: 0, anyTxid: false, restartsBefore: 0 };
  test("restarts a trade stopped before any send, after the wait", () => {
    expect(stalledStartRestartDue(base, STALLED_START_RESTART_AFTER_MS)).toBe(true);
    expect(stalledStartRestartDue(base, STALLED_START_RESTART_AFTER_MS - 1)).toBe(false);
  });
  test("never restarts when an approval txid exists", () => {
    expect(stalledStartRestartDue({ ...base, anyTxid: true }, 1e9)).toBe(false);
  });
  test("restarts at most once", () => {
    expect(stalledStartRestartDue({ ...base, restartsBefore: 1 }, 1e9)).toBe(false);
  });
});

import { secondSendFailure as ssf } from "./confirm-rules";
describe("secondSendFailure (Bobby: never give up on a busy pocket)", () => {
  test("busy pocket retries", () => {
    expect(ssf("This leg is already being sent", 60_000)).toBe("retry");
    expect(ssf("Another send from your pocket is going out right now. Nothing was sent yet; retrying.", 60_000)).toBe("retry");
  });
  test("temporary capacity contention retries instead of disputing immediately", () => {
    expect(ssf("Some USDC coins are already committed to another payment. Nothing was sent.", 60_000)).toBe("retry");
  });
  test("clear refusals go to the team", () => {
    expect(ssf("Insufficient balance on the authorized branch", 60_000)).toBe("dispute");
  });
  test("busy for over 6 hours goes to the team", () => {
    expect(ssf("This leg is already being sent", 7 * 3600_000)).toBe("dispute");
  });
});

describe("secondSendFailure numbers (audit RT1)", () => {
  test("an amount like 502 TXC in a refusal disputes", () => {
    expect(secondSendFailure("not enough coins: need 502 TXC", 1000)).toBe("dispute");
  });
  test("a real HTTP 503 still retries", () => {
    expect(secondSendFailure("RPC error: HTTP 503", 1000)).toBe("retry");
    expect(secondSendFailure("502 Bad Gateway", 1000)).toBe("retry");
  });
});
