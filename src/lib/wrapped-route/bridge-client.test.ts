import { afterEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { checkBridgeConnection, createBridgeOrder } from "./bridge-client.server";

const originalFetch = globalThis.fetch;
const originalSecret = process.env["WTXC_SECRET"];
afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalSecret === undefined) delete process.env["WTXC_SECRET"];
  else process.env["WTXC_SECRET"] = originalSecret;
});

describe("TXC bridge transport (mocked; no live orders)", () => {
  test("status reads use a UUID, fresh nonces and both signatures without redirects or browser headers", async () => {
    process.env["WTXC_SECRET"] = "unit-test-secret-not-a-real-credential";
    const nonces: string[] = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      expect(url).toBe("https://wtxc.texitcoin.org/api/public/partner/seeds/order/00000000-0000-4000-8000-000000000000");
      expect(init?.method).toBe("GET");
      expect(init?.body).toBeUndefined();
      expect(init?.redirect).toBe("manual");
      const headers = new Headers(init?.headers);
      expect(headers.has("origin")).toBe(false);
      expect(headers.has("sec-fetch-mode")).toBe(false);
      const nonce = headers.get("x-seeds-nonce");
      if (!nonce) throw new Error("missing test nonce");
      expect(nonce).toMatch(/^[A-Za-z0-9_-]{16,128}$/);
      nonces.push(nonce);
      const ts = headers.get("x-seeds-timestamp");
      expect(ts).toMatch(/^\d{10}$/);
      expect(headers.get("x-seeds-request-signature")).toBe(createHmac("sha256", "unit-test-secret-not-a-real-credential").update([ts, nonce, "GET", new URL(url).pathname, ""].join(".")).digest("hex"));
      return Response.json({ error: "not_found" }, { status: 404 });
    }) as typeof fetch;
    expect(await checkBridgeConnection("TXC")).toBe("connected");
    expect(await checkBridgeConnection("TXC")).toBe("connected");
    expect(nonces).toHaveLength(2);
    expect(nonces[0]).not.toBe(nonces[1]);
  });
  test.each([401, 302, 404, 500])("HTTP %s without a valid status response never claims connection success", async (status) => {
    process.env["WTXC_SECRET"] = "unit-test-secret-not-a-real-credential";
    globalThis.fetch = (async () => Response.json({}, { status })) as typeof fetch;
    expect(await checkBridgeConnection("TXC")).toBe(status === 401 ? "authentication_rejected" : "unreachable");
  });
  test("POST signs the exact serialized body and preserves permanent reference and payout on retries", async () => {
    process.env["WTXC_SECRET"] = "unit-test-secret-not-a-real-credential";
    const bodies: string[] = [];
    const input = { direction: "wrap" as const, amount: "333", payoutAddress: "unit-test-payout", refundAddress: "unit-test-refund", seedsRef: "seeds-route1234-0" };
    globalThis.fetch = (async (_url, init) => {
      expect(init?.method).toBe("POST");
      const raw = init?.body;
      if (typeof raw !== "string") throw new Error("missing test body");
      bodies.push(raw);
      const headers = new Headers(init?.headers);
      expect(headers.get("x-seeds-signature")).toBe(createHmac("sha256", "unit-test-secret-not-a-real-credential").update(`${headers.get("x-seeds-timestamp")}.${raw}`).digest("hex"));
      expect(JSON.parse(raw)).toEqual(input);
      return Response.json({ error: "disabled" }, { status: 403 });
    }) as typeof fetch;
    expect((await createBridgeOrder("TXC", input)).ok).toBe(false);
    expect((await createBridgeOrder("TXC", input)).ok).toBe(false);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toBe(bodies[1]);
  });
  test("missing configuration refuses without network access", async () => {
    delete process.env["WTXC_SECRET"];
    let calls = 0;
    globalThis.fetch = (async () => { calls++; return Response.json({}); }) as typeof fetch;
    expect(await checkBridgeConnection("TXC")).toBe("unreachable");
    expect(calls).toBe(0);
  });
});