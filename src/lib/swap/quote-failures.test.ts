import { describe, expect, test } from "bun:test";
import { quoteFailures } from "./quote-failures";

describe("failed quote evidence", () => {
  test("a failed cross-network quote retains both provider refusals", () => {
    expect(quoteFailures({ routes: [{ error: "base-paused" }, { error: "base-not-offered" }] }))
      .toEqual(["base-paused", "base-not-offered"]);
  });
  test("retains top-level refusal and failed safety checks without duplicate rows", () => {
    expect(quoteFailures({ error: "minimum", routes: [{ error: "minimum" }, { blockedReason: "vault-check" }, {}] }))
      .toEqual(["minimum", "vault-check"]);
  });
  test("missing evidence stays empty, not a fabricated provider refusal", () => {
    expect(quoteFailures({ routes: [{ error: null }, { error: "  " }] })).toEqual([]);
  });
});