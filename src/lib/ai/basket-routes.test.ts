import { describe, expect, test } from "bun:test";
import { basketRouteKind, linkedOutcome } from "./basket-routes";

describe("basket route kind", () => {
  test("TXC/ISK/ZCU use the wrapped route", () => { for (const c of ["TXC", "ISK", "ZCU"]) expect(basketRouteKind(c, false)).toBe("wrapped"); });
  test("pool-priced coins use a pool swap", () => expect(basketRouteKind("POOL:eth:0xabc:0xdef", false)).toBe("pool"));
  test("THORChain coins keep the TSD route", () => expect(basketRouteKind("BTC.BTC", true)).toBe("tsd_route"));
  test("anything else has no route", () => expect(basketRouteKind("BTC.BTC", false)).toBeNull());
});

describe("linked swap outcome", () => {
  test("only done counts as done", () => { expect(linkedOutcome("pool", "done")).toBe("done"); expect(linkedOutcome("wrapped", "done")).toBe("done"); });
  test("stopped-partway counts as failed", () => { expect(linkedOutcome("wrapped", "kept_mid")).toBe("failed"); expect(linkedOutcome("pool", "kept_usdc")).toBe("failed"); });
  test("in-progress stays running", () => { expect(linkedOutcome("wrapped", "unwrapping")).toBe("running"); expect(linkedOutcome("pool", "approved")).toBe("running"); });
});
