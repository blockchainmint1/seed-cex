import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { TsdHoldRoute } from "@/lib/xchain/tsd-holds";

const emptyResult = { data: [], error: null };
const query: Record<string, unknown> = {};
for (const method of ["select", "eq", "in", "or", "not", "is", "gt", "order", "limit"])
  query[method] = () => query;
query.then = (
  resolve: (value: typeof emptyResult) => unknown,
  reject: (reason: unknown) => unknown,
) => Promise.resolve(emptyResult).then(resolve, reject);

let routes: TsdHoldRoute[] = [];
let holdError: Error | null = null;
let balances: Array<{ network: string | null; balance: number }> | null = null;

mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: () => query },
}));
mock.module("@/lib/pocket-send/pocket.server", () => ({
  pocketLegBalancesByNetwork: async () => balances,
}));
mock.module("@/lib/xchain/tsd-holds.server", () => ({
  loadTsdCoinHolds: async () => {
    if (holdError) throw holdError;
    return routes;
  },
}));

const { pocketSpendProblem } = await import("@/lib/set-asides.server");
const heldRoute: TsdHoldRoute = {
  id: "route",
  direction: "buy",
  coin: "BTC",
  coin_asset: "BTC.BTC",
  stage: "bridging",
  amount_in: 350,
  shown_usdc: 350,
  usdc_amount: 350,
  tsd_txid: "signed",
  usdc_txid: null,
  swap_send_id: null,
  input_final_at: "confirmed",
  usdc_final_at: null,
  child_final_at: null,
  bridge_out_txid: "payout",
  fee_eth_hold: 0,
  fee_txc_hold: 0,
};

describe("SH1 pocketSpendProblem composition", () => {
  beforeEach(() => {
    routes = [heldRoute];
    holdError = null;
    balances = null;
  });

  for (const network of [null, undefined])
    test(`unspecified network (${String(network)}) refuses an unreadable held balance`, async () => {
      expect(await pocketSpendProblem("member", "usdc", 1, { address: "pocket", network })).toMatch(
        /Could not check the coins promised/,
      );
    });

  test("the excluded route, unrelated holds and the zero-hold case keep their prior result", async () => {
    expect(
      await pocketSpendProblem(
        "member",
        "usdc",
        1,
        { address: "pocket", network: null },
        { exceptTsdRouteId: "route" },
      ),
    ).toBeNull();
    routes = [];
    expect(
      await pocketSpendProblem("member", "usdc", 1, { address: "pocket", network: null }),
    ).toBeNull();
  });

  test("a partial network answer cannot lend its balance to an unreadable held network", async () => {
    balances = [{ network: "base", balance: 1000 }];
    expect(
      await pocketSpendProblem("member", "usdc", 1, { address: "pocket", network: null }),
    ).toMatch(/Could not check the coins promised/);
  });

  test("readable balances retain the normal exact-network check", async () => {
    balances = [{ network: "ethereum", balance: 1000 }];
    expect(
      await pocketSpendProblem("member", "usdc", 650, { address: "pocket", network: "ethereum" }),
    ).toBeNull();
    expect(
      await pocketSpendProblem("member", "usdc", 651, { address: "pocket", network: "ethereum" }),
    ).toMatch(/promised/);
  });

  test("a hold-loading failure propagates instead of allowing the spend", async () => {
    holdError = new Error("holds unreadable");
    await expect(
      pocketSpendProblem("member", "usdc", 1, { address: "pocket", network: null }),
    ).rejects.toThrow("holds unreadable");
  });
});
