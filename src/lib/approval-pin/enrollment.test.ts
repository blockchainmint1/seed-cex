import { expect, test } from "bun:test";

test("the full enrollment path refuses absent intent, no fresh wallet link, failed identity confirmation and stale revision without any writes", () => {
  const script = `
    import { mock } from "bun:test";
    let writes = 0;
    let confirmed = false;
    let since = Date.now();
    let linkAt = new Date().toISOString();
    let revision = 0;
    let purpose = "";
    mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {
      from: (table) => {
        if (table === "hme_links") {
          const chain = { select: () => chain, eq: () => chain, order: () => chain, limit: () => chain, maybeSingle: async () => ({ data: linkAt ? { created_at: linkAt } : null, error: null }) };
          return chain;
        }
        if (table === "approval_pin_holds") {
          const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: null, error: null }) };
          return chain;
        }
        if (table !== "approval_pins") throw new Error("Unexpected table");
        return { select: (columns) => {
          if (columns !== "revision") throw new Error("Sensitive material selected");
          return { eq: (key, user) => {
            if (key !== "user_id" || user !== "test-user") throw new Error("Wrong owner");
            return { maybeSingle: async () => ({ data: revision ? { revision } : null, error: null }) };
          }};
        }};
      },
      rpc: async (name, args) => {
        if (name !== "set_approval_pin" || args._user_id !== "test-user" || args._hash.length !== 64 || args._hash === "482719") throw new Error("Invalid write");
        writes++; revision++;
        return { data: revision, error: null };
      },
    }}));
    mock.module("@/lib/step-up/step-up.server", () => ({
      stepUpSince: async (_, p) => { purpose = p; return since; },
      requireStepUp: async (_, __, p) => { purpose = p; if (!confirmed) throw new Error("Confirm it's you first"); },
    }));
    mock.module("@/lib/email/send.server", () => ({ emailAccountChange: async () => undefined }));
    mock.module("./src/lib/approval-pin/method.server.ts", () => ({ warnOwner: async () => undefined, applyDueHold: async () => undefined,
      checkPin: async () => ({ result: "wrong" }), approvalSetup: async () => ({ chosen: "both", telegramReady: true }) }));
    const { savePin, myPinStatus } = await import("./src/lib/approval-pin/pin.server.ts");
    const p = { userId: "test-user", claims: {}, pin: "482719", revision: 0, intent: "test-intent", proof: null, pepper: "test-pepper-".repeat(6), currentPin: null, forgot: false };
    for (const reason of ["intent", "link", "confirmation", "revision"]) {
      since = reason === "intent" ? null : Date.now();
      linkAt = reason === "link" ? new Date(Date.now() - 20 * 60_000).toISOString() : new Date().toISOString();
      revision = reason === "revision" ? 1 : 0;
      let refused = false;
      try { await savePin(p); } catch { refused = true; }
      if (!refused || writes !== 0) throw new Error("Unsafe enrollment allowed: " + reason);
    }
    since = Date.now(); linkAt = new Date().toISOString(); revision = 0; confirmed = true;
    const r = await savePin(p);
    if (writes !== 1 || purpose !== "approval_pin" || r.revision !== 1 || !r.configured || r.executionEnabled !== true) throw new Error("Wrong protected save");
    const status = await myPinStatus("test-user");
    if (Object.keys(status).sort().join(",") !== "configured,executionEnabled,heldUntil,linkFresh,revision") throw new Error("Sensitive status response");
    let staleRefused = false;
    try { await savePin(p); } catch { staleRefused = true; }
    if (!staleRefused || writes !== 1) throw new Error("Stale save overwrote credential");
    // Audit PA2: replacing an existing PIN with a wrong or missing current PIN writes nothing.
    for (const currentPin of [null, "135792"]) {
      let refused = false;
      try { await savePin({ ...p, revision: 1, currentPin, forgot: false }); } catch { refused = true; }
      if (!refused || writes !== 1) throw new Error("Replaced PIN without the old one");
    }
  `;
  const r = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe" });
  expect(r.stderr.toString()).toBe("");
  expect(r.exitCode).toBe(0);
});