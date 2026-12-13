export type TokenKind = "fixed" | "managed";
export type TokenTermsInput = {
  kind: TokenKind;
  name: string;
  category: string;
  subcategory: string;
  url: string;
  notes: string;
  iconUrl: string;
  divisible: boolean;
  initialSupply: string;
};
export type TokenTerms = Omit<TokenTermsInput, "notes" | "iconUrl" | "initialSupply"> & {
  data: string;
  /** Canonical whole-token amount. Managed issuance always starts at zero. */
  initialSupply: string;
};

const MAX_OMNI_UNITS = 9_223_372_036_854_775_807n;
const bytes = (value: string) => new TextEncoder().encode(value).length;

export function parseTokenUnits(value: string, divisible: boolean): bigint {
  const text = value.trim();
  if (!/^\d+(?:\.\d+)?$/.test(text)) throw new Error("Enter a valid non-negative supply.");
  const [whole = "0", fraction = ""] = text.split(".");
  if (!divisible && fraction) throw new Error("Whole-unit tokens cannot have a decimal supply.");
  if (fraction.length > 8) throw new Error("Divisible tokens allow at most 8 decimal places.");
  const units = divisible ? BigInt(whole + fraction.padEnd(8, "0")) : BigInt(whole);
  if (units > MAX_OMNI_UNITS) throw new Error("That supply is above Omni Layer's limit.");
  return units;
}

export function canonicalTokenAmount(value: string, divisible: boolean): string {
  const units = parseTokenUnits(value, divisible);
  if (!divisible) return units.toString();
  const whole = units / 100_000_000n;
  const fraction = (units % 100_000_000n).toString().padStart(8, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

export function tokenDataWithIcon(notes: string, iconUrl: string): string {
  const note = notes.trim();
  const icon = iconUrl.trim();
  if (!icon) return note;
  return JSON.stringify({ ...(note ? { note } : {}), icon });
}

function validHttps(value: string): boolean {
  if (!value) return true;
  try { return new URL(value).protocol === "https:"; } catch { return false; }
}

export function tokenTermsProblem(input: TokenTermsInput): string | null {
  try { normalizeTokenTerms(input); return null; } catch (error) { return error instanceof Error ? error.message : "Check the token details."; }
}

export function normalizeTokenTerms(input: TokenTermsInput): TokenTerms {
  if (input.kind !== "fixed" && input.kind !== "managed") throw new Error("Choose fixed or managed supply.");
  const name = input.name.trim();
  const category = input.category.trim();
  const subcategory = input.subcategory.trim();
  const url = input.url.trim();
  const iconUrl = input.iconUrl.trim();
  if (!name) throw new Error("Give your token a name.");
  for (const [label, value, max] of [["Name", name, 80], ["Category", category, 80], ["Subcategory", subcategory, 80], ["Website", url, 255], ["Icon URL", iconUrl, 255]] as const) {
    if (bytes(value) > max) throw new Error(`${label} must be ${max} bytes or less.`);
  }
  if (!validHttps(url)) throw new Error("Use a complete https:// website address, or leave it blank.");
  if (!validHttps(iconUrl)) throw new Error("Use a complete https:// icon address, or upload an image.");
  const data = tokenDataWithIcon(input.notes, iconUrl);
  if (bytes(data) > 255) throw new Error("The notes and icon URL together must fit in 255 bytes on chain.");
  const initialSupply = canonicalTokenAmount(input.kind === "fixed" ? input.initialSupply : "0", input.divisible);
  if (input.kind === "fixed" && parseTokenUnits(initialSupply, input.divisible) <= 0n) throw new Error("A fixed-supply token needs an initial supply above zero.");
  return { kind: input.kind, name, category, subcategory, url, data, divisible: input.divisible, initialSupply };
}

export function canonicalTermsForHash(terms: TokenTerms): string {
  return JSON.stringify({
    ecosystem: 1,
    kind: terms.kind,
    name: terms.name,
    category: terms.category,
    subcategory: terms.subcategory,
    url: terms.url,
    data: terms.data,
    divisible: terms.divisible,
    initialSupply: terms.initialSupply,
  });
}

export function shortAddress(address: string): string {
  return address.length > 18 ? `${address.slice(0, 8)}…${address.slice(-6)}` : address;
}
