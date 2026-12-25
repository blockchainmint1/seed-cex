import { describe, expect, test } from "bun:test";
import { moneroBlocker, moneroStage } from "./rules";
import { sendBlocker } from "@/lib/withdraw/rules";
import { DEPOSIT_ASSETS, depositState } from "@/lib/account/deposit-options";
import { pathStatesForFile } from "@/lib/paths/use-states.test";
pathStatesForFile("open");

const link = { mode: "access", hasKey: true, address: "x" };
const xmr = DEPOSIT_ASSETS.find((a) => a.symbol === "XMR")!.networks[0]!;

describe("Monero stage gate (audit XM1)", () => {
  test("launch (Dec 25 2026): open to every member", () => {
    expect(moneroStage()).toBe("open");
    expect(moneroBlocker(true)).toBeNull();
    expect(moneroBlocker(false)).toBeNull();
  });
  test("the testers stage still passes testers and refuses members, without the word beta", () => {
    expect(moneroBlocker(true, "testers")).toBeNull();
    expect(moneroBlocker(false, "testers")).toMatch(/isn't open to all members/);
    expect(moneroBlocker(false, "testers")).not.toMatch(/beta/i);
  });
  test("review refuses everyone, open admits everyone", () => {
    expect(moneroBlocker(true, "review")).not.toBeNull();
    expect(moneroBlocker(false, "open")).toBeNull();
  });
  test("withdrawals: a member and a tester can both withdraw XMR", () => {
    const base = { link, frozen: false, symbol: "XMR", networkLabel: "Monero", pocket: "XMR" };
    expect(sendBlocker({ ...base, tester: false })).toBeNull();
    expect(sendBlocker({ ...base, tester: true })).toBeNull();
  });
  test("deposits: a member's XMR deposit is open, and follows the send blocker if the stage is ever closed again", () => {
    expect(depositState(xmr, true, { XMR: "addr" }, moneroBlocker(false)).ok).toBe(true);
    expect(depositState(xmr, true, { XMR: "addr" }, moneroBlocker(false, "testers")).ok).toBe(false);
    expect(depositState(xmr, true, { XMR: "addr" }, null).ok).toBe(true);
  });
});
