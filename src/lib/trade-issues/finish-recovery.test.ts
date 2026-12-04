import { describe, expect, test } from "bun:test";
import { recoverOrderFinish } from "./finish-recovery";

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