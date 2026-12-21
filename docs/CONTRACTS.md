# RonnAge – package contracts

Technical contract between workspace packages (state after M2; milestone specs in
`docs/milestones/`). The public contract is what each
package's `src/index.ts` exports. Adding exports is fine; changing or removing an existing export
means updating every consumer and this file in the same change.

## Toolchain facts (verified)

- Run pnpm as `npx --yes pnpm@12.30.1 <args>`. It is not installed globally, and Node 26 has no corepack.
- Add dependencies with `$P --filter <pkg> add <dep>` (quote `'@ronnage/x@workspace:*'` in zsh) and
  commit the updated `pnpm-lock.yaml`; CI installs with `--frozen-lockfile`.
- pnpm 12 treats unapproved dependency build scripts as a fatal error (`ERR_PNPM_IGNORED_BUILDS`).
  Approvals live in `pnpm-workspace.yaml` under `allowBuilds`: esbuild is allowed, msgpackr-extract
  is denied (msgpackr falls back to pure JS).
- **TypeScript:** `tsc` is TS 7.1 (native). TS 7 ships no JS compiler API, so typescript-eslint
  runs on classic TS 6.0. That setup is isolated in `tools/eslint-config`, which is a root-owned
  package. dependency-cruiser 18.9 works with TS 7.
- `tsconfig.base.json` uses `module: preserve` and `moduleResolution: bundler`, so imports are
  **extensionless** (`./world`, not `./world.js`). tsx, Vite, Vitest and tsup all handle this.
  `types` defaults to `[]`, so a package that needs Node types sets `"types": ["node"]`. The pure
  packages (sim, protocol, shared, content-schema) have no Node or DOM types on purpose.
- Workspace packages export TS source (`"exports": { ".": "./src/index.ts" }`) and have no build step.
- **@colyseus/schema 5:** use the `schema({...}, 'Name')` builder with `t.*` fields
  (`t.array('string')` takes a type name, not a builder). **Do not use decorators.** They would
  need `experimentalDecorators` and `useDefineForClassFields: false`, which the base config does
  not set. Schema types: `type X = SchemaType<typeof X>`.
- **Colyseus 0.18** (`@colyseus/core` 0.18.30, from installed types):
  - Game loop: `this.setTimestep(cb, delayMs)` (`setSimulationInterval` is a deprecated alias),
    or `setFixedTimestep`.
  - Validated messages: `messages = { type: validate(zodSchema, (client, msg, ctx) => …) }`, or
    `onMessage(type, standardSchema, cb)`. Zod 4 schemas work because they implement Standard Schema.
  - Rate limit: the `maxMessagesPerSecond` room property.
  - Server setup: `new Server({ transport: new WebSocketTransport(), express: (app) => … })` or
    `defineServer`/`defineRoom`. Rejecting a join: `throw new ServerError(code, message)` in
    `onAuth`/`onJoin`.
  - The routers `createRouter`/`createEndpoint` also exist.
- **@colyseus/sdk 0.18.10:** endpoints with a path prefix work. `new Client('https://host/ws')`
  keeps `pathname` for both the HTTP matchmaking calls and the WebSocket URLs. It runs in Node 26
  as is (global `fetch`/`WebSocket`); `tools/e2e` and `tools/loadtest` use it there. State
  without schema classes is decoded through reflection.
- **@colyseus/schema 5 views (M2, verified with Schema 5.0.53 / core 0.18.30 / sdk 0.18.10):**
  `t.map(X).view()` + `client.view = new StateView()` + `view.add(item)` / `view.remove(item)`
  deliver `onAdd`/`onRemove` to exactly that client; deleting an element from a view-tagged map
  removes it from every view; `view.remove()` of an unknown ref is a no-op; a re-created instance
  is invisible until added. `t.quantized({min, max, bits: 16})` and `t.angle()` decode through SDK
  reflection (an angle arrives wrapped into `[0, 2π)`), and a quantised field reads back the
  dequantised value on the server too (never compare the sim value with the Schema field).
- **PNG without dependencies (M2):** `tools/map-gen` writes the tileset images with its own tiny
  PNG encoder. PNG pixel data and the base64 tile layers of the `.tmj` are compressed by the
  deterministic deflate encoder in `tools/map-gen/src/deflate.ts`; only `zlib.crc32` comes from
  `node:zlib`. Do not switch to `node:zlib` `deflateSync`: its compressed bytes are not guaranteed
  identical across machines/Node versions, and CI ("Generated map is up to date") requires a
  byte-identical regenerated map. No image library, no downloaded assets.
- **Zod 4:** `z.record(key, value)` takes two arguments. Use `z.strictObject` and `z.url()`/`z.uuid()`
  (top-level format helpers). The issue type is `z.core.$ZodIssue`.
- **Metrics:** `prom-client` is deprecated upstream ("replaced by @prometheus-io/client"), so the
  server depends on `@prometheus-io/client` 0.16.1. It has the same API (`Registry`, `Histogram`,
  `Gauge`, `collectDefaultMetrics`).
- **Server production build:** `tsup` bundles `@ronnage/*` and leaves npm dependencies external.
  `npx --yes pnpm@12.30.1 --filter @ronnage/server deploy --prod <dir>` works with no extra
  config and produces a prod-only `node_modules` (verified). Run migrations through
  `drizzle-orm/node-postgres/migrator`; drizzle-kit is a devDependency only.
- **Password hashing:** `@node-rs/argon2` 2.2.2 ships prebuilt napi binaries as optional
  dependencies per platform (incl. `linux-x64-musl` and `linux-arm64-musl` for the Alpine image),
  so it needs no build script and no `allowBuilds` entry. Argon2id with m=19456 KiB, t=2, p=1.
  Pure-WASM fallback if a platform ever lacks a binary: `hash-wasm` (slower).
- **JWT / cookies:** `jose` 6 (HS256, `SignJWT`/`jwtVerify`), `cookie` 2 (`parseCookie`,
  `stringifySetCookie`).
- **E2E:** `tools/e2e` runs on Node 26 with tsx; Node has global `fetch` and `WebSocket`, so
  `@colyseus/sdk` works in Node without extra packages. `Response.headers.getSetCookie()` returns
  every `Set-Cookie` header separately.
- **App version:** `import v from '../../../version.json' with { type: 'json' }` works in tsc, tsx
  and the tsup bundle (verified). The client gets `__APP_VERSION__` from a Vite `define`
  (already in `apps/client/vite.config.ts`).

## Packages and contracts

| Package                   | Path                    | Public contract (src/index.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@ronnage/sim`            | packages/sim            | Core: `EntityId`, `ComponentDef`/`defineComponent`, `World`/`createWorld(bus?)`, `SimEvents` (augmentable) / `EventBus`/`createEventBus`, `Rng`/`createRng(seed)`, `Clock`/`ManualClock`/`createManualClock`, `SimContext`, `PHASES`/`SystemDef`/`Scheduler`/`createScheduler`, `Command`/`CommandHandler`/`CommandResult`, `GameModule` (PRD §5), `ModuleRegistry`/`createModuleRegistry`/`ModuleRegistryError`, `Simulation`/`createSimulation(options)`/`TickReport`/`SimConfigError`, `GAME_MODULES` (M1: `spatial`, `presence`), `xoshiro128ss` (raw generator, for reference-vector tests). Module APIs (M1): `spatialModule`, `Position` (`spatial.position` `{x, z, heading}`), `isInsideZone`, `zoneSpawnPosition`; `presenceModule`, `Player` (`presence.player` `{characterId, name, classId}`), `PRESENCE_COMMANDS`, `PRESENCE_ERRORS`, `SpawnPayload`, `DespawnPayload`, `DespawnReason`, `findPlayerEntity`; events `presence.player_entered` / `presence.player_left` (augment `SimEvents`). `modules/_template` is not registered. Subpath `@ronnage/sim/testing`: `createTestContent`, `createTestSimulation`, `runTicks`, `eventLog`. **M2:** `SimProfiler` + `profiled(ctx, section, fn)` (`SimulationOptions.profiler`, timing only, never changes results); `GAME_MODULES` = `spatial`, `presence`, `movement`, `aoi`. `spatial`: `InZone` (`spatial.in_zone` `{zoneId}`), `NavGrid`/`GridCell`/`Point2`, `navGridFor(content, zoneId)` (WeakMap-cached; zone without map = all walkable 0.5 m cells), `cellAt`, `cellCenter`, `isCellWalkable`, `isWalkable`, `nearestWalkable(grid, x, z, radiusM)`. `presence.spawn` uses a saved position only if inside the zone **and** walkable, and adds `InZone`. `movement` (dependsOn `spatial`): `movementModule`, `MovePath` (`movement.path` `{waypoints, speed, seq}`), `isMoving`, `findPath`, `hasLineOfSight`, `smoothPath`, `STEP_COST`, `MOVEMENT_COMMANDS` (`movement.move_to`, `movement.stop`), `MOVEMENT_ERRORS`, `MoveToPayload`, `StopPayload`, `StopReason`, `PATH_SEARCH_SECTION`; events `movement.started` / `movement.stopped`. `aoi` (dependsOn `spatial`, `presence`): `aoiModule`, `AoiCell` (`aoi.cell`), `AoiObserver` (`aoi.observer {visible}`), `visibleTo(world, observer)`, `aoiStats(world)`; events `aoi.entered` / `aoi.left`. |
| `@ronnage/protocol`       | packages/protocol       | `PROTOCOL_VERSION`, `ZONE_ROOM_NAME`, `COLYSEUS_PATH_PREFIX`, `JoinOptionsSchema`, `CLIENT_MESSAGE_SCHEMAS` (all PRD §9 C→S messages), `ClientMessage<K>`, `parseClientMessage`, `ERROR_CODES` (`{code, i18nKey}`), `findErrorByCode`, `parseJoinOptions`, `CLIENT_MESSAGE_RATE_LIMITS`, `PROTOCOL_LIMITS`, `CHAT_CHANNELS`, `ServerMessages`/`ServerMessage<K>` (S→C payload types incl. `welcome` + `ZoneInfo`, `self`, `error`). M1: `API_PATH_PREFIX`, `MAX_ACCESS_TOKEN_LENGTH`; `http.ts`: `API_ROUTES`, `AUTH_LIMITS`, `REFRESH_COOKIE_NAME`/`REFRESH_COOKIE_PATH`, `CSRF_HEADER`/`CSRF_HEADER_VALUE`, `HTTP_ERRORS` + `httpErrorBody`/`HttpErrorBodySchema`, `normalizeEmail`, `codePointLength`, `checkCredentials`, request/response schemas (`RegisterRequestSchema`, `LoginRequestSchema`, `SessionResponseSchema`, `CharacterListResponseSchema`, `CreateCharacterRequestSchema`/`CreateCharacterResponseSchema`, `MetaResponseSchema`, …); `state.ts`: `ZoneStateView`, `PlayerStateView`, `ReadonlyStateMap`, `playerKey`. **M2 (protocol v3):** `move_to {x, z, seq?}`, `stop {seq?}` (rate limits 10/s, 5/s), `PathMessage`, `MoveRejectedMessage`, `MOVE_REJECT_REASONS` (→ i18n keys) / `MoveRejectReason`, `WelcomeMessage.playerSpeedMps`, `PROTOCOL_LIMITS.maxPathPoints` (64), `STATE_POSITION_MAX_M` (1024), `PlayerStateView.moving`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `@ronnage/content-schema` | packages/content-schema | Id schemas (`MobId`…), `I18nKey`, entity schemas (`MobSchema`, `ItemSchema`, `SkillSchema`, `DropTableSchema`, `ZoneSchema`, `ClassSchema`, `ShopSchema`), `BalanceSchema`, `I18nCatalogSchema`, `CurrencyId`, `CONTENT_COLLECTIONS` (bundle key = content folder), `CONTENT_ID_PREFIXES`, `ContentBundleSchema`/`ContentBundle`, `parseContentBundle`. `balance.currency` is required. M1: `HexColor`, `ClassSchema.description_key` + `appearance.color`, `BalanceSchema.character` (`CharacterRulesSchema`/`CharacterRules`: `max_per_account`, `name.{min_length,max_length}`, `reserved_names`). **M2:** `maps.ts`: `MapId`, `MAP_CELL_SIZE_M` (0.5), `SCENE_GROUND_CELL_SIZE_M` (1), `GROUND_TYPES`, `PROP_MODELS`, `NavGridSchema`, `GroundGridSchema`, `MapSpawnSchema`, `MapAreaSchema`, `MapPropSchema`, `ZoneMapSchema`/`ZoneMap`, `ZoneScene` (= `ZoneMap` without `nav`), RLE helpers `decodeBlockedRuns`/`encodeBlockedRuns`/`decodeGroundRuns`/`encodeGroundRuns`; `ZoneSchema.map` (optional map id), `MAX_ZONE_EXTENT_M` (1024, zone sizes capped), `BalanceSchema.movement` (`MovementRulesSchema`) and `.aoi` (`AoiRulesSchema`) required; `CONTENT_FORMAT_VERSION = 2`, `ContentBundle.maps`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `@ronnage/shared`         | packages/shared         | `xpToNext(level, curve)`, `buildXpTable(curve)`, `levelForTotalXp(xp, curve)`, `totalXpForLevel(level, curve)`: pure functions driven by `balance.yaml`. M1: `validateCharacterName(raw, rules)`, `characterNameRules(balance.character)`, `characterNameKey` (uniqueness key, NFC + Czech lower case), `foldCharacterName` (reserved-name check).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `@ronnage/content-build`  | tools/content-build     | `checkContent(dir)`, `buildContent({contentDir, outFile})` → `ContentResult`, `formatIssues`, `ContentIssue` (with optional `line`), `checkIcuMessage`, `flattenCatalog`, `REQUIRED_I18N_KEYS`. CLI: `src/cli.ts check\|build`. **M2:** Tiled contract (`TILED_LAYERS`, `TILED_PROP_PROPERTIES`, `TILED_GID_MASK`, `Tiled*Schema`), `importTiledMap(data, file, mapId)` → `MapImportResult`, zone ↔ map checks (`checkZoneAgainstMap`, `decodeNav`, `floodFill`, `isWalkableAt`, `cellIndexAt`; importer helpers `roundMm`, `groundTypeAt`); every `content/maps/*.tmj` becomes `bundle.maps['map.<stem>']`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `@ronnage/sim-runner`     | tools/sim-runner        | `Invariant`, `runSimulation(options)` → `RunResult` (`eventCount`, FNV-1a `digest`), `DEFAULT_INVARIANTS`, `SIM_ERROR`, `RunOptions.maxViolations`, **M2:** `RunOptions.afterTick(sim, report)`. Internal modules (not re-exported from index.ts): `scenario.ts` (`idle` / `walkers`, `evaluateMoves`), `invariants.ts` (`createMovementInvariants`: `positions_walkable`, `speed_bounded`, `aoi_self_visible`, `aoi_symmetric`, fresh per run), `nav.ts` (own decoding of the zone grid, independent of `spatial`). CLI: `src/cli.ts --ticks --seed --tick-ms\|--hz --bundle --scenario idle\|walkers --walkers <n> --help`; exit 0 OK, 1 violation/sim error/failed walker spawn/< 50 % moves accepted, 2 bad args/bundle. **M3:** every scenario enqueues `spawn.populate {zoneId}` (actor null) in tick 1 (`ScenarioSummary.populate` = `ok` or the reason; a failure exits 1); `createCombatInvariants(content)` = `hp_valid` (integer hp in 0..maxHp, `Dead` ⇔ hp 0), `mob_count_bounded` (living mobs ≤ `slotCount(content)`), `mobs_in_zone`, `no_dead_attacker`; `speed_bounded` skips entities in `vitals.respawned` of the tick; scenario `combat` (`createCombatScenario`, every 2nd walker fights: `combat.attack` on the nearest living mob every 2 s, `move_to` towards farther mobs, `vitals.respawn` when dead; `ScenarioSummary.combat` = `CombatStats`); the CLI prints wall-clock tick mean/p99/max (`TickTimer`). **M4:** `createProgressionInvariants(content)` = `progression_valid` (integer level in 1..`xp_curve.max_level`, `Experience` present, integer `0 ≤ xp < xp_to_next[level − 1]` or xp 0 at the cap, integer sp ≥ 0) in every scenario; `CombatStats` + `xpGained`, `spGained`, `levelUps`, `highestLevel` (printed by the CLI).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `@ronnage/server`         | apps/server             | Leaf. `src/config.ts` holds the env contract (below). M1: HTTP API router under `/api` (`src/http`), auth (`src/auth`), repositories (`src/persistence`), `ZoneRoom` adapter (`src/rooms`). M2: AOI → per-client `StateView`, `path`/`move_rejected`, path-search profiler, `scaleRateLimits(limits, scale)` in `src/http/rate-limit.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `@ronnage/client`         | apps/client             | Leaf. Vite config with the `/ws`, `/api` and `/health` proxy plus `__APP_VERSION__`. M2: Vite plugin `ronnageZoneScenes()` → virtual module `virtual:ronnage-zone-scenes` (`{ [zoneId]: ZoneScene }` from the content bundle, own hashed chunk; dependency-cruiser's `no-unresolvable` ignores `virtual:*` ids).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `@ronnage/e2e`            | tools/e2e               | Leaf CLI, no exports. `pnpm e2e [-- [m1\|m2\|m3\|game\|entrypoint\|all] [--base-url <url>]]` runs scenarios through the public entrypoint (fetch + `@colyseus/sdk`): `m1` (default) = the M1 flow, `m2` = movement/AOI/persistence (accounts `e2e-c`/`e2e-d@ronnage.test`, M2.md §8.3), `game` = m1 + m2 (works against `pnpm dev`), `entrypoint` = nginx container checks (assets, 404s, CORS, body limit; compose stack only), `all` = entrypoint + m1 + m2; exit 0 OK, 1 failed check, 2 bad args. Env `RONNAGE_E2E_BASE_URL`, `RONNAGE_E2E_PASSWORD` (or `tools/e2e/.env`). **M3:** scenario `m3` (`src/m3.ts`, account `e2e-e@ronnage.test`, warden): wolf kill with fight-back, corpse removal, respawn with a new id, death by `mob.ancient_stoneshell`, `move_rejected immobile`, `respawn` to (60, 140) with full HP, dead leave → alive rejoin; `game` = m1 + m2 + m3, `all` = entrypoint + m1 + m2 + m3. `ZoneClient` records `combat_events`, `vitals`, `auto_attack`, `combat_rejected`, `died` and has `mobs()`, `mob(id)`, `attack(id)` (seq from the `move_to` counter), `target(id)`, `respawn()`. **M4:** scenario `m4` (`src/m4.ts`, a fresh generated warden account `e2e-m4-<random>@ronnage.test` per run): first `progress` level 1 / xp 0, wolf kills → `xp_gain` + matching `progress`, level-up checks when reached, API level and the same `progress` after a rejoin; `game` = m1–m4, `all` = entrypoint + m1–m4. `ZoneClient` also records `progress`, `stats`, `xp_gain`, `level_up` (with the `vitals`/`combat_events` positions at arrival) and has `stop()`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `@ronnage/loadtest`       | tools/loadtest          | **M2:** bot runner. `src/index.ts` re-exports the testable logic: `parseLoadtestArgs`/`LoadtestOptions`/`USAGE`, identities (`botEmail` → `<prefix>-NNN@loadtest.ronnage.test`, `botCharacterName`, `nameVariant`, `botClassId`, `loadtestPassword`), `botGridFor`/`pickWalkTarget`/`seededRandom`, `WalkController`, metrics (`parseHistogram`, `histogramDelta`, `histogramQuantile`), `summarize`/`verdict`/`formatSummary`, `runBots`, `Bot`, `BotApi`. CLI `pnpm loadtest -- --bots --duration --base-url --ramp-ms --wander-radius --bundle --prefix --metrics-url --max-tick-p99-ms --assert-aoi --json`; exit 0 OK, 1 failure, 2 bad args/bundle. Env `RONNAGE_LOADTEST_PASSWORD` (or `tools/loadtest/.env`; default in `.env.example`, test-only). **M3:** `CombatController` (pure): `respawn` 1–3 s after `died` (retry every 5 s while dead), walking pauses while dead or auto-attacking, `--attack` (`LoadtestOptions.attack`, default off) attacks the nearest living visible mob (≤ 30 m) every 8–20 s; `BotReport.combat` / `RunSummary.combat` (attacks, starts/stops, kills, deaths, respawns, `combat_rejected` by reason; not part of the verdict; `immobile` move rejections are counted like other rejections, never failures).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `@ronnage/map-gen`        | tools/map-gen           | **M2:** `generateGreenhollow(seed?)` → `{ map, files }` (pure, seeded PRNG), layout constants of M2.md §4.4. CLI `pnpm map:generate [-- --out <dir> --seed <n>]` writes `content/maps/greenhollow.tmj`, `terrain.png`, `collision.png` (committed; CI regenerates and fails on a diff).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `@ronnage/asset-pipeline` | tools/asset-pipeline    | **M4.3:** asset pipeline (ADR 0014). `src/index.ts`: `buildAssets(options)` → `BuildReport`, `writeCredits`, `checkAssets({repoRoot})` → `AssetCheckIssue[]`, `glbNodesWithoutRole`, `parseEvidence`, `renderCredits`, `sha256`. CLI `tsx src/cli.ts build\|check\|credits [--only <recipe>,...]` (`pnpm assets:*`). Recipes in `tools/asset-pipeline/recipes/` (`packs.yaml`, `assets.yaml`). Depends only on `@ronnage/content-build` and `@ronnage/content-schema`; vitest project `asset-pipeline`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `@ronnage/eslint-config`  | tools/eslint-config     | Root-owned. Shared ESLint flat config (TS 6 for typescript-eslint).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

Sim semantics are documented in the JSDoc of `packages/sim/src/core/*.ts`. In short:

- Entity ids are allocated incrementally and never reused.
- Queries return entities in ascending id order.
- The bus is synchronous and dispatches in subscription order.
- `step()` advances the clock by one tick, dispatches queued commands in FIFO order, then runs
  systems by phase → order → module order → id. `clock.nowMs` is always `tick * tickMs` (derived,
  not accumulated), so fractional tick lengths (30/60 Hz) do not drift.
- Module order = topological order by `dependsOn`, ties broken by the smallest module id
  (code-unit order). Registration order (`GAME_MODULES`) never matters; it also fixes the
  `subscribe` (= EventBus handler) order.
- Determinism is enforced by ESLint for `packages/sim/**` and `tools/sim-runner/src/**` (except
  `cli.ts`): `Date`, `performance`, `crypto`, `process`, timers and `Math.random` are lint errors
  there (scenario PRNG = `createRng(seed ^ 0x5bd1e995)`, separate from the sim's Rng).
- Phases in M2: commands (start of tick, `movement.move_to` plans A\* synchronously) →
  `movement.advance` (update) → `aoi.update` (post_update). Resolved module order: `spatial`,
  `movement`, `presence`, `aoi` (ties by id; movement and presence both depend only on spatial).
- Module events are added through `declare module '../../core/events'`.
- Ids: module ids are snake_case (a leading `_` is allowed for `_template`); command types, system
  ids and component names are `<module_id>.<snake_case>`. Violations are a `ModuleRegistryError`
  of kind `invalid_id` (other kinds include `duplicate_component`).
- `TickReport.events` contains every event since the previous step, including events emitted
  between steps (e.g. the adapter spawning an entity on join).
- `entity.destroyed` is emitted after the components were removed.

Content conventions: the file name is the id suffix (`mobs/thornback_boar.yaml` → `mob.thornback_boar`),
i18n YAML may be nested (flattened to dotted keys), every `*_key` must exist in each locale, ICU
messages are parsed with the same parser intl-messageformat uses (plural/select need `other`).

## Integration constants (all agents)

- **Room and join (protocol v5 since M4.3, v4 since M3, v3 since M2; join options unchanged since M1):** room name `zone`. Join options:
  `{ protocolVersion: PROTOCOL_VERSION, accessToken, characterId, resume? }` (`JoinOptionsSchema`:
  `accessToken` = the JWT from login/refresh, max `MAX_ACCESS_TOKEN_LENGTH`; `characterId` = uuid;
  `resume` = optional boolean, `true` only on the client's **automatic** rejoins — additive in
  M1). `PROTOCOL_VERSION` is 5 since M4.3 (`PlayerState.appearance`, see "M4.3 contracts"); it was 4 from M3 to M4.4 (M4 only adds S→C messages; combat messages, `mobs` and player `level/hpPct/dead` in the state; 3 since M2: movement messages, quantised AOI-filtered state). `onAuth` checks, in this order, each rejecting with
  `ServerError(code, i18nKey)`:
  1. `parseJoinOptions`: version mismatch or missing options → `4001 error.outdated_client`;
     other malformed options → `4002 error.invalid_message`.
  2. Access token invalid/expired → `4004 error.unauthorized` (the client refreshes once and retries).
     M4.1: right after the token, `EmailVerificationGate.status(accountId)` (DB read, only when the
     room has a gate): `unverified` → `4007 error.email_not_verified` (fatal for the client: it shows
     the verify screen, no retry), `unknown_account` → `4004`, gate error → `4500`.
  3. Character missing or owned by another account → `4005 error.character_not_found`.
  4. Verifier/repository failure → `4500 error.server_error`.
  5. `resume: true` while another **connected** client plays the character →
     `4006 error.kicked_duplicate_login` (re-checked in `onJoin` for races: then `error 4006` +
     close 4000). The client ends as `kicked_duplicate` and offers "Vstoupit znovu"; explicit joins
     (no `resume`) always take over (ADR 0006 §4).

  The access token is not re-checked after the join. The SDK surfaces a rejection as
  `MatchMakeError` with `.code` = the protocol code.

- **Matchmaking surface:** `matchMaker.controller.exposedMethods = ['joinOrCreate', 'reconnect']`
  (`create`, `join`, `joinById` answer an error). The zone room is a singleton per process:
  `autoDispose = false`, a second instance refuses `onCreate` (ADR 0006 §7). nginx rate-limits
  `/ws/matchmake/` per client address (2 r/s, burst 20, 429).

- **Client messages → sim commands:** rate limit → Zod → the message is **dropped** if the client
  has no entity (not spawned yet, replaced, kicked). A client-originated command always carries
  `actor` = the client's entity; `actor = null` is reserved for trusted system commands.

- **Error codes vs close codes:** our `ERROR_CODES` (4001-4007, 4500) overlap Colyseus' own
  WebSocket close codes (4001 = SERVER_SHUTDOWN, 4002 = WITH_ERROR, ...). Protocol codes are only
  meaningful in a rejected join or an `error` message `{code, i18nKey}`; a leave/close code after a
  successful join is always a Colyseus code. To kick a joined client, send `error` first, then close
  with `client.leave(CloseCode.CONSENTED)` (4000); never `client.leave(<protocol code>)`. A bare
  `leave()` closes with 1005, which the SDK treats as a drop and auto-reconnects. ws keeps frame
  order, so the `error` arrives before the close; the SDK then fires `onLeave(4000)` without
  `onDrop`.
  - `4006 error.kicked_duplicate_login`: sent as `error` to the **older** connection when the same
    character joins again (another tab/device), then the server closes it. The new connection takes
    over the existing entity (same entity id, position and save version). The client must not
    auto-rejoin after it (ADR 0006): it treats 4006 as fatal and calls `room.leave(true)` at once.
    An older connection that waits for reconnection gets no `error` (no socket); its pending
    reconnection is rejected and its later automatic rejoin (`resume: true`) is refused with 4006
    at matchmaking.

- **Movement messages (M2, protocol v3, M2.md §3):**
  - C→S `move_to {x, z, seq?}` (`x`/`z` within ±`PROTOCOL_LIMITS.maxCoord`, `seq` uint32 chosen by
    the client, default 0) and `stop {seq?}`; rate limits 10/s and 5/s. The validated message is
    the sim payload unchanged (`movement.move_to` / `movement.stop`, actor = the client's entity).
  - S→C `path {seq, tick, speed, points}` to the **owner only** when `movement.started` fires:
    `points` = flattened `[x0, z0, …]`, first = position when planned, last = the (possibly
    snapped) target, at most `balance.movement.max_waypoints` ≤ `maxPathPoints` (64) points. Not
    sent for a trivial move (target within 0.01 m).
  - S→C `move_rejected {seq, reason, i18nKey}` to the owner for every failed movement command;
    `reason` ∈ `MOVE_REJECT_REASONS` (`invalid` ← `invalid_actor`/`invalid_payload`/unknown,
    `out_of_bounds`, `blocked`, `too_far`, `unreachable`, `busy`). A rejected move keeps the
    running path. The `error` message is never used for movement rejections.
  - `move_to` checks, in this order: actor, payload, inside the zone, straight distance ≤
    `max_target_distance_m`, snap to the nearest walkable cell within `snap_radius_m`, goal in
    the start's walkable region (`unreachable`, O(1), no search), search budgets (`busy`: the
    actor's own search credit, refilled at `search_credit_per_s` up to `max_search_nodes`, and
    the zone's `search_budget_per_tick`, after which every search may still expand
    `search_nodes_when_busy` nodes), A\* bounded by the path length (`too_far` when every path
    is longer than `max_path_length_m` × `GRID_PATH_SLACK`; the hard cap `max_search_nodes`
    covers that whole area, so it also means `too_far`), smoothed length ≤ `max_path_length_m`
    and ≤ `max_waypoints` points (`too_far`). `unreachable` therefore means "no path exists",
    `busy` means "retry in a moment" (ADR 0008). Speed = `balance.movement.player_speed_mps`
    (also `welcome.playerSpeedMps`). **Changed in M4.2 (ADR 0012):** path-length failures are
    `detour`, `too_far` is only the straight-line check, and a player's `move_to` may get a
    partial path – see "M4.2 contracts" below.

- **Server messages:**
  - `welcome` `{protocolVersion, serverVersion, tickRateHz, zone: ZoneInfo, playerSpeedMps}` once
    on join; `ZoneInfo` = `{id, nameKey, width, depth, spawnX, spawnZ}`.
  - `self` `{entityId}` (M1): which entry of `state.players` is the client's own character. Sent
    when the entity exists (the tick after a fresh join, immediately on a duplicate-login takeover)
    and again after a reconnection. Idempotent.
  - `error` `{code, i18nKey}`: invalid message (the client stays connected), rate limit, kick.

  Rate limits: one token bucket per client and message type (`CLIENT_MESSAGE_RATE_LIMITS`, unknown
  types share a 2/s bucket, checked before validation); excess messages are dropped and answered
  with `error.rate_limited` at most once per second per type. Colyseus' `maxMessagesPerSecond`
  (disconnect) is set to twice the sum of all limits.

- **Zone state** (`ZoneStateView` in `@ronnage/protocol`, server Schema `zone-state.ts`):
  `{zoneId, tick, playerCount, players}`. `players` is a map keyed by `playerKey(entityId)`
  (= `String(entityId)`) of `{id, name, classId, x, z, heading, moving}`. Since M2 (protocol v3):
  `x`/`z` are 16-bit quantised floats over `[0, STATE_POSITION_MAX_M = 1024]` (~1.6 cm steps;
  tests compare with ≤ 0.02 m tolerance), `heading` a 16-bit angle wrapped into `[0, 2π)` (radians
  around +Y, 0 faces +Z; interpolate along the shortest arc), `moving` = `isMoving` in the sim.
  Patch rate = tick rate (10/s).
- **AOI (M2, ADR 0007):** `players` is tagged `.view()`; every client gets its own `StateView` in
  `onJoin`, and `aoi.entered` / `aoi.left` of its character are mirrored into
  `client.view.add/remove`. A client therefore sees only players in the 3 × 3 cells of
  `balance.aoi.cell_size_m` (32 m) around its own character (cell changes only after crossing the
  border by `hysteresis_m` = 2 m), always including itself; `playerCount` counts every player in
  the zone. Takeover and reconnection rebuild the view from `visibleTo`. Deleting a `PlayerState`
  (player left) removes it from every view.
- **Zone map (M2, ADR 0007, M2.md §4):** Tiled JSON `content/maps/<name>.tmj` = map id
  `map.<name>`; one tile = one navigation cell of `MAP_CELL_SIZE_M` = 0.5 m (map property
  `cell_size_m`), x = Tiled x, z = Tiled y. Layers `ground` (tile property `ground` ∈
  `GROUND_TYPES`), `collision` (any tile = blocked), object layers `spawns` (`player_spawn`),
  `areas` (`mob_area` rectangles, snake_case names) and `props` (class = `PROP_MODELS` id,
  `rotation_deg`, `scale`, `width_m`/`depth_m`/`height_m`). content-build compiles it into
  `ContentBundle.maps[mapId]` (`nav` RLE grid, `ground` 1 m grid, spawns, areas, props) and checks
  zone ↔ map (size, walkable spawn point within 0.5 m of a `player_spawn`, NPCs and mob spawn
  centres walkable, every `mob_area` reachable from the spawn, water blocked). The server reads
  `nav`; the client gets the scene (map without `nav`) through the Vite virtual module at build
  time. Generated by `pnpm map:generate` (committed); editing in Tiled: `docs/maps.md`.

- **Reconnect / leave (ADR 0006):** an involuntary drop keeps the character in the world for
  `RECONNECT_WINDOW_S` (default 20 s, `allowReconnection`); the SDK reconnects by itself. A consented
  leave (`room.leave(true)`) despawns at once. Position is saved on leave, every
  `AUTOSAVE_INTERVAL_S` and on shutdown (`CharacterRepository.saveState`, optimistic `version`).
  Server side: `onDrop` → `allowReconnection(client, RECONNECT_WINDOW_S)` (not for replaced or
  kicked clients, during shutdown or with window 0); `onReconnect` rebinds the client, re-sends
  `self` and counts `ronnage_zone_reconnects_total`; an expired window despawns and saves with
  trigger `leave`. Saves of one character are serialised (`rooms/character-saver.ts`), so autosave
  → leave chains versions without gaps; a `version_conflict` is logged and counted, never retried.
  `CharacterSaver.save` resolves with the record version known afterwards.
  **Quick rejoin (M2):** the despawn and the leave save run one tick after `onLeave`. A join of a
  character whose previous entity is still leaving defers its spawn command until
  `presence.player_left`; the room keeps each leave position in memory (until 30 s after its save
  finished) and spawns a rejoin there with `max(loaded version, saved version)`, so a DB record
  loaded in `onAuth` before the leave save landed never resets the position or causes a
  version conflict (M2.md §6.5).
  The client shows the status `reconnecting` (`ui.reconnecting`) while the SDK reconnects.
  The SDK only auto-reconnects when the room has been joined for at least 5 s (its
  `minUptime`); an earlier drop ends the client room with 1006 while the server still keeps the
  character for the reconnect window.

- **HTTP API (M1, `API_ROUTES`):** JSON, `Cache-Control: no-store`, errors
  `{ error: { code, i18nKey, params? } }` with `HTTP_ERRORS[code].status`. Unknown `/api/*` → 404
  `not_found`. Details: `docs/milestones/M1.md` §3.

  | Route                     | Auth                         | Success                                                 | Typical errors                                                                                                                    |
  | ------------------------- | ---------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
  | `POST /api/auth/register` | –                            | 201 `RegisterResponse` (no auto-login)                  | 400 `email_invalid`/`password_too_short`/`password_too_long`/`invalid_request`, 409 `email_taken`, 429 `rate_limited`             |
  | `POST /api/auth/login`    | –                            | 200 `SessionResponse` + `Set-Cookie: ronnage_rt`        | 401 `invalid_credentials` (unknown e-mail and wrong password are identical), 403 `account_banned`, 429                            |
  | `POST /api/auth/refresh`  | cookie + `x-ronnage-csrf: 1` | 200 `SessionResponse` + rotated cookie                  | 403 `csrf_failed`, 401 `session_expired` (also after reuse → family revoked), 409 `refresh_conflict` (rotated < grace ago), 429   |
  | `POST /api/auth/logout`   | cookie + `x-ronnage-csrf: 1` | 204, cookie cleared (idempotent)                        | 403 `csrf_failed`                                                                                                                 |
  | `GET /api/meta`           | –                            | 200 `MetaResponse` (versions, classes, character rules) | –                                                                                                                                 |
  | `GET /api/characters`     | `Authorization: Bearer`      | 200 `CharacterListResponse`                             | 401 `unauthorized`                                                                                                                |
  | `POST /api/characters`    | `Authorization: Bearer`      | 201 `CreateCharacterResponse`                           | 400 `class_unknown`/`character_name_invalid`/`character_name_reserved`, 409 `character_name_taken`/`character_limit_reached`, 429 |

  CORS: Colyseus 0.18 by default echoes any `Origin` with `Allow-Credentials: true` and answers
  every `OPTIONS` with 204. `createGameServer` disables that (`disableColyseusCors()` in
  `apps/server/src/app.ts`): the client, `/ws` and `/api` are always same-origin (nginx, Vite
  proxy), so no `Access-Control-*` headers are sent and cross-origin preflights fail (ADR 0005 §6).

  Refresh cookie `ronnage_rt`: `HttpOnly; SameSite=Strict; Path=/api/auth; Max-Age=REFRESH_TOKEN_TTL_S`,
  `Secure` per `COOKIE_SECURE`. Only its SHA-256 hash is stored (`session.token_hash`). Rate limits
  are in-memory per process (M1.md §3.9); the client IP is `X-Real-IP` from nginx.

- **Public entrypoint:** the client container (nginx, port 8080) serves the SPA and proxies:
  - `/ws/` → `server:2567/` with the prefix stripped and WebSocket upgrade on.
  - `/api/` → `server:2567/api/` with the path **kept** (`X-Real-IP`, `X-Forwarded-For`,
    `X-Forwarded-Proto`, `Cache-Control: no-store`).
  - `/ws/api/` → 404 (the API must not be reachable a second way through the stripping proxy),
    likewise `/metrics` and `/ws/metrics`.
  - `/health` → `server:2567/health`.
  - The client connects to `` `${location.origin}/ws` `` and calls `` `${location.origin}/api/…` ``.
  - Vite dev on 127.0.0.1:5173 proxies `/ws`, `/api` and `/health` the same way to
    `RONNAGE_SERVER_URL` (default `http://127.0.0.1:2567`).
- **Health:** `GET /health` → `{ status: 'ok'|'degraded', version, db: 'ok'|'down' }`. It returns
  200, or 503 when the DB is down.
- **Metrics:** `GET /metrics` is served on a **separate listener** `METRICS_PORT` (9464). Serving
  it on 2567 would expose it publicly as `/ws/metrics` through the prefix-stripping proxy. In
  compose it binds to `METRICS_HOST=server-metrics`, an alias that exists only on `ronnage_obs`,
  so Prometheus scrapes `server-metrics:9464` while the client container (on `ronnage_net`)
  cannot reach it. Per-type message rate limits are counted in `ronnage_msgs_rate_limited_total`.
  M1 adds `ronnage_auth_{registrations,logins,refreshes}_total{result}`,
  `ronnage_http_rate_limited_total{route}`, `ronnage_characters_created_total{result}`,
  `ronnage_zone_joins_total{result}`, `ronnage_zone_duplicate_kicks_total`,
  `ronnage_zone_reconnects_total`, `ronnage_character_saves_total{trigger,result}` (Grafana row
  "Auth & joins"). M2 adds `ronnage_path_search_duration_ms{zone}` (histogram, via the sim
  profiler), `ronnage_path_search_nodes{zone}` (histogram), `ronnage_path_searches_total{result}`,
  `ronnage_aoi_cells{zone}` (gauge), `ronnage_aoi_events_total{kind}` next to the existing
  `ronnage_entities_per_zone{zone}` and `ronnage_tick_duration_ms{zone}` (Grafana row
  "Movement & AOI"). The bot runner reads the tick p99 from the `ronnage_tick_duration_ms` bucket
  delta between its start and end.
- **Server env** (`apps/server/src/config.ts`, Zod, fail fast):

  | Variable                | Default                                                                                                                       |
  | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
  | `NODE_ENV`              | `development`                                                                                                                 |
  | `HOST`                  | `0.0.0.0`                                                                                                                     |
  | `PORT`                  | `2567`                                                                                                                        |
  | `METRICS_PORT`          | `9464`                                                                                                                        |
  | `METRICS_HOST`          | unset = `HOST` (compose: `server-metrics`)                                                                                    |
  | `DATABASE_URL`          | `postgres://ronnage:ronnage@localhost:5432/ronnage`                                                                           |
  | `CONTENT_BUNDLE`        | `content/dist/content.bundle.json` (relative to cwd; the dev script defaults it to `../../…`)                                 |
  | `MIGRATIONS_DIR`        | `drizzle` (relative to cwd)                                                                                                   |
  | `LOG_LEVEL`             | `info`                                                                                                                        |
  | `TICK_RATE_HZ`          | `10`                                                                                                                          |
  | `JWT_SECRET`            | **required with `NODE_ENV=production`** (min. 32 chars, `openssl rand -base64 48`); otherwise `DEV_JWT_SECRET`. Empty = unset |
  | `ACCESS_TOKEN_TTL_S`    | `900`                                                                                                                         |
  | `REFRESH_TOKEN_TTL_S`   | `2592000` (30 days)                                                                                                           |
  | `REFRESH_REUSE_GRACE_S` | `10` (0–60)                                                                                                                   |
  | `COOKIE_SECURE`         | `auto` (`Secure` when `X-Forwarded-Proto: https` / TLS socket) \| `true` \| `false`                                           |
  | `RECONNECT_WINDOW_S`    | `20` (0 = off, max 300)                                                                                                       |
  | `AUTOSAVE_INTERVAL_S`   | `60` (0 = only on leave/shutdown)                                                                                             |
  | `HTTP_RATE_LIMIT_SCALE` | `1` (M2, int 1–1000): multiplies every `max` of the HTTP API rate limits (`scaleRateLimits`, windows unchanged); warn log > 1 |

  Compose defaults: user/db `ronnage`, password from `POSTGRES_PASSWORD` (dev default `ronnage`).
  The server container always runs with `NODE_ENV=production`, so compose must pass `JWT_SECRET`:
  base `${JWT_SECRET:-}`, `docker-compose.override.yml` falls back to a public dev-only value,
  `docker-compose.prod.yml` requires it (`${JWT_SECRET:?…}`). The other auth/zone variables are
  passed through with the defaults above. `HTTP_RATE_LIMIT_SCALE`: base `${HTTP_RATE_LIMIT_SCALE:-1}`,
  `docker-compose.override.yml` (local dev) `${HTTP_RATE_LIMIT_SCALE:-20}` so E2E runs and the bot
  runner (many accounts from one IP) fit; the prod file does not touch it (1). Never raise it in
  production.

- **Local dev:** `pnpm dev` runs `docker compose up -d postgres`, then starts the server
  (`tsx watch`) and the client (Vite). It therefore expects the dev override to publish postgres
  on **127.0.0.1:5432**.
- **Images:** the build context is the repo root. Node 26 images have no corepack: install pnpm
  inside the build stage, e.g. `npm i -g pnpm@12.30.1` or `npx --yes pnpm@12.30.1`. The client
  build needs `version.json`. The server image needs `content/dist/content.bundle.json` (run
  `content:build` in the build stage) and `apps/server/drizzle/`.
- **i18n keys the client and server need** (in `content/i18n/cs.yaml`):
  - `app.title`
  - `ui.version` (`{version}`)
  - `ui.connecting`, `ui.connected`, `ui.disconnected`, `ui.reconnecting`, `ui.loading`
  - `ui.players_online`: ICU plural with `one`/`few`/`other`
  - M1 screens: `ui.auth.*`, `ui.characters.*`, `ui.world.*` (list in `docs/milestones/M1.md` §8)
  - every `ERROR_CODES[*].i18nKey` (incl. `error.character_not_found`,
    `error.kicked_duplicate_login`) and every `HTTP_ERRORS[*].i18nKey`
  - `error.server_unavailable`, `error.webgl_unavailable`, `error.passwords_mismatch`
  - M2: `ui.world.players_nearby` (`{count}`, ICU plural with `=0`), `ui.world.controls_hint`, every
    `MOVE_REJECT_REASONS[*].i18nKey` (`error.move_out_of_bounds`, `error.move_blocked`,
    `error.move_too_far`, `error.move_unreachable`, `error.server_busy`, `error.invalid_message`)

  `REQUIRED_I18N_KEYS` in tools/content-build is built from the client list plus all
  `ERROR_CODES`, `HTTP_ERRORS` and `MOVE_REJECT_REASONS` keys, so `content:check` fails when one is missing. The client
  bakes the catalog from the content bundle (`bundle.i18n.cs`) into its build.

## M3 contracts: protocol v4, combat modules, content v3

Spec: `docs/milestones/M3.md`, decision record: ADR 0009. All shapes below are final in
`packages/protocol`, `packages/content-schema` and the module `index.ts` files.

### Protocol v4 (`PROTOCOL_VERSION = 4`)

- **C→S** (Zod in `CLIENT_MESSAGE_SCHEMAS`, rate limits in `CLIENT_MESSAGE_RATE_LIMITS`; the
  validated message is the sim payload, actor = the client's entity):

  | Message   | Schema                             | Limit/s | Sim command                                  |
  | --------- | ---------------------------------- | ------- | -------------------------------------------- |
  | `target`  | `{ entityId: uint \| null }`       | 10      | `combat.target` (`TargetPayload`)            |
  | `attack`  | `{ entityId: uint, seq?: uint32 }` | 5       | `combat.attack` (`AttackPayload`)            |
  | `respawn` | `{}` (strict)                      | 1       | `vitals.respawn` (`RespawnPayload`)          |
  | `move_to` | unchanged                          | 10      | `movement.move_to` (cancels the auto-attack) |
  | `stop`    | unchanged                          | 5       | `movement.stop` (cancels the auto-attack)    |

  `attack.seq` comes from the same counter as `move_to.seq`; approach paths arrive as `path` with
  that seq (mobs use seq 0).

- **S→C:**
  - `combat_events {tick, events: CombatEventMessage[]}` with `{src, dst, dmg, crit, miss, killed,
skill?}` (`dmg` 0 on a miss): at most one message per tick per client, only the swings whose
    `src` or `dst` is in the client's AOI (`visibleTo`), only when non-empty. Replaces the unused
    v3 `combat_event`.
  - `vitals {hp, maxHp, mp, maxMp}` (owner): after spawn, takeover, reconnect and after every step
    in which a value changed. Everybody else only sees `hpPct`.
  - `auto_attack {target: id | null, reason?}` (owner): start (`target` = entity) or stop
    (`target` null, `reason` ∈ `AUTO_ATTACK_STOP_REASONS` = `command`, `target_died`,
    `target_lost`, `attacker_died`, `leash`). Also sent right after `self` on a reconnect with
    the current state (`target` = entity or null, no `reason`). A takeover ends the running
    auto-attack and the server-side `Target` (the new client starts without them): the new
    client gets `auto_attack {target: null, reason: 'command'}` the next tick if one was
    running.
  - `combat_rejected {action: 'target'|'attack'|'respawn', reason, i18nKey}` (owner), `reason` ∈
    `COMBAT_REJECT_REASONS` (`invalid` ← sim `invalid_actor`/`invalid_payload`/unknown;
    `not_found`, `out_of_range`, `not_attackable`, `target_dead`, `dead`, `not_dead` pass through).
  - `died {killerId: id | null, killerNameKey?, killerName?}` (owner): `killerNameKey` = mob
    `name_key` when a mob killed, `killerName` = character name for a player killer (PvP later).
    Replayed after `self` on a takeover or reconnect of a dead character (killer from
    `Dead.killer`; a killer that no longer exists keeps only `killerId`).
  - `move_rejected` gains `immobile` (`error.move_immobile`): `move_to` while dead.
- **State:** `PlayerState` + `level` (uint8, record level), `hpPct` (uint8), `dead` (boolean).
  `ZoneState.mobs` = `.view()` map keyed by `mobKey(entityId)` (= `String(id)`; entity ids are
  unique across players and mobs) of `MobStateView {id, templateId, nameKey, level, model, color,
scale, x, z, heading, moving, hpPct, dead}`; static fields are set once, positions are quantised
  like players. Mobs use the same AOI/`StateView` mechanism as players. `hpPct =
hpPercent(hp, maxHp)` (ceil, 1..100 alive, 0 dead). A dead mob stays (`dead: true`) for
  `balance.spawn.corpse_s`, then its entry is deleted.
- **Persistence:** HP/MP are saved on leave and autosave (dead → hp 0). A character that joins
  with saved hp ≤ 0 is placed at the zone spawn point with full HP/MP. Mobs are never persisted.
  No DB schema change (`hp`/`mp` columns exist since M1).

### Sim modules (resolved order `spatial, movement, presence, aoi, vitals, combat, spawn, ai`)

Phases: commands → `spawn.respawn` (pre_update 0) → `ai.think` (pre_update 10) →
`movement.advance` (update 0) → `combat.update` (update 10) → `vitals.regen` (post_update −10) →
`aoi.update` (post_update 0). Range checks are centre-to-centre distances in the XZ plane.

- **`movement` (changed):** `planMove(ctx, entity, target, options: PlanMoveOptions)` (the
  `move_to` pipeline for any entity; options `seq`, `speed`, `maxPathLengthM`, `by`; fails with
  `immobile` when the entity has `Immobile`), `stopMoving(ctx, entity, reason = 'halted')`
  (removes `MovePath`, emits `movement.stopped`, returns whether it was walking),
  `setImmobile(world, entity, on, by)`. Components `MoveSpeed {mps}` (default speed of
  `planMove`, mobs) and `Immobile {by}`; `MovePath.by` (who planned it: `combat`, `ai`);
  `StopReason` adds `halted`; `MOVEMENT_ERRORS.immobile`.
- **`presence` (changed):** `SpawnPayload.vitals?: {hp, mp} | null`; `presence.player_entered`
  carries `vitals` when given; a saved hp ≤ 0 → zone spawn point, no vitals in the event.
- **`vitals` (new):** components `Health {hp, maxHp}` (integer hp, 0 only with `Dead`), `Mana
{mp, maxMp}`, `Dead {atMs, killer}`, `CombatStats {patk, pdef, atkSpeed, attackRange}` (players:
  class `combat` block; since M4 `derivePlayerStats` via `vitals`/`progression`, see below),
  `Faction {id: 'player' | 'monster'}`, `CombatClock {lastMs}`. API: `applyDamage(ctx, target,
amount, source)` → `DamageResult {hp, died}` (the only way to lower HP; at 0: `Dead`,
  `stopMoving`, `Immobile`, `vitals.died`), `healFull`, `markInCombat`, `isAlive(world, e)`,
  `isInCombat({world, clock, content}, e)` (hit dealt/taken within `regen.out_of_combat_s`),
  `hpPercent(hp, maxHp)`. Command `vitals.respawn` (`VITALS_COMMANDS.respawn`; errors
  `invalid_actor`, `invalid_payload`, `not_dead`). Events `vitals.damaged {entity, source, amount,
hp, maxHp}`, `vitals.died {entity, killer, x, z}`, `vitals.respawned {entity, x, z, heading}`.
  Regeneration only out of combat (`balance.regen`), no events.
- **`combat` (new):** components `Target {entity}`, `AutoAttack {target, seq, repathAtMs, goal}`,
  `SwingTimer {readyAtMs}` (survives the attack, so re-sending `attack` never swings faster).
  API: `startAutoAttack(ctx, attacker, target, {seq?})` → `CommandResult`,
  `stopAutoAttack(ctx, attacker, reason)` → boolean, `autoAttackTargetOf(world, attacker)`,
  `isAutoAttacked(world, entity)`. Every accepted `movement.stop` ends the actor's auto-attack
  (`command`), also while it swings in reach without a path: `movement.stop` emits the new event
  `movement.stop_requested {entity}` on every accepted command (after `movement.stopped` when it
  was walking), and `combat` listens to it.
  Commands `combat.target`, `combat.attack` (`COMBAT_COMMANDS`; errors `COMBAT_ERRORS`:
  `invalid_actor`, `invalid_payload`, `dead`, `not_found`, `out_of_range`, `not_attackable`,
  `target_dead`). Events `combat.auto_attack_started/stopped`, `combat.attack_resolved {src, dst,
dmg, crit, miss, killed}`. Reach = `attackRange + balance.combat.range_tolerance_m`; out of
  reach → `planMove(by 'combat')` with re-plans at most every `repath_interval_ms`; a swing draws
  3 Rng values (miss, crit, variance) for `resolveAttack` (`packages/shared/src/formulas.ts`).
  `COMBAT_SECTION` = profiler section.
- **`spawn` (new):** component `Mob {templateId, slot, homeX, homeZ}`; system command
  `spawn.populate {zoneId}` (`SPAWN_COMMANDS.populate`, actor must be null; errors `forbidden`,
  `invalid_payload`, `unknown_zone`, `already_populated`); API `mobTemplateOf(world, content, e)`,
  `mobCount(world)`. Events `spawn.mob_spawned {entity, templateId, slot, x, z, heading}`,
  `spawn.mob_killed {entity, templateId, killer, x, z, xp, sp}` (XP/SP applied in M4),
  `spawn.mob_removed {entity, templateId}` (right before `destroyEntity`). Respawn after the
  template's `respawn_s` as a **new entity** (new id) at a random walkable point of the slot area.
- **`ai` (new):** component `Brain {state: 'idle'|'engaged'|'returning', homeX, homeZ,
nextThinkMs, nextWanderMs, enemy}`; profiler section `AI_THINK_SECTION`. Wander near home,
  aggressive mobs aggro the nearest living player within `aggro_range`, every mob fights back
  when hit, leash beyond `leash_range` → walk home, full heal, idle.

### Server adapter (`apps/server`, M3)

- `ZoneRoom.onCreate` enqueues `spawn.populate {zoneId}` with actor null; a failed outcome is
  logged as an error. Mobs are never persisted (a restart repopulates the zone).
- Projection: `spawn.mob_spawned` creates `MobState` (static fields from the mob template:
  name key, level, appearance model/colour/scale), `spawn.mob_removed` deletes it. Players and
  mobs share one per-tick projection (`x/z/heading/moving/hpPct/dead`, assigned only on change;
  `hpPct` 0 when dead). Both maps use the same `StateView` (AOI).
- Owner messages: `vitals` after a step when hp/maxHp/mp/maxMp changed (cache reset on join,
  takeover, reconnect), `auto_attack` on `combat.auto_attack_started/stopped`, `died` on the
  player's `vitals.died`, `combat_rejected` for failed `target`/`attack`/`respawn`
  (`invalid_actor`/`invalid_payload`/unknown → `invalid`). `combat_events {tick, events}`: one
  batch per client per tick, filtered by `visibleTo(src) || visibleTo(dst)`, skipped when empty.
- Persistence: autosave and leave read `Health.hp`/`Mana.mp` (0 when dead); a dead save makes
  presence spawn the player alive at the zone spawn point with full HP on rejoin.
- Combat logout (ADR 0009 §10): `onLeave` of a character that is alive and in combat
  (`isInCombat` or `isAutoAttacked`) does not despawn it. Its own auto-attack/Target are cleared,
  the entity stays in the world (no messages, attackable) and despawns + saves normally as soon as
  it is out of combat, dead, or after `balance.combat.logout_linger_max_s` (new strict key, 30 s);
  `shutdown` never lingers. A join of the same character meanwhile takes the entity over (same
  id/HP; `isPlayedLive` is false for a lingering character, so an automatic rejoin is allowed).
- Metrics: `ronnage_mobs_alive{zone}` (gauge), `ronnage_combat_events_total{kind=hit|crit|miss}`,
  `ronnage_ai_tick_duration_ms{zone}` (histogram of `AI_THINK_SECTION`),
  `ronnage_deaths_total{kind=player|mob}`, `ronnage_combat_rejected_total{reason}`. Grafana row
  "Mobs & combat" in `ops/grafana/dashboards/ronnage-server.json`.

### Content v3 (`CONTENT_FORMAT_VERSION = 3`)

- Mob: `appearance {model: wolf|boar|spider|beetle, color: '#rrggbb', scale ≤ 5}` (replaces
  `model`), `stats {hp, mp, patk, pdef, matk, mdef, atk_speed, move_speed, attack_range}`, `ai
{type: passive|aggressive, aggro_range, leash_range ≥ aggro_range}`, `xp`, `sp`, `drop_table?`
  (validated only, loot is M5), `respawn_s`.
- Class: `combat {patk, pdef, atk_speed, attack_range}`; max HP/MP = `base_hp`/`base_mp`.
- Zone `spawns`: `{mob, count, area}` (area = `mob_area` name of the zone's map; content-build
  checks it exists and has walkable cells) or `{mob, count, center, radius}` (zones without a map).
- `balance.yaml`: `combat` (range tolerance, miss/crit chance, crit multiplier, damage variance,
  defense constant, min damage, approach margin, max target distance, repath interval/shift, max
  chase path), `regen`, `spawn` (`corpse_s`, `spawn_attempts`), `ai` (think interval, wander
  radius/pause/speed factor).

## M4 contracts: progression, stats, content v4 (protocol still v4)

Spec: `docs/milestones/M4.md`, decision record: ADR 0010. All shapes below are final in
`packages/protocol`, `packages/content-schema`, `packages/shared/src/formulas.ts` and the module
`index.ts` files. **No new C→S messages, no DB migration, `PROTOCOL_VERSION` stays 4** (the new
S→C messages are additive; old clients ignore them).

### Protocol (S→C, owner only)

| Message    | Payload                                                                                                                        | When                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `progress` | `{level, xp, xpToNext, sp}` – `xp` is the progress inside the level (`0 ≤ xp < xpToNext`); at the cap `xpToNext = 0`, `xp = 0` | after spawn, takeover, reconnect; after every step in which one value changed   |
| `stats`    | `{level, attributes {str, dex, con, int, wis, will}, maxHp, maxMp, patk, pdef, matk, mdef, atkSpeed, critChance, attackRange}` | after spawn, takeover, reconnect; after every step in which it changed          |
| `xp_gain`  | `{xp, sp, source: entityId \| null}` (defined since v1, first sent in M4; `source` = killed mob, may already be gone)          | `progression.xp_gained` of the own entity (one per grant with xp > 0 or sp > 0) |
| `level_up` | `{level}` (new level; one message even for several levels)                                                                     | `progression.leveled_up` of the own entity                                      |

`vitals` is unchanged (a level-up changes maxHp/maxMp and refills; the existing change detection
sends it). `critChance` is 0..1, `atkSpeed` attacks per second, `attackRange` metres. State:
`PlayerState.level` (uint8) is projected every tick from the sim `Level` (fallback: record level),
so everybody in AOI sees a level-up. HTTP: `GET /api/characters` returns the stored `level`
(unchanged shape). Bus order of one kill: `progression.leveled_up` → `progression.xp_gained`, so a
client receives `level_up` before `xp_gain`, and `progress` / `stats` / `vitals` after the step.

### Formulas (`packages/shared/src/formulas.ts`)

`clampLevel(level, max)`, `xpRequired(level, table, max)` (0 at the cap), `levelDiffXpFactor(player,
mob, rules)` (`over = player − mob − free_levels`; `over ≤ 0` → 1, else `max(min_factor, 1 −
penalty_per_level · over)`), `killReward({xp, sp}, playerLevel, mobLevel, rules)` (floored),
`addXp(level, xp, amount, table, max)` → `{level, xp, gained}` (multi-level, excess dropped at the
cap), `derivePlayerStats(cls, level, {stats, combat})` → `DerivedStats {maxHp, maxMp, patk, pdef,
matk, mdef, atkSpeed, critChance, attackRange}`. With every attribute at `stats.attribute_base`
and level 1 the result equals the class base numbers.

### Sim modules (resolved order `spatial, movement, presence, aoi, vitals, combat, spawn, ai, progression`)

No new systems or commands (phase table of M3 unchanged).

- **`presence` (changed):** `SpawnPayload.progress?: {level, xp, sp} | null`; passed on as
  `presence.player_entered.progress` when given (also for a character saved dead).
- **`vitals` (changed):** players get maxHp/maxMp and `CombatStats` from `derivePlayerStats(cls,
clampLevel(progress?.level ?? 1))` on `player_entered` (saved hp/mp clamped to the new maxima).
  `CombatStats.critChance?: number` (players; absent for mobs = `balance.combat.crit_chance`).
  New API `applyStats(ctx, entity, stats: StatsUpdate, refill)` – writes maxHp/maxMp and the five
  combat numbers; `refill` and alive → full HP/MP, otherwise clamped; dead stays at hp 0; no event;
  no-op without `Health`.
- **`combat` (changed, one line):** `resolveAttack` gets `crit_chance = stats.critChance ??
balance.combat.crit_chance`.
- **`progression` (new, `dependsOn: presence, vitals, spawn`):** components `Level {level}`,
  `Experience {xp, sp}` (xp inside the level), `StatSheet {attributes, stats: DerivedStats}`.
  Events `progression.xp_gained {entity, xp, sp, source, level, totalXpInLevel}` and
  `progression.leveled_up {entity, level, previousLevel}`. API `grantXp(ctx, entity, xp, sp,
source)` → `GrantResult {level, xp, sp, gained} | null`, `progressOf(world, content, entity)` →
  `ProgressSnapshot {level, xp, xpToNext, sp} | undefined`, `statSheetOf(world, entity)` →
  `StatSheet | undefined`. Kill credit: `spawn.mob_killed` → the killer (last hit) gets
  `killReward` of the mob template's xp/sp with the level-difference factor; a level-up recomputes
  `StatSheet`, calls `applyStats(…, refill = true)` and emits `leveled_up` before `xp_gained`.
  Saved progress is clamped on spawn (level 1..max, xp below the requirement, sp ≥ 0). Death XP
  penalty = `balance.progression.death_xp_penalty_pct` (0 in M4, no level loss).

### Server adapter (`apps/server`, M4)

- `CharacterStateUpdate` (`characters/types.ts`) gains optional `level`, `xp`, `sp`; the pg and
  memory repositories write the columns when present (absent = unchanged). The columns exist
  since M1, so **no migration** (`pnpm db:generate` → "No schema changes"). Since M4 the zone
  room always passes `level`, `xp` and `sp` in every save (leave, autosave, shutdown).
- Character creation (`POST /api/characters`) stores hp/mp = level-1 `derivePlayerStats`
  `maxHp`/`maxMp` (not the raw class `base_hp`/`base_mp`), so a new character joins at full HP.
- Spawn passes `progress {level, xp, sp}` from the record (or the recent-leave cache);
  leave/autosave/shutdown save `progressOf` (fallback: record) next to hp/mp.
- Owner messages: `progress` / `stats` after each step when changed (cache reset on
  `player_entered`, takeover, reconnect), `xp_gain` on `progression.xp_gained`, `level_up` on
  `progression.leveled_up`. Lingering (combat-logout) bindings get nothing.
- Metrics: `ronnage_xp_awarded_total` (counter, XP points), `ronnage_level_ups_total` (counter).

### Content v4 (`CONTENT_FORMAT_VERSION = 4`)

- Class: `attributes {str, dex, con, int, wis, will}` (now used), `combat {patk, pdef, matk, mdef,
atk_speed, attack_range}` (matk/mdef new), `growth {patk, pdef, matk, mdef}` (added per level above
  1), `base_hp`/`base_mp` + `hp_per_level`/`mp_per_level`.
- `balance.yaml`: `xp_curve {base, exponent, max_level}` (max level 20), `progression {xp_to_next:
[19 entries, round(100·L^2.4)], level_diff_xp {free_levels, penalty_per_level, min_factor},
death_xp_penalty_pct}`, `stats {attribute_base, hp_per_con, pdef_per_con, mp_per_will,
mdef_per_will, patk_per_str, matk_per_int, atk_speed_per_dex, min_atk_speed, crit_per_dex, crit_max}`.
  Content-build checks that `xp_to_next` has `max_level − 1` entries and strictly increases.
- i18n: `ui.progress.*`, `ui.stats.*` (attribute names `ui.stats.attr.*` / `ui.stats.attr_short.*`
  are our own neutral Czech names) are required client keys.

### Tools (M4)

- E2E `m4` (`pnpm e2e -- m4`, also in `game` and `all`): a fresh generated warden account per
  run, wolf kills → `xp_gain` + `progress`, level-up checks when level 2 is reached within the
  budget (one retreat to regenerate below 35 % HP), a leave out of combat (no combat-logout linger), `GET /api/characters` level (polled, the leave saves asynchronously) and the same `progress` after a rejoin. `m3` no longer
  assumes the warden's maxHp (it reads `stats`/`vitals`).
- sim-runner: invariant `progression_valid` (`1 ≤ level ≤ max_level`, `0 ≤ xp < xpToNext` or 0 at
  the cap, `sp ≥ 0`, integers) in every scenario; the `combat` scenario reports XP, SP, level-ups
  and the highest level.
- loadtest bots register `progress` and `stats` as ignored messages.

## M4.1 contracts: e-mail verification (protocol still v4)

Spec: `docs/milestones/M4.1.md`, decision: ADR 0011. Everything is additive; `PROTOCOL_VERSION`
stays 4 (join options, messages and state are unchanged).

### Protocol (`packages/protocol`)

- `ERROR_CODES.email_not_verified = {code: 4007, i18nKey: 'error.email_not_verified'}` (join
  rejection only, see the onAuth order above).
- `API_ROUTES.me = '/api/auth/me'` (GET, Bearer), `API_ROUTES.verifyEmail = '/api/auth/verify-email'`
  (POST, no auth, no CSRF header), `API_ROUTES.resendVerification = '/api/auth/resend-verification'`
  (POST, Bearer, body ignored).
- `VERIFY_EMAIL_PATH = '/verify-email'`, `VERIFY_EMAIL_TOKEN_PARAM = 'token'`,
  `EMAIL_VERIFICATION_TOKEN_LENGTH = 43`, `EMAIL_VERIFICATION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/`,
  `isEmailVerificationTokenFormat`, `emailVerificationLink(baseUrl, token)` →
  `${baseUrl}/verify-email#token=${token}`. The token travels in the URL **fragment**, which
  browsers never send: it never reaches the nginx access log, an outer reverse proxy log or a
  Referer header. The SPA reads it from `location.hash`; a `?token=` query is ignored.
- `AccountViewSchema` gains `emailVerified: boolean` (register, login, refresh, me).
  `MetaResponseSchema` gains `emailVerification {required, resendCooldownS, linkTtlS}`.
  `MeResponseSchema {account}`, `VerifyEmailRequestSchema` (strict `{token}`, ≤ 1024 chars, format
  checked by the server), `VerifyEmailResponseSchema {status: 'verified' | 'already_verified'}`.
- `HTTP_ERRORS`: `email_not_verified` 403, `verification_token_invalid` 400 (unknown, malformed or
  superseded), `verification_token_expired` 410.

### HTTP API (`apps/server`)

| Route                                | Auth   | Rate limit                                                          | Answers                                                                                  |
| ------------------------------------ | ------ | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `POST /api/auth/register`            | –      | as before                                                           | `201 {account{emailVerified:false}}`; sends the first link (background, never fails 201) |
| `POST /api/auth/login`               | –      | as before                                                           | unchanged + `account.emailVerified`; unverified without a live token → auto-send         |
| `POST /api/auth/refresh`             | cookie | as before                                                           | unchanged + `account.emailVerified`; unverified without a live token → auto-send         |
| `GET /api/auth/me`                   | Bearer | –                                                                   | `200 {account}`, unknown account `401 unauthorized`                                      |
| `POST /api/auth/verify-email`        | –      | `verifyEmailPerIp` 30 / 600 s (× `HTTP_RATE_LIMIT_SCALE`)           | `200 {status}`, `400 verification_token_invalid`, `410 verification_token_expired`, 429  |
| `POST /api/auth/resend-verification` | Bearer | per account: `EMAIL_RESEND_COOLDOWN_S`, `_MAX_PER_DAY` (not scaled) | `204` (also when verified or not required: no mail), `429 rate_limited {retryAfterS}`    |
| `GET`/`POST /api/characters`         | Bearer | as before                                                           | unverified → `403 email_not_verified` (checked before the create limit)                  |

`GET /api/auth/verify-email` is `404 not_found`: there is no verification by GET (mail scanners).
Registration, login/refresh auto-send and resend share the per-account send limits (registration
counts). Refresh auto-send covers sessions resumed from the cookie (pre-M4.1 accounts, links that
expired while signed in); metric `verificationSends{trigger}` is `register|login|refresh|resend`.
Verification state is read from the DB on every gated request (`EmailVerificationGate`), never from
the JWT. With `EMAIL_VERIFICATION_REQUIRED=false` the gate always answers verified, no mail is sent,
resend answers 204 and `meta.emailVerification.required` is false.

### Tokens and DB

32 random bytes (`node:crypto`, base64url, 43 chars); only the SHA-256 hex is stored in
`email_verification_token (token_hash PK, account_id → account ON DELETE CASCADE, created_at,
expires_at, used_at)`; migration `apps/server/drizzle/0002_m4_1_email_verification.sql` also adds
`account.email_verified_at` (nullable, no default: existing accounts are unverified). Issuing deletes
the account's unused tokens (newest link wins); consuming marks the token used, verifies the account
and deletes the other unused tokens in one transaction; a used token answers `already_verified`.

### Server config (env, `apps/server/src/config.ts`)

| Variable                      | Default / rule                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------- |
| `EMAIL_VERIFICATION_REQUIRED` | `true` (`true/false/1/0/yes/no`, other = startup error)                                           |
| `EMAIL_VERIFICATION_TTL_S`    | `86400` (300–604800)                                                                              |
| `EMAIL_RESEND_COOLDOWN_S`     | `60` (10–3600)                                                                                    |
| `EMAIL_RESEND_MAX_PER_DAY`    | `5` (1–100)                                                                                       |
| `PUBLIC_BASE_URL`             | http(s) origin, trailing `/` stripped; required with `NODE_ENV=production` + verification on      |
| `SMTP_HOST`                   | empty = no mail (non-production: link logged at info); required with production + verification on |
| `SMTP_PORT`                   | empty = by security: `starttls` 587, `tls` 465, `none` 25                                         |
| `SMTP_USER` / `SMTP_PASSWORD` | empty user = no AUTH; password without user = startup error; never logged                         |
| `SMTP_FROM`                   | required when `SMTP_HOST` is set                                                                  |
| `SMTP_FROM_NAME`              | `RonnAge`                                                                                         |
| `SMTP_USE_TLS`                | `true` (STARTTLS; implicit TLS on port 465); `false` = plain SMTP (dev sinks only)                |
| `SMTP_VALIDATE_CERTS`         | `true`; `false` skips the certificate check (relay by IP, self-signed)                            |

Compose passes all of them through interpolation (`docker-compose.yml`); `docker-compose.prod.yml`
requires `PUBLIC_BASE_URL` (`:?`); the dev override pins `SMTP_HOST=mailsink`, port 2525, security
`none`, `SMTP_FROM=noreply@ronnage.test`, empty user/password and
`PUBLIC_BASE_URL=http://127.0.0.1:${CLIENT_DEV_PORT:-8080}`. The `apps/server` `dev` script points
SMTP at `127.0.0.1:2525` and `PUBLIC_BASE_URL` at `http://127.0.0.1:5173` (`SMTP_HOST=` = log mode).

### Mail

nodemailer 10.6.8 (exact pin), logger/debug off, `multipart/alternative` (Czech text + HTML with
`color-scheme: light`, button + plain URL, expiry), texts from `content/i18n/cs.yaml`
(`email.verify.*`; the key list `VERIFICATION_EMAIL_I18N_KEYS` = `SERVER_I18N_KEYS` lives once in
`@ronnage/content-schema`, used by content-build and the server). Delivery runs in the background: a failure is logged
(`logger.error` with a sanitized `MailDeliveryError`, never the token, link, full address or
password) and counted; the player resends. Log transport (link at info) only outside production.

### Metrics

`ronnage_auth_email_verifications_total{result}` (`verified|already_verified|invalid|expired|
invalid_request|rate_limited|error`), `ronnage_auth_verification_sends_total{trigger, result}`
(`register|login|resend` × `sent|already_verified|not_required|cooldown|daily_limit|error`),
`ronnage_mails_sent_total{kind, result}` (`ok|logged|skipped|error`); new label values
`ronnage_http_rate_limited_total{route=verify_email|resend_verification}`,
`ronnage_zone_joins_total{result=email_not_verified}`,
`ronnage_characters_created_total{result=email_not_verified}`.

### Compose networks

| Network            | Internal | Members                     | Purpose                                                   |
| ------------------ | -------- | --------------------------- | --------------------------------------------------------- |
| `ronnage_egress`   | **no**   | server only                 | outbound SMTP (M4.1); nothing listens on it               |
| `ronnage_dev_mail` | no       | mailsink, server (dev only) | dev override: server → sink SMTP, sink ports on 127.0.0.1 |

All other networks stay internal (see the header of `docker-compose.yml`).

### Tools (M4.1)

- **Mail sink** (`tools/mail-sink`, package `@ronnage/mail-sink`, vitest project `mail-sink`):
  `src/sink.ts` is self-contained (only `node:` imports, erasable TS) and runs in the dev-only
  compose service `mailsink` (`node:26-alpine`, `node /sink/sink.ts`, bind mount read-only, user
  1000, read-only rootfs, `cap_drop: [ALL]`, 128 MB, ports `127.0.0.1:8025` HTTP and
  `127.0.0.1:2525` SMTP). SMTP: EHLO/HELO, MAIL, RCPT, DATA (dot-unstuffing, `SIZE`, 552 over
  `MAIL_SINK_MAX_MESSAGE_BYTES`), RSET, NOOP, QUIT; STARTTLS/AUTH 502; 60 s idle timeout. HTTP:
  `GET /health`, `GET /messages?to=` (newest first, `{messages: SinkMessage[]}`), `DELETE /messages`,
  `GET /` (escaped HTML). Library (`src/client.ts`): `fetchMessages`, `waitForMessage`,
  `extractVerificationToken`, `DEFAULT_MAIL_SINK_URL` (`http://127.0.0.1:8025`). Messages live in
  memory (ring buffer, `MAIL_SINK_MAX_MESSAGES` 500).
- **E2E:** `RONNAGE_E2E_MAIL_SINK_URL`; `loginOrRegister` calls `ensureVerified` (newest sink
  message, else resend; a superseded/expired link is retried once), so m1–m4 work with unverified
  (pre-M4.1) accounts. Scenario `verify` (`pnpm e2e -- verify`, also in `game` and `all`): fresh
  account, 403 on characters, join 4007, resend 429, exactly one e-mail (multipart/alternative,
  catalog subject, same link in text and HTML, button + plain URL, `color-scheme`), invalid token
  400, GET 404, verify → `verified` → `already_verified`, resend 204 without mail, character + join.
  `entrypoint` checks that `/verify-email` serves the SPA (`no-cache`); `verify` checks that the
  link carries the token only in the fragment (no query).
- **Bots:** `--mail-sink-url` / `RONNAGE_LOADTEST_MAIL_SINK_URL`; unverified bot accounts verify
  through the sink (`src/verify.ts`, `BotFailure('verify: …')`) when `meta.emailVerification.required`.
- No dev endpoint or DB shortcut verifies accounts: E2E and bots use the real link.

## M4.2 contracts: playability (protocol still v4, content v5)

Spec: `docs/milestones/M4.2.md`, decision: ADR 0012 (refines ADR 0007 client prediction and
ADR 0008 path bounds). **No C→S change, no new Zod schema or rate limit, no DB migration,
`PROTOCOL_VERSION` stays 4**: both protocol changes are S→C and additive.

### Protocol (`packages/protocol`)

| Message         | Change                                                                                                                                                                                                                                                    |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`          | optional `partial?: boolean` – `true` only when the shortest path was longer than `max_path_length_m` (≤ `max_detour_path_length_m`) and was cut to exactly `max_path_length_m`; `points` then end at the cut point, not at the target. Omitted otherwise |
| `move_rejected` | new reason `detour` (`error.move_detour`): every path is longer than `max_detour_path_length_m` (A\* bound proved, `max_search_nodes` cap reached, smoothed length over the bound, or more than `max_waypoints` corners after the cut)                    |

`too_far` (`error.move_too_far`) now means **only** a straight-line distance over
`max_target_distance_m` (80 m). An older client maps the unknown reason to `invalid` and walks a
partial path like a normal one.

### Sim (`movement`)

- `MOVEMENT_ERRORS.detour`; `PlanMoveOptions.allowPartial?: boolean` (default false). The
  `movement.move_to` command plans with `allowPartial: true`; combat approach and AI do not (their
  too-long paths are `detour` instead of `too_far`, they only check `ok`).
- Limits: `walkLimit = min(max_path_length_m, maxPathLengthM ?? ∞)`, `searchLimit = allowPartial ?
max(walkLimit, max_detour_path_length_m) : walkLimit`; A\* cost bound `pathCostBound(searchLimit)`.
  A smoothed path longer than `walkLimit` is cut with `truncatePath(points, walkLimit)` (new pure
  export: prefix ≤ the limit + the interpolated point at exactly the limit) when `allowPartial`,
  otherwise `detour`.
- Event `movement.started` gains `partial?: true` (only when cut). Budgets of ADR 0008 unchanged
  in mechanism (own credit, zone backstop, `max_search_nodes` cap = full credit).

### Server adapter (`apps/server`)

- `movement-messages.ts`: `detour` passes through, `path.partial = true` copied from the event
  (omitted otherwise). Metric `ronnage_path_searches_total{result}` gains `detour` and `partial`
  (a cut path counts as `partial`, not `ok`); `ronnage_path_search_nodes` gains the 160000 bucket.
- **Save barrier (finding 7):** `CharacterSaveBarrier` (`src/characters/save-barrier.ts`):
  `hold(accountId) → release` (count-based, idempotent release) and `waitFor(accountId, timeoutMs)`
  (resolves when no holds or on timeout, never rejects). One instance is shared by the zone room
  (`ZoneRoomDeps.saveBarrier`) and the HTTP API. From the decision to despawn a character for a
  leave or shutdown until its final save settled (ok or failed, or the despawn failed / was
  skipped), the account is held. A combat-logout linger (left within `out_of_combat_s` of a hit,
  e.g. right after a level-up kill) writes an immediate save of the live state at the linger start
  (`leftWorld: false`) and holds the account until that save settled; the despawn save at the
  linger end follows as before.
  `GET /api/characters` awaits `waitFor(accountId, LEAVE_SAVE_WAIT_MS)` before listing,
  **`LEAVE_SAVE_WAIT_MS = 2000`** (server constant, not a game number). `POST` unchanged. The
  client awaits the consented leave (`Connection.stop()`, at most `LEAVE_WAIT_MS` 2000 ms, client
  constant) before it re-fetches the list, so the leave reaches the room before the `GET`.

### Content v5 (`CONTENT_FORMAT_VERSION = 5`)

- Ground type `ford` (appended to `GROUND_TYPES`, tile id 7): a walkable shallow crossing, drawn
  differently from `water`, normal walking speed. content-build: `ford cell blocked …` when a ford
  tile is painted in the collision layer (`water` must still be blocked).
- Prop model `signpost` with `MapProp.label_key?: I18nKey` (Tiled string property `label_key`,
  `TILED_PROP_PROPERTIES.label`): required on `signpost`, forbidden on every other model, must parse
  as an i18n key and exist in every locale catalog (issue at `maps/<name>.tmj @ objects.<id>`).
  One prop per board; boards at the same x/z (±0.01 m) share one pole and stack top-down in prop
  order; the board points along `rot` (direction `(sin rot, cos rot)`). Visual only, no collision.
  `importTiledMap` returns `labels: MapLabelRef[] {path, key}` next to the map.
- Mob model `critter`; `balance.movement.max_detour_path_length_m` (200, content:check: ≥
  `max_path_length_m`), `max_search_nodes` 160000 (≥ `pathSearchAreaCells(max(path, detour))` =
  153 439).
- Beginner content: mob area `honey_meadow` (x 64–102, z 62–90) with `mob.field_longear` ×7 and
  `mob.moss_beetle` ×5 (passive, level 1); `mob.grey_wolf` aggro 7 → 5, count 6 → 4.
- i18n: new keys `mob.field_longear.name`, `mob.moss_beetle.name`, `sign.to_town`,
  `sign.to_honey_meadow`, `sign.to_hollow`, `sign.to_hollow_ford`, `sign.to_rocky_slope`,
  `error.move_detour`, `ui.world.partial_path` (required client key); `ui.world.controls_hint`
  says the camera turns all around. **Gender-neutral check:** content-build
  `findGenderedWording(message)` (exported with `GENDER_CHECK_EXEMPT_KEYS`, empty) runs over every
  message of every locale and reports `gendered wording "<match>" (address the player neutrally,
docs/milestones/M4.2.md §8.2)` for `…(a)`, `…/a`, `-l jsi`, `jsi/ses/sis -l`, `(ne)jsi` +
  adjective/participle and `-l tě/ti/tebe` (Unicode letter boundaries, case-insensitive).

### Map (`tools/map-gen`, `content/maps/greenhollow.tmj`)

Ford `rect(111, 92, 117, 98)` across the stream; new dirt path `(100,136) → (104,112) → (106,95) →
(120,95) → (142,86) → (166,72)`; signposts S1 (103.5, 131.5), S2 (101.5, 97), S3 (123, 99),
S4 (146.5, 131.5) with 5/3/3/3 boards; `honey_meadow` reserved from the random scatter (5 fixed
bushes); keep-free points += (83, 76), (106, 95), (114, 95), (120, 95). Layout constants and helpers
exported from `@ronnage/map-gen`: `FORD`, `SIGNPOSTS`, `SIGNPOST_RESERVE_M`, `signRotationDeg`,
`HONEY_MEADOW_CENTRE`, `HONEY_MEADOW_BUSHES`, `BEGINNER_AREA_NAME`. Details: docs/maps.md.

### Client (`apps/client`)

No straight-line prediction: a click shows the marker at once and the own figure moves only along
the server `path` (`SelfMotion.intend(seq)`, `PENDING_TIMEOUT_S` 2 s); a partial path keeps the
marker at the clicked point and shows `ui.world.partial_path`. A `move_rejected` only clears the
pending intent: the drawn figure keeps what it was doing (a running path is followed to its end, a
standing figure stays put). Camera yaw is unclamped and wrapped
into `(-π, π]` (360° orbit with right-drag / `Q`/`E`); the pitch tilts within 20°–89°
(vertical right-drag / `↑`/`↓`, `CameraRig.tilt`, default 45°). Ground `ford` and `signpost` props are
rendered from the bundle (boards with `t(label_key)`), mob model `critter`.

### Tools (M4.2)

- **E2E `play`** (`pnpm e2e -- play`, also in `game` and `all`): fresh rune mage (account
  `e2e-play-<hex>@ronnage.test`, character `Novic<8 letters>`, verified through the mail sink);
  spawn → (96,136) → (104,112) → (83,76); first beginner-mob kill with ≥ 50 % HP and `xp_gain`;
  hunt until `level_up` 2 (≤ 4 min, rests below 50 % HP); ford (106,95) → (120,95) with a path ≤
  20 m and arrival x > 117; at the spawn `move_to (20,140)` → `path.partial` of 160 ± 1 m; at
  (28,140) `move_to (10,140)` → `move_rejected detour`; consented leave and **one** immediate
  `GET /api/characters` → level 2 (save barrier). m4 exports `fightMob`, `expectXpForKill`,
  `checkLevelUp` for reuse.
- **map-gen tests:** `src/routes.test.ts` mirrors the sim planner (A\* + supercover LOS + string
  pulling) on the generated nav grid: partial pair shortest path in (164, 196) m, detour pair
  > 204 m, spawn → honey_meadow < 25 s, beginner meadow → hollow via the ford < 20 s.
- **Loadtest:** `WalkCounters.partial` / `RunSummary.moves.partial` (paths with `partial: true`);
  the summary line shows `N paths (P partial)` and `detour D` (the reason is counted in
  `rejected` like any other).
- **sim-runner** (W1): `src/beginner.test.ts` – each class × each beginner mob, 50 seeds, player
  alive with ≥ 50 % HP; kills to level 2 in 5..8 (real content via `checkContent`).

## M4.4 contracts: client shell, settings, audio (protocol still v4; content v5 from M4.2, audio part additive)

Spec: `docs/milestones/M4.4.md`, decision: ADR 0013, client notes: `docs/modules/client-shell.md`.
**Client only.** No new C→S or S→C message, no Zod protocol schema, no rate limit, no HTTP route,
no migration, no sim module, no metric. `PROTOCOL_VERSION` stays 4. `CONTENT_FORMAT_VERSION` is
5 (bumped by M4.2); the optional `audio` part is additive and did not bump it further.

### Content: optional `audio` part

- Source `content/audio.yaml` (optional file), schema `AudioManifestSchema` in
  `packages/content-schema/src/audio.ts` (exports `MUSIC_CONTEXTS` = `title, lobby, town, field,
combat`, `AMBIENT_IDS` = `town, field`, `SFX_IDS` = `hit, crit, miss, death, player_death,
level_up, ui_click, ui_hover, menu_open, menu_close`, `SFX_BUSES` = `sfx, ui`,
  `AUDIO_FILE_EXTENSIONS` = `ogg, opus, mp3, m4a, wav, webm`, `AudioFilePath`).
- Shape: `rules {crossfade_s, combat_linger_s, sfx_ref_distance_m, sfx_max_distance_m (> ref),
max_voices_per_sfx 1..16, town_padding_m, town_fallback_radius_m}`, `music` and `ambient` with
  exactly the context/ambient keys → `{file, volume 0..1}`, `sfx` with exactly the `SFX_IDS` →
  `{files: 1..8 paths, volume 0..1, bus}`. Paths are relative to `apps/client/public/audio/`
  (URL `<BASE_URL>audio/<path>`): lower-case `_`/`-` segments, no `..`, no leading `/`.
- `ContentBundle.audio?: AudioManifest`. **Additive and optional, so the format version is not
  bumped**: bundles without `audio` stay valid, the server ignores the part. Without
  `audio.yaml` the bundle has no `audio` key and the client is silent. Content-build does not
  check that the audio files exist.
- The client bakes it in at build time as the Vite define `__AUDIO_MANIFEST__`
  (`AudioManifest | null`, read via `apps/client/src/audio/manifest.ts` → `bakedAudioManifest()`;
  tests pass manifests explicitly).
- i18n: new dotted top-level blocks `ui.title.*`, `ui.about.*`, `ui.lobby.*`, `ui.menu.*`,
  `ui.settings.*`, `ui.controls.*` (between `email:` and `currency:` in `cs.yaml`), required via
  `SHELL_I18N_KEYS` in `tools/content-build/src/shell-i18n-keys.ts`. Audio has no i18n.

### Client settings (`apps/client/src/settings/`)

- localStorage key `ronnage.settings.v1` (`SETTINGS_STORAGE_KEY`), JSON of `ClientSettingsSchema`:

  ```ts
  {
    version: 1,
    audio: { master | music | sfx | ui | ambient: { volume: int 0..100, muted: boolean } },
    graphics: { quality: 'low' | 'medium' | 'high', showFps: boolean },
    camera: { sensitivity: 0.25..3 (step 0.05), invert: boolean },
  }
  // defaults: master 80, music 60, sfx 80, ui 60, ambient 50, nothing muted,
  // quality 'high' (= the pre-M4.4 renderer), showFps false, sensitivity 1, invert false
  ```

- Load (`parseStoredSettings`): never throws; broken JSON / non-object → defaults; `version` > 1 →
  defaults (nothing written until the player changes something); otherwise every leaf is
  salvaged (clamped/rounded numbers, known enums, booleans) and unknown keys are dropped.
- `SettingsStore`: `get()` (frozen snapshot), `loaded` (snapshot at page load, decides
  "needs reload"), `set(next)` (Zod-validated, no-op when equal, persists, notifies), `reset()`,
  `subscribe(listener) → unsubscribe`. Storage failures → memory only.
- Graphics presets (`settings/quality.ts`, `RenderQuality` in `render/render-quality.ts`):

  | field           | low    | medium | high   |
  | --------------- | ------ | ------ | ------ |
  | `pixelRatioCap` | 1      | 1.5    | 2      |
  | `antialias`     | false  | true   | true   |
  | `shadows`       | false  | true   | true   |
  | `shadowMapSize` | 512    | 1024   | 2048   |
  | `fogNear/Far`   | 35/100 | 50/130 | 55/150 |
  | `viewDistance`  | 140    | 220    | 320    |

  Applied at runtime (`WorldView.applyQuality`, `RenderView.setQuality`) except `antialias`
  (context attribute: after a reload, `needsReload(loaded, current)`). The lobby preview uses
  `pixelRatioCap` of the current preset (`CharactersScreenOptions.previewPixelRatioCap`).

- Camera: `scaleDragPixels(dx, camera)` / `scaleYawDirection(direction, camera)` are applied in
  `main.ts` before the camera rig (the rig itself is unchanged).

### Client audio (`apps/client/src/audio/`)

- The app talks to audio only through `GameAudio` (`audio/types.ts`): `setVolumes`, `setScreen
('title' | 'lobby' | 'world')`, `ui('click' | 'hover' | 'menu_open' | 'menu_close')`, `setZone`,
  `setSelfPosition`, `setAutoAttacking`, `combatEvents(message, selfId, positionOf)`, `levelUp`,
  `died`, `dispose`. `createNullGameAudio()` is the silent implementation (tests, no Web Audio).
- Graph: `destination ← master ← {music, sfx, ui, ambient}` (GainNodes, gain = `muted ? 0 :
(volume/100)²`). The `AudioContext` is created on the first `pointerdown`/`keydown`.
- Missing, failing or undecodable files (incl. the SPA fallback `index.html`) are marked missing
  for the page lifetime, logged once at `console.debug` (`[audio] missing <path>`), never retried.

### Client shell (screens, Esc, art)

- `ScreenName` gains `'title'` (default after boot; a pending M4.1 verify link still wins).
- Esc (`input/escape-key.ts`, one capture-phase listener; it always calls the handler and
  passes `textEntry`) → `escapeAction(state)` (`ui/escape.ts`): close the top overlay → close the
  game menu → close the character panel → clear the target → open the menu (world); `auth` →
  back to title. In a text field only "close the top overlay" and "auth → title" apply, world
  actions do not. While a login/registration request is in flight (`authPending`) Esc does not
  leave `auth` and the "Zpět" button is disabled; the request's continuation also checks the
  navigation token, so a late result never navigates away from another screen. While the
  menu is open the world input is disabled; the simulation and the connection keep running.
- Art slots (`ui/art.ts`, URLs from `import.meta.env.BASE_URL`): `art/title.webp`,
  `art/lobby.webp`, `art/logo-wordmark.svg` under `apps/client/public/`; probed at runtime with an
  `Image`, fallback CSS gradient / text wordmark.
- Lobby preview (`render/character-preview.ts`): own `WebGLRenderer` (alpha), loop only while
  attached, on screen and the tab is visible, disposed with the lobby screen; `null` without
  WebGL (text fallback). The world renderer is paused outside the world (`WorldView.setRendering`).

## M4.3 contracts: appearance, assets, content v6 (protocol v5)

Spec: `docs/milestones/M4.3.md`, decisions: ADR 0014 (asset pipeline, licensing, delivery) and
ADR 0015 (appearance in content, DB and protocol). **`PROTOCOL_VERSION` 4 → 5** (player state
shape changed); join options, C→S messages, rate limits, S→C messages and error codes are
unchanged. **DB migration `0003_m4_3_character_appearance`.** `CONTENT_FORMAT_VERSION` 5 → 6. No
sim change (appearance is presentation only). Client and server deploy together: an open v4 tab
gets `4001 error.outdated_client` on join and reloads.

### Protocol (`packages/protocol`, v5)

| Item                                              | Contract                                                                                                                                                                               |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PROTOCOL_LIMITS`                                 | `maxAppearanceSlots` 12, `maxAppearanceIdLength` 32, `maxAppearanceLength` 400                                                                                                         |
| `AppearanceIdSchema`, `AppearanceSelectionSchema` | snake_case id ≤ 32; `z.record(id, id)` with ≤ 12 entries (unknown slots/options are rejected later by the server against content, not here)                                            |
| `encodeAppearance(selection, slotOrder = [])`     | `slot=option` pairs joined by `;` in `slotOrder`, slots missing from the order last sorted by id; pure and deterministic                                                               |
| `decodeAppearance(encoded)`                       | inverse; **never throws**: non-strings, strings over 400 chars, malformed pairs, bad ids, duplicate slots after the first and pairs past 12 are dropped                                |
| `PlayerStateView.appearance: string`              | resolved appearance as `encodeAppearance(resolved, catalog slot order)`; set once on entry, static (costs bytes only on AOI entry, ≈ 80 B)                                             |
| `CreateCharacterRequestSchema`                    | strict `{name, classId, appearance?: AppearanceSelectionSchema}`; > 12 pairs or non-snake ids → `invalid_request`                                                                      |
| `CharacterSummarySchema.appearance`               | `Record<string, string>`, default `{}`: the **resolved** appearance (every catalog slot; class defaults for pre-M4.3 rows)                                                             |
| `PlayableClassSchema.appearanceDefaults`          | `Record<string, string>`, default `{}`: the class's default selection                                                                                                                  |
| `MetaResponseSchema.appearance`                   | `{ slots: [{ id, kind: body\|part\|tint, nameKey, options: [{ id, nameKey, color?, classes? }] }] }` in UI order, deprecated options left out, no render data; default `{ slots: [] }` |
| `HTTP_ERRORS.appearance_invalid`                  | `400`, `error.appearance_invalid`, `params: { slot }` (the offending slot id)                                                                                                          |

### Shared rules (`packages/shared/src/appearance.ts`)

- `appearanceRulesOf({appearance, classes})` → `AppearanceRules` (`slots[{id, options[{id,
classes?, deprecated?}]}]` in catalog order, `defaults` per class id). The client builds the
  same shape from `/api/meta` (`slots`/`options`/`appearanceDefaults`).
- `appearanceSlotOrder(rules)` = slot ids in catalog order (the wire order).
- `defaultAppearance(rules, classId)`: per slot the class default if offered (not deprecated,
  allowed for the class), else the first offered option, else the first option.
- `validateAppearance(requested | undefined, rules, classId)` → `{ok: true, appearance}` (complete,
  catalog order, missing slots = defaults) or `{ok: false, slot?}`: unknown slot, unknown option,
  deprecated option or option not allowed for the class (own properties only; a non-object request
  → `{ok: false}` without a slot).
- `resolveAppearance(stored: unknown, rules, classId)`: **never throws**; unknown slots dropped,
  unknown/disallowed/non-string values and missing slots → default; deprecated options are kept
  (they were valid when chosen). Idempotent; a validated selection resolves to itself.

### HTTP API and server (`apps/server`)

- `createCharacterService`: `create(accountId, {name, classId, appearance?})` checks **class →
  appearance → name** (a bad appearance never costs a name check or a DB round trip);
  failure → `{error: 'appearance_invalid', params: {slot}, outcome: 'appearance_invalid'}`. The
  complete validated selection is stored (`NewCharacterInput.appearance`).
- `toCharacterSummary(record, appearanceRules)` returns `resolveAppearance(record.appearance)`.
- Metric: `ronnage_characters_created_total{result}` gains `appearance_invalid`. No new metric.
- `GET /api/meta`: `appearance` from `appearanceCatalogView(content)` and
  `classes[].appearanceDefaults` (built once per process).
- `ZoneRoom`: rules and slot order built once in `onCreate`; `onPlayerEntered` sets
  `PlayerState.appearance = encodeAppearance(resolveAppearance(record.appearance ?? {}, rules,
classId), slotOrder)`. Never updated afterwards, not in `projected`; reconnect and
  duplicate-login takeovers keep the entry; a rejoin projects it again from the record.

### DB (`apps/server/src/persistence/schema.ts`)

`character.appearance jsonb NOT NULL DEFAULT '{}'` – migration
`apps/server/drizzle/0003_m4_3_character_appearance.sql` (`ALTER TABLE "character" ADD COLUMN
"appearance" jsonb DEFAULT '{}'::jsonb NOT NULL;`). No backfill: existing rows keep `{}` and read
as the class defaults. `CharacterRecord.appearance` is read by both repositories; the save path
(`saveState`) never writes it (immutable after creation in M4.3).

### Content v6 (`CONTENT_FORMAT_VERSION = 6`)

| File                                                               | Contract                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `content/appearance.yaml` → `bundle.appearance`                    | `slots[{id, kind: body\|part\|tint, name_key, target?}]` (order = UI = wire order), `options{slot: [{id, name_key, classes?, deprecated, model? \| parts? \| parts_by_body? \| color?}]}`, `outfits{id: {parts_by_body}}`. Ids never removed                                                                  |
| class `appearance`                                                 | `{color, outfit, weapon?, offhand?, attack_anim: melee\|cast, defaults: {slot: option}}`                                                                                                                                                                                                                      |
| `content/assets.yaml` → `bundle.assets`                            | licence manifest: `budget {total_bytes, first_entry_bytes}`, `packs{id: {title, author, url, license: CC0-1.0\|OFL-1.1, license_quote, downloaded, archives[{file, sha256}], evidence}}`, `files{asset.id: {file, kind, pack, sources, sha256, bytes, max_bytes, group: lobby\|world\|lazy, clips?, notes?}}` |
| `content/visuals/characters.yaml`, `world.yaml` → `bundle.visuals` | which asset draws what: animation clips per logical clip, gear sockets, creatures per mob model, animation rules; terrain layers per ground type, water, props per prop model                                                                                                                                 |
| `content/licenses/*.txt`                                           | committed copies of the download evidence (URL, time, licence quote, archive sha256)                                                                                                                                                                                                                          |
| map prop `ruin_tower`                                              | appended to `PROP_MODELS`; one on the rocky slope (blocked footprint), see `docs/maps.md`                                                                                                                                                                                                                     |

content-build checks (`tools/content-build/src/appearance.ts` `checkAppearance`): exactly one
`body` slot and it is first; unique slot ids; every slot has options and no options of unknown
slots; unique option ids per slot; option fields match the slot kind (body → `model` only, tint →
`color` only, part → `parts`/`parts_by_body` or nothing); `parts_by_body` and outfit keys are body
option ids; every non-deprecated body has parts in every outfit; option `classes` exist; asset refs
exist with kind `model` (skipped when `assets.yaml` failed to load); class `outfit` exists,
`weapon`/`offhand` are models; class `defaults` name every slot (and no unknown slot) with an
offered option; every class has an offered option in every slot; the longest possible encoded
appearance ≤ 400 characters and ≤ 12 slots. `checkAssetManifest` / `checkVisuals` (W1) check the
manifest and visuals references; `pnpm assets:check` checks the shipped files.

### Assets and delivery (ADR 0014)

- Shipped files only under `apps/client/public/{game,audio,fonts}/`, each with a manifest entry;
  GLB with `KHR_mesh_quantization` and `EXT_texture_webp`, no Draco/meshopt/KTX2 (CSP
  `script-src 'self'` unchanged). Mesh nodes of character parts carry `extras.role` ∈
  `skin|eyes|hair|outfit|gear` (three.js `userData.role`); the client tints by role.
- URLs `<BASE_URL><file>?v=<first 8 hex of sha256>` (`render/assets/catalog.ts`,
  `__RENDER_CATALOG__`). nginx `location /game/`: `Cache-Control: public, max-age=31536000,
immutable`, `model/gltf-binary` for `.glb`, `image/webp`, gzip; `/CREDITS.md` is generated from
  the manifest (`renderCredits`).
- Budgets: all shipped files ≤ 40 MB, groups `lobby` + `world` ≤ 5 MB, per-file `max_bytes`.
- Procedural fallback for every entity (while loading, on errors, always on quality `low`).
- Commands: `pnpm assets:build` (local only, needs `assets/vendor/`, extracts into
  `RONNAGE_ASSET_SCRATCH` outside the repo, deterministic), `pnpm assets:check` (in `pnpm check`
  and CI, no vendor), `pnpm assets:credits`.
- Package **`@ronnage/asset-pipeline`** (`tools/asset-pipeline`, vitest project
  `asset-pipeline`, `$P vitest run --project asset-pipeline`): CLI `src/cli.ts
build|check|credits [--only <recipe>,...]` behind the `pnpm assets:*` commands; exports
  `buildAssets`, `writeCredits`, `checkAssets`, `glbNodesWithoutRole`, `parseEvidence`,
  `renderCredits`, `sha256` (`src/index.ts`). Recipes (which vendor files are used and how they
  are processed) live in `tools/asset-pipeline/recipes/` (`packs.yaml`, `assets.yaml`). Depends
  only on `@ronnage/content-build` and `@ronnage/content-schema` (plus pinned pure JS/WASM
  devDependencies); nothing in the runtime imports it.

### Tools (M4.3)

- E2E scenario **`look`** (`tools/e2e/src/look.ts`, in `game` and `all`): two fresh verified
  accounts (random `.test` e-mails), invalid option → `400 appearance_invalid` with
  `params.slot`, a warden and a rune mage with explicit different appearances (picked from
  `/api/meta`), `GET /api/characters` resolved, both join and see each other's
  `PlayerState.appearance` = `encodeAppearance(resolved, slotOrder)`, leave + rejoin keeps it.
  `runLookAssets` (only in `all`, nginx): `/CREDITS.md` 200 (not the SPA), the first GLB of
  `content/assets.yaml` at `/game/…glb?v=…` answers 200 `model/gltf-binary`, long `max-age` with
  `immutable` and a binary glTF body.
- Load test: each bot creates its character with a random valid appearance from `/api/meta`
  (`tools/loadtest/src/appearance.ts`, seeded per bot index, separate stream from the walk);
  existing bot characters keep theirs.

## Commands

Run everything from the repo root (`P="npx --yes pnpm@12.30.1"`).

| Goal                        | Command                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Typecheck one package       | `$P --filter @ronnage/sim run typecheck` (or `cd packages/sim && ../../node_modules/.bin/tsc -p tsconfig.json`)                                                                                                                                                                                                                                                                                                      |
| Test one package            | `$P vitest run --project sim`. Project names: `sim`, `protocol`, `shared`, `content-schema`, `content-build`, `sim-runner`, `map-gen`, `loadtest`, `e2e`, `mail-sink`, `asset-pipeline`, `server`, `client`, `eslint-config`. Or `$P --filter @ronnage/sim test`.                                                                                                                                                    |
| Lint (whole repo or a path) | `$P lint`, `$P exec eslint packages/sim`                                                                                                                                                                                                                                                                                                                                                                             |
| Boundaries                  | `$P lint:boundaries`                                                                                                                                                                                                                                                                                                                                                                                                 |
| Content                     | `$P content:check`, `$P content:build` (writes `content/dist/content.bundle.json`)                                                                                                                                                                                                                                                                                                                                   |
| Sim runner                  | `$P sim:run` (builds the bundle first; default scenario `walkers` with 50 walkers on the first zone with a map, mobs populated; extra args: `$P sim:run -- --ticks 500 --seed 7 --scenario idle\|combat`)                                                                                                                                                                                                            |
| Zone map                    | `$P map:generate` (rewrites `content/maps/`; commit the result; CI runs it and fails on a diff)                                                                                                                                                                                                                                                                                                                      |
| Assets (M4.3)               | `$P assets:check` (CI, no vendor), `$P assets:build` (local, needs `assets/vendor/`), `$P assets:credits`                                                                                                                                                                                                                                                                                                            |
| Everything CI runs          | `$P check` (typecheck → lint → lint:boundaries → format:check → content:check → assets:check → test → build → sim:run)                                                                                                                                                                                                                                                                                               |
| E2E (running stack)         | `$P e2e` (= `m1`, default `http://127.0.0.1:8080`), `$P e2e -- m2`, `$P e2e -- m3`, `$P e2e -- m4`, `$P e2e -- verify` (M4.1), `$P e2e -- play` (M4.2), `$P e2e -- look` (M4.3), `$P e2e -- shell` (M4.4, built client), `$P e2e -- game --base-url http://127.0.0.1:5173` against `pnpm dev` (verify + m1–m4 + play + look); `$P e2e -- all` = entrypoint + M4.3 asset delivery + shell + game; needs the mail sink |
| Bots (running stack)        | `$P loadtest -- --bots 50 --duration 180 --assert-aoi [--attack]` (compose); against `pnpm dev`: `--base-url http://127.0.0.1:5173 --metrics-url http://127.0.0.1:9464/metrics`                                                                                                                                                                                                                                      |

Tests live next to the code as `src/**/*.test.ts` (or `test/**/*.test.ts`). They must be
deterministic: seeded `Rng` and `ManualClock`, no wall clock, no network unless gated by an env var
(DB tests: `DATABASE_URL=postgres://ronnage:ronnage@localhost:5432/ronnage $P --filter @ronnage/server test`;
CI runs them in the `db-tests` job against a `postgres:19-alpine` service). Migrations run under a
Postgres advisory lock (`persistence/db.ts`), so parallel test files cannot race each other.
`boot()` from `@colyseus/testing` always binds the fixed port 2568; server tests therefore listen
on an ephemeral port instead (`startRoomServer` in `apps/server/test/support-room.ts`, the HTTP
tests in `support-http.ts`), so test files can run in parallel workers.
