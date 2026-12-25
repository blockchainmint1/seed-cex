import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { liveGates } from "./rules";
import { pathStatesForFile } from "@/lib/paths/use-states.test";
pathStatesForFile("open");

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("EVM bridge execution wiring", () => {
  test("the Swap page never starts a transfer itself: only the start card does, and the server re-checks admission", () => {
    expect(liveGates().memberOpen).toBe(true);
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

  test("the LI.FI planning step follows the tester switch, and admission is checked before any plan is made", () => {
    const source = read("./execution.server.ts");
    expect(source).toContain("if (lifiPaused()) throw new Error(LIFI_EXECUTION_PAUSED);");
    const request = source.slice(source.indexOf("export async function requestEvmBridge("));
    expect(request.indexOf("bridgeAdmissionProblem(provider, tester)")).toBeGreaterThan(-1);
    expect(request.indexOf("bridgeAdmissionProblem(provider, tester)")).toBeLessThan(request.indexOf("planFor("));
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

  test("LF1: a definitive LI.FI/Across mismatch moves to team review instead of retrying forever", () => {
    const source = read("./execution.server.ts");
    const tracking = source.slice(source.indexOf('if (r.status === "tracking")'), source.indexOf("export async function advanceEvmBridge"));
    expect(tracking.slice(tracking.indexOf('answer.status !== "DONE"'))).not.toContain("throw new Error(");
    expect(tracking).toContain('move("needs_review", { error })');
    const caught = tracking.slice(tracking.indexOf("} catch (error)"));
    expect(caught.indexOf("if (!rc.canonical) return false")).toBeLessThan(caught.indexOf("return review("));
  });

  test("owner taps and the minute job share the same fenced worker", () => {
    expect(read("../pocket-send/approvals.server.ts")).toContain('r.purpose === "evm_bridge"');
    expect(read("../../routes/api/public/jobs/tsd-routes.ts")).toContain("advanceOpenEvmBridges");
    expect(read("../evm/sign-lock.server.ts")).toContain("evm_bridge_payment_evidence");
  });
});

describe("BX4/BX5 worker recovery integration", () => {
  test("owner polling honors the retry schedule and claiming retains the durable retry counter", () => {
    const source = read("./execution.server.ts");
    const claim = source.slice(source.indexOf("async function claim("), source.indexOf("async function updateOwned("));
    expect(claim).toContain('read = read.lte("next_attempt_at", now.toISOString())');
    expect(claim).not.toContain('else read =');
    expect(claim).toContain('error: bridgeClaimError(current.status, current.error)');
  });
  test("the worker uses the tested deadline before any rebroadcast and review retains holds", () => {
    const source = read("./execution.server.ts");
    const follow = source.slice(source.indexOf("async function followEvidence("), source.indexOf("async function assertUsedApproval("));
    expect(follow.indexOf("bridgeEvidenceState(")).toBeGreaterThan(-1);
    expect(follow.indexOf('if (state !== "pending") return state')).toBeLessThan(follow.indexOf("sendRawTransaction("));
    const migration = read("../../../drizzle/migrations/0226_evm_bridge_execution.sql");
    expect(migration).toContain("('done','failed','declined','expired','cancelled')");
    expect(migration).not.toContain("('done','failed','declined','expired','cancelled','needs_review')");
  });
  test("requotes and missing canonical burn receipt use durable read retries", () => {
    const source = read("./execution.server.ts");
    expect(source).toContain('bridgeRead("requote", r.read_retry');
    expect(source).toContain('bridgeRead("burn_receipt", r.read_retry');
    expect(source).toContain('reviewMove("attesting", checked.error, { read_retry: checked.readRetry })');
  });
});


test("interrupted destination signing adopts saved evidence before third-party lookup", () => {
  const source = read("./execution.server.ts");
  const ready = source.slice(source.indexOf('if (r.status === "destination_ready")'), source.indexOf('if (r.status === "destination_sent")'));
  expect(ready.indexOf('evidence(r, "destination")')).toBeGreaterThan(-1);
  expect(ready.indexOf('evidence(r, "destination")')).toBeLessThan(ready.indexOf("reconcileCircleMint(r)"));
});


describe("BX7/BX8 progress and recovery integration", () => {
  test("review uses read-only evidence recovery without signing or direct hold release", () => {
    const source = read("./execution.server.ts");
    expect(source).toContain('if (r.status === "needs_review") return resumeReviewedBridge(r)');
    const recover = source.slice(source.indexOf("async function resumeReviewedBridge"), source.indexOf("async function step"));
    expect(recover).toContain("followEvidence(r, saved, false)");
    expect(recover).toContain("resumeBridgeReview(r.review_resume_stage");
    expect(recover).not.toContain("signAndBroadcast(");
    expect(recover).not.toContain("releaseAssetCapacity(");
  });
  test("BX9 no-burn failures use the fenced terminal transition that releases reservations", () => {
    const source = read("./execution.server.ts");
    const recover = source.slice(source.indexOf("async function resumeReviewedBridge"), source.indexOf("async function step"));
    expect(recover).toContain('failWithoutBurn: async (error) => { await updateOwned(r, move("failed"');
    expect(recover).toContain('Your wallet link changed. No bridge payment was sent.');
    expect(recover).toContain('The bridge route or price changed.');
    expect(recover).toContain('The approved bridge calldata changed.');
  });
  test("stage progress resets backoff and makes the next advancement eligible immediately", () => {
    const source = read("./execution.server.ts");
    expect(source).toContain("attempt_count: 0, next_attempt_at: nowIso(), read_retry: {}, review_resume_stage: null");
    expect(source).toContain("error: bridgeDisplayError(r.error)");
  });
  test("unrelated error logging cannot alter the durable read counter", () => {
    const source = read("./execution.server.ts");
    const catchBlock = source.slice(source.indexOf('console.error("EVM bridge step failed"'), source.indexOf("export async function advanceOpenEvmBridges"));
    expect(catchBlock).not.toContain("read_retry:");
    expect(catchBlock).toContain('claimed.status === "needs_review" ? claimed.error : message');
  });

  test("every reader of a bridge switch is listed here, so a new switch cannot leave an old stop behind", () => {
    const root = new URL("../../", import.meta.url).pathname;
    const files: string[] = [];
    const walk = (dir: string) => { for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p); else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) files.push(p);
    } };
    walk(root);
    // Lines that read each switch, outside its declaration. Change this list only together with the switch logic and its review.
    const expected: Record<string, string[]> = {
      liveGates: ["lib/evm-bridge/rules.ts: export function liveGates(): Gates {", "lib/evm-bridge/rules.ts: export function bridgeAdmissionProblem(provider: \"circle\" | \"lifi\", tester: boolean, g: Gates = liveGates()): string | null {", "lib/evm-bridge/rules.ts: export function bridgeRoleLossProblem(provider: string, tester: boolean, g: Gates = liveGates()): string | null {", "lib/evm-bridge/rules.ts: export function bridgeSigningProblem(provider: string, kind: EvmBridgeTransactionKind, tester: boolean, g: Gates = liveGates()): string | null {"],
      lifiPaused: ["lib/evm-bridge/execution.server.ts: if (lifiPaused()) throw new Error(LIFI_EXECUTION_PAUSED);"],
    };
    for (const [name, want] of Object.entries(expected)) {
      const word = new RegExp(`\\b${name}\\b`);
      const found: string[] = [];
      for (const file of files) for (const line of readFileSync(file, "utf8").split("\n")) {
        if (!word.test(line) || new RegExp(`^\\s*(import\\b|export const ${name}\\b|\\/\\*\\*|\\/\\/)`).test(line)) continue;
        const use = line.match(new RegExp(`(\\w+: ${name}\\b|if \\(.*\\b${name}\\b.*;)`))?.[0] ?? line.trim();
        found.push(`${relative(root, file)}: ${use}`);
      }
      expect(found.sort()).toEqual([...want].sort());
    }
  });

  test("CO1: the PIN prompt carries the terms code, and a lost tester role ends an unburned bridge after saved approvals settle", () => {
    const source = read("./execution.server.ts");
    expect(source).toContain("· terms ${shortTermsHash(termsHash)}`,");
    const ready = source.slice(source.indexOf('if (r.status === "ready")'), source.indexOf('if (r.status === "origin_sent")'));
    const loss = ready.indexOf("bridgeRoleLossProblem(r.provider, await currentTester(r.user_id))");
    expect(loss).toBeGreaterThan(ready.indexOf('if (savedOrigin) { r = await updateOwned(r, move("origin_sent")); return true; }'));
    expect(loss).toBeGreaterThan(ready.indexOf("`${kind} confirmed`"));
    expect(loss).toBeLessThan(ready.indexOf("encAllowance(r.from_address"));
    expect(source).toContain('if (error || !data) throw new Error("Could not read the member\'s tester role. Nothing was signed.");');
  });
});
