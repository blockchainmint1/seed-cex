import { describe, expect, test } from "bun:test";
import { supersededWatchRow, zcuDeposits, depositsToAlert, alchemyDeposits, esploraDeposit, isOmniCarrier, omniDeposit, omniDepositBatch, seedsLabel, watchedDeposit, type EsploraTx } from "./deposit-rules";

const ME = "TMeAddress1";

describe("deposit rules", () => {
  test("coins paid into the pocket from elsewhere are a deposit", () => {
    const tx: EsploraTx = { txid: "a", vin: [{ prevout: { scriptpubkey_address: "TOther", value: 9e8 } }], vout: [{ scriptpubkey_address: ME, value: 150000000 }, { scriptpubkey_address: "TOther", value: 1 }], status: { confirmed: true, block_time: 1795000000 } };
    expect(esploraDeposit(tx, ME, "TXC")).toEqual({ txid: "a", coin: "TXC", amount: 1.5, blockTime: new Date(1795000000 * 1000).toISOString(), from: "TOther" });
  });

  test("the pocket's own send (and its change) is not a deposit; unconfirmed waits", () => {
    const own: EsploraTx = { txid: "b", vin: [{ prevout: { scriptpubkey_address: ME, value: 5e8 } }], vout: [{ scriptpubkey_address: ME, value: 4e8 }], status: { confirmed: true } };
    expect(esploraDeposit(own, ME, "TXC")).toBeNull();
    const pending: EsploraTx = { txid: "c", vin: [], vout: [{ scriptpubkey_address: ME, value: 1e8 }], status: { confirmed: false } };
    expect(esploraDeposit(pending, ME, "TXC")).toBeNull();
  });

  test("Omni sends of TSD to the pocket count; other tokens and invalid sends don't", () => {
    expect(isOmniCarrier({ txid: "d", vout: [{ scriptpubkey: "6a146f6d6e6900000000000000270000000005f5e100", scriptpubkey_type: "op_return", value: 0 }] })).toBe(true);
    const ok = { txid: "d", valid: true, type_int: 0, sendingaddress: "TOther", referenceaddress: ME, propertyid: 39, amount: "25.00000000", blocktime: 1795000000, confirmations: 3 };
    expect(omniDeposit(ok, ME, { 39: "TSD" })?.amount).toBe(25);
    expect(omniDeposit({ ...ok, valid: false }, ME, { 39: "TSD" })).toBeNull();
    expect(omniDeposit({ ...ok, propertyid: 40 }, ME, { 39: "TSD" })).toBeNull();
    expect(omniDeposit({ ...ok, sendingaddress: ME }, ME, { 39: "TSD" })).toBeNull();
  });

  test("only listed tokens count on EVM networks — airdropped look-alikes never show", () => {
    const usdc = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
    const me = "0xAbC0000000000000000000000000000000000001";
    const list = [
      { hash: "0x1", from: "0xff", to: me.toLowerCase(), category: "erc20", rawContract: { address: usdc, value: "0x989680" }, metadata: { blockTimestamp: "2026-11-01T00:00:00Z" } },
      { hash: "0x2", from: "0xff", to: me, category: "erc20", rawContract: { address: "0xdead", value: "0x1" } },
      { hash: "0x3", from: "0xff", to: me, category: "external", value: 0.25 },
      { hash: "0x4", from: me, to: me, category: "external", value: 1 },
    ];
    const got = alchemyDeposits(list, me, { native: "ETH", tokens: { [usdc]: { symbol: "USDC", decimals: 6 } } });
    expect(got.map((d) => [d.txid, d.coin, d.amount])).toEqual([["0x1", "USDC", 10], ["0x3", "ETH", 0.25]]);
  });

  test("QA-0011: the reported 1.2 TSD receipt remains a deposit, not carrier TXC", () => {
    const txid = "cbc94327bff9b47cf19bdd3c5e70993ec98628b395db8b59b7be30c3736a6ff0";
    const got = omniDepositBatch([{ txid, valid: true, type_int: 0, sendingaddress: "Tpnv8KdDjbu5ebBwo8iZisumLJtbddD3Mk", referenceaddress: "TjUj7FphezUuTZjgtHcVK7kcSxkq4CdFFg", propertyid: 39, amount: "1.20000000", confirmations: 981, blocktime: 1795573997 }], "TjUj7FphezUuTZjgtHcVK7kcSxkq4CdFFg", { 39: "TSD" });
    expect(got.rows.map((r) => [r.txid, r.coin, r.amount])).toEqual([[txid, "TSD", 1.2]]);
    expect(got.complete).toBe(true);
  });

  test("QA-0011: an Omni lookup error must not mark historical deposits complete", () => {
    const got = omniDepositBatch([new Error("Wallet file not specified"), { txid: "confirmed", valid: true, type_int: 0, sendingaddress: "TOther", referenceaddress: ME, propertyid: 39, amount: "1.30000000", confirmations: 1 }], ME, { 39: "TSD" });
    expect(got.complete).toBe(false);
    expect(got.rows.map((r) => [r.coin, r.amount])).toEqual([["TSD", 1.3]]);
    expect(omniDepositBatch([null], ME, { 39: "TSD" }).complete).toBe(false);
  });

  test("a balance rise counts only beyond what Seeds' own swaps delivered", () => {
    expect(watchedDeposit(null, 5, 0)).toBeNull();
    expect(watchedDeposit(1, 0.5, 0)).toBeNull();
    expect(watchedDeposit(1, 3, 0)).toBe(2);
    expect(watchedDeposit(1, 3, 2)).toBeNull();
    expect(watchedDeposit(1, 3, 1.5)).toBe(0.5);
  });

  test("Seeds-made transactions are labelled", () => {
    expect(seedsLabel("ABC", { abc: "Seeds swap" })).toBe("Seeds swap");
    expect(seedsLabel("def", { abc: "Seeds swap" })).toBeNull();
  });
});

import { lookalikeOf, shortAddr } from "./deposit-rules";

describe("lookalike senders (QA-0012)", () => {
  const sent = ["0x8197050e2821d6E3660E3F52A43F088ea19B530c"];
  test("same start and end but a different address is flagged", () => {
    expect(lookalikeOf("0x8197c46695c33577bff563d8d66ed421ed3b530c", sent)).toBe(sent[0]);
  });
  test("the real address itself, any case, is not flagged", () => {
    expect(lookalikeOf("0x8197050e2821d6e3660e3f52a43f088ea19b530c", sent)).toBeNull();
  });
  test("an unrelated sender is not flagged", () => {
    expect(lookalikeOf("0x1234c46695c33577bff563d8d66ed421ed3b9999", sent)).toBeNull();
  });
});

describe("shortAddr (AP2)", () => {
  test("keeps only first 6 and last 4", () => {
    expect(shortAddr("0x8197c46695c33577bff563d8d66ed421ed3b530c")).toBe("0x8197…530c");
  });
});

describe("deposit Telegram alerts (QA 4650402c)", () => {
  const now = Date.parse("2026-12-06T12:00:00Z");
  const row = (o: Partial<{ network: string; coin: string; amount: number | string; from_seeds: string | null; block_time: string | null; source: string }>) =>
    ({ network: "txc", coin: "TXC", amount: 1, from_seeds: null, block_time: "2026-12-06T11:00:00Z", source: "chain", ...o });
  test("a fresh mining deposit to an already-synced pocket alerts", () => {
    expect(depositsToAlert([row({})], { txc: true }, now)).toHaveLength(1);
    expect(depositsToAlert([row({ network: "isk" })], { isk: true }, now)).toHaveLength(1);
  });
  test("history backfill, Seeds' own payouts and old rows stay quiet", () => {
    expect(depositsToAlert([row({})], {}, now)).toHaveLength(0);
    expect(depositsToAlert([row({ from_seeds: "Swap payout" })], { txc: true }, now)).toHaveLength(0);
    expect(depositsToAlert([row({ block_time: "2026-12-04T11:00:00Z" })], { txc: true }, now)).toHaveLength(0);
  });
  test("the six tiny USDC receipts in Bobby's screenshot stay recorded but never alert", () => {
    const receipts = Array.from({ length: 6 }, () => row({ network: "base", coin: "USDC", amount: "0.000012" }));
    expect(depositsToAlert(receipts, { base: true }, now)).toEqual([]);
    expect(receipts).toHaveLength(6);
  });
  test("stablecoins under ten cents stay quiet, ten cents and larger still alert", () => {
    for (const coin of ["USDC", "USDT", "TSD"]) {
      expect(depositsToAlert([row({ coin, amount: 0.09999 })], { txc: true }, now)).toHaveLength(0);
      expect(depositsToAlert([row({ coin, amount: 0.1 })], { txc: true }, now)).toHaveLength(1);
      expect(depositsToAlert([row({ coin, amount: 10 })], { txc: true }, now)).toHaveLength(1);
    }
  });
  test("tiny native coin and mining receipts keep their alerts", () => {
    for (const coin of ["BTC", "ETH", "TXC", "ISK", "ZCU"]) {
      expect(depositsToAlert([row({ coin, amount: 0.000012 })], { txc: true }, now)).toHaveLength(1);
    }
  });
  test("a mixed batch alerts only its normal receipt", () => {
    const normal = row({ coin: "USDC", amount: 5 });
    expect(depositsToAlert([row({ coin: "USDC", amount: 0.000012 }), normal], { txc: true }, now)).toEqual([normal]);
  });
});

describe("ZCU deposit history (QA-0147)", () => {
  const me = "0x328644dfAc38768A1018F2BB8A38E7c062456f01";
  const h = (c: string) => `0x${c.repeat(64)}`;
  const incoming = { hash: h("a"), from: "0xd6fa7e0000000000000000000000000000000001", to: me.toLowerCase(), value: "135126619418130330000", status: 1, timestamp: 1797822960 };
  test("a deposit spent again right after is still listed, with its real transaction", () => {
    const sold = { hash: h("b"), from: me.toLowerCase(), to: "0x5b140ec374f5d4b598be43a20dfa29efca1bdcd0", value: "100000000000000000000", status: 1, timestamp: 1797824880 };
    const out = zcuDeposits([sold, incoming], me);
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({ txid: h("a"), coin: "ZCU", amount: 135.12661941813033, blockTime: new Date(1797822960 * 1000).toISOString(), from: incoming.from });
  });
  test("failed, empty, self-sent and malformed transactions are never deposits", () => {
    expect(zcuDeposits([{ ...incoming, status: 0 }], me)).toHaveLength(0);
    expect(zcuDeposits([{ ...incoming, value: "0" }], me)).toHaveLength(0);
    expect(zcuDeposits([{ ...incoming, from: me }], me)).toHaveLength(0);
    expect(zcuDeposits([{ ...incoming, to: "0x0000000000000000000000000000000000000001" }], me)).toHaveLength(0);
    expect(zcuDeposits([{ ...incoming, value: "1e18" }], me)).toHaveLength(0);
    expect(zcuDeposits([{ ...incoming, hash: "nope" }], me)).toHaveLength(0);
  });
  test("old balance-watch rows give way only on networks read from chain history", () => {
    expect(supersededWatchRow({ network: "zcu", txid: "watch:ZCU:zcu:2026-12-20T03:00:44.184Z" })).toBe(true);
    expect(supersededWatchRow({ network: "zcu", txid: h("a") })).toBe(false);
    expect(supersededWatchRow({ network: "btc", txid: "watch:BTC:btc:2026-12-22T00:03:52.716Z" })).toBe(false);
  });
});

// SEEDS-001: the balance watcher subtracts two balances; ten cents must not fall under the line.
import { balanceRise, quietDepositDust as quiet, STABLE_DEPOSIT_ALERT_MIN as MIN } from "./deposit-rules";
describe("ten-cent balance rise (SEEDS-001)", () => {
  test("floating-point subtraction alone would silence an exact ten-cent deposit", () => {
    expect(10.1 - 10 < MIN).toBe(true);
  });
  for (const coin of ["USDC", "USDT", "TSD"]) {
    test(`${coin}: exactly ten cents alerts, one step below stays quiet, one step above alerts`, () => {
      for (const prior of [0, 10, 0.3, 1234.56, 99999.9]) {
        expect(quiet(coin, balanceRise(prior, prior + 0.1))).toBe(false);
        expect(quiet(coin, balanceRise(prior, prior + 0.09999999))).toBe(true);
        expect(quiet(coin, balanceRise(prior, prior + 0.10000001))).toBe(false);
      }
      expect(balanceRise(10, 10.1)).toBe(0.1);
    });
  }
  test("other coins are never silenced by the stablecoin line", () => {
    expect(quiet("BTC", balanceRise(1, 1.00001))).toBe(false);
  });
});
