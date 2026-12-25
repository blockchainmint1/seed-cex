/**
 * Address of the sign-in service whose tokens /mcp accepts (pure, tested).
 * A managed project is named by its 20-character ref and lives at <ref>.supabase.co.
 * A self-hosted backend has no such ref: its sign-in service answers under the site's own
 * backend address, and a made-up <name>.supabase.co must never be trusted in its place.
 */
const MANAGED_REF = /^[a-z0-9]{20}$/;

export function signInIssuer(projectRef: string | undefined, backendUrl: string | undefined): string {
  const ref = projectRef?.trim() ?? "";
  if (MANAGED_REF.test(ref)) return `https://${ref}.supabase.co/auth/v1`;
  const base = backendUrl?.trim().replace(/\/+$/, "") ?? "";
  if (/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(base)) return `${base}/auth/v1`;
  return "https://project-ref-unset.supabase.co/auth/v1";
}
