import { describe, expect, test } from "bun:test";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { p2pkhAddress } from "@/lib/pockets/encode";
import { addressToScript, buildAndSignTransfer, parseRawTx, type Utxo } from "@/lib/txc/tx.server";
import { giftEvidenceMatches, planGift, signGift } from "./tx";

const key = Uint8Array.from({ length: 32 }, (_, i) => i === 31 ? 1 : 0);
const pub = secp256k1.getPublicKey(key, true);
const other = secp256k1.getPublicKey(Uint8Array.from({ length: 32 }, (_, i) => i === 31 ? 2 : 0), true);
const from = p2pkhAddress([66], pub);
const to = p2pkhAddress([66], other);
const coin: Utxo = { txid: "ab".repeat(32), vout: 0, amount: 10, height: 100, scriptPubKey: bytesToHex(addressToScript(from)) };
const params = { publicKey: pub, from, to, utxos: [coin], feeRate: 10 };
const signer = { publicKey: pub, sign: async (d: Uint8Array) => secp256k1.sign(d, key, { prehash: false, format: "der", lowS: true }) };

describe("dedicated-wallet TXC gifts", () => {
  test("signs the same transaction as Seeds' existing TXC builder", async () => {
    const plan = planGift(params);
    const signed = await signGift(plan, signer);
    const existing = buildAndSignTransfer({ privateKeyHex: bytesToHex(key), fromAddress: from, toAddress: to, amount: 1, utxos: [coin], feeRate: 10 });
    expect(signed.hex).toBe(existing.hex);
    expect(signed.txid).toBe(existing.txid);
    expect(parseRawTx(signed.hex).outputs[0]?.value).toBe(100_000_000n);
    expect(parseRawTx(signed.hex).outputs[1]?.script).toEqual(addressToScript(from));
  });
  test("refuses a member or unrelated wallet input", () => {
    expect(() => planGift({ ...params, utxos: [{ ...coin, scriptPubKey: bytesToHex(addressToScript(to)) }] })).toThrow(/input/);
  });
  test("never spends unconfirmed funding coins", () => {
    expect(() => planGift({ ...params, utxos: [{ ...coin, height: 0 }] })).toThrow(/confirmed TXC/);
  });
  test("requires the 1 TXC gift plus its fee", () => {
    expect(() => planGift({ ...params, utxos: [{ ...coin, amount: 1 }] })).toThrow(/more confirmed/);
  });
  test("refuses fees above Bobby's 0.01 TXC ceiling before signing", () => {
    expect(() => planGift({ ...params, feeRate: 5000 })).toThrow(/0.01 TXC/);
  });
  test("only persisted transaction evidence can resume", async () => {
    const plan = planGift(params);
    const signed = await signGift(plan, signer);
    expect(giftEvidenceMatches(plan.unsignedHex, signed.hex, signed.txid)).toBe(true);
    expect(giftEvidenceMatches(plan.unsignedHex, signed.hex, "00".repeat(32))).toBe(false);
    const different = planGift({ ...params, feeRate: 20 });
    expect(giftEvidenceMatches(different.unsignedHex, signed.hex, signed.txid)).toBe(false);
  });
  test("rejects invalid signatures", async () => {
    await expect(signGift(planGift(params), { publicKey: pub, sign: async (d) => secp256k1.sign(d, Uint8Array.from({ length: 32 }, (_, i) => i === 31 ? 2 : 0), { prehash: false, format: "der" }) })).rejects.toThrow(/signature/);
  });
});