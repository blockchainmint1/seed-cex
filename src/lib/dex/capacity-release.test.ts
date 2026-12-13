import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

describe("pool-swap capacity after confirmed permissions", () => {
  const source = readFileSync(new URL("./swap.server.ts", import.meta.url), "utf8");
  const approving = source.slice(source.indexOf('case "approving"'), source.indexOf('case "swapping"'));

  test("a tight-balance reset and approval do not count their spent gas again", () => {
    const resetReceipt = approving.indexOf('if (rr.status !== "0x1")');
    const resetRelease = approving.indexOf('"Pool permission reset confirmed","fee_reset_txid"');
    const resetReady = approving.indexOf('if (!r.approve_txid) return go(move("ready"))');
    const approveReceipt = approving.indexOf('if (rc.status !== "0x1")');
    const approveRelease = approving.indexOf('"Pool permission confirmed","fee_approve_txid"');
    const approveReady = approving.lastIndexOf('return go(move("ready"))');
    expect(resetReceipt).toBeGreaterThan(0);
    expect(resetRelease).toBeGreaterThan(resetReceipt);
    expect(resetReady).toBeGreaterThan(resetRelease);
    expect(approveReceipt).toBeGreaterThan(resetReady);
    expect(approveRelease).toBeGreaterThan(approveReceipt);
    expect(approveReady).toBeGreaterThan(approveRelease);
    expect(approving).toContain('if (!r.tsd_route_id)');
  });
});
