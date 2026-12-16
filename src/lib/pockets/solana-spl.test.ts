import { describe, expect, test } from "bun:test";
import { ed25519 } from "@noble/curves/ed25519.js";
import { base58 } from "@scure/base";
import { depositState, findAsset, findNetwork, pocketBalanceKey } from "@/lib/account/deposit-options";
import { rowActions } from "@/lib/account/row-actions";
import { sideFor } from "@/lib/account/swap-link";
import { withdrawCoin } from "@/lib/withdraw/catalog";
import { withdrawalTsdAsset } from "@/lib/withdraw/send.server";
import { revokeCheck } from "./hme-support";
import { signSolSplTransfer } from "./sol-sign.server";
import {
  readSolSplTransaction, solAssociatedTokenAddress, solBytes, solSplDestinationProblem, solSplToken,
  SOL_ATA_PROGRAM, SOL_SPL_MAX_FEE_LAMPORTS, SOL_TOKEN_2022_PROGRAM, SOL_TOKEN_PROGRAM, SOL_USDC_MINT, SOL_USDT_MINT,
  buildSolSplMessage, unsignedSolSplTransaction,
} from "./solana-spl";

const FROM = "4jUDa9gFRtwua6GDHhfnLRZRv7XZr1dLexxEbQ6VeR3M";
const TO = "vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg";
const BLOCKHASH = "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k";
const SOURCE = "ESkKM8wsECvkZ9qBxmH5mjs5kSnQSMsHzGiRxyrvgHx6";
const DESTINATION = "9jrTvdU2Am3UmgSAX8EKS9wwrSufkWRbZzEukDogqpQg";
const REFERENCE_MESSAGE = "AQAFCDd0OpUnizFUo4eHxQropYxFU/x6RvZXUJOZg0PBKwlQgdfRmlgko43kUcNK7ziQVDt9XU9zzwMcE144C7EjDynHwG2ekv1SBIqE1DUpkcoLKOUZLm71NgSZdtzB1K74QwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAjJclj04kifG7PRApFI4NgwtaE5na/xCEBI572Nvp+FnG+nrzvtutOj1l82qryXQxsbvkwtL24OR8pgIDRS9dYQbd9uHXZaGT2cvhRs7reawctIXtX1s3kTqM9YV+/wCpDcMIHyIb+qHZ9qk1Lv4DorA7WngltapcFv4Md3HK/+PEmud2A3ggVPF6nezqQ7RE66DtsSxvHTHG4OSoS/BS6wIEBgABBwUDBgEBBgQCBQEACgyH1hIAAAAAAAY=";
const REFERENCE_UNSIGNED = "AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAUIN3Q6lSeLMVSjh4fFCuiljEVT/HpG9ldQk5mDQ8ErCVCB19GaWCSjjeRRw0rvOJBUO31dT3PPAxwTXjgLsSMPKcfAbZ6S/VIEioTUNSmRygso5RkubvU2BJl23MHUrvhDAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACMlyWPTiSJ8bs9ECkUjg2DC1oTmdr/EIQEjnvY2+n4Wcb6evO+2606PWXzaqvJdDGxu+TC0vbg5HymAgNFL11hBt324ddloZPZy+FGzut5rBy0he1fWzeROoz1hX7/AKkNwwgfIhv6odn2qTUu/gOisDtaeCW1qlwW/gx3ccr/48Sa53YDeCBU8Xqd7OpDtETroO2xLG8dMcbg5KhL8FLrAgQGAAEHBQMGAQEGBAIFAQAKDIfWEgAAAAAABg==";

describe("official Solana stablecoins", () => {
  test("pins Circle USDC and Tether USDT mints, both with six decimals", () => {
    expect(solSplToken("USDC")).toEqual({ symbol: "USDC", mint: SOL_USDC_MINT, decimals: 6, asset: `SOL.USDC-${SOL_USDC_MINT}` });
    expect(solSplToken("USDT")).toEqual({ symbol: "USDT", mint: SOL_USDT_MINT, decimals: 6, asset: `SOL.USDT-${SOL_USDT_MINT}` });
    expect(solSplToken("PYUSD")).toBeNull();
    expect(SOL_SPL_MAX_FEE_LAMPORTS).toBe(3_000_000n);
  });

  test("derives the same associated token accounts as @solana/spl-token", () => {
    expect(solAssociatedTokenAddress(FROM, SOL_USDC_MINT)).toBe(SOURCE);
    expect(solAssociatedTokenAddress(TO, SOL_USDC_MINT)).toBe(DESTINATION);
    expect(solAssociatedTokenAddress(FROM, SOL_USDT_MINT)).not.toBe(SOURCE);
    expect(solBytes(SOURCE)).toHaveLength(32);
  });

  test("matches the official libraries' create-idempotent + TransferChecked message byte-for-byte", () => {
    const built = buildSolSplMessage({ from: FROM, to: TO, symbol: "USDC", units: 1_234_567n, recentBlockhash: BLOCKHASH });
    expect(built).toEqual({ message: expect.any(Uint8Array), source: SOURCE, destination: DESTINATION });
    expect(Buffer.from(built.message).toString("base64")).toBe(REFERENCE_MESSAGE);
    expect(unsignedSolSplTransaction({ from: FROM, to: TO, symbol: "USDC", units: 1_234_567n, recentBlockhash: BLOCKHASH })).toBe(REFERENCE_UNSIGNED);
  });

  test("signs only from the key's own pocket and refuses unsafe destinations or amounts", () => {
    const privateKey = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
    const from = base58.encode(ed25519.getPublicKey(privateKey));
    const signed = signSolSplTransfer({ privateKey, from, to: TO, symbol: "USDT", units: 1n, recentBlockhash: BLOCKHASH });
    const bytes = Uint8Array.from(atob(signed.base64), (c) => c.charCodeAt(0));
    expect(bytes[0]).toBe(1);
    expect(bytes.length).toBeGreaterThan(200);
    expect(ed25519.verify(bytes.slice(1, 65), bytes.slice(65), ed25519.getPublicKey(privateKey))).toBe(true);
    expect(base58.encode(bytes.slice(1, 65))).toBe(signed.signature);
    expect(() => signSolSplTransfer({ privateKey, from: FROM, to: TO, symbol: "USDT", units: 1n, recentBlockhash: BLOCKHASH })).toThrow("doesn't match");
    expect(() => buildSolSplMessage({ from: FROM, to: SOL_USDC_MINT, symbol: "USDC", units: 1n, recentBlockhash: BLOCKHASH })).toThrow("not a receiving wallet");
    expect(() => buildSolSplMessage({ from: FROM, to: TO, symbol: "USDC", units: 0n, recentBlockhash: BLOCKHASH })).toThrow("Invalid Solana token amount");
    expect(solSplDestinationProblem(SOL_TOKEN_PROGRAM)).not.toBeNull();
    expect(solSplDestinationProblem(SOL_ATA_PROGRAM)).not.toBeNull();
    expect(solSplDestinationProblem(SOL_TOKEN_2022_PROGRAM)).not.toBeNull();
    expect(solSplDestinationProblem(FROM, FROM)).toContain("own address");
  });

  test("only an exact finalized TransferChecked proves delivery", () => {
    const instruction = { program: "spl-token", programId: SOL_TOKEN_PROGRAM, parsed: { type: "transferChecked", info: {
      source: SOURCE, destination: DESTINATION, mint: SOL_USDC_MINT, owner: FROM, tokenAmount: { amount: "1234567", decimals: 6 },
    } } };
    // Actual getTransaction shape: no confirmationStatus anywhere. Finality is supplied by getSignatureStatuses.
    const good = { meta: { err: null }, transaction: { message: { instructions: [instruction] } } };
    expect(readSolSplTransaction(good, FROM, TO, "USDC", 1_234_567n, true)).toEqual({ confirmations: 1, success: true });
    expect(readSolSplTransaction(good, FROM, TO, "USDC", 1_234_568n, true)).toBeNull();
    expect(readSolSplTransaction(good, FROM, TO, "USDT", 1_234_567n, true)).toBeNull();
    expect(readSolSplTransaction({ ...good, meta: undefined }, FROM, TO, "USDC", 1_234_567n, true)).toBeNull();
    expect(readSolSplTransaction({ ...good, meta: { err: { InstructionError: [1, "Custom" ] } } }, FROM, TO, "USDC", 1_234_567n, true)).toEqual({ confirmations: 1, success: false });
    expect(readSolSplTransaction(good, FROM, TO, "USDC", 1_234_567n, false)).toEqual({ confirmations: 0, success: null });
  });

  test("deposit and withdrawal rows use the SOL pocket without inheriting its balance or swap route", () => {
    for (const symbol of ["USDC", "USDT"] as const) {
      const asset = findAsset(symbol)!, net = findNetwork(asset, "sol")!;
      expect(net).toMatchObject({ pocket: "SOL", seedsSends: true, token: `${symbol}_SOL` });
      expect(pocketBalanceKey(asset, net)).toBe(`${symbol}_SOL`);
      expect(depositState(net, true, { SOL: FROM }, null)).toEqual({ ok: true, address: FROM });
      expect(depositState(net, true, { SOL: FROM }, "not ready").ok).toBe(false);
      expect(withdrawCoin(symbol, "sol")).toMatchObject({ kind: "sol_spl", pocket: "SOL", decimals: 6, feeCoin: "SOL" });
      expect(withdrawalTsdAsset(withdrawCoin(symbol, "sol")!)).toBe(solSplToken(symbol)!.asset);
      expect(sideFor(symbol, "sol")).toBeNull();
      expect(rowActions(asset, net, 5)).toEqual({ deposit: true, withdraw: true, swap: null });
      expect(revokeCheck([{ coin: `${symbol}_SOL`, balance: 1 }]).stranded).toEqual([{ coin: `${symbol}_SOL`, balance: 1 }]);
    }
    expect(pocketBalanceKey(findAsset("SOL")!, findNetwork(findAsset("SOL"), "sol")!)).toBe("SOL");
  });
});
