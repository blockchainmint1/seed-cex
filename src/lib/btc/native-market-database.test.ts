import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { hexToBytes } from "@noble/hashes/utils.js";
import { btcAddressFromPubkey, buildAndSignBtcTransfer } from "./tx.server";
import { btcWithdrawalEvidence } from "./withdraw-recovery.server";
import { btcSignedEvidence } from "./payment.server";

// Never run against Cloud or member records. This has a separate disposable database.
const url = process.env["BTC_LOCAL_TEST_URL"];
if (url && url !== "postgres://nobody@127.0.0.1:55432/btctest") throw new Error("Native Bitcoin tests require the disposable database");
const suite = url ? describe : describe.skip;
const db = url ? postgres(url, { max: 1 }) : null;
const competing = url ? postgres(url, { max: 1 }) : null;
const key = "00".repeat(31) + "01";
const from = btcAddressFromPubkey(secp256k1.getPublicKey(hexToBytes(key), true));
function payment(prev: string, amount = 0.001) {
 return buildAndSignBtcTransfer({ privateKeyHex: key, fromAddress: from, toAddress: from, amount, utxos: [{txid: prev.repeat(32), vout: 0, amount: 0.003}], feeRate: 2 });
}

suite("native Bitcoin market guards from the installed migrations", () => {
  beforeAll(async () => {
    await db!.unsafe(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;
      DO $$ BEGIN
       IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
       IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
       IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
      END $$;
      CREATE TYPE public.escrow_leg AS ENUM ('tsd','wbtc','weth','wltc');
      CREATE TABLE public.orders(id uuid PRIMARY KEY,pair text,side text,price numeric,amount numeric,filled numeric DEFAULT 0,status text,created_at timestamptz DEFAULT now());
      CREATE TABLE public.trades(id uuid PRIMARY KEY,pair text,maker_order_id uuid,taker_order_id uuid,status text,price numeric,amount numeric,created_at timestamptz DEFAULT now(),first_sent_at timestamptz);
      CREATE TABLE public.escrows(trade_id uuid,leg public.escrow_leg,sent_network text,release_txid text,sent_raw text);
      CREATE TABLE public.swap_payment_evidence(network text,txid text,raw text);
      CREATE TABLE public.order_requests(pair text);
      CREATE TABLE public.pocket_withdrawals(id uuid PRIMARY KEY,coin text,chain text,status text,txid text);
      CREATE TABLE public.wrap_orders(base_symbol text);
      CREATE TABLE public.send_approvals(leg text);
      INSERT INTO public.orders(id,pair,side,price,amount,status) VALUES('11111111-1111-4111-8111-111111111111','BTC_TSD','buy',43950,0.001,'open');
      INSERT INTO public.trades(id,pair,status,price,amount,first_sent_at) VALUES('22222222-2222-4222-8222-222222222222','BTC_TSD','settled',999999,40,now());`);
    await db!.unsafe(readFileSync("drizzle/migrations/0103_native_withdrawal_expiry_evidence.sql", "utf8"));
    await db!.unsafe(readFileSync("drizzle/migrations/0120_tron_usdt_withdrawal_evidence.sql", "utf8"));
    await db!.unsafe(readFileSync("drizzle/migrations/0248_native_bitcoin_exchange_model.sql", "utf8"));
    await db!.unsafe(readFileSync("drizzle/migrations/0249_retired_wrap_requests_and_native_book.sql", "utf8"));
    await db!.unsafe(readFileSync("drizzle/migrations/0250_bitcoin_signed_input_fence.sql", "utf8"));
    await db!.unsafe(readFileSync("drizzle/migrations/0251_bitcoin_proof_input_validation.sql", "utf8"));
    await db!.unsafe(readFileSync("drizzle/migrations/0252_bitcoin_trade_history_identity.sql", "utf8"));
  });
  afterAll(async () => { if (db) await db.end(); if (competing) await competing.end(); });
  test("legacy order stays untouched, cannot fill or be re-labelled, but can be cancelled", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const rows = await db!`select status,filled,settlement_model from orders where id=${id}`;
    expect(rows[0]).toMatchObject({ status: "open", filled: "0", settlement_model: "legacy" });
    await expect(db!`update orders set filled=0.001 where id=${id}`).rejects.toThrow(/Legacy Bitcoin/);
    await expect(db!`update orders set settlement_model='native_btc' where id=${id}`).rejects.toThrow(/immutable/);
    await db!`update orders set status='cancelled' where id=${id}`;
    expect((await db!`select filled from orders where id=${id}`)[0]?.filled).toBe("0");
  });
  test("new legacy Bitcoin and Ether orders are refused", async () => {
    for (const pair of ["BTC_TSD", "ETH_TSD"])
      await expect(db!`insert into orders(id,pair,side,price,amount,status) values(${crypto.randomUUID()},${pair},'sell',10,1,'open')`).rejects.toThrow();
  });
  test("only two native Bitcoin orders can form a Bitcoin trade", async () => {
    const maker = crypto.randomUUID(), taker = crypto.randomUUID(), trade = crypto.randomUUID();
    for (const id of [maker, taker]) await db!`insert into orders(id,pair,side,price,amount,status,settlement_model) values(${id},'BTC_TSD','sell',10,1,'open','native_btc')`;
    await expect(db!`insert into trades(id,pair,maker_order_id,taker_order_id) values(${crypto.randomUUID()},'BTC_TSD','11111111-1111-4111-8111-111111111111',${taker})`).rejects.toThrow(/Both Bitcoin orders/);
    await db!`insert into trades(id,pair,maker_order_id,taker_order_id) values(${trade},'BTC_TSD',${maker},${taker})`;
    expect((await db!`select settlement_model from trades where id=${trade}`)[0]?.settlement_model).toBe("native_btc");
    await expect(db!`update trades set settlement_model='legacy' where id=${trade}`).rejects.toThrow(/immutable/);
    await db!`insert into escrows(trade_id,leg) values(${trade},'btc')`;
    expect((await db!`select leg::text from escrows where trade_id=${trade}`)[0]?.leg).toBe("btc");
    for (const leg of ["wbtc", "weth", "wltc"])
      await expect(db!`insert into escrows(trade_id,leg) values(${trade},${leg})`).rejects.toThrow(/retired/);
    await expect(db!`insert into escrows(trade_id,leg) values(${crypto.randomUUID()},'btc')`).rejects.toThrow(/requires/);
  });
  test("retired wraps cannot create an order or a send approval", async () => {
    for (const coin of ["BTC", "ETH", "LTC"]) await expect(db!`insert into wrap_orders(base_symbol) values(${coin})`).rejects.toThrow(/retired/);
    for (const leg of ["wbtc", "weth", "wltc"]) await expect(db!`insert into send_approvals(leg) values(${leg})`).rejects.toThrow(/retired/);
    await db!`insert into send_approvals(leg) values('btc')`;
  });
  test("two connections cannot reserve the same Bitcoin input for different signed payments", async () => {
    const a = payment("21"), b = payment("21", 0.0012);
    const pa = btcSignedEvidence(a.hex), pb = btcSignedEvidence(b.hex);
    const results = await Promise.allSettled([
      db!`select record_btc_signed_inputs(${pa.txid},${a.hex},${db!.json(pa.inputs)})`,
      competing!`select record_btc_signed_inputs(${pb.txid},${b.hex},${competing!.json(pb.inputs)})`,
    ]);
    expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    expect(results.filter(r=>r.status==="rejected")).toHaveLength(1);
    expect((await db!`select count(*)::int as n from btc_signed_inputs where prev_txid=${"21".repeat(32)}`)[0]?.n).toBe(1);
  });
  test("same bytes replay, but false input evidence and changes to saved proof are refused", async () => {
    const a = payment("31"), proof = btcSignedEvidence(a.hex);
    for (let i=0;i<2;i++) expect((await db!`select record_btc_signed_inputs(${proof.txid},${a.hex},${db!.json(proof.inputs)}) as ok`)[0]?.ok).toBe(true);
    await expect(db!`select record_btc_signed_inputs(${proof.txid},${a.hex},${db!.json([{txid:"41".repeat(32),vout:0}])})`).rejects.toThrow(/does not match/);
    await expect(db!`delete from btc_signed_inputs where txid=${proof.txid}`).rejects.toThrow(/append-only/);
    await expect(db!`truncate btc_signed_transactions cascade`).rejects.toThrow(/append-only/);
  });
  test("a payment can use an unrelated fresh input even when another payment is pending", async () => {
    const a = payment("51"), proof = btcSignedEvidence(a.hex);
    expect((await db!`select record_btc_signed_inputs(${proof.txid},${a.hex},${db!.json(proof.inputs)}) as ok`)[0]?.ok).toBe(true);
  });
  test("old request identities cannot be upgraded behind an approval", async () => {
    await db!`insert into order_requests(pair) values('BTC_TSD')`;
    await expect(db!`update order_requests set settlement_model='native_btc'`).rejects.toThrow(/immutable/);
  });
  test("native summary excludes old wrapped history, signed-only matches and cancelled prints", async () => {
    const maker=crypto.randomUUID(),taker=crypto.randomUUID();
    for(const id of [maker,taker]) await db!`insert into orders(id,pair,side,price,amount,status,settlement_model) values(${id},'BTC_TSD','sell',200,1,'open','native_btc')`;
    for(const [status,price,sent] of [["settled",200,true],["matched",999,false],["refunded",777,true]] as const)
      await db!`insert into trades(id,pair,maker_order_id,taker_order_id,status,price,amount,first_sent_at) values(${crypto.randomUUID()},'BTC_TSD',${maker},${taker},${status},${price},0.01,${sent?new Date():null})`;
    const result=(await db!`select * from cmc_market_snapshot() where pair='BTC_TSD'`)[0];
    expect(Number(result?.last_price)).toBe(200);
    expect(Number(result?.base_volume)).toBe(0.01);
    expect(Number(result?.quote_volume)).toBe(2);
  });

  test("Bitcoin recorder passes the installed withdrawal trigger; evidence cannot be replaced", async () => {
    const id=crypto.randomUUID(),signed=payment("61");
    await db!`insert into pocket_withdrawals(id,coin,chain,status) values(${id},'BTC','btc','signing')`;
    await expect(db!`update pocket_withdrawals set txid=${signed.txid},send_meta=${db!.json({btc_raw:signed.hex})} where id=${id}`).rejects.toThrow(/Expiry evidence/);
    await db!`update pocket_withdrawals set txid=${signed.txid},send_meta=${db!.json(btcWithdrawalEvidence(signed.hex))} where id=${id}`;
    const row=(await db!`select txid,send_meta from pocket_withdrawals where id=${id}`)[0];
    expect(row?.txid).toBe(signed.txid);expect(row?.send_meta).toEqual(btcWithdrawalEvidence(signed.hex));
    await expect(db!`update pocket_withdrawals set send_meta=${db!.json(btcWithdrawalEvidence("00"))} where id=${id}`).rejects.toThrow(/cannot change/);
  });

});
