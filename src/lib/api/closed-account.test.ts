import { describe, expect, test } from "bun:test";
import { closedApiKeyResponse } from "./closed-account.server";

describe("API keys after account closure", () => {
  test("a closed owner's key returns 401 even if the key row is enabled", async () => {
    let checked = "";
    const response = await closedApiKeyResponse("closed-owner", async (id) => { checked = id; return true; });
    expect(checked).toBe("closed-owner");
    expect(response?.status).toBe(401);
  });
  test("open owners retain API access and unavailable account reads fail closed", async () => {
    expect(await closedApiKeyResponse("open-owner", async () => false)).toBeNull();
    const response = await closedApiKeyResponse("owner", async () => { throw new Error("offline"); });
    expect(response?.status).toBe(401);
  });
});