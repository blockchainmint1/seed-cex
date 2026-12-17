// Audit HD1: Seeds' pages must not be shown inside another website's frame
// (clickjacking of approvals, PIN entry and the admin console). Applied to HTML
// pages on every address except Lovable's own preview addresses and localhost,
// because the editor shows the preview inside a frame.

const PREVIEW_SUFFIXES = [".lovable.app", ".gpt-eng.com", ".gptengineer.run"];
const LIVE_PREVIEW_SUFFIXES = [".lovableproject.com", ".lovableproject-dev.com"];

/** True for the editor's preview addresses and local development. Anything else is treated as the live site. */
export function isPreviewHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === "localhost" || h === "127.0.0.1") return true;
  if (LIVE_PREVIEW_SUFFIXES.some((s) => h.endsWith(s))) return true;
  const suffix = PREVIEW_SUFFIXES.find((s) => h.endsWith(s));
  if (!suffix) return false;
  const labels = h.slice(0, -suffix.length).split(".");
  const first = labels[0] ?? "";
  if (/^(?:id-preview|preview)(?:-[a-z0-9]+)?--.+$/.test(first)) return true;
  if (/^project--[0-9a-f-]{36}-dev$/.test(first) && labels.length === 1) return true;
  return /^live--[0-9a-f-]{36}(?:-thr[_-][a-z0-9]+)?$/.test(first) && labels.length === 2;
}

export const FRAME_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ["x-frame-options", "DENY"],
  ["content-security-policy", "frame-ancestors 'none'"],
  ["permissions-policy", "camera=(), microphone=(), geolocation=()"],
];

/** Headers to add to this response: only HTML pages on the live site, never replacing a stricter one already set. */
export function frameHeadersFor(hostname: string, contentType: string | null, has: (name: string) => boolean): Array<readonly [string, string]> {
  if (isPreviewHost(hostname)) return [];
  if (!(contentType ?? "").toLowerCase().startsWith("text/html")) return [];
  return FRAME_HEADERS.filter(([name]) => !has(name));
}
