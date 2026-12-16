import { expect, test } from "bun:test";
import { allChildrenArtifactFreeFailed, canCloseArtifactFreeFailedChild, replayTsdBytes, stopBeforeLegProblem, tsdReplayAllowed } from "./tsd-recovery";

const now = Date.parse("2026-12-12T21:00:00Z");
const p = {
  raw: "original-signed-bytes",
  txid: "original-hash",
  orderStatus: "awaiting_deposit",
  expiresAt: null,
  lastReplay: null,
};
test("restart rebroadcasts byte-for-byte without invoking a signer", async () => {
  const submitted: string[] = [];
  await replayTsdBytes(p.raw, async (bytes) => {
    submitted.push(bytes);
  });
  expect(submitted).toEqual(["original-signed-bytes"]);
});
test("expired bridge orders and historical hash-only payments cannot replay", () => {
  expect(tsdReplayAllowed(p, now)).toBe(true);
  expect(tsdReplayAllowed({ ...p, raw: null }, now)).toBe(false);
  expect(tsdReplayAllowed({ ...p, orderStatus: "expired" }, now)).toBe(false);
  expect(tsdReplayAllowed({ ...p, expiresAt: new Date(now + 599_999).toISOString() }, now)).toBe(
    false,
  );
});
test("recovery uses a ten-minute submission fence", () => {
  expect(tsdReplayAllowed({ ...p, lastReplay: new Date(now - 599_999).toISOString() }, now)).toBe(
    false,
  );
  expect(tsdReplayAllowed({ ...p, lastReplay: new Date(now - 600_000).toISOString() }, now)).toBe(
    true,
  );
});

const artifactFree = {
  status: "failed",
  txid: null,
  approve_txid: null,
  reset_txid: null,
  out_txid: null,
  signing_until: null,
};
test("OP1 closes only a failed child with no payment artifacts or live signer", () => {
  expect(canCloseArtifactFreeFailedChild(artifactFree, 0, now)).toBe(true);
  expect(
    canCloseArtifactFreeFailedChild(
      { ...artifactFree, signing_until: new Date(now - 1).toISOString() },
      0,
      now,
    ),
  ).toBe(true);
  expect(
    canCloseArtifactFreeFailedChild(
      { ...artifactFree, signing_until: new Date(now).toISOString() },
      0,
      now,
    ),
  ).toBe(true);
});

test("OP1 keeps every signed, paid, evidenced or live-signer child held", () => {
  for (const hash of ["txid", "approve_txid", "reset_txid", "out_txid"] as const) {
    expect(canCloseArtifactFreeFailedChild({ ...artifactFree, [hash]: "hash" }, 0, now)).toBe(
      false,
    );
  }
  expect(canCloseArtifactFreeFailedChild(artifactFree, 1, now)).toBe(false);
  expect(
    canCloseArtifactFreeFailedChild(
      { ...artifactFree, signing_until: new Date(now + 1).toISOString() },
      0,
      now,
    ),
  ).toBe(false);
  expect(canCloseArtifactFreeFailedChild({ ...artifactFree, status: "unknown" }, 0, now)).toBe(
    false,
  );
});

test("OP1 fails closed when evidence or the signer lease is unreadable", () => {
  expect(canCloseArtifactFreeFailedChild(artifactFree, -1, now)).toBe(false);
  expect(
    canCloseArtifactFreeFailedChild({ ...artifactFree, signing_until: "not-a-date" }, 0, now),
  ).toBe(false);
});

test("OP1 hold release requires every child and its evidence answer to be safe", () => {
  const children = [{ ...artifactFree, id: "one" }, { ...artifactFree, id: "two" }];
  const clear = new Map([["one", 0], ["two", 0]]);
  expect(allChildrenArtifactFreeFailed(children, clear, now)).toBe(true);
  expect(allChildrenArtifactFreeFailed([], new Map(), now)).toBe(false);
  expect(allChildrenArtifactFreeFailed(children, new Map([["one", 0]]), now)).toBe(false);
  expect(allChildrenArtifactFreeFailed(children, new Map([["one", 0], ["two", 1]]), now)).toBe(false);
  expect(allChildrenArtifactFreeFailed([children[0]!, { ...children[1]!, txid: "hash" }], clear, now)).toBe(false);
  expect(allChildrenArtifactFreeFailed([children[0]!, { ...children[1]!, status: "signing" }], clear, now)).toBe(false);
});

const waiting = { stage: "swapping", parent_id: null, approval_origin: "standalone", swap_send_id: null };
test("SS1 a member may stop a swap only while its payment step does not exist", () => {
  expect(stopBeforeLegProblem(waiting, 0)).toBeNull();
  expect(stopBeforeLegProblem(waiting, 1)).toContain("already started");
  expect(stopBeforeLegProblem({ ...waiting, swap_send_id: "x" }, 0)).toContain("already started");
  expect(stopBeforeLegProblem(waiting, null)).toContain("Couldn't check");
});
test("SS1 stop is refused at every other stage, for child steps and for historical swaps", () => {
  for (const stage of ["reserved", "sending_tsd", "bridging", "gas_pending", "swap_sent", "minting", "needs_ok", "done", "kept_usdc", "failed"]) {
    expect(stopBeforeLegProblem({ ...waiting, stage }, 0)).toContain("not stopped");
  }
  expect(stopBeforeLegProblem({ ...waiting, parent_id: "p" }, 0)).toContain("larger swap");
  expect(stopBeforeLegProblem({ ...waiting, approval_origin: "legacy" }, 0)).toContain("historical");
});
