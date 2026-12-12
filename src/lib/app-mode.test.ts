import { test as it, expect, describe } from "bun:test";
import { shouldOpenMobileHome } from "./app-mode";

describe("installed app home", () => {
  it("sends an installed app that lands on the homepage to the phone model", () => {
    expect(shouldOpenMobileHome("/", true)).toBe(true);
    expect(shouldOpenMobileHome("/index.html", true)).toBe(true);
    // A trailing slash is the same homepage.
    expect(shouldOpenMobileHome("/index.html", true)).toBe(true);
  });

  it("leaves a normal browser tab on the homepage", () => {
    expect(shouldOpenMobileHome("/", false)).toBe(false);
  });

  it("never moves any other page, installed or not", () => {
    for (const path of ["/mobile", "/markets", "/account", "/trade/tsd-txc", "/whitepaper"]) {
      expect(shouldOpenMobileHome(path, true)).toBe(false);
      expect(shouldOpenMobileHome(path, false)).toBe(false);
    }
  });
});
