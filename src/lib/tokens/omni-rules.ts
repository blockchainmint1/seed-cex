import { canonicalTokenAmount, parseTokenUnits, type TokenTerms } from "./rules";

export type OmniDecodedAction = {
  type_int?: number;
  sendingaddress?: string;
  ecosystem?: string;
  propertytype?: string;
  category?: string;
  subcategory?: string;
  propertyname?: string;
  url?: string;
  data?: string;
  amount?: string;
};

export function issuanceDecodeProblem(decoded: OmniDecodedAction | null, terms: TokenTerms, issuer: string): string | null {
  if (!decoded) return "the node could not read the issuance back";
  if (decoded.type_int !== (terms.kind === "fixed" ? 50 : 54)) return "it would create the wrong supply type";
  if (decoded.sendingaddress !== issuer) return "it would use a different issuer";
  if (decoded.ecosystem !== "main") return "it would use a different ecosystem";
  if (decoded.propertytype !== (terms.divisible ? "divisible" : "indivisible")) return "it would use different divisibility";
  if (decoded.propertyname !== terms.name || decoded.category !== terms.category || decoded.subcategory !== terms.subcategory) return "its name or category does not match";
  if ((decoded.url ?? "") !== terms.url || (decoded.data ?? "") !== terms.data) return "its website or notes do not match";
  if (terms.kind === "fixed") {
    try {
      const expected = parseTokenUnits(terms.initialSupply, terms.divisible);
      const actual = parseTokenUnits(decoded.amount ?? "", terms.divisible);
      if (actual !== expected) return "it would create a different initial supply";
    } catch { return "its initial supply is unreadable"; }
  } else if (parseTokenUnits(terms.initialSupply, terms.divisible) !== 0n) return "managed issuance must start at zero";
  if (canonicalTokenAmount(terms.initialSupply, terms.divisible) !== terms.initialSupply) return "the approved supply is not canonical";
  return null;
}
