import { describe, expect, test } from "bun:test";
import { getLeg } from "./chains";
import { TRACKED } from "./cmc.server";
import { P2P_ASSET_IDS, P2P_ASSETS } from "./p2p-config";

describe("ISK and ZCU on the P2P marketplace", () => {
  test("ISK is a coin sellers and buyers can choose, paid from the native ISK pocket", () => {
    expect(P2P_ASSET_IDS).toContain("ISK");
    expect(P2P_ASSETS.ISK).toMatchObject({ leg: "isk", name: "Iskandercoin" });
    expect(getLeg(P2P_ASSETS.ISK.leg)).toMatchObject({ id: "isk", symbol: "ISK", kind: "utxo", chain: "isk" });
  });

  test("ZCU is a coin sellers and buyers can choose, paid natively on ZeroChill", () => {
    expect(P2P_ASSET_IDS).toContain("ZCU");
    expect(P2P_ASSETS.ZCU).toMatchObject({ leg: "zcu", name: "ZeroChill" });
    expect(getLeg(P2P_ASSETS.ZCU.leg)).toMatchObject({ id: "zcu", symbol: "ZCU", kind: "evm", evmChains: ["zcu"], native: true });
  });
});

describe("Monero on the P2P marketplace", () => {
  test("XMR is a coin sellers and buyers can choose", () => {
    expect(P2P_ASSET_IDS).toContain("XMR");
    expect(P2P_ASSETS.XMR.name).toBe("Monero");
  });

  test("an XMR trade settles as native Monero from the XMR pocket", () => {
    expect(P2P_ASSETS.XMR.leg).toBe("xmr");
    expect(getLeg(P2P_ASSETS.XMR.leg)).toMatchObject({ id: "xmr", symbol: "XMR", kind: "xmr" });
  });

  test("market-priced XMR ads have a reference price feed", () => {
    expect(TRACKED).toContain("XMR");
  });
});
