# Launch paths

- `registry.ts` is the list of every money path the owner switches: name, what it opens, the funded test steps, and `defaultState` (what production ran on Dec 25 2026). Adding a path = one entry here plus a gate that calls `pathOpenTo("key", tester)`.
- `state.ts` holds the in-memory snapshot every gate reads. It is synchronous on purpose so pure rule files can ask it. Never import the database here.
- `paths.server.ts` reads `launch_paths` into the snapshot. `src/start.ts` awaits `refreshPaths()` before every request (5-second freshness); the browser gets the states from the root route loader. A failed read keeps the last snapshot, or the defaults before the first read.
- Saves go through `set_launch_path` (migration 0286): admin role checked in the database, one history row per save, history is append-only.
- A path with `testerStage: false` can't tell an early-access member from anyone else at its gate (BTC / TSD book, P2P USDC mirror). It offers Off and Open only; a stored "testers" is read as off.
- Tests: default states are the shipped ones. A test that needs other states uses `usePathStates(...)` (whole file) or `withPathStates(...)` (one block) and never leaves the snapshot changed.
- Not paths: Seeds AI real buying (its own switches in Admin → Seeds AI), Seeds Lend and the welcome gift (locked in code).
