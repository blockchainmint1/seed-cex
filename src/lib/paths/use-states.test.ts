/** Test helper: run a test file with chosen path switches, and put the defaults back afterwards. */
import { afterAll, beforeAll } from "bun:test";
import { PATHS, type PathKey, type PathState } from "./registry";
import { applyPathStates } from "./state";

export const everyPath = (state: PathState): Record<PathKey, PathState> =>
  Object.fromEntries(PATHS.map((p) => [p.key, state === "testers" && !p.testerStage ? "off" : state])) as Record<PathKey, PathState>;

/** Call at the top of a test file. "open" = the state after the owner has opened every path. */
export function pathStatesForFile(states: PathState | Partial<Record<PathKey, PathState>>): void {
  beforeAll(() => applyPathStates(typeof states === "string" ? everyPath(states) : states));
  afterAll(() => applyPathStates({}));
}
