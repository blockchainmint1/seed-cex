import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const sql = readFileSync(
  new URL("../../../scripts/tsd-legacy-failed-reconciliation.sql", import.meta.url),
  "utf8",
);

describe("LR1 failed legacy route reconciliation", () => {
  test("the prepared private function has no case identifiers and is service-role only", () => {
    const name = "admin_reconcile_legacy_failed_route";
    expect(sql).toContain("BEGIN;\n\nCREATE FUNCTION");
    expect(sql.trim()).toMatch(/COMMIT;$/);
    expect(sql).toContain(`CREATE FUNCTION public.${name}(_id uuid, _member uuid)`);
    expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${name}(uuid, uuid) FROM PUBLIC, anon, authenticated;`);
    expect(sql).toContain(`GRANT EXECUTE ON FUNCTION public.${name}(uuid, uuid) TO service_role;`);
    expect(sql).not.toMatch(/'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'/i);
    expect(sql).toContain("AND r.stage = 'failed'");
    expect(sql).toContain("AND r.approval_origin = 'legacy'");
  });

  test("review certification cannot move coins, release reserves or rewrite evidence", () => {
    expect(sql).not.toContain("UPDATE public.swap_sends");
    expect(sql).not.toContain("UPDATE public.send_approvals");
    expect(sql).not.toContain("UPDATE public.asset_capacity_holds");
    expect(sql).not.toContain("DELETE FROM");
    expect(sql).not.toContain("INSERT INTO");
    expect(sql).not.toContain("release_asset_capacity(");
    expect(sql).not.toContain("input_final_at =");
    expect(sql).not.toContain("usdc_final_at =");
    expect(sql).not.toContain("child_final_at =");
    expect(sql).toContain("Original stop: ");
  });

  test("every ambiguous route or child condition fails closed", () => {
    for (const predicate of [
      "r.tsd_txid IS NULL AND r.tsd_raw IS NULL",
      "r.usdc_txid IS NULL AND r.usdc_raw IS NULL AND r.usdc_nonce IS NULL",
      "r.bridge_out_txid IS NULL",
      "r.gas_txid IS NULL AND r.gas_confirmed_at IS NULL",
      "s.txid IS NOT NULL OR s.approve_txid IS NOT NULL",
      "s.reset_txid IS NOT NULL OR s.out_txid IS NOT NULL",
      "s.approval_id IS NOT NULL",
      "s.signing_token IS NOT NULL",
      "s.signing_until > clock_timestamp()",
      "EXISTS (SELECT 1 FROM public.swap_payment_evidence e WHERE e.swap_id = s.id)",
      "h.released_at IS NULL",
    ]) expect(sql).toContain(predicate);
  });
});
