import { describe, expect, test } from "bun:test";
import { closeBlockProblem, closedEmail, phraseOk } from "./rules";

const idle = { swapsRunning: 0, tradesSettling: 0, p2pRunning: 0, loansOpen: 0, withdrawalsRunning: 0 };

describe("close account", () => {
  test("needs the exact phrase", () => {
    expect(phraseOk(" close my account ")).toBe(true);
    expect(phraseOk("close account")).toBe(false);
  });
  test("refuses while money is moving", () => {
    expect(closeBlockProblem(idle)).toBeNull();
    expect(closeBlockProblem({ ...idle, withdrawalsRunning: 1 })).toContain("withdrawal");
    expect(closeBlockProblem({ ...idle, tradesSettling: 2 })).toContain("2 trade(s)");
  });
  test("closed email is not anyone's", () => {
    expect(closedEmail("abc")).toBe("closed-abc@closed.seeds.local");
  });
});
