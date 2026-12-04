import { describe, expect, test } from "bun:test";
import { HME_POPUP_TIMEOUT_MS, signInAgainWithHme } from "./hme-popup";

function browser(blocked = false) {
  const popup = { closed: false };
  const listeners = new Set<(event: MessageEvent) => void>();
  const intervals = new Map<number, () => void>();
  const timeouts = new Map<number, { fn: () => void; ms: number }>();
  let next = 0;
  let opened = "";
  const host = {
    location: { origin: "https://seeds.honest.money" },
    open: (url: string) => { opened = url; return blocked ? null : popup; },
    addEventListener: (_type: string, fn: (event: MessageEvent) => void) => listeners.add(fn),
    removeEventListener: (_type: string, fn: (event: MessageEvent) => void) => listeners.delete(fn),
    setInterval: (fn: () => void) => { const id = ++next; intervals.set(id, fn); return id; },
    clearInterval: (id: number) => intervals.delete(id),
    setTimeout: (fn: () => void, ms: number) => { const id = ++next; timeouts.set(id, { fn, ms }); return id; },
    clearTimeout: (id: number) => timeouts.delete(id),
  } as unknown as Parameters<typeof signInAgainWithHme>[1];
  const message = (origin = "https://seeds.honest.money", source: unknown = popup) => {
    for (const fn of listeners) fn({ origin, source, data: { type: "seeds-sso-done" } } as MessageEvent);
  };
  return { host, popup, listeners, intervals, timeouts, message, opened: () => opened };
}

describe("HME security sign-in popup", () => {
  test("closing without the callback rejects and removes every listener and timer", async () => {
    const b = browser();
    const p = signInAgainWithHme(async () => {}, b.host);
    b.popup.closed = true;
    for (const fn of b.intervals.values()) fn();
    await expect(p).rejects.toThrow("closed without confirming");
    expect([b.listeners.size, b.intervals.size, b.timeouts.size]).toEqual([0, 0, 0]);
  });
  test("an isolated popup ends after ten minutes instead of leaving a pending promise", async () => {
    const b = browser();
    const p = signInAgainWithHme(async () => {}, b.host);
    expect(HME_POPUP_TIMEOUT_MS).toBe(600_000);
    for (const timer of b.timeouts.values()) { expect(timer.ms).toBe(600_000); timer.fn(); }
    await expect(p).rejects.toThrow("timed out");
    expect(b.listeners.size + b.intervals.size + b.timeouts.size).toBe(0);
  });
  test("only the opened popup at Seeds' origin can complete; session refresh runs once", async () => {
    const b = browser();
    let refreshes = 0;
    const p = signInAgainWithHme(async () => { refreshes++; }, b.host);
    b.message("https://evil.example");
    b.message("https://seeds.honest.money", {});
    expect(refreshes).toBe(0);
    expect(b.listeners.size).toBe(1);
    b.message(); b.message();
    await p;
    expect(refreshes).toBe(1);
    expect(b.listeners.size + b.intervals.size + b.timeouts.size).toBe(0);
    const url = new URL(b.opened());
    expect(url.searchParams.get("prompt")).toBe("login");
    expect(url.searchParams.get("return_to")).toBe("https://seeds.honest.money/sso?popup=1");
  });
  test("blocked popups reject immediately without leaving listeners", async () => {
    const b = browser(true);
    await expect(signInAgainWithHme(async () => {}, b.host)).rejects.toThrow("blocked");
    expect(b.listeners.size + b.intervals.size + b.timeouts.size).toBe(0);
  });
  test("a failed session refresh rejects instead of hanging", async () => {
    const b = browser();
    const p = signInAgainWithHme(async () => { throw new Error("Session unavailable"); }, b.host);
    b.message();
    await expect(p).rejects.toThrow("Session unavailable");
    expect(b.listeners.size + b.intervals.size + b.timeouts.size).toBe(0);
  });
});