import { expect, test } from "bun:test";
import { fenceUnsignedRestart, recoverUnsignedTrade, unsignedRestartSafe, UNSIGNED_CLAIM_LEASE_MS, type UnsignedLeg } from "./unsigned-restart";
const base: UnsignedLeg = { id: "one", claimed_at: null, release_txid: null, funding_txid: null, sent_raw: null, sent_at: null, confirmed_at: null, funded_amount: "0" };
const legs = () => [{ ...base }, { ...base, id: "two" }];
test("an unsigned claim must reach ten minutes, not just the trade's five-minute wait", () => {
  const l = legs(); l[0]!.claimed_at = new Date(0).toISOString();
  expect(unsignedRestartSafe(l, 0, UNSIGNED_CLAIM_LEASE_MS - 1)).toBe(false);
  expect(unsignedRestartSafe(l, 0, UNSIGNED_CLAIM_LEASE_MS)).toBe(true);
  l[0]!.claimed_at = "bad"; expect(unsignedRestartSafe(l, 0, 1e9)).toBe(false);
});
for (const key of ["release_txid", "funding_txid", "sent_raw", "sent_at", "confirmed_at"] as const) test(`${key} prevents any restart`, () => {
  const l = legs(); l[0]![key] = "evidence"; expect(unsignedRestartSafe(l, 0, 1e9)).toBe(false);
});
test("funded money, approval txids and missing legs prevent restart", () => {
  const l = legs(); l[0]!.funded_amount = 1; expect(unsignedRestartSafe(l, 0, 1e9)).toBe(false);
  expect(unsignedRestartSafe(legs(), 1, 1e9)).toBe(false); expect(unsignedRestartSafe([], 0, 1e9)).toBe(false);
});
test("exact old claim is fenced and proof is re-read", async () => {
  const l = legs(); l[0]!.claimed_at = new Date(0).toISOString(); let reads = 0;
  expect(await fenceUnsignedRestart({ now: () => 1e9, read: async () => { reads++; return { legs: l, approvalTxids: 0 }; }, release: async old => { expect(old.claimed_at).toBe(new Date(0).toISOString()); old.claimed_at = null; return true; } })).toBe(true);
  expect(reads).toBe(2);
});
test("signature wins the release race: no restart", async () => {
  const l = legs(); l[0]!.claimed_at = new Date(0).toISOString();
  expect(await fenceUnsignedRestart({ now: () => 1e9, read: async () => ({ legs: l, approvalTxids: 0 }), release: async () => false })).toBe(false);
});
test("late evidence and read failures are never treated as nothing sent", async () => {
  let reads = 0;
  expect(await fenceUnsignedRestart({ now: () => 1e9, read: async () => ({ legs: legs(), approvalTxids: ++reads === 1 ? 0 : 1 }), release: async () => true })).toBe(false);
  await expect(fenceUnsignedRestart({ now: () => 1e9, read: async () => { throw Error("offline"); }, release: async () => true })).rejects.toThrow("offline");
});
function setup(failedSide: number | null = null, transition = true) {
  const calls: string[] = [];
  return { calls, steps: { fence: async () => { calls.push("fence"); return true; }, derive: async (i: number) => { calls.push(`derive${i}`); return i === failedSide ? null : i; }, cancel: async (i: number) => { calls.push(`cancel${i}`); }, transition: async () => { calls.push("transition"); return transition; }, record: async () => { calls.push("record"); }, send: async () => { calls.push("send"); } } };
}
test("both original approvals precede restart and send", async () => {
  const s = setup(); expect(await recoverUnsignedTrade(s.steps)).toBe("restarted"); expect(s.calls).toEqual(["fence", "derive0", "derive1", "transition", "record", "send"]);
});
test("missing second approval closes only the newly derived first, with no send", async () => {
  const s = setup(1); expect(await recoverUnsignedTrade(s.steps)).toBe("approval_unavailable"); expect(s.calls).toEqual(["fence", "derive0", "derive1", "cancel0"]);
});
test("lost action ownership cancels derived rows and never sends", async () => {
  const s = setup(null, false); expect(await recoverUnsignedTrade(s.steps)).toBe("changed"); expect(s.calls).toEqual(["fence", "derive0", "derive1", "transition", "cancel0", "cancel1"]);
});
test("unsafe proof never derives approvals or sends", async () => {
  const s = setup(); s.steps.fence = async () => false; expect(await recoverUnsignedTrade(s.steps)).toBe("unsafe"); expect(s.calls).toEqual([]);
});
test("unfinished previous derived approvals close before recalculating both order caps", async () => {
  const s = setup();
  expect(await recoverUnsignedTrade({ ...s.steps, prepare: async () => { s.calls.push("closePrevious"); } })).toBe("restarted");
  expect(s.calls).toEqual(["fence", "closePrevious", "derive0", "derive1", "transition", "record", "send"]);
});
test("a changed prior approval stops recovery before derivation or sending", async () => {
  const s = setup();
  await expect(recoverUnsignedTrade({ ...s.steps, prepare: async () => { throw Error("prior changed"); } })).rejects.toThrow("prior changed");
  expect(s.calls).toEqual(["fence"]);
});
