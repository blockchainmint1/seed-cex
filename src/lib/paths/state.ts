/**
 * Launch paths: the current switch for each money path (pure; no I/O).
 *
 * Every gate in the app asks pathOpenTo(key, tester). The answer comes from a snapshot of the
 * launch_paths table: the server refreshes it before each request (paths.server.ts), the browser
 * gets it with the page. Where the table has no row, or before the first read, the path's default
 * in registry.ts applies, and no default is wider than "testers": a failed read can close a path,
 * never open one.
 */
import { PATH_BY_KEY, type PathKey, type PathState } from "./registry";

let snapshot: Partial<Record<PathKey, PathState>> = {};

export function applyPathStates(states: Partial<Record<string, string>> | null | undefined): void {
  const next: Partial<Record<PathKey, PathState>> = {};
  for (const [key, state] of Object.entries(states ?? {})) {
    const def = PATH_BY_KEY[key as PathKey];
    if (!def || (state !== "off" && state !== "testers" && state !== "open")) continue;
    // A path that can't tell testers apart treats "testers" as off (see registry.testerStage).
    next[def.key] = state === "testers" && !def.testerStage ? "off" : state;
  }
  snapshot = next;
}

export function pathState(key: PathKey): PathState {
  return snapshot[key] ?? PATH_BY_KEY[key].defaultState;
}

/** May this caller use the path? `tester` = admin or early-access member. */
export function pathOpenTo(key: PathKey, tester: boolean): boolean {
  const s = pathState(key);
  return s === "open" || (s === "testers" && tester);
}

/** Open to every member. */
export function pathOpen(key: PathKey): boolean {
  return pathState(key) === "open";
}

/** For the three-stage rule files (Monero, TRON USDT, new-chain sends). */
export function pathStage(key: PathKey): "review" | "testers" | "open" {
  const s = pathState(key);
  return s === "off" ? "review" : s;
}

/** Tests only: run `fn` with these states, then put the snapshot back. */
export function withPathStates<T>(states: Partial<Record<PathKey, PathState>>, fn: () => T): T {
  const before = snapshot;
  snapshot = { ...before, ...states };
  try { return fn(); } finally { snapshot = before; }
}
