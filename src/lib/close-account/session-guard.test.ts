import { describe, expect, test } from "bun:test";
import { guardSessionAccount, isCloseRetry } from "./session-guard.server";

const meta = { name: "createApiKey", filename: "src/lib/api-keys.functions.ts" };
const bearer = "Bearer test.signed.session";
const io = (closed: boolean) => ({ verify: async () => "member-id", closed: async () => closed });

describe("closed session lockout", () => {
  test("closed sessions cannot create API keys, ads, chat posts or re-enrol 2FA", async () => {
    for (const name of ["createApiKey", "createOffer", "postClassChat", "enrollTwoFactor"]) {
      await expect(guardSessionAccount({ ...meta, name }, bearer, io(true))).rejects.toThrow("account is closed");
    }
  });
  test("active sessions and signed-out public reads remain usable", async () => {
    await expect(guardSessionAccount(meta, bearer, io(false))).resolves.toBeUndefined();
    await expect(guardSessionAccount(meta, undefined, io(true))).resolves.toBeUndefined();
  });
  test("only the exact compiler-identified closure action bypasses the closed check", async () => {
    const retry = { name: "closeAccountFn", filename: "src/lib/close-account/close.functions.ts" };
    expect(isCloseRetry(retry)).toBe(true);
    await expect(guardSessionAccount(retry, bearer, io(true))).resolves.toBeUndefined();
    expect(isCloseRetry({ ...retry, filename: "src/lib/other.functions.ts" })).toBe(false);
    expect(isCloseRetry({ ...retry, name: "sendCloseCodeFn" })).toBe(false);
    await expect(guardSessionAccount({ ...retry, filename: "src/lib/other.functions.ts" }, bearer, io(true))).rejects.toThrow("account is closed");
  });
  test("forged sessions and failed status reads cannot pass", async () => {
    await expect(guardSessionAccount(meta, bearer, { ...io(false), verify: async () => null })).rejects.toThrow("Invalid session");
    await expect(guardSessionAccount(meta, bearer, { ...io(false), closed: async () => { throw new Error("lookup unavailable"); } })).rejects.toThrow("lookup unavailable");
  });
});