import { describe, expect, test } from "bun:test";
import { HELP_WIDGET_SRC, scriptsToLoad, thirdPartyScriptsAllowed } from "./third-party-scripts";

describe("Honest.Money scripts: public pages only", () => {
  test("homepage, Ignite and info pages get them", () => {
    for (const p of ["/", "/to-the-moon", "/to-the-moon/spark", "/to-the-moon/ignite", "/to-the-moon/confirmed", "/about/kyc", "/privacy", "/list/"]) expect(thirdPartyScriptsAllowed(p)).toBe(true);
  });
  test("account, admin, setup guide, sign-in, trading, swaps and P2P never do", () => {
    for (const p of ["/account", "/account/security", "/admin", "/admin/users", "/welcome", "/wallet", "/auth", "/sso",
      "/link-account", "/trade/tsd-txc", "/swap", "/p2p", "/pay/abc", "/ai"]) expect(thirdPartyScriptsAllowed(p)).toBe(false);
  });
  test("look-alike paths don't sneak in", () => {
    expect(thirdPartyScriptsAllowed("/ignite-admin")).toBe(false);
    expect(thirdPartyScriptsAllowed("/aboutx")).toBe(false);
  });
});

describe("the help bubble can be closed", () => {
  const all = [{ src: "https://honest.money/hm.js" }, { src: HELP_WIDGET_SRC }];
  test("until it is closed, both scripts load", () => {
    expect(scriptsToLoad(all, false)).toEqual(all);
  });
  test("after it is closed, only the help widget is left out", () => {
    expect(scriptsToLoad(all, true)).toEqual([{ src: "https://honest.money/hm.js" }]);
  });
});
