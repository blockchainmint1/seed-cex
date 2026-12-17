import { expect, test } from "bun:test";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { hexToBytes } from "@noble/hashes/utils.js";
import { btcAddressFromPubkey, buildAndSignBtcTransfer } from "./tx.server";
import { btcSignedEvidence } from "./payment.server";
import { replayBtcWithdrawal, btcWithdrawalEvidence } from "./withdraw-recovery.server";
import { interruptedSendRecovery } from "@/lib/withdraw/rules";

const key = "00".repeat(31) + "01";
const from = btcAddressFromPubkey(secp256k1.getPublicKey(hexToBytes(key), true));
const signed = buildAndSignBtcTransfer({ privateKeyHex: key, fromAddress: from, toAddress: from, amount: 0.001, utxos: [{ txid: "12".repeat(32), vout: 7, amount: 0.002 }], feeRate: 2 });
test("signed Bitcoin proof derives the builder's non-witness txid and exact input", () => {
  expect(btcSignedEvidence(signed.hex)).toEqual({ txid: signed.txid, inputs: [{ txid: "12".repeat(32), vout: 7 }] });
  expect(() => btcSignedEvidence(signed.hex.slice(0, -2))).toThrow();
  expect(() => btcSignedEvidence(signed.hex + "00")).toThrow();
});
test("interrupted withdrawal replays exactly the saved bytes, never re-signs", async () => {
  const sends: string[] = [];
  expect(interruptedSendRecovery("btc", signed.txid, 1000, 601001)).toBe("unknown");
  expect(await replayBtcWithdrawal(signed.txid, btcWithdrawalEvidence(signed.hex), async (raw) => { sends.push(raw); return signed.txid; })).toBe(true);
  expect(sends).toEqual([signed.hex]);
  expect(await replayBtcWithdrawal(signed.txid, null, async () => { throw new Error("must not send"); })).toBe(false);
  await expect(replayBtcWithdrawal("ff".repeat(32), btcWithdrawalEvidence(signed.hex), async () => { throw new Error("must not send"); })).rejects.toThrow(/do not match/);
});
