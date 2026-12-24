import { describe, expect, it, mock } from "bun:test";
import { SENTINEL_SPEND_PAUSE_MESSAGE, SENTINEL_SPEND_PAUSE_UNKNOWN, spendPauseProblem } from "./pause";

type Reply = { data: unknown; error: { message: string } | null };

/** The real withPocketSpendLock over a stand-in database that records every call. */
async function lockWith(pauses: () => Reply | Promise<Reply>) {
  const calls: string[] = [];
  mock.module("@/integrations/supabase/client.server", () => ({
    supabaseAdmin: {
      rpc: async (name: string) => {
        calls.push(name);
        if (name === "sentinel_open_pauses") return pauses();
        if (name === "claim_pocket_spend_lock") return { data: true, error: null };
        return { data: null, error: null };
      },
    },
  }));
  // Other test files replace "@/lib/set-asides.server" for the whole run; this loads the real file under its own name.
  const { withPocketSpendLock } = (await import("../set-asides.server.ts?sentinel-spend-gate")) as typeof import("../set-asides.server");
  return { withPocketSpendLock, calls };
}
const OPEN = { data: [{ incident_id: "a".repeat(32), notice_type: "sentinel.severed", paused_at: "2026-12-24T00:00:00Z" }], error: null };

describe("Sentinel pause: everything that would spend from a pocket", () => {
  it("words the refusal for sends, and refuses on an unreadable pause", () => {
    expect(spendPauseProblem({ ok: true, open: [] })).toBeNull();
    expect(spendPauseProblem({ ok: true, open: [{ incidentId: "x", noticeType: "sentinel.severed", pausedAt: "" }] })).toBe(SENTINEL_SPEND_PAUSE_MESSAGE);
    expect(spendPauseProblem({ ok: false })).toBe(SENTINEL_SPEND_PAUSE_UNKNOWN);
  });

  it("runs the action when no pause is open", async () => {
    const { withPocketSpendLock, calls } = await lockWith(() => ({ data: [], error: null }));
    expect(await withPocketSpendLock("member", async () => "ran")).toBe("ran");
    expect(calls).toEqual(["sentinel_open_pauses", "claim_pocket_spend_lock", "release_pocket_spend_lock"]);
  });

  it("refuses while a pause is open: the action never runs and no lock is taken", async () => {
    const { withPocketSpendLock, calls } = await lockWith(() => OPEN);
    let ran = false;
    await expect(withPocketSpendLock("member", async () => { ran = true; })).rejects.toThrow(SENTINEL_SPEND_PAUSE_MESSAGE);
    expect(ran).toBe(false);
    expect(calls).toEqual(["sentinel_open_pauses"]);
  });

  it("refuses when the pause cannot be read: an error, a wrong shape, or a thrown call", async () => {
    for (const reply of [() => ({ data: null, error: { message: "down" } }), () => ({ data: { not: "a list" }, error: null }), () => { throw new Error("network"); }]) {
      const { withPocketSpendLock, calls } = await lockWith(reply as () => Reply);
      let ran = false;
      await expect(withPocketSpendLock("member", async () => { ran = true; })).rejects.toThrow(SENTINEL_SPEND_PAUSE_UNKNOWN);
      expect(ran).toBe(false);
      expect(calls).toEqual(["sentinel_open_pauses"]);
    }
  });

  it("housekeeping marked duringPause still runs, without reading the pause", async () => {
    const { withPocketSpendLock, calls } = await lockWith(() => OPEN);
    expect(await withPocketSpendLock("member", async () => "ended", { duringPause: true })).toBe("ended");
    expect(calls).toEqual(["claim_pocket_spend_lock", "release_pocket_spend_lock"]);
  });
});
