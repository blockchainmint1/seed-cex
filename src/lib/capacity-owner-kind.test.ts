import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The set-aside check refuses a payment whose type name it doesn't accept. A P2P
 * release ("p2p_trade") was refused for twelve days because of the "2". Every payment
 * type the code passes must satisfy the newest installed name rule.
 */
const MIGRATIONS = join(import.meta.dir, "../../drizzle/migrations");

function installedOwnerKindRule(): RegExp {
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
  let rule: string | null = null;
  for (const f of files) {
    const hits = [...readFileSync(join(MIGRATIONS, f), "utf8").matchAll(/_owner_kind!~'([^']+)'/g)];
    if (hits.length) rule = hits[hits.length - 1]![1]!;
  }
  if (!rule) throw new Error("owner-kind rule not found in migrations");
  return new RegExp(rule);
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) sourceFiles(p, out);
    else if (/\.server\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

function ownerKindsInCode(): string[] {
  const kinds = new Set<string>();
  const patterns = [
    /capacity\s*[:=]\s*\{\s*kind\s*:\s*"([^"]+)"/g,
    /(?:acquire|release)AssetCapacity\([^{)]*\{\s*kind\s*:\s*"([^"]+)"/g,
  ];
  for (const f of sourceFiles(join(import.meta.dir)))
    for (const p of patterns) for (const m of readFileSync(f, "utf8").matchAll(p)) kinds.add(m[1]!);
  return [...kinds].sort();
}

describe("payment type names accepted by the set-aside check", () => {
  const rule = installedOwnerKindRule();
  const kinds = ownerKindsInCode();

  test("a P2P release is accepted", () => {
    expect(kinds).toContain("p2p_trade");
    expect(rule.test("p2p_trade")).toBe(true);
  });

  test("every payment type the code uses is accepted", () => {
    expect(kinds.length).toBeGreaterThan(5);
    expect(kinds.filter((k) => !rule.test(k))).toEqual([]);
  });

  test("names with other characters are still refused", () => {
    for (const bad of ["P2P_trade", "p2p-trade", "p2p trade", "", "p2p_trade;x"]) expect(rule.test(bad)).toBe(false);
  });
});
