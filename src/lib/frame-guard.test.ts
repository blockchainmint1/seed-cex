import { describe, expect, test } from "bun:test";
import { frameHeadersFor, isPreviewHost } from "./frame-guard";

const none = () => false;

describe("frame protection (audit HD1)", () => {
  test("live addresses refuse to be framed", () => {
    for (const host of ["seeds.honest.money", "seeds-cex.lovable.app", "key.seeds.honest.money"]) {
      const h = Object.fromEntries(frameHeadersFor(host, "text/html; charset=utf-8", none));
      expect(h["x-frame-options"]).toBe("DENY");
      expect(h["content-security-policy"]).toBe("frame-ancestors 'none'");
    }
  });
  test("the editor preview and localhost stay frameable", () => {
    for (const host of [
      "id-preview--0ce4bcf5-5883-4de0-96d3-b161585d1bf4.lovable.app",
      "id-preview-6--0ce4bcf5-5883-4de0-96d3-b161585d1bf4.lovable.app",
      "preview--seeds-cex.lovable.app",
      "project--0ce4bcf5-5883-4de0-96d3-b161585d1bf4-dev.lovable.app",
      "0ce4bcf5-5883-4de0-96d3-b161585d1bf4.lovableproject.com",
      "localhost",
    ]) expect(frameHeadersFor(host, "text/html", none)).toEqual([]);
  });
  test("a look-alike of a preview address is treated as live", () => {
    expect(isPreviewHost("id-preview--x.lovable.app.evil.example")).toBe(false);
    expect(isPreviewHost("project--0ce4bcf5-5883-4de0-96d3-b161585d1bf4.lovable.app")).toBe(false);
    expect(isPreviewHost("evil.example")).toBe(false);
  });
  test("only pages get the headers, and an existing one is kept", () => {
    expect(frameHeadersFor("seeds.honest.money", "application/json", none)).toEqual([]);
    expect(frameHeadersFor("seeds.honest.money", null, none)).toEqual([]);
    const kept = frameHeadersFor("seeds.honest.money", "text/html", (n) => n === "content-security-policy");
    expect(kept.map(([n]) => n)).toEqual(["x-frame-options", "permissions-policy"]);
  });
});
