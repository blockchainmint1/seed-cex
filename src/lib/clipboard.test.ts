import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Glob } from "bun";
import { copyText } from "./clipboard";

describe("copy reports the browser's answer (SEEDS-010)", () => {
  test("true only after the write resolves", async () => {
    let written = "";
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    let done = false;
    const p = copyText("MEMO1234", { writeText: async (t) => { await gate; written = t; } }).then((ok) => { done = true; return ok; });
    await Promise.resolve();
    expect(done).toBe(false);
    release();
    expect(await p).toBe(true);
    expect(written).toBe("MEMO1234");
  });
  test("a denied clipboard is false, and so is a browser with no clipboard", async () => {
    expect(await copyText("x", { writeText: async () => { throw new Error("NotAllowedError"); } })).toBe(false);
    expect(await copyText("x", null)).toBe(false);
    expect(await copyText("x", undefined)).toBe(false);
  });
  test("no page writes to the clipboard directly, so none can show success early", () => {
    const direct: string[] = [];
    for (const file of new Glob("src/**/*.tsx").scanSync(".")) if (readFileSync(file, "utf8").includes("navigator.clipboard.writeText")) direct.push(file);
    expect(direct).toEqual([]);
  });
  test("the P2P memo copy button has a name for screen readers", () => {
    const page = readFileSync("src/routes/_authenticated/p2p.trade.$id.tsx", "utf8");
    expect(page).toContain('aria-label="Copy the payment reference"');
  });
});
