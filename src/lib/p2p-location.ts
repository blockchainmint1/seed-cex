/** Public seller location rules for local P2P cash searches (pure, tested). */
export type P2pLocationFields = {
  country?: string | null;
  location?: string | null;
  postal_code?: string | null;
};

const POSTAL_CODE = /^[A-Za-z0-9][A-Za-z0-9 -]*[A-Za-z0-9]$/;

export function postalCodeProblem(value: string): string | null {
  const clean = value.trim();
  if (!clean) return null;
  return clean.length >= 2 && clean.length <= 20 && POSTAL_CODE.test(clean)
    ? null
    : "Use 2–20 letters, numbers, spaces or hyphens.";
}

/** Stored in the customary upper-case form; matching remains case-insensitive. */
export function normalizePostalCode(value: string): string {
  return value.trim().replace(/\s+/g, " ").toUpperCase();
}

const fold = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const compact = (value: string) => fold(value).replace(/[^a-z0-9]/g, "");

/** Country wins over the older free-form location, matching the existing seller page. */
export function publicLocation(profile: P2pLocationFields): string {
  return [profile.country?.trim() || profile.location?.trim() || "", profile.postal_code?.trim() || ""]
    .filter(Boolean)
    .join(" · ");
}

/** Country, legacy location and postal prefixes all match; punctuation in a postal code is optional. */
export function locationMatches(profile: P2pLocationFields | undefined, query: string): boolean {
  const wanted = fold(query);
  if (!wanted) return true;
  if (!profile) return false;
  const values = [profile.country, profile.location, profile.postal_code]
    .filter((value): value is string => typeof value === "string" && Boolean(value.trim()));
  if (values.some((value) => fold(value).includes(wanted))) return true;
  const postal = compact(profile.postal_code ?? "");
  const typed = compact(query);
  return typed.length >= 2 && postal.includes(typed);
}
