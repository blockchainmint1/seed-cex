import { describe, expect, test } from "bun:test";
import { accountLabel, moveBlockProblem, moveCooldownProblem, moveRequested } from "./move-link-rules";

const idle = { swapsRunning: 0, tradesSettling: 0, p2pRunning: 0, loansOpen: 0, withdrawalsRunning: 0 };

describe("move link", () => {
  test("nothing running → move allowed", () => expect(moveBlockProblem(idle)).toBeNull());
  test("running swap, settling trade, P2P deal, loan or withdrawal blocks", () => {
    for (const k of Object.keys(idle) as (keyof typeof idle)[]) expect(moveBlockProblem({ ...idle, [k]: 1 })).not.toBeNull();
  });
  test("one move per wallet per 24 hours", () => {
    const now = new Date("2026-12-02T12:00:00Z");
    expect(moveCooldownProblem("2026-12-02T00:00:00Z", now)).not.toBeNull();
    expect(moveCooldownProblem("2026-12-01T11:59:00Z", now)).toBeNull();
    expect(moveCooldownProblem(null, now)).toBeNull();
  });
  test("only an explicit true asks to move", () => {
    expect(moveRequested(true)).toBe(true);
    expect(moveRequested("true")).toBe(false);
    expect(moveRequested(undefined)).toBe(false);
  });
  test("account label masks the email, falls back to the name, stays one ASCII line ≤64", () => {
    expect(accountLabel("bobby@gmail.com", "bobby")).toBe("b***@gmail.com");
    expect(accountLabel(null, "chuck")).toBe("Seeds account ch***");
    expect(accountLabel(null, null)).toBe("Seeds account member***");
    const l = accountLabel(`x@${"a".repeat(90)}.com`, null);
    expect(l.length).toBeLessThanOrEqual(64);
    expect(/^[\x20-\x7e]+$/.test(accountLabel(null, "é\nzz"))).toBe(true);
  });
});
