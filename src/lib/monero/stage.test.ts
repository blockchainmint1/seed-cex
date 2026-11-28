import { describe, expect, test } from "bun:test";
import { moneroBlocker, moneroStage } from "./rules";
import { sendBlocker } from "@/lib/withdraw/rules";
import { DEPOSIT_ASSETS, depositState } from "@/lib/account/deposit-options";

const link = { mode: "access", hasKey: true, address: "x" };
const xmr = DEPOSIT_ASSETS.find((a) => a.symbol === "XMR")!.networks[0]!;

describe("Monero stage gate (audit XM1)", () => {
  test("starts at testers: testers pass, members are refused", () => {
    expect(moneroStage()).toBe("testers");
    expect(moneroBlocker(true)).toBeNull();
    expect(moneroBlocker(false)).not.toBeNull();
  });
  test("review refuses everyone, open admits everyone", () => {
    expect(moneroBlocker(true, "review")).not.toBeNull();
    expect(moneroBlocker(false, "open")).toBeNull();
  });
  test("withdrawals: a member is refused XMR, a tester is not", () => {
    const base = { link, frozen: false, symbol: "XMR", networkLabel: "Monero", pocket: "XMR" };
    expect(sendBlocker({ ...base, tester: false })).toBe(moneroBlocker(false));
    expect(sendBlocker({ ...base, tester: true })).toBeNull();
  });
  test("deposits: a member's XMR deposit stays closed (Seeds-sent network follows the send blocker)", () => {
    expect(depositState(xmr, true, { XMR: "addr" }, moneroBlocker(false)).ok).toBe(false);
    expect(depositState(xmr, true, { XMR: "addr" }, null).ok).toBe(true);
  });
});
