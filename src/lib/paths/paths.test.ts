import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { PATHS, PATH_BY_KEY, PATH_GROUPS, pathChangeProblem, type PathKey } from "./registry";
import { applyPathStates, pathOpen, pathOpenTo, pathStage, pathState, withPathStates } from "./state";
import { everyPath } from "./use-states.test";

describe("launch paths: the list", () => {
  test("every path has a name, a place to test it, at least one test step and a known group", () => {
    expect(new Set(PATHS.map((p) => p.key)).size).toBe(PATHS.length);
    for (const p of PATHS) {
      expect(p.key).toMatch(/^[a-z0-9_]{2,40}$/);
      expect(p.name.length).toBeGreaterThan(5);
      expect(p.where.length).toBeGreaterThan(3);
      expect(p.test.length).toBeGreaterThan(0);
      expect(PATH_GROUPS).toContain(p.group);
      // A path that can't tell testers apart must never default to the tester stage.
      if (!p.testerStage) expect(p.defaultState).not.toBe("testers");
    }
  });
  test("as shipped, nothing is wider than production was on Dec 25 2026", () => {
    const open = PATHS.filter((p) => p.defaultState === "open").map((p) => p.key).sort();
    expect(open).toEqual(["bridge_lifi", "ed_sends", "tsd_direct", "withdraw"]);
    const off = PATHS.filter((p) => p.defaultState === "off").map((p) => p.key).sort();
    expect(off).toEqual(["btc_market", "p2p_mirror", "tsd_compound", "wrapped_sell"]);
  });
});

describe("launch paths: the switch", () => {
  test("with no saved switches every path answers with its default", () => {
    applyPathStates({});
    for (const p of PATHS) expect(pathState(p.key)).toBe(p.defaultState);
  });
  test("off refuses everyone, early access admits testers only, open admits everyone", () => {
    for (const p of PATHS.filter((x) => x.testerStage)) {
      withPathStates({ [p.key]: "off" } as never, () => { expect(pathOpenTo(p.key, true)).toBe(false); expect(pathOpenTo(p.key, false)).toBe(false); });
      withPathStates({ [p.key]: "testers" } as never, () => { expect(pathOpenTo(p.key, true)).toBe(true); expect(pathOpenTo(p.key, false)).toBe(false); expect(pathOpen(p.key)).toBe(false); });
      withPathStates({ [p.key]: "open" } as never, () => { expect(pathOpenTo(p.key, false)).toBe(true); expect(pathOpen(p.key)).toBe(true); });
    }
  });
  test("a saved value that isn't a state, or a key that isn't a path, is ignored", () => {
    applyPathStates({ monero: "everyone", nonsense: "open", relay: "open" });
    expect(pathState("monero")).toBe(PATH_BY_KEY.monero.defaultState);
    expect(pathState("relay")).toBe("open");
    applyPathStates(null);
    expect(pathState("relay")).toBe(PATH_BY_KEY.relay.defaultState);
  });
  test("a path with no early-access stage treats a saved 'testers' as off", () => {
    applyPathStates({ btc_market: "testers", p2p_mirror: "testers" });
    expect(pathState("btc_market")).toBe("off");
    expect(pathState("p2p_mirror")).toBe("off");
    applyPathStates({});
    expect(everyPath("testers").btc_market).toBe("off");
  });
  test("the three-stage rule files read off as 'review'", () => {
    withPathStates({ monero: "off" }, () => expect(pathStage("monero")).toBe("review"));
    withPathStates({ monero: "testers" }, () => expect(pathStage("monero")).toBe("testers"));
    withPathStates({ monero: "open" }, () => expect(pathStage("monero")).toBe("open"));
  });
  test("a save is refused for an unknown path, an unknown state, or early access where there is no such stage", () => {
    expect(pathChangeProblem({ key: "relay", state: "testers", notes: "" })).toBeNull();
    expect(pathChangeProblem({ key: "nope", state: "open", notes: "" })).toMatch(/isn't on the list/);
    expect(pathChangeProblem({ key: "relay", state: "everyone", notes: "" })).toMatch(/Pick/);
    expect(pathChangeProblem({ key: "btc_market", state: "testers", notes: "" })).toMatch(/no early-access stage/);
    expect(pathChangeProblem({ key: "relay", state: "open", notes: "x".repeat(4001) })).toMatch(/4,000/);
  });
});

describe("launch paths: wiring", () => {
  const src = (f: string) => readFileSync(f, "utf8");
  test("every path key is read by at least one gate in the app", () => {
    const files = ["src/lib/wrapped-route/chain-rules.ts", "src/lib/wrapped-route/sell-rules.ts", "src/lib/xchain/send-rules.ts", "src/lib/xchain/tsd-route.ts", "src/lib/relay/relay.server.ts",
      "src/lib/two-step/rules.ts", "src/lib/dex/swap-rules.ts", "src/lib/hype-chain/rules.ts", "src/lib/approval-pin/rules.ts", "src/lib/tokens/launch-rules.ts", "src/lib/withdraw/rules.ts",
      "src/lib/monero/rules.ts", "src/lib/pockets/tron-usdt.ts", "src/lib/pockets/ed-send-rules.ts", "src/lib/btc/p2p-btc.ts", "src/lib/chains.ts", "src/lib/p2p-mirror.ts", "src/lib/evm-bridge/rules.ts", "src/lib/billing/plans.ts"];
    const all = files.map(src).join("\n");
    const unread = PATHS.map((p) => p.key).filter((k: PathKey) => !all.includes(`"${k}"`));
    expect(unread).toEqual([]);
  });
  test("the switches are refreshed before every request and saved only through the admin-checked database function", () => {
    expect(src("src/start.ts")).toContain("requestMiddleware: [errorMiddleware, bodyCapMiddleware, csrfMiddleware, pathsMiddleware]");
    const fns = src("src/lib/paths/paths.functions.ts");
    expect(fns.match(/requireAdmin\(context as never\)/g)?.length).toBe(2);
    const sql = src("drizzle/migrations/0286_launch_paths.sql");
    expect(sql).toContain("role = 'admin'");
    expect(sql).toContain("REVOKE ALL ON public.launch_paths FROM PUBLIC, anon, authenticated");
    expect(sql).toContain("launch path history is append-only");
  });
});
