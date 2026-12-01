import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { bridgeHeaders, bridgeRef, signBridge, BRIDGES } from "./bridge-sign";

describe("bridge signing", () => {
  test("GET matches the bridge's five-line signature including the empty body hash", () => {
    const want = createHmac("sha256", "s").update("GET\n/api/public/partner/seeds/order/TX-1234ABCD\n1700000000\nnonce-12345\ne3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855").digest("hex");
    expect(signBridge("s", "GET", "/api/public/partner/seeds/order/TX-1234ABCD", "1700000000", "nonce-12345", "")).toBe(want);
  });
  test("headers use seconds and sign the exact body", () => {
    const h = bridgeHeaders("s", "POST", "/api/public/partner/seeds/order", "abc", 1700000000999, "nonce-12345");
    expect(h["x-seeds-timestamp"]).toBe("1700000000");
    expect(h["x-seeds-nonce"]).toBe("nonce-12345");
    const want = createHmac("sha256", "s").update("POST\n/api/public/partner/seeds/order\n1700000000\nnonce-12345\nba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad").digest("hex");
    expect(h["x-seeds-signature"]).toBe(want);
  });
  test.each(["method", "path", "timestamp", "nonce", "body"])("changing %s invalidates the signature", (field) => {
    const base = signBridge("s", "GET", "/api/public/partner/seeds/order/TX-1234ABCD", "1700000000", "nonce-12345", "");
    const changed = signBridge("s", field === "method" ? "POST" : "GET", field === "path" ? "/api/public/partner/seeds/order/TX-OTHER" : "/api/public/partner/seeds/order/TX-1234ABCD", field === "timestamp" ? "1700000001" : "1700000000", field === "nonce" ? "nonce-54321" : "nonce-12345", field === "body" ? "a" : "");
    expect(changed).not.toBe(base);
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
