import { describe, expect, test } from "bun:test";
import { offeredAddress, outsideDeliveryProblem, p2pReturnPath, parseDeliverSearch } from "./p2p-deliver";
import { safeReturnPath } from "./return-path";

const ADDR = "TtPq1FmqHKduk2qDtk67v62KT1itPfjvQo";
const OFFER = "3f2b8c1e-9a4d-4c7b-8e21-5d6f7a8b9c0d";

describe("link parts", () => {
  test("keeps a well-formed offer, address and known app", () => {
    expect(parseDeliverSearch({ offer: OFFER, to: ADDR, app: "cann" })).toEqual({ offer: OFFER, to: ADDR, app: "cann" });
  });
  test("drops anything malformed or unknown", () => {
    expect(parseDeliverSearch({ offer: "1 or 1=1", to: "0xabc", app: "evil<script>" })).toEqual({});
    expect(parseDeliverSearch({ to: `${ADDR} `, app: "__proto__" })).toEqual({});
    expect(parseDeliverSearch({ to: 5, offer: null })).toEqual({});
  });
  test("any app may name itself with a short plain key, and nothing else is kept", () => {
    expect(parseDeliverSearch({ app: "cann" }).app).toBe("cann");
    expect(parseDeliverSearch({ app: "my-wallet-2" }).app).toBe("my-wallet-2");
    for (const bad of ["Someone", "a", "-lead", "has space", "x".repeat(21), "a_b", "<b>", "é-app", 7, null])
      expect(parseDeliverSearch({ app: bad }).app).toBeUndefined();
  });
});

describe("which ads may be offered the address", () => {
  test("only TSD, only when buying from a sell ad", () => {
    expect(offeredAddress({ side: "sell", asset: "TSD" }, ADDR)).toBe(ADDR);
    expect(offeredAddress({ side: "buy", asset: "TSD" }, ADDR)).toBeNull();
    expect(offeredAddress({ side: "sell", asset: "TXC" }, ADDR)).toBeNull();
    expect(offeredAddress({ side: "sell", asset: "USDC" }, ADDR)).toBeNull();
    expect(offeredAddress({ side: "sell", asset: "TSD" }, undefined)).toBeNull();
  });
});

describe("server rule at trade open", () => {
  const ok = { buyAd: false, asset: "TSD", to: ADDR, validForCoin: true, sellerAddress: "TsellerPocketAddress1111111111111", confirmed: true };
  test("a confirmed, valid outside TSD address on a sell ad is allowed", () => {
    expect(outsideDeliveryProblem(ok)).toBeNull();
    expect(outsideDeliveryProblem({ ...ok, sellerAddress: null })).toBeNull();
  });
  test("refused when the buyer has not confirmed the address", () => {
    expect(outsideDeliveryProblem({ ...ok, confirmed: false })).toMatch(/Confirm that the outside delivery address belongs to you/);
  });
  test("refused when answering a buy ad", () => {
    expect(outsideDeliveryProblem({ ...ok, buyAd: true })).toMatch(/buying from a seller/);
  });
  test("refused for every coin but TSD", () => {
    for (const asset of ["TXC", "ISK", "ZCU", "BTC", "USDC", "USDT", "XMR"]) expect(outsideDeliveryProblem({ ...ok, asset })).toMatch(/Only TSD/);
  });
  test("refused before anyone pays when the address is not valid for the coin", () => {
    expect(outsideDeliveryProblem({ ...ok, validForCoin: false })).toMatch(/valid TSD address/);
  });
  test("refused when the address is the seller's own pocket", () => {
    expect(outsideDeliveryProblem({ ...ok, sellerAddress: ADDR })).toMatch(/belongs to the seller/);
  });
});

describe("sign-in return path", () => {
  test("carries asset, offer, address and app, and passes the same-site check", () => {
    const p = p2pReturnPath({ asset: "TSD", offer: OFFER, to: ADDR, app: "cann" });
    expect(p).toBe(`/p2p?asset=TSD&offer=${OFFER}&to=${ADDR}&app=cann`);
    expect(safeReturnPath(p)).toBe(p);
  });
  test("leaves out bad parts", () => {
    expect(p2pReturnPath({ to: "//evil.example", app: "x", offer: "nope" })).toBe("/p2p");
  });
});
