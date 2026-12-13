import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./send.server.ts", import.meta.url), "utf8");

describe("SG1 production signing wiring", () => {
  test("native EVM and the shared reset/approval/deposit loop both renew immediately before signing", () => {
    const evmStart = source.indexOf('case "evm":');
    const evmEnd = source.indexOf('throw new Error("unreachable")', evmStart);
    const evm = source.slice(evmStart, evmEnd);
    expect(evmStart).toBeGreaterThan(0);
    expect(evmEnd).toBeGreaterThan(evmStart);
    expect(evm.match(/await signWithCurrentSigner\(beforeSign,\(\) => sign\(/g)).toHaveLength(2);
    expect(evm).toContain("for (const [stepIndex,st] of steps.entries())");
    expect(evm).toContain('st.reset ? "reset_txid" : st.approve ? "approve_txid" : "txid"');
  });

  test("the production operation supplies its owner-fenced database renewal", () => {
    expect(source).toContain(
      'supabaseAdmin.rpc("assign_swap_signer", { _id: rowId, _owner: signerToken })',
    );
    expect(source).toContain("},renewSigner,async (feeAmount,readBalance)=>{");
  });
});
