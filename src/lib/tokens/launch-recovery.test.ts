import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const launch = readFileSync(new URL("./launch.server.ts", import.meta.url), "utf8");
const lostTxFix = readFileSync(new URL("../../../drizzle/migrations/0222_token_launch_capacity_release_clears_session.sql", import.meta.url), "utf8");
const studio = readFileSync(new URL("../../../drizzle/migrations/0220_create_omni_token_launch_studio.sql", import.meta.url), "utf8");

describe("finished token launch releases its fee the same way every other payment does", () => {
  test("the final-status routine goes through the shared release path instead of a raw update", () => {
    expect(lostTxFix).toContain("PERFORM public.release_asset_capacity('token_launch',NEW.id");
    expect(lostTxFix).not.toContain("UPDATE public.asset_capacity_holds");
    expect(lostTxFix).toContain("SECURITY DEFINER SET search_path=public");
  });

  test("the routine still runs on exactly the final statuses and never on a worker heartbeat", () => {
    expect(studio).toContain("AFTER UPDATE OF status ON public.token_launches");
    expect(studio).toContain("NEW.status IN ('confirmed','failed','declined','expired','cancelled')");
    expect(studio).toContain("OLD.status IS DISTINCT FROM NEW.status");
  });
});

describe("a token launch whose transaction is lost cannot stay open forever", () => {
  test("the unknown-transaction answer is decided before anything is rebroadcast", () => {
    const decision = launch.indexOf("launchLostTxDecision({");
    const broadcast = launch.indexOf("await broadcastIssuance(persisted.creation_hex)");
    expect(decision).toBeGreaterThan(0);
    expect(broadcast).toBeGreaterThan(decision);
    expect(launch).toContain("rawTxKnown: await rawTxKnownToNode(persisted.creation_txid)");
    expect(launch).toContain("sentAt: r.sent_at");
    expect(launch).toContain("now: Date.now()");
  });

  test("the lost launch is closed under the live claim and only from the sent stage", () => {
    const fail = launch.indexOf('if (decision === "fail")');
    const close = launch.indexOf('status: "failed"', fail);
    expect(fail).toBeGreaterThan(0);
    expect(close).toBeGreaterThan(fail);
    expect(launch.slice(fail, fail + 500)).toContain('}, "sent")');
    expect(launch.slice(fail, close)).not.toContain("broadcastIssuance");
  });

  test("a node that cannot answer keeps the launch open instead of failing it", () => {
    expect(launch).toContain("await rpc(\"txc\", \"getrawtransaction\", [txid, true])");
    expect(launch).toContain("return (error as { code?: number }).code !== -5;");
  });

  test("a wait decision broadcasts nothing and a rebroadcast still sends the saved bytes only", () => {
    expect(launch).toContain('if (decision === "wait") return;');
    expect(launch.match(/await broadcastIssuance\(/g)).toHaveLength(1);
    expect(launch).toContain("await broadcastIssuance(persisted.creation_hex)");
    expect(launch).not.toContain("await broadcastIssuance(signed.hex)");
  });
});
