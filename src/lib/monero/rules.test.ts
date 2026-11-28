import { describe, expect, test } from "bun:test";
import { estimatedChainHeight, GATEWAY_WALLET_NAME, displayBalance, isMoneroAddress, moneroConfigured, previewFromDescribe, previewProblem, restoreHeight, unitsToXmr, watchStartHeight, watchWalletName, xmrToUnits, XMR_MAX_FEE } from "./rules";

const A = "4A4meFan68GQTKM2GJemCwBkfbVP2UsH2ZLPxWKquxhF93ruBpNL3PjSQzkKWFX5ELS8P4MKc4DVqb5sDFuswXJFCRuGsea";

describe("Monero rules", () => {
  test("1 XMR is 10^12 units", () => {
    expect(xmrToUnits(1)).toBe(1_000_000_000_000n);
    expect(unitsToXmr(1_500_000_000_000n)).toBe(1.5);
  });
  test("a real primary address passes; a typo fails the checksum", () => {
    expect(isMoneroAddress(A)).toBe(true);
    expect(isMoneroAddress(A.slice(0, -1) + (A.endsWith("a") ? "b" : "a"))).toBe(false);
    expect(isMoneroAddress("0x1234")).toBe(false);
  });
  test("wallet file names never contain the address", () => {
    expect(watchWalletName(A)).not.toContain(A.slice(0, 10));
    expect(watchWalletName(A)).toBe(watchWalletName(A));
  });
  test("scanning starts ~2 days before the link date", () => {
    const now = Date.UTC(2026, 10, 24);
    expect(restoreHeight(3_000_000, now - 24 * 3600 * 1000, now)).toBe(3_000_000 - 720 - 1440);
    expect(restoreHeight(100, 0, now)).toBe(0);
  });
  test("a new watch wallet never starts at block 0 when the node height is unknown", () => {
    const now = Date.UTC(2026, 10, 28);
    expect(watchStartHeight(0, now, now)).toBeNull();
    expect(watchStartHeight(null, now, now)).toBeNull();
    expect(watchStartHeight(3_000_000, now - 3 * 24 * 3600 * 1000, now)).toBe(3_000_000 - 3 * 720 - 1440);
  });
  test("a built send is refused if address, amount or fee is off", () => {
    const ok = { amount: 5n, fee: 30_000_000n, destinations: [{ address: A, amount: 5n }] };
    expect(previewProblem(ok, { to: A, units: 5n })).toBeNull();
    expect(previewProblem({ ...ok, destinations: [{ address: A, amount: 6n }] }, { to: A, units: 5n })).toContain("different amount");
    expect(previewProblem(ok, { to: A.replace("4A", "4B"), units: 5n })).toContain("different address");
    expect(previewProblem({ ...ok, fee: xmrToUnits(XMR_MAX_FEE) + 1n }, { to: A, units: 5n })).toContain("unusually high");
  });
  test("the recipient is read from what will be signed, not from the request (Z2)", () => {
    const other = A.replace("4A", "4B");
    const p = previewFromDescribe({ desc: [{ recipients: [{ address: other, amount: 5 }], fee: 30_000_000, change_address: A, change_amount: 7, unlock_time: 0 }] })!;
    expect(previewProblem(p, { to: A, units: 5n, from: A })).toContain("different address");
    const good = previewFromDescribe({ desc: [{ recipients: [{ address: other, amount: 5 }], fee: 30_000_000, change_address: A, change_amount: 7, unlock_time: 0 }] })!;
    expect(previewProblem(good, { to: other, units: 5n, from: A })).toBeNull();
  });
  test("change to anyone but the pocket is refused", () => {
    const p = previewFromDescribe({ desc: [{ recipients: [{ address: A, amount: 5 }], fee: 30_000_000, change_address: A.replace("4A", "4C"), change_amount: 7, unlock_time: 0 }] })!;
    expect(previewProblem(p, { to: A, units: 5n, from: A.replace("4A", "4D") })).toContain("change");
  });
  test("two transactions in one set, or malformed numbers, can't be read", () => {
    expect(previewFromDescribe({ desc: [] })).toBeNull();
    expect(previewFromDescribe({ desc: [{ recipients: [], fee: 1 }, { recipients: [], fee: 1 }] })).toBeNull();
    expect(previewFromDescribe({ desc: [{ recipients: [{ address: A, amount: -1 }], fee: 1 }] })).toBeNull();
  });
  test("locked coins show only as arriving", () => {
    expect(displayBalance(3_000_000_000_000n, 1_000_000_000_000n)).toEqual({ balance: 1, arriving: 2 });
  });
  test("the server counts as connected only with an https address and a long token", () => {
    expect(moneroConfigured({ url: "https://xmr.example", token: "x".repeat(32) })).toBe(true);
    expect(moneroConfigured({ url: "http://xmr.example", token: "x".repeat(32) })).toBe(false);
    expect(moneroConfigured({ url: "https://xmr.example", token: "short" })).toBe(false);
  });
});

import { describe as d2, expect as e2, test as t2 } from "bun:test";
import { previewFromDescribe as pfd, previewProblem as pp, samePreview } from "./rules";
d2("audit Y1", () => {
  const A = "pocket", B = "dest";
  const base = { recipients: [{ address: B, amount: 5 }], fee: 30_000_000, change_address: A, change_amount: 7 };
  t2("refuses a payment that locks the coins", () => {
    const p = pfd({ desc: [{ ...base, unlock_time: 100 }] })!;
    e2(pp(p, { to: B, units: 5n, from: A })).toContain("locks");
    e2(pp(pfd({ desc: [{ ...base, unlock_time: 0 }] })!, { to: B, units: 5n, from: A })).toBeNull();
  });
  t2("signer and watch readings must match", () => {
    const a = pfd({ desc: [{ ...base, unlock_time: 0 }] })!;
    const b = pfd({ desc: [{ ...base, recipients: [{ address: "evil", amount: 5 }], unlock_time: 0 }] })!;
    e2(samePreview(a, a)).toBe(true);
    e2(samePreview(a, b)).toBe(false);
  });
});

describe("audit MW1/MW2", () => {
  const A = "44AFFq5kSiGBoZ4NMDwYtN18obc8AemS33DBLWs3H7otXft3XjrpDtQGv7SqSsaBYBb98uNbr2VBBEt7f2wfn3RVGQBEP3A";
  test("rebuilt wallet names fit the gateway rule and differ from the original", () => {
    expect(watchWalletName(A)).toMatch(GATEWAY_WALLET_NAME);
    expect(watchWalletName(A, 2)).toMatch(GATEWAY_WALLET_NAME);
    expect(watchWalletName(A, 2)).not.toBe(watchWalletName(A));
    expect(`${watchWalletName(A)}-r2`).not.toMatch(GATEWAY_WALLET_NAME);
  });
  test("height estimate comes from the clock and errs below the real tip", () => {
    // Real tip observed 2026-11-28: ~3,816,394 (node fully synced).
    const est = estimatedChainHeight(Date.UTC(2026, 10, 28, 19, 0))!;
    expect(est).toBeLessThan(3_830_000);
    expect(est).toBeGreaterThan(3_700_000);
    expect(estimatedChainHeight(0)).toBeNull();
  });
});
