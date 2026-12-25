/**
 * Launch paths (server-only): reads the switches into the snapshot every gate asks, and saves
 * an admin's change with its history line.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { PATHS, PATH_BY_KEY, pathChangeProblem, type PathKey, type PathState } from "./registry";
import { applyPathStates, pathState } from "./state";

/** How long one read is trusted. A change in the admin page reaches every gate within this time. */
export const PATH_REFRESH_MS = 5_000;
let loadedAt = 0;
let inflight: Promise<void> | null = null;

async function load(): Promise<void> {
  const { data, error } = await supabaseAdmin.from("launch_paths").select("key, state");
  if (error) {
    // Keep what we had (or the defaults, before the first read) and try again in a second.
    console.error("[paths] couldn't read the switches", error.message);
    loadedAt = Date.now() - PATH_REFRESH_MS + 1_000;
    return;
  }
  applyPathStates(Object.fromEntries((data ?? []).map((r) => [r.key, r.state])));
  loadedAt = Date.now();
}

/** Awaited before every request (src/start.ts), so no gate decides on a snapshot older than PATH_REFRESH_MS. */
export async function refreshPaths(force = false): Promise<void> {
  if (!force && Date.now() - loadedAt < PATH_REFRESH_MS) return;
  inflight ??= load().finally(() => { inflight = null; });
  return inflight;
}

/** For the browser: state only, never notes. */
export async function publicPathStates(): Promise<Record<PathKey, PathState>> {
  await refreshPaths();
  return Object.fromEntries(PATHS.map((p) => [p.key, pathState(p.key)])) as Record<PathKey, PathState>;
}

export type PathRow = { key: PathKey; state: PathState; notes: string; testedAt: string | null; updatedAt: string | null; saved: boolean };
export type PathEvent = { key: string; from: string | null; to: string; tested: boolean; note: string; at: string; by: string };

export async function adminPaths(): Promise<{ rows: PathRow[]; events: PathEvent[] }> {
  const [rows, events] = await Promise.all([
    supabaseAdmin.from("launch_paths").select("key, state, notes, tested_at, updated_at"),
    supabaseAdmin.from("launch_path_events").select("key, from_state, to_state, tested, note, actor_id, created_at").order("created_at", { ascending: false }).limit(200),
  ]);
  if (rows.error || events.error) throw new Error("Couldn't read the paths. Nothing was changed.");
  const saved = new Map((rows.data ?? []).map((r) => [r.key, r]));
  const actors = [...new Set((events.data ?? []).map((e) => e.actor_id))];
  const { data: names } = actors.length ? await supabaseAdmin.from("profiles").select("id, display_name").in("id", actors) : { data: [] };
  const nameOf = new Map((names ?? []).map((n) => [n.id, n.display_name ?? "An admin"]));
  return {
    rows: PATHS.map((p) => {
      const r = saved.get(p.key);
      const state = r && (r.state === "off" || r.state === "testers" || r.state === "open") ? r.state : p.defaultState;
      return { key: p.key, state: state === "testers" && !p.testerStage ? "off" : state, notes: r?.notes ?? "", testedAt: r?.tested_at ?? null, updatedAt: r?.updated_at ?? null, saved: Boolean(r) };
    }),
    events: (events.data ?? []).map((e) => ({ key: e.key, from: e.from_state, to: e.to_state, tested: e.tested, note: e.note, at: e.created_at, by: nameOf.get(e.actor_id) ?? "An admin" })),
  };
}

export async function savePath(adminId: string, input: { key: string; state: string; notes: string; tested: boolean }): Promise<{ key: PathKey; state: PathState }> {
  const problem = pathChangeProblem(input);
  if (problem) throw new Error(problem);
  const { data, error } = await supabaseAdmin.rpc("set_launch_path", { _actor: adminId, _key: input.key, _state: input.state, _notes: input.notes.trim(), _tested: input.tested });
  if (error || data !== "ok") {
    console.error("[paths] save failed", error?.message ?? data);
    throw new Error(data === "not_admin" ? "Only an admin can change a path." : "Couldn't save the path. Nothing was changed.");
  }
  console.info("[paths] changed", { key: input.key, state: input.state, by: adminId, tested: input.tested });
  await refreshPaths(true);
  return { key: PATH_BY_KEY[input.key as PathKey].key, state: input.state as PathState };
}
