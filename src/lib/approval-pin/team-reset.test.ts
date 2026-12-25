import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { audienceKind, draftProblem, isAccountAudience } from "@/lib/email-admin";
import { parseBody, personalize } from "@/lib/email/compose";
import { PIN_LINK_WINDOW_MS, effectiveMethod } from "./rules";
import { PIN_RESET_AUDIENCE, PIN_RESET_CONFIRM_WORDS, PIN_RESET_DEFAULT_REASON, PIN_RESET_DRAFT, pinResetProblem } from "./team-reset";

describe("PIN reset notice", () => {
  const text = PIN_RESET_DRAFT.body;
  test("the saved draft is sendable as it stands", () => {
    expect(draftProblem(PIN_RESET_DRAFT)).toBeNull();
    expect(PIN_RESET_DRAFT.buttonUrl).toBe("https://seeds.honest.money/account/security");
  });
  test("it says what happened, that the old PIN is gone and that coins were not touched", () => {
    expect(text).toMatch(/moved to new servers/);
    expect(text).toMatch(/much faster/);
    expect(text).toMatch(/your Seeds PIN was wiped/);
    expect(text).toMatch(/old PIN no longer works/);
    expect(text).toMatch(/coins, your wallet and your balances were not touched/);
  });
  test("the steps match the rules the Security page enforces", () => {
    expect(text).toMatch(/Account → Security/);
    expect(text).toMatch(/Link your trading wallet again/);
    expect(text).toContain(`within ${PIN_LINK_WINDOW_MS / 60_000} minutes of linking`);
    // The fallback it promises is the real one: no PIN means the Telegram tap, whatever was chosen.
    for (const chosen of ["pin", "both"]) expect(effectiveMethod({ chosen, tester: false, pinSet: false })).toBe("telegram");
    expect(text).toMatch(/Approve tap in Telegram instead/);
  });
  test("it never asks for a PIN or phrase, and carries no beta wording", () => {
    expect(text).toMatch(/Nobody from Seeds will ever ask for your PIN or your recovery phrase/);
    expect(`${PIN_RESET_DRAFT.subject} ${text}`).not.toMatch(/beta/i);
  });
  test("it renders as a greeting, a heading, three steps and one highlighted box", () => {
    const blocks = parseBody(personalize(text, "Alex Example"));
    expect(blocks[0]).toEqual({ t: "p", lines: [[{ text: "Hi Alex," }]] });
    expect(blocks.filter((b) => b.t === "h").map((b) => (b.t === "h" ? b.text : ""))).toEqual(["Set a new PIN"]);
    const list = blocks.find((b) => b.t === "ul");
    expect(list?.t === "ul" ? list.items.length : 0).toBe(3);
    expect(blocks.filter((b) => b.t === "note").length).toBe(1);
  });
});

describe("PIN reset audience and confirmation", () => {
  test("the audience is an account notice: no unsubscribe list, security footer", () => {
    expect(audienceKind(PIN_RESET_AUDIENCE)).toEqual({ kind: "class" });
    expect(isAccountAudience(PIN_RESET_AUDIENCE)).toBe(true);
    for (const other of ["subscribers", "coin_waitlist", "class:00000000-0000-4000-8000-000000000000", ""]) expect(isAccountAudience(other)).toBe(false);
  });
  test("the wipe needs the exact words and a reason", () => {
    expect(pinResetProblem({ confirm: PIN_RESET_CONFIRM_WORDS, reason: PIN_RESET_DEFAULT_REASON })).toBeNull();
    expect(pinResetProblem({ confirm: "reset pins", reason: PIN_RESET_DEFAULT_REASON })).toMatch(/Type RESET PINS/);
    expect(pinResetProblem({ confirm: PIN_RESET_CONFIRM_WORDS, reason: "move" })).toMatch(/why/);
    expect(pinResetProblem({ confirm: PIN_RESET_CONFIRM_WORDS, reason: "x".repeat(201) })).toMatch(/under 200/);
  });
});

describe("migration 0284", () => {
  const sql = readFileSync(join(import.meta.dir, "../../../drizzle/migrations/0284_team_pin_reset.sql"), "utf8");
  test("the reset is admin-only, logged, server-only, and cancels waiting resets", () => {
    expect(sql).toContain("role = 'admin'");
    expect(sql).toContain("'reset_by_team'");
    expect(sql).toContain("UPDATE public.approval_pin_holds SET status = 'cancelled'");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.team_reset_approval_pins(uuid, text) FROM PUBLIC, anon, authenticated");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.team_reset_approval_pins(uuid, text) TO service_role");
  });
  test("a first PIN after a reset continues the member's numbering instead of reusing revision 1", () => {
    expect(sql).toMatch(/IF current_revision IS NULL THEN\s+SELECT coalesce\(max\(revision\), 0\) \+ 1 INTO next_revision/);
  });
});
