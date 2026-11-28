import { describe, expect, test } from "bun:test";
import { getLeg } from "./chains";
import { TRACKED } from "./cmc.server";
import { P2P_ASSET_IDS, P2P_ASSETS } from "./p2p-config";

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
