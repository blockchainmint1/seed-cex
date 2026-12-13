import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { nextLaunchDelayMs } from "./launch.server";

const source = readFileSync(new URL("./launch.server.ts", import.meta.url), "utf8");

describe("token launch worker ownership and fairness", () => {
  test("backoff grows to five minutes and manual checks do not alter the fair cron ordering", () => {
    expect(nextLaunchDelayMs(0)).toBe(5_000);
    expect(nextLaunchDelayMs(1)).toBe(10_000);
    expect(nextLaunchDelayMs(6)).toBe(300_000);
    expect(nextLaunchDelayMs(100)).toBe(300_000);
    expect(source).toContain('.lte("next_attempt_at", now).order("next_attempt_at", { ascending: true }).order("created_at", { ascending: true }).limit(25)');
  });

  test("every worker write needs the live claim and expected status", () => {
    expect(source).toContain('.eq("claim_token", r.claim_token!).eq("status", expectedStatus)');
    expect(source).toContain('.gt("working_until", new Date().toISOString()).select("*")');
    expect(source).toContain('if (error || !data?.length) throw new Error("This launch\'s worker ownership ended before the update. No new transaction was broadcast.")');
    expect(source).toContain('r = await updateOwned(r, { status: "signing" }, "awaiting_approval")');
    expect(source).toContain('}, "signing");');
  });

  test("cancellation is approval-only and unclaimed; evidence broadcast is read back from storage", () => {
    expect(source).toContain('.eq("status", "awaiting_approval")');
    expect(source).toContain('.is("claim_token", null).is("creation_hex", null).is("creation_txid", null)');
    expect(source).toContain('.select("creation_txid,creation_hex,approval_id")');
    expect(source).toContain("await broadcastIssuance(persisted.creation_hex)");
    expect(source).not.toContain("await broadcastIssuance(signed.hex)");
  });
});
