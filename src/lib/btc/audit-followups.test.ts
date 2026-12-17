import { expect, test } from "bun:test";
import { shouldReplayBtcWithdrawal } from "./withdraw-recovery.server";
import { feeCheckedBtcTransfer, type BuiltBtcTx } from "./tx.server";

const now = Date.parse("2026-12-17T01:00:00Z");
const sentAt = new Date(now - 1_200_001).toISOString();

test("NB2: known mempool and confirmed payments never replay", () => {
  expect(shouldReplayBtcWithdrawal({ confirmations: 0 }, sentAt, now)).toBe(false);
  expect(shouldReplayBtcWithdrawal({ confirmations: 1 }, sentAt, now)).toBe(false);
});
test("NB2: unknown lookup replays only after twenty minutes from send time", () => {
  expect(shouldReplayBtcWithdrawal(null, sentAt, now)).toBe(true);
  expect(shouldReplayBtcWithdrawal({ confirmations: null }, sentAt, now)).toBe(true);
  expect(shouldReplayBtcWithdrawal(null, new Date(now - 1_200_000).toISOString(), now)).toBe(false);
  for (const date of [null, "invalid", new Date(now + 1).toISOString()])
    expect(shouldReplayBtcWithdrawal(null, date, now)).toBe(false);
});

const params = { amount: 0.001, utxos: [{ txid: "11".repeat(32), vout: 0, amount: 0.002 }], feeRate: 71 };
const built: BuiltBtcTx = { hex: "test", txid: "test", feeSats: 10_000, inputCount: 1, changeSats: 90_000, amountSats: 100_000 };
test("NB3: over-ceiling preview refuses without opening the key", async () => {
  let opened = 0;
  await expect(feeCheckedBtcTransfer(params, async () => { opened++; return built; })).rejects.toThrow(/above Seeds' limit/);
  expect(opened).toBe(0);
});
test("NB3: insufficient coins and dust refuse without opening the key", async () => {
  let opened = 0;
  const sign = async () => { opened++; return built; };
  await expect(feeCheckedBtcTransfer({ ...params, utxos: [] }, sign)).rejects.toThrow(/Not enough/);
  await expect(feeCheckedBtcTransfer({ ...params, amount: 0.00000001 }, sign)).rejects.toThrow(/dust/);
  expect(opened).toBe(0);
});
test("NB3: acceptable preview signs once but signed fee and amount remain checked", async () => {
  let opened = 0;
  const p = { ...params, feeRate: 70 };
  expect(await feeCheckedBtcTransfer(p, async () => { opened++; return built; })).toBe(built);
  expect(opened).toBe(1);
  await expect(feeCheckedBtcTransfer(p, async () => ({ ...built, feeSats: 10_001 }))).rejects.toThrow(/above Seeds' limit/);
  await expect(feeCheckedBtcTransfer(p, async () => ({ ...built, amountSats: 99_999 }))).rejects.toThrow(/approved amount/);
});

test("NB3: actual pocket and withdrawal senders refuse high fees before key access or broadcast", () => {
  const script = `
    import { mock } from "bun:test";
    let opened = 0, sent = 0, recorded = 0;
    mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { user_id: "owner" } }) }) }) }) } }));
    mock.module("@/lib/xchain/send.server", () => ({ withPocketKey: async () => { opened++; throw new Error("key must not open"); } }));
    mock.module("@/lib/set-asides.server", () => ({ withPocketSpendLock: async (_id, run) => run() }));
    mock.module("@/lib/capacity.server", () => ({ acquireAssetCapacity: async () => {} }));
    mock.module("@/lib/xchain/tsd-holds.server", () => ({ assertTsdLinkSpend: async () => {} }));
    mock.module("@/lib/btc/io.server", () => ({
      fetchBtcUtxos: async () => [{ txid: "11".repeat(32), vout: 0, amount: 0.002 }],
      fetchBtcFeeRate: async () => 71,
      fetchBtcBalance: async () => ({ online: true, confirmed: 0.002, unconfirmed: 0 }),
      broadcastBtcTx: async () => { sent++; return "id"; }
    }));
    const { sendFromPocket } = await import("@/lib/pocket-send/pocket.server");
    const { sendWithdrawal } = await import("@/lib/withdraw/send.server");
    const { withdrawCoin } = await import("@/lib/withdraw/catalog");
    const { btcAddressFromPubkey } = await import("@/lib/btc/tx.server");
    const address = btcAddressFromPubkey(Uint8Array.from([2, ...Array(32).fill(1)]));
    const link = { id: "link", mode: "instant", account: 1106, hasKey: true, ciphertext: "sealed", addresses: { BTC: address } };
    const record = async () => { recorded++; };
    for (const run of [
      () => sendFromPocket({ link, leg: "btc", from: address, to: address, amount: 0.001, record, capacity: { kind: "p2p_trade", id: "trade" } }),
      () => sendWithdrawal(withdrawCoin("BTC", "btc"), link, address, address, 100000n, record, null, true, "", { kind: "withdrawal", id: "withdraw" })
    ]) {
      let error = ""; try { await run(); } catch (e) { error = e.message; }
      if (!error.includes("above Seeds' limit")) throw new Error("Wrong refusal: " + error);
    }
    if (opened || sent || recorded) throw new Error("Refused payment touched keys or evidence");
  `;
  const result = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe", timeout: 20_000 });
  expect(new TextDecoder().decode(result.stderr)).toBe("");
  expect(result.exitCode).toBe(0);
});

test("NB2: actual sweep skips known pending payments and only replays old unknown saved bytes", () => {
  const script = `
    import { mock } from "bun:test";
    const { btcAddressFromPubkey, buildAndSignBtcTransfer } = await import("@/lib/btc/tx.server");
    const { secp256k1 } = await import("@noble/curves/secp256k1.js");
    const { hexToBytes } = await import("@noble/hashes/utils.js");
    const key = "00".repeat(31) + "01";
    const address = btcAddressFromPubkey(secp256k1.getPublicKey(hexToBytes(key), true));
    const built = buildAndSignBtcTransfer({ privateKeyHex: key, fromAddress: address, toAddress: address, amount: 0.001, utxos: [{ txid: "11".repeat(32), vout: 0, amount: 0.002 }], feeRate: 2 });
    let reading = { confirmations: 0, success: true }, age = 1_200_001;
    const sends = [];
    mock.module("@/lib/btc/io.server", () => ({ broadcastBtcTx: async raw => { sends.push(raw); return built.txid; } }));
    mock.module("@/lib/withdraw/send.server", () => ({ txStatus: async () => reading }));
    mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from(table) {
      if (table !== "pocket_withdrawals") throw Error("Unexpected table " + table);
      let fields = "", writing = false;
      const q = {
        select(value) { fields = value; return q; }, update() { writing = true; return q; },
        eq() { return q; }, in() { return q; }, not() { return q; }, lt() { return q; }, lte() { return q; }, order() { return q; }, limit() { return q; },
        then(resolve, reject) {
          const data = !writing && fields.includes("send_meta") ? [{
            id: "w", user_id: "u", chain: "btc", coin: "BTC", amount: 0.001, amount_units: "100000", from_address: address, to_address: address,
            txid: built.txid, send_meta: { chain: "BTC", btc_raw: built.hex }, sent_at: new Date(Date.now() - age).toISOString(),
            updated_at: new Date().toISOString()
          }] : [];
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        }
      }; return q;
    } } }));
    const { advanceWithdrawals } = await import("@/lib/withdraw/withdraw.server");
    await advanceWithdrawals();
    if (sends.length) throw Error("Known pending payment replayed");
    reading = null; age = 60_000;
    await advanceWithdrawals();
    if (sends.length) throw Error("Young unknown payment replayed");
    age = 1_200_001;
    await advanceWithdrawals();
    if (sends.length !== 1 || sends[0] !== built.hex) throw Error("Old unknown payment did not replay its saved bytes");
    reading = { confirmations: 1, success: true };
    await advanceWithdrawals();
    if (sends.length !== 1) throw Error("Confirmed payment replayed");
  `;
  const result = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe", timeout: 20_000 });
  expect(new TextDecoder().decode(result.stderr)).toBe("");
  expect(result.exitCode).toBe(0);
});