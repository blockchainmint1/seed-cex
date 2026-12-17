import { describe, expect, test } from "bun:test";
import { coinWaitlistInput, isCoinAudience } from "./coin-waitlist";
import { audienceKind } from "./email-admin";
import { makeUnsubToken, readUnsubToken } from "./email/links";
import { renderTemplate } from "./email/registry";

describe("SEEDS coin waitlist", () => {
  test("requires explicit coin-email consent", () => {
    expect(coinWaitlistInput.safeParse({ email: "buyer@example.com", consent: false }).success).toBe(false);
    expect(coinWaitlistInput.safeParse({ email: "buyer@example.com" }).success).toBe(false);
    expect(coinWaitlistInput.parse({ email: " BUYER@EXAMPLE.COM ", consent: true }).email).toBe("buyer@example.com");
  });
  test("refuses invalid and placeholder addresses", () => {
    for (const email of ["not an email", "a@key.invalid", "a\r\nb@example.com", "x".repeat(255)]) {
      expect(coinWaitlistInput.safeParse({ email, consent: true }).success).toBe(false);
    }
  });
  test("coin-only audience is separate from general news and classes", () => {
    expect(isCoinAudience("subscribers")).toBe(false);
    expect(isCoinAudience("class:anything")).toBe(false);
    expect(isCoinAudience("coin_waitlist")).toBe(true);
    expect(audienceKind("coin_waitlist")).toEqual({ kind: "news" });
  });
  test("coin unsubscribe is signed and cannot be changed to another list", () => {
    const id = "6f1c2a4e-1234-4abc-9def-0123456789ab";
    const token = makeUnsubToken("test", "coin", id);
    expect(readUnsubToken("test", token)).toEqual({ list: "coin", userId: id });
    expect(readUnsubToken("test", token.replace("coin.", "news."))).toBeNull();
  });
  test("coin emails explain coin-only consent and unsubscribe", async () => {
    const r = await renderTemplate("announcement", { subject: "SEEDS coin update", eyebrow: "SEEDS coin", blocks: [], kind: "news", coinUpdates: true, unsubscribeUrl: "https://seeds.honest.money/api/public/email/unsubscribe?t=test" });
    expect(r.html).toContain("Unsubscribe from SEEDS coin updates");
    expect(r.html).toContain("You did not join general Seeds news");
    expect(r.html).not.toContain("Unsubscribe from Seeds news");
  });
});