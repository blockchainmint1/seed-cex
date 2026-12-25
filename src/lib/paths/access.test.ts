import { describe, expect, test } from "bun:test";

/** The real access.server.ts against the in-memory data API. Synthetic accounts only. */
const run = (body: string) => Bun.spawnSync(["bun", "-e", `
  import { mock } from "bun:test";
  const { fakeDb, fakeClient } = await import("./src/lib/testing/fake-data-api.ts");
  const db = fakeDb({ user_roles: [
    { user_id: "admin-1", role: "admin" }, { user_id: "beta-1", role: "beta" }, { user_id: "beta-2", role: "beta" },
    { user_id: "both-1", role: "admin" }, { user_id: "both-1", role: "beta" }, { user_id: "mod-1", role: "moderator" },
  ] });
  mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: fakeClient(db) }));
  const { isEarlyAccess, earlyAccessAmong, pathOpenToUser, pathOpenToAll } = await import("./src/lib/paths/access.server.ts");
  const { applyPathStates } = await import("./src/lib/paths/state.ts");
  const same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(what + ": got " + JSON.stringify(a) + ", wanted " + JSON.stringify(b)); };
  ${body}
`], { stdout: "pipe", stderr: "pipe" });
const ok = (r: ReturnType<typeof run>) => { expect(r.stderr.toString()).toBe(""); expect(r.exitCode).toBe(0); };

describe("launch paths: who is in early access", () => {
  test("admins and the beta role are in; any other role and an unknown member are not", () => ok(run(`
    same([await isEarlyAccess("admin-1"), await isEarlyAccess("beta-1"), await isEarlyAccess("both-1"), await isEarlyAccess("mod-1"), await isEarlyAccess("member-1")], [true, true, true, false, false], "one member");
    same([...(await earlyAccessAmong(["member-1", "beta-2", "admin-1", "mod-1", "beta-2"]))].sort(), ["admin-1", "beta-2"], "a group");
  `)));
  test("a path in early access is open to the group only; off is closed to everyone and open needs no lookup", () => ok(run(`
    applyPathStates({ btc_market: "testers", p2p_mirror: "testers" });
    same([await pathOpenToUser("btc_market", "beta-1"), await pathOpenToUser("btc_market", "member-1")], [true, false], "early access");
    same([await pathOpenToAll("p2p_mirror", ["beta-1", "admin-1"]), await pathOpenToAll("p2p_mirror", ["beta-1", "member-1"]), await pathOpenToAll("p2p_mirror", ["member-1", "member-2"])], [true, false, false], "both sides");
    applyPathStates({ btc_market: "off", p2p_mirror: "off" });
    same([await pathOpenToUser("btc_market", "admin-1"), await pathOpenToAll("p2p_mirror", ["beta-1", "admin-1"])], [false, false], "off");
    db.reads = {};
    applyPathStates({ btc_market: "open", p2p_mirror: "open" });
    same([await pathOpenToUser("btc_market", "member-1"), await pathOpenToAll("p2p_mirror", ["member-1", "member-2"]), db.reads.user_roles ?? 0], [true, true, 0], "open");
  `)));
  test("a failed lookup lets nobody in", () => ok(run(`
    applyPathStates({ btc_market: "testers" });
    db.failRead = () => true;
    same([await isEarlyAccess("admin-1"), await pathOpenToUser("btc_market", "beta-1"), await pathOpenToAll("btc_market", ["beta-1", "beta-2"]), [...(await earlyAccessAmong(["beta-1"]))]], [false, false, false, []], "closed on failure");
  `)));
});
