import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { bridgeHeaders, bridgeRef, signBridge, BRIDGES } from "./bridge-sign";

describe("bridge signing", () => {
  test("signature matches the bridge's check (timestamp.body)", () => {
    const want = createHmac("sha256", "s").update("1700000000.{\"a\":1}").digest("hex");
    expect(signBridge("s", "1700000000", '{"a":1}')).toBe(want);
  });
  test("headers use seconds and sign the exact body", () => {
    const h = bridgeHeaders("s", "", 1700000000999, "nonce-12345");
    expect(h["x-seeds-timestamp"]).toBe("1700000000");
    expect(h["x-seeds-signature"]).toBe(signBridge("s", "1700000000", ""));
  });
  test("a different body gives a different signature", () => {
    expect(signBridge("s", "1", "a")).not.toBe(signBridge("s", "1", "b"));
  });
  test("ref is stable per route leg and refuses junk", () => {
    expect(bridgeRef("abcd1234-ef", 1)).toBe(bridgeRef("abcd1234-ef", 1));
    expect(() => bridgeRef("x;drop", 1)).toThrow();
    expect(() => bridgeRef("abcd1234-ef", 10)).toThrow();
  });
  test("ZCU bridge host is fixed https", () => {
    expect(BRIDGES.ZCU.host).toBe("https://wzcu.zerochill.com");
  });
});
