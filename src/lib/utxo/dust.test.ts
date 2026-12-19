import { describe, expect, test } from "bun:test";
import { bytesToHex } from "@noble/hashes/utils.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { ripemd160 } from "@noble/hashes/legacy.js";
import { base58check } from "@scure/base";
import { buildAndSignTransfer, parseRawTx, p2pkhScript } from "@/lib/txc/tx.server";
import { filtersForQuote } from "@/lib/order-filters";
import { NODE_DUST_FLOOR_UNITS, nodeRefusal, splitChange } from "./dust";

const priv = new Uint8Array(32).fill(7);
const h160 = ripemd160(sha256(secp256k1.getPublicKey(priv, true)));
const address = (version: number) => base58check(sha256).encode(Uint8Array.from([version, ...h160]));
const script = bytesToHex(p2pkhScript(h160));
/** One coin sized so that, at 10 units per byte with two outputs (2,260 fee), exactly `change` is left. */
const send = (amountUnits: number, change: number, version = 66) => buildAndSignTransfer({
  privateKeyHex: bytesToHex(priv), fromAddress: address(version), toAddress: address(version), amount: amountUnits / 1e8,
  utxos: [{ txid: "11".repeat(32), vout: 0, amount: (amountUnits + 2_260 + change) / 1e8, scriptPubKey: script }], feeRate: 10, p2pkhVersion: version,
});

describe("network dust floor (audit DN2)", () => {
  test("the floor measured on Seeds' TXC and ISK nodes is 5,460 units", () => {
    expect(NODE_DUST_FLOOR_UNITS).toEqual({ txc: 5_460, isk: 5_460, ltc: 5_460 });
  });
  test("change under the floor goes to the fee; change at the floor is kept", () => {
    expect(splitChange(877n, 5_460)).toEqual({ change: 0n, toFee: 877n });
    expect(splitChange(5_459n, 5_460)).toEqual({ change: 0n, toFee: 5_459n });
    expect(splitChange(5_460n, 5_460)).toEqual({ change: 5_460n, toFee: 0n });
    expect(splitChange(0n, 5_460)).toEqual({ change: 0n, toFee: 0n });
  });
  test("trade 996912dd: 877 units of change is no longer an output the network refuses", () => {
    for (const version of [66, 45, 48]) {
      const tx = send(1_931_300_000, 877, version);
      expect(tx.changeSats).toBe(0);
      expect(tx.feeSats).toBe(2_260 + 877);
      expect(parseRawTx(tx.hex).outputs.map((o) => Number(o.value))).toEqual([1_931_300_000]);
    }
  });
  test("no signed payment carries an output under the floor", () => {
    for (const change of [0, 1, 545, 546, 877, 5_459, 5_460, 5_461, 100_000]) {
      const tx = send(50_000, change);
      for (const o of parseRawTx(tx.hex).outputs) expect(Number(o.value)).toBeGreaterThanOrEqual(5_460);
      expect(tx.changeSats).toBe(change >= 5_460 ? change : 0);
    }
  });
  test("trade 406b9c91: an amount under the floor is refused before signing", () => {
    expect(() => send(5_452, 100_000)).toThrow(/smallest amount the TXC network accepts/);
    expect(() => send(5_459, 100_000)).toThrow(/Nothing was sent/);
    expect(send(5_460, 100_000).changeSats).toBe(100_000);
  });
});

describe("order minimums sit above the network floor (audit DN1)", () => {
  test("the smallest order or fill is a payable amount on every chain", () => {
    for (const quote of ["TSD", "USDC", "TXC", "ISK", "LTC"]) {
      const f = filtersForQuote(quote);
      for (const floor of Object.values(NODE_DUST_FLOOR_UNITS)) {
        // Base side: the smallest quantity. Quote side, when the quote is a coin: the smallest order value.
        expect(Math.round(Number(f.minQty) * 1e8)).toBeGreaterThanOrEqual(floor);
        if (quote !== "TSD" && quote !== "USDC") expect(Math.round(Number(f.minNotional) * 1e8)).toBeGreaterThanOrEqual(floor);
      }
    }
  });
});

describe("network acceptance answer", () => {
  test("accepted or already known passes; anything else is the refusal", () => {
    expect(nodeRefusal({ allowed: true })).toBe(null);
    expect(nodeRefusal({ allowed: false, "reject-reason": "txn-already-in-mempool" })).toBe(null);
    expect(nodeRefusal({ allowed: false, "reject-reason": "18: txn-already-known" })).toBe(null);
    expect(nodeRefusal({ allowed: false, "reject-reason": "dust" })).toBe("dust");
    expect(nodeRefusal({ allowed: false, "reject-reason": "missing-inputs" })).toBe("missing-inputs");
    expect(nodeRefusal({ allowed: false })).toBe("no reason given");
    expect(nodeRefusal({})).toBe("no reason given");
    expect(nodeRefusal(undefined)).toBe("no answer from the network");
  });
});
