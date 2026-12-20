import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ORDER_CANCEL_LABEL, orderStatusLabel } from "./activity/activity-rules";
import { SPEND_CANCEL_REASON } from "./spend-expiry";

// Auditor CB4 (Dec 20 2026): the matcher wrote close reason "below_minimum" while the database's
// list did not allow it, so valid fills were refused. This reads the files only (no database):
// every close reason the code can write must be in the newest orders_cancel_reason_known list.
const CONSTRAINT = "ADD CONSTRAINT orders_cancel_reason_known";
const NAMED: Record<string, string> = { SPEND_CANCEL_REASON };

function allowedReasons(): { file: string; reasons: string[] } {
  const dir = "drizzle/migrations";
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  let found: { file: string; reasons: string[] } | undefined;
  for (const file of files) {
    const sql = readFileSync(join(dir, file), "utf8");
    const at = sql.lastIndexOf(CONSTRAINT);
    if (at < 0) continue;
    const body = sql.slice(at, sql.indexOf(";", at));
    found = { file, reasons: [...body.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!) };
  }
  if (!found) throw new Error("orders_cancel_reason_known not found in any migration");
  return found;
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !path.includes("integrations/supabase")) out.push(path);
  }
  return out;
}

/** Close reasons written on one source line: string literals and known named constants. */
export function writtenReasons(line: string): { reasons: string[]; unreadable: boolean } {
  const at = line.search(/cancel_reason\s*:(?!\s*(string|null)\b)/);
  if (at < 0) return { reasons: [], unreadable: false };
  // Drop comparisons such as `got.kind === "none"`: those strings are not reasons.
  // The value ends where its object ends; later `.eq("id", …)` calls on the line are not reasons.
  const rest = line.slice(line.indexOf(":", at) + 1).split("}")[0]!.replace(/[!=]==?\s*"[^"]*"/g, "");
  const reasons = [...rest.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
  for (const [name, value] of Object.entries(NAMED)) if (new RegExp(`\\b${name}\\b`).test(rest)) reasons.push(value);
  return { reasons, unreadable: reasons.length === 0 };
}

describe("order close reasons stay in step with the database", () => {
  const allowed = allowedReasons();

  test("the newest list is the seven reasons installed by 0280 or later", () => {
    expect(allowed.file >= "0280").toBe(true);
    expect([...allowed.reasons].sort()).toEqual(
      ["account_closed", "approval_ended", "below_minimum", "coins_left_pocket", "link_moved", "reapprove_needed", "spend_access_ended"],
    );
  });

  test("every close reason written under src/ is allowed by the database", () => {
    const seen = new Set<string>();
    const problems: string[] = [];
    for (const file of sourceFiles("src")) {
      readFileSync(file, "utf8").split("\n").forEach((line, i) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        const { reasons, unreadable } = writtenReasons(line);
        if (unreadable) problems.push(`${file}:${i + 1} writes a close reason this test cannot read`);
        for (const r of reasons) {
          seen.add(r);
          if (!allowed.reasons.includes(r)) problems.push(`${file}:${i + 1} writes "${r}", not in ${allowed.file}`);
        }
      });
    }
    expect(problems).toEqual([]);
    // The scan really found the writers (an empty scan must not pass).
    expect(seen.has("below_minimum")).toBe(true);
    expect(seen.has("spend_access_ended")).toBe(true);
    expect(seen.size).toBeGreaterThanOrEqual(7);
  });

  test("the reader catches a reason the database does not know", () => {
    expect(writtenReasons('.update({ status: "cancelled", cancel_reason: "made_up" })').reasons).toEqual(["made_up"]);
    expect(writtenReasons('cancel_reason: got.kind === "none" ? "reapprove_needed" : "approval_ended" })').reasons).toEqual(["reapprove_needed", "approval_ended"]);
    expect(writtenReasons("cancel_reason: SPEND_CANCEL_REASON })").reasons).toEqual(["spend_access_ended"]);
    expect(writtenReasons("cancel_reason: someVariable })").unreadable).toBe(true);
    expect(writtenReasons("cancel_reason: string | null").reasons).toEqual([]);
    expect(writtenReasons('.update({ cancel_reason: "approval_ended" }).eq("id", x).in("status", ["open"])').reasons).toEqual(["approval_ended"]);
  });

  test("Activity labels name only known reasons, and below-minimum says why", () => {
    for (const key of Object.keys(ORDER_CANCEL_LABEL)) expect(allowed.reasons).toContain(key);
    expect(orderStatusLabel("cancelled", "below_minimum")).toBe("Cancelled · remainder below the pair's minimum");
    expect(orderStatusLabel("cancelled", null)).toBe("Cancelled");
    expect(orderStatusLabel("cancelled", "link_moved")).toBe("Cancelled");
    expect(orderStatusLabel("partial", null)).toBe("Partly filled");
  });
});
