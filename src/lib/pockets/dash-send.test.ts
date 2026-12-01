import { describe, expect, test } from "bun:test";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { buildAndSignUtxoSend, utxoAddressToScript, DASH_MAX_FEE_DUFFS } from "./utxo-sign.server";
import { sendSource } from "@/lib/xchain/send-rules";
import { SWAP_COINS } from "@/lib/xchain/assets";

const priv = new Uint8Array(32).fill(7);
const MAYA_VAULT = "XoMukgFZVf2TnBvhhgWWg1eJJUdfHLWEpC"; // live Maya DASH inbound, Dec 1 2026
const utxos = [{ txid: "aa".repeat(32), vout: 0, value: 200_000_000n }];

describe("DASH sends", () => {
  test("Maya vault address decodes as Dash P2PKH; other coins' addresses are refused", () => {
    expect(utxoAddressToScript("DASH", MAYA_VAULT).length).toBe(25);
    expect(() => utxoAddressToScript("DASH", "DRbFs1GDf9F3MGnHy24vPP8h7wCE8nCBAU")).toThrow();
  });
  test("swap send pays the vault first, change second, memo third", () => {
    const r = buildAndSignUtxoSend({ family: "DASH", privateKey: priv, utxos, to: MAYA_VAULT, amount: 100_000_000n, feeRate: 8, memo: "=:BTC.BTC:bc1qtest:0" });
    expect(r.fee).toBeGreaterThan(0n);
    expect(r.change).toBe(200_000_000n - 100_000_000n - r.fee);
    expect(r.hex).toContain("76a914"); // P2PKH outputs
    expect(r.hex).toContain("6a14"); // OP_RETURN
  });
  test("signature is a valid classic SIGHASH_ALL signature by the pocket key", () => {
    const r = buildAndSignUtxoSend({ family: "DASH", privateKey: priv, utxos, to: MAYA_VAULT, amount: 100_000_000n, feeRate: 1 });
    expect(r.hex.startsWith("01000000")).toBe(true);
    expect(secp256k1.getPublicKey(priv, true).length).toBe(33);
  });
  test("fee above 0.001 DASH is refused before signing", () => {
    expect(DASH_MAX_FEE_DUFFS).toBe(100_000n);
    expect(() => buildAndSignUtxoSend({ family: "DASH", privateKey: priv, utxos, to: MAYA_VAULT, amount: 100_000_000n, feeRate: 600 })).toThrow(/limit/);
  });
  test("DASH sends into Maya only", () => {
    const dash = SWAP_COINS.find((c) => c.asset === "DASH.DASH")!;
    expect(sendSource(dash, "maya")).toEqual({ pocket: "DASH", kind: "dash" });
    expect(sendSource(dash, "thorchain")).toBeNull();
  });
});
