import { describe, expect, test } from "bun:test";
import { canonicalTokenAmount, normalizeTokenTerms, parseTokenUnits, tokenDataWithIcon, tokenTermsProblem } from "./rules";
import { issuanceDecodeProblem } from "./omni-rules";

const input = {
  kind: "fixed" as const, name: "Community Credits", category: "Rewards", subcategory: "Membership",
  url: "https://example.com", notes: "Useful member credits", iconUrl: "https://example.com/icon.png",
  divisible: true, initialSupply: "1000000.25000000",
};

describe("Omni token launch terms", () => {
  test("fixed supply is exact to eight decimals and never rounded through a JS number", () => {
    expect(canonicalTokenAmount("1000000.25000000", true)).toBe("1000000.25");
    expect(canonicalTokenAmount("0.00000001", true)).toBe("0.00000001");
    expect(parseTokenUnits("0.00000001", true)).toBe(1n);
    expect(parseTokenUnits("42", false)).toBe(42n);
    expect(canonicalTokenAmount("42", false)).toBe("42");
    expect(canonicalTokenAmount(canonicalTokenAmount("42", false), false)).toBe("42");
    expect(canonicalTokenAmount("9223372036854775807", false)).toBe("9223372036854775807");
  });

  test("managed starts empty; fixed requires supply", () => {
    expect(normalizeTokenTerms({ ...input, kind: "managed", initialSupply: "999" }).initialSupply).toBe("0");
    expect(tokenTermsProblem({ ...input, initialSupply: "0" })).toMatch(/above zero/);
    expect(tokenTermsProblem({ ...input, initialSupply: "1.234567891" })).toMatch(/8 decimal/);
    expect(tokenTermsProblem({ ...input, divisible: false, initialSupply: "1.5" })).toMatch(/Whole-unit/);
  });

  test("icon data matches TXC Tokens and all on-chain metadata is byte-limited", () => {
    expect(tokenDataWithIcon("A note", "https://example.com/a.png")).toBe('{"note":"A note","icon":"https://example.com/a.png"}');
    expect(tokenDataWithIcon("A note", "")).toBe("A note");
    expect(tokenTermsProblem({ ...input, notes: "🌱".repeat(64) })).toMatch(/255 bytes/);
    expect(tokenTermsProblem({ ...input, url: "javascript:alert(1)" })).toMatch(/https/);
  });

  test("the node read-back must match every approved field", () => {
    const terms = normalizeTokenTerms(input);
    const decoded = {
      type_int: 50, sendingaddress: "Tissuer", ecosystem: "main", propertytype: "divisible",
      category: terms.category, subcategory: terms.subcategory, propertyname: terms.name,
      url: terms.url, data: terms.data, amount: "1000000.25000000",
    };
    expect(issuanceDecodeProblem(decoded, terms, "Tissuer")).toBeNull();
    expect(issuanceDecodeProblem({ ...decoded, amount: "1000000.25" }, terms, "Tissuer")).toBeNull();
    expect(issuanceDecodeProblem({ ...decoded, amount: "1000000.25000002" }, terms, "Tissuer")).toMatch(/different initial supply/);
    expect(issuanceDecodeProblem({ ...decoded, type_int: 54 }, terms, "Tissuer")).toMatch(/wrong supply type/);
    expect(issuanceDecodeProblem({ ...decoded, sendingaddress: "Tother" }, terms, "Tissuer")).toMatch(/different issuer/);
    expect(issuanceDecodeProblem(null, terms, "Tissuer")).toMatch(/could not read/);
  });

  test("whole-unit fixed supply and authentic managed decode without amount both pass", () => {
    const whole = normalizeTokenTerms({ ...input, divisible: false, initialSupply: "42" });
    expect(whole.initialSupply).toBe("42");
    expect(issuanceDecodeProblem({
      type_int: 50, sendingaddress: "Tissuer", ecosystem: "main", propertytype: "indivisible",
      category: whole.category, subcategory: whole.subcategory, propertyname: whole.name,
      url: whole.url, data: whole.data, amount: "42",
    }, whole, "Tissuer")).toBeNull();
    const managed = normalizeTokenTerms({ ...input, kind: "managed" });
    expect(issuanceDecodeProblem({
      type_int: 54, sendingaddress: "Tissuer", ecosystem: "main", propertytype: "divisible",
      category: managed.category, subcategory: managed.subcategory, propertyname: managed.name,
      url: managed.url, data: managed.data,
    }, managed, "Tissuer")).toBeNull();
  });
});
