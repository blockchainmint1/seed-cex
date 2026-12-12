import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const route = readFileSync(new URL("./tsd-route.server.ts", import.meta.url), "utf8");
const migration = [
  "../../../drizzle/migrations/0207_op1_private_recovery_functions.sql",
  "../../../drizzle/migrations/0208_op1_private_route_legacy_exclusion.sql",
]
  .map((path) => readFileSync(new URL(path, import.meta.url), "utf8"))
  .join("\n");
const runbook = readFileSync(
  new URL("../../../docs/tsd-stuck-swap-recovery.md", import.meta.url),
  "utf8",
);

describe("OP1 production recovery wiring", () => {
  test("a failed child checks every artifact and exact evidence count before closing its parent", () => {
    expect(route).toContain(
      'select("status, txid, approve_txid, reset_txid, out_txid, expected_out, signing_until")',
    );
    expect(route).toContain('.select("swap_id", { count: "exact", head: true })');
    expect(route).toContain('if (r.approval_origin === "legacy")');
    expect(route).toContain("canCloseArtifactFreeFailedChild(s, count)");
    expect(route).toContain('move(buy ? "kept_usdc" : "failed"');
    expect(route).toContain("evidenceError || count === null");
  });

  test("the private functions contain no case identifiers and are service-role only", () => {
    for (const name of ["admin_close_unsigned_swap", "admin_close_unsigned_route"]) {
      expect(migration).toContain(
        `REVOKE ALL ON FUNCTION public.${name}(uuid, uuid) FROM PUBLIC, anon, authenticated;`,
      );
      expect(migration).toContain(
        `GRANT EXECUTE ON FUNCTION public.${name}(uuid, uuid) TO service_role;`,
      );
    }
    expect(migration).toContain("AND r.approval_origin <> 'legacy'");
    expect(migration).not.toMatch(
      /'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'/i,
    );
  });

  test("the runbook invokes the private functions instead of embedding mutation migrations", () => {
    expect(runbook).toContain("SELECT public.admin_close_unsigned_swap(");
    expect(runbook).toContain("SELECT public.admin_close_unsigned_route(");
    expect(runbook).not.toContain("UPDATE public.swap_sends");
    expect(runbook).not.toContain("UPDATE public.tsd_routes");
    expect(runbook).not.toContain("reviewed service-role migration");
  });
});
