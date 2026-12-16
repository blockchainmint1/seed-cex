import { describe, expect, test } from "bun:test";
import { getChain, getLeg, PYUSD_CONTRACT } from "./chains";
import { matchingStarters } from "./dex/starters";
import { depositState, findAsset, findNetwork } from "./account/deposit-options";
import { withdrawCoin } from "./withdraw/catalog";
import { rowActions } from "./account/row-actions";
import { sideFor, swapPairForRow } from "./account/swap-link";
import { planSwap } from "./swap/plan";
import { TSD_DEX } from "./dex/swap-rules";
import { legForCoin, legForEvmToken } from "./set-asides";
import { looksLikeImpostor, tokenRows } from "./account/erc-tokens";
import { swapCoin } from "./xchain/assets";

describe("PayPal USD on Ethereum", () => {
  test("uses the official contract and six decimals, with no lookalike identity", () => {
    expect(getChain("ethereum").assets.find((a) => a.symbol === "PYUSD")).toEqual({ symbol: "PYUSD", contract: PYUSD_CONTRACT, decimals: 6 });
    expect(getChain("base").assets.some((a) => a.symbol === "PYUSD")).toBe(false);
    expect(getLeg("pyusd")).toMatchObject({ symbol: "PYUSD", kind: "evm", evmChains: ["ethereum"] });
    expect(legForEvmToken("ethereum", PYUSD_CONTRACT.toLowerCase())).toBe("pyusd");
    expect(legForEvmToken("ethereum", "0x0000000000000000000000000000000000000001")).toBeNull();
    expect(legForCoin("PYUSD", "ethereum")).toBe("pyusd");
    expect(swapCoin("PYUSD")).toBeNull(); // no unsupported THORChain/Maya route is claimed
  });

  test("can be found by ticker, name and official contract on Ethereum only", () => {
    for (const q of ["PYUSD", "PayPal USD", PYUSD_CONTRACT]) {
      expect(matchingStarters("ethereum", q)).toContainEqual({ address: PYUSD_CONTRACT, symbol: "PYUSD", name: "PayPal USD" });
    }
    expect(matchingStarters("base", "PYUSD")).toEqual([]);
  });

  test("opens deposits and withdrawals with ETH paying the network fee", () => {
    const net = findNetwork(findAsset("PYUSD"), "ethereum");
    if (!net) throw new Error("Missing PYUSD Ethereum network");
    expect(depositState(net, true, { EVM: "0xpocket" })).toEqual({ ok: true, address: "0xpocket" });
    expect(depositState(net, false, { EVM: "0xpocket" }).ok).toBe(false);
    expect(withdrawCoin("PYUSD", "ethereum")).toMatchObject({ key: "PYUSD:ethereum", kind: "evm", pocket: "EVM", decimals: 6, feeCoin: "ETH" });
    expect(withdrawCoin("PYUSD", "base")).toBeNull();
  });

  test("Balance rows open real TSD pool swaps in both directions", () => {
    expect(swapPairForRow("PYUSD", "ethereum", 0)).toEqual({ from: "TSD", to: "PYUSD" });
    expect(swapPairForRow("PYUSD", "ethereum", 5)).toEqual({ from: "PYUSD", to: "TSD" });
    expect(rowActions(findAsset("PYUSD")!, findNetwork(findAsset("PYUSD"), "ethereum")!, 5)).toEqual({ deposit: true, withdraw: true, swap: { from: "PYUSD", to: "TSD" } });
    const side = sideFor("PYUSD", "ethereum")!.side;
    expect(side).toMatchObject({ kind: "token", network: "ethereum", address: PYUSD_CONTRACT, symbol: "PYUSD" });
    expect(planSwap({ kind: "tsd" }, side).options).toEqual([{ kind: "dex", network: "ethereum", tokenIn: TSD_DEX, tokenOut: PYUSD_CONTRACT }]);
    expect(planSwap(side, { kind: "tsd" }).options).toEqual([{ kind: "dex", network: "ethereum", tokenIn: PYUSD_CONTRACT, tokenOut: TSD_DEX }]);
  });

  test("the real token has no duplicate token row and a fake PYUSD is hidden", () => {
    expect(looksLikeImpostor("pyusd")).toBe(true);
    const rows = tokenRows({
      ethereum: [
        { chain: "ethereum", contract: PYUSD_CONTRACT, symbol: "PYUSD", name: "PayPal USD", decimals: 6, raw: "5000000" },
        { chain: "ethereum", contract: "0x0000000000000000000000000000000000000001", symbol: "PYUSD", name: "PayPal USD", decimals: 6, raw: "5000000" },
      ],
      base: [],
    });
    expect(rows.some((r) => r.contract === PYUSD_CONTRACT.toLowerCase())).toBe(false);
    expect(rows.some((r) => r.contract === "0x0000000000000000000000000000000000000001")).toBe(false);
  });
});
