import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const launch = readFileSync(new URL("./launch.server.ts", import.meta.url), "utf8");
const builder = readFileSync(new URL("./omni-issuance.server.ts", import.meta.url), "utf8");
const functions = readFileSync(new URL("./launch.functions.ts", import.meta.url), "utf8");

describe("token launch safety wiring", () => {
  test("owner approval and exact read-back happen before any key or signature", () => {
    expect(launch.indexOf("await assertUsedLaunchApproval")).toBeLessThan(launch.indexOf("await signWithActiveClaim"));
    expect(builder.indexOf("issuanceDecodeProblem(decoded")).toBeLessThan(builder.indexOf("const signed = signRawTxWithKey"));
    expect(launch).toContain('purpose: "token_launch"');
    expect(launch).toContain("meta: { termsHash: r.terms_hash }");
  });

  test("signed bytes are saved before broadcast and recovery only rebroadcasts them", () => {
    const save = launch.indexOf("creation_hex: signed.hex");
    const broadcast = launch.indexOf("await broadcastIssuance(persisted.creation_hex)", save);
    expect(save).toBeGreaterThan(0);
    expect(broadcast).toBeGreaterThan(save);
    expect(launch).toContain('if (evidenceError || !persisted?.creation_hex || !persisted.creation_txid)');
    expect(launch.match(/await broadcastIssuance\(/g)).toHaveLength(1);
    expect(launch.indexOf("const signed = await signWithActiveClaim")).toBeLessThan(save);
    expect(launch).toContain("signIssuance(unsigned, bytesToHex(priv))");
  });

  test("every member function authenticates and the worker advances open launches", () => {
    expect(functions.match(/\.middleware\(\[requireSupabaseAuth\]\)/g)).toHaveLength(5);
    const job = readFileSync(new URL("../../routes/api/public/jobs/tsd-routes.ts", import.meta.url), "utf8");
    expect(job).toContain("advanceOpenTokenLaunches");
    expect(job).toContain("authenticateCronRequest");
  });
});
