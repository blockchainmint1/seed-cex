import { describe, expect, test } from "bun:test";
import { chatVersion } from "./class-chat-version";

describe("private class chat cursors", () => {
  test("typing IDs and Telegram identifiers are hidden behind SHA-256", async () => {
    const raw = "room|telegram:123456|t:425f4aa7-9f22-4eca-86e0-c9e61a093ef2";
    const result = await chatVersion(raw, false);
    expect(result).toMatch(/^[a-f0-9]{64}$/);
    expect(result).not.toContain("425f4aa7");
    expect(result).not.toContain("123456");
    expect(await chatVersion(raw, false)).toBe(result);
    expect(await chatVersion(`${raw},another-member`, false)).not.toBe(result);
    expect(await chatVersion(raw, true)).not.toBe(result);
  });
});