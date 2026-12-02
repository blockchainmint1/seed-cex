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
  test("TXC uses the supplied fixed bridge host and existing Seeds secret name", () => {
    expect(BRIDGES.TXC).toEqual({ host: "https://wtxc.texitcoin.org", secretEnv: "WTXC_SECRET" });
  });
  test.each(["GET", "POST"] as const)("TXC %s sends both exact dot-delimited signatures", (method) => {
    const path = "/api/public/partner/seeds/order/00000000-0000-4000-8000-000000000000";
    const raw = method === "GET" ? "" : '{"amount":"333","seedsRef":"seeds-route1234-0"}';
    const nonce = "0123456789abcdef0123456789abcdef";
    const headers = bridgeHeaders("test-secret", method, path, raw, 1700000000999, nonce, "TXC");
    expect(headers["x-seeds-timestamp"]).toBe("1700000000");
    expect(headers["x-seeds-signature"]).toBe(createHmac("sha256", "test-secret").update(`1700000000.${raw}`).digest("hex"));
    expect(headers["x-seeds-request-signature"]).toBe(createHmac("sha256", "test-secret").update(["1700000000", nonce, method, path, raw].join(".")).digest("hex"));
    expect(headers["x-seeds-signature"]).not.toBe(signBridge("test-secret", method, path, "1700000000", nonce, raw));
  });
  test.each(["method", "path", "timestamp", "nonce", "body"])("TXC request signature binds %s", (field) => {
    const base = bridgeHeaders("s", "GET", "/api/public/partner/seeds/order/a", "", 1700000000000, "0123456789abcdef", "TXC");
    const changed = bridgeHeaders("s", field === "method" ? "POST" : "GET", field === "path" ? "/api/public/partner/seeds/order/b" : "/api/public/partner/seeds/order/a", field === "body" ? "a" : "", field === "timestamp" ? 1700000001000 : 1700000000000, field === "nonce" ? "fedcba9876543210" : "0123456789abcdef", "TXC");
    expect(changed["x-seeds-request-signature"]).not.toBe(base["x-seeds-request-signature"]);
  });
  test("ZCU keeps its five-line protocol without the TXC-only signature", () => {
    const headers = bridgeHeaders("s", "GET", "/order/a", "", 1700000000000, "0123456789abcdef", "ZCU");
    expect(headers["x-seeds-signature"]).toBe(signBridge("s", "GET", "/order/a", "1700000000", "0123456789abcdef", ""));
    expect(headers["x-seeds-request-signature"]).toBeUndefined();
  });
  test("ISK uses wisk.iskandercoin.com and signs both wTXC-style HMACs incl. nonce/method/path (IS1)", () => {
    expect(BRIDGES.ISK).toEqual({ host: "https://wisk.iskandercoin.com", secretEnv: "WISK_SECRET" });
    const h = bridgeHeaders("s", "GET", "/api/public/partner/seeds/order/x", "", 1700000000999, "nonce-12345", "ISK");
    expect(h["x-seeds-signature"]).toBe(createHmac("sha256", "s").update("1700000000.").digest("hex"));
    expect(h["x-seeds-request-signature"]).toBe(createHmac("sha256", "s").update("1700000000.nonce-12345.GET./api/public/partner/seeds/order/x.").digest("hex"));
  });
});
