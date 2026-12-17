import { expect, test } from "bun:test";
import { hexToBytes } from "@noble/hashes/utils.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { btcAddressFromPubkey, buildAndSignBtcTransfer, estimateBtcTransferFeeSats } from "./tx.server";

// Public deterministic test vector, never a member key.
const key = "00".repeat(31) + "01";
const from = btcAddressFromPubkey(secp256k1.getPublicKey(hexToBytes(key), true));
test("fee preflight agrees with signing for ordinary change and donated dust", () => {
  for (const sats of [120000, 100284]) {
    const utxos = [{ txid: "11".repeat(32), vout: 0, amount: sats / 1e8 }];
    const params = { privateKeyHex: key, fromAddress: from, toAddress: from, amount: 0.001, utxos, feeRate: 2 };
    expect(estimateBtcTransferFeeSats(params.amount, utxos, 2)).toBe(buildAndSignBtcTransfer(params).feeSats);
  }
});
test("insufficient Bitcoin and dust fail before any signature", () => {
  expect(() => estimateBtcTransferFeeSats(0.001, [], 2)).toThrow(/Not enough/);
  expect(() => estimateBtcTransferFeeSats(0.00000001, [], 2)).toThrow(/dust/);
});
