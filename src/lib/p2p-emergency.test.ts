import { describe, expect, test } from "bun:test";
import {
  isP2pEmergencyApproval,
  P2P_RELEASE_ATTEMPT_COLS,
  isP2pSeedsSystemError,
  p2pEmergencyApprovalActive,
  p2pEmergencyCodeProblem,
  p2pEmergencyState,
  p2pExecutionProblem,
  p2pStatusAttempt,
  type P2pReleaseAttempt,
} from "./p2p-emergency";

const attempt = (patch: Partial<P2pReleaseAttempt> = {}): P2pReleaseAttempt => ({
  id: "failed-1",
  status: "used",
  txid: null,
  error: "Invalid capacity reservation",
  ...patch,
});
const coded = (secondsAgo: number) => ({
  aal: "aal2",
  amr: [{ method: "totp", timestamp: 1_000_000 - secondsAgo }],
});

describe("P2P emergency release eligibility", () => {
  test("the application read includes the asset used by the continuation guard", () => {
    expect(P2P_RELEASE_ATTEMPT_COLS.split(",").map((c) => c.trim())).toContain("asset");
  });

  test("the recorded capacity fault allows an emergency release from that exact failed attempt", () => {
    expect(p2pEmergencyState([attempt()])).toEqual({
      available: true,
      sourceApprovalId: "failed-1",
      systemError: "Invalid capacity reservation",
    });
  });

  test("ordinary disputes and member problems never unlock the bypass", () => {
    expect(isP2pSeedsSystemError("Your trading pocket holds 2 TXC, needs 3")).toBe(false);
    expect(isP2pSeedsSystemError("Connect Telegram (Account → Alerts).")).toBe(false);
    expect(isP2pSeedsSystemError("The buyer's receiving address isn't valid for this coin")).toBe(
      false,
    );
    expect(
      p2pEmergencyState([attempt({ error: "Your trading pocket has no ETH for the network fee" })])
        .available,
    ).toBe(false);
    expect(p2pEmergencyState([attempt({ status: "declined", error: null })]).available).toBe(false);
  });

  test("unknown wording fails closed until it is classified as a Seeds fault", () => {
    expect(isP2pSeedsSystemError("Something unexpected happened")).toBe(false);
    expect(p2pEmergencyState([attempt({ error: "Something unexpected happened" })]).available).toBe(
      false,
    );
  });

  test("a recorded transaction blocks another payment even when an earlier fault qualifies", () => {
    const state = p2pEmergencyState([
      attempt(),
      attempt({ id: "sent", txid: "a".repeat(64), error: null }),
    ]);
    expect(state.available).toBe(false);
    expect(state.available ? "" : state.reason).toContain("already recorded");
  });

  test("an unfinished send claim blocks another payment", () => {
    const state = p2pEmergencyState([attempt(), attempt({ id: "running", error: null })]);
    expect(state.available).toBe(false);
    expect(state.available ? "" : state.reason).toContain("already in progress");
  });

  test("a fresh authenticator proof is required within two minutes", () => {
    expect(p2pEmergencyCodeProblem(coded(120), 1_000_000)).toBeNull();
    expect(p2pEmergencyCodeProblem(coded(121), 1_000_000)).toContain("new 6-digit code");
    expect(
      p2pEmergencyCodeProblem(
        { aal: "aal1", amr: [{ method: "totp", timestamp: 1_000_000 }] },
        1_000_000,
      ),
    ).toContain("new 6-digit code");
    expect(
      p2pEmergencyCodeProblem({ ...coded(1), client_id: "connected-app" }, 1_000_000),
    ).toContain("new 6-digit code");
  });

  test("saved transactions and active sends outrank a newer rejected request", () => {
    const cancelled = attempt({
      id: "late-cancelled",
      status: "cancelled",
      error: "Trade state changed",
    });
    expect(p2pStatusAttempt([cancelled, attempt({ id: "saved", txid: "c".repeat(64) })])?.id).toBe(
      "saved",
    );
    expect(p2pStatusAttempt([cancelled, attempt({ id: "running", error: null })])?.id).toBe(
      "running",
    );
    expect(
      p2pStatusAttempt([
        cancelled,
        attempt({
          id: "approved",
          status: "approved",
          error: null,
          expires_at: new Date(Date.now() + 60_000).toISOString(),
        }),
      ])?.id,
    ).toBe("approved");
  });

  test("the actual send cannot substitute another link, source or release terms", () => {
    const approval = {
      user_id: "seller",
      link_id: "link-1",
      leg: "txc",
      asset: "TXC",
      amount: 25,
      from_address: "from-1",
      to_address: "buyer",
    };
    const expected = { sellerId: "seller", leg: "txc", asset: "TXC", amount: 25, to: "buyer" };
    expect(
      p2pExecutionProblem(approval, { linkId: "link-1", address: "from-1" }, expected),
    ).toBeNull();
    expect(
      p2pExecutionProblem(approval, { linkId: "link-2", address: "from-1" }, expected),
    ).toContain("pocket or release terms changed");
    expect(
      p2pExecutionProblem(approval, { linkId: "link-1", address: "from-2" }, expected),
    ).toContain("pocket or release terms changed");
    expect(
      p2pExecutionProblem(
        { ...approval, amount: 26 },
        { linkId: "link-1", address: "from-1" },
        expected,
      ),
    ).toContain("pocket or release terms changed");
    expect(
      p2pExecutionProblem(
        { ...approval, to_address: "other" },
        { linkId: "link-1", address: "from-1" },
        expected,
      ),
    ).toContain("pocket or release terms changed");
  });

  test("only a forced approval blocks a later seller request, and only until a known no-txid failure", () => {
    expect(
      p2pEmergencyApprovalActive(
        attempt({ status: "approved", error: null, meta: { forced_by_admin: "admin-1" } }),
      ),
    ).toBe(true);
    expect(
      p2pEmergencyApprovalActive(attempt({ error: null, meta: { forced_by_admin: "admin-1" } })),
    ).toBe(true);
    expect(
      p2pEmergencyApprovalActive(
        attempt({
          txid: "b".repeat(64),
          error: "broadcast uncertain",
          meta: { forced_by_admin: "admin-1" },
        }),
      ),
    ).toBe(true);
    expect(p2pEmergencyApprovalActive(attempt({ meta: { forced_by_admin: "admin-1" } }))).toBe(
      false,
    );
    expect(p2pEmergencyApprovalActive(attempt({ status: "approved", error: null }))).toBe(false);
    expect(isP2pEmergencyApproval(attempt({ meta: { forced_by_admin: "admin-1" } }))).toBe(true);
    expect(isP2pEmergencyApproval(attempt({ status: "approved", error: null }))).toBe(false);
  });
});
