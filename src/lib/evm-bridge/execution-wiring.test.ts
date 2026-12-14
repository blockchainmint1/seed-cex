import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { EVM_BRIDGE_EXECUTION_OPEN } from "./rules";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("EVM bridge execution wiring", () => {
  test("the public previews cannot start a transfer while the independent-review gate is closed", () => {
    expect(EVM_BRIDGE_EXECUTION_OPEN).toBe(false);
    const swap = read("../../routes/swap.tsx");
    expect(swap).not.toContain("requestMyEvmBridge");
    expect(swap).toContain("out: null");
  });

  test("signed evidence is server-only and includes raw bytes, network, nonce and worker ownership", () => {
    const migration = read("../../../drizzle/migrations/0226_evm_bridge_execution.sql");
    expect(migration).toContain("raw text NOT NULL");
    expect(migration).toContain("r.claim_token IS NULL OR _claim IS DISTINCT FROM r.claim_token");
    expect(migration).toContain("GRANT ALL ON public.evm_bridge_payment_evidence TO service_role");
    expect(migration).not.toContain("GRANT SELECT ON public.evm_bridge_payment_evidence TO authenticated");
  });

  test("terminal capacity release uses the standard session-clearing reconciliation function", () => {
    const migration = read("../../../drizzle/migrations/0227_evm_bridge_nonce_and_capacity_hardening.sql");
    expect(migration).toContain("PERFORM public.release_asset_capacity('evm_bridge',NEW.id");
    expect(migration).toContain("OR EXISTS(SELECT 1 FROM public.evm_bridge_payment_evidence");
  });

  test("origin evidence is adopted before any fresh quote or expiry decision", () => {
    const source = read("./execution.server.ts");
    const ready = source.slice(source.indexOf('if (r.status === "ready")'), source.indexOf('if (r.status === "origin_sent")'));
    expect(ready.indexOf('evidence(r, "origin")')).toBeLessThan(ready.indexOf("planFor("));
    expect(ready.indexOf('evidence(r, "origin")')).toBeLessThan(ready.indexOf("encAllowance"));
    expect(ready.indexOf('evidence(r, "origin")')).toBeGreaterThan(-1);
  });

  test("interrupted initialization is recovered and capacity requires a live claim", () => {
    const source = read("./execution.server.ts");
    expect(source).toContain('if (r.status === "initializing")');
    expect(source).toContain('acquire_evm_bridge_capacity');
    expect(source).toContain('_signer_key: key, _signer_token: token');
  });

  test("a pending Seeds mint still checks for a third-party Circle payout", () => {
    const source = read("./execution.server.ts");
    const sent = source.slice(source.indexOf('if (r.status === "destination_sent")'), source.indexOf('if (r.status === "tracking")'));
    const pending = sent.slice(sent.indexOf('if (state === "pending")'));
    expect(pending.indexOf("reconcileCircleMint(r)")).toBeGreaterThan(-1);
    expect(pending.indexOf("reconcileCircleMint(r)")).toBeLessThan(pending.indexOf("return thirdParty"));
  });

  test("owner taps and the minute job share the same fenced worker", () => {
    expect(read("../pocket-send/approvals.server.ts")).toContain('r.purpose === "evm_bridge"');
    expect(read("../../routes/api/public/jobs/tsd-routes.ts")).toContain("advanceOpenEvmBridges");
    expect(read("../evm/sign-lock.server.ts")).toContain("evm_bridge_payment_evidence");
  });
});
