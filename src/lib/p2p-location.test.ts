import { describe, expect, test } from "bun:test";
import { locationMatches, normalizePostalCode, postalCodeProblem, publicLocation } from "./p2p-location";

describe("P2P seller postal codes", () => {
  test("accepts and normalizes international formats while keeping blank optional", () => {
    expect(postalCodeProblem("")).toBeNull();
    expect(postalCodeProblem("  sw1a 1aa ")).toBeNull();
    expect(postalCodeProblem("K1A-0B1")).toBeNull();
    expect(normalizePostalCode("  sw1a   1aa ")).toBe("SW1A 1AA");
    expect(normalizePostalCode("75008")).toBe("75008");
  });

  test("refuses malformed or excessive values instead of publishing them", () => {
    for (const value of ["A", "-78701", "78701_", "78701<script>", "123456789012345678901"]) {
      expect(postalCodeProblem(value)).not.toBeNull();
    }
  });

  test("the public location combines country and postal code, with legacy location as fallback", () => {
    expect(publicLocation({ country: "United States", location: "Austin", postal_code: "78701" })).toBe("United States · 78701");
    expect(publicLocation({ location: "Austin", postal_code: "78701" })).toBe("Austin · 78701");
    expect(publicLocation({ country: "Canada" })).toBe("Canada");
  });
});

describe("P2P regional cash search", () => {
  const seller = { country: "United States", location: "Austin", postal_code: "78701" };

  test("matches country, existing region text and full or partial postal codes", () => {
    for (const query of ["united states", "Austin", "78701", "787", " 787-01 "]) {
      expect(locationMatches(seller, query)).toBe(true);
    }
  });

  test("handles case, accents and international postal punctuation", () => {
    expect(locationMatches({ country: "São Paulo", postal_code: "01310-100" }, "sao paulo")).toBe(true);
    expect(locationMatches({ country: "United Kingdom", postal_code: "SW1A 1AA" }, "sw1a1aa")).toBe(true);
  });

  test("does not invent a match for a missing profile or another region", () => {
    expect(locationMatches(seller, "90210")).toBe(false);
    expect(locationMatches(undefined, "Austin")).toBe(false);
    expect(locationMatches(undefined, "")).toBe(true);
  });
});
