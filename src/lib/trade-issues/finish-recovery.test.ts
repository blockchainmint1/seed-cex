import { describe, expect, test } from "bun:test";
import { guardIssueAction, recoverOrderFinish } from "./finish-recovery";

function fixture() {
  const calls: string[] = [];
  const cancelled: string[] = [];
  const approval = { id: "derived-approval", amount: 0.51 };
  const trade = { id: "held-trade", status: "both_funded" };
  const steps = {
    closePrevious: async () => { calls.push("close"); },
    derive: async (): Promise<typeof approval | null> => { calls.push("derive"); return approval; },
    resume: async (): Promise<typeof trade | null> => { calls.push("resume"); return trade; },
    cancelDerived: async (a: typeof approval) => { cancelled.push(a.id); calls.push("cancel"); },
    recordResume: async () => { calls.push("record"); },
    notify: async () => { calls.push("notify"); },
    advance: async () => { calls.push("advance"); },
  };
  return { steps, calls, cancelled };
}

describe("TI2: recovery approval cleanup and restart notice", () => {
  test("a competing call-off cancels only the derived approval and sends nothing", async () => {
    const f = fixture();
    f.steps.resume = async () => null;
    expect(await recoverOrderFinish(f.steps)).toBe("changed");
    expect(f.cancelled).toEqual(["derived-approval"]);
    expect(f.calls).toEqual(["close", "derive", "cancel"]);
  });
  test("a failed database transition also cleans up the derived approval", async () => {
    const f = fixture();
    f.steps.resume = async () => { throw new Error("database unavailable"); };
    await expect(recoverOrderFinish(f.steps)).rejects.toThrow("database unavailable");
    expect(f.cancelled).toEqual(["derived-approval"]);
    expect(f.calls).toEqual(["close", "derive", "cancel"]);
  });
  test("unavailable original authorization falls back without restart notice or send", async () => {
    const f = fixture();
    f.steps.derive = async () => null;
    expect(await recoverOrderFinish(f.steps)).toBe("unavailable");
    expect(f.calls).toEqual(["close"]);
    expect(f.cancelled).toEqual([]);
  });
  test("close previous request before cap derivation; notify only after successful restart", async () => {
    const f = fixture();
    expect(await recoverOrderFinish(f.steps)).toBe("resumed");
    expect(f.calls).toEqual(["close", "derive", "resume", "record", "notify", "advance"]);
    expect(f.cancelled).toEqual([]);
  });
  test("a failed notice does not prevent the already-approved payment", async () => {
    const f = fixture();
    f.steps.notify = async () => { throw new Error("test delivery failure"); };
    expect(await recoverOrderFinish(f.steps)).toBe("resumed");
    expect(f.calls).toContain("advance");
    expect(f.cancelled).toEqual([]);
  });
});

describe("TI3: one staff issue action per trade", () => {
  test("two staff clicks share neither derivation nor cleanup while the winner is spending", async () => {
    let held = false;
    let unblock: (() => void) | undefined;
    let reachedSend: (() => void) | undefined;
    const atSend = new Promise<void>((resolve) => { reachedSend = resolve; });
    const wait = new Promise<void>((resolve) => { unblock = resolve; });
    const f = fixture();
    f.steps.advance = async () => { f.calls.push("advance"); reachedSend?.(); await wait; };
    const claim = async () => { if (held) return false; held = true; return true; };
    const first = guardIssueAction({ claim, release: async () => { held = false; }, run: () => recoverOrderFinish(f.steps) });
    await atSend;
    let secondRan = false;
    const second = await guardIssueAction({ claim, release: async () => { throw new Error("Loser must not release winner"); }, run: async () => { secondRan = true; return recoverOrderFinish(f.steps); } });
    expect(second).toEqual({ claimed: false });
    expect(secondRan).toBe(false);
    expect(f.cancelled).toEqual([]);
    expect(f.calls.filter((c) => c === "derive")).toHaveLength(1);
    expect(f.calls.filter((c) => c === "notify")).toHaveLength(1);
    unblock?.();
    expect(await first).toEqual({ claimed: true, result: "resumed" });
    expect(held).toBe(false);
  });

  test("a competing Call off cannot run its cancellation while recovery owns the trade", async () => {
    let calledOff = false;
    const result = await guardIssueAction({ claim: async () => false, release: async () => { throw new Error("Wrong owner release"); }, run: async () => { calledOff = true; } });
    expect(result).toEqual({ claimed: false });
    expect(calledOff).toBe(false);
  });

  test("a failed owner releases its claim so a later staff retry is possible", async () => {
    let held = false;
    const claim = async () => { if (held) return false; held = true; return true; };
    const release = async () => { held = false; };
    await expect(guardIssueAction({ claim, release, run: async () => { throw new Error("derivation failed"); } })).rejects.toThrow("derivation failed");
    expect(held).toBe(false);
    expect(await guardIssueAction({ claim, release, run: async () => "retried" })).toEqual({ claimed: true, result: "retried" });
  });
});