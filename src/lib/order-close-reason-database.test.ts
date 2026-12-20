import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { filtersForQuote, makerFillOutcome } from "./order-filters";

// Disposable local database only: never write test orders to Lovable Cloud.
const url = process.env["ORDER_CLOSE_LOCAL_TEST_URL"];
if (url && url !== "postgres://nobody@127.0.0.1:55433/nobody") throw new Error("Order-close tests require the isolated local database");
const suite = url ? describe : describe.skip;
const db = url ? postgres(url, { max: 1 }) : undefined;
suite("installed order close-reason migration", () => {
  beforeAll(async () => {
    await db!.unsafe("DROP TABLE IF EXISTS public.orders; CREATE TABLE public.orders (id text primary key, amount numeric, filled numeric, status text, cancel_reason text)");
    const old = readFileSync("drizzle/migrations/0270_link_spend_access_expiry.sql", "utf8");
    await db!.unsafe(old.slice(old.indexOf("ALTER TABLE public.orders ADD CONSTRAINT orders_cancel_reason_known")));
    await db!.unsafe("INSERT INTO public.orders VALUES ('maker',14769.3064138,0,'open',NULL)");
    await expect(db!.unsafe("UPDATE public.orders SET filled=14769.306, status='cancelled', cancel_reason='below_minimum' WHERE id='maker'")).rejects.toMatchObject({ code: "23514" });
    await db!.unsafe(readFileSync("drizzle/migrations/0280_allow_below_minimum_order_close.sql", "utf8"));
  });
  afterAll(async () => { await db?.end(); });

  test("ZCU maker fill preserves the valid fill and closes only the crumb", async () => {
    const outcome = makerFillOutcome(filtersForQuote("TSD"), 0.058, 14769.3064138, 14769.306);
    expect(outcome.belowMinimum).toBe(true);
    const rows = await db!.unsafe("UPDATE public.orders SET filled=$1, status=$2, cancel_reason='below_minimum' WHERE id='maker' AND filled=0 RETURNING filled,status,cancel_reason", [14769.306, outcome.status]);
    expect(rows.length).toBe(1);
    expect(Number(rows[0]!.filled)).toBe(14769.306);
    expect(rows[0]!.status).toBe("cancelled");
  });
  test("taker and old below-minimum remainder writes are accepted", async () => {
    await db!.unsafe("INSERT INTO public.orders VALUES ('taker',15.00005,0,'open',NULL),('old-crumb',0.00005,0,'partial',NULL)");
    const rows = await db!.unsafe("UPDATE public.orders SET filled=CASE WHEN id='taker' THEN 15 ELSE 0 END,status='cancelled',cancel_reason='below_minimum' WHERE id IN ('taker','old-crumb') RETURNING id");
    expect(rows.length).toBe(2);
  });
  test("all earlier reasons and NULL remain accepted; unknown reasons remain refused", async () => {
    for (const reason of [null, "coins_left_pocket", "reapprove_needed", "approval_ended", "link_moved", "account_closed", "spend_access_ended"]) {
      const rows = await db!.unsafe("UPDATE public.orders SET cancel_reason=$1 WHERE id='maker' RETURNING id", [reason]);
      expect(rows.length).toBe(1);
    }
    await expect(db!.unsafe("UPDATE public.orders SET cancel_reason='unknown_reason' WHERE id='maker'")).rejects.toMatchObject({ code: "23514" });
  });
});