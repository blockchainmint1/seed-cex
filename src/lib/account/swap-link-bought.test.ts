import { test, expect } from "bun:test";
import { swapPairForToken, sideFromTokenParam } from "./swap-link";
test("a bought token links to selling it for TSD", () => { const p = swapPairForToken("ethereum", "0x68749665FF8D2d112Fa859AA293F07A622782F38", 1, { symbol: "XAUt" }); expect(p?.to).toBe("TSD"); expect(sideFromTokenParam(p!.from)?.kind).toBe("token"); });
