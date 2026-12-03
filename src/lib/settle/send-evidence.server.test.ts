import { expect, test } from "bun:test";
import { saveSignedEscrow } from "./send-evidence.server";
import { persistBeforeBroadcast } from "./send-evidence";

const signed = { txid: "a".repeat(64), raw: "signed-bytes", chain: "ethereum", from: "payer", nonce: 9 };
test("the durable record keeps exact raw, network, payer and nonce, never marks delivery", async () => {
  let written: unknown;
  await saveSignedEscrow("escrow", "current-claim", signed, async (id, claim, patch) => {
    expect(id).toBe("escrow"); expect(claim).toBe("current-claim"); written = patch; return true;
  });
  expect(written).toMatchObject({ release_txid: signed.txid, sent_raw: "signed-bytes", sent_network: "ethereum", sent_from: "payer", sent_nonce: 9 });
  expect(written).not.toHaveProperty("confirmed_at");
  expect(written).not.toHaveProperty("status");
  expect(written).not.toHaveProperty("funded_amount");
});
test("a stale claim or failed database write prevents network submission", async () => {
  let broadcasts = 0, approvals = 0;
  await expect((async () => {
    await persistBeforeBroadcast(signed, (r) => saveSignedEscrow("escrow", "stale-claim", r, async () => false), async () => { approvals++; });
    broadcasts++;
  })()).rejects.toThrow("Nothing was sent");
  expect(broadcasts).toBe(0); expect(approvals).toBe(0);
});
test("cut-off after commitment preserves the same transaction for recovery", async () => {
  let retained = "";
  await expect((async () => {
    await persistBeforeBroadcast(signed, (r) => saveSignedEscrow("escrow", "claim", r, async (_id, _claim, patch) => { retained = patch.sent_raw; return true; }), async () => {});
    throw new Error("worker cut off after broadcast");
  })()).rejects.toThrow("cut off");
  expect(retained).toBe("signed-bytes");
});
test("no raw evidence means no database write", async () => {
  let writes = 0;
  await expect(saveSignedEscrow("escrow", "claim", { txid: signed.txid, chain: "txc", from: "payer" }, async () => { writes++; return true; })).rejects.toThrow("Nothing was sent");
  expect(writes).toBe(0);
});