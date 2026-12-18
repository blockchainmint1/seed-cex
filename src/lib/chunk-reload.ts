/**
 * After a new version is published, a tab left open can ask for page files that no
 * longer exist. Seeds reloads that tab once to pick up the new version.
 *
 * While that reload is on its way the page's own loader still fails for a moment
 * (the missing file comes back empty), which used to flash "This page didn't load"
 * and fill the error log with "reading 'component'" entries. This module is the one
 * place that knows a reload is under way, so the error screen and the error log can
 * stay quiet for it. Browser-only state; never set on the server.
 */
export const CHUNK_RELOAD_KEY = "seeds-chunk-reload";
/** Reload at most once a minute, so a file that is really gone can never loop. */
export const CHUNK_RELOAD_GAP_MS = 60_000;

/** True when no reload for a missing page file happened in the last minute. */
export function chunkReloadDue(lastAt: number, now: number): boolean {
  if (!Number.isFinite(lastAt) || lastAt <= 0 || lastAt > now) return true;
  return now - lastAt >= CHUNK_RELOAD_GAP_MS;
}

let reloading = false;
export function markChunkReloading(): void { reloading = true; }
export function chunkReloading(): boolean { return reloading; }
