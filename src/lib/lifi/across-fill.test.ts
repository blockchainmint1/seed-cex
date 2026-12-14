import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ACROSS_SPOKE_POOL, FILLED_RELAY, FUNDS_DEPOSITED, acrossDepositFromLogs, matchAcrossFill } from "./across-fill";

// Layout taken from a real public Across Ethereum→Base USDC transfer (Dec 14 2026); addresses swapped for synthetic ones.
const DEP_DATA = "0x000000000000000000000000a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48000000000000000000000000833589fcd6edb6e08f4c7c32d4f71b54bda029130000000000000000000000000000000000000000000000000000000003c14dc00000000000000000000000000000000000000000000000000000000003c14dc0000000000000000000000000000000000000000000000000000000006b204693000000000000000000000000000000000000000000000000000000006b2062b300000000000000000000000000000000000000000000000000000000000000000000000000000000000000001111111111111111111111111111111111111111000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001400000000000000000000000000000000000000000000000000000000000000000";
const FILL_DATA = "0x000000000000000000000000a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48000000000000000000000000833589fcd6edb6e08f4c7c32d4f71b54bda029130000000000000000000000000000000000000000000000000000000003c14dc00000000000000000000000000000000000000000000000000000000003c14dc00000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000006b2062b300000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000222222222222222222222222222222222222222200000000000000000000000011111111111111111111111111111111111111110000000000000000000000000000000000000000000000000000000000000000000000000000000000000000111111111111111111111111111111111111111100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000003c14dc00000000000000000000000000000000000000000000000000000000000000000";
const POCKET = `0x${"1".repeat(40)}`;
const ID = "0x63370cf6cbfae69ce96cabb3b8bbdc201c77a4606dabba7fc96878b7a9fb4461";
const USDC_ETH = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", USDC_BASE = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const pad = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const depLog = { address: ACROSS_SPOKE_POOL.ethereum, topics: [FUNDS_DEPOSITED, pad(8453), ID, `0x${"2".repeat(40).padStart(64, "0")}`], data: DEP_DATA };
const fillLog = (over: Partial<{ data: string; id: string; origin: number; address: string }> = {}) => ({ address: over.address ?? ACROSS_SPOKE_POOL.base, topics: [FILLED_RELAY, pad(over.origin ?? 1), over.id ?? ID, pad(7)], data: over.data ?? FILL_DATA });
const base = () => ({ deposit: acrossDepositFromLogs([depLog], "ethereum", "base"), origin: "ethereum" as const, destination: "base" as const, tokenIn: USDC_ETH, tokenOut: USDC_BASE, pocket: POCKET, minimumUnits: 62_000_000n });

describe("Across deposit ↔ fill matching", () => {
  test("a real deposit and its own fill match, paying the pocket", () => {
    expect(matchAcrossFill({ ...base(), logs: [fillLog()] }).outputAmount).toBe(62_999_999n + 1n);
  });
  test("a fill of a different deposit is refused", () => {
    expect(() => matchAcrossFill({ ...base(), logs: [fillLog({ id: pad(5) })] })).toThrow("not the Across delivery");
  });
  test("a fill from a contract other than Across' Base SpokePool is refused", () => {
    expect(() => matchAcrossFill({ ...base(), logs: [fillLog({ address: `0x${"9".repeat(40)}` })] })).toThrow("not the Across delivery");
  });
  test("a fill that names a different origin network is refused", () => {
    expect(() => matchAcrossFill({ ...base(), logs: [fillLog({ origin: 10 })] })).toThrow("not the Across delivery");
  });
  test("a fill paying someone else is refused", () => {
    const other = FILL_DATA.replace(new RegExp(`(.{${2 + 64 * 11}})${"0".repeat(24)}${"1".repeat(40)}`), `$1${"0".repeat(24)}${"3".repeat(40)}`);
    expect(other).not.toBe(FILL_DATA);
    expect(() => matchAcrossFill({ ...base(), logs: [fillLog({ data: other })] })).toThrow("paid a different address");
  });
  test("a fill below the agreed minimum is refused", () => {
    expect(() => matchAcrossFill({ ...base(), minimumUnits: 63_000_001n, logs: [fillLog()] })).toThrow();
  });
  test("an origin payment without exactly one Across deposit is refused", () => {
    expect(() => acrossDepositFromLogs([], "ethereum", "base")).toThrow("no Across deposit");
    expect(() => acrossDepositFromLogs([depLog, depLog], "ethereum", "base")).toThrow("more than one");
    expect(() => acrossDepositFromLogs([depLog], "base", "ethereum")).toThrow("no Across deposit");
  });
  test("a deposit to another recipient is refused before any fill is trusted", () => {
    expect(() => matchAcrossFill({ ...base(), pocket: `0x${"4".repeat(40)}`, logs: [fillLog()] })).toThrow("does not match");
  });
});
