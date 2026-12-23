import { describe, expect, test } from "bun:test";
import { signInIssuer } from "./issuer";

describe("sign-in service address for /mcp", () => {
  test("a managed project keeps its own address, whatever the published URL says", () => {
    expect(signInIssuer("abcdefghij0123456789", "https://seeds.honest.money")).toBe("https://abcdefghij0123456789.supabase.co/auth/v1");
  });
  test("a self-hosted backend uses the site's own address, not a made-up supabase.co name", () => {
    expect(signInIssuer("seed-cex", "https://seeds.honest.money/")).toBe("https://seeds.honest.money/auth/v1");
  });
  test("nothing usable never becomes a real address", () => {
    expect(signInIssuer(undefined, undefined)).toBe("https://project-ref-unset.supabase.co/auth/v1");
    expect(signInIssuer("seed-cex", "http://seeds.honest.money")).toBe("https://project-ref-unset.supabase.co/auth/v1");
  });
});
