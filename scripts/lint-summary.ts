// Reads ESLint's JSON output for scripts/lint-baseline.sh. Formatting is the prettier/prettier rule.
import { readFileSync } from "node:fs";

type Message = { ruleId: string | null; severity: number; message: string };
type FileResult = { filePath: string; messages: Message[] };
const read = (path: string): FileResult[] => JSON.parse(readFileSync(path, "utf8"));
const FORMATTING = "prettier/prettier";
const [mode, ...args] = process.argv.slice(2);

function counts(files: FileResult[]) {
  const all = files.flatMap((f) => f.messages);
  const rest = all.filter((m) => m.ruleId !== FORMATTING);
  const byRule = new Map<string, number>();
  for (const m of rest) byRule.set(m.ruleId ?? "(no rule)", (byRule.get(m.ruleId ?? "(no rule)") ?? 0) + 1);
  return {
    files: files.length,
    formatting: all.length - rest.length,
    formattingFiles: files.filter((f) => f.messages.some((m) => m.ruleId === FORMATTING)).length,
    errors: rest.filter((m) => m.severity === 2).length,
    warnings: rest.filter((m) => m.severity === 1).length,
    byRule: [...byRule.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
  };
}

if (mode === "all") {
  const c = counts(read(args[0]!));
  console.log(`${c.files} files linted`);
  console.log(`Formatting (${FORMATTING}): ${c.formatting} in ${c.formattingFiles} files`);
  console.log(`Everything else: ${c.errors} errors, ${c.warnings} warnings`);
  for (const [rule, n] of c.byRule) console.log(`  ${String(n).padStart(5)}  ${rule}`);
} else {
  const keys = (path: string, root: string) => {
    const out = new Map<string, number>();
    for (const f of read(path)) for (const m of f.messages) {
      const key = `${f.filePath.replace(root + "/", "")} | ${m.ruleId} | ${m.message}`;
      out.set(key, (out.get(key) ?? 0) + 1);
    }
    return out;
  };
  const [base, here] = [keys(args[0]!, args[1]!), keys(args[2]!, args[3]!)];
  const [b, h] = [counts(read(args[0]!)), counts(read(args[2]!))];
  console.log(`Before: ${b.files} files, ${b.errors} errors, ${b.warnings} warnings`);
  console.log(`After:  ${h.files} files, ${h.errors} errors, ${h.warnings} warnings`);
  const added = [...here.entries()].filter(([k, n]) => n > (base.get(k) ?? 0));
  const gone = [...base.entries()].filter(([k, n]) => n > (here.get(k) ?? 0));
  for (const [k] of added) console.log(`NEW   ${k}`);
  for (const [k] of gone) console.log(`GONE  ${k}`);
  console.log(added.length ? `${added.length} new diagnostics` : "No new file, rule and message combination");
  process.exit(added.length ? 1 : 0);
}
