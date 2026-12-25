import { describe, expect, test } from "bun:test";
import { IP_LIMITS, clientIpFrom, minuteWindow, withinLimit } from "./ip-rate";

describe("public endpoint rate limits", () => {
  test("windows are whole minutes", () => {
    expect(minuteWindow(Date.parse("2026-11-19T10:15:42.900Z"))).toBe("2026-11-19T10:15:00.000Z");
  });
  test("the 60th visit in a minute counts, the 61st doesn't", () => {
    expect(withinLimit(60, IP_LIMITS.track)).toBe(true);
    expect(withinLimit(61, IP_LIMITS.track)).toBe(false);
  });
  test("an unreadable count is not a pass", () => {
    expect(withinLimit(Number.NaN, IP_LIMITS.quote)).toBe(false);
  });
  test("balance lookups allow 240 a minute from one connection, not 241 (audit UB1)", () => {
    expect(IP_LIMITS.balance).toBe(240);
    expect(withinLimit(240, IP_LIMITS.balance)).toBe(true);
    expect(withinLimit(241, IP_LIMITS.balance)).toBe(false);
  });
});

describe("visitor address", () => {
  const hosted = ["cf-connecting-ip", "x-real-ip", "x-forwarded-for"];
  const h = (o: Record<string, string>) => new Headers(o);
  test("hosted default: the platform's header first, then the first forwarded entry", () => {
    expect(clientIpFrom(h({ "cf-connecting-ip": "1.1.1.1", "x-forwarded-for": "2.2.2.2" }), undefined, hosted)).toBe("1.1.1.1");
    expect(clientIpFrom(h({ "x-forwarded-for": "2.2.2.2, 3.3.3.3" }), undefined, hosted)).toBe("2.2.2.2");
    expect(clientIpFrom(h({}), undefined, hosted)).toBeNull();
  });
  test("behind our own proxy a visitor can't choose their address", () => {
    const forged = h({ "cf-connecting-ip": "9.9.9.9", "x-real-ip": "9.9.9.9", "x-forwarded-for": "9.9.9.9, 4.4.4.4" });
    expect(clientIpFrom(forged, "X-Forwarded-For", hosted)).toBe("4.4.4.4");
  });
  test("behind our own proxy a missing header is unknown, never another header's value", () => {
    expect(clientIpFrom(h({ "cf-connecting-ip": "9.9.9.9" }), "x-forwarded-for", hosted)).toBeNull();
    expect(clientIpFrom(h({ "cf-connecting-ip": "9.9.9.9" }), "  ", hosted)).toBe("9.9.9.9");
  });
});
