import { describe, expect, test } from "bun:test";
import { DEPOSIT_ASSETS, findAsset, findNetwork } from "./deposit-options";
import { rowActions } from "./row-actions";

const at = (symbol: string, netId: string) => {
  const asset = findAsset(symbol);
  const net = findNetwork(asset, netId);
  if (!asset || !net) throw new Error(`Unknown row ${symbol}/${netId}`);
  return { asset, net };
};

describe("balances row actions", () => {
  test("Zcash offers nothing: it can't be deposited (one-way) or sent (no signer)", () => {
    const { asset, net } = at("ZEC", "zec");
    expect(rowActions(asset, net, 5)).toEqual({ deposit: false, withdraw: false, swap: null });
  });

  test("Monero can be deposited and withdrawn but never swapped", () => {
    const { asset, net } = at("XMR", "xmr");
    const a = rowActions(asset, net, 0);
    expect(a.deposit).toBe(true);
    expect(a.withdraw).toBe(true);
    expect(a.swap).toBeNull();
  });

  test("a coin with a real pool keeps all three actions", () => {
    const { asset, net } = at("BTC", "btc");
    expect(rowActions(asset, net, 0)).toEqual({ deposit: true, withdraw: true, swap: { from: "TSD", to: "BTC" } });
  });

  test("TSD can be moved but has no swap pair of its own", () => {
    const { asset, net } = at("TSD", "txc-omni");
    const a = rowActions(asset, net, 100);
    expect(a.deposit).toBe(true);
    expect(a.withdraw).toBe(true);
    expect(a.swap).toBeNull();
  });

  test("no row is offered a withdraw its own screen can't complete", () => {
    for (const asset of DEPOSIT_ASSETS)
      for (const net of asset.networks) {
        const a = rowActions(asset, net, 1);
        if (a.withdraw) expect(a.withdraw, `${asset.symbol}/${net.id}`).toBe(true);
      }
  });

  test("every row's deposit link is one the deposit screen won't refuse outright", () => {
    const closed = DEPOSIT_ASSETS.flatMap((asset) =>
      asset.networks.filter((net) => !rowActions(asset, net, 0).deposit).map((net) => `${asset.symbol}/${net.id}`),
    );
    expect(closed).toEqual(["ZEC/zec"]);
  });
});
