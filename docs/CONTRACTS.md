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

| Package                   | Path                    | Public contract (src/index.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@ronnage/sim`            | packages/sim            | Core: `EntityId`, `ComponentDef`/`defineComponent`, `World`/`createWorld(bus?)`, `SimEvents` (augmentable) / `EventBus`/`createEventBus`, `Rng`/`createRng(seed)`, `Clock`/`ManualClock`/`createManualClock`, `SimContext`, `PHASES`/`SystemDef`/`Scheduler`/`createScheduler`, `Command`/`CommandHandler`/`CommandResult`, `GameModule` (PRD §5), `ModuleRegistry`/`createModuleRegistry`/`ModuleRegistryError`, `Simulation`/`createSimulation(options)`/`TickReport`/`SimConfigError`, `GAME_MODULES` (M1: `spatial`, `presence`), `xoshiro128ss` (raw generator, for reference-vector tests). Module APIs (M1): `spatialModule`, `Position` (`spatial.position` `{x, z, heading}`), `isInsideZone`, `zoneSpawnPosition`; `presenceModule`, `Player` (`presence.player` `{characterId, name, classId}`), `PRESENCE_COMMANDS`, `PRESENCE_ERRORS`, `SpawnPayload`, `DespawnPayload`, `DespawnReason`, `findPlayerEntity`; events `presence.player_entered` / `presence.player_left` (augment `SimEvents`). `modules/_template` is not registered. Subpath `@ronnage/sim/testing`: `createTestContent`, `createTestSimulation`, `runTicks`, `eventLog`. **M2:** `SimProfiler` + `profiled(ctx, section, fn)` (`SimulationOptions.profiler`, timing only, never changes results); **M5 security fix:** `KeyedSeeds {seed(stream, a, b): uint32}` (`SimulationOptions.keyedSeeds` → `SimContext.keyedSeeds`, pure per key; the server injects HMAC-SHA256 with a secret 256-bit per-room key, `apps/server/src/rooms/keyed-seeds.ts`; absent = streams fall back to the sim seed); `GAME_MODULES` = `spatial`, `presence`, `movement`, `aoi`. `spatial`: `InZone` (`spatial.in_zone` `{zoneId}`), `NavGrid`/`GridCell`/`Point2`, `navGridFor(content, zoneId)` (WeakMap-cached; zone without map = all walkable 0.5 m cells), `cellAt`, `cellCenter`, `isCellWalkable`, `isWalkable`, `nearestWalkable(grid, x, z, radiusM)`. `presence.spawn` uses a saved position only if inside the zone **and** walkable, and adds `InZone`. `movement` (dependsOn `spatial`): `movementModule`, `MovePath` (`movement.path` `{waypoints, speed, seq}`), `isMoving`, `findPath`, `hasLineOfSight`, `smoothPath`, `STEP_COST`, `MOVEMENT_COMMANDS` (`movement.move_to`, `movement.stop`), `MOVEMENT_ERRORS`, `MoveToPayload`, `StopPayload`, `StopReason`, `PATH_SEARCH_SECTION`; events `movement.started` / `movement.stopped`. `aoi` (dependsOn `spatial`, `presence`): `aoiModule`, `AoiCell` (`aoi.cell`), `AoiObserver` (`aoi.observer {visible}`), `visibleTo(world, observer)`, `aoiStats(world)`; events `aoi.entered` / `aoi.left`. **M6.2 (ADR 0038–0040):** module `discovery` (`DISCOVERY_COMMANDS.restore` with `unknown?` = stored set not loaded → scan paused, `discoveriesOf`, `hasDiscoveredWaystone`, event `discovery.found`) and `travel` (`TRAVEL_COMMANDS` `travel.start` / `travel.cancel`, `travelStateOf`, `isTravelling`, events `travel.started` / `travel.ended` / `travel.respawn_point`); `movement.teleport` (event `movement.teleported`), windowed A\* (`drainPathWindowSamples`), mob dormancy (`ai.dormantMobCount`, `isDormant`); trusted schemas use content-schema `WORLD_LIMITS`. |
| `@ronnage/protocol`       | packages/protocol       | `PROTOCOL_VERSION`, `ZONE_ROOM_NAME`, `COLYSEUS_PATH_PREFIX`, `JoinOptionsSchema`, `CLIENT_MESSAGE_SCHEMAS` (all PRD §9 C→S messages), `ClientMessage<K>`, `parseClientMessage`, `ERROR_CODES` (`{code, i18nKey}`), `findErrorByCode`, `parseJoinOptions`, `CLIENT_MESSAGE_RATE_LIMITS`, `PROTOCOL_LIMITS`, `CHAT_CHANNELS`, `ServerMessages`/`ServerMessage<K>` (S→C payload types incl. `welcome` + `ZoneInfo`, `self`, `error`). M1: `API_PATH_PREFIX`, `MAX_ACCESS_TOKEN_LENGTH`; `http.ts`: `API_ROUTES`, `AUTH_LIMITS`, `REFRESH_COOKIE_NAME`/`REFRESH_COOKIE_PATH`, `CSRF_HEADER`/`CSRF_HEADER_VALUE`, `HTTP_ERRORS` + `httpErrorBody`/`HttpErrorBodySchema`, `normalizeEmail`, `codePointLength`, `checkCredentials`, request/response schemas (`RegisterRequestSchema`, `LoginRequestSchema`, `SessionResponseSchema`, `CharacterListResponseSchema`, `CreateCharacterRequestSchema`/`CreateCharacterResponseSchema`, `MetaResponseSchema`, …); `state.ts`: `ZoneStateView`, `PlayerStateView`, `ReadonlyStateMap`, `playerKey`. **M2 (protocol v3):** `move_to {x, z, seq?}`, `stop {seq?}` (rate limits 10/s, 5/s), `PathMessage`, `MoveRejectedMessage`, `MOVE_REJECT_REASONS` (→ i18n keys) / `MoveRejectReason`, `WelcomeMessage.playerSpeedMps`, `PROTOCOL_LIMITS.maxPathPoints` (64), `STATE_POSITION_MAX_M` (1024), `PlayerStateView.moving`. **M6.2 (`src/travel.ts`, ADR 0040):** `TRAVEL_LIMITS` (`maxWaystoneIdLength` 32, `maxDiscoveries` 256 per list), C→S `waystone_travel` (`WaystoneTravelSchema`, `WAYSTONE_TRAVEL_RATE_LIMIT`, spread `TRAVEL_CLIENT_MESSAGE_SCHEMAS` / `_RATE_LIMITS` at the end of the lists), S→C `discoveries`, `discovery_found`, `travel_state`, `travel_rejected` (`TravelServerMessages`), `DISCOVERY_KINDS`, `TRAVEL_END_REASONS`, `TRAVEL_REJECT_REASONS`; additive, no `PROTOCOL_VERSION` bump.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `@ronnage/content-schema` | packages/content-schema | Id schemas (`MobId`…), `I18nKey`, entity schemas (`MobSchema`, `ItemSchema`, `SkillSchema`, `DropTableSchema`, `ZoneSchema`, `ClassSchema`, `ShopSchema`), `BalanceSchema`, `I18nCatalogSchema`, `CurrencyId`, `CONTENT_COLLECTIONS` (bundle key = content folder), `CONTENT_ID_PREFIXES`, `ContentBundleSchema`/`ContentBundle`, `parseContentBundle`. `balance.currency` is required. M1: `HexColor`, `ClassSchema.description_key` + `appearance.color`, `BalanceSchema.character` (`CharacterRulesSchema`/`CharacterRules`: `max_per_account`, `name.{min_length,max_length}`, `reserved_names`). **M2:** `maps.ts`: `MapId`, `MAP_CELL_SIZE_M` (0.5), `SCENE_GROUND_CELL_SIZE_M` (1), `GROUND_TYPES`, `PROP_MODELS`, `NavGridSchema`, `GroundGridSchema`, `MapSpawnSchema`, `MapAreaSchema`, `MapPropSchema`, `ZoneMapSchema`/`ZoneMap`, `ZoneScene` (= `ZoneMap` without `nav`), RLE helpers `decodeBlockedRuns`/`encodeBlockedRuns`/`decodeGroundRuns`/`encodeGroundRuns`; `ZoneSchema.map` (optional map id), `MAX_ZONE_EXTENT_M` (1024, zone sizes capped), `BalanceSchema.movement` (`MovementRulesSchema`) and `.aoi` (`AoiRulesSchema`) required; `CONTENT_FORMAT_VERSION = 2`, `ContentBundle.maps`. **M6.2 (`src/world.ts`, `src/atmosphere.ts`, `src/guide.ts`, ADR 0038–0041):** `WORLD_LIMITS` (= protocol `TRAVEL_LIMITS`), `WorldRefId`, `WaystoneSchema`, `RespawnPointSchema`, `AreaDiscoverSchema`, `AreaVistaSchema`, `WorldRulesSchema` (`balance.world`), `AiDormancySchema`, `BIOMES` / `BiomeGridSchema`, `HeightFieldSchema` + `decodeHeightField` / `heightFieldAt`, `MAX_WALKABLE_SLOPE`, `AtmosphereSchema` (day keyframes, moods, weather, particles); world guide `waystones`, `respawnPoints`, area `discover` / `vista`, `WorldGuide.travel.waystoneUseRadiusM`; `CONTENT_FORMAT_VERSION` 11.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `@ronnage/shared`         | packages/shared         | `xpToNext(level, curve)`, `buildXpTable(curve)`, `levelForTotalXp(xp, curve)`, `totalXpForLevel(level, curve)`: pure functions driven by `balance.yaml`. M1: `validateCharacterName(raw, rules)`, `characterNameRules(balance.character)`, `characterNameKey` (uniqueness key, NFC + Czech lower case), `foldCharacterName` (reserved-name check); `validateNewCharacterName` for new characters only (`balance.character.reserved_beginnings`, look-alike I / l), bots and names from before never pass through it. **M6.2:** `src/scatter.ts` (`SCATTER_PRESETS`, deterministic vegetation scatter shared by map-gen collision and the client, ADR 0039).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `@ronnage/content-build`  | tools/content-build     | `checkContent(dir)`, `buildContent({contentDir, outFile})` → `ContentResult`, `formatIssues`, `ContentIssue` (with optional `line`), `checkIcuMessage`, `flattenCatalog`, `REQUIRED_I18N_KEYS`. CLI: `src/cli.ts check\|build`. **M2:** Tiled contract (`TILED_LAYERS`, `TILED_PROP_PROPERTIES`, `TILED_GID_MASK`, `Tiled*Schema`), `importTiledMap(data, file, mapId)` → `MapImportResult`, zone ↔ map checks (`checkZoneAgainstMap`, `decodeNav`, `floodFill`, `isWalkableAt`, `cellIndexAt`; importer helpers `roundMm`, `groundTypeAt`); every `content/maps/*.tmj` becomes `bundle.maps['map.<stem>']`. **M6.2:** `checkContent` also runs the world checks (`maps/world-checks.ts`: `checkWorldRules` for waystones, respawn points, slopes and mob areas, `checkAtmosphere`, height PNG import) and `checkDiscoveryLimits` (`src/world-limits.ts`: waystones and discover/vista areas per zone ≤ `TRAVEL_LIMITS.maxDiscoveries`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `@ronnage/sim-runner`     | tools/sim-runner        | `Invariant`, `runSimulation(options)` → `RunResult` (`eventCount`, FNV-1a `digest`), `DEFAULT_INVARIANTS`, `SIM_ERROR`, `RunOptions.maxViolations`, **M2:** `RunOptions.afterTick(sim, report)`. Internal modules (not re-exported from index.ts): `scenario.ts` (`idle` / `walkers`, `evaluateMoves`), `invariants.ts` (`createMovementInvariants`: `positions_walkable`, `speed_bounded`, `aoi_self_visible`, `aoi_symmetric`, fresh per run), `nav.ts` (own decoding of the zone grid, independent of `spatial`). CLI: `src/cli.ts --ticks --seed --tick-ms\|--hz --bundle --scenario idle\|walkers --walkers <n> --help`; exit 0 OK, 1 violation/sim error/failed walker spawn/< 50 % moves accepted, 2 bad args/bundle. **M3:** every scenario enqueues `spawn.populate {zoneId}` (actor null) in tick 1 (`ScenarioSummary.populate` = `ok` or the reason; a failure exits 1); `createCombatInvariants(content)` = `hp_valid` (integer hp in 0..maxHp, `Dead` ⇔ hp 0), `mob_count_bounded` (living mobs ≤ `slotCount(content)`), `mobs_in_zone`, `no_dead_attacker`; `speed_bounded` skips entities in `vitals.respawned` of the tick; scenario `combat` (`createCombatScenario`, every 2nd walker fights: `combat.attack` on the nearest living mob every 2 s, `move_to` towards farther mobs, `vitals.respawn` when dead; `ScenarioSummary.combat` = `CombatStats`); the CLI prints wall-clock tick mean/p99/max (`TickTimer`). **M4:** `createProgressionInvariants(content)` = `progression_valid` (integer level in 1..`xp_curve.max_level`, `Experience` present, integer `0 ≤ xp < xp_to_next[level − 1]` or xp 0 at the cap, integer sp ≥ 0) in every scenario; `CombatStats` + `xpGained`, `spGained`, `levelUps`, `highestLevel` (printed by the CLI).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `@ronnage/server`         | apps/server             | Leaf. `src/config.ts` holds the env contract (below). M1: HTTP API router under `/api` (`src/http`), auth (`src/auth`), repositories (`src/persistence`), `ZoneRoom` adapter (`src/rooms`). M2: AOI → per-client `StateView`, `path`/`move_rejected`, path-search profiler, `scaleRateLimits(limits, scale)` in `src/http/rate-limit.ts`. **M6.2:** `rooms/zone-world.ts` (`ZoneWorld`, `loadJoinDiscoveries` → rows or `null` on a failed load: restore `unknown`, reload on every autosave), `DiscoveryRepository` (`characters/discoveries.ts`, pg `persistence/discoveries.ts`, memory `persistence/memory-discoveries.ts`), migration `0012_m6_2_discovery` (table `character_discovery`), CLI `telemetry heat --bbox`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `@ronnage/client`         | apps/client             | Leaf. Vite config with the `/ws`, `/api` and `/health` proxy plus `__APP_VERSION__`. M2: Vite plugin `ronnageZoneScenes()` → virtual module `virtual:ronnage-zone-scenes` (`{ [zoneId]: ZoneScene }` from the content bundle, own hashed chunk; dependency-cruiser's `no-unresolvable` ignores `virtual:*` ids). **M6.2:** page entry `src/entry.ts` (`?debug=photo` → `render/photo/photo-boot.ts`, else `main.ts`); virtual modules carry packed base64-varint runs (`render/scene-codec.ts`: `PackedZoneScene`, `PackedZoneCollision` with `mapId`; `loadMapCollision`); `render/world/**` (terrain tiles, rock relief masked by the collision grid, water, scatter, mountain ring, landmarks), `render/atmosphere/**`, `ui/atlas/**`, `ui/travel/**`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `@ronnage/e2e`            | tools/e2e               | Leaf CLI, no exports. `pnpm e2e [-- [m1\|m2\|m3\|game\|entrypoint\|all] [--base-url <url>]]` runs scenarios through the public entrypoint (fetch + `@colyseus/sdk`): `m1` (default) = the M1 flow, `m2` = movement/AOI/persistence (accounts `e2e-c`/`e2e-d@ronnage.test`, M2.md §8.3), `game` = m1 + m2 (works against `pnpm dev`), `entrypoint` = nginx container checks (assets, 404s, CORS, body limit; compose stack only), `all` = entrypoint + m1 + m2; exit 0 OK, 1 failed check, 2 bad args. Env `RONNAGE_E2E_BASE_URL`, `RONNAGE_E2E_PASSWORD` (or `tools/e2e/.env`). **M3:** scenario `m3` (`src/m3.ts`, account `e2e-e@ronnage.test`, warden): wolf kill with fight-back, corpse removal, respawn with a new id, death by `mob.ancient_stoneshell`, `move_rejected immobile`, `respawn` to (60, 140) with full HP, dead leave → alive rejoin; `game` = m1 + m2 + m3, `all` = entrypoint + m1 + m2 + m3. `ZoneClient` records `combat_events`, `vitals`, `auto_attack`, `combat_rejected`, `died` and has `mobs()`, `mob(id)`, `attack(id)` (seq from the `move_to` counter), `target(id)`, `respawn()`. **M4:** scenario `m4` (`src/m4.ts`, a fresh generated warden account `e2e-m4-<random>@ronnage.test` per run): first `progress` level 1 / xp 0, wolf kills → `xp_gain` + matching `progress`, level-up checks when reached, API level and the same `progress` after a rejoin; `game` = m1–m4, `all` = entrypoint + m1–m4. `ZoneClient` also records `progress`, `stats`, `xp_gain`, `level_up` (with the `vitals`/`combat_events` positions at arrival) and has `stop()`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `@ronnage/loadtest`       | tools/loadtest          | **M2:** bot runner. `src/index.ts` re-exports the testable logic: `parseLoadtestArgs`/`LoadtestOptions`/`USAGE`, identities (`botEmail` → `<prefix>-NNN@loadtest.ronnage.test`, `botCharacterName`, `nameVariant`, `botClassId`, `loadtestPassword`), `botGridFor`/`pickWalkTarget`/`seededRandom`, `WalkController`, metrics (`parseHistogram`, `histogramDelta`, `histogramQuantile`), `summarize`/`verdict`/`formatSummary`, `runBots`, `Bot`, `BotApi`. CLI `pnpm loadtest -- --bots --duration --base-url --ramp-ms --wander-radius --bundle --prefix --metrics-url --max-tick-p99-ms --assert-aoi --json`; exit 0 OK, 1 failure, 2 bad args/bundle. Env `RONNAGE_LOADTEST_PASSWORD` (or `tools/loadtest/.env`; default in `.env.example`, test-only). **M3:** `CombatController` (pure): `respawn` 1–3 s after `died` (retry every 5 s while dead), walking pauses while dead or auto-attacking, `--attack` (`LoadtestOptions.attack`, default off) attacks the nearest living visible mob (≤ 30 m) every 8–20 s; `BotReport.combat` / `RunSummary.combat` (attacks, starts/stops, kills, deaths, respawns, `combat_rejected` by reason; not part of the verdict; `immobile` move rejections are counted like other rejections, never failures).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `@ronnage/map-gen`        | tools/map-gen           | **M2:** `generateGreenhollow(seed?)` → `{ map, files }` (pure, seeded PRNG), layout constants of M2.md §4.4. CLI `pnpm map:generate [-- --out <dir> --seed <n>]` writes `content/maps/greenhollow.tmj`, `terrain.png`, `collision.png` (committed; CI regenerates and fails on a diff).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `@ronnage/asset-pipeline` | tools/asset-pipeline    | **M4.3:** asset pipeline (ADR 0014). `src/index.ts`: `buildAssets(options)` → `BuildReport`, `writeCredits`, `checkAssets({repoRoot})` → `AssetCheckIssue[]`, `glbNodesWithoutRole`, `parseEvidence`, `renderCredits`, `sha256`. CLI `tsx src/cli.ts build\|check\|credits [--only <recipe>,...]` (`pnpm assets:*`). Recipes in `tools/asset-pipeline/recipes/` (`packs.yaml`, `assets.yaml`). Depends only on `@ronnage/content-build` and `@ronnage/content-schema`; vitest project `asset-pipeline`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `@ronnage/eslint-config`  | tools/eslint-config     | Root-owned. Shared ESLint flat config (TS 6 for typescript-eslint).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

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
messages are parsed with the same parser and rules intl-messageformat uses in the client (plural/select need `other`;
no `<tag>`: the client would print the raw key, write the character as `'<'`).

## Integration constants (all agents)

- **Room and join (protocol v11 since M6 (see "M6 contracts": NPC and shop messages, join option `contentHash`, positions to 2048 m); v10 since M4.10, one bump from the production v9 shared with the parallel M4.9 (see "M4.10 contracts"); v9 since the combined night release M4.8 + P1.2 + M5 + M7, one bump from the production v7; v7 since the combined M4.6 + M4.7 release; v6 since M4.5, v5 since M4.3, v4 since M3, v3 since M2; join options unchanged since M1):** room name `zone`. Join options:
  `{ protocolVersion: PROTOCOL_VERSION, accessToken, characterId, resume?, contentHash? }` (`JoinOptionsSchema`:
  `accessToken` = the JWT from login/refresh, max `MAX_ACCESS_TOKEN_LENGTH`; `characterId` = uuid;
  `resume` = optional boolean, `true` only on the client's **automatic** rejoins — additive in
  M1). `PROTOCOL_VERSION` is 11 since M6; it was 10 since M4.10 (hotbar entry `item`, `set_auto_loot`, loot state `expiring`, `loot_rejected.auto`, GM commands `who` / `maintenance_announce` / `maintenance_cancel`, S→C `gm_who`; see "M4.10 contracts"); it was 9 since the combined night release (one shared bump of M4.8, P1.2, M5 and M7; M4.8 was developed as 8, which never shipped: C→S `sit`, S→C `sit_state`/`sit_rejected`, `PlayerState.sitting`, see "M4.8 contracts"; P1.2: S→C `server_notice`, code 4010, `meta.maintenance`, see "P1.2 contracts"; M5: loot, inventory and equipment messages, `state.loot`, `PlayerState.weapon/offhand`, `MobState.rare`, see "M5 contracts"; M7: `skill_use`, `hotbar_set`, `skills`, `cooldowns`, `skill_rejected`, `cast`, `cast_end`, `effects`, `hotbar`, `hotbar_rejected`, `combat_events` skill entries, `PlayerState.casting/castMs/targetId` and `MobState.casting/castMs`, see "M7 contracts"); it was 7 since the combined M4.6 + M4.7 release (one shared bump; M4.6: `steer`, `steer_ack`, `welcome.runFactor`, see "M4.6 contracts"; M4.7: chat, GM commands, block, report, new codes 4008/4009, see "M4.7 contracts"); it was 6 with M4.5 (`move_to.run`, `set_run`, `run_state`, `path.retimed`, `MobState.aggressive/targetId`, see "M4.5 contracts"); it was 5 with M4.3 (`PlayerState.appearance`, see "M4.3 contracts") and 4 from M3 to M4.4 (M4 only adds S→C messages; combat messages, `mobs` and player `level/hpPct/dead` in the state; 3 since M2: movement messages, quantised AOI-filtered state). `onAuth` checks, in this order, each rejecting with
  `ServerError(code, i18nKey)`:
  1. `parseJoinOptions`: version mismatch or missing options → `4001 error.outdated_client`;
     other malformed options → `4002 error.invalid_message`.
     P1.2: right after it (before the token), a zone closed for maintenance (open window whose
     `shutdownAt` passed, or a drain in progress) → `4010 error.maintenance` (transient for the
     client: maintenance screen + automatic retry).
  2. Access token invalid/expired → `4004 error.unauthorized` (the client refreshes once and retries; if
     the refresh gets no answer it waits and joins again, only a refused refresh ends the session).
     M4.1: right after the token, `EmailVerificationGate.status(accountId)` (DB read, only when the
     room has a gate): `unverified` → `4007 error.email_not_verified` (fatal for the client: it shows
     the verify screen, no retry), `unknown_account` → `4004`, gate error → `4500`.
     M4.7: between the token and the e-mail gate, the moderation profile (`joinProfile`): DB error
     → `4500`, unknown account → `4004`, `account.banned_until` in the future → `4008
error.banned` (fatal for the client, no retry).
  3. Character missing or owned by another account → `4005 error.character_not_found`. M4.11: also
     a soft-deleted character (`findOwned` is live-only) and a character whose deletion is
     committing or committed in this process (`CharacterDeletionGate.isDeletedSince`); `onJoin`
     re-checks the gate before `welcome` (thrown `ServerError(4005)`, like the 4006 race).
  4. Verifier/repository failure → `4500 error.server_error`.
  5. `resume: true` while another **connected** client plays the character →
     `4006 error.kicked_duplicate_login` (re-checked in `onJoin` for races: since P1.2 a thrown
     `ServerError(4006)`, i.e. a protocol ERROR frame during the join, so the SDK rejects the join
     with code 4006; before, an `error` message was queued behind the unfinished join and lost,
     and the client saw a bare close 4000). The client ends as `kicked_duplicate` and offers "Vstoupit znovu"; explicit joins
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

- **Error codes vs close codes:** our `ERROR_CODES` (4001-4010, 4500) overlap Colyseus' own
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
  - M4.7: `4008 error.banned` (a CLI ban picked up by the moderation poll) and `4009 error.kicked`
    (GM `kick`) follow the same pattern (`error`, then close CONSENTED, despawn without combat
    linger); the client never auto-rejoins after them.
  - P1.2: `4010 error.maintenance` (zone closed at `shutdownAt`, or SIGTERM) also follows the
    pattern (`server_notice` `closing`/`restarting`, every character saved, `error`, then close
    CONSENTED), but it is **transient**: the client shows the maintenance screen and rejoins by
    itself (`resume: true`) until the zone is open again.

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
  `x`/`z` are 16-bit quantised floats over `[0, STATE_POSITION_MAX_M = 2048]` (M6; 1024 before v11; ~3.1 cm steps, error ≤ 1.6 cm;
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
  → leave chains versions without gaps; a `version_conflict` is logged and counted, never retried, with one
  exception (T2): after a write without an answer (timeout, connection lost after the commit) the row may be one version ahead by that very write, so the
  save is tried once more with the next version. Before that such a character could not be saved until it left.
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

M4.11: `DELETE /api/characters/:characterId` (Bearer, no CSRF header, body `{confirmName}`) →
204; 400 `invalid_request`/`character_confirm_mismatch`, 403 `email_not_verified`, 404
`not_found`, 409 `character_online`, 429 (see "M4.11 contracts"). The E2E scenario `delete`
runs in `game` and `all` before `admin`.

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
    likewise `/metrics` and `/ws/metrics`, the ones behind `/ws/` in any spelling (`/ws/API/`, `/ws/%61pi/`).
  - `X-Forwarded-Proto` for the server is `http` or `https` (the first one of a chain), anything else becomes the scheme of nginx.
  - `/health` → `server:2567/health`.
  - The client connects to `` `${location.origin}/ws` `` and calls `` `${location.origin}/api/…` ``.
  - Vite dev on 127.0.0.1:5173 proxies `/ws`, `/api` and `/health` the same way to
    `RONNAGE_SERVER_URL` (default `http://127.0.0.1:2567`).
- **Health:** `GET /health` → `{ status: 'ok'|'degraded', version, db: 'ok'|'down' }`. The database is asked at most once a second and
  everybody shares the answer (`health.ts`), so a flood costs the game no connection of the pool. It returns
  200, or 503 when the DB is down.
- **Metrics:** `GET /metrics` is served on a **separate listener** `METRICS_PORT` (9464). Serving
  it on 2567 would expose it publicly as `/ws/metrics` through the prefix-stripping proxy. In
  compose it binds to `METRICS_HOST=server-metrics`, an alias that exists only on `ronnage_obs`,
  so Prometheus scrapes `server-metrics:9464` while the client container (on `ronnage_net`)
  cannot reach it. Per-type message rate limits are counted in `ronnage_msgs_rate_limited_total`,
  connections the server ends by itself in `ronnage_connections_cut_total{reason=held_bytes|unconfirmed|unused_frame|not_joined}`
  (`rooms/connection-guard.ts`, `transport.ts`, `docs/modules/host.md`).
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
    A creature of the own private fight in its prelude (sim `not_risen`): `not_attackable`, for a skill `invalid_target`, both
    with `i18nKey` `error.target_not_risen` (`NOT_RISEN_I18N_KEY`).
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
  `isInCombat({world, clock, content}, e)` (hit dealt/taken within `regen.out_of_combat_s`; players: only
  `regen.fight_over_s` when nothing alive fights on, `isFightOver`, `docs/modules/vitals.md` „Konec boje“),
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
- **`ai` (new):** component `Brain {state: 'idle'|'engaged'|'returning'|'fleeing' (M7), homeX,
homeZ, nextThinkMs, nextWanderMs, enemy, fleeUntilMs (M7), scared, provokedAtMs (M4.13)}`; profiler section `AI_THINK_SECTION`. Wander near home,
  aggressive mobs aggro the nearest living player within `aggro_range`, every mob fights back
  when hit, leash beyond `leash_range` → walk home, idle. Since M4.13 (ADR 0046) only strong mobs
  (`rank: rare`, `ai.leash_reset`) heal to full there; the rest keep their wounds (M4.13 section).

### Server adapter (`apps/server`, M3)

- `ZoneRoom.onCreate` enqueues `spawn.populate {zoneId}` with actor null; a failed outcome is
  logged as an error. Mobs are never persisted (a restart repopulates the zone).
- Projection (`rooms/zone-projection.ts`): `spawn.mob_spawned` creates `MobState` (static fields from the mob template:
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
| `PUBLIC_BASE_URL`             | http(s) origin, trailing `/` stripped; production: required with verification on or `SMTP_HOST`   |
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
into `(-π, π]` (360° orbit with right-drag / `Q`/`E`); the pitch tilts within 10°–90°
(M4.14, 20°–89° before; vertical right-drag / `↑`/`↓`, `CameraRig.tilt`, default 45°). Ground `ford` and `signpost` props are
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
  check that the audio files exist, except those of `creatures`.
- `creatures?` (`CreatureSoundsSchema`, `packages/content-schema/src/creature-sounds.ts`): voices of the creatures by shape (`CREATURE_KINDS`, all
  twelve) and moment (`notice, hurt, fall, calm`, optional `strong_notice, strong_fall`; 2–6 files each), `rules` (reach ≤ 32 m, volumes ≤
  `sfx.hit.volume`, gaps, pitch by scale), `strong` (mob ids besides the rare ones) and `silent` (mob ids that knowingly have no voice; default `[]`).
  content:check: every mob has a shape of `CREATURE_KINDS`, is a `person` or is `silent`; one rule for all, `creatureVoiceOf`. Client only, optional, no version is raised.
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
`pixelRatioCap` of the current preset (`CharactersScreenOptions.settings` since M6.5).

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
  game menu → the steps of the open windows (`WorldHost.escapes`, M4.20, docs/modules/client-host.md) →
  clear the target → open the menu (world); `auth` → back to title. In a text field only "close the top overlay" and "auth → title" apply, world
  actions do not. While a login/registration request is in flight (`authPending`) Esc does not
  leave `auth` and the "Hlavní nabídka" button ("Zpět" before M4.9) is disabled; the request's continuation also checks the
  navigation token, so a late result never navigates away from another screen. While the
  menu is open the world input is disabled; the simulation and the connection keep running.
- Art slots (`ui/art.ts`, URLs from `import.meta.env.BASE_URL`): `art/title.webp`,
  `art/lobby.webp`, `art/logo-wordmark.svg` under `apps/client/public/`; probed at runtime with an
  `Image`, fallback CSS gradient / text wordmark.
- Lobby preview (`render/character-preview.ts`, stage of the lobby `render/preview-stage/`, `docs/modules/client-shell.md`): own `WebGLRenderer` (alpha), loop only while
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
classId), slotOrder)`. Never updated afterwards; reconnect and
  duplicate-login takeovers keep the entry; a rejoin projects it again from the record.

### DB (`apps/server/src/persistence/schema.ts`)

`character.appearance jsonb NOT NULL DEFAULT '{}'` – migration
`apps/server/drizzle/0003_m4_3_character_appearance.sql` (`ALTER TABLE "character" ADD COLUMN
"appearance" jsonb DEFAULT '{}'::jsonb NOT NULL;`). No backfill: existing rows keep `{}` and read
as the class defaults. `CharacterRecord.appearance` is read by both repositories; the save path
(`saveState`) never writes it (immutable after creation in M4.3).

### Content v6 (`CONTENT_FORMAT_VERSION = 6`)

| File                                                               | Contract                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `content/appearance.yaml` → `bundle.appearance`                    | `slots[{id, kind: body\|part\|tint, name_key, target?}]` (order = UI = wire order), `options{slot: [{id, name_key, classes?, deprecated, model? \| parts? \| parts_by_body? \| color?}]}`, `outfits{id: {parts_by_body}}`. Ids never removed                                                                                                                                                                                           |
| class `appearance`                                                 | `{color, outfit, weapon?, offhand?, attack_anim: melee\|cast, defaults: {slot: option}}`                                                                                                                                                                                                                                                                                                                                               |
| `content/assets.yaml` → `bundle.assets`                            | licence manifest: `budget {total_bytes, first_entry_bytes}`, `packs{id: {title, author, url, license: CC0-1.0\|OFL-1.1\|LicenseRef-RonnAge\|LicenseRef-RonnAge-NC, license_quote, downloaded, archives[{file, sha256}], evidence}}`, `files{asset.id: {file, kind, pack, sources, sha256, bytes, max_bytes, group: lobby\|world\|lazy, clips?, notes?}}`                                                                               |
| `content/visuals/characters.yaml`, `world.yaml` → `bundle.visuals` | which asset draws what: animation clips per logical clip, gear sockets, creatures per mob model, animation rules; terrain layers per ground type, water, props per prop model; M6.3, optional: `arrivals` (waystone id → camera view after an arrival) and `townsfolk` (nameless people the client only draws); optional `volcano` (`VolcanoVisualsSchema`: rock, veins, breath, smoke, glow, ash of the volcano around Popelný kotel) |
| `content/licenses/*.txt`                                           | committed copies of the download evidence (URL, time, licence quote, archive sha256)                                                                                                                                                                                                                                                                                                                                                   |
| map prop `ruin_tower`                                              | appended to `PROP_MODELS`; one on the rocky slope (blocked footprint), see `docs/maps.md`                                                                                                                                                                                                                                                                                                                                              |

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
  the manifest (`renderCredits`). Since M4.8.1 it is still shipped but no longer linked from the
  "O hře" panel, and `RenderCatalog` has no `packs` any more.
- Budgets: all shipped files ≤ 128 MB (40 MB until 2026-12-26), groups `lobby` + `world` ≤ 5 MB, per-file `max_bytes`.
- Procedural fallback for every entity (while loading, on errors, always on quality `low`).
- Commands: `pnpm assets:build` (local only, needs `assets/vendor/`, extracts into
  `RONNAGE_ASSET_SCRATCH` outside the repo, deterministic), `pnpm assets:check` (in `pnpm check`
  and CI, no vendor), `pnpm assets:credits`. M4.15: `pnpm assets:icons -- --from <dir> --kind item|skill`
  (PNG folder → `game/icons/{item,skill,ui}/*.webp`, `recipes/icons.yaml`, manifest, evidence, credits; no
  vendor). Ids `asset.icon_item_<id>`, `asset.icon_skill_<id>`, `asset.icon_ui_<name>`; optional pack field
  `own: true` = the project's own work. An item or skill without an icon is a `content:check` warning.
  M6.5: `pnpm assets:voices [--from <dir>] [--probe <recording>] [--check]` (macOS, recordings + `recipes/voices.yaml` →
  `audio/voices/<name>_<first|again|after|road>.m4a`, id `asset.voice_<name>_<first|again|after|road>`, kind `audio`, group `lazy`; ADR 0086).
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

## M4.3.1 contracts: second graphics pass (no protocol or content format change, additive) – done

Visual only: protocol, HTTP API, DB, sim, server, i18n and metrics are unchanged. Spec
[docs/milestones/M4.3.1.md](milestones/M4.3.1.md), decision [ADR 0017](adr/0017-environment-look-v2.md).

### Content (format 6, optional additions)

- New optional file `content/visuals/environment.yaml` → `ContentBundle.visuals.environment`
  (`EnvironmentVisualsSchema`): `lighting` (`tone_mapping` ∈ `aces|agx|neutral|none`, `exposure`,
  `sun {color, intensity, elevation_deg, azimuth_deg}` with azimuth 0 = north (−z), 90 = east
  (+x), `hemisphere`, `ambient`, `shadow {bias, normal_bias, radius, extent_m}`), `sky` (gradient
  and sun glow), `fog {color}`, `terrain_detail` (per-layer tile, macro scale, border noise and
  sharpness, palette mix, smooth normals), `water_detail` (shallow/deep colour and opacity, foam,
  ripples, ford), `ground_cover {cell_m, clearance_m, layers: ground type → [{asset, per_m2,
scale [min, max], tint?}]}`. Absent = the M4.3 look; the server ignores it.
- `PropVisual.far_variants` (models, one per `variants` entry), `PropVisual.battlements
{merlon_m, height_m, gap_m}`; `wall`/`gate` with `textures` (`wall`, `cap`, gate `roof`) are
  textured procedural masonry; `well` has `variants` + `decor`; house `decor[3]` = wall lantern,
  gate `decor` = [portcullis, banner], stall `decor[2..3]` = produce.
- `CharacterVisuals.animation_overrides` (class id → logical clip → clip ref; content-build
  reports `unknown class "<id>"` for a key that is not a content class) and
  `FigureRules.outfit_tint_strength` (0–1).
- Asset load group **`detail`** (after `world`, enhancement-only, outside the first-entry budget).
- `AssetFile.planned: true`: designer placeholder without a file (`bytes` 0); content-build accepts
  references (its pack may be absent), `assets:check` fails on it unless `--allow-planned`, the credits ignore
  it, the client catalog leaves it out. A finished milestone has none.
- Outfit meshes may carry the vertex attribute `_TINT_MASK` (float 0/1; three.js `_tint_mask`):
  1 = cloth tinted by `outfit_color`, absent = whole outfit tinted.

### Client (`apps/client`)

- `RenderQuality` adds `skyDome`, `shadowSoftness` (`hard|soft`), `terrainDetail`, `waterDetail`,
  `groundCoverDensity`, `groundCoverDistanceM`, `treeLodDistanceM` (0 = never), `roofFade`
  (values per preset in `settings/quality.ts`; no settings schema change).
- `render/lighting.ts`: `toneMappingOf`, `defaultEnvironment`, `applyColorPipeline(renderer,
environment)` (sRGB output, tone mapping, exposure; world and lobby preview), `sunDirection`.
- `render/renderer.ts` `textureAnisotropy()`: anisotropy for tiled world textures (GPU max, ≤ 8).
- Shadows: three r187 no longer ships `PCFSoftShadowMap`, so the map type stays `PCFShadowMap`;
  `shadowSoftness: soft` uses `lighting.shadow.radius` as the PCF radius, `hard` radius 1. The sky
  dome is drawn with `toneMapped: false` so its horizon equals the fog colour exactly (three
  applies fog after tone mapping).
- `WorldScene.updateView(camera, focus)` once per frame (sky, ground cover, props);
  `PropLayer.updateView(camera, focus)` (tree LOD, roof fade), `PropLayerQuality` gains optional
  `treeLodDistanceM`, `roofFade`.

### Tools (M4.3.1)

- E2E scenario **`assets`** = `runLookAssets` alone (needs an nginx entrypoint with the built
  client).
- E2E scenario **`manifest`** (`tools/e2e/src/manifest.ts`): every `files` entry of
  `content/assets.yaml` is served at `/<file>?v=<sha8>` with HTTP 200, the manifest size and sha256
  (not the SPA fallback); no `planned` entry; total and first entry (`lobby` + `world`) within the
  manifest `budget`. Any entrypoint (nginx, `vite preview`, Vite dev); part of `all`.
- `pnpm assets:check` fails on any `planned: true` entry (`<id>: planned entry without a file …`),
  so `pnpm check` and CI enforce "a finished milestone has none". `--allow-planned` (or
  `RONNAGE_ALLOW_PLANNED_ASSETS=1`) accepts them for the parallel-writer phase and prints
  `Warning: N planned asset(s) allowed …` instead.

## M4.5 contracts: orientation and controls, running (protocol v6, content v7)

Spec: `docs/milestones/M4.5.md`, decision: ADR 0016 (running, combat lockout, path re-timing).
**`PROTOCOL_VERSION` 5 → 6** (new C→S message, new `MobState` fields), the one bump of the
milestone; a P1 `server_notice` (S→C) may ride on v6. **`CONTENT_FORMAT_VERSION` 6 → 7.** No DB
change, no migration, no HTTP change, no new dependency. Client and server deploy together: an
open v5 tab gets `4001 error.outdated_client` on join and reloads.

### Protocol (`packages/protocol`, v6)

- C→S (Zod strict, rate limits in `CLIENT_MESSAGE_RATE_LIMITS`):

| Message   | Payload                                            | Rate | Server                                                                                                                                                               |
| --------- | -------------------------------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `move_to` | `{ x: Coord, z: Coord, seq?: u32, run?: boolean }` | 10/s | `run` present → sim commands `locomotion.set_run {run}` then `movement.move_to {x, z, seq}` in the same tick (`run` stripped); absent → only `move_to` (intent kept) |
| `set_run` | `{ run: boolean }`                                 | 4/s  | `locomotion.set_run {run}`; failures (not spawned yet) are only debug-logged, never sent to the client                                                               |

- S→C (owner only):
  - `path` gains optional `retimed: true`: the running path re-timed after a walk/run switch
    (intent toggled, lockout started or ended). Same `seq`, `points` = current position then the
    remaining waypoints, `speed` = new speed, `tick` = current tick; never with `partial`. Clients
    process it like any `path` whose seq is the newest (no new move marker).
  - `run_state {run: boolean, locked: boolean}`: after spawn, takeover and reconnect, then
    whenever one flag changed (diff after each step against the last sent value). `run` = intent,
    `locked` = combat lockout active (the character walks).
- State: `MobState` (+ `MobStateView`) gains `aggressive: boolean` (static, template
  `ai.type === 'aggressive'`) and `targetId: uint32` (the mob's auto-attack target, 0 = none,
  projected each step, assigned only on change). `PlayerState` unchanged (running is visible
  through the speed).
- Speeds: walk = `balance.movement.player_speed_mps` (`welcome.playerSpeedMps`), run = walk ×
  `balance.movement.run_factor` (5 × 1.4 = 7 m/s in M4.5; 5 × 1.8 = 9 m/s since M4.8.1). Attack
  approaches use the same speed rule.

### Sim (`packages/sim`)

- `movement`: component `SpeedFactor {factor}` (absent = 1), `MovePath.fixedSpeed?` (paths planned
  with an explicit speed, e.g. mob strolls, are never re-timed), `planMove` speed =
  `options.speed ?? (MoveSpeed?.mps ?? player_speed_mps) × speedFactorOf(world, entity)`,
  `setSpeedFactor(ctx, entity, factor)` (`SPEED_FACTOR_RANGE` 0.1–4; re-times a running
  non-fixed path without A*, emits `movement.retimed {entity, seq, points, speed, tick}`),
  `speedFactorOf(world, entity)`.
- New module `locomotion` (after `combat`, before `spawn`; docs/modules/locomotion.md): component
  `Run {intent, lockedUntilMs, active}` (added on `presence.player_entered`), command
  `locomotion.set_run {run}` (`LOCOMOTION_COMMANDS.setRun`; errors `invalid_actor`,
  `invalid_payload`; idempotent; allowed while dead), system `locomotion.unlock` (pre_update,
  order 20, before `movement.advance`), event `locomotion.run_changed {entity, run, locked, lockStarted}`, query
  `runStateOf(world, nowMs, entity) → {run, locked, active} | null`. Every swing (hit, crit or
  miss) dealt or taken and every `vitals.damaged` locks running for
  `balance.movement.run_combat_lockout_s` (0 = never); `vitals.respawned` and the end of the
  fight (`isFightOver` of `vitals`) clear the lock.
- The run intent is not persisted: the client re-sends `set_run` after every `self`.

### Server adapter (`apps/server`)

- `rooms/commands.ts`: `toCommands(message, actor): Command[]` (replaces `toCommand`),
  `MESSAGE_COMMANDS.set_run = LOCOMOTION_COMMANDS.setRun`.
- `rooms/movement-messages.ts`: `retimedPathMessage(event)`.
- `ZoneRoom`: `Binding.runSent` cache (reset with vitals/progress/stats in `resendOwnerState` and
  on `player_entered`), `sendRunState()` after `sendProgress()`, `projectMobs` (`rooms/zone-projection.ts`)
  writes `targetId` from `AutoAttack`.
- Metrics (no labels): `ronnage_path_retimes_total` (re-timed paths sent),
  `ronnage_run_lockouts_total` (`locomotion.run_changed` with `lockStarted: true`, i.e. only
  unlocked → locked; an intent change during a lockout does not count).

### Content v7 (`CONTENT_FORMAT_VERSION = 7`)

- `balance.movement.run_factor` (1–2, 1 = running off) and `run_combat_lockout_s` (≥ 0), both
  required.
- `balance.ui.con_bands {trivial_max, easy_max, even_max, hard_max}` (integers, strictly
  increasing): band of `mob.level − player.level` → trivial / easy / even / hard / deadly
  (`conBand` in `@ronnage/shared`).
- Zone `areas` (default `[]`): `{id (snake_case, unique in the zone), name_key, kind: town | wild |
landmark, level_range? {min, max} (forbidden for town), rect {x, z, width, depth} (NW corner,
inside the zone)}`. First match in list order wins (`areaAt` in `@ronnage/shared`).
  Content-build cross-checks (zones with a map): every area contains a walkable nav cell, and the
  first `town` area contains `spawn_point`.
- `visuals.characters.rules.run_clip_speed_mps?` (optional): the `run` loop plays at
  `clamp(speed / run_clip_speed_mps, 0.75, 1.6)`.
- i18n: M4.5 UI keys live in the dotted blocks `ui.nav`, `ui.run`, `ui.target`, `ui.hud`,
  `ui.keybind`, `ui.interface` and are required by content-build (`NAV_I18N_KEYS` in
  `tools/content-build/src/nav-i18n-keys.ts`); area names in `area.<zone>.<id>` are checked as
  `name_key` references.

### Client (`apps/client`)

- World guide: the build bakes `__WORLD_GUIDE__ = worldGuideOf(bundle)` (`@ronnage/content-schema`
  `guide.ts`): `{conBands, zones: {[zoneId]: {areas: [{id, nameKey, kind, levelRange | null,
rect}], town: {x, z} | null}}}` (`town` = centre of the first town area). Access through
  `bakedWorldGuide()` / `zoneGuideOf()` (`src/world-guide.ts`).
- Settings stay under the localStorage key `ronnage.settings.v1`, record `version: 2` with new
  sections `controls {bindings: {[KeyActionId]: [code | null, code | null]}, alwaysRun}` and
  `interface {uiScale 0.8–1.4, showCompass, showMinimap, minimapRotate, minimapZoom (index into
MINIMAP_ZOOM_RADII_M = [24, 40, 60, 72] m, the widest below `max_target_distance_m` 80 m), showPing}`; a v1 record migrates in place (missing
  sections get defaults). Key registry: `src/input/keymap.ts` (`KEY_ACTIONS`, `FIXED_CONTROLS`,
  `RESERVED_CODES`, `defaultBindings()`); defaults keep every pre-M4.5 key and add `ShiftLeft` /
  `ShiftRight` (run while held), `KeyR` (always run), `KeyM` (map), `Equal`/`NumpadAdd` and
  `Minus`/`NumpadSubtract` (minimap zoom). Since the M4.6 + M4.7 merge `Enter`/`NumpadEnter`
  are in `RESERVED_CODES` (they open the chat input, fixed control `chat`), and while a text
  entry has the focus the world input fires no game key: a keydown in a text field and a
  `focusin` on one release every held key (`WorldKeys.textFocus()`), so held WASD stops the
  steering (`steer {angle: null}`).
- Map storage (per character and zone, browser only): pin `ronnage.mappin.v1.<characterId>.<zoneId>`
  = `{"x", "z"}`; explored-area fog `ronnage.mapfog.v1.<characterId>.<zoneId>` = `{"c", "r", "b"}`
  (grid of 8 m cells, base64 bitset). Invalid data → empty.
- Minimap and map dots come only from the client's `state.players` / `state.mobs` (AOI);
  a minimap or map click sends a normal `move_to` (with `run`).
- Ping: Colyseus protocol-level `room.ping` (no room message, no server change).

### Tools (M4.5)

- E2E scenario **`nav`** (`tools/e2e/src/nav.ts`, in `game` and `all`): fresh verified rune mage;
  `run_state {false, false}` within 2 s of `self`; `set_run` → `run_state`; `move_to {run: true}`
  → `path.speed` 7; `set_run {false}` mid-path → `path {retimed: true}` (same seq, speed 5,
  current position first, same end); fight in the beginner meadow → `run_state.locked`, mob
  `targetId` = own entity, beginner mobs `aggressive: false`, locked `move_to {run: true}` walks;
  unlock pushed after lockout + 1.5 s; a 60 m diagonal "minimap click" gets a path; the built
  bundle contains the world guide (`honey_meadow`, its level range, `conBands`) and the settings key.
- Load test `--run <share>` (0–1, default 0.5): running bots send `set_run {run: true}` after
  every `self` and `run: true` with every `move_to`; every bot counts received paths by speed
  (walk / run / other, re-timed); `--assert-aoi` also fails on any other speed.

## P1 contracts: password reset, bug reports, backups (HTTP only, no protocol change)

Spec: `docs/milestones/P1.md`, decisions: ADR 0018 (password reset), 0019 (bug reports), 0020
(backups), 0021 (no pay-to-win). HTTP-only and additive: P1 itself does not touch `PROTOCOL_VERSION` (no WebSocket
message, join option or state change; v6 comes from M4.5), `CONTENT_FORMAT_VERSION` unchanged.

### Protocol (`packages/protocol`)

- `API_ROUTES.passwordResetRequest = '/api/auth/password-reset/request'` (POST, no auth, no CSRF
  header), `API_ROUTES.passwordResetConfirm = '/api/auth/password-reset/confirm'` (POST, no auth,
  no CSRF header), `API_ROUTES.bugReport = '/api/bug-report'` (POST, Bearer).
- `RESET_PASSWORD_PATH = '/reset-password'`, `RESET_PASSWORD_TOKEN_PARAM = 'token'`,
  `PASSWORD_RESET_TOKEN_LENGTH = 43`, `PASSWORD_RESET_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/`,
  `isPasswordResetTokenFormat`, `passwordResetLink(baseUrl, token)` →
  `${baseUrl}/reset-password#token=${token}` (token in the fragment, like the verification link).
- `checkPassword(password)` and `isEmailFormat(normalizedEmail)` (extracted from
  `checkCredentials`, same rules: `AUTH_LIMITS.passwordMinLength` 10 … `passwordMaxLength` 128
  code points).
- `PasswordResetRequestSchema` (strict `{email}`), `PasswordResetConfirmRequestSchema` (strict
  `{token, password}`), every field ≤ 1024 chars. `MetaResponseSchema` gains `passwordReset
{enabled, linkTtlS, resendCooldownS}` (default `{false, 3600, 60}` for an older server).
- `HTTP_ERRORS`: `reset_token_invalid` 400 (malformed, unknown, used or superseded),
  `reset_token_expired` 410.
- `packages/protocol/src/bug-report.ts`: `BUG_REPORT_CATEGORIES` (`gameplay, graphics, controls,
connection, performance, text, other`), `BUG_REPORT_LIMITS` (description 10–2000 code points
  after trimming, ≤ 20 client errors, message ≤ 300, source ≤ 200, client version 1–32, zone id
  1–64, user agent stored ≤ 512, |coordinate| ≤ 100000, viewport ≤ 20000 px, client error
  `atMs` 0 … `maxClientErrorAtMs` 4102444800000 (2100-01-01), body ≤ 32 kB, client budget
  `clientBodyBudgetBytes` 31 kB),
  `CLIENT_ERROR_KINDS` (`error, unhandled_rejection, console`), `ClientErrorEntrySchema`,
  `BugReportContextSchema {clientVersion, characterId: uuid|null, zoneId|null, position {x, z}|null,
viewport?, performance?, view?, errors}` (`view`: see „What a report saw“ at the end), `BugReportRequestSchema` (strict `{description, category?, context}`),
  `BugReportResponseSchema {id}`, `bugReportReference(id)` (first 8 chars),
  `redactDiagnosticText` (`sanitizeDiagnosticText`, then e-mails → `[email]`, `Bearer …` →
  `Bearer [token]`, `token=` URL parameters and runs of 32+ token characters → `[token]`; pure,
  idempotent), `sanitizeDiagnosticText` (drops C0 controls except tab/LF/CR – PostgreSQL rejects
  U+0000 in `text`/`jsonb` – and replaces lone surrogates with U+FFFD; also applied to the
  description by the schema), `utf8ByteLength`, `bugReportBodyBytes`,
  `fitBugReportToBodyLimit(request, budget)` (drops the oldest client errors until the JSON fits;
  the client sends only fitted bodies, because code-point limits do not bound the byte size).

### HTTP API (`apps/server`)

| Route                                   | Auth   | Rate limit                                                                                                                     | Answers                                                                                                                                               |
| --------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/auth/password-reset/request` | –      | `passwordResetRequestPerIp` 10 / 600 s (× scale); per account `PASSWORD_RESET_COOLDOWN_S`, `_MAX_PER_DAY` (silent, not scaled) | always `204` (sent before any work; unknown, malformed or banned address and the per-account limits are silent), `400 invalid_request`, `429`         |
| `POST /api/auth/password-reset/confirm` | –      | `passwordResetConfirmPerIp` 20 / 600 s (× scale)                                                                               | `204`, `400 reset_token_invalid`, `410 reset_token_expired`, `400 password_too_short {min}` / `password_too_long {max}`, `400 invalid_request`, `429` |
| `POST /api/bug-report`                  | Bearer | `bugReportPerAccount` 5 / 3600 s (× scale); none for `gm` and `admin` (role and ban read from the DB)                          | `201 {id}`, `400 invalid_request` (schema, malformed or > 32 kB body), `401 unauthorized`, `429`; no e-mail verification gate                         |

`GET` on these routes answers `404 not_found`. A successful confirm, in one transaction: marks the
token used, stores the argon2id hash, sets `email_verified_at` when it was null (the link proves the
address), deletes the account's other unused reset and verification tokens, revokes every refresh
session of the account (`session.revoked_at`) and bumps `account.credentials_epoch`; the route then
clears the failed logins of the e-mail (5 / 900 s per e-mail and client address, 100 / 900 s per e-mail; ADR 0005, addendum). Every session row carries the
`credentials_epoch` its login read before checking the password (rotation copies it), and
`POST /api/auth/refresh` revokes the family and answers `401 session_expired` when it differs from
the account's: a login or rotation racing the reset cannot outlive it. Access tokens carry the same number (claim `epoch`) and are refused
like expired ones once it differs, by every Bearer route and by `onAuth` (4004); open zone connections of the account end at once with `error` 4004
(ADR 0018, addendum). A banned account whose access token still lives gets `403 account_banned` from `/api/characters`, `/api/settings` and
`/api/hall-of-fame`, not from `/api/auth/me`, `resend-verification` and `/api/bug-report`. The bug report
service keeps `characterId` only when the character belongs to the account (else null), redacts the
description, error messages and sources, truncates the `User-Agent` header and adds the server
version; it sanitises the client version, zone id and `User-Agent`; it stores no IP address and no
e-mail. A failed insert answers `500 server_error` and is logged without the query parameters.

### DB (migrations `0004_p1_password_reset_bug_report.sql`, `0005_p1_credentials_epoch.sql`)

- `password_reset_token (token_hash text PK, account_id uuid NOT NULL → account ON DELETE CASCADE,
created_at, expires_at, used_at)`, indexes on `account_id` and `expires_at`. Only the SHA-256 hex
  of the 32-byte base64url token is stored; issuing deletes the account's unused and expired
  tokens (newest link wins).
- `bug_report (id uuid PK, account_id → account ON DELETE CASCADE, character_id → character ON
DELETE SET NULL, category, description, client_version, server_version, zone_id, pos_x, pos_z,
user_agent, viewport_width, viewport_height, client_errors jsonb DEFAULT '[]', status
new|seen|resolved (CHECK, default new), created_at, status_changed_at, version)`, indexes
  `created_at`, `(status, created_at)`, `account_id`.
- 0005: `account.credentials_epoch integer NOT NULL DEFAULT 0` (bumped by a password reset, not
  by e-mail verification) and `session.credentials_epoch integer NOT NULL DEFAULT 0`.
- No existing row changes (existing sessions keep epoch 0 = valid); rollback = drop both tables
  and both columns (manual).

### Server config (env, `apps/server/src/config.ts`)

| Variable                     | Default / rule                                                      |
| ---------------------------- | ------------------------------------------------------------------- |
| `PASSWORD_RESET_TTL_S`       | `3600` (600–86400)                                                  |
| `PASSWORD_RESET_COOLDOWN_S`  | `60` (10–3600), per account, never scaled                           |
| `PASSWORD_RESET_MAX_PER_DAY` | `5` (1–100), per account per 24 h, never scaled                     |
| `BUG_REPORT_RETENTION_DAYS`  | `90` (7–3650)                                                       |
| `HOUSEKEEPING_INTERVAL_S`    | `21600` (300–86400); first run 60 s after start, runs never overlap |

Compose passes all five through interpolation (`docker-compose.yml`); none is required. In
production `PUBLIC_BASE_URL` is required with `EMAIL_VERIFICATION_REQUIRED=true` **or whenever
`SMTP_HOST` is set** (reset links never fall back to the dev origin).
`meta.passwordReset.enabled` = the mailer can send (transport not `disabled`). Housekeeping deletes
`bug_report` rows older than the retention and reset tokens that expired or were used before a
grace period; it never rejects (errors are logged and counted).

### Mail

Kind `reset_password` (`MAIL_KINDS`), texts `email.reset.*` in `content/i18n/cs.yaml` (key list
`PASSWORD_RESET_EMAIL_I18N_KEYS`, part of `SERVER_I18N_KEYS`), same layout as the verification
e-mail (`multipart/alternative`, button + plain URL, expiry in hours or minutes, `color-scheme:
light`). The token, the link and the address are never logged.

### Metrics

`ronnage_auth_password_reset_requests_total{result}` (`sent|invalid_email|unknown_account|banned|
cooldown|daily_limit|disabled|invalid_request|rate_limited|error`),
`ronnage_auth_password_resets_total{result}` (`ok|invalid|expired|password_invalid|invalid_request|
rate_limited|error`), `ronnage_bug_reports_total{result}` (`ok|invalid_request|rate_limited|error`),
`ronnage_housekeeping_deleted_total{kind}` (`bug_report|password_reset_token`, since 20261228 also `session`: rows of login sessions a day after they expired, `SessionRepository.deleteStale`, never those of guests),
`ronnage_housekeeping_runs_total{result}` (`ok|error`); new label values
`ronnage_mails_sent_total{kind="reset_password"}` and
`ronnage_http_rate_limited_total{route=password_reset_request|password_reset_confirm|bug_report}`.

### Operator CLI (`apps/server/src/cli/reports.ts` → `dist/reports.js`)

Reads only `DATABASE_URL` (default `postgres://ronnage:ronnage@localhost:5432/ronnage`); exit 0 /
1 (error, ambiguous reference) / 2 (usage). Production `docker compose exec server node
dist/reports.js <command>`, dev `pnpm --filter @ronnage/server reports <command>`:

```
reports list   [--status new|seen|resolved|all] [--limit 20] [--json]
reports show   <ref> [--json]
reports mark   <ref> <new|seen|resolved>
reports stats
reports purge  [--days N]       # default BUG_REPORT_RETENTION_DAYS or 90
```

`<ref>` is the 8-character reference the player sees (or more of the uuid). SQL equivalents are in
the README (section "Hlášení chyb").

### Compose service `backup` (profile `backup`, `ops/backup/`)

| Property    | Value                                                                                                                                                                                    |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Activation  | only with `--profile backup` or `COMPOSE_PROFILES=backup`                                                                                                                                |
| Image, user | `postgres:19-alpine`, `user: postgres` (uid 70), `x-hardening` (read-only, `cap_drop: [ALL]`, `no-new-privileges`), tmpfs `/tmp`, 256 MB, 50 pids                                        |
| Network     | `ronnage_db` only                                                                                                                                                                        |
| Mounts      | `./ops/backup:/ops/backup:ro`, `${BACKUP_DIR:-backup_data}:/var/lib/postgresql` (named volume `ronnage_backup_data`)                                                                     |
| Env         | `PGHOST=postgres`, `PGPORT`, `PGUSER`, `PGDATABASE`, `PGPASSWORD=${POSTGRES_PASSWORD}` (`:?` in prod), `BACKUP_INTERVAL_S` 21600, `BACKUP_START_DELAY_S` 300, `BACKUP_KEEP` 28, `TZ=UTC` |
| Entrypoint  | `sh /ops/backup/backup.sh`; with arguments it runs them instead (`docker compose --profile backup run --rm backup <command>`)                                                            |
| Healthcheck | `sh /ops/backup/healthcheck.sh` every 5 min (start period 10 min): `last-success` ≤ 2 × interval old, or start grace `BACKUP_START_DELAY_S + 600` s                                      |

Files in the backup directory: `ronnage-<YYYYmmddTHHMMSSZ>.dump` (`pg_dump -Fc -Z 6 --no-owner
--no-acl`, written as `.partial`, checked with `pg_restore --list`, then renamed),
`<name>.dump.sha256` (`sha256sum -c` compatible), `last-success` (`<epoch> <name>`), `started`
(loop start marker). Rotation keeps the newest `BACKUP_KEEP` dumps. `BACKUP_ONCE=1`: one backup,
exit code 0/1; invalid env: exit 2. `restore-test.sh [dump]`: newest dump unless given, checksum,
restore into `ronnage_restore_test_<epoch>` (always dropped), checks `account`, `character`,
`session`, `email_verification_token`, `password_reset_token`, `bug_report`,
`drizzle.__drizzle_migrations`; `RESTORE_TEST_COMPARE=present` (default: migration count equal,
non-empty source tables non-empty in the restore) or `exact` (all counts equal); exit 0/1/2.
`restore.sh --confirm <dump>`: the restore procedure – checksum and archive check, refuses while
sessions are connected to `PGDATABASE`, restores into a new `<db>_restore_<stamp>` with
`--single-transaction --exit-on-error` (dropped on failure, the live DB untouched), then swaps in
one transaction (`<db>` → `<db>_before_restore_<stamp>`, new → `<db>`); never `pg_restore --clean`
over the live schema; exit 0/1/2. `restore-drill.sh` (only with `RESTORE_DRILL=1`, CI/throwaway):
simulates a newer live schema, runs `restore.sh` and checks the counts. CI job
`backup-restore` runs migrate → `test-seed.sql` → one backup → `restore-test.sh` (exact) →
`restore-drill.sh` in
`postgres:19-alpine` containers (uid 70, read-only). No encryption and no off-site copy inside the
stack (ADR 0020 §5–6).

### Tools (P1)

- **Mail sink library:** `extractPasswordResetToken(text)` (`/reset-password#token=<43>` link,
  same semantics as `extractVerificationToken`), exported from `@ronnage/mail-sink`.
- **E2E scenario `reset`** (`tools/e2e/src/reset-scenario.ts`, in `game` and `all`): fresh
  unverified account `e2e-reset-<hex>@ronnage.test`; `meta.passwordReset.enabled`; unknown and
  malformed addresses → 204 without mail, `{}` / extra key → 400; one reset e-mail (catalog
  `email.reset.subject`, multipart/alternative, same fragment link in text and HTML,
  `color-scheme`); a second request inside the cooldown sends nothing; confirm with a malformed
  token → 400 `reset_token_invalid`, GET → 404, 5-char password → 400 `password_too_short {min: 10}`;
  confirm → 204, again → 400; the old refresh cookie → 401 `session_expired`, old password → 401,
  new password → 200 with `emailVerified: true`, characters → 200. The new password is generated
  per run and never printed.
- **E2E scenario `report`** (`tools/e2e/src/report-scenario.ts`, in `game` and `all`): fresh
  verified account `e2e-report-<hex>@ronnage.test` with a character; without Bearer → 401, `{}` and
  a 5-character description → 400, a full report → 201 `{id}`, a report with a random foreign
  character id → 201 (dropped server-side, covered by the server tests).
- **`entrypoint`** also checks that `/reset-password` serves the SPA (`no-cache`).

## M4.6 contracts: WASD steering, prediction, first-steps guide (protocol v7, content v8)

Spec: `docs/milestones/M4.6.md`, decision: ADR 0022 (supersedes ADR 0007 §4/§10 and ADR 0012 §5
for keyboard movement only). **`PROTOCOL_VERSION` 6 → 7**, one bump shared with the parallel
milestone M4.7 (chat): both set exactly 7. **`CONTENT_FORMAT_VERSION` 7 → 8** (owned by M4.6).
No DB change, no migration, no HTTP change, no new npm dependency. Client and server deploy
together: an open v6 tab gets `4001 error.outdated_client` on join and reloads.

### Protocol (`packages/protocol`, v7, `src/steer.ts`)

- C→S (Zod strict; entries at the END of `CLIENT_MESSAGE_SCHEMAS` / `CLIENT_MESSAGE_RATE_LIMITS`):

| Message | Payload                                                      | Rate | Server                                                                                                                 |
| ------- | ------------------------------------------------------------ | ---- | ---------------------------------------------------------------------------------------------------------------------- |
| `steer` | `{ angle: u16 (0..65535) \| null, seq: u32, run?: boolean }` | 20/s | `run` present → `locomotion.set_run {run}` first, then `movement.steer {angle, seq}` in the same tick (`run` stripped) |

`angle` is a world heading in the `PlayerState.heading` convention (0 = +Z, 16384 = +X;
dx = sin, dz = cos); `null` = keys released. A new `seq` (shared counter with `move_to` /
`stop` / `attack`) starts a new intent; the same `seq` is a heartbeat that only refreshes the
timeout and never revives an ended intent. Client constants: `STEER_HEARTBEAT_MS` 200 (repeat
while an angle is held, none while standing), changes coalesced to ≤ 15/s.

- S→C (owner only): `steer_ack {seq, steps, tick, x, z, active, ended?}` (end of `ServerMessages`).
  `steps` = ticks the server applied intent `seq` (blocked steps count; 0 for a null or refused
  intent), `x`/`z` = position after `tick` (multiples of 1/1024 m while active), `ended` ∈
  `released | expired | immobile | superseded` only when `active` is false. Sent after (a) the
  first tick a new intent was applied or ended/refused, (b) every `STEER_ACK_INTERVAL_TICKS` (2)
  ticks while active, (c) the tick the current intent ended (`Binding.steerSent`, reset on spawn,
  takeover and reconnect). A takeover or reconnection also resets the sim intent
  (`movement.steer_reset`), so the new connection gets no ack of the previous connection's
  intent. Rejections go through `move_rejected {seq, reason, i18nKey}`
  (`immobile`, `invalid`); steering has no `blocked` / `busy` / `too_far` / `detour`.
- `WelcomeMessage.runFactor` (= `balance.movement.run_factor`): running speed is exactly
  `playerSpeedMps * runFactor` (the same double the sim uses).
- State and join options unchanged. `PlayerState.moving` is true while steering moved the
  character in the last tick, `heading` = the steering angle.

### Shared (`packages/shared`)

- `steering.ts`: `STEER_UNITS_PER_M` 1024, `STEER_ANGLE_STEPS` 65536, `STEER_DIR_SCALE` 16384,
  `CollisionGrid {cols, rows, cellSize, blocked}` (structurally the sim's `NavGrid`; outside =
  blocked), `toSteerUnits` / `fromSteerUnits`, `headingOfSteerAngle`, `steerAngleOfHeading`
  (client only), `steerStepUnits(speed, tickMs) = round(speed·tickMs·1024/1000)`,
  `cellUnitsOf`, `isUnitWalkable`, `steerDirection(angle)` (integer table, + − × ÷ only, no
  `Math.sin`), `stepWithCollision(grid, x, z, angle, stepUnits) → {x, z, blockedX, blockedZ}`
  (units; sub-steps of at most half a cell, x then z, clamp at a blocked cell's edge = sliding,
  never enters a blocked cell or cuts a corner), `collisionGridFromRuns`, `openCollisionGrid`.
- `steer-predictor.ts`: `SteerPredictor` (fixed local step = tick, history ring
  `STEER_HISTORY_STEPS` 64, `setIntent(seq, angle | null, speedMps)`, `setSpeed`,
  `advance(dtMs)`, `reconcile(ack) → {error, shiftX, shiftZ, snapped, ended}`, `reset`,
  `position`, `renderPosition`, `heading`, `seq`, `steering`, `moved`), `STEER_SNAP_M` 3. Used by
  the browser (`render/self-motion.ts`) and the sim-runner desync harness.

### Sim (`packages/sim`, module `movement`)

- Command `movement.steer` (`MOVEMENT_COMMANDS.steer`, payload `SteerPayload {angle, seq}`;
  errors `invalid_actor`, `invalid_payload`, `immobile`), component `Steer {seq, angle, active,
heardAtMs, steps, moved, speed, tick, ended?}` (added by the first steer, kept while the entity
  lives), system `movement.steer` (update, order 1, ascending ids; no A*, no search credit),
  events `movement.steer_started {entity, seq, tick}` (inactive → active only, metrics),
  `movement.steer_intent {entity, seq, angle, tick}` (every accepted new intent with an angle,
  also a new direction while steering; review fix) and
  `movement.steer_ended {entity, seq, reason, x, z, tick}`, `movement.stopped` reason
  `steered`, queries `steerStateOf(world, entity) → SteerState | null` and
  `steerVelocityOf(world, entity) → {vx, vz} | null`; `isMoving` is also true while steering
  moved the entity.
- Interplay: a new intent removes a running path (`stopped {reason: 'steered'}`); every new path
  (`planMove`: own `move_to`, combat approach) and `movement.stop` end steering (`superseded`);
  death ends it on the next tick (`immobile`); an intent not heard for
  `balance.movement.steer_timeout_s` ends `expired`. `combat` stops the auto-attack on
  every `movement.steer_intent` and leads its chase by `velocity × repath_interval`. An own
  attack and steering are mutually exclusive on the server (review fix): `startAutoAttack`
  ends active steering (`superseded`, public `stopSteering(ctx, entity, reason?)`), also when
  the target is already in reach, and the in-reach branch of `combat.update` ends it too, so a
  modified client never swings while it moves.
- Trusted command `movement.steer_reset` (`MOVEMENT_COMMANDS.steerReset`, payload `{}`; never
  mapped from a client message; API `resetSteering(ctx, entity)`): ends active steering
  (`superseded`) and removes `Steer`, so the next `movement.steer` with any `seq` starts a new
  intent. `ZoneRoom` enqueues it on every takeover (duplicate login, rejoin while lingering)
  and reconnection, because a new page's `seq` counter restarts at 0 and could otherwise equal
  the stored `seq` and be taken for a heartbeat (review fix). Speed = base ×
  `SpeedFactor` read every tick (running and the combat lockout of ADR 0016 apply unchanged).

### Server adapter (`apps/server`)

- `rooms/commands.ts`: `steer` → `[locomotion.set_run]` + `movement.steer`;
  `MOVEMENT_COMMANDS.steer` is a movement intent command (failures → `move_rejected`).
- `rooms/steer-messages.ts`: `shouldSendSteerAck(sent, state)`, `steerAckMessage(state, position,
tick)`; `ZoneRoom.sendSteerAcks(tick)` after each step (all changes marked `// M4.6`).
- Metrics (appended): `ronnage_steer_started_total`, `ronnage_steer_ended_total{reason}`,
  `ronnage_steer_acks_total`.

### Content v8 (`CONTENT_FORMAT_VERSION = 8`)

- `balance.movement.steer_timeout_s` (required, 0.3–2; shipped 0.6).
- Required `content/tutorial.yaml` → `ContentBundle.tutorial` (`TutorialSchema`,
  `packages/content-schema/src/tutorial.ts`): `version` (positive int; stored progress of another
  version is discarded), `auto_start_max_level` (3), `steps[]` (1–20, unique snake_case `id`,
  `title_key`, `text_key`, optional `keys {param: TutorialKeyAction}` with `TUTORIAL_KEY_ACTIONS`
  ⊆ the client key registry, `trigger`: `move {distance_m}`, `run {distance_m}`, `target`,
  `auto_attack`, `open_panel {panel: map | character}`). Client only; the server ignores it.
- Content-build: `*_key` references of the guide are checked in every catalog; `checkTutorial`
  (`tools/content-build/src/tutorial.ts`) requires the ICU arguments of each step's `text_key`
  to equal its `keys` param names, and `title_key` to use only those names, in every locale
  (issue at `steps.<i>.keys`).
- i18n: dotted blocks `ui.steer` and `ui.tutorial` before the M4.7 blocks (`chat.rejected`,
  `system`, `ui.chat`, `ui.moderation`, `ui.gm`) and `ui.credits`, required by content-build (`STEER_I18N_KEYS`,
  `tools/content-build/src/steer-i18n-keys.ts`); step texts `ui.tutorial.step.<id>.{title,text}`
  are checked as `*_key` references.

### Client (`apps/client`)

- Key registry (`src/input/keymap.ts`): `hold` actions `move_forward` / `move_back` /
  `move_left` / `move_right` (defaults W / S / A / D, labels `ui.steer.action.*`), `stop` =
  `KeyX` (was `KeyS`), `camera_left` / `camera_right` = Q / E with ← / → as secondary keys.
- Settings: localStorage key still `ronnage.settings.v1`, record `version: 3` adds
  `camera.autoFollow` (default true); a v2 record migrates its bindings (`stop` on its v2 default
  S → X; new move actions get their defaults unless the code is taken, then the slot is empty).
- Build: virtual module `virtual:ronnage-zone-collision` (RLE runs of each zone's nav grid, own
  chunk, ~13 kB) decoded with `collisionGridFromRuns`; M6.2: the runs travel packed as base64
  varints with the map id (`PackedZoneCollision`, `render/scene-codec.ts` `unpackRuns`, 2048² grid,
  ~90 kB, ~50 kB gzipped), still decoded with `collisionGridFromRuns`; define `__TUTORIAL__` (the bundle's
  `tutorial`).
- Dev only: `?lag=<ms>` (0–1000) under the Vite dev server delays outgoing sends and incoming
  room messages by `lag/2` each (state patches are not delayed).
- First-steps guide (`src/ui/tutorial/`, `docs/modules/client-tutorial.md`): API
  `createTutorialHud({tutorial, t, storage, bindings, onDismissed?}) → TutorialHud {element,
start(characterId, level), stop(), restart(), refreshKeys(), dispose(), moved(distanceM,
running), targetSelected(), autoAttackStarted(), panelOpened(panel)}`,
  `restartTutorial(storage, characterId | null)`, `bakedTutorial()`. Progress per character in
  `ronnage.tutorial.v1.<characterId>` = `{"version", "done": [stepId…], "dismissed",
"restarted"?}` (invalid or other version → none); key `ronnage.tutorial.v1.*` = "show again to
  every character" marker. Auto-start: stored unfinished and not dismissed → shown; no record →
  shown (and stored) only when `level <= auto_start_max_level` or the marker is set; a restarted
  record shows at any level. Steps complete strictly in order; the done message stays 6 s.

### Tools (M4.6)

- sim-runner scenario **`steer`** (`tools/sim-runner/src/steer-scenario.ts`): walkers steer with
  `movement.steer` through a deterministic network model (75 ms + 0–20 ms each way, ordered),
  heartbeats, expiry, runners, respawns; new invariant `steer_state_valid` (active ⇒ angle set,
  not `Immobile` except in the death tick, no `MovePath`; active with steps > 0 ⇒ position on the
  1/1024 m grid) for every scenario, `speed_bounded` accepts the steering speed + 2/1024 m;
  desync harness = one `SteerPredictor` per walker reconciling acks built by the §8.2 rules;
  summary count / p50 / p95 / p99 / max / non-zero share; `--max-desync-m` (default 0.5) → exit 1
  when p95 reaches it or nothing was comparable.
- Load test `--steer <share>` (0–1, default 0): steering bots (hold 1–4 s, pause 0.5–2 s,
  heartbeat 200 ms, `--run` applies) with a wall assertion against the bundle's collision grid.
- E2E scenario **`steer`** (`tools/e2e/src/steer.ts`, in `game` and `all`): welcome `runFactor`,
  acks on the 1/1024 m grid, sliding along the west town wall (x = 25.0), release, expiry without
  revival, supersede by `move_to`, run steps of 0.7 m, rate limit.

## M4.7 contracts: chat and moderation (protocol v7 shared with M4.6, DB migration 0006)

Spec: `docs/milestones/M4.7.md`, decisions: ADR 0023 (chat: server service, channels, filter,
block, report) and ADR 0024 (roles, sanctions, GM commands, audit). **`PROTOCOL_VERSION` 6 → 7**,
one bump shared with the parallel M4.6 (WASD); both milestones ship in the same release. **No
`CONTENT_FORMAT_VERSION` change** (M4.6 owns the bump to 8): `moderation` is an optional bundle
part like `audio`. **DB migration `0006_m4_7_chat_moderation`** (owned by M4.7; M4.6 has no
migration, so 0006 is the only schema change of the combined M4.6 + M4.7 release). No new dependency. Client and server deploy together: an open v6 tab
gets `4001 error.outdated_client` on join and reloads.

### Protocol (`packages/protocol/src/chat.ts`, v7)

- C→S (Zod strict, rate limits in `CLIENT_MESSAGE_RATE_LIMITS`; M4.7 entries are appended at the
  end of `CLIENT_MESSAGE_SCHEMAS`/`CLIENT_MESSAGE_RATE_LIMITS`):

| Message         | Payload                                                                                                                                                                                                         | Rate | Answer                                     |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------ |
| `chat`          | `{channel: 'say'\|'zone', text}` \| `{channel: 'whisper', to: Name, text}` (replaces the never-handled v6 `{channel: 'local'\|'global', text}`)                                                                 | 4/s  | `chat_message` echo or `chat_rejected`     |
| `gm_command`    | `{cmd: 'kick', target, reason?}` \| `{cmd: 'mute', target, minutes: 1–10080, reason?}` \| `{cmd: 'unmute', target}` \| `{cmd: 'announce', text}` \| `{cmd: 'teleport_to', target}` \| `{cmd: 'summon', target}` | 2/s  | `gm_result`                                |
| `block`         | `{name}`                                                                                                                                                                                                        | 2/s  | `social_result` (+ `block_list` on change) |
| `unblock`       | `{name}`                                                                                                                                                                                                        | 2/s  | `social_result` (+ `block_list` on change) |
| `report_player` | `{name, category: spam\|harassment\|hate\|cheating\|name\|other, note?}`                                                                                                                                        | 1/s  | `social_result`                            |

`text` = `ChatTextSchema` (`plainText(200)`): ≤ 800 UTF-16 units pre-check, then
`normalizePlainText`: NFKC, invisible format characters (`\p{Cf}`: zero-width space/joiner, soft
hyphen, word joiner, BOM, tag characters, LRM/RLM) dropped except a ZWJ between two emoji, runs
of combining marks cut to `CHAT_LIMITS.maxCombiningMarks` (3), trimmed; then 1–200 code points,
no `\p{Cc}`/`\p{Zl}`/`\p{Zp}`, no bidi controls (U+202A–202E, U+2066–2069; refused). The server
filter checks exactly the delivered text. `Name` =
`CharacterNameRefSchema` (trimmed, 1–32, letters only); unknown names are an outcome
(`not_found`), not a schema error; the server matches with `characterNameKey`. GM `reason`
`plainText(120)`, report `note` `plainText(200)`. The 4/s transport limit of `chat` is only a
backstop (generic `error 4003 rate_limited`); the gameplay limit is the chat service's.

- S→C (M4.7 entries appended at the end of `ServerMessages`):

| Message         | Shape                                                                                                  | To                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| `chat_message`  | `{id, channel: say\|zone\|whisper, fromEntityId?, fromName, toName?, staff?: 'gm'\|'admin', text, ts}` | recipients + sender echo (`toName` only on the sender's whisper echo) |
| `chat_rejected` | `{reason, i18nKey, params?, retryInS?}`                                                                | sender                                                                |
| `chat_status`   | `{role: player\|gm\|admin, mutedUntil: number\|null}` (`0` = permanent mute)                           | owner, after `self` and on every change                               |
| `system_msg`    | `{i18nKey, params?}` (existing type, first real use)                                                   | per key, below                                                        |
| `gm_result`     | `{cmd, ok, reason?, i18nKey, params?}`                                                                 | the GM                                                                |
| `block_list`    | `{entries: {name}[], max}`                                                                             | owner, after `self` and after every change                            |
| `social_result` | `{action: block\|unblock\|report, ok, reason?, i18nKey, params?}`                                      | sender                                                                |

- Reasons → i18n keys (maps in chat.ts, content-build requires every key):
  - `chat_rejected.reason` (`CHAT_REJECT_REASONS`): `muted` (`params.until` epoch ms; permanent →
    `i18nKey: 'chat.rejected.muted_permanent'`, no params), `rate_limited` (`retryInS` and
    `params.seconds`, the same whole number ≥ 1), `repeated`, `blocked_word`, `link`, `not_found`
    (`params.name`), `self`, `you_blocked` (`params.name`; only for the very character name the
    sender's account blocked, another character of that account gets a silent drop with the
    normal echo, so no shared account is revealed), `invalid` (`error.invalid_message`; no
    spawned character, or the bundle has no `moderation` part).
  - `gm_result.reason` (`GM_REJECT_REASONS`): `forbidden` (role is not gm/admin, or the account
    has an active ban – then every connection of the account is also closed with 4008; with the
    moderation poll running a connection whose role is `player` is refused without a DB read,
    staff are re-read from the DB on every command; **not audited**), `not_found` (`params.name`), `protected` (`params.name`; target role ≥ own role for
    kick/mute/unmute/summon), `self`, `teleport_failed`, `error` (`error.server_error`; nothing took
    effect). Success keys `GM_SUCCESS_KEYS` (`ui.gm.result.*`) with `params.name` (+ `minutes`).
  - `social_result.reason` (`SOCIAL_REJECT_REASONS`): `not_found`, `self`, `limit` (block list
    full or 5 reports per hour), `not_blocked`, `already` (only when that very character name is
    the one stored with the block; another character of an already blocked account gets the
    answer a fresh block would get: success plus `block_list`, or `limit` on a full list), `error`; success keys
    `SOCIAL_SUCCESS_KEYS` (`ui.moderation.result.*`), params `{name}`.
  - `system_msg` keys (`SYSTEM_MESSAGE_KEYS`): `system.welcome` (owner, after spawn and takeover,
    not after a reconnect), `system.announce {text, from}` (zone), `system.muted {until}` /
    `system.muted_permanent` / `system.unmuted` (target), `system.teleported` (summoned target).
- New error codes (`ERROR_CODES`): **`4008 banned`** (`error.banned`) and **`4009 kicked`**
  (`error.kicked`). `onAuth` order (M4.7): options (4001/4002) → access token (4004) →
  **moderation profile** `joinProfile` (DB error → 4500, `null` → 4004, `bannedUntil` in the
  future → **4008**, metric `ronnage_zone_joins_total{result="banned"}`) → e-mail gate (4007) →
  character (4005) → resume check (4006). After the join: live ban (moderation poll) → `error
{4008, error.banned}` then close CONSENTED; GM kick → `error {4009, error.kicked}` then close.
  Both despawn at once **without** combat linger (`DespawnReason 'kicked'`, saved like a leave).
  A ban or kick that hits a connection waiting for a reconnection (dropped socket) rejects the
  pending reconnection instead (no `error`, there is no socket): the character despawns at once
  and the SDK's reconnect is refused; `onReconnect` also refuses a moderated client (a
  reconnection skips onAuth). A poll snapshot never overrides a GM mute/unmute or role re-read
  that happened in the room while the poll was in flight (local change sequence).
  The client ends the connection (`ConnectionEndReason` `banned` → title/login with
  `error.banned`, `kicked` → character list with `error.kicked`) and never auto-rejoins. Join
  options and the state schema are unchanged.

### Chat rules (server service `apps/server/src/chat/`, ADR 0023 §1)

- Not a sim module: a pure core (injected wall clock, no Colyseus, no DB) driven by `ZoneSocial`
  (`apps/server/src/rooms/zone-social.ts`). Text rules are pure functions in
  `packages/shared/src/moderation.ts` (`tokenizeChat`, `checkChatText`, `maskProfanity`,
  `collapseRepeatedChars`, `chatSpamKey`, …), shared with the client's optional masking.
- Order per `chat`: mute → rate (token buckets per **account**: 1/s burst 3 for all channels,
  `zone` additionally 0.2/s burst 2; characters younger than 30 min: 0.25/s burst 2, zone
  0.05/s burst 1) → text (`collapseRepeatedChars` to 5, `blocked_word`, `link`) → repeat (same spam
  key at most twice per 30 s; digits are dropped from the key) → route (`say` = AOI ∩ 30 m,
  `zone` = everybody, `whisper` by name key: `not_found`/`self`/`you_blocked` for the blocked name,
  silent drop for another character of a blocked account) → blocks
  (recipients who blocked the sender get nothing; a whisper to a blocker is delivered to nobody,
  the sender still gets the echo) → message (zone counter `id`, `ts`, `staff`). Every step after
  the rate check has consumed a token.
- Ring buffer per zone (memory only, 500 lines): report context = the target's say/zone lines and
  whispers between target and reporter (never third-party whispers), ≤ 20 lines of the last 15 min.
  Chat text is never logged and never stored except as report context.

### Content (`content/moderation.yaml` → optional bundle part `moderation`)

Schema `ModerationSchema` (`packages/content-schema/src/moderation.ts`): `chat {say_radius_m 30,
rate {per_s 1, burst 3}, zone_rate {0.2, 2}, new_character {age_minutes 30, rate {0.25, 2},
zone_rate {0.05, 1}}, repeat {window_s 30, max_same 2}, max_repeated_chars 5, ring_buffer_lines
500}`, `reports {context_lines 20, context_max_age_s 900, max_per_hour 5}`, `blocks
{max_per_account 100}`, `gm {context_mute_minutes 15}` (GM quick mute of the client's name
context menu), `filter {leet, blocked, profanity, allow, links {block, tlds}}` (own Czech +
English lists; `blocked` refuses, `profanity` is delivered and masked on the client; `leet` also
maps Cyrillic/Greek look-alike letters; `containsLink` treats `。｡．﹒․` as dots).
content-build checks `say_radius_m ≤ balance.aoi.cell_size_m × radius_cells`, duplicates across
the lists and entries in `allow`, and requires the M4.7 i18n keys
(`tools/content-build/src/chat-i18n-keys.ts` + every key of the reason maps; blocks `error.banned`,
`error.kicked`, `chat.rejected.*`, `system.*`, `ui.chat.*`, `ui.moderation.*`, `ui.gm.*` right
before `ui.credits`). Without the part the server warns once and refuses `chat` (`invalid`),
`block`/`report_player` (`social_result error`). Client: Vite define `__CHAT_FILTER__` = only
`{leet, profanity, allow}` of the filter or null (`ChatMaskFilter`; `blocked` and `links` never
ship to the browser) and `__GM_CONTEXT_MUTE_MINUTES__` = `gm.context_mute_minutes` or null.

### Sim module `gm` (`packages/sim/src/modules/gm/`)

`dependsOn: ['spatial', 'movement', 'presence']`, no components, no systems; resolved order
`spatial, movement, presence, aoi, gm, vitals, combat, locomotion, spawn, ai, progression`
(unchanged by M4.6, which adds no sim module). System command `gm.teleport {entity, x, z}` (actor must be
null; errors `forbidden`, `invalid_payload`, `not_found`, `blocked`): snaps to the nearest walkable
cell within `balance.movement.snap_radius_m`, stops movement (`stopMoving`) and M4.6 keyboard
steering (`stopSteering(…, 'superseded')`: `Steer` stays with the same `seq`, so old heartbeats
cannot revive it; the owner gets `steer_ack {active: false, ended: 'superseded'}`), sets `Position`; event
`gm.teleported {entity, x, z, heading}`. The room enqueues it for `teleport_to`/`summon` and
answers `gm_result` after the tick.

### DB (migration `0006_m4_7_chat_moderation.sql`)

- `account.role text NOT NULL DEFAULT 'player'` (CHECK `player|gm|admin`); existing accounts
  become `player`.
- `account_block (account_id, blocked_account_id)` PK, both → `account` ON DELETE CASCADE,
  `blocked_name`, `blocked_name_key`, `created_at`, CHECK not self; ≤ `blocks.max_per_account`
  rows per account (serialised by a row lock).
- `account_sanction (id uuid, account_id → account CASCADE, kind mute|ban, reason, created_at,
expires_at NULL = permanent, created_by_account_id → account SET NULL, created_by_label,
revoked_at, revoked_by_label, version)`. A ban also sets `account.banned_until` (permanent =
  `9999-12-31T23:59:59Z`) and revokes every session of the account in the same transaction; login
  and refresh refuse it at once (`403 account_banned`).
- `player_report (id uuid, reporter/target account → CASCADE, reporter/target character → SET
NULL, target_name, category CHECK, note, zone_id, context jsonb [{ts, channel, from, to?,
text}], status new|actioned|dismissed, created_at, resolved_at, resolved_by, resolution_note,
version)`; housekeeping deletes resolved reports after `PLAYER_REPORT_RETENTION_DAYS`.
- `gm_audit (id bigint identity, created_at, source game|cli, actor_account_id, actor_label,
actor_role, command, target_account_id, target_label, params jsonb, result, applied)`, **no
  FKs**; trigger `gm_audit_append_only` rejects UPDATE, DELETE and TRUNCATE (SQLSTATE 42501).
  Every GM command of a gm/admin (also failed ones, except `forbidden`) and every mutating CLI
  command is written **before** it takes effect (mute/unmute/ban/unban/role in the same
  transaction as the change). Labels: `gm:<character>`, `cli[:<operator>]`; never e-mails.
- Repository contracts: `apps/server/src/moderation/types.ts` (`ModerationRepository` for the
  room and housekeeping, `ModerationAdminRepository` for the CLI); Drizzle
  `persistence/moderation.ts`, memory `persistence/memory-moderation.ts` (tests).

### Server config (env, `apps/server/src/config.ts`)

| Variable                       | Default | Meaning                                                                                                                 |
| ------------------------------ | ------- | ----------------------------------------------------------------------------------------------------------------------- |
| `MODERATION_POLL_INTERVAL_S`   | `15`    | 0–3600; the room re-reads role, ban and mute of all connected accounts (0 = off; CLI changes then reach only new joins) |
| `PLAYER_REPORT_RETENTION_DAYS` | `180`   | 7–3650; resolved player reports older than this are deleted by housekeeping                                             |

Both are passed through by `docker-compose.yml`. A role change by the CLI reaches `chat_status`
with the next poll; the role itself is re-read from the DB on every GM command.

### Metrics

`ronnage_chat_messages_total{channel}`, `ronnage_chat_rejected_total{reason}`,
`ronnage_chat_announcements_total`, `ronnage_gm_commands_total{cmd,result}`,
`ronnage_block_changes_total{action,result}`, `ronnage_player_reports_total{result}`,
`ronnage_moderation_kicks_total{reason}`, `ronnage_moderation_polls_total{result}`; new label value
`ronnage_zone_joins_total{result="banned"}` and `ronnage_housekeeping_deleted_total{kind="player_report"}`.

### Operator CLI (`apps/server/src/cli/moderation.ts` → `dist/moderation.js`)

Reads only `DATABASE_URL`; exit 0 / 1 (error, ambiguous reference, unknown target) / 2 (usage);
user text through `terminalSafe`, never e-mail addresses. Production `docker compose exec server
node dist/moderation.js <command>`, dev `pnpm --filter @ronnage/server moderation <command>`:

```
moderation reports list [--status new|actioned|dismissed|all] [--limit 20] [--json]   # default new
moderation reports show <ref> [--json]
moderation reports resolve <ref> <actioned|dismissed> [--note <text>]
moderation mute <target> (--minutes <1..525600> | --permanent) [--reason <text>]
moderation unmute <target>
moderation ban <target> (--days <1..3650> | --permanent) [--reason <text>]
moderation unban <target>
moderation role <target> <player|gm|admin>
moderation sanctions <target> [--json]
moderation audit [--limit 50] [--target <target>] [--json]
global: --operator <label>          # audit actor `cli:<label>`, default `cli`
<target> := <character name> | email:<address> | account:<uuid>
```

Every mutating command appends a `source: 'cli'` audit row in the same transaction. A CLI mute or
ban reaches a live connection within `MODERATION_POLL_INTERVAL_S`. `--json` prints one document
(the E2E scenario reads `reports list` and `audit` rows with the field names of `types.ts`:
`targetName`, `context[].from/text`, `source`, `command`, `actorLabel`, `targetLabel`; it accepts a
bare array or an object with the list under `reports` / `audit` / `entries`). SQL equivalents are in
the README (section "Moderace").

### Tools (M4.7)

- **E2E scenario `chat`** (`tools/e2e/src/chat-scenario.ts`, helpers `chat.ts`, in `game` and
  `all`): two fresh verified accounts `e2e-chat-{a,b}-<hex>@ronnage.test` (characters
  `Mluvka…`/`Hlasek…`); `chat_status` + empty `block_list` after `self`; say echo + delivery,
  whisper with `toName`, `not_found`; `link`, `blocked_word` (first whole-word entry of
  `filter.blocked`), three quick lines → `rate_limited` (`retryInS` = `params.seconds` ≥ 1); block
  hides say and whisper for 2 s, unblock; report + `moderation reports list --status new --json`
  with the target's line in `context`; player `gm_command` → `forbidden`; CLI `role B gm`; mute
  (`chat_status.mutedUntil`, `system.muted`, `chat_rejected muted`) and unmute; announce
  (`system.announce {text, from}`); `moderation audit --json` (game mute/unmute/announce by
  `gm:<B>`, cli role change); kick → `error 4009` + close, rejoin; CLI `ban A --days 1` → live
  `error 4008` within `RONNAGE_E2E_MODERATION_POLL_S` (default 15) + 3 s, join 4008, login 403
  `account_banned`; cleanup `unban A`, `role B player` (also after a failure). Env:
  `RONNAGE_E2E_MODERATION_CMD` (default `npx --yes pnpm@12.30.1 --filter @ronnage/server
moderation`; compose: `docker compose exec -T server node dist/moderation.js`),
  `RONNAGE_E2E_DATABASE_URL` (→ the CLI's `DATABASE_URL`, never printed). Chat texts carry a
  counter in Czech digit words because the spam key ignores digits.
- **Loadtest `--chat <per-minute>`** (default 0, max 60): each bot says a neutral Czech phrase +
  digit-word counter every `60 / perMinute` s ± 30 %; summary line `chat: sent, echoed, received,
rejected by reason` (JSON `chat`); with `--chat` ≤ 6 (`CHAT_ASSERT_MAX_PER_MINUTE`) any
  `chat_rejected` fails the run.

## M4.8 contracts: mouse controls and resting (protocol v9 with P1.2, M5 and M7, content v9, final v10 with M5 and M7)

Spec: `docs/milestones/M4.8.md`, decision: ADR 0025 (refines ADR 0009 regeneration, ADR 0016
combat lockout and ADR 0022 WASD; pulls "sit and rest" forward from M7 and the NPC interaction
entry point from M6). **`PROTOCOL_VERSION` 7 → 8** during development (incompatible state change:
`PlayerState.sitting`); v8 never shipped: M4.8 is released together with P1.2 as the one
night-release bump **7 → 9** (see "P1.2 contracts"; M5 and M7 share v9). **`CONTENT_FORMAT_VERSION` 8 → 9** (required `balance.regen.sit_factor`,
same precedent as M4.5/M4.6; the merged M5 and M7 take it to 10, which keeps every v9 field). No DB change, no migration, no HTTP change, no new npm dependency.
Client and server deploy together: an open v7 tab gets `4001 error.outdated_client` on join and
reloads.

### Protocol (`packages/protocol`, v9, `src/rest.ts`)

- C→S (Zod strict; entry at the END of `CLIENT_MESSAGE_SCHEMAS` / `CLIENT_MESSAGE_RATE_LIMITS`):

| Message | Payload            | Rate                   | Server                                         |
| ------- | ------------------ | ---------------------- | ---------------------------------------------- |
| `sit`   | `{ sit: boolean }` | 2/s (`SIT_RATE_LIMIT`) | `rest.sit {sit}` (payload = message data, 1:1) |

`true` = sit down, `false` = stand up; idempotent (no change = no message). Malformed →
`error 4002 invalid_message` like every message.

- S→C (owner only, end of `ServerMessages`):
  - `sit_state {sitting, regenFactor, reason?}`: `regenFactor` = `balance.regen.sit_factor` in
    every message (the client never hard-codes it); `reason` ∈ `SIT_CHANGE_REASONS`
    (`command | action | attacked | died`) only when the state changed, absent in the state sent
    once after spawn, takeover and reconnection (`Binding.sitSent = null`). Diff after each step
    like `run_state`: a sit and a stand inside one tick send nothing. In practice a death while
    seated reports `attacked` (the killing damage stands the character up first; `died` is
    defensive).
  - `sit_rejected {reason, i18nKey}` for a refused `sit {sit: true}`: `invalid`
    (`error.invalid_message`: no controllable character, sim `invalid_actor`/`invalid_payload`),
    `dead` (`error.sit_dead`), `in_combat` (`error.sit_in_combat`: own swing or hit taken, also a
    miss, less than `balance.regen.out_of_combat_s` ago, the window that stops regeneration; once nothing alive
    fights on only the optional `balance.regen.fight_over_s`, which also ends the run lock).
    Standing up is never refused.
  - M4.9: own movement while seated no longer stands the character up; it is refused with
    `error.sit_stand_first` (see "M4.9 contracts").
- State: `PlayerStateView.sitting: boolean` (server `PlayerState.sitting`, `t.boolean()`), false
  on spawn, projected from `isSitting` only on change. Never true together with `dead`; `moving`
  is false while seated. Join options unchanged.

### Shared (`packages/shared`)

- `regenPerTick(max, pctPerS, tickMs, factor = 1) = max · pctPerS · factor · tickMs / 1000`
  (fractional; `vitals` keeps the remainder in `RegenCarry`).

### Sim (`packages/sim`)

- `vitals`: component `RegenFactor {factor}` (`vitals.regen_factor`), API
  `setRegenFactor(ctx, entity, factor) → boolean` (1 removes the component; non-finite, outside
  `REGEN_FACTOR_RANGE {1..10}`, unknown entity or no Health → false), `regenFactorOf(world,
entity)` (1 without the component). `vitals.regen` multiplies HP and MP gains per tick by it;
  mobs never get one. Generic on purpose (later buffs/potions, ADR 0025 §5). Since M7 the factor
  is multi-source: `setRegenFactor(ctx, entity, factor, source = 'rest')` stores one factor per
  source and the component holds their product clamped to 1–10 (sitting = `rest`, the M7 effects'
  `regen` modifier = `effects`; see "M7 contracts").
- New module **`rest`** (`packages/sim/src/modules/rest/`, `dependsOn: movement, presence,
vitals, combat`; resolution order `… combat, locomotion, rest, spawn, ai, progression`):
  component `Sitting {sinceMs}` (`rest.sitting`, never persisted), command `rest.sit`
  (`REST_COMMANDS.sit`, payload `SitPayload {sit}`, errors `REST_ERRORS`: `invalid_actor`,
  `invalid_payload`, `dead`, `in_combat`), event `rest.sit_changed {entity, sitting, reason}`
  (exactly once per change, after `Sitting` and the factor were updated), queries
  `isSitting(world, entity)` and `restStateOf(world, entity) → {sitting, sinceMs} | null` (null for
  non-players). Sitting down stops the auto-attack (`command`), the path (`halted`) and steering
  (`superseded`) first, then adds `Sitting` and `setRegenFactor(sit_factor)`. Stand-ups come from
  synchronous event handlers in the same tick, before that tick's systems: own
  `movement.started` / `movement.steer_intent` / `combat.auto_attack_started` → `action`,
  `combat.attack_resolved` with the seated entity as `dst` (hit or miss) and `vitals.damaged` →
  `attacked`, `vitals.died` → `died`; the factor goes back to 1. No "stand first" command in the
  adapter: a refused move and a steering heartbeat (same `seq`) leave the character seated.
- sim-runner: invariant `sit_consistent` (no `Sitting` together with `Dead`, `MovePath` or active
  `Steer`) in every scenario; `walkers` lets a deterministic share of walkers sit at idle pauses.

### Server adapter (`apps/server`)

- `rooms/commands.ts`: `MESSAGE_COMMANDS.sit = REST_COMMANDS.sit`.
- `rooms/rest-messages.ts`: `sitStateMessage(sitting, factor, reason?)`,
  `shouldSendSitState(last, sitting)`, `sitRejectReasonOf(simReason)`,
  `sitRejectedMessage(simReason)`. `ZoneRoom` (all changes marked `// M4.8`): `Binding.sitSent`
  (null after `onPlayerEntered` and `resendOwnerState`), `bus.on('rest.sit_changed')` keeps the
  reason per entity for the tick, `handleSitOutcomes(report)` (`sit_rejected` to the current
  client, never logged as an error), `sendSitState()` after `sendRunState()` (lingering bindings
  skipped), `projectPlayers()` copies `isSitting` into `PlayerState.sitting` (`ProjectedPlayer.sitting`).
- Metrics (appended): `ronnage_sit_requests_total{result="ok|invalid|dead|in_combat"}`,
  `ronnage_stand_ups_total{reason="command|action|attacked|died"}`.

### Content v9 (`CONTENT_FORMAT_VERSION = 9`; 10 after the M5 merge)

- `balance.regen.sit_factor` (required, 1–10; shipped 3).
- `content/visuals/characters.yaml` `rules.sit_pose` (optional `SitPoseSchema {drop_m,
thigh_pitch_deg, knee_bend_deg, spine_lean_deg, blend_s}`; the client has `DEFAULT_SIT_POSE`). Since 26 December 2026 the
  optional `rules.sitting` (`SittingSchema`: `down_s`, `up_s`, breath, slope, `classes`, `poses` = `SitPoseSchema` per
  `SIT_POSES`) stands in its place: directions of limbs instead of angles, no format bump (optional, only the client reads it).
- `TUTORIAL_KEY_ACTIONS` += `sit`; the guide's `attack` step has `keys {attack, sit}` (no new step,
  no tutorial `version` bump).
- `TUTORIAL_SETTING_PARAMS = ['click_attack']` (`packages/content-schema/src/tutorial.ts`): ICU
  params the client fills from the settings for every step text and title (`click_attack` =
  `controls.clickAttack`, `instant` | `second_click`); the `attack` step text selects on it.
  `checkTutorial` allows them in texts/titles without a `keys` entry and rejects a `keys` param of
  the same name. Additive, no format bump beyond v9.
- i18n: `error.sit_dead`, `error.sit_in_combat`, blocks `ui.mouse` and `ui.rest` before
  `ui.credits`, required by content-build (`tools/content-build/src/rest-i18n-keys.ts`, plus the
  `SIT_REJECT_REASONS` keys); changed texts `ui.world.controls_hint`, `ui.controls.select_keys` /
  `attack_keys`, `ui.keybind.fixed_action.attack_click_keys`, `ui.steer.hint` (new `{sit}`
  param), `ui.tutorial.step.target/attack.text`.

### Client (`apps/client`)

- Mouse (`input/click-intent.ts`, pure): `leftClickIntent(entity, ground, targetId, mode)` /
  `rightClickIntent(entity, wasDrag)` → `move | select | attack | interact | none`. Left click:
  ground → `move_to`; living mob → `attack` (mode `instant`) or select-then-attack on the second
  click (`second_click`); dead mob, other player → select; own character → nothing. Right click
  without drag on an entity → `interact(entityId)`; right drag = camera.
- `App.interact(entityId)` is the **client entry point for M6 NPC dialogue and M5 loot pickup**;
  in M4.8 it selects the target (and shows `ui.mouse.interact_soon` once per world session).
- Key registry: action `sit` (`press`, section `movement`, default `KeyV`, label
  `ui.rest.action_sit`); HUD button next to the attack button (`ui.rest.sit` / `ui.rest.stand`),
  indicator `ui.rest.indicator {factor}` while `sit_state.sitting`; chat `/sednout` (`/sit`)
  toggles, `/vstat` stands up. The client sends `sit` only (no local posture prediction; ≥ 500 ms
  between sends).
- Settings: localStorage key still `ronnage.settings.v1`, record `version: 4` adds
  `controls.clickAttack: 'instant' | 'second_click'` (default `instant`); a v3 record gets `sit` =
  `KeyV` unless another action uses it (then the slot is empty).
- Seated pose: procedural (`render/figures/sit-pose.ts`; bone rotations on thighs, calves and
  `spine_01` over the `idle` loop plus a lowered root; thighs and calves first blend from the
  animated stance to their rest pose, so both legs lie stretched forward; the `low` procedural
  figure is lowered and folded), driven by `PlayerSnapshot.sitting` for every player.

### Tools (M4.8)

- **E2E scenario `rest`** (`tools/e2e/src/rest.ts`, pure helpers tested in `rest.test.ts`, in
  `game` and `all`): fresh verified rune mage `e2e-rest-<hex>@ronnage.test` (`Sedi…`); initial
  `sit_state {sitting: false, regenFactor: 3}`; sit → `reason: command` + own `PlayerState.sitting`;
  `move_to` → `reason: action` + `path`; sit right after the first own combat event in the
  beginner meadow → `sit_rejected in_combat`; after `out_of_combat_s` + 1 s the HP rate (first to
  last `vitals` change of a window, arrival times) seated over 2 s ≥ 2.5 × standing over 3 s;
  stand up → `reason: command`. `ZoneClient` records `sitStates`, `sitRejections` and
  `vitalsTimes` and has `sit(sit)`.
- Load test: unchanged (bots never sit).

## M4.8.1 contracts: client UI batch (protocol v9, content v9, settings v4 unchanged)

Client and content only: no protocol, DB, sim or server change. Spec and acceptance results:
`docs/milestones/M4.8.md` §M4.8.1.

- **Running speed**: `content/balance.yaml` `movement.run_factor` 1.4 → **1.8** (5 × 1.8 = 9 m/s;
  a 10 Hz steering step is 922/1024 m, split into 4 half-cell collision sub-steps).
  `welcome.runFactor` carries it. Client `RUN_CLIP_SCALE_MAX` (`render/figures/anim-state.ts`)
  1.6 → 1.8 so the run clip keeps up; `run_clip_speed_mps` stays 5. The server and sim test
  balances keep 1.4 on purpose. E2E `nav`/`steer` read both speeds from `welcome`
  (`tools/e2e/src/run-speed.ts`, `runSpeedsOf`), the load test classifies paths with
  `welcome.runFactor`.
- **Chat collapse**: key action `chat_toggle` (`press`, section `interface`, default `KeyH`, label
  `ui.keybind.action.chat_toggle`), handled by the chat UI (`ui/chat/chat-collapse.ts`, pure
  model; only `App.inWorld`, never in a form field, with modifiers, on repeat or during IME).
  `ronnage.chat.v1` gains `collapsed: boolean` (default `false`, additive, `CHAT_SETTINGS_VERSION`
  stays 1). Collapsed = a "Chat" tab with an unread badge (messages from others and system lines,
  never own lines, local notices or the Deník; `99+` cap); Enter, `/` or Šeptat peek the panel open
  until send, Esc, mute, outside click or focus loss. Settings stay v4: a stored record with
  bindings but without `chat_toggle` gets `KeyH` only when no other action uses it
  (`migrateChatToggleBinding`).
- **About panel** (`ui/about-panel.ts`, `aboutPanelModel(t, version)`): title, `ui.about.story_1|2`,
  `ui.about.credits_title` + `ui.about.authors.<game|characters|creatures|buildings|textures|music|sounds|fonts>`,
  `ui.credits.title` + `ui.credits.intro`, centred `ui.about.version` and `ui.about.ps`. Keys
  `ui.about.text`, `ui.about.credits_text`, `ui.credits.line`, `ui.credits.file_hint` removed.
- **Combat HUD** (`ui/combat-hud.ts`, `ui/orbs.ts`, `ui/action-bar.ts`, `ui/styles/orbs.css`; **superseded
  by M4.9**: rune-crystal gauges `ui/vital-gauge.ts` + `ui/styles/gauges.css`, 10 slots, no rest chip,
  see „M4.9 contracts“ below; the paragraph describes the M4.8.1 state):
  `.combat-hud` (`data-testid=combat-hud`) = HP orb, centre column (rest chip, level badge, action
  bar), MP orb. Orbs: `role=meter` with `aria-valuetext` `ui.orbs.hp_valuetext|mp_valuetext`, level
  via the CSS variable `--orb-level` (no inline style attribute), low HP (< 25 %, alive) announces
  `ui.orbs.hp_low` once per drop. Action bar (`ui.action_bar.label`): exactly 5 slots, 1 = attack
  (sword, or staff when the class `appearance.attack_anim` is `cast`), 2 = sit/stand
  (`aria-pressed`), 3–5 empty (`ui.action_bar.slot_empty`). `CombatHud.setAttackKey(text | null)`
  and `setSitKey(text | null)` (app.ts calls both on enter and on binding changes);
  `createWorldHud({classId})` picks the attack icon. State classes `combat-hud--attacking|sitting|dead|low-hp`.
  A disabled attack slot with a selected target names the reason in its tooltip
  (`ui.action_bar.attack_target_dead` for a dead mob, `ui.action_bar.attack_not_attackable`
  otherwise). Layout under the UI scale: viewport units inside the zoomed `.hud` are divided by
  `--ui-scale` where a width must fit the screen (`.hud__hint`, the orb cluster's `--hud-width`);
  the cluster shrinks to the room right of the chat (`--fit`) and its right edge is clamped on
  screen; orb text steps by the orb's own width (container queries).

## P1.2 contracts: announced maintenance, server telemetry (protocol v9, DB migration 0008)

Spec: `docs/milestones/P1.2.md`, decision: ADR 0026. Protocol v9 is the one bump of the night
release shared with M4.8, M5 and M7 (M4.8's development version 8 never shipped); `CONTENT_FORMAT_VERSION` unchanged; no sim change; no new C→S message (no new
rate limit); join options unchanged.

### Protocol (`packages/protocol/src/maintenance.ts`, `errors.ts`, `http.ts`)

- `MAINTENANCE_REASONS = ['update', 'fix', 'database', 'hardware']` (additive, never renamed),
  `maintenanceReasonKey(r)` = `notice.maintenance.reason.<r>`, `MAINTENANCE_LIMITS {minLeadS: 10,
maxLeadS: 86400}` (CLI `--in` bounds).
- S→C **`server_notice`** (last entry of `ServerMessages`, sent to every client of the zone room,
  not AOI-filtered, and to each new join right after `welcome` while a window is scheduled):
  `ServerNoticeSchema = strictObject {kind: 'scheduled'|'cancelled'|'closing'|'restarting',
i18nKey (1–64), params?: Record<string ≤ 32, string ≤ 64 | number>, shutdownAt?: epoch ms,
remainingMs?: int ≥ 0, reason?: MaintenanceReason}`; `parseServerNotice(value)` → message or
  null (the client ignores invalid ones).

| kind         | i18nKey (`SERVER_NOTICE_KEYS`)                                                  | params                  | shutdownAt | remainingMs | reason   |
| ------------ | ------------------------------------------------------------------------------- | ----------------------- | ---------- | ----------- | -------- |
| `scheduled`  | `notice.maintenance.scheduled_minutes` / `notice.maintenance.scheduled_seconds` | `{minutes}`/`{seconds}` | yes        | yes         | when set |
| `cancelled`  | `notice.maintenance.cancelled`                                                  | –                       | –          | –           | –        |
| `closing`    | `notice.maintenance.closing`                                                    | –                       | yes        | –           | when set |
| `restarting` | `notice.maintenance.restarting`                                                 | –                       | –          | –           | –        |

Minutes while `remainingMs ≥ 60000` (`ceil(remaining / 60000)`), else seconds
(`max(1, ceil(remaining / 1000))`). Schedule: at the announcement, at T-30/15/10/5/1 min, T-30 s
and every second of the last 10 s (several due reminders → one notice), on cancel, at T
(`closing`) and on SIGTERM (`restarting`). The client counts down from the receipt time with
`remainingMs` (a skewed client clock does not matter). Players only ever see i18n keys and
numbers, never operator text.

- **`ERROR_CODES.maintenance = {code: 4010, i18nKey: 'error.maintenance'}`**: (a) the `ServerError`
  of a join from `shutdownAt` until the window ends (`ronnage_zone_joins_total{result="maintenance"}`;
  also thrown from `onJoin` when the seat was reserved before T but the websocket arrived after:
  Colyseus sends it as a protocol ERROR frame during the join, so the SDK rejects with
  `ServerError(4010)` in both cases; an `error` message sent from `onJoin` would never arrive),
  (b) the `error` sent right before the server closes a live connection at T and on SIGTERM
  (close code CONSENTED). Transient (maintenance screen + retry), unlike 4008/4009.
- `GET /api/meta` (additive): `maintenance: MaintenanceInfo | null` (`MaintenanceInfoSchema
{shutdownAt, remainingMs = max(0, shutdownAt − server now), reason | null, closed = now ≥
shutdownAt}`, default `null` for an older server). Built per request from the process-wide
  `MaintenanceMonitor.info(now)` (`deps.now`); the rest of the body stays cached;
  `cache-control: no-store`.

### Lifecycle (server, ADR 0026 §1–6)

- Operator CLI → row in `maintenance_window` → `MaintenanceMonitor` (one per process, shared by the
  zone room and the API) polls the open window every `MAINTENANCE_POLL_INTERVAL_S` (5 s; a failed
  poll keeps the last known window); no public endpoint and no signal.
- `ZoneMaintenance` phases `idle | scheduled | draining | closed` (transitions only in the room
  step). At T: `closing` to all, every character despawned with reason `shutdown` (combat-linger
  and reconnecting ones too; pending reconnections rejected), saves awaited ≤
  `MAINTENANCE_DRAIN_TIMEOUT_S` (20 s), then `error 4010` + close CONSENTED to every client. The
  process stays up with a closed zone. With M5 the same bounded wait also covers every in-flight
  inventory transaction (`ZoneInventory.drain()`, together with `saver.settle()` after the final
  step; since M4.20 every write of the zone, `ZoneRoom.writesSettled`), so `error 4010` goes out only once each started pickup, equip, use or destroy has
  committed or failed in the DB (test `zone-room-maintenance-inventory.test.ts`). Ground loot is
  in memory only (ADR 0028): drops lying in the zone at the drain stay there while the zone is
  closed and are lost with the process restart; an unclaimed drop is never written anywhere.
- A window ends when the first server start after `shutdownAt` completes it
  (`repository.completeDue(now)` in `monitor.start()`) or by `maintenance cancel` (reopens a
  closed zone; before T it sends `cancelled`). A start before T keeps the window.
- SIGTERM (`onBeforeShutdown`): `server_notice {restarting}` + `error 4010` to every client, then
  Colyseus disconnects; `onDispose` bounds the final `saver.settle()` with the same timeout (below
  compose `stop_grace_period: 30s`) and flushes the heat map before the DB pool closes. Since the
  M5 merge the inventory drain (≤ 5 s) and the final saves share that one deadline, so the whole
  disposal never waits longer than `MAINTENANCE_DRAIN_TIMEOUT_S`.

### Telemetry (server only, ADR 0026 §8–12)

`ZoneTelemetry` (when `TELEMETRY_ENABLED`) is fed by the room's existing bus handlers
(`presence.player_entered/left`, `vitals.died`, `progression.xp_gained/leveled_up`); the sim does
not know about it. Pseudonymous by construction: no account/character id, name or IP in any label
or heat row. Funnel steps: HTTP routes count `account_created` (registration `ok`),
`email_verified` (verify result `verified`, not `already_verified`), `character_created`
(creation `ok`, since M4.9 only when the account had no character before: `CreateCharacterResult`
carries `firstOfAccount`, counted under the account row lock); the room counts `first_kill` (first
XP with a source of a character that entered at level 1 with 0 XP), `level_2`, `level_5`
(level-ups crossing the level), since M4.9 only for a funnel newcomer: `ZoneAuth.funnelNewcomer`
= telemetry on, character level below `LAST_FUNNEL_LEVEL` (5) and the account's oldest character
(`listByAccount` in onAuth; a failure counts as not a newcomer, never a join error). So with up to
3 characters per account the funnel stays per account; level bands still count every character. A verification implied
by a password reset is not counted.

### DB (migration `0008_p1_2_maintenance_telemetry.sql`; 0007 belongs to M5)

- `maintenance_window (id uuid PK DEFAULT gen_random_uuid(), shutdown_at timestamptz NOT NULL,
reason text CHECK (NULL or update|fix|database|hardware), announced_at timestamptz NOT NULL
DEFAULT now(), announced_by text NOT NULL ('cli[:<operator>]'), cancelled_at, cancelled_by,
completed_at)`; partial unique index `maintenance_window_one_open_idx ON ((true)) WHERE
cancelled_at IS NULL AND completed_at IS NULL` (at most one open window), index on
  `announced_at`. No retention (a handful of rows).
- `telemetry_heat (zone_id text, bucket_start timestamptz (UTC hour start), cell_x smallint,
cell_z smallint (floor(x / 8), floor(z / 8)), samples integer CHECK (> 0), PK (zone_id,
bucket_start, cell_x, cell_z))`, index on `bucket_start`. Retention `TELEMETRY_RETENTION_DAYS`
  (90) by housekeeping (`housekeeping_deleted_total{kind="telemetry_heat"}`,
  `HousekeepingResult.telemetryHeatDeleted`).
- No existing row changes; rollback = drop both tables (manual).
- Repositories (`apps/server/src/persistence/`): `createMaintenanceRepository(db)` /
  `createMemoryMaintenanceRepository()` – `open()`, `announce(input, now)` (unique violation 23505
  on the partial index → `{ok: false, error: 'already_open', window}`, never thrown; two
  concurrent announces: exactly one wins), `cancel(by, now)`, `completeDue(now)`
  (`shutdown_at <= now`), `list(limit)` (newest `announced_at` first, limit clamped 1–100);
  `createTelemetryHeatRepository(db)` / `createMemoryTelemetryHeatRepository()` –
  `addSamples(rows)` (validates rows, sums duplicate keys, upserts batches of 1000 in one
  transaction: `samples = samples + excluded.samples`; empty = no query), `deleteOlderThan(cutoff)`
  (count), `totals({zoneId?, since, until})` (half-open range, ordered by samples desc, zone id in
  byte order, cell_z, cell_x), `stats()` (`{oldest, newest, rows}`).

### Server config (env, `apps/server/src/config.ts`; compose passes all six)

| Variable                          | Default / rule                                                          |
| --------------------------------- | ----------------------------------------------------------------------- |
| `MAINTENANCE_POLL_INTERVAL_S`     | `5` (0–300; 0 = off, CLI announcements never reach the server)          |
| `MAINTENANCE_DRAIN_TIMEOUT_S`     | `20` (1–25), bound of the final saves (maintenance drain and SIGTERM)   |
| `TELEMETRY_ENABLED`               | `true`; `false` = no room telemetry (the HTTP funnel steps still count) |
| `TELEMETRY_SAMPLE_INTERVAL_S`     | `10` (1–600), players-per-area gauge and heat samples                   |
| `TELEMETRY_HEAT_FLUSH_INTERVAL_S` | `300` (10–3600), heat upsert period (also on dispose)                   |
| `TELEMETRY_RETENTION_DAYS`        | `90` (7–3650), housekeeping and the CLI `purge` default                 |

### Metrics (label values are fixed enums or content area ids)

| Name                                    | Type      | Labels                                               |
| --------------------------------------- | --------- | ---------------------------------------------------- |
| `ronnage_maintenance_state`             | gauge     | – (0 idle, 1 scheduled, 2 draining/closed)           |
| `ronnage_maintenance_notices_total`     | counter   | `kind` (`SERVER_NOTICE_KINDS`)                       |
| `ronnage_maintenance_drain_duration_ms` | histogram | – (buckets 50 ms … 30 s)                             |
| `ronnage_maintenance_polls_total`       | counter   | `result` ok/error                                    |
| `ronnage_level_ups_by_band_total`       | counter   | `band` 2-5/6-10/11-15/16-20 (last bound = max level) |
| `ronnage_player_deaths_total`           | counter   | `cause` mob/other                                    |
| `ronnage_newcomer_funnel_total`         | counter   | `step` (`NEWCOMER_FUNNEL_STEPS`, 6 values)           |
| `ronnage_session_duration_seconds`      | histogram | – (buckets 1 min … 8 h)                              |
| `ronnage_players_by_area`               | gauge     | `zone`, `area` (content area ids + `none`)           |
| `ronnage_telemetry_heat_samples_total`  | counter   | –                                                    |
| `ronnage_telemetry_heat_flushes_total`  | counter   | `result` ok/error                                    |

New label values: `ronnage_zone_joins_total{result="maintenance"}`,
`ronnage_housekeeping_deleted_total{kind="telemetry_heat"}`. Grafana: row "Údržba a telemetrie"
at the end of `ops/grafana/dashboards/ronnage-server.json` (maintenance state, notices/polls,
drain p99, funnel bar gauge in funnel order, level-ups by band, deaths by cause, session p50/p90,
players by area stacked, heat samples and flushes). The heat map itself is not in Grafana.

### Operator CLIs (`dist/maintenance.js`, `dist/telemetry.js`)

Read only `DATABASE_URL` (default `postgres://ronnage:ronnage@localhost:5432/ronnage`; the
telemetry CLI also `TELEMETRY_RETENTION_DAYS`, invalid = exit 2); output via stdout/stderr, every
database value terminal-safe, database errors without query parameters; exit 0 ok / 1 error / 2
usage. Production `docker compose exec server node dist/<cli>.js <command>`, dev
`pnpm --filter @ronnage/server <cli> <command>`:

```
maintenance announce --in <45s|10m|1h30m|seconds> [--reason update|fix|database|hardware] [--json]
maintenance cancel   [--json]          # exit 1 when nothing is open
maintenance status   [--json]          # exit 0 also without a window (--json prints null)
maintenance history  [--limit N] [--json]
            global:  --operator <label>   # stored as cli:<label> (A-Z a-z 0-9 . _ -, 1-32)
telemetry heat  [--zone <id>] [--since 7d|24h|90m|ISO] [--until …] [--format grid|csv|json] [--top N]
telemetry stats [--json]
telemetry purge [--days N]             # default TELEMETRY_RETENTION_DAYS or 90
```

`announce` rounds `shutdownAt` to whole seconds (`floor(now / 1 s) + --in`), prints the id prefix,
the UTC and local time and the poll hint; a second announce → `error: a maintenance window is
already open (<id8>, …); cancel it first` (exit 1). `status` text:
`open <id8>: shutdown at <ISO> (<local>), in <h m s> | closed since <ISO>, reason <r|none>,
announced by <label> at <ISO>`; `--json` adds `remainingMs` and `closed`. Heat `csv` columns
`zone_id,cell_x,cell_z,x_m,z_m,samples` (`x_m`/`z_m` = cell centre), `grid` = one block per zone,
north (smaller z) up, ramp ` .:-=+*#%@` relative to the busiest cell. SQL equivalents are in the
README (sections "Údržba", "Telemetrie").

### Tools (P1.2)

- **E2E scenario `maintenance`** (`tools/e2e/src/maintenance-scenario.ts`, last in `game` and in
  `all`): drives the CLI (`RONNAGE_E2E_MAINTENANCE_CMD`, poll `RONNAGE_E2E_MAINTENANCE_POLL_S`,
  optional `RONNAGE_E2E_RESTART_CMD`); cancel before T, close at T (notices, `error 4010`, join
  refused, meta `closed`), cancel after T reopens, the position saved by the drain; always leaves
  no open window (see `docs/milestones/P1.2.md` §10.1).

## M5 contracts: loot, inventory, equipment (protocol v9, content v10, DB migration 0007)

Spec: `docs/milestones/M5.md`, decisions: ADR 0027 (inventory, InventoryService, ledger) and ADR
0028 (loot and loot rights). **`PROTOCOL_VERSION` → 9**, one bump shared with the parallel M4.8
(click interaction, sitting) and P1.2 (maintenance notices, telemetry) of the same night release.
**`CONTENT_FORMAT_VERSION` 8 → 10** (developed with 9 left free; after the merge 10 also contains
M4.8's v9 `balance.regen.sit_factor` and `rules.sit_pose`). **DB migration `0007_m5_inventory`**
(owned by M5; P1.2's `0008_p1_2_maintenance_telemetry` follows it). No new dependency. Client and
server deploy together: an open v7 tab gets `4001 error.outdated_client` on join.

### Protocol (`packages/protocol/src/inventory.ts`, v9)

- Slot keys (wire, sim and DB column `item_instance.slot`): `bag:<n>` (0 ≤ n < `balance.inventory.slots`,
  no leading zeros, wire cap `INVENTORY_LIMITS.maxBagSlots` 100) and `equip:<slot>` with
  `EQUIP_SLOTS` = `right_hand, left_hand, head, chest, legs, hands, feet`. Instances are UUIDs.
- C→S (Zod strict; appended with ONE spread at the end of `CLIENT_MESSAGE_SCHEMAS` /
  `CLIENT_MESSAGE_RATE_LIMITS`; the unused placeholders `pickup`/`equip`/`unequip` are gone):

| Message               | Payload                                  | Limit/s |
| --------------------- | ---------------------------------------- | ------- |
| `loot_pickup`         | `{lootId: int ≥ 0, seq?: u32}`           | 5       |
| `loot_pickup_nearest` | `{seq?: u32}`                            | 4       |
| `item_equip`          | `{instanceId: uuid}`                     | 5       |
| `item_unequip`        | `{slot: EquipSlot, toSlot?: BagSlotKey}` | 5       |
| `item_move`           | `{from: BagSlotKey, to: BagSlotKey}`     | 8       |
| `item_destroy`        | `{instanceId: uuid}`                     | 2       |
| `item_use`            | `{instanceId: uuid}`                     | 4       |

`seq` comes from the movement intent counter (an approach path echoes it, like `attack`).
On top of the per-type limits, `item_equip`, `item_unequip`, `item_move`, `item_destroy` and
`item_use` share one per-client budget `INVENTORY_MUTATION_RATE_LIMIT` (token bucket, burst 6,
refill 2/s; excess → dropped with `error` `rate_limited` like any per-type limit; the client
mirrors it and never sends beyond it). Loot pickups are not part of it.

- S→C (owner only, `InventoryServerMessages`): `inventory {revision, bagSlots, currency, items:
{slot, instanceId, itemId, qty}[]}` after `self` (spawn, takeover, reconnection) and after a
  server resync; `inventory_delta {revision, reason, upserted, removed, currency?, gained?}` once
  per committed transaction (`reason` = `INVENTORY_REASONS`: `loot|equip|unequip|move|destroy|use|
gm_grant|starter_kit`; revisions never skip for a live connection; `gained` lists item ids or
  the currency id with quantities for loot/GM grants); `inventory_rejected {action, reason,
i18nKey, params?}` (`INVENTORY_REJECT_REASONS`: `invalid`, `not_found`, `not_equippable`,
  `wrong_class`, `level_too_low {level}`, `bag_full`, `not_usable`, `not_needed`, `cooldown
{seconds}`, `dead`, `busy`, `failed`, `too_fast` = the ledger budget of the account for `equip` / `unequip` (and `shop_buyback`) is empty, ADR 0027, addendum);
  `loot_rejected {lootId | null, reason, i18nKey}`
  (`LOOT_REJECT_REASONS`: `invalid`, `not_found`, `not_owner`, `claimed`, `out_of_range`,
  `unreachable`, `inventory_full`, `nothing_nearby`, `dead`, `busy`, `failed`). Equipment stat
  changes travel in the existing diff-based `stats`, consumables in `vitals`.
- State: `state.loot` (`.view()`, same AOI as players/mobs, key `lootKey(entityId)`):
  `LootState {id, itemId, nameKey, rarity, qty, x, z (quantised), ownerId, isProtected}`:
  `isProtected` = only the owner character may pick it up (until `balance.loot.protect_s`);
  `ownerId` = the owner character's current entity while protected (follows a relog; 0 while the
  owner is not in the zone), 0 once unprotected. A client treats a drop as its own when
  `!isProtected || ownerId === self`; `PlayerState.weapon` / `offhand` (item id in
  `equip:right_hand` / `equip:left_hand`, '' = none); `MobState.rare` (template `rank: rare`).
- GM (`chat.ts`): `gm_command {cmd: 'give', target, itemId: `(item|currency).<snake_case>` ≤ 64 chars, qty:
1..GM_GIVE_MAX_QTY (999)}`; `gm_result` `ui.gm.result.given {name, qty, item}`, `unknown_item {name: itemId}` (id not in content) or `give_failed`.

### Shared (`packages/shared/src/inventory.ts`)

`applyInventoryOps(snapshot, ops, {bagSlots, maxStackOf, newInstanceId})` is the ONLY decision
function: ops `create` (empty slot), `add`, `remove` (0 deletes), `move` (empty target), `swap`,
`currency` (balance ≥ 0), applied in order; returns `{ok, snapshot (revision + 1, items sorted by
`compareSlotKeys`), ledger: LedgerEntry[], created}` or `{ok: false, reason: 'invalid_state',
opIndex, detail}`. Structural rules only (content rules – class, level, item slot – belong to the
sim planner). Also `parseSlotKey`, `bagSlotKey`, `equipSlotKey`, `firstFreeBagSlot`,
`snapshotTotals` / `ledgerTotals` / `totalsEqual` (invariants), `gearBonusOf`, `ZERO_GEAR`,
`planStarterKit`. `derivePlayerStats(cls, level, rules, gear = ZERO_GEAR)` adds flat
`patk/pdef/matk/mdef/maxHp/maxMp` after the attribute factors and multiplies the attack speed by
`1 + atkSpeedPct / 100`.

### Sim modules `inventory` and `loot`

Resolved order: the M4.8 order (with `rest`) plus `inventory, loot` at the end: `spatial, movement,
presence, aoi, gm, vitals, combat, locomotion, rest, spawn, ai, progression, inventory, loot`. `inventory` (`dependsOn:
presence, vitals, progression`) holds the in-memory view (`Inventory {characterId, revision,
currency, items}`) and only PLANS changes: player commands `inventory.equip|unequip|move|destroy|
use`, system commands `inventory.grant`, `inventory.commit`, `inventory.reload`; events
`inventory.mutation_requested`, `inventory.committed {applied}`, `inventory.mutation_failed`,
`inventory.equipment_changed`, `inventory.item_used`, `inventory.loaded`, `inventory.reloaded`.
One pending mutation per character (`busy`); no optimistic state. `loot` (`dependsOn: spatial,
movement, presence, vitals, combat, spawn, inventory`): damage tally per mob, drops on
`spawn.mob_killed` with its own Rng stream per kill (seed = host `SimContext.keyedSeeds.seed('loot',
tick, mob)` when injected – the server: HMAC-SHA256 with a secret per-room key – else
`lootSeed(seed, tick, mob)`), owner = top damage (ties:
earlier `reachedTick`, then lower entity id), protection `balance.loot.protect_s`, despawn
`despawn_s`, cap `max_ground_items`; commands `loot.pickup`, `loot.pickup_nearest` (approach up to
`approach_max_m`); events `loot.dropped`, `loot.unprotected`, `loot.claimed`, `loot.picked_up`,
`loot.pickup_failed`, `loot.removed {picked_up|despawned|evicted}`. Module docs:
`docs/modules/inventory.md`, `docs/modules/loot.md`.

### InventoryService (`apps/server/src/inventory/types.ts`)

`InventoryRepository` (Drizzle `persistence/inventory.ts`, memory `persistence/memory-inventory.ts`
for tests; both run `applyInventoryOps`, shared contract cases `test/inventory-repository-cases.ts`):

- `load(characterId, starterKit) → InventorySnapshot | null`: one transaction, character row `FOR
UPDATE`; when `starter_kit_at IS NULL` the kit ops (create ops from `planStarterKit`) are applied
  with new UUIDs, written with ledger rows (reason `starter_kit`, one `tx_id`), `starter_kit_at =
now()`, `inventory_version + 1`. An empty kit only sets `starter_kit_at`; a kit that does not fit
  is skipped (warning) and marked granted. Items sorted by `compareSlotKeys`. Throws on DB errors
  (the room answers 4500); null for an unknown or malformed id.
- `apply({characterId, reason, expectedRevision, ops, lootKey?, sourceRef?}) →
{ok: true, revision, created, txId} | {ok: false, reason, detail?}`: one transaction: `SELECT …
FROM character WHERE id = $1 FOR UPDATE` (missing → `not_found`), `inventory_version ≠
expectedRevision` → `conflict`, `lootKey` → `INSERT INTO loot_claim … ON CONFLICT DO NOTHING`
  (no row → `already_claimed`; a concurrent uncommitted insert of the same key waits, so exactly
  one transaction wins), read `item_instance`, `applyInventoryOps` with `randomUUID()` (refused →
  `invalid_state`, the claim rolls back too), write deletions → moved rows to `tmp:<instance>` →
  final slots and quantities (`updated_at = now()`) → inserts (`created_reason` = reason), one
  `item_ledger` row per recorded `LedgerEntry` (`recordedLedgerEntries`: a pure in-bag `move`,
  both slots `bag:*`, is not recorded — it changes no owner or quantity; ADR 0027 §9) with one
  fresh `tx_id` and `source_ref = sourceRef ?? lootKey ?? null`, `UPDATE character SET currency, inventory_version = inventory_version + 1` (never
  `version`). Any DB error rolls back and answers `db_error` (logged with the character id through
  `loggableError`, never thrown).
- Loot key: `<room instance uuid>:<drop entity id>` (unique across restarts).
- `InventoryAdminRepository` (Drizzle only, CLI): `findCharacter(id | name)`, `snapshot(id)` (no
  kit grant), `ledger(id, limit ≤ 1000)` newest first, `verify(id?)` (ledger sums vs. held items and
  `character.currency`; mismatch item id `$currency` for money; without an id every character
  with ledger rows, `item_instance` rows or a non-zero balance).
- Memory repository test helpers: `snapshotOf`, `ledger`, `lootKeys`, `failNext(reason)` (next
  `apply` fails; next `load` → null for `not_found`, rejects otherwise), `setApplyDelayMs`,
  `forgetCharacter`. Characters are implicit (unknown id = empty inventory, kit not granted); `load`
  and `apply` of one character are serialised like the row lock.
- `createLootClaimRepository(db).deleteOlderThan(before)` for housekeeping.

### DB (migration `0007_m5_inventory.sql`)

- `character` + `currency bigint NOT NULL DEFAULT 0` (CHECK ≥ 0), `inventory_version integer NOT
NULL DEFAULT 0`, `starter_kit_at timestamptz` (null = kit not granted yet). No backfill.
- `item_instance (id uuid PK, character_id → character ON DELETE CASCADE, item_id, qty ≥ 1, slot
(CHECK `bag:0..99 | equip:<slot> | tmp:…`), created_reason, created_at, updated_at)`, unique
  `(character_id, slot)`.
- `item_ledger (id bigint identity, tx_id, character_id, reason (CHECK ledger reasons), op (CHECK
create|delete|qty|move|currency), instance_id, item_id, qty_delta, currency_delta, from_slot,
to_slot, source_ref, created_at)`, **no FKs** (the audit outlives characters); triggers reject
  UPDATE, DELETE and TRUNCATE (SQLSTATE 42501). Per character and item `sum(qty_delta)` = held
  quantity, `sum(currency_delta)` = `character.currency`. Volume and retention: ADR 0027 §9–§10
  (no rows for in-bag rearrangements, shared per-client budget, partitioned archival later).
- `loot_claim (loot_key PK, character_id, tx_id, created_at)`; housekeeping deletes rows older
  than `LOOT_CLAIM_RETENTION_DAYS`.
- Rollback: the migration only adds; an older server ignores the new columns and tables.

### Migration order after the M5 merge (0007 M5, then 0008 P1.2)

M5 and P1.2 were generated in parallel from 0006. drizzle-orm 0.45 (`pg-core/dialect.js`
`migrate`) reads the newest `created_at` in `drizzle.__drizzle_migrations` and applies, in journal
order, every entry whose journal `when` is greater; hashes are not compared. Decision:

- `_journal.json`: idx 7 = `0007_m5_inventory` (`when` 1797886712477, unchanged), idx 8 =
  `0008_p1_2_maintenance_telemetry` with `when` moved to 1797886772477 (was 1797885937720), so
  `idx` and `when` both increase.
- `0008_snapshot.json` = the 0007 snapshot plus `maintenance_window` and `telemetry_heat`, `prevId`
  = 0007's id (`edf6275a-…`); `drizzle-kit check` is clean and `drizzle-kit generate` finds no
  changes. The hand-written trigger SQL (`gm_audit` in 0006, `item_ledger` in 0007) is unchanged.
- `0008` SQL is hand-edited to `CREATE TABLE / INDEX IF NOT EXISTS` only (header comment in the
  file; test `apps/server/test/migrations-journal.test.ts`).
- Outcomes: a **fresh DB** runs 0000–0008 in order; **production** (last 0006) runs 0007 then 0008;
  the **local compose dev DB**, which applied the P1.2-only 0008 (`created_at` 1797885937720),
  runs 0007 (its `when` is greater) and 0008 again as a no-op (tables and indexes exist), then
  records both. A DB that has 0007 without 0008 (only M5's throwaway DBs) runs 0008.
- M7 appends `0009_m7_character_hotbar` (idx 9, `when` 1797891871172, greater than 0008's), whose
  snapshot builds on the merged 0008 snapshot; every DB above then runs 0009 after 0008 (the local
  dev DB with 0000–0008 applied, latest `created_at` 1797886772477, runs only 0009).

### Server config, metrics, housekeeping

| Variable                    | Default | Meaning                                                                                     |
| --------------------------- | ------- | ------------------------------------------------------------------------------------------- |
| `LOOT_CLAIM_RETENTION_DAYS` | `7`     | 1–365; housekeeping deletes `loot_claim` rows older than this (the ledger is never deleted) |

Metrics: `ronnage_loot_dropped_total{kind,rarity}`, `ronnage_loot_removed_total{reason}`,
`ronnage_loot_rejected_total{reason}`, `ronnage_loot_on_ground{zone}`,
`ronnage_inventory_tx_total{reason,result}`, `ronnage_inventory_tx_duration_ms{reason}`,
`ronnage_inventory_rejected_total{action,reason}`, `ronnage_currency_flow_total{direction,reason}`,
`ronnage_rare_spawns_total`; new label value `ronnage_housekeeping_deleted_total{kind="loot_claim"}`.
Grafana dashboard `ronnage-server` has five M5 panels (transactions, duration, drops, rejections,
money flow and rare spawns).

### Operator CLI (`apps/server/src/cli/inventory.ts` → `dist/inventory.js`, read-only)

Reads `DATABASE_URL` and (optional, item names) `CONTENT_BUNDLE`; exit 0 / 1 (error, unknown
character, `verify` mismatch) / 2 (usage); names through `terminalSafe`. Logic in
`cli/inventory-command.ts`.

```
inventory show <character name|id> [--json]        # paper doll, bag, money, revision, starter kit date
inventory ledger <character> [--limit 50] [--reason R] [--json] # newest first, max 1000; one ledger reason (M6)
inventory verify [<character>] [--json]            # every character with ledger rows when omitted
inventory economy [--since 7d|24h|ISO] [--json]    # M6: money per reason, sink ratio, top 10 bought and sold
```

### Content v10 (`CONTENT_FORMAT_VERSION = 10`)

Item `rarity` (`common|uncommon|rare|epic`), `icon` (`ITEM_ICONS`), `visual?` (asset with a gear
mount), `classes?`, `req_level` (default 1), `description_key?`, `stats` (`ItemStatsSchema`:
`patk, pdef, matk, mdef, atk_speed_pct (−50..100), max_hp, max_mp`); mob `rank: normal|rare`; zone
spawn `rare: {mob, chance}`; `balance.inventory {slots, max_stack, use_cooldown_s}`, `balance.loot
{protect_s, despawn_s, pickup_range_m, approach_max_m, nearest_radius_m, scatter_radius_m,
max_ground_items}`, `balance.ui.rarity_colors`, `ui.rare_mob_color`; class `starting_items`
(repeated id = one more piece). Client build define `__ITEM_CATALOG__` (`itemCatalogOf`). The
currency stays `currency.gold`. Required i18n keys: `tools/content-build/src/inventory-i18n-keys.ts`.

### Tools (M5)

- **E2E scenario `loot`** (`tools/e2e/src/loot-scenario.ts`, helpers `inventory.ts`, in `game` and
  `all`): fresh verified accounts `e2e-loot-{a,b}-<hex>@ronnage.test` (warden A, rune mage B,
  characters `Lup…`); starter kits in the first `inventory` (A: cudgel, buckler, cap on the paper
  doll, 2 healing draughts; B: apprentice staff), B sees A's `weapon`/`offhand`; both walk to the
  honey meadow, A kills passive mobs until a kill leaves a drop with `ownerId = A` (≤ 15 kills);
  B's `loot_pickup` → `loot_rejected not_owner`; A's pickup → `inventory_delta loot` with `gained`,
  the drop leaves both states; unequip/equip of the buckler lowers and restores `stats.pdef` and B
  sees `offhand` change; destroying the draughts → delta `destroy`; unknown instance →
  `inventory_rejected destroy not_found`; no revision gaps; after a relog the inventory
  (revision, instances, slots, money) is identical. The ZoneClient tracks `inventory` +
  `inventory_delta` (`applyInventoryDelta`).
- **Loadtest `--loot`** (needs `--attack`): after each own kill the bot sends `loot_pickup_nearest`
  (first after 0.6 s, then at most 1/s, up to 4 per kill, stops on `nothing_nearby`,
  `inventory_full`, death); walking pauses while a pickup waits for its answer. Summary line `loot:
sent, picked up (items, money), rejected by reason, unanswered; inventory full/deltas/gaps` (JSON
  `loot`). Any revision gap fails every run; with `--loot` also `failed`/`busy` pickups and any
  `inventory_rejected`.

## M7 contracts (protocol v9): skills, effects, server-side hotbar

Spec: `docs/milestones/M7.md`, decisions: ADR 0031 (skill data model, effect union, factor
composition, out-of-range = refused, casts) and ADR 0032 (hotbar stored on the server).
**`PROTOCOL_VERSION` 9** (one bump of the night release shared with M4.8, P1.2 and M5, from the
production 7; M4.8's development 8 never shipped; incompatible state change:
`PlayerState.casting/castMs/targetId`, `MobState.casting/castMs`).
**`CONTENT_FORMAT_VERSION` 10** (production 8, M4.8's 9, then one bump shared with M5; M7: class
`skills`, mob `skills` and `ai.pack_call`/`ai.flee`, required `balance.skills`, `SkillSchema` with
an effect union). **DB migration `0009_m7_character_hotbar`** (after M5's 0007 and P1.2's 0008).
No HTTP change, no new env variable, no new npm dependency. An open older tab (production v7) gets
`4001 error.outdated_client` on join and reloads.

### Protocol (`packages/protocol`, v9, `src/skills.ts`)

- C→S (Zod strict; both entries at the END of `CLIENT_MESSAGE_SCHEMAS` / `CLIENT_MESSAGE_RATE_LIMITS`):

| Message      | Payload                                                                                      | Rate                          | Server                                                   |
| ------------ | -------------------------------------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------- |
| `skill_use`  | `{skillId: /^skill\.[a-z0-9_]+$/ (≤ 64), targetId?: uint ≥ 0, seq?: uint32}`                 | 5/s (`SKILL_USE_RATE_LIMIT`)  | `skills.use` (payload = message data, 1:1)               |
| `hotbar_set` | `{slot: 0..11, entry: {type: 'action', id: 'attack'\|'sit'} \| {type: 'skill', id} \| null}` | 4/s (`HOTBAR_SET_RATE_LIMIT`) | hotbar service of the room (not a sim command), ADR 0032 |

`targetId` is required for `enemy` skills, optional for `ally` (absent = the caster), ignored for
`self`. `seq` shares the movement counter. The legacy `use_skill` (M0, never handled, sent by no client
or tool) was removed in protocol v9 (the M5 + M7 integration); `skill_use` replaces it and a
`use_skill` message is now rejected like any unknown type.
Malformed → `error 4002 invalid_message` like every message (also for `hotbar_set`).

- S→C (owner only unless stated; at the END of `ServerMessages`):
  - `skills {known}`: class skills with `level_required <= level`, class order. After spawn,
    takeover, reconnection and whenever the list changed (level-up). No separate "learned"
    message: the client derives the Deník line (`ui.skills.learned {name}`) from the diff.
  - `cooldowns {gcdMs, gcdTotalMs, entries: [{skillId, remainingMs, totalMs}]}`: full snapshot of
    the running cooldowns relative to the moment of sending (no clock sync). After spawn, takeover,
    reconnection and after every step in which the own GCD or a cooldown started (`cast_started`
    starts the GCD, `skills.used` the skill cooldown) or carried cooldowns were restored. Review fix
    (security-1): cooldowns survive leaving and joining again; the room keeps the running timers of
    a leaving character in sim time (memory, keyed by character id) and re-applies them after the
    next spawn with the trusted command `skills.restore_cooldowns` (enqueued with `self`, so it runs
    before the first `skill_use`). A server restart loses them (ADR 0031 §13).
  - `skill_rejected {skillId, reason, i18nKey, seq?}` (`SKILL_REJECT_REASONS`: `invalid`,
    `unknown_skill`, `level_too_low`, `dead`, `casting`, `cooldown`, `no_mana`, `no_target`,
    `not_found`, `invalid_target`, `target_dead`, `out_of_range`; the sim's `SKILLS_ERRORS` map
    1:1, `invalid_actor`/`invalid_payload`/unknown → `invalid`). `seq` echoes the request's.
  - `cast {skillId, targetId, castMs, seq?}` when an own cast starts (`seq` 0 is not echoed); after
    a takeover or reconnection during a cast it is sent again with `castMs` = the time left.
  - `cast_end {skillId, result: 'completed'|'interrupted', reason?}` (`CAST_INTERRUPT_REASONS`:
    `moved`, `target_lost`, `out_of_range`, `no_mana`, `died`, `damaged`).
  - `effects {entity, list: [{skillId, kind, remainingMs, totalMs, root?}], moveFactor?}` for the
    own entity and for its selected target (`combat.Target`, only while the target is in the
    client's AOI; re-entering the AOI sends it again): after spawn, takeover, reconnection,
    on target change and whenever the set changed (digest = sorted `key:expiresAtMs:appliedAtMs`,
    so a refresh counts). Not every tick: the client counts down. `moveFactor` (own entity only) =
    composed `move_speed` factor of the effects; steering prediction uses
    `playerSpeedMps × moveFactor × runFactor`.
  - `hotbar {slots}` (exactly `balance.skills.hotbar_slots`, null = empty): after spawn, takeover,
    reconnection and as the answer to every accepted `hotbar_set`.
  - `hotbar_rejected {slot, reason, i18nKey}` (`HOTBAR_REJECT_REASONS`: `invalid` = no binding for
    the connection, `slot_out_of_range`, `not_class_skill` = unknown skill or not in the class's
    `skills`, `unavailable` = the DB write failed; the bar stays as it was).
  - `combat_events` (AOI, unchanged batching) carries skill entries too: damage = entry with
    `skill`; heal = `heal: true` (`dmg` = HP restored, `crit`/`miss`/`killed` false); dot/hot tick
    = `periodic: true` (+ `heal: true` for hot), `src` = the effect's source, 0 when it has none.
    Auto-attacks unchanged (no `skill`).
- State: `PlayerStateView.casting: string` ('' = none), `castMs: number` (uint16, full cast
  length), `targetId: number` (uint32, `combat.Target`, 0 = none); `MobStateView.casting`,
  `castMs` (mob skills are instant in M7, the projection is generic). Projected only on change.
  Join options unchanged.

### Content v10 (`CONTENT_FORMAT_VERSION = 10`, `packages/content-schema/src/skills.ts`)

- `SkillSchema`: `id`, `name_key`, `desc_key`, `icon` (`SKILL_ICONS`, own inline SVG in the
  client), `vfx` (`SKILL_VFX`, default `physical`), `level_required`, `mp_cost`, `cooldown_s`
  (≤ 3600), `cast_time_s` (0 = instant, ≤ 10), `range_m` (0 for `self`, ≤ 40), `target`
  (`self|enemy|ally`), `effects` (1–4): discriminated union on `kind` — `damage {school, power,
scaling}`, `heal {power, scaling}`, `buff {modifiers 1–6, duration_s}`, `debuff {modifiers
0–6, root, duration_s}`, `dot`/`hot {power, scaling, ticks, interval_s}`, `taunt {radius_m,
max_targets}`; each with `on: target|self`. Modifier stats `MODIFIER_STATS` (`patk`, `pdef`,
  `matk`, `mdef`, `atk_speed`, `move_speed`, `regen`), bounds `MODIFIER_FACTOR_BOUNDS`.
- Class `skills: SkillId[]` (≤ 12, skill book order); mob `skills` (≤ 4), `ai.pack_call
{radius_m}`, `ai.flee {hp_pct, distance_m, speed_factor}` (all three required); required `balance.skills {gcd_s,
range_tolerance_m, miss_chance, magic_crit_chance, heal_variance, max_effects_per_entity,
mob_use_chance, interrupt_on_damage, hotbar_slots}` (`hotbar_slots` within `HOTBAR_SLOT_BOUNDS`
  2–5: at most the client's slot key actions `hotbar_1…5`; the protocol allows 12; M4.9: 2–10,
  `hotbar_1…10`, content 10). `skillCatalogOf(bundle)` builds the client
  catalog (Vite define `__SKILL_CATALOG__`). content-build checks references, levels, bounds and
  the M7 rules (`tools/content-build/src/skills.ts`) and the i18n keys (`skills-i18n-keys.ts`).
  A new class works purely from YAML (sim-runner `new-class.test.ts`).

### Shared (`packages/shared/src/skills.ts`)

- `composeModifiers(mods) → StatFactors` (product per stat, clamped), `applyModifiers(stats,
factors, minAtkSpeed)` (the buff layer on top of the derived stats; order: base → M5 gear in
  `derivePlayerStats(cls, level, rules, gear?)` → `applyModifiers`), `resolveSkillDamage`, `skillHealAmount`, `periodicAmount`, `NEUTRAL_FACTORS`.

### Sim (`packages/sim`)

- New modules `effects` (component `effects.active`, `applyEffect`/`removeEffect`/`clearEffects`,
  queries `effectsOf`, `effectFactorsOf`, `isRooted`, system `effects.update` order 20, events
  `effects.applied|removed|ticked`) and `skills` (components `skills.cooldowns`, `skills.casting`,
  command `skills.use` (`SKILLS_COMMANDS.use`, payload `UseSkillPayload`, errors `SKILLS_ERRORS`),
  trusted command `skills.restore_cooldowns` (`RestoreCooldownsPayload` = `CooldownSnapshot`, room
  only), `useSkill`/`cancelCast`/`restoreCooldowns`, queries `knownSkillsOf`, `cooldownsOf`, `isSkillReady`, `castingOf`,
  system `skills.cast` order 15, events `skills.cast_started|cast_ended|used|hit|healed|taunted|learned`).
  Details in `docs/modules/skills.md` and `docs/modules/effects.md`.
- Factor composition (ADR 0031 §9): movement speed = base × Π(`effects`, `locomotion`) via
  multi-source `setSpeedFactor(…, source)`; regeneration = Π(`effects`, `rest`) clamped to 1–10 via
  multi-source `setRegenFactor(…, source)` (M4.8's sitting is the `rest` source, the effects' `regen`
  modifier another); combat stats = `vitals.effectiveCombatStats`
  (`CombatStats` × `StatModifiers`); the composition rule itself is `vitals.withStatModifiers`,
  also used by `progression.effectiveStatSheetOf` (the sheet behind `stats`). Nothing of it is
  persisted. `combat.target {null}` emits `combat.target_cleared {entity}`; `skills` then drops the
  auto-attack resume of a running cast (Esc, takeover and the combat-logout linger never leave an
  attack that restarts after the cast).

### Server adapter (`apps/server`)

- `rooms/commands.ts`: `MESSAGE_COMMANDS.skill_use = SKILLS_COMMANDS.use`; `hotbar_set` has no
  sim command.
- `rooms/skill-messages.ts` (pure): `skillRejectReasonOf`, `skillRejectedMessage`, `skillLabelOf`
  (metric label: content ids only, else `unknown`), `SkillSent` + `freshSkillSent`,
  `knownSkillsChanged`, `skillsMessageOf`, `cooldownsMessageOf`, `castMessageOf`,
  `resumedCastMessageOf`, `castEndMessageOf`, `castProjectionOf`, `effectsDigest`,
  `effectViewOf`, `effectsMessageOf`, `skillHitEventOf`, `skillHealEventOf`, `periodicEventOf`,
  `CarriedCooldowns` + `carriedCooldownsOf` / `cooldownSnapshotAt` (cooldowns carried across a
  leave).
- `ZoneRoom` (changes marked `// M7`): `Binding.skillSent` / `hotbar` / `hotbarDirty` (fresh after
  `onPlayerEntered` and `resendOwnerState`), `subscribeSkillEvents()` (`cast`/`cast_end` to the
  owner at the event, skill entries into `combat_events`, cooldown marks, metrics),
  `handleSkillOutcomes(report)` (`skill_rejected`), `sendSkillState()` after `sendSitState()`
  (`hotbar`, `skills`, `cooldowns`, own and target `effects`), `projectPlayers()`/`projectMobs()`
  copy `casting`/`castMs`/`targetId`. The `stats` message carries effective numbers
  (`statsMessageOf(level, progression.effectiveStatSheetOf(…))`: the sim applies the buffs, the
  room only projects), so buffs update the character panel. `carriedCooldowns` (per character id)
  is filled in `despawn()` and consumed in `onPlayerEntered()`.
- Hotbar (ADR 0032): `rooms/hotbar.ts` (pure: `defaultHotbar`, `resolveHotbar`, `applyHotbarSet`,
  `isClassSkill`, `hotbarMessageOf`, `hotbarRejectedMessage`), `characters/hotbars.ts`
  (`HotbarRepository {load(characterId), save(characterId, slots)}`, `HotbarRow`,
  `hotbarRowsOf`), `persistence/hotbars.ts` (`createHotbarRepository(db)`: load ordered by slot,
  save = delete + insert of every slot in one transaction, nulls as `empty`),
  `persistence/memory-hotbars.ts` (`createMemoryHotbarRepository()`, switchable failures).
  `ZoneRoomDeps.hotbars?` (optional; `defineZoneRoom` falls back to one memory repository per room
  definition; `index.ts` wires the pg one). `onAuth` loads and resolves the bar (`ZoneAuth.hotbar`)
  after waiting for a running save of the same character; a load failure gives the default bar and
  a log line, never a join error. `hotbar_set` is validated against the bar as it is when its turn
  comes, saved one after another per character (promise chain), then the binding's bar changes and
  the current client gets `hotbar`; a takeover keeps the binding's bar.
- Default bar: slot 0 attack, slot 1 sit, then the first `hotbar_slots − 2` class skills (also not
  yet learned ones, shown locked), padded with null. Stored rows: missing/`empty`/unknown action/a
  skill no longer in the class → empty slot; rows ≥ `hotbar_slots` ignored.
- Metrics (appended): `ronnage_skill_uses_total{skill, result}` (players; result `ok` or the
  protocol reject reason; skill = content id or `unknown`), `ronnage_mob_skill_uses_total{skill}`,
  `ronnage_skill_casts_total{result="completed|interrupted"}`,
  `ronnage_cast_interrupts_total{reason}`, `ronnage_effects_applied_total{kind}` (refreshes
  included), `ronnage_hotbar_sets_total{result}` (`ok` or the reject reason).

### DB (migration `0009_m7_character_hotbar.sql`)

- `character_hotbar (character_id uuid → character.id ON DELETE CASCADE, slot smallint, type text,
ref text default '', updated_at timestamptz default now())`, primary key `(character_id, slot)`,
  checks `slot >= 0 and slot < 12`, `type in ('action', 'skill', 'empty')`. Whole bars are
  replaced (no `version`). No rows = default bar (never written).

### Client (`apps/client`)

- Configurable action bar from `hotbar` (keys `hotbar_1`…`hotbar_5`, defaults `Digit1`…`Digit5`;
  `F`/`V` keep their own actions), skill book on `K` (drag a skill onto a slot = `hotbar_set`,
  right click a slot = clear), cooldown sweep / GCD shading / no-MP tint, own and target cast bars,
  effect rows (self next to the HP orb, target frame), skill tooltips, floating numbers for skill
  hits and heals, procedural VFX, `T` (`target_attacker`) and `/assist <name>`. Settings v5 (key
  `ronnage.settings.v1`), one v4 → v5 bump shared with M5: M5's additive `pickup` (G) and
  `inventory` (I) plus M7's `hotbar_1…5`, `skill_book` (K), `target_attacker` (T); each new action
  gets its default key only when no other action uses it. Review fixes: every `self`
  drops the own cast (the server re-sends a running one right after `self`), a cast more than
  2 s past its planned end counts as over (`CAST_STALE_SLACK_MS`); fractional numbers in
  `ui.skills` / `ui.cast` / `ui.buffs` are ICU `{x, number}` arguments (content-build refuses a bare
  `{seconds}` there). Details in `docs/modules/client-hud.md` and `docs/modules/client-skills.md`.

### Tools (M7)

- **E2E scenario `skills`** (`tools/e2e/src/skills.ts`, pure helpers tested in `skills.test.ts`, in
  `game` and `all`): fresh verified warden `e2e-skills-<hex>@ronnage.test` (`Dovedn…`);
  `skills.known` ⊇ heavy_blow, iron_skin and the default `hotbar`; `skill_use iron_skin` → own
  `effects` buff + `cooldowns` entry, immediate repeat → `skill_rejected cooldown` (same `seq`),
  buff gone within `duration_s` + 1.5 s; in the beginner meadow (moss beetles first) after the
  first own swing `skill_use heavy_blow` → `combat_events` entry with `skill` and `src` = self (≤ 3
  tries on a miss), immediate repeat → `cooldown`; `hotbar_set` slot 4 → attack, slot 3 → null →
  full `hotbar` each, a rune mage skill → `hotbar_rejected not_class_skill`; leave + join on a new
  connection → the saved `hotbar`. `ZoneClient` records `skills`, `cooldownsLog`, `skillRejections`,
  `casts`, `castEnds`, `effectsLog`, `hotbar`/`hotbarLog`, `hotbarRejections` and has
  `skillUse(skillId, targetId?)`, `hotbarSet(slot, entry)`, `effectsOf(entity)`.
- **Load test** `--skills <share 0..1>` (needs `--attack`): that share of bots (spread like `--run`)
  uses its first known damage skill (`SkillController`, `tools/loadtest/src/skills.ts`) on its
  auto-attack target after the first own swing at it, whenever its `cooldowns` say ready (not while
  casting, unanswered after 2 s, 1 s back-off after a refusal); summary line `skills:` (uses, hits,
  misses, casts completed/interrupted, refusals by reason), not part of the verdict. All M7 S→C
  types are registered (`effects`, `hotbar`, `hotbar_rejected` ignored).
- sim-runner scenario `skills` (`--scenario skills`, invariants `mp_non_negative`,
  `cooldown_respected`, `effects_capped`, `cast_not_moving`): see `tools/sim-runner/README.md`.

## M5.1 contracts: events lite – town invasion and XP boost (protocol v9 additions, content v10, DB migration 0010)

Spec [docs/milestones/M5.1.md](milestones/M5.1.md), decision [ADR 0033](adr/0033-events-lite.md).
Additions only: `PROTOCOL_VERSION` stays 9 (unreleased), `CONTENT_FORMAT_VERSION` stays 10 (the
`events` bundle part is optional), no new C→S message (no new rate limit).

### Protocol (`packages/protocol/src/events.ts`, v9)

- Vocabulary: `EVENT_KINDS` (`invasion`, `xp_boost`), `EVENT_PHASES` (`announced`, `running`,
  `success`, `failure`, `ended`), `EVENT_OUTCOMES` (`success`, `failure`, `stopped`, `aborted`),
  `XP_BOOST_SOURCES` (`schedule`, `manual`), `XP_BOOST_EVENT_ID` `xp_boost`, `XP_BOOST_NAME_KEY`
  `event.xp_boost.name`, `EVENT_LIMITS` (`maxXpFactor` 10, `maxWaves` 20, `maxRewardItems` 8,
  `progressIntervalMs` 2000, `progressMinDelta` 0.005, `mobsLeftIntervalMs` 1000), `EventIdSchema`
  (`event.<snake_case>`, ≤ 64).
- S→C `event_state {id, kind, nameKey, phase, wave?, waves?, mobsLeft?, endsAt?, remainingMs?,
xpFactor?, xpSource?, outcome?}` to **every client of the zone** (not AOI-filtered): on every
  invasion phase change, every new wave (≥ 2), `mobsLeft` changes (at most every 1 s while
  running), every effective XP factor change (`running` with factor > 1, `ended` back at 1), and
  after every `self` (spawn, takeover, reconnection) for the active invasion (phase ≠ ended) and an
  active boost. `endsAt` (epoch ms of the server clock): announced → first wave, invasion running →
  time limit, xp_boost → end of the window / manual boost; `remainingMs` = `endsAt` − server now at
  send time (the client counts down from receipt). `outcome` on invasion `success`/`failure`/`ended`.
- S→C `event_progress {id, share (0..1, 3 decimals), eligible}` to the owner while `running` (and
  once more with the final numbers at `success`), only for characters with points > 0, at most
  every 2 s and only when `share` moved ≥ 0.005 or `eligible` flipped; additionally right after
  every `self` (spawn, takeover, reconnection) while the run is `running`/`success`.
- S→C `event_reward {id, nameKey, xp, sp, currency, items: [{itemId, qty}] (≤ 8), itemsForfeited?,
xpForfeited?}` to the owner, once per character and run, after the reward was delivered (XP
  granted, currency and items committed). `xp`/`sp` are always what was granted: when the commit
  landed after the character left, the XP waits for its next join within `hold_s`; if it does not
  come back in time the message says `xpForfeited: true` with `xp`/`sp` 0 (optional field, added
  in v9 before its release). A reward delivered while the character had no live connection (combat
  logout linger, a socket waiting for a reconnection, between leave and rejoin) is kept in room
  memory and sent after its next `self`.
  The bag changes arrive as the usual `inventory_delta` with `reason: 'event_reward'`.
- `system_msg` keys `EVENT_SYSTEM_KEYS` to the whole zone: `notice.event.announced {name, seconds}`,
  `started {name}`, `wave {name, wave, waves}` (wave ≥ 2), `success {name}`, `failure {name}`,
  `stopped {name}` (GM/CLI stop and maintenance/shutdown abort), `xp_boost_on {factor}`,
  `xp_boost_off`. `name` is always an i18n key (`EVENT_SYSTEM_KEY_PARAMS`), translated by the
  client before formatting.
- GM commands (C→S `gm_command`, existing limit 2/s; `GmCommandSchema` variants at the END):
  `{cmd: 'event_start', eventId}`, `{cmd: 'event_stop'}`, `{cmd: 'event_xp', factor: 1..10 | null}`.
  Success keys `ui.gm.result.event_started {event: <nameKey>}`, `event_stopped {event}`,
  `event_xp_set {factor}` / `EVENT_GM_XP_OFF_KEY` `ui.gm.result.event_xp_off`. Extra reject reasons
  `unknown_event {name}` (no invasion with that id **for this zone**), `event_running`, `no_event`,
  `invalid_factor {max}` (above content `xp_boost.max_factor`), `events_disabled` (no `events`
  part), `server_closed` (start while the zone is closed or draining for P1.2 maintenance or shuts
  down), plus the common `forbidden` / `error`. The `event` param is an i18n key.
- `MobStateView.eventMob: boolean` (static, true for invasion mobs); `INVENTORY_REASONS` +
  `event_reward`.

### Content (optional part `events`, `packages/content-schema/src/events.ts`)

`content/events.yaml` → `ContentBundle.events?` (`EventsContentSchema`): `timezone` (IANA),
`invasions[]` (waves of event mobs from a spawn circle outside the gate marching to `target` in a
`town` area, `announce_s`, `duration_s`, `wave_gap_s`, `wave_interval_s`, `result_s`, `max_alive`,
`contribution.heal_weight`, `reward {min_share, hold_s, xp, sp, currency, item_chance, items[]}`),
`xp_boost {max_factor, manual_max_hours, windows[] {id, factor, from {day, time}, to {day, time}}}`,
`schedule.invasions[] {event, days[], at}`. Optional `balance.ui.event_mob_color`. Invasion mobs
have no `drop_table` (content-build enforces it). Shipped: `event.ashen_raid` (3 waves, Sat + Sun
19:00 Europe/Prague), `event.gate_drill` (2 whelps, GM/E2E drill, never scheduled), weekend window
×2 (Sat 00:00 – Mon 00:00), `max_factor` 3, `manual_max_hours` 72.

### Sim (`packages/sim/src/modules/events`, docs/modules/events.md)

System commands (actor must be null): `events.start {eventId}`, `events.stop {reason: gm|cli|
maintenance|shutdown}` (gm/cli → outcome `stopped`, else `aborted`; no rewards),
`events.set_xp_boost {factor, source: schedule|manual|null}`. Reasons `forbidden`,
`invalid_payload`, `events_disabled`, `unknown_event`, `event_running`, `no_event`,
`invalid_factor`. Events `events.phase_changed`, `wave_started`, `mob_spawned`, `mob_gone`,
`ended` (once per run), `rewards_planned`, `reward_delivered`, `reward_forfeited`,
`xp_boost_changed`. Queries `eventRunOf`, `contributionOf`, `contributionsOf`, `xpBoostOf`,
`isEventMob`, `pendingEventRewards`. Contribution = effective damage to event mobs +
`heal_weight` × healed HP that the patient lost to event mobs of the run (each lost HP credited
once, cleared on death). `reward_delivered` carries `xpForfeited` and reports only XP actually
granted. The server adapter guards at compile time that
`SIM_EVENT_PHASES` / `SIM_EVENT_OUTCOMES` / `SIM_XP_BOOST_SOURCES` equal the protocol lists.
`killReward(…, xpFactor)` boosts kill XP only (`clampXpFactor`, `packages/shared`); `grantXp`
(event rewards, tools) is never boosted.

### Server adapter (`apps/server/src/rooms/zone-events.ts`, class `ZoneEvents`)

- The calendar lives only here (`src/events/schedule.ts`, `Intl` with the content `timezone`,
  DST-safe): `scheduledXpBoostAt(events, nowMs)` (highest factor of the active weekly windows,
  `from` inclusive, `to` exclusive, wrap over Sunday → Monday, `endsAtMs` = next `to`),
  `dueInvasions(events, fromMs, toMs)` (`fromMs < at ≤ toMs`, never more than 8 days back; a time in
  the spring gap is skipped, an autumn double time fires once) and `nextInvasion(events, nowMs)`
  (within 8 days).
- Effective XP factor = manual override (GM/CLI, unexpired) ?? scheduled window (when
  `EVENTS_SCHEDULE_ENABLED` and `EVENTS_POLL_INTERVAL_S` > 0) ?? 1, clamped with `clampXpFactor(…, max_factor)`; `xp 1` suppresses a
  window, `off` returns to the schedule. A manual boost is an open `event_run` row (`kind
xp_boost`, `ends_at = now + manual_max_hours`), survives a restart and expires by itself
  (closed with outcome null, `ended_by expired`; checked after every step, so also without a poll).
- Every `EVENTS_POLL_INTERVAL_S` (never overlapping): effective factor (enqueues
  `events.set_xp_boost` on change), scheduled starts of this zone since the previous poll (a
  missed start while the server was down is never replayed; an `event_running` refusal is
  logged, not queued) and up to 20 CLI requests (oldest first; older than
  `EVENT_REQUEST_MAX_AGE_S` = 120 s → `expired`, else applied and answered `ok` or the reject
  reason, `error` on failure).
- On start (room onCreate): open invasion rows of the zone → `aborted` (`ended_by
server_restart`), an unexpired manual boost restored, an expired one closed. A run never
  survives a restart. Maintenance drain and SIGTERM enqueue `events.stop {maintenance|shutdown}`
  before the despawns (`aborted`, no rewards; also when a start is still queued); a run already in
  `success` only ends its display and its in-flight reward transactions are covered by the M5
  inventory drain (exactly one claim per character; XP of a commit after the despawn waits for the
  next join). While the zone is closed (drain, closed window, shutdown) every start – GM, CLI,
  schedule – is refused with `server_closed` (CLI result `server_closed`).
- Rewards: the sim plans them at success, the InventoryService commits currency and items with
  ledger reason `event_reward` and the claim key `event:<roomInstanceId>:<runId>:<characterId>`
  in `loot_claim` (same transaction), so a repeated attempt answers `already_claimed` (exactly
  once, also across reconnects). XP comes through `grantXp` after the commit.
- Room hooks (since M4.20 `features/events/feature.ts`): `subscribe()` after the room's own
  handlers (sets `MobState.eventMob` on `events.mob_spawned`), `handleTickReport` + `afterStep` in
  `step()`, `sendJoinState(client, characterId)` after every `self`, `drain()` in the maintenance
  drain and `onBeforeShutdown`, `settled()` with the final saves, `dispose()`. `ZoneSocialHost.events`
  gives the GM commands `precheck` / `startInvasion` / `stopInvasion` / `setManualXp`.
- GM flow (`zone-social.ts`): cached-player short cut, role re-read, ban check, then the
  synchronous precheck decides the `gm_audit` row (`command` `event_start|event_stop|event_xp`,
  params `{eventId}` / `{}` / `{factor}`, target null, result `ok` or the reason, applied), the
  audit row is written first, then the action; a refusal the sim decides later (race) adds a second
  audit row with that reason. `started_by` / `ended_by` labels: `schedule`, `gm:<name>`,
  `cli[:<operator>]`, `sim` (success/failure), `maintenance`, `shutdown`, `server_restart`, `expired`.

### DB (migration `0010_m5_1_events.sql`, additive)

`event_run (id uuid, event_id, kind invasion|xp_boost, zone_id, started_at, started_by, xp_factor,
ends_at, ended_at, outcome success|failure|stopped|aborted|null, ended_by, waves_total,
waves_cleared, contributors, rewarded)` with the partial unique index `event_run_one_open_idx (zone_id,
kind) WHERE ended_at IS NULL` and `event_run_started_at_idx`; `event_request (id identity, action
start|stop|xp, event_id, xp_factor, requested_by, requested_at, handled_at, result)` with
`event_request_pending_idx (id) WHERE handled_at IS NULL`; `item_ledger_reason_ck` also allows
`event_reward`. `EventRepository` (`src/events/types.ts`): Drizzle `createEventRepository(db)`,
memory `createMemoryEventRepository()` (same semantics; contract cases in
`test/event-repository-cases.ts`): `openRuns`, `startRun` (23505 on the open index →
`{ok: false, error: 'already_open', run}`), `endRun` (only an open row), `history` (newest first,
1..100), `enqueueRequest`, `pendingRequests`, `completeRequest` (only once), `request`. No
retention (a few rows a week); `event:` claim keys fall under `LOOT_CLAIM_RETENTION_DAYS`.
Rollback: drop both tables, restore the old check (manual).

### Server config and metrics

`EVENTS_POLL_INTERVAL_S` (default 5, 0–300, 0 = no poll: no schedule at all (no windows, no
invasion starts), no CLI requests; GM commands and the expiry of a manual boost still work),
`EVENTS_SCHEDULE_ENABLED` (default true). The CLI `events status` reads both from its environment
and then omits the schedule (`schedule disabled on the server`, JSON `scheduleEnabled: false`). Metrics
`ronnage_events_started_total{event, source}`, `ronnage_events_ended_total{event, outcome}`,
`ronnage_event_rewards_total{result=delivered|items_forfeited|inventory_failed|xp_forfeited|forfeited}`,
`ronnage_event_mobs_alive{zone}`, `ronnage_xp_boost_factor{zone}`,
`ronnage_event_requests_total{action, result}`; existing `ronnage_inventory_tx_total{reason=
"event_reward"}`, `ronnage_currency_flow_total{direction="in", reason="event_reward"}`,
`ronnage_gm_commands_total{cmd="event_*"}`.

### Operator CLI (`apps/server/src/cli/events.ts` → `dist/events.js`)

`events status [--json]` (open invasion, manual boost, scheduled boost now, effective factor, next
scheduled invasion, unhandled requests), `events start <eventId> [--wait S]` (`ashen_raid` →
`event.ashen_raid`; unknown id in a readable bundle → exit 2), `events stop [--wait S]`,
`events xp <factor|off> [--wait S]` (1..`max_factor`, one decimal, `1,5` accepted), `events history
[--limit N] [--json]`; global `--operator <label>` → `cli:<label>`, `--json`. `start|stop|xp`
insert an `event_request` row and poll it every 500 ms for up to `--wait` (default 15, 0 = do not
wait, max 300): `ok: …` exit 0, `refused: <result>` exit 1, `queued <id>, no answer within S s`
exit 1; usage errors exit 2. Reads `DATABASE_URL` and `CONTENT_BUNDLE` (default
`content/dist/content.bundle.json`, then `../../content/dist/…` for the package script; unreadable →
names, schedule and pre-validation omitted). The CLI never talks to the game server (no admin
port); the queue is auditable.

### Tools (M5.1)

- **E2E scenario `events`** (`tools/e2e/src/events-scenario.ts`, pure helpers `events.ts` tested in
  `events.test.ts`; in `game` and `all` right before `maintenance`): two fresh verified accounts
  (`e2e-events-a-…` warden `Hlidka…`, GM through the moderation CLI before joining;
  `e2e-events-b-…` rune mage `Obrance…`) inside the east gate; `/gm event xp 1`; `/gm event start
gate_drill` → announced, running 1/1, two `eventMob` whelps; whelp 1 → killer's `xp_gain` 20;
  `/gm event xp 2` → `event_state xp_boost running x2`; whelp 2 → 40; both get eligible
  `event_progress`, `success`, exactly one `event_reward` (50 XP, 5 SP, 20 money) and an
  `inventory_delta event_reward`; B rejoins → no second reward, `inventory ledger B --json` has one
  `event_reward` currency row; CLI `events start event.gate_drill --wait 20` / `events stop` →
  `ok`, clients see announced / `ended (stopped)`; `events status`; cleanup `/gm event xp off`,
  role back to player. Env `RONNAGE_E2E_EVENTS_CMD`, `RONNAGE_E2E_INVENTORY_CMD` (plus the
  moderation settings of `chat`). `ZoneClient` records `eventStates`, `eventProgress`,
  `eventRewards`.
- Load test: the three S→C types are registered as ignored. sim-runner scenario `invasion`: see
  `tools/sim-runner/README.md`.

## M4.9 contracts: stand up first, rune gauges, 10-slot bar, skill book, three characters (no protocol change of its own: released with M4.10 as v10; content v10, v11 with M4.10; settings v6, no migration)

UI and lobby batch from user feedback after the night release. Spec, decisions and acceptance
results: `docs/milestones/M4.9.md`. M4.9 adds **no protocol shapes of its own** (no new messages,
no new enum values in S→C schemas), **no content format change of its own** and **no DB
migration**; client settings **v6**. It ships in one release with M4.10, so that release has
`PROTOCOL_VERSION` **10**, `CONTENT_FORMAT_VERSION` **11** and migration `0011_m4_10_hotbar_items`
(all from M4.10, see the M4.10 section).

### Protocol (`packages/protocol`, no shape changes of its own; released in v10)

- New constant `SIT_STAND_FIRST_I18N_KEY = 'error.sit_stand_first'` (`src/rest.ts`). A movement
  intent refused because the own character sits ("stand up first") travels in EXISTING messages
  with EXISTING reasons and this `i18nKey`:

| Intent (C→S)                                           | S→C (owner only)                                                            |
| ------------------------------------------------------ | --------------------------------------------------------------------------- |
| `move_to {x, z, seq, run?}`                            | `move_rejected {seq, reason: 'immobile', i18nKey: 'error.sit_stand_first'}` |
| `steer {angle ≠ null, seq (new), run?}`                | `move_rejected {seq, reason: 'immobile', i18nKey: 'error.sit_stand_first'}` |
| `steer` heartbeat of that refused `seq`, `angle: null` | nothing (the stored intent is already ended; a release is always fine)      |
| `attack {entityId, seq?}`, target out of reach         | `combat_rejected {action: 'attack', reason: 'out_of_range', i18nKey: '…'}`  |
| `loot_pickup` / `loot_pickup_nearest`, out of range    | `loot_rejected {lootId, reason: 'out_of_range', i18nKey: '…'}`              |

A refused intent never stands the character up (no `sit_state`). Reusing existing reasons is
the design (it was chosen so that v9 clients could show the `i18nKey` text); since the release
is v10, no v9 client reaches it any more (join → 4001 `error.outdated_client`). Unchanged:
`sit`, `sit_state` (still carries `regenFactor`, the client no longer shows it), `sit_rejected`,
`SIT_CHANGE_REASONS` (`action` now only from an own attack in reach or a skill use),
`hotbar_set {slot 0–11}` / `hotbar {slots}` (`SKILL_PROTOCOL_LIMITS.maxHotbarSlots` 12),
`GET /api/characters {characters, maxCharacters}` and `POST /api/characters` 409
`character_limit_reached {max}`.

### Sim (`packages/sim`, ADR 0025 addendum „Dodatek M4.9: nejdřív vstát“)

- `movement`: component `MoveHold {by: string[]}` (a set of holders, written only through
  `setMoveHold(world, entity, by, held)`, read through `isMoveHeld`), error `MOVEMENT_ERRORS.held`.
  `planMove` step 2c (after `immobile`) and `movement.steer` step 5b refuse a held entity without
  side effects (no path, no search credit, no `movement.started` / `steer_intent`); the refused
  steer intent is stored as ended (`immobile`), so heartbeats never revive it.
- `rest`: `sitDown` adds the hold `rest`, every `standUp` removes it. The hold is separate from
  `Immobile` (death, root), so they never lift each other.
- `combat`: `startAutoAttack` of a held attacker whose target is out of reach (attack range +
  `balance.combat.range_tolerance_m`) → `COMBAT_ERRORS.held` (nothing changes). In reach: the
  auto-attack starts and stands the character up (`action`) as before.
- `loot`: a pickup that would need an approach path while held → `LOOT_ERRORS.held` (no
  `LootApproach`); a pickup in range keeps the character seated (as in M4.8).
- `skills`: unchanged (never plans an approach; a use in range stands up).

### Server (`apps/server`)

- Mappers: `rooms/movement-messages.ts` (`moveRejectReasonOf(held) = 'immobile'`,
  `isStandFirstRefusal`, `moveRejectedMessage` puts `SIT_STAND_FIRST_I18N_KEY`),
  `rooms/combat-messages.ts` (`combatRejectReasonOf(held) = 'out_of_range'`,
  `isStandFirstCombatRefusal`), `rooms/zone-inventory.ts` (`lootRejectReasonOf(held) =
'out_of_range'`, new pure `lootRejectedMessage(lootId, simReason)`; before M4.9 an unknown sim
  reason became `failed`).
- Metric **`ronnage_stand_first_refusals_total{intent}`** (`move`, `steer`, `attack`, `pickup`).
  A held `move_to` counts as `ronnage_path_searches_total{result="immobile"}`, a held pickup as
  `ronnage_loot_rejected_total{reason="out_of_range"}`, a held attack as
  `ronnage_combat_rejected_total{reason="out_of_range"}`.
- Characters: `content/balance.yaml` `character.max_per_account` 1 → **3**. Nothing else changes:
  `POST /api/characters` already serialises per account (`SELECT … FOR UPDATE` on the account row)
  and answers `409 character_limit_reached {max: 3}`; `GET /api/characters` lists all characters
  oldest first with `maxCharacters: 3`. Two characters of ONE account may be online at the same time
  (separate entities; chat limits, blocks, mutes and bans are per account and reach every
  connection of the account; a GM `kick` targets one character by name). No character deletion or
  renaming (gap).
- Hotbar: `balance.skills.hotbar_slots` 5 → **10** (`HOTBAR_SLOT_BOUNDS` 2–10 in
  `packages/content-schema/src/skills.ts`). `rooms/hotbar.ts` follows the content: the default bar
  for a character without stored rows = attack, sit, then the class skills in book order, the
  rest empty; `hotbar_set` slot 0–9 ok, 10–11 `hotbar_rejected {slot_out_of_range}`. Stored M7 rows
  (5 slots) resolve to a 10-slot bar with slots 5–9 empty (customised bars are not refilled). DB:
  `character_hotbar_slot_ck` already allows 0–11, so no migration.

### Content (no format change of its own; the release is format 11 with M4.10)

- `balance.character.max_per_account: 3`, `balance.skills.hotbar_slots: 10`.
- i18n added: `error.sit_stand_first`, `ui.rest.label_self` („Odpočíváš“), `ui.rest.label_other`
  („Odpočívá“), `ui.rest.stand_first` („Nejdřív vstaň ({key}).“), `ui.skills.action_hotbar_6…10`,
  `ui.lobby.slots_full`; changed `ui.lobby.slots` („Postavy: {count} / {max}“) and the tutorial sit
  step; removed `ui.rest.indicator`, `ui.steer.hint`, `ui.hud.hint`, `ui.world.controls_hint`
  (required-key lists in `tools/content-build/src/*-i18n-keys.ts` and the broken fixture follow).

### Client (`apps/client`)

- Seated label above the nameplate (`render/players.ts`, `ui/styles/rest.css`,
  `sittingLabelKey(sitting, dead, self)` in `ui/rest-model.ts`): own character `ui.rest.label_self`,
  other seated players `ui.rest.label_other`; the HUD rest chip and the bottom controls hint line
  are gone (the overview stays in Nastavení → Ovládání).
- Stand up first: while seated (and no `sit {sit: false}` pending) ground and minimap clicks and
  WASD send nothing; attacks and pickups are still sent (only the server knows the reach). A
  rejection with `i18nKey === 'error.sit_stand_first'` shows `ui.rest.stand_first {key}` (or
  `error.sit_stand_first` when `sit` is unbound), at most once per burst (`StandFirstHintGate`).
- Combat HUD: rune-crystal HP/MP gauges (`ui/vital-gauge.ts`, `styles/gauges.css`; `role=meter`,
  test ids `gauge-hp` / `gauge-mp`) replace the M4.8.1 orbs; the action bar has 10 slots.
- Settings **v6** (same key `ronnage.settings.v1`): key actions `hotbar_6`…`hotbar_10` on
  `Digit6`…`Digit9`, `Digit0` (`V6_KEY_ACTIONS`, `migrateBindingsToV6`: each gets its default only
  when no other action uses that key).
- Skill book (`K`): wide layout, basic actions row + class skills as a two-column card grid
  (container query ≥ 540 px), one column below; the `--skills-top` contract with `events.css` is
  unchanged.
- Shell: title „Přihlášený účet: …“ in the bottom-left corner; login window „Hlavní nabídka“
  (`ui.lobby.back_to_title`) at the bottom under „Zapomenuté heslo?“ (disabled while a request is
  pending); lobby without „Odhlásit se“, counter `ui.lobby.slots`, „Nová postava“ while
  `count < maxCharacters`, otherwise `ui.lobby.slots_full`.

### Tools (M4.9)

- E2E `rest` step 3: seated `move_to` and a new `steer` → `move_rejected {immobile,
error.sit_stand_first}`, heartbeats unanswered, no `sit_state`, still seated; seated `attack` on a
  mob out of reach (in town if one is in view, always tried again in the meadow after the seated
  measurement) → `combat_rejected {out_of_range, error.sit_stand_first}`; `sit {sit: false}` →
  `sit_state {command}`; `move_to` → `path`. Pure helpers `isStandFirstMove`, `isStandFirstAttack`,
  `pickFarMob`; `REST_CONTENT` gains the rune mage reach and `max_target_distance_m` (checked
  against the content by `rest.test.ts`).
- E2E `m1` step 3b: account A fills its slots (`fillCharacterSlots`, names `Druha` + 8 random
  lowercase letters) up to `maxCharacters` 3, every creation 201 with the first character staying
  first, then `409 character_limit_reached {max: 3}`; A joins with its second character (`welcome`
  - `self`) and leaves. Persistent test accounts are full after the first run; both branches pass.
- E2E `skills`: default bar of 10 slots; step 5 also sets slot 9 (key 0) and expects
  `hotbar_rejected {slot_out_of_range}` for slot 10.
- Load test: unchanged (bots never sit and use skills directly, no hotbar assumption).

## M4.10 contracts: auto loot, 15 s drops, items on the hotbar, admin menu (protocol v10, content v11, DB migration 0011, settings v6)

Spec [docs/milestones/M4.10.md](milestones/M4.10.md) (§3 protocol, §5 DB, §6 content), decisions
[ADR 0035](adr/0035-auto-loot-short-drops.md) (auto loot, 15 s drops), [ADR 0036](adr/0036-hotbar-items.md)
(items on the bar), [ADR 0037](adr/0037-admin-menu.md) (admin menu). Developed in parallel with
M4.9 (main checkout); the integrator reconciles the shared protocol bump, the migration number and
the client settings v6 migration.

### Protocol v10 (`packages/protocol/src/{auto-loot,hotbar-items,admin}.ts`, appended at the END of every list)

- **`PROTOCOL_VERSION` 9 → 10** (doc comment in `version.ts`): a v9 client would reject a `hotbar`
  carrying an `item` entry, and `LootStateView.expiring` is a state change. A v9 client gets 4001
  and reloads. M4.9 shares this bump (never 11 for the two together).
- C→S `set_auto_loot {on: boolean}` (`AUTO_LOOT_CLIENT_MESSAGE_SCHEMAS`, rate limit 2/s
  `AUTO_LOOT_CLIENT_MESSAGE_RATE_LIMITS`): server → sim `loot.set_auto {on}` 1:1. Sent by the
  client after every `self` and on every change of the setting; never answered, never persisted.
  A character that never sent it picks up automatically.
- Hotbar entry union (`HotbarEntrySchema` in `skills.ts`) gains `HotbarItemEntrySchema`
  `{type: 'item', id: /^item\.[a-z0-9]+(?:_[a-z0-9]+)*$/ (≤ 64)}` at the END;
  `HOTBAR_REJECT_REASONS += {not_usable: 'error.hotbar_not_usable'}`. `hotbar_set` with an item:
  unknown id → `invalid`, an item without `use` → `not_usable`. Using an item slot = the existing
  `item_use {instanceId}` of the first bag stack of the template (lowest `bag:<n>`), resolved by the
  client; no new C→S message.
- `gm_command` variants (`ADMIN_GM_COMMAND_SCHEMAS`, spread at the END of `GmCommandSchema` /
  `GM_COMMAND_NAMES`; limit 2/s unchanged): `{cmd: 'who'}` (staff), `{cmd: 'maintenance_announce',
inS: int 10..86400 (MAINTENANCE_LIMITS), reason?: MaintenanceReason}` and `{cmd:
'maintenance_cancel'}` (admin only, `ADMIN_ONLY_GM_COMMANDS`). Reject reasons
  (`ADMIN_GM_REJECT_REASONS` in `GM_REJECT_REASONS`): `admin_only`, `maintenance_open {at}`,
  `no_maintenance`, `maintenance_disabled`; success keys `ui.gm.result.who {count}`,
  `…maintenance_announced {minutes = ceil(inS/60)}`, `…maintenance_cancelled`.
- S→C `gm_who {zoneId, total, truncated, players: GmWhoEntry[]}` to the asking staff member only,
  sent right BEFORE its `gm_result ok`; `GmWhoEntry {entityId, name, level, classId, areaKey
(area name_key or null), role (= AccountRole), mutedUntil (null | 0 permanent | epoch ms),
dead}`; sorted by name (case-insensitive, Czech collation), at most `ADMIN_LIMITS.maxWhoEntries`
  (200); members = live, spawned, non-lingering bindings.
- `LootStateView.expiring: boolean` (server `LootState.expiring`, default false; set once during
  the last `balance.loot.expiry_warning_s`, never reset). `LootRejectedMessage.auto?: true` (refusals
  of the automatic pickup: `inventory_full`, and since the review fix `failed` (the DB refused the
  automatic claim; not retried automatically) and `claimed`; at most once per drop and character).

### Content (format 10 → 11)

`CONTENT_FORMAT_VERSION` 10 → 11 (review architecture-1): the three new fields are REQUIRED, and by
the project convention (M4.8 bumped 8 → 9 for the single required `sit_factor`; M5.1 kept 10 by
making `event_mob_color` optional) a new required field bumps the format, so a format-10 bundle from
before M4.10 is refused by the `format_version` literal instead of failing inside the strict schema.
One bump for the M4.10 release; M4.9 (parallel) keeps the shape, the merge keeps a single 11.
New required fields: `balance.loot.auto_pickup_radius_m` (3.5), `balance.loot.expiry_warning_s`
(5), `balance.ui.loot_label_radius_m` (6); changed values `balance.loot.protect_s` 30 → 10,
`despawn_s` 120 → 15. content-build checks `pickup_range_m ≤ auto_pickup_radius_m ≤
nearest_radius_m`, `expiry_warning_s < despawn_s`, `protect_s < despawn_s`. `ItemCatalog.loot
{protectS, despawnS, expiryWarningS, autoPickupRadiusM, labelRadiusM}` (client presentation),
`adminCatalogOf(bundle)` → `AdminCatalog {invasions, xpBoostMaxFactor}` (`__ADMIN_CATALOG__`).
i18n: blocks `ui.auto_loot.*`, `ui.loot_ground.*`, `ui.hotbar_item.*`, `ui.admin.*`,
`error.hotbar_not_usable`, `ui.keybind.action.admin_menu`, `ui.gm.result.*` (required list
`tools/content-build/src/loot-admin-i18n-keys.ts`). Test fixtures keep 30 s / 120 s.

### Sim (`packages/sim/src/modules/loot`)

Command `loot.set_auto {on}` (player actor, allowed while dead; `invalid_payload`,
`invalid_actor`), component `AutoLoot {on}` (absent = on, not persisted), API
`autoLootEnabled(world, entity)`, system `loot.auto_pickup` (update, order 21, after
`loot.approach`): per player in ascending entity id, skipped when off, dead, inventory busy or
with a `LootApproach`; candidates = unclaimed drops it may take within `auto_pickup_radius_m`,
nearest first; the first that fits is claimed exactly like `loot.pickup` (same mutation, reason
`loot`, `loot_claim` key), at most one claim per player and tick, never moving or standing the
character up; a full bag emits `loot.pickup_failed {reason: inventory_full, auto: true}` once per
(player, drop). Events `loot.claimed` / `loot.picked_up` carry `auto?`; `loot.expiring {entity}`
once per drop at `despawnAtMs − expiry_warning_s`. sim-runner `loot`: every 3rd fighter
(`LOOT_DEFAULTS.manualEvery`) turns auto pickup off and keeps `pickup_nearest`, the others rely on
the automat; output line `pickups N (auto A, manual M by K manual fighters)`; the run exits 1 when
drops fell but either count is 0; invariant `loot_lifetime` (no unclaimed drop at or past
`despawnAtMs`, every drop inside the warning window has `expiryWarned`).

**Player intents first, no retry storm** (review fixes, ADR 0035 §7, M4.10.md §4.2a). An
automatic claim requests a BACKGROUND mutation (`MutationDraft.background` /
`InventoryMutation.background: true`; `inventory` API `isBackgroundPending`, `hasDeferredIntent`).
While only a background mutation is pending, a player `inventory.equip|unequip|move|destroy|use`
is stored as component `inventory.deferred_intent` `DeferredIntent {type, payload, sinceTick}` and
answers `ok`; system `inventory.resume_deferred` (update, order 19) runs it with its handler once
nothing is pending, a refusal is event `inventory.intent_rejected {entity, type, payload, reason}`.
Likewise `loot.pickup` / `loot.pickup_nearest` → component `loot.deferred` `LootDeferred {type,
payload}`, run first by `loot.auto_pickup`, refusal → `loot.pickup_failed` (`lootId: EntityId |
null`, null for nearest). One deferred intent per entity and module; a second one, or any command
behind a non-background pending mutation, is `busy` (M5 unchanged). A failed background loot
mutation: `already_claimed` → `loot.pickup_failed {reason: claimed, auto: true}`; any other
failure → claim released, pair remembered in `LootState.autoFailed` (never claimed automatically
again; forgotten on `loot.removed` / `entity.destroyed`, a `conflict` also on `inventory.reloaded`), `loot.pickup_failed {reason: failed,
auto: true}` once.

### Server (`apps/server`)

`set_auto_loot` is a command of the feature `inventory` (M4.20); `rooms/zone-inventory.ts` sets `LootState.expiring` on
`loot.expiring`, sends `loot_rejected {…, auto: true}` (reasons `inventory_full`, `failed`,
`claimed`), maps `inventory.intent_rejected` to `inventory_rejected` (same action/reason/params
mapping as a refused command of the tick report), counts
`ronnage_loot_pickups_total{mode="auto"|"manual"}`. `rooms/hotbar.ts`: item entries validated
against the content (`invalid`, `not_usable`), resolved only for usable items, for any
`hotbar_slots`. `rooms/zone-admin.ts` (`ZoneAdmin`, hooked through `ZoneSocialHost.admin`): role
re-checked in the DB by `onGmCommand`, audit before the effect; `who` builds `gm_who` from the
members; `maintenance_*` use `ZoneRoomDeps.maintenanceRepository` (the same Drizzle repository as
the monitor; absent → `maintenance_disabled`), `announced_by` / `cancelled_by` `gm:<name>`, then
`monitor.pollNow()` so the P1.2 notices go out within a tick; races (`already_open`, null cancel)
add a second audit row. `ZoneAdmin.precheck` calls `await monitor.pollNow()` before reading
`monitor.current()` (one DB read per admin maintenance command), so a cancel right after a CLI
announce finds the window. Without a `ZoneAdmin` (no `maintenanceRepository`) `who` answers
`error` and `maintenance_*` `maintenance_disabled`, both audited. Audit `params`:
`maintenance_announce {inS, reason?}`; success `gm_result ok {minutes}`. Admin commands never close
the zone themselves. Ban stayed CLI-only in M4.10
(ADR 0024); since M4.12 `ban` / `unban` are also in-game GM commands (see the M4.12 section, ADR 0045).

### DB (migration `0011_m4_10_hotbar_items.sql`) and migration order

`character_hotbar_type_ck` is dropped and re-added with `type in ('action', 'skill', 'empty',
'item')`; `ref` = item id for `item` rows; no new table, no data change. Rollback (manual): delete
the `item` rows, restore the old check. Journal idx 11, `when` 1797917163261 (greater than 0010's
1797904245187), `0011_snapshot.json` `prevId` = the 0010 snapshot id, so every DB with 0000–0010
runs only 0011 (fresh DBs run 0000–0011 in order). If M4.9 adds a migration first, the integrator
renumbers this one (file name, journal tag, snapshot idx and `prevId` chain, `when` stays
increasing) and updates `apps/server/test/migrations-journal.test.ts`.

### Client (`apps/client`, settings v6)

Settings `version` 6 (shared with M4.9; M4.10's separate step `migrateM410ToV6` adds
`controls.autoLoot = true` and binds `admin_menu` to `F10` only when no other action uses it).
Auto loot setting in Nastavení → Ovládání, `set_auto_loot` after every `self`; drop beams / rings /
bob gated by `RenderQuality.lootBeams` / `lootMotion` (`low` = none); near labels within
`labelRadiusM`; item slots (`ui/hotbar-item-slot.ts`, `inventory/item-cooldown.ts`), drag from the
inventory and „Na lištu“; admin panel `ui/admin/**` only for `gm|admin` (`chat_status.role`), Esc
menu item and `F10`.

### Tools (M4.10)

- **E2E `loot`** (`tools/e2e/src/loot-scenario.ts`): A sends `set_auto_loot {on: false}` after the
  join; B (default on) follows A and stands within 1.5 m of A's protected drop for 1.5 s without
  getting it, then `loot_pickup` → `not_owner` (all at least 2 s before the 10 s protection ends);
  A picks it up by hand; then A turns auto on and kills until an `inventory_delta loot` arrives
  with `ZoneClient.lootPickupsSent` unchanged (step 3b); then both off and an untouched drop is
  watched (`DropLifetime`, `dropLifetimeProblems`): protected at first, unprotected ≈ 10 s,
  `expiring` not before 10 s, gone within 15 s + 2 s (step 3c). `LOOT_CONTENT.rules` is checked
  against `content/balance.yaml` in `loot.test.ts`.
- **E2E `admin`** (`tools/e2e/src/admin-scenario.ts`, pure helpers `admin.ts` tested in
  `admin.test.ts`; in `game` and `all` right before `maintenance`): A `gm` via the moderation CLI
  before joining, B player; B `who` → `forbidden` (no `gm_who`); A `who` → `gm_who` (before
  `gm_result ok {count = total}`, `whoProblems`); A `give` B 2 draughts → `inventory_delta
gm_grant`; A `maintenance_announce` → `admin_only` (no window, no notice); CLI role A admin →
  `maintenance_announce {inS: 600, reason: update}` → `ok {minutes: 10}`, `server_notice
scheduled` to both, `chat_status admin`, CLI `maintenance status --json` `announcedBy
gm:<A>`; second announce → `maintenance_open {at}`; `maintenance_cancel` → `cancelled` to both,
  CLI `history --limit 1 --json` `cancelledBy gm:<A>`; second cancel → `no_maintenance`;
  `moderation audit --json` lists every game command of A with its result, the CLI role changes and
  nothing of B (`adminAuditProblems`). A leftover open window is cancelled first; cleanup cancels a
  window the run may have opened and sets A back to `player`. Env: the `chat` moderation and the
  `maintenance` CLI settings. `ZoneClient` records `gmWhos` and `lootPickupsSent`, sends
  `setAutoLoot(on)`.
- **Load test** (`tools/loadtest`): `--auto-loot <share 0..1>` (default 1, `isAutoLootBot` spreads it
  like `--run`); bots without auto loot send `set_auto_loot {on: false}` after every `self`.
  `LootController` counts every `inventory_delta loot` as a gain, `manual` when its own
  `loot_pickup_nearest` waited for an answer, else `auto` (`counters.auto|manual {picked, items,
currency}`); `loot_rejected {auto: true}` → `autoRejected`; `busy` for an auto bot →
  `busyWithAuto` (retried, never a failure; still a failure for manual bots; since the review fix
  a pickup behind an automatic claim is deferred, so it is ~0); `nothing_nearby` is
  normal. Summary line `loot paths:` and `autoLootBots`. `gm_who` is registered as ignored.
- Grafana: panel 67 „Sebraná kořist (auto / ručně)“ (`ronnage_loot_pickups_total` by mode, bag-full
  rejections) in the „Kořist a inventář“ row.

## M6.2 contracts: bigger world – waystones, discoveries, 1024 m zone (additions released in protocol v10, content v11, DB migration 0012)

Designer contracts are in code; the full spec is [docs/milestones/M6.2.md](milestones/M6.2.md)
(ADR 0038–0041). Status: integrated, acceptance green (M6.2.md §18.1), render polish rounds 1–4 and the review fixes (§18.7) done; merged with M4.9 and M4.10, awaiting release.

- **World:** `zone.greenhollow` grows to 1024 × 1024 m (2048² nav cells); the old valley stays at
  0–256 (no position migration). Map adds the tile layer `biome` and the client height field
  `content/maps/greenhollow.height.png` (`ZoneMap.height`, `ZoneMap.biome`, both optional).
- **Protocol (`packages/protocol/src/travel.ts`, additive, no bump of its own: v10 is shared with
  M4.10):** C→S
  `waystone_travel {to, seq?}` (1/s); S→C `discoveries {waystones, landmarks}` (after `self`),
  `discovery_found {kind, id, xp}`, `travel_state {to, castMs, remainingMs, cooldownMs, reason?}`,
  `travel_rejected {reason, i18nKey, params?, seq?}`; reasons `TRAVEL_REJECT_REASONS`.
- **Content v11:** ground types `sand mud heath boardwalk ash ember snow`, 18 prop models, 7 mob
  models, zone `waystones`/`respawn_points`, area `discover`/`vista`, `balance.world`,
  `balance.ai.dormancy`, asset group `region`, `visuals.atmosphere`.
- **Sim:** modules `discovery` (`discovery.restore`, `discovery.found`, `discoveriesOf`) and
  `travel` (`travel.start`, `travel.cancel`, `travel.started|ended|respawn_point`,
  `travelStateOf`); additive `movement.teleport(ctx, entity, x, z, reason)` + `movement.teleported`.
  Implemented (W2):
  - `discovery`: `presence.player_entered` adds empty `Discoveries` and remembers the spawn tick
    (component `discovery.entered`); the scan (`post_update` 20, every
    `discovery_check_interval_ticks`) skips an entity in its spawn tick, because the room queues
    `discovery.restore` from the `player_entered` handler and it runs at the start of the next tick
    (otherwise a character spawning at a known stone would re-discover it and get landmark XP
    twice). Stones within `waystone_discover_radius_m`, then every `discover`/`vista` area that
    contains the position (half-open rects like `areaAt`), XP before `discovery.found`. No rng.
  - `travel.start` checks in `TRAVEL_ERRORS` order; on accept it interrupts a running cast
    (`moved`), stops the auto-attack, path and steering, then adds the channel. Interrupts: own
    `movement.started|steer_intent|stop_requested` → `moved`; own
    `combat.auto_attack_started|skills.cast_started|skills.used` → `action`; `vitals.damaged`,
    `combat.attack_resolved` / `skills.hit` with dst = it (misses too) and a hostile `debuff`/`dot`
    from another entity → `attacked`; `vitals.died` → `died`; `rest.sit_changed {sitting: true}` →
    `sat` (sitting is not refused while channelling, it ends the channel); `gm.teleported` and
    `travel.cancel` → `cancelled`. Landing ring: radii `min → max` in 0.5 m steps (outer loop),
    16 angles from `(entity × 0.618034) mod 1` turns (inner), first walkable point inside the zone,
    else the stone centre (teleport snaps); the channel is removed before `movement.teleport`, so
    its stop events never interrupt. Respawn: `vitals.died` stores `LastDeath`; `vitals.respawned`
    → nearest respawn point (ties: content order) whose stone is known → `movement.teleport(...,
'respawn')` → `travel.respawn_point` (`LastDeath` removed).
  - Windowed A\* (`findPath`): searches inside `searchWindow(grid, start, maxCost)` (square of
    radius `ceil(maxCost / 1000) + 1` cells, clamped) with one shared scratch sized by the largest
    window (local row-major index, so results equal the full-grid search, `findPathFullGrid` in the
    tests); a grid above `WINDOW_REQUIRED_CELLS` (1 M) without `maxCost` throws. `planMove` records
    each window size (`drainPathWindowSamples(world)`, metric `ronnage_path_window_cells`).
  - AI dormancy (`balance.ai.dormancy`): an idle, standing, non-marching mob without an auto-attack
    target and with no living player within `ceil(radius_m / aoi.cell_size_m)` AOI cells
    (Chebyshev) skips `decide` (no rng draw), gets the internal `ai.dormant` mark and thinks again
    after `dormancy.think_interval_ms`; every Brain write (decision, hit, taunt, pack call, debuff)
    removes the mark and caps the next think at the regular `think_interval_ms`. Queries
    `isDormant`, `dormantMobCount` (gauge `ronnage_mobs_dormant`). Without the config nothing
    changes.
- **Server (W2, `apps/server/src/rooms/zone-world.ts`, `ZoneWorld`):** onAuth loads the rows
  (`loadJoinDiscoveries`, any failure → `null` = unknown, never a join error;
  since M4.20 `ZoneAuth.loaded.world`; `null` restores with `discovery.restore {unknown: true}`, which pauses the
  scan so no discovery pays XP twice, and every autosave retries the load until it succeeds); the room
  stages them at `spawn` and queues `discovery.restore` (staged rows ∪ rows of the character whose
  insert is still pending or failed) from `player_entered`; `discoveries` goes out when that
  restore ran (fresh spawn) or right after `self` (takeover, reconnection); `travel_state` after
  every `self`, on `travel.started` and `travel.ended` (`reason`). `waystone_travel` →
  `travel.start {to}` (the `seq` stays in the room and is echoed in `travel_rejected`); sim codes
  `invalid_actor|invalid_payload|disabled` (and unknown codes) → `invalid`, `cooldown` adds
  `params.seconds = max(1, ceil(cooldownMs / 1000))`. `discovery.found` rows of one tick and
  character are inserted with one `add` (chained per character); `discovery_found` is sent after
  the insert settled (also after a failure: the discovery is real for the session; failed rows stay
  in memory and every autosave retries them until stored). `travel.cancel` is queued on takeover,
  combat-logout linger start and maintenance drain. A teleport needs no extra message (the owner
  snaps on the position jump like after `gm.teleported`). `DISCOVERY_STORE` (M4.20, pg in
  index.ts, one in-memory repository per `defineZoneRoom` outside production). Metrics
  (`metrics/world-metrics.ts`, `ServerMetrics.world`): `ronnage_discoveries_total{kind}`,
  `ronnage_waystone_travels_total{result arrived|interrupted|rejected}`,
  `ronnage_waystone_rejects_total{reason}`, `ronnage_respawn_points_total{point}`,
  `ronnage_mobs_dormant{zone}`, `ronnage_path_window_cells{zone}` (histogram),
  `ronnage_discovery_write_failures_total`; Grafana row „Svět a cestování (M6.2)“ (ids 68–73).
  Telemetry CLI: `heat --bbox x0,z0,x1,z1` (metres, cell
  centres, half-open; the grid already shows only the bounding box of the cells with samples).
- **Creatures (W2):** 29 normal + 9 rare/boss templates (`content/mobs/*.yaml`, ids of M6.2.md
  §8), one drop table each, gear tiers `glade_*` (req 8), `ridge_*` (req 12), `ashen_*` (req 16, 6
  items each), 9 regional materials, `strong_healing_draught` / `strong_mana_tonic` (req 8), mob
  skills `skill.venom_bite` (damage + dot) and `skill.shell_harden` (damage + self pdef buff). The
  bible ladder was tuned by an expected-value duel (tools/sim-runner `tempo.test.ts`: a warden
  with the previous gear tier beats every new normal mob of its level with ≥ 30 % HP in ≤ 30 s):
  hp 0.7 × 32·L^1.25, patk 5 + 2.4·L, pdef 3 + 2.4·L, xp 18·L^1.45 (tempo: 49.5 kills at level
  10, 98.5 at level 19). Rares drop gear in 50 % of kills, bosses always (normals 5 %).
- **sim-runner (W2):** scenario `world` (`tools/sim-runner/src/world-scenario.ts`, road graph in
  `world-routes.ts`; default 300 walkers, every 3rd starts at a waystone and travels between
  known stones; invariants `discovery_monotonic`, `travel_consistent`, `dormant_mob_idle`); the
  CLI prints tick p50/p99 for every scenario, RSS/heap and the A\* scratch size, and fails with
  `--max-tick-p99-ms <ms>` when p99 is above it. `speed_bounded` exempts `movement.teleported` and
  `gm.teleported`.
- **DB (migration `0012_m6_2_discovery.sql`):** `character_discovery (character_id FK cascade,
zone_id, kind waystone|landmark, ref_id ≤ 32, discovered_at, PK(character_id, zone_id, kind,
ref_id))`, insert-only, no data change. **Migration order:** it follows M4.10's
  `0011_m4_10_hotbar_items` (journal idx 12).
- **Client:** `render/atmosphere` (`Atmosphere`, shared uniforms, `timeOfDayAt`, `weatherAt`),
  `render/photo` (`?debug=photo&view=…`, `globalThis.__ronnagePhoto`), `ui/atlas`
  (`createWorldAtlas`), new `RenderQuality` fields. Client settings unchanged (`version` 6 of M4.9 +
  M4.10).
- **Render polish round 2 (M6.2.md §18.4, client only):** `atmosphere.yaml` `fog.haze_floor` and
  `fog.aerial_floor` (optional, additive in `AtmosphereVisualsSchema`; client defaults 0.07 and
  0); far-tree recipes `far_tree.leaf_color` / `bark_color` (sRGB, optional); new assets
  `asset.tree_{birch,twisted,dead}_{1,2}_far`, `asset.rock_{1,2,3}_far` referenced as
  `far_variants` in `world.yaml`. The client height model adds a rock relief on steep unwalkable
  ground (`TerrainHeights.fieldAt`; `rawFieldAt` = the bilinear field, `rockAt` = weight); heights
  stay non-authoritative (ADR 0039 addendum). Shared fog uniform `ronnageFogHorizon` (rgb horizon,
  w = aerial floor) for custom fogged shaders. Protocol, DB, map and settings unchanged.
- **Render polish round 3 (M6.2.md §18.5):** `atmosphere.yaml` `post.grade.split_tone` (optional
  0–1, additive in `AtmosphereVisualsSchema`; missing = 0). `AtmosphereUniforms` gains
  `uSkyZenith`, `uSkyHorizon`, `uSkyGlow` (Color, same space as `uFogColor`; members added only).
  Asset pipeline `far_tree` gains `sub_lobes` (0–4), `lobe_noise` (0–0.5), `top_light` (0–1) and
  `star` (0.3–1), all defaulting to the previous look. House `decor` may list a 5th (`barrel`) and
  6th (`crate`) model. `ScatterLayer.update(focusX, focusZ, cameraX?, cameraZ?, targetX?, targetZ?)`
  (the near circle follows the target). `farTerrainHeightAt` and `farMeshStride` are exported from
  `render/world/terrain-heights.ts` / `terrain-tiles.ts`. map-gen: two-octave biome warp, the map
  regenerated (biome borders only; the old valley window unchanged). Protocol, DB and settings
  unchanged.

## M4.11 contracts: HUD layout v2, settings tabs, character deletion (protocol v10 unchanged, content v11 unchanged, DB migration 0013, settings v6)

Spec [docs/milestones/M4.11.md](milestones/M4.11.md), decisions
[ADR 0042](adr/0042-character-deletion.md) (character deletion) and
[ADR 0043](adr/0043-hud-layout-settings-tabs.md) (HUD layout v2, settings tabs). Developed in
parallel with M6.2; the integrator renumbers the migration if M6.2 lands first.
`PROTOCOL_VERSION` stays **10** (deletion is HTTP only), `CONTENT_FORMAT_VERSION` stays **11**,
client settings stay **version 6**.

### HTTP (`packages/protocol/src/http.ts`, `apps/server/src/http/character-routes.ts`)

- `API_ROUTES.character = '/api/characters/:characterId'` (Express pattern), `characterPath(id)`
  builds the concrete URL (`encodeURIComponent`). Only `DELETE` is mounted (GET → 404).
- Body `DeleteCharacterRequestSchema = z.strictObject({ confirmName: RawField })` (≤
  `AUTH_LIMITS.rawFieldMaxLength`). `confirmNameMatches(typed, name)`:
  `typed.normalize('NFC').trim() === name.normalize('NFC')` (case and diacritics sensitive),
  shared by the client (enables the button) and the server (authority).
- Middleware order: `requireBearer` → `requireVerifiedEmail` (403) → per-account rate limit
  `deleteCharacterPerAccount {max: 10, windowS: 600}` (`HttpRateLimits`, scaled by
  `HTTP_RATE_LIMIT_SCALE`; every request counts, also wrong names; 429 `rate_limited
{retryAfterS}` + `Retry-After`) → `jsonBody` (400) → id not a UUID → 404 → schema (400) →
  `saveBarrier.waitFor(accountId, LEAVE_SAVE_WAIT_MS)` → `CharacterService.delete`.
- Answers: 204 (no body); 400 `invalid_request` | `character_confirm_mismatch`
  (`error.character_confirm_mismatch`); 401 `unauthorized`; 403 `email_not_verified`; 404
  `not_found` (non-UUID, unknown, another account's or already deleted: indistinguishable); 409
  `character_online` (`error.character_online`: the zone holds the character – playing, combat
  logout linger, waiting for a reconnect, despawn in flight); 500 `server_error`.
- **No `x-ronnage-csrf`:** Bearer-authenticated like `POST /api/characters` (the access token is
  only in client memory, never sent automatically); the header stays for the cookie endpoints.
- `GET /api/characters` keeps its shape and lists live characters only; `maxCharacters` unchanged.
- Log line `character deleted {accountId, characterId}` (no name, no e-mail).

### Server (`apps/server`)

- `CharacterRepository` (`characters/types.ts`): `listByAccount` / `findOwned` live only
  (`deleted_at IS NULL`); `create` counts **live** characters for the limit under the account row
  lock, `firstOfAccount` = the account had **no row at all, deleted included**; a unique violation
  on `character_name_key_live_uq` → `name_taken`. New `firstCharacterIdOfAccount(accountId)`
  (oldest row by `created_at`, `id`, deleted included; null if none) and `softDelete(accountId,
characterId, decide)`: one transaction, `SELECT … FOR UPDATE` on the account row, then on the live
  character row of that account (none → `not_found`, `decide` not called), `decide(record)` called
  synchronously (`'ok' | 'confirm_mismatch' | 'online'`), on `ok` `deleted_at = now(), updated_at
= now(), version = version + 1` and `DELETE FROM character_hotbar WHERE character_id = …`;
  `SoftDeleteResult = {ok: true, character} | {ok: false, reason: 'not_found' | 'confirm_mismatch'
| 'online'}`. Memory implementation: same rules (its hotbar store is separate and keeps stale
  rows harmlessly).
- `CharacterDeletionGate` (`characters/presence-gate.ts`, process-local like
  `CharacterSaveBarrier`): `attach(() => source | null)`, `isPresent(id)`,
  `tryBeginDelete(id) → finish(committed) | null` (null = present; otherwise marks "deleting",
  counted per id; `finish(true)` keeps a tombstone with the commit time, `finish(false)` clears),
  `isDeletedSince(id, readAtMs)` (deleting now, or deleted at or after `readAtMs` = when the join
  started reading the character, `ZoneAuth.profileReadAtMs`; a character that an operator restored
  in SQL, read live after its deletion, joins again without a server restart). `index.ts` creates one and passes it as
  `GameServerDeps.characterGate`; `defineZoneRoom` attaches `() => registry.room`; `createGameServer`
  hands it to the API (`ApiDeps.characterGate`, absent = a private gate with no source).
  `ZoneRoom.isCharacterPresent(id)` = `bindings.has(id) || pendingDespawns.get(id) > 0`.
- `CharacterService.delete(accountId, characterId, confirmName)`: inside `decide` →
  `confirmNameMatches` (else `confirm_mismatch`) → `gate.tryBeginDelete` (null → `online`); after
  the transaction `finish(result.ok)`, on a thrown error `finish(false)`. Result `{ok: true} |
{ok: false, error: 'not_found' | 'character_confirm_mismatch' | 'character_online', outcome}`.
- Telemetry (newcomer funnel stays per account): `character_created` only when `firstOfAccount`;
  zone steps (`first_kill`, `level_2`, `level_5`) only when the joining character is
  `firstCharacterIdOfAccount` (deleted included; a deleted first character means later characters
  of that account never count).
- Metric `ronnage_characters_deleted_total{result}` (`ServerMetrics.charactersDeleted`): `ok`,
  `invalid_request`, `confirm_mismatch`, `not_found`, `online`, `rate_limited`,
  `email_not_verified`, `error`; `ronnage_http_rate_limited_total{route="characters_delete"}`.
  Grafana: target „deleted {{result}}“ on panel 11 (character saves / created).
- CLIs: `InventoryCharacterRef.deletedAt: Date | null`; `inventory` and `moderation` resolve a
  name to the live character first, else the most recently deleted (`ORDER BY deleted_at IS NOT
NULL, deleted_at DESC`), a UUID finds any row; `inventory show|ledger|verify` print `(deleted
<ISO minute>)` after the name and JSON has `deletedAt`; `verify` without a character includes
  deleted characters; `moderation` labels a deleted target `<name> (deleted)`.

### DB (migration `0013_m4_11_character_delete.sql`)

`ALTER TABLE character ADD COLUMN deleted_at timestamptz` (null = live, no backfill), `DROP INDEX
character_name_key_uq`, `CREATE UNIQUE INDEX character_name_key_live_uq ON character (name_key)
WHERE deleted_at IS NULL`. Journal idx 13 after M6.2's `0012_m6_2_discovery` (idx 12, `when` 1797920190791),
`when` 1797948644060, `0013_snapshot.json` `prevId` = the 0012 (M6.2) snapshot id. Rollback (manual, only while
no two rows share a `name_key`): drop the partial index, recreate `character_name_key_uq`, drop the
column. Nothing is deleted: `item_instance`, `item_ledger`, `loot_claim`, `gm_audit`,
`player_report`, `account_sanction` and event history stay. The M4.11 tree carries main's
`0012_m6_2_discovery` (SQL, snapshot, journal entry, `characterDiscovery` in `schema.ts`) byte-identical,
so the merge only adds `0013`. Running a pre-M4.11 image against the migrated schema is not
supported (README "Před nasazením M4.9 + M4.10 + M4.11 + M4.12 + M6.2").

### Client (`apps/client`, settings v6)

- `ClientSettings.interface.showStatus: boolean` (default `true`); `SETTINGS_VERSION` stays 6: the
  store salvages field by field, a stored v6 record without the field loads with `true`.
- `ApiClient.deleteCharacter(accessToken, characterId, confirmName)` (`DELETE`, JSON body, no CSRF
  header, 204). Lobby: a trash button on the selected row („Smazat postavu <name>“,
  `data-testid=lobby-delete`, `ui.character_delete.row_action`; a sibling of the listbox placed over
  the row, also `Delete` on a focused option) acts on the selected character; dialog `delete-dialog` with `delete-confirm-input`,
  `delete-confirm` (disabled until `confirmNameMatches`), `delete-cancel`; success reloads the lobby
  with `ui.character_delete.done {name}`; a `not_found` answer reloads it too.
- HUD v2 (ADR 0043): `.hud__topleft` column (menu button, then the status box) at 12/12, token
  `--topleft-bottom` (184 px, the design said 170 px; 58 px with `data-status-box="off"`),
  minimap at `top: 8px; right: 8px` with the area name and buttons on a plinth under the ring;
  horizontal mirrored HP/MP gauges above the action bar (`gauge-hp`/`gauge-mp`, `role=meter`,
  `LOW_HP_PCT` 30 with a screen-edge `.low-hp-vignette`) with the level medallion between them;
  window buttons `nav.hud-menu` (`hud-menu-<id>`: inventory, character, skills, map; since M4.14 only
  character, skills, map; one row in a frame attached to the bar's right end, key badges, own tooltip `.hud-menu__tip` with the bound
  key, bag fill on the inventory button (M4.14: on the character button), `aria-pressed`); world labels under a HUD piece get
  `label--under-hud` (`WorldView.setLabelOccluders`, rectangles from `ui/hud-occluders.ts`);
  `WorldHud.setStatusBoxVisible` (hidden box stays a live region, menu button dot when not
  connected).
- Settings tabs (vertical `tablist`, `settings-tab-<id>` / `settings-panel-<id>`: graphics, audio,
  interface, controls, camera; roving tabindex, arrows/Home/End, last tab remembered for the page
  session, horizontal strip below 620 px). The separate Ovládání panel (`controls-panel.ts`) and
  its title/game menu items are gone; `openShellPanel(kind, context, variant, {tab?})`.
- i18n block before `ui.credits` (`ui.hud_menu.*`, `ui.status_box.*`, `ui.settings_tabs.label`,
  `ui.character_delete.*`, `error.character_online`, `error.character_confirm_mismatch`), required
  list `tools/content-build/src/lobby-hud-i18n-keys.ts`.

### Tools (M4.11)

- **E2E `delete`** (`tools/e2e/src/delete-scenario.ts`, in `game` and `all` before
  `admin`/`maintenance`): three characters + 409 at the fourth, wrong name and other case → 400
  `character_confirm_mismatch`, another account → 404, non-UUID → 404, no Bearer → 401, online →
  409 `character_online`, after the leave → 204, list without it, name reuse → 201 and the fourth
  slot full again, join with the deleted id → 4005, delete again → 404, delete all → empty list.

## M4.12 contracts: „Správa hry“ 2 – bug report inbox, in-game ban, player lookup (protocol v10 additions, content v11, no migration, settings v6)

Spec [docs/milestones/M4.12.md](milestones/M4.12.md) (§3 protocol, §5 content, §6 server, §7 client,
§8 E2E), decision [ADR 0045](adr/0045-admin-tools-ban-bug-inbox.md) (supersedes the "ban only from
the CLI" rule of ADR 0024 §3/§7 and ADR 0037 §5). Ships in the same release as M4.9 + M4.10.

### Protocol v10, additive (`packages/protocol/src/admin-tools.ts`, appended at the END of every list)

- **`PROTOCOL_VERSION` stays 10** (unreleased; production runs v9): only new `gm_command`
  variants, reject reasons, success keys and S→C messages. A v10 client built before M4.12 never
  sends them and ignores the new messages.
- New `gm_command` variants (Zod `strictObject`, built by `adminToolsGmCommandSchemas({name,
reason})` called once in `chat.ts` – admin-tools.ts imports nothing from chat.ts / bug-report.ts
  to avoid an import cycle; spread at the END of `GmCommandSchema` / `GM_COMMAND_NAMES` as
  `ADMIN_TOOLS_GM_COMMAND_SCHEMAS` / `ADMIN_TOOLS_GM_COMMAND_NAMES`; rate limit `gm_command` 2/s
  unchanged):
  - `{cmd: 'ban', target: CharacterNameRef, days: int 1..3650 | null (permanent), reason:
plainText 1..120 (REQUIRED)}`;
  - `{cmd: 'unban', target}`;
  - `{cmd: 'player_lookup', target}`;
  - `{cmd: 'bug_reports_list', status: 'new'|'seen'|'resolved'|'all', before?: uuid, limit: int
1..50}`;
  - `{cmd: 'bug_report_show', id: uuid}`;
  - `{cmd: 'bug_report_mark', id: uuid, status: 'new'|'seen'|'resolved'}`;
  - round 2 (M4.12 §16, at the END): `{cmd: 'announce_history'}`, `{cmd: 'maintenance_history'}`
    (strict, no fields).
- Changed semantics without a shape change: `mute` / `unmute` also reach an OFFLINE character (the
  server resolves the name in the DB when no live member has it); `kick`, `teleport_to`, `summon`,
  `give` stay online-only (`not_found`).
- Reject reasons (`ADMIN_TOOLS_GM_REJECT_REASONS`, in `GM_REJECT_REASONS`): `not_banned {name}`,
  `bug_report_not_found`, `bug_reports_disabled`; reused: `not_found {name}`, `self`, `protected
{name}`, `error`, `forbidden` (not audited). Success keys (`ADMIN_TOOLS_GM_SUCCESS_KEYS`):
  `ui.gm.result.banned {name, days}` (permanent: `ADMIN_GM_BAN_PERMANENT_KEY`
  `ui.gm.result.banned_permanent {name}` in `gm_result.i18nKey`), `…unbanned {name}`,
  `…player_found {name}`, `…bug_reports_listed {count}` (rows of the page), `…bug_report_shown
{ref}`, `…bug_report_marked {ref, status}`, round 2 `…announce_history {count}`,
  `…maintenance_history {count}` (entries sent); `maintenance_history` without a maintenance
  repository answers the M4.10 reason `maintenance_disabled` (audited).
- S→C (asking staff member only, sent right BEFORE its `gm_result ok`; `AdminToolsServerMessages`
  merged at the END of `ServerMessages`):
  - `gm_player {name, level, classId, accountRef (first 8 chars of the account id), role, online,
own, bannedUntil (null | 0 permanent | epoch ms), mutedUntil (null | 0 | epoch ms), sanctions:
GmSanctionEntry[] ≤ 10 newest first, deleted?: true (the name belongs to a soft-deleted character),
otherAccounts?: accountRef[] ≤ 5 (other accounts that hold or held the same name)}`, `GmSanctionEntry {kind mute|ban, createdAt, expiresAt,
revokedAt, by (gm:<name> | cli[:<op>]), reason}`;
  - `gm_bug_reports {status, before, reports: GmBugReportSummary[], hasMore, counts {new, seen,
resolved}}`, newest first (`created_at DESC, id DESC`, keyset after `before`; an unknown cursor
    = empty page, `hasMore: false`); `GmBugReportSummary {id, ref, createdAt, status, category |
null, characterName | null, characterDeleted?: true, accountRef, zoneId, clientVersion, preview (≤ 140 code points +
…), errorCount}`;
  - `gm_bug_report {report: GmBugReportDetail, counts}` (answer to `bug_report_show` and
    `bug_report_mark`); detail = summary without `preview` + `description, serverVersion,
statusChangedAt, position {x, z} | null, viewport {width, height} | null, userAgent | null,
errors: ClientErrorEntry[] ≤ 20`.
  - round 2: `gm_announcements {entries: GmAnnouncementEntry[] ≤ 8 newest first}`,
    `GmAnnouncementEntry {at (epoch ms), by (gm:<name> | cli[:<op>]), text}` = applied `announce`
    rows of `gm_audit` (`ModerationRepository.listAnnouncements(limit)`, `id DESC`, limit clamped
    1–50); `gm_maintenance_history {entries: GmMaintenanceEntry[] ≤ 6 newest first}`,
    `GmMaintenanceEntry {announcedAt, shutdownAt, reason (GmMaintenanceReason = MaintenanceReason)
| null, announcedBy, cancelledAt | null, cancelledBy | null, completedAt | null}` = P1.2
    `MaintenanceRepository.list(limit)` (`ZoneAdmin.maintenanceHistory`).
  - Never an e-mail, an IP or the full account id (`ADMIN_TOOLS_LIMITS = {maxBanDays 3650,
bugReportPageMax 50, bugReportPreviewCodePoints 140, maxSanctionEntries 10,
maxAnnouncementHistory 8, maxMaintenanceHistory 6}`).
- `ADMIN_QUIET_GM_COMMANDS = ['who', 'player_lookup', 'bug_reports_list', 'bug_report_show',
'announce_history', 'maintenance_history']`: the client chat does not echo their `gm_result` into
  the Systém tab (the panel shows it).

### Rules (server, `apps/server/src/rooms/zone-social.ts` / `zone-admin.ts`)

- Every command: sender role and ban re-read from the DB (`staffStatusOf`), non-staff →
  `forbidden` (not audited), `gm_audit` row BEFORE the effect (ban/unban/mute/unmute in the same
  transaction as the sanction), answer `gm_result`.
- Target resolution for `ban`, `unban`, `player_lookup` and offline `mute` / `unmute`:
  `findCharacterAccount(nameKey, now, accountRef?)` (target role read now, never the room cache): the
  live owner of the name first, otherwise the most recently deleted character (M4.11; the audit label
  is then `Name (deleted)`), like the moderation CLI, so deleting a character never dodges a
  sanction; unknown → `not_found {name}` (audited). A deleted name can belong to several accounts:
  `gm_player.otherAccounts` names the others and the optional `account` of `ban`, `unban`, `mute`,
  `unmute`, `player_lookup` picks exactly one (an online owner of the name with another account is
  then not touched; no such account → `not_found`).
- **Self rule** (account level): `ban`, `unban`, `mute`, `unmute` on the sender's own account (any of
  its characters) → `self`; `player_lookup` of the own account is allowed (`own: true`).
- **Rank rule**: target role ≥ sender role → `protected {name}` (gm → players only; admin → players
  and gm; nobody → admin). Ban and unban are allowed to **both gm and admin** (user decision).
- `ban`: one transaction like the CLI (`account_sanction` kind `ban`, `account.banned_until` only
  ever extended, permanent = `PERMANENT_BAN_UNTIL`, every refresh session revoked, audit), then every
  connection still joining whose moderation profile was read before the ban is refused with 4008
  (`ZoneSocial.bannedSince`, checked in `onJoin` and when the player entered) and every
  live member of the account (including a binding waiting for its reconnection) gets `error 4008`
  and is closed (no combat linger); a character in combat linger despawns when the linger ends and
  cannot rejoin (onAuth 4008). Login afterwards: `403 account_banned`. `unban` without an active ban
  → `not_banned`.
- Bug report inbox: `ZoneRoomDeps.bugReports?: BugReportRepository` (absent →
  `bug_reports_disabled`), repository methods `inbox({status?, before?, limit})` and `findById(id)`;
  `bug_report_mark` uses `setStatus(id, status, expectedVersion, now)` with one retry on a version
  race; opening a report never changes its status; gm and admin may read and mark.
- Audit `params` = payload without `cmd`: `ban {target, days, reason}`, `unban {target}`,
  `player_lookup {target}`, `bug_reports_list {status, before?, limit}`, `bug_report_mark {id,
status}`, `announce_history {}`, `maintenance_history {}`; target label `bug:<ref>` for the report
  commands. The two history commands are read-only, allowed to gm and admin, audited `ok` before the
  read (a failed read appends an `error` row).
- Metrics unchanged: `ronnage_gm_commands_total{cmd,result}` gets the new `cmd` values; in-game ban
  disconnects count in `ronnage_moderation_kicks_total{reason="ban"}`.

### Content (format stays 11)

Optional fields in the optional `moderation` part (`content/moderation.yaml`):
`gm.mute_presets_minutes` [15, 60, 1440, 10080] (strictly ascending, 1–6 entries, each 1..10080)
and `gm.ban_presets_days` [1, 3, 7, 30] (1–6 entries, each 1..3650). `adminCatalogOf` copies them
into `AdminCatalog.mutePresetsMinutes` / `banPresetsDays` (`__ADMIN_CATALOG__`; without the field
`[context_mute_minutes]` / `[]`). The server ignores them (the wire bounds decide). i18n blocks
`ui.admin.bugs.*`, `ui.admin.lookup.*`, `ui.admin.ban.*`, `ui.admin.duration.*` and the flat
`ui.gm.result.*` keys before `ui.credits` (required list
`tools/content-build/src/admin-tools-i18n-keys.ts`); `ui.admin.help_ban`, `ui.admin.help_audit`
and `ui.admin.action_mute_quick` removed. Round 2: optional `gm.maintenance_presets_minutes`
[5, 10, 30, 60] (strictly ascending, 1–6 entries, each 1..1440) → `AdminCatalog.maintenancePresetsMinutes`
(`[]` without the field); new i18n blocks `ui.admin.dialog|mute|tools|maintenance_form|history` and
`ui.gm.result.announce_history|maintenance_history`; the dead `ui.admin.lookup.summary|details|
history_*|by_*` keys were replaced by `ui.admin.history.*`.

### DB

No migration (0011–0013 are taken by M4.10, M6.2 and M4.11 after the merge; a future M4.12
migration takes the next free number): `account.role`, `account.banned_until`,
`account_sanction`, `session`, `gm_audit`, `bug_report` and `character` already exist. M4.11 deletes
characters softly, so a report of a deleted character keeps its `characterName` and carries
`characterDeleted: true`; `characterName: null` means only a report sent outside the world (or a row
removed by hand, `character_id … ON DELETE SET NULL`).

### Client (`apps/client/src/ui/admin/**`, `src/admin/**`, settings v6 unchanged)

Window ≈ 1502 × 939 px at 1920 × 1080 and 1178 × 648 px at 1280 × 720 (round 2: `width:
min(92vw, 80em)`, `height: min(90vh, 50em)`, font × 1.1), fixed height, only the tab body scrolls
(`scrollbar-gutter: stable`), no footer. Own button system `.admin-btn`
(secondary default, primary, caution (round 3, amber: „Sankce…“, mute and kick), danger (ban,
„Ukončit invazi“, maintenance cancel), compact; one height 2.25em; no shell `.button*` classes). Tabs
`ADMIN_TABS = ['players', 'bugs', 'announce', 'events', 'maintenance']`, badge = `counts.new`.
Player rows: actions right-aligned, „Dát předmět…“ last; mute / ban dialogs with presets, ban
reason required, unban confirmation; lookup card for offline characters. Bug inbox list/detail,
page size 25, filter chips with counts (also „Všechna“), explicit status buttons right-aligned in the
detail header. Round 2: every dialog leaves with „Zpět“ (`ui.admin.dialog.back`, `[data-cancel]`);
the ban confirm is the filled danger button (round 2 made every sanction confirm red; round 3
turned the mute and kick confirms amber `caution`), unban and give stay primary; the result line
(round 3: at the right end of the tab bar, before that in the header) clears on a tab change and after `ADMIN_RESULT_OK_MS` 6 s /
`ADMIN_RESULT_ERROR_MS` 12 s; the Oznámení / Údržba tabs ask their history once per opening
(and after a successful `announce` / `maintenance_*`); same-or-higher-role rows show „Chráněno
rolí“ instead of „Sankce…“.
Round 4 (`docs/milestones/M4.12.md` §18): a rebuilt list keeps the keyboard focus on the
successor of the focused node (`keepFocus`: bug rows `data-report`, detail `data-mark`, player
rows `data-name` + `data-action`, lookup card `data-action`; fallbacks selected/first row,
„Obnovit seznam“, name field) and never takes the focus from outside; a new room with the panel
open re-asks `who`, the first inbox page and the history of the tab on screen; read-only loads say
`ui.loading` („Načítám…“); tabs `aria-controls` ↔ panels `aria-labelledby`, Home/End in the tab
list (`tabAfterKey`).

### Tools (M4.12)

- **E2E `admin`** extended (`tools/e2e/src/admin-scenario.ts`, pure helpers in `admin.ts`:
  `bugReportsProblems`, `bugReportDetailProblems`, `playerProblems`, `noEmailProblems`,
  `parseSanctions` + `cliBanProblems`, `parseReportStatus`, `reportsCommand`, `adminBugReport`;
  tested in `admin.test.ts`): two more fresh accounts C (player, gets banned) and D (CLI `admin`,
  character created over HTTP, never joins). New steps while A is still `gm`: B posts a bug report
  (`POST /api/bug-report`, one client error with an e-mail-like string) and gets `forbidden` on
  `bug_reports_list`; A lists (`gm_bug_reports` with B's report, no `@`), shows (full detail,
  redacted error, user agent), marks `seen` (`gm_bug_report` + `ok {ref, status}`, CLI `reports show
<ref> --json` → `seen`), marks a random uuid → `bug_report_not_found`; `player_lookup C` (online,
  no sanctions); `ban C 1 day` → `ok {name, days: 1}`, C gets `error 4008` and closes, its join →
  4008, login → `403 account_banned`, CLI `moderation sanctions C --json` active ban by `gm:<A>`
  with the reason; `ban` D → `protected`, `ban` own name → `self`; offline `mute C 5` → `ok`,
  lookup → offline, banned, muted, 2 sanctions (mute, ban) by `gm:<A>`; `unmute` → `ok`; `unban C`
  → `ok`, again → `not_banned`; C logs in and joins again. Audit check adds every new command with
  its result, the CLI role of D and "nothing of B or C" (`AdminAuditExpectation.playerLabels`,
  `roleChanges`). Cleanup adds `moderation unban C` and role D `player`. `ZoneClient` records
  `gmPlayers`, `gmBugReportPages`, `gmBugReports`. Env: optional `RONNAGE_E2E_REPORTS_CMD` (default
  derived from `RONNAGE_E2E_MODERATION_CMD`: last word `moderation` → `reports`,
  `…/moderation.js` → `…/reports.js`, else the pnpm script).
- **Load test**: `gm_player`, `gm_bug_reports`, `gm_bug_report` are registered as ignored.

## M4.13 contracts: wounded mobs, more wildlife, wider HUD (protocol v10 unchanged, content v12, no migration, settings v6)

Spec [docs/milestones/M4.13.md](milestones/M4.13.md) (§10 results), decision
[ADR 0046](adr/0046-wounded-mobs.md). Status: done, waiting for the release.

- **`CONTENT_FORMAT_VERSION` 11 → 12:** new REQUIRED `balance.ai.chase {provoked_s 0–30,
max_leash_factor 1–3, evade_after_s 0–30, evade_level_gap ≥ 1}` (`AiChaseRulesSchema`); optional mob `ai.leash_reset: boolean` (strong mob:
  gives up at `leash_range`, heals to full, ignores hits until home; always true for `rank: rare`);
  mob `ai.flee.distance_m` at most 12 (was 40).
- Balance: `regen.mob_hp_pct_per_s` 0.1 → 0.05, `ai.chase {4, 1.5, 4, 3}`, `flee.distance_m` 8 everywhere.
- **`ai` (sim):** ordinary mobs never heal at once; they follow a live fight up to `leash_range ×
max_leash_factor`, take fright at most once per fight (`flee.distance_m`, then back to the last
  living attacker) and, on the way home, a hit, taunt or debuff within `leash_range` re-engages them.
  `resetsOnLeash(template)` is the only strong-mob rule. `combat` retries a failed approach once with
  the target's own position, so a scare never ends the player's auto-attack. No new event or error.
- **Evade:** an ordinary mob at least `evade_level_gap` levels above an enemy it could not strike for
  `evade_after_s` heals to full and ignores hits until home when the fight ends at the leash or because
  no way leads to that enemy (`combat.auto_attack_stopped.unreachable`, sim only, not on the wire).
  `ai` now depends on `progression` (`Level`).
- **Loot rights:** healed HP shrink every claim of `DamageTally` proportionally (`loot/tally.ts`), so the
  tally always sums to the HP that players' damage still leaves missing.
- **`content:check`, circle spawns** (`checkWorldRules`, `tools/content-build/src/maps/world-checks.ts`):
  centre walkable and reachable from the spawn point, ≥ 60 % of the circle walkable; a passive mob ≥ 4 m from
  a town and ≥ 10 m from a waystone or respawn point; an aggressive one ≥ 25 m from both and ≥ 80 m from
  Lipovec; at most 600 mobs per zone. `zone.greenhollow` has 565.
- **Client:** `render/waystone-labels.ts` (nameplate over a waystone, declutter ids −1 − index),
  `admin/item-picker-model.ts` + `ui/admin/item-picker.ts` (the item picker of „Dát předmět“, still
  `gm_command give`), layout tokens `--row-width`, `--chat-w`, `--chat-h` (docs/modules/client-hud.md).
- **Client, mouse through the HUD:** an element with `data-world-through` (`input/world-through.ts`, the
  chat's `.chat__list`) hands presses, right drags and the wheel on its empty area to the world while its
  content does not overflow. `label--under-hud` now hides a world label completely.
- i18n: `ui.waystone_label.*`, `ui.admin.picker.*`
  (`tools/content-build/src/play-comfort-i18n-keys.ts`), eleven new `mob.*.name`.
- Client storage unchanged (the larger chat has a fixed size).

## M4.14 contracts: character window, lobby screens, camera 10–90° (client only: protocol v10, content v12 of M4.13, no migration, settings v6)

Spec [docs/milestones/M4.14.md](milestones/M4.14.md), decision
[ADR 0047](adr/0047-character-window-camera-tilt.md). No message, HTTP route, DB column, content field
or settings field changes; the key actions `character`, `inventory` and `map` stay, so rebound keys and
the stored map fog keep working.

- **Character window** (`apps/client/src/ui/character-window/`, `createCharacterWindow`): non-modal HUD
  window `character-window` with stats, live figure and bag; replaces the stats panel (M4) and the
  inventory overlay (M5). `App.toggleCharacterWindow('character' | 'bag' | 'button')`,
  `closeCharacterWindow()`; `toggleStats`, `toggleInventory` and `bar-drag-bridge.ts` are gone. It sends
  the existing `item_equip`, `item_unequip`, `item_move`, `item_use`, `item_destroy` (one at a time) and
  `hotbar_set` through the bar; an item the class or level rules out is refused locally with the server's
  text (`error.inventory.wrong_class`, `error.inventory.level_too_low {level}`).
- **Esc order:** overlay → game menu → skill book → character window → target → menu.
- **`createCharacterPreview`** options `framing: 'lobby' | 'window'`, `maxFps`, `animate`,
  `onContext(available)` (WebGL context lost / restored); subject field `equipped` (`EquippedGear`);
  methods `setActive(boolean)` and `faceFront(now?)`. At most two WebGL contexts in the world.
- **Guide:** `TutorialHudOptions.panelOpen(panel)`: an `open_panel` step that starts with its panel open is
  done at once.
- **Camera:** `CameraRig` limits 10°/90°, up vector from yaw and pitch, `setGround` lifts, then pulls in,
  `setWalls` (`WorldScene.wallsOnRay`) does the same for buildings below 25° and rises in front of a wall
  right behind the character (`WALL_VIEW_M`).
- **Map key:** `WorldInputTarget.mapOpen()`; `WorldAtlasOptions.isMapKey`, `WorldAtlas.setMapKey`;
  `onForget` / `forgetFog` / `ui.nav.map_forget` removed.
- **Lobby:** `ui/lobby/select-view.ts`, `create-view.ts`; test ids `lobby-select`, `lobby-create`,
  `lobby-card`, `lobby-new`, `lobby-enter`, `lobby-create-{class,look,name,submit}`, `lobby-back`,
  `lobby-delete`.
- **i18n:** `ui.character_window.*`, `ui.lobby_card.*`, `ui.lobby_create.*`, required list
  `tools/content-build/src/character-lobby-i18n-keys.ts`.

## M4.15 contracts: long walks, staff super mode (protocol v10 additions, content v12 unchanged, no migration)

Spec [docs/milestones/M4.15.md](milestones/M4.15.md), decision
[ADR 0048](adr/0048-long-walks.md). Server and sim part; the client part is in the client module docs.

- **Protocol, additive** (`src/route.ts`, `src/super-mode.ts`): `path.route {x, z, remainingM}` (the points
  are one leg of a longer walk), `path.extended: true` (next leg under the same `seq`; without `route` the
  last one), `route_ended {seq, reason: combat | interrupted, i18nKey}` (owner only; the character finishes
  its leg). `gm_command super_mode {speed?, health?, oneHit?}`, `super_state {speed, health, oneHit,
speedFactor}` (staff, after every `self` and in the step of a change, before `steer_ack`), reject reasons
  `super_nothing`, `super_unavailable`. `move_rejected too_far` and `path.partial` no longer happen for a
  player's `move_to` with today's content.
- **Content (optional parts):** `balance.movement.route` (absent = the limits of M4.2) and
  `moderation.gm.super_speed_factor` (default 3). `content:check` (`route-rules.ts`): `direct_length_m` and
  `leg_min_m` ≤ `max_path_length_m`, `overlap_m` < `refill_min_m`, legs long enough at walk × run × super
  speed, `max_length_m` ≥ twice the diagonal of every zone.
- **Shared:** `SPEED_FACTOR_LIMITS` (0.1–6) and `composeSpeedMps` (`src/speed.ts`): sim and client multiply
  `((1 × effects) × gm) × locomotion`. `SPEED_FACTOR_RANGE` of the sim is gone.
- **Sim:** `spatial.routeGraph`; `movement`: `PlanMoveOptions.allowRoute` (own `move_to` only),
  `MovePath.route`, system `movement.route` (`update` 2), events `movement.extended`,
  `movement.route_ended`, `endRoute`, `prepareNavigation`; `vitals`: `setEndless`, `setOneHit`, `lethalHit`;
  `gm`: system command `gm.super`, component `gm.super`, event `gm.super_changed`; `gm` now depends on
  `vitals`.
- **Walk without an owner:** a takeover and the start of a combat-logout linger queue `movement.stop`
  (`endOwnWalk`; not while casting); a reconnection keeps the walk, the page still knows its `seq`.
- **Server:** `rooms/zone-super.ts` (`ZoneSuper`); audit command `super_mode` (params = resulting state,
  automatic switch-off with `by: left | role_lost`). `prepareNavigation` runs in `onCreate`.
- **Metrics:** `ronnage_path_searches_total{result}` gains `route` (a click that started a long walk) and
  `leg` (a next leg, no click). New: `ronnage_route_search_duration_ms{zone}`,
  `ronnage_path_search_tick_ms{zone}` (all searches of one tick), `ronnage_route_length_m{zone}`,
  `ronnage_routes_ended_total{reason}`, `ronnage_super_mode_active{switch: speed|health|one_hit}`,
  `ronnage_super_kills_total`.
- **Tools:** `sim:run -- --scenario walkers --far`, `--scenario steer --super-factor 3`, invariant
  `route_state_valid`; `loadtest -- --far` (fails on `busy`, `too_far`, `detour`, `unreachable`, an
  `interrupted` route and a stop before the destination; prints tick p95 and search time per tick p95).

## M6 contracts: people, dialogue, shops (protocol v11, content v13, DB migration 0014, settings v6)

Specification: `docs/milestones/M6.md` (section „Step 0 result“ first), windows `docs/milestones/M6-UI.md`. Protocol v11 is the only bump of M6, M6.1 and M6.3.

### Protocol v11 (`packages/protocol/src/npc.ts`, one spread at the END of each list)

- C→S (rate/s): `npc_interact {npcId, seq?}` 3, `npc_choose {npcId, node, option}` 4, `npc_close {}` 2, `shop_buy {npcId, itemId, qty ≤ 99, total}` 4,
  `shop_sell {npcId, lines: [{instanceId, qty}] ≤ 40, total}` 3, `shop_buyback {npcId, entryId}` 3. The three `shop_*` also draw from `INVENTORY_MUTATION_RATE_LIMIT`.
  The never used v10 placeholders `shop_buy` / `shop_sell` are gone.
- S→C (owner only): `npc_dialogue {npcId, node, textKey, options: [{id, kind goto|shop|end, textKey}]}`, `npc_closed {npcId, reason}` (`NPC_CLOSE_REASONS`), `npc_rejected {npcId, reason, i18nKey, seq?}` (`NPC_REJECT_REASONS`),
  `shop_open {npcId, shopId, nameKey, offers, buyback}`, `shop_buyback_list {npcId, entries}`, `shop_rejected {action, reason, i18nKey, params? {missing}}` (`SHOP_REJECT_REASONS`; `too_fast` = the ledger budget of the account for taking back is empty, ADR 0027, addendum).
  A committed trade is an `inventory_delta` with reason `shop_buy`, `shop_sell` or `shop_buyback`; `INVENTORY_REASONS` also has `quest_reward` (M6.1).
- **Join option `contentHash`** (optional, 16 hex digits): SHA-256 of the bytes of `content.bundle.json`, first 16 digits. The client bakes it in (`__CONTENT_HASH__`) and always sends it; the build also emits
  `/content-hash.txt`. The server compares it right after the options (`ZoneRoomDeps.contentHash`, `enforceContentHash` = production): a difference is 4001 `outdated_client` (metric
  `ronnage_join_rejected_content_total`), outside production only a log line. Both images must be built from one commit.
- **State positions** span 0–2048 m (`STATE_POSITION_MAX_M` = `MAX_ZONE_EXTENT_M`).

### Content (format 12 → 13)

- Collections `npcs`, `dialogues` and rewritten `shops` (`packages/content-schema/src/npcs.ts`); zone `npcs: [{npc, x, z, face}]`; required `balance.npc` and `balance.shop`; 21 more `ITEM_ICONS`; required sound `coins`,
  optional `OPTIONAL_SFX_IDS` (M6.1); optional clips `NPC_CLIPS`. Prices: `buyUnitPrice`, `sellUnitPrice` (`shop-prices.ts`, use them through `@ronnage/shared` `shop.ts`); `ItemCatalogEntry.sellPrice`.
- `npcGuideOf(bundle)` → Vite define `__NPC_GUIDE__` (client `npc/npc-guide.ts`). content-build: `checkNpcs` (`tools/content-build/src/npcs.ts`), place rules `maps/npc-places.ts` (a person within 40 m of every
  `town` and waystone), keys `npc-i18n-keys.ts`. `tools/sim-runner/src/economy.ts`: `goldPerLevel(content, level)` and the price bands (`economy.test.ts`).

### Sim (`packages/sim/src/modules/{npc,shop}`, last in the module order)

- `npc`: commands `npc.interact|choose|close` (player), `npc.cancel {entity}` (trusted); events `npc.dialogue`, `npc.talked`, `npc.option_chosen`, `npc.shop_opened`, `npc.closed`, `npc.approach_failed`; queries `npcSessionOf`,
  `npcAt`, `dialogueViewOf`, `tradeStateOf`, `isTradingWith`; `registerDialogueFacts(world, provider)`. Systems `npc.approach` (update 22), `npc.leash` (update 23).
- `shop`: commands `shop.buy|sell|buyback`; events `shop.rejected` (the only source of `shop_rejected`), `shop.buyback_changed`; queries `shopOffersOf`, `buybackOf`. System `shop.sweep` (post_update 30).
- `inventory`: `InventoryMutation.shop {kind, shopId, lines?, entryId?}`, `registerDeferrable(world, handlers)`, `deferBehindBackground(ctx, command)`, `planGrantOn(content, draft, grants)`. `loot`: event `loot.kill_shares`.
- `@ronnage/shared`: `shop.ts` (prices, `sellTotal`, `buyTotal`, `isJunk`), `dialogue.ts` (`DialogueFacts`, `conditionHolds`, `startNodeOf`, `visibleOptions`).
- Test content for sim, server and tools: `withTestPeople(content, zoneId)` of `@ronnage/sim/testing`.

### Server and DB

- Migration `0014_m6_shop`: only the check `item_ledger_reason_ck` with the four new reasons. `source_ref` of a trade = the NPC id; a buy-back claims `buyback:<room instance>:<entryId>` in `loot_claim`.
- `ZoneInventory.runExclusive(characterId, task)`: a task between the queued transactions of a character (M6.1). Never from inside another task of the same character: it would wait for itself.
- `rooms/zone-npc.ts` (`ZoneNpc`): sim events → the six S→C messages; `shop.rejected` is the only source of `shop_rejected`; `shop_buyback_list` goes out at the end of the step, after the `inventory_delta`
  (`handleTickReport` must run after `sim.step()`). Trusted `npc.cancel` on reconnection, takeover, combat linger and drain. A drain sends no `npc_closed` (the client gets 4010 and closes its windows itself).
- `InventoryAdminRepository.ledger(…, reason?)` and `.economy(since)` (Drizzle and memory).
- Metrics (`metrics/npc-metrics.ts`, `ServerMetrics.npc`): `ronnage_npc_dialogues_total{npc}`, `ronnage_shop_trades_total{shop,action,result}`, `ronnage_shop_items_total{action,type}`; ids that are not in the content count as
  `unknown`. Also `ronnage_join_rejected_content_total`. Grafana row „Obchod (M6)“ (panels 80–87).

### Tools

- sim-runner scenario `shop` (`shop-scenario.ts`, invariants `shop-invariants.ts`: `buyback_once`, `session_in_range` and the ledger ones; exit 1 when nobody traded).
- E2E `shop` (`tools/e2e/src/shop-scenario.ts`, in `game` and `all` right before `maintenance`); E2E `verify` step 11 joins with the value of `/content-hash.txt` and expects 4001 with another one
  (skipped only under Vite dev; a missing or malformed file fails). `entrypoint` checks that nginx serves the file with `no-cache`.
- Load test `--shop <share>` (`tools/loadtest/src/shop.ts`).

### Client (`apps/client/src/npc/contracts.ts`, frozen)

- `NpcLayer`, `NpcMark`, pick ids −1000 − index (since M4.20 `PICK_IDS.person` in `render/pick-ids.ts`), `DialogueExtension`, `DialogueHost`, `DialogueRow`, `NeededItems` with the empty defaults of M6; `npcPortraitUrl(npcId)` (`npc/portraits.ts`, asset `asset.portrait_<name>`).
- World (`render/npcs.ts`, `render/npc-world.ts` `attachNpcWorld`): left and right click, the plate and the key `pickup` all end in `NpcController.talk(npcId)` (`personOf`, `atHand`, since M4.20 asked by `features/npc`); pick ids never reach the server. `NpcGuideLook` also has
  `legs` and `wear` (optional in `NpcLookSchema`, the format stays 13). `loadingNear` holds the loading screen of M4.15 for bodies and workplaces within 60 m.
- Windows (`ui/npc` `createNpcWindows`, shared parts `ui/ledger`): `NpcController` (view, walk, `otherIntent`, `reset`), `ShopNet` (one request at a time, ends with the delta of its own reason, 8 s without an answer),
  `MutationBudget` (one mirror of `INVENTORY_MUTATION_RATE_LIMIT` for bag and trade). Hooks of M6.1: the token `QUESTS_IN_TALK` (`{extension, needed}`); wired by `features/npc/feature.ts` since M4.20.

## M6.1 contracts: quests and daily contracts (protocol v11 and content v13 unchanged, DB migration 0015, settings v6)

Specification: `docs/milestones/M6.1.md` (section „Step 0 result“ first). Additive: four C→S and five S→C messages, an optional bundle part, two tables.

- **Protocol** (`packages/protocol/src/quests.ts`): C→S `quest_accept {npcId, questId}` 3/s, `quest_turn_in {npcId, questId, choice?}` 2/s (also from `INVENTORY_MUTATION_RATE_LIMIT`), `quest_abandon {questId}` 2/s, `quest_use {objectId}` 2/s;
  `questId` = `quest.*` or `contract.*`. S→C (owner only) `quest_log`, `quest_update`, `quest_completed`, `quest_rejected` (`QUEST_REJECT_REASONS`, keys `error.quest_*`), `quest_use_state`. The server never sends marks: the client computes them.
- **Content** (`packages/content-schema/src/quests.ts`): optional `bundle.quests {rules, chapters, quests, boards, objects}` from `content/quests/rules.yaml` and every other file of the folder in name order. Text keys follow from the ids
  (`questTextKey`, `objectiveTextKey`, `questSayKey`, `chapterNameKey`). `QUEST_CONTENT_LIMITS` = wire `QUEST_LIMITS` (test in `tools/content-build`). Client catalog `questCatalogOf` → `virtual:ronnage-quests`; the hint to point at is `hintToward(hints, from)`. An optional `near {x, z}` of a `kill`
  objective names the ground its words mean, that one comes first; a person with `route` or `when` has one hint with `npc`.
- **Catalog files:** content-build merges `content/i18n/<locale>.yaml` with every `<locale>.<part>.yaml` (`cs.quests.yaml`); a key in two files is an error. `DialogueCondition` has `quest_done` and `quest_active`.
- **Shared** (`packages/shared/src/quests.ts`): `questAvailability`, `contractsOfDay`, `contractAvailability`, `questTaskOf`, `objectiveState`, `isReady`, `rewardChoice`, `nextMainQuest`, `followUpOf`, `npcMark`; one answer for sim and client.
- **Sim** (`packages/sim/src/modules/quests`): `QUESTS_COMMANDS`, `QUESTS_ERRORS` (= protocol reasons), `QUESTS_SYSTEMS`, components `QuestLog`, `QuestUse`, `PendingTurnIn`, queries `questLogOf`, `questWhoOf`, `questDayOf`, `questUseStateOf`,
  `isUsingQuestObject`; `InventoryMutation.quest {questId, period, xp, sp}` with the reason `quest_reward`.
- **Database** (`0015_m6_1_quests`): `character_quest` (running) and `character_quest_done` (primary key character, quest, period; `xp_applied`). Three writers, all lock the `character` row first: `QuestRepository.saveActive` the running rows,
  `InventoryRepository.apply` with `quest` the done row, `CharacterRepository.saveState` with `questXp` the XP marks. Save trigger `quest`. `ZoneInventory.isBusy(characterId)`.
- **Room** (`rooms/zone-quests.ts`): `quest_log` after every `self`, after a restore and on a new contract day; `quest_completed` always after its `inventory_delta`, except XP paid by a restore (`currency: 0`, no items); a hand-in that ends `failed` for a database error closes the log and reads it and the bag again; `available: false` while a returning character is read again. **Every character save goes through
  `ZoneRoom.save`** with the marks of `questXpOf` (`rooms/quest-xp-marks.ts`), otherwise XP is paid twice after a restart. Memory repositories of characters, inventory and quests share one `MemoryQuestStore` in tests. Stored ids that left the content are logged once.
- **Server config:** `QUEST_DAILY_RETENTION_DAYS` (30, 2–365; `.env.example`, compose): housekeeping deletes paid contract rows, kind `quest_contract`; quests and unpaid rows never.
- **Operator CLI** `quests` (`dist/quests.js`): `show <character> [--json]`, `abandon <character> <quest.id> [--operator NAME]` (refused in the game, audited as `quest_abandon`). Exit codes as in `inventory`.
- **Metrics** (`metrics/quest-metrics.ts`): `ronnage_quests_accepted_total`, `_completed_total`, `_abandoned_total` and `ronnage_quest_xp_total` by `category` (`main|side|contract|unknown`), `ronnage_quest_rejected_total{action,reason}`,
  `ronnage_main_quest_total{quest}`, `ronnage_quest_xp_repaid_total`, `ronnage_quest_store_errors_total{op}`. Grafana row „Úkoly (M6.1)“ (panels 90–96).
- **Tools:** sim-runner scenario `quests` (invariants `quest_log_valid`, `quest_use_still`, `quest_turn_in_bounded`, `quest_paid_once`; exit 1 when fewer than 90 % finish chapter 1); E2E `quest` (in `game` and `all` right before `maintenance`; CLIs `quests`, `inventory`,
  `moderation`; `RONNAGE_E2E_QUESTS_CMD`, default derived from the inventory command); load test `--quests <share>`.
- **Client** (`docs/modules/client-quests.md`): interfaces between windows and world in `apps/client/src/quests/contracts.ts` (`QuestStore`, `QuestWorld`, `AttachQuestWorld`, `AtlasThumbnail`); quest object pick ids −500 − n (`PICK_IDS.questObject`)
  (`questWorld.refOfPickId`). `createQuestsUi` (`ui/quests`) and `attachQuestWorld` (`render/quest-world.ts`) are the two entry points of `app.ts`. `DialogueHost.closePage(say?)`, `DialogueHost.refresh()` and `DialogueExtension.attach?()`
  extend the hooks of M6. Key action `quest_journal` (`KeyJ`, only when free; settings stay v6), storage `ronnage.quests.v1.<characterId>`. `NavHud.showOnMap(point)` and `NavHud.atlasThumbnail()`; a click on a map goes through `mapWalkPoint`
  (`npc/map-walk.ts`): beside a person or anything solid instead of into it. Optional sounds `quest_accept|progress|complete|chapter`.

## M6.3 contracts: the coast, the town kit and the port (protocol v11, content v13, no migration, settings v6)

Spec: [milestones/M6.3.md](milestones/M6.3.md); file ownership and the interfaces between the writers are in its
§16. Stage 1 = zone growth, generator, terrain, sea, town kit, light and photo views; stage 2 (people, shops, quests, mobs) in §17.

- **Protocol v11** (`STATE_POSITION_MAX_M` 1024 → 2048, `MAX_ZONE_EXTENT_M` likewise): one shared bump
  with M6 (`contentHash`, `quest_reward`, shop messages; see its contracts above) and M6.1.
- **Content schema:** `GROUND_TYPES` += `field`, `salt`; `BIOMES` += `harbor_vale`, `salt_flats`, `crow_cliffs`;
  `PROP_MODELS` += 32 town models (`town_house` … `rubble`); `PROP_STYLES`, `PROP_STYLES_OF`,
  `OPTIONAL_PROP_STYLES_OF`, `propStylesOf`, `MapProp.style?`, `MapProp.storeys?`; audio `port?` in `music` and
  `ambient` (`OPTIONAL_LOCATION_CONTEXTS`). Optional or appended, so it needs no format of its own. Art review:
  `PROP_STYLES` += `boat_upturned`, `fish`, `nets`, `ropes`, `trough`, `pigeons`, `cat`, `handcart`,
  `pennants`, `cargo`, `firewood`, `buoys`, `ship_timber`, `boat_buoys`, `inn_table`, `notice_board`,
  `barrel_stack`, `timber_stack` (rows in `PROP_STYLES_OF` and
  `OPTIONAL_PROP_STYLES_OF`); atmosphere `moods.<biome>.day?`, `.night?` and `.sunset?` (`BiomeMoodSchema`); client
  `Atmosphere.setFireflyMask`.
- **content-build:** `content/i18n/cs.<area>.yaml` files merge into `cs.yaml` (a key in two files is an error);
  region pattern of mob areas derived from `BIOMES`; `MAX_ZONE_MOBS` 760; rule 9
  (`AGGRESSIVE_CIRCLE_ROAD_CLEARANCE_M` 18).
- **map-gen:** `Canvas(rows)`; `GeneratedMap.north` (frozen block), `.canvas` (whole zone), `.south`
  (`SouthResult`: `field`, `props`, `scatter`, `problems`); `extendSouth` is the only entry to the coast.
- **Client:** `render/town/{types,town-models}.ts` (`TownContext`, `TownSector`, `TownPart`, `isTownProp`),
  `createTownLayer`, `createTownLife`, `registerTownAnimation`, `render/world/sea.ts` (`zoneOpenings`,
  `createSea`), `createMountainRing(…, openings)`, `PHOTO_ZONE_SIZE_M` and 15 photo views.
- **Shared:** `crops.ts` (furlongs of the fields) and `SCATTER_CLEARINGS` in `scatter.ts` (rectangles where nothing
  grows): read by the generator and by the client, so a change needs a new map.
- **People:** `content:check` refuses the town `kotvin` and its waystone without a person within 40 m (`NPC_COVERAGE_M`).
  `npc.mayor_ctirad` covers both.
- **Content of the port (stage 2):** thirteen people, six shops `shop.port_*`, `content/quests/coast.yaml` (six side quests, board
  `kotvin`, objects `sea_lantern` and `beacon_lens`), six mobs in the areas `harbor_vale_1`–`_4` and five circles, `item.vale_hide`,
  `item.smoked_fish`; `ITEM_ICONS` += `fish`. Places must equal `SOUTH_NPC_POINTS`, `SOUTH_QUEST_POINTS`, `SOUTH_MOB_AREAS`
  and `SOUTH_SPAWN_CIRCLES` of `tools/map-gen` (`south-people.test.ts`). Every text of `cs.coast.yaml` needs an owner and none may
  name land of release R2 (`coast.test.ts`).

## Desktop app contracts (ADR 0054; protocol, content format, settings and database unchanged)

- **Packages:** `RonnAge-<x.y.z>-mac-arm64.dmg`, `-mac-x64.dmg`, `-win-x64-setup.exe`; `x.y.z` = `version` of `desktop/package.json`, tag `desktop-v<x.y.z>`. A version is built once and only from a commit in `main` (`release.js unpublished <image>` fails for an existing image and for an unclear answer of the registry).
- **`latest.json`** (writer `desktop/scripts/release.js`, reader `apps/client/src/desktop/release.ts`, shared example `desktop/test/latest.example.json`): `{version, date: YYYY-MM-DD, packages: {"mac-arm64"|"mac-x64"|"win-x64": {file, size, sha256}}}`, at most 4 kB. New fields may be added; the client ignores them. An invalid file = no offer.
- **HTTP** (client nginx → service `downloads:8080`, GET and HEAD only): `/download/<package>` (attachment, ranges, immutable; 3 at once per address, 12 in all, 3 MB/s each, else 429), `/download/latest.json` and `/download/SHA256SUMS` (`no-cache`), everything else and everything without the service 404 `no-store`. `/download` and `/download/` → 302 `/#download`.
- **Client:** `clientSystem({userAgent, maxTouchPoints})` → `shell {version}` (User-Agent `RonnAge/<x.y.z>`, development build `RonnAgeDev/…`) | `browser {system: mac|win}` | `other`; `desktopOffer(release, client)` → `download` | `update` | null; `desktopNoteKey(release, client)` = text for `/#download` where no panel can open (`other` keeps the address, others get `/`). `AppDeps.desktopClient` absent = no offer. Texts `ui.desktop.*` in `content/i18n/cs.desktop.yaml`.
- **Compose:** service and profile `downloads`, network `ronnage_downloads` (internal, client + downloads), `RONNAGE_DOWNLOADS_TAG` (production), `RONNAGE_DOWNLOADS_FILES` (local build, named build context `files`). Compose interpolates inactive services too, so the variable must never be required with `:?`.
- **Tests:** `desktop/test/release.test.js` (`npm test` in `desktop/`, also a step of CI), E2E `entrypoint` step 7 (`tools/e2e/src/downloads.ts`; passes with and without the service).

## M4.16 contracts: keys, skills from afar, settings in the account, monitor, rewards by level (protocol v11 and content v13 unchanged, DB migration 0016, settings v7)

Spec [docs/milestones/M4.16.md](milestones/M4.16.md), decisions ADR 0055 (keys), ADR 0056 (account settings),
addenda of 2026-12-23 to ADR 0031, 0032 and 0033. The client part is in the client module docs.

- **Protocol, additive:** S→C `skill_approach {approach: {skillId, targetId, seq} | null}` (owner; sent before the
  `path` with the same `seq`, `null` when the walk is over in any way, repeated after `self` of a reconnection;
  a takeover ends the walk). A refusal on the way is the known `skill_rejected` with that `seq`; seated =
  `out_of_range` with `SIT_STAND_FIRST_I18N_KEY`. S→C `server_perf {tickMs, tickMaxMs, budgetMs, players, mobs}`
  every `SERVER_PERF_INTERVAL_MS` (2 s) to connections with the role gm or admin only. Bug report:
  `context.performance` (≤ 1200 characters, redacted), `gm_bug_report.report.performance?`.
- **HTTP** (`src/account-settings.ts`, Bearer, no e-mail gate): `GET /api/settings` → `{sections: [{section,
characterId?, format, ageMs, data}]}`; `PUT /api/settings {sections: 1–16 × {section, characterId?, format, ageMs,
data}}` → what is stored now for each (a character that is not a living one of the account is left out). Account
  sections `controls`, `camera`, `view`, `chat`, since 2026-12-24 also `audio` (`{<channel>: {volume, muted}}`, 512 B)
  and `display` (`{uiScale, monitor}`, 256 B), which older clients skip; character sections `tutorial`, `tracking`, `pins`, `fog`,
  since 2026-12-29 also `thumb` (`{v, by: {<skill behind the first button of the answer, or empty>: [id | null × 3]}}`, 1 kB); byte
  limits per section in the two constants, body 24 kB. 400 `invalid_request` also for `\u0000` and lone surrogates
  (PostgreSQL refuses them in `jsonb`), 429 over 30 per minute per account and method (scaled by
  `HTTP_RATE_LIMIT_SCALE`). `ageMs` is the age by the device's own clock.
- **Three skills under the thumb** (2026-12-29, no new version of anything): optional `ClassSchema.thumb` (three lists of own skills, best one first, checked by `checkSkills`) and in `SkillCatalog` the
  optional `thumb` (the same by class) and `foes` (`[pdef, mdef]` of an ordinary creature by level, for the words of the tooltips).
- **Which change wins** (`account-settings/rules.ts`): higher `format`, then the later change; `fog` = union
  (`mergeFogData`). A union over the 12 kB of the section is not computed and what is stored stays (three zones of
  1024 × 1536 m are the first that do not fit: raise the limit before the third big zone). **A client must not
  resend in a loop when the answer holds less than it sent.**
- **DB 0016** `account_setting` (one row per account, character or null, section; `NULLS NOT DISTINCT`),
  `bug_report.performance`, and one backfill: characters without a stored bar get the bar they have seen so far.
  `softDelete` of a character deletes its settings in the same transaction. Repositories
  `createAccountSettingsRepository`, `createMemoryAccountSettingsRepository(characters, store)`; the memory
  character repository takes the same `store`.
- **Default bar:** attack, then the class skills (server `defaultHotbar`, client, E2E).
- **Sim:** `combat`: `planApproach` (shared chase planning), event `combat.target_selected`; `skills`: component
  `SkillApproach`, system `skills.approach` (`update` 12), `skillApproachOf`, `UseSkillOptions.approach`, events
  `skills.approach_started` / `approach_ended {end: used | cancelled | refused, error?}`, error `held`. `loot`, `npc`,
  `travel` and `quests` end their own walk or channel on `skills.approach_started`.
- **Content (optional parts):** `balance.skills.approach_max_s` (absent = refused at once as in M7);
  `events.invasions[]`: `reward.by_level {xp_share, min_xp, sp_per_xp, gold[max_level]}`, `reward.threshold_cap`,
  `reward.items[].levels {min?, max?}`, `contribution.first_hit_points`, `contribution.support_points`. Amounts =
  `eventRewardFor` (`@ronnage/shared`). While a run with `threshold_cap` goes on, `event_progress.eligible` is true
  only from the cap up.
- **Metrics:** `ronnage_skill_approaches_total{end}`, `ronnage_account_settings_total{method: get|put, result:
ok|invalid_request|rate_limited|error}`; `ronnage_http_rate_limited_total{route: account_settings}`,
  `ronnage_stand_first_refusals_total{intent: skill}`; `ronnage_skill_uses_total{result: ok}` also counts a walk that
  started, its late refusal counts again under its reason.
- **Tools:** E2E `settings` (in `game`), `raid` (alone, about 3 minutes), `skills` starts its first blow from afar;
  invariant `skill_approach_valid`; `loadtest --skills` bots use skills from afar (`approaches` in the summary);
  `event-economy.test.ts` holds the bands of the rewards.

## M4.17 contracts: walkable old land, maps for looking, staff travel (protocol v11 additions, content v13 unchanged, no migration, settings v6)

Spec `docs/milestones/M4.17.md`, ADRs 0060–0063.

- **Protocol (additive):** `gm_command {cmd: 'travel', zoneId, waystone}` (`packages/protocol/src/gm-travel.ts`), errors
  `travel_unknown`, `travel_unavailable`, `travel_dead`; `gm_result ok` carries `params.name` = `waystone.<id>.name`. Role and ban from
  the DB, audit row before the effect, every refusal after the role check is audited.
- **Sim:** trusted command `travel.jump {entity, to}` (actor null) of module `travel`: ends the own channel, cast, auto-attack, path,
  steering and sitting, lands on the ring of an ordinary trip (`landingAt`), reads and sets no cooldown. `TeleportReason` += `jump`; `npc`,
  `loot` and `quests` end their pending business on `movement.teleported`. `rest` exports `standUp`.
- **Client maps:** `MapRights {walk, jump}` (`admin/map-rights.ts`) from `chat_status` and `super_state`, handed on by `NavHud.setMapRights` and
  `WorldAtlas.setRights`; `atlasClickAction(click, zone, rights)` with the kinds `select` and `jump`; `App.moveFromMap` refuses without `walk`.
- **Fog:** `NavModel.fog` / `fogVersion` = the own steps, stored; `NavModel.shownFog` / `shownVersion` = drawn, with the regions of the known stones
  (`ui/nav/known-regions.ts`). Whatever stores or syncs the fog reads the first pair only.
- **Dialogue:** `DIALOGUE_GROUPS` (`story`, `side`, `contracts`, `shop`, `ask`, since M6.5 `chest`) and `group` of every row (`npc/contracts.ts`). M4.20: shown as tabs
  (`TAB_OF_GROUP`, `talkView` in `npc/dialogue-model.ts`); a `DialogueRow` says with `place` (`hand_in`, `take`, `running`, `locked`) whether it can be pressed. The wire is
  the same.
- **Scatter (`@ronnage/shared`):** `GROVE_FILL` 0.24, `SCATTER_THIN` (= `WORLD_MOB_AREAS` + 4 m, keep 0.45), `SCATTER_THIN_CIRCLES` (= round spawns of the
  zone north of z 1024, test), `nearMobs`, `standDensity` (stands of the two dark woods, never within 12 m of mobs), `SCATTER_DENSE`. It shapes
  collision: a change needs a new map, and server and client from one commit. `craterCrack` / `CRATER` (`crater.ts`): the cracks of Popelný kotel
  for the map and the shader. `volcanoLook` / `VOLCANO_LOOK` (`volcano.ts`): old lava, veins and the lava heart of the volcano around it for the shader and the atlas, never for the map;
  its shape is the last step of the heights and `HeightResult.walked` is the land before it, which alone decides what is open.
- **Map generator:** `slope-rule.ts` for the whole zone, `waters.ts` as the last step of the heights, no thickets, `ember` walkable (content rule
  relaxed). `NORTH_SHA256` changes in the same step as the map.
- **Client heights:** `TerrainHeights.water` holds a level on ford cells too, `soft` is the shared mask of the waterline (`shore-soft.ts`);
  `covered` / `waterGround` (`under-decks.ts`) = water that runs on under bridges and piers; `surfaceAt` stays on the deck.
  `buildFordArrays`, `submergedFords` and `shoreField` are gone, `createWorldWaterMaterial` has no `ford` option.
- **Content:** area `alder_camp`, waystone and respawn point `olsiny`, `npc.trader_salomena`, texts `cs.land.yaml`; every biome of the zone has a waystone
  (test). `startZoneId` and `checkWorldIds`: one start zone, ids of areas, stones and respawn points unique in the whole world; a join of a
  character that stands in another existing zone is refused with 4500.

## M4.19 contracts: bots of the server, load test, hall of fame (protocol v11 and content v13 unchanged, DB migration 0017)

Spec [docs/milestones/M4.19.md](milestones/M4.19.md), decisions ADR 0064 (bots), ADR 0065 (hall of fame).

- **Identity:** `account.kind: player | bot`; a bot has `password_hash = '!'` and `bot-<uuid>@bots.invalid` (check
  `account_bot_ck`). `AccessTokenService.issueBot(accountId, ttlS)` adds the claim `bot`; `requireBearer` refuses it, the zone room
  requires it for a `bot` account and refuses it for a `player`. `JoinModerationProfile.kind`, `AccountRecord.kind`.
- **Internal API** (`@ronnage/protocol/bots-service`, not in the package index): `POST /internal/bots/v1/sync` and `/session` on
  `BOTS_API_HOST:BOTS_API_PORT` with `BOTS_SERVICE_TOKEN`; the server exists without it.
- **GM commands** (`src/bots.ts`): `bots_watch`, `bots_reports` (gm, admin, quiet), `bots_life` (`count` = most characters in the game, people and bots), `bots_load_start`, `bots_stop`, `bots_reset` (admin; every bot becomes a new character);
  S→C `gm_bots` (every 2 s to who watches; `moving {to: in | out, etaMs} | null` = the life fills or empties), `people`, `kept` = places held for people who just left, `resetting`; `gm_bots_reports` (the last one only). Refusals `BOTS_GM_REJECT_REASONS`.
- **Additive on the wire:** `PlayerState.bot` (last field), `gm_who.bots` and rows with `bot: true` (`total` = players),
  `server_perf.{cpuPct, rssMb, bots}`, `social_result` reason `bot`; `playerCount` and `ronnage_ccu` are without bots. `state.characterCount` (added 24 December, last field) counts everybody and is what the status panel shows.
- **Join:** result `bot_refused` (4009) when the plan does not want the bot; at most `BOTS_LIMITS.maxBots` 50.
- **Sim:** `presence.spawn.bot` → `Player.bot`, `isBot(world, entity)`; `events` gives bots no points; `loot`: a player with any share owns the drop before every bot.
- **Content (optional part):** `bots` (content/bots.yaml: `timezone`, `roster {seed, names?}`, `life`, `load {steps, settle_s, gather_radius_m, guard}`).
- **DB 0017:** `account.kind`, `bot_profile` (slot 0–49), `bot_control` (one row; `life_count` = most characters in the game), `bot_load_run` (one open, 10 kept).
- **HTTP:** `GET /api/hall-of-fame?character=<uuid>` (Bearer, verified e-mail, 20 per minute and account), `src/hall-of-fame.ts`.
- **Service:** `apps/bots`, image `…-bots` from the same commit, compose profile `bots`, networks `ronnage_bots` (server) and
  `ronnage_bots_entry` (client). `@ronnage/loadtest/kit` = shared behaviours. Names and looks: `bot-identity.ts` of `@ronnage/shared`.
- **Server:** `BotsDirector.mayStay(characterId)` (5 minutes to leave after the clock or a lower number, never after a stop);
  `InventoryAdminRepository.economy` counts players only, `bots {in, out} | null` = money of the bots; `moderation role` refuses a bot.
- **Metrics:** `ronnage_bots_online`, `ronnage_bots_wanted`, `ronnage_bots_mode{mode}`, `ronnage_bots_api_requests_total{route, result}`,
  `ronnage_bots_load_runs_total{outcome}`.
- **Tools:** E2E `fame` (in `game`), `bots` (alone, about 6 minutes, compose profile `bots`).
- **With M4.18:** `BotConfig.leaveRare`, `BotConfig.hazardsFor`, `hurtingGroundOf`, `StepOff` in the kit: only `apps/bots` sets them, `pnpm loadtest`
  keeps its behaviour. Bots read the content without the quests of rare hunts (`withoutRareHunts`).
- **Client:** `disposeClone` also frees the bone textures of the skeletons of a clone.

## M6.4 contracts: the coast in its full width, hills instead of a rim (protocol v11, content v13 unchanged, no migration, settings v7)

Spec `docs/milestones/M6.4.md`, ADRs 0080 and 0081.

- **Protocol, server, schema:** nothing new. `packages/content-schema` changed one comment.
- **Sim:** `Brain.others` (internal to `ai`, at most five, newest first): when the enemy of a mob dies or leaves, the mob turns to the first other attacker it can get at of the last `chase.provoked_s`
  instead of going home; so a strong mob does not heal because one of a group fell. `ai` listens to `vitals.died`: the fallen player is forgotten at once.
- **Content rules:** `MAX_ZONE_MOBS` 1 490 (`world-checks.ts`; whoever wants more measures the tick again). Regions `salt_flats` and `crow_cliffs` have a stone
  each, texts in `cs.west.yaml` and `cs.east.yaml`, quests in `coast_west.yaml` and `coast_east.yaml`. New spawns stand at the end of `spawns`.
- **Map generator:** `SOUTH_SLICES` is gone. `paintWest`, `dressWest` (`west.ts`, `west-tides.ts`, data `west-layout.ts`) and `paintEast`, `dressEast`
  (`east.ts`, `east-layout.ts`); `BORDER_HILLS` and `borderHillAdd(x, z, seed)` for both halves; `PASS_ROADS` split at z 1024 into `ROADS` and `SOUTH_ROADS`.
  `settleDecks(canvas, props)` runs after the last road of the north; `Ctx.built` = cells no later paving opens. `GeneratedMap.valleyProps`.
- **Border of the regions:** `coastRegionAt`, `landBiomeAt`, `coastGroundAt` (`join-land.ts`) for both halves; groups of creatures at the border stand in its `HOMES`.
- **Shared data that must agree:** `WEST_SPAWN_CIRCLES`, `EAST_SPAWN_CIRCLES`, `*_MOB_AREAS` = spawns of the zone YAML (`south-people.test.ts`); `WRECK_HULL` =
  `wreckHull()` of the client; quest points, stones and respawn points of the layouts = YAML.
- **Scatter (`@ronnage/shared`):** `scatter-west.ts`, `scatter-east.ts`, types in `scatter-types.ts`: read by the generator and the client.
- **Client:** vertex attribute `terrainRegion` (shares of Slaniska, Vraní útesy, whole coast) on near tiles and far mesh; `standFloor` (soft look of `standDensity`, `standNoise` of `@ronnage/shared`); `region-ground.ts` (colours and shader of the two regions), `town/{shipwreck,salt-works,basalt}.ts`; `isBasaltStone` = the stones of Vraní kruh only.
- **Tools:** E2E `town` step 8 (`town-coast.ts`), `world` step 4b; bots `--spread` over twelve regions; `sim-runner` `coast-regions`, `coast-fights` (`party.ts`: fights
  of one to three players in the real simulation).

## Players on the atlas of staff (ADR 0062 addendum; protocol v11 addition, content v13, database and settings v7 unchanged)

- **Protocol (`src/staff-map.ts`):** GM command `map_watch {on}` (gm, admin; quiet: `STAFF_MAP_QUIET_GM_COMMANDS`), refusal `map_unavailable`, success key
  `ui.gm.result.map_watch`. S→C `gm_map {zoneId, entries: [{id, name, level, x, z, dead?, bot?}]}` to who watches only: at once and every
  `STAFF_MAP_INTERVAL_MS` (2 s), whole metres, at most `STAFF_MAP_LIMITS.maxEntries` (250, real players first), without the receiver. Nothing for players.
- **Audit:** one row per opening, written before the first list; `on: false` writes none and counts at once.
- **Server:** `rooms/zone-staff-map.ts`; `SocialStaffMap` of `ZoneSocialHost`. A watcher that left, came back over a new connection or lost the role is dropped.
- **Client:** `admin/staff-map.ts` (`StaffMap`), `MapRights.characters`, `WorldAtlas.setCharacters`, settings `interface.showMapBots` (additive, per device, default on).

## M4.20 contracts: hosts of features on both sides (nothing on the wire: protocol v11, content v13, database and settings v7 unchanged)

Spec `docs/milestones/M4.20.md`, ADR 0082, how to add a feature: `docs/modules/host.md` (server, both sides together), `docs/modules/client-host.md` (client).
`resolveFeatures` (order: `after`, then id), `ServiceToken` and `TokenMap` are shared (`@ronnage/shared`, `features.ts`).

### Server

- **Feature** = `apps/server/src/features/<id>/feature.ts`, `defineServerFeature({id, after?, stores?, commands?, load?, room})`, registered in `features/index.ts`.
  Today `inventory` → `events` → `world` → `npc` → `quests` → `hazards`; the adapters stay in `rooms/zone-<id>.ts`.
- **Host** (`rooms/host/`): `RoomHost` with 14 hooks (`RoomFeature`), `RoomContext`, tokens (`INVENTORY`, `EVENTS_RUNNER`,
  `PROGRESS_SAVES`, `STORES`, `EVENTS_SETTINGS`), `loadJoin`, `rehearse`. It imports no feature. A feature that throws at run time is logged and the others go on.
- **`ZoneRoomDeps`** (extends `ZoneFeatureDeps`, `rooms/zone-features.ts`) += `stores?: TokenMap` (`EVENT_STORE`, `DISCOVERY_STORE`, `QUEST_STORE`; the names `events`, `discoveries`, `quests` stay
  for fixtures, the same store twice is an error) and `requireStores?` (production: a missing store ends the start). `ZoneAuth.discoveries` and `.quests` → `ZoneAuth.loaded` (by feature id, `null` = failed).
- **Messages:** each of the 34 has one owner. `MESSAGE_COMMANDS` = commands of the room + `commands` of the features, `ROOM_MESSAGES` = those of the room.
- **Start:** `defineZoneRoom` throws when a feature fails, a store is missing or a message has no or two owners.
- **End:** maintenance and shutdown wait for the same writes (`ZoneRoom.writesSettled`), so 4010 also comes after the history of the events and the audit of the super mode.

### Client

- **Feature** = `apps/client/src/features/<id>/feature.ts`, `defineClientFeature({id, after?, create(ctx)})`, registered in `features/index.ts`; tokens and types for others in
  `public.ts`. Today `events`, `npc` (talk and shop), `fame`, `hazards`, `travel`; `App.enterWorld` still wires `quests`, `skills`, `character`, `map` in the same shape.
- **Host** (`host/`): `WorldHost`, one per visit of the world. `ClientFeaturePart` = `messages` (`on(parse, handle)`, one reader each), `hears` (`path`, `combat_events`, `died`,
  `inventory_delta`, passed on by the core), `windows`, `escape`, `picks`, `keys` and the hooks `otherIntent`, `selfReady`, `roomChanged`, `zoneChanged`, `died`, `selfChanged`,
  `levelChanged`, `frame`, `dispose`. `ZoneConnection` takes `routes` instead of a callback per message.
- **Own intents:** `OwnIntents.start(kind, send)` owns `seq`; what each of the 12 kinds ends is `INTENT_RULES`.
- **Windows:** `opened`/`closed` of a `WindowPart`; two of the group `large` are never open together. A new element that hides names of the world has `data-hud-solid`.
- **3D world:** `WorldView.addLayer(create)`, `removeLayer(layer)`, `WorldLayer` (`render/world-layer.ts`). Ids below zero only from `PICK_IDS` (`render/pick-ids.ts`), never on the wire.
- **Tokens:** of the core `BAG`, `PEOPLE`, `MAP`, `VEIL`, `STAFF_COMMANDS`, `DROPS`, `CLASS_COLORS`, `FIRST_STEPS`, `QUEST_GUIDE`, `QUESTS_IN_TALK`; of features `NPC_TALK`, `OPEN_SHOP`, `TRAVEL`,
  `EVENTS`, `BURNS`.

### Tools

- **Golden lists** `__golden__/`, **traces** `apps/server/test/__traces__/` (84 scenes) and `apps/client/src/testing/__traces__/` (25 files), `LINE_RATCHET` (`tools/eslint-config`),
  `node tools/coupling/count.mjs <base>`.

## Small release before M4.20 (no migration, protocol, content and settings versions unchanged)

- **HTTP (additive):** `CharacterSummarySchema.lastPlayedAt?` = ISO time of the last save of the zone (`character.updated_at`, absent while it
  equals `created_at`: never played); `CharacterRecord.lastPlayedAt: Date | null` in both repositories. The lobby opens with the latest one.
  Entering saves nothing, so a character still in the zone (also one waiting for a reconnection) counts at least from its join:
  `CharacterPresenceSource.enteredAtMs(id)` (`ZoneRoom`, asked through `CharacterDeletionGate`), used by `CharacterService.list`.
- **Client:** the status box shows the level beside the name (`ui.status_box.level {level}`, `ProgressHud.level`, hidden until the first
  `progress`); `MAX_TRACKED` 7 (section `tracking` stays format 1 and fits its 1024 bytes with the longest ids; an older client keeps the first
  four); `interface.showLocation`, `MapRights.coordinates` and the keys `ui.location.*` are gone, a stored record with the switch loads without it;
  `GameMenuOptions.logout` is gone (signing out only from the title and verify screens, `openLogoutDialog`); „Nahlásit chybu“ reads „Zpětná vazba“,
  every key (`ui.bug_report.*`, `ui.admin.bugs.*`), route and table keeps its name.

## M6.5 contracts: chests, visible armour, people on the road, voices (protocol v11, content v13 and settings v7 unchanged, DB migration 0018)

Names, meaning and state in [M6.5](milestones/M6.5.md) §3. All four parts are written and in use.

**Chests** ([ADR 0083](adr/0083-chests.md), [chest.md](modules/chest.md), [client-chest.md](modules/client-chest.md)):

- **Wire:** a move ends with `inventory_delta`, then `chest_delta {mine: true}`, or with one `chest_rejected`. After a lost answer: `chest_rejected`, the full `inventory`, `chest_open`. `chest_rejected.action` has the value
  `open` too (`failed` = the chests could not be read, no `chest_open` comes). A `chest_sort` with nothing to do is answered with `chest_open`; one may also come unasked (another character of the account).
- **DB:** migration `0018_m6_5_chests` (`item_chest`, `item_instance.chest_id`, `item_ledger.chest_id`). Every sum over the ledger of a character needs `chest_id IS NULL`.
- **Sim:** module `chest` without a system; `chest.load_requested` must always be answered with the trusted `chest.loaded` (`chests: null` = failed).
- **Metrics:** `ronnage_chest_opens_total`, `ronnage_chest_rejected_total{reason}`, `ronnage_chest_items_moved_total{chest,direction}`; the transactions are in `ronnage_inventory_tx_total{reason="chest_*"}`. No money flow.
- **Client:** layer `chests`, `chestPlace(keeper)` of `render/npc-kits.ts`, icon `chest`, window classes `.shop-window.chest-window` (`data-testid="chest-window"`).
- **Tools:** `sim:run -- --scenario chest`, E2E `chest` (in `game` and `all` after `shop`; two characters of one account, needs the moderation and the inventory CLI and `RONNAGE_E2E_DATABASE_URL`).

**Visible armour** ([ADR 0084](adr/0084-visible-armour.md), [client-armour.md](modules/client-armour.md)):

- **State:** `PlayerState.worn` (last field, `t.string().default('')`) = `encodeWorn` of head, chest, legs, hands, feet; '' = nothing. In the first state of every entity, then once per change. Written only by the server feature
  `worn` (`features/worn/zone-worn.ts`) from the inventory of the sim at `presence.player_entered` and `inventory.equipment_changed` (also after a reload of the bag).
- **Build of the bodies** ([client-figure.md](modules/client-figure.md)): optional `content/visuals/figure.yaml` → `ContentBundle.visuals.figure {bodies: Record<body option, BodyFigure>}` (no new format version), client only. `AssetRegistry.fit?(body)`
  gives its map and rest poses; `piecesFor(model, body, fit?)` makes the pieces in it.
- **C→S `set_look {hideHead}`** (2/s): after every `self` and on a change (client feature `look`, ≤ 1.5/s, the last one wins). With `hideHead` the head of `worn` is empty for everybody. Lives with the entity: kept over a dropped connection,
  a takeover and the combat linger, gone with the entity. No database, no sim command.
- **HTTP:** `CharacterSummary.gear? {weapon, offhand, worn}` in `GET /api/characters` (not in the answer of `POST`). One read `InventoryRepository.equippedOf(characterIds)` (both implementations; a character with nothing on its body has no entry).
  Never played and no entry = the equipment of the starter kit it is going to get. A failed read = no `gear` and a line in the log.
- **Client:** `PlayerSnapshot.worn?` (absent = the server does not say), `ownCharacterOf(summary, hideHead)` for the lobby and inside `preloadFirstEntry(settings, character)` and `prefetchWorldWhenIdle(settings, character)`, `CharacterPreviewSubject.worn?`, `figureSubject(source, tryOn?)`,
  `WorldView.setOwnHeadHidden`.

Shared names:

- **Protocol** (new files `chest.ts`, `worn.ts`, `look.ts`, `walkers.ts`): C→S `chest_put`, `chest_take`, `chest_move`, `chest_sort`, `set_look`; S→C `chest_open`, `chest_delta`, `chest_rejected`, `walkers`, `walker_state`. Added:
  `npc_interact.open?`, option kind `chest`, `npc_rejected walking_on`, `npc_closed walked_on`, inventory reasons `chest_put|chest_take|chest_move`, `PlayerStateView.worn?`, `CharacterSummary.gear?`.
- **Shared:** `walks.ts` (`walkPoseAt`, `walkerTimeOf`, `walkerPoseAt`, `stayLeftMs`, `catchUp`, `companionPoseAt`, `walkLengthM`), `chest.ts` (types, `chestSlotKey`), `DialogueFacts.atStop`.
- **Sim:** `CHEST_COMMANDS`, `CHEST_ERRORS`, events `chest.load_requested|opened|changed|rejected`. Module `npc`: `npc.chest_opened {entity, npcId, first}`, `keepsChestsFor`, `chestStateOf` (only while `balance.chest.enabled`);
  who walks: `placeOf`, `walkerPoseOf`, `walkersOf`, `worldMsOf`, system `npc.walk` (`update` 24), command `npc.world_clock {epochMs}`, event `npc.walker_changed {npcId}`.
- **Content (optional):** `npc.chest`, `zone.npcs[].route`, `DialogueCondition.at_stop`, roles `guard`, `traveller`, `balance.chest`, `balance.npc.walk`, bundle parts `walks` and `voices` (`content/voices.yaml`), guide `NpcGuideEntry.chest?`, `walk?`.
- **Client:** `interface.hideHead`, `audio.voice` (sections `view` and `audio` format 2), `PICK_IDS.chest`, `DragPayload.fromChest?`, `NpcView`, `DIALOGUE_GROUPS` and `TALK_TABS` + `chest` (key 4, only at a keeper).
- **Client host:** `WorldContext.clock`, tokens `WORLD_CLOCK` (core) and `WALKERS` (feature `walkers`: `placeOf(npcId)` → `{x, z, heading, moving, to}`), `NPC_TALK` + `talk`, `registerView`, `showView`, `viewRefused`, `close` with `NpcViewPart`, `WorldView.setWorldClock`.

- **People who walk (P2–P5):** S→C `walkers {worldMs, list}` after every `self` and to everybody after a jump of the clock, `walker_state {worldMs, npcId, delayMs, heldAtMs}` to the zone, at most one a second and
  person. Content: `npc.carter_kveta` (`shop.kveta_bags`), `courier_bohous`, `salter_vilem`, `gatherer_tonka`, `patrol_slavek`, `quest.letter_without_address`, texts `route.<name>` and `npc_text.<name>.road`. E2E: `shop` step 8c. Details: [walkers.md](modules/walkers.md).

## R2.1 contracts, base of the server half (protocol v11 additions, content v13 optional parts, DB migration 0019, settings v8)

Spec [docs/milestones/R2.md](milestones/R2.md); §1 there says what is only a schema so far.

- **Protocol (additive, `fights.ts`):** S→C `ground_mark`, `ground_mark_end` (feature `fights`), `shield_state` (feature `fights`); `combat_events[].absorbed?`, `.mark?: true`; `effects[].stagger?`;
  `CAST_INTERRUPT_REASONS` + `interrupted`; `SKILL_PROTOCOL_LIMITS.maxHotbarSlots` 12 → **20**: `hotbar_set.slot` 0–19, `hotbar.slots` 20 entries, also without a question when new skills came.
- **Content (optional):** `skill.ground`, `skill.interruptible`, `damage.area`, effects `interrupt`, `shield`, `cleanse`, `dash`, `balance.marks`, `balance.skills.stagger_immune_s`, `balance.skills.strong_root_factor`;
  six skills (`shield_knock`, `sweep`, `firm_stance`, `hush_rune`, `snare_rune`, `rune_shield`), texts `cs.fights.yaml`, `SKILL_ICONS` + 6.
  `balance.skills.hotbar_slots` **20** (`HOTBAR_PAGE_SLOTS` 10, `HOTBAR_SLOT_BOUNDS` 2–20). Skills of a class behind the fifth stand by level.
- **Shared:** `defaultBar(skills, slots, known?)`, `FIRST_SKILLS` 5; `ground-marks.ts`: `insideMark`, `wayOut`, `worstWayOutM`, `fairWarnMs`, `walkBeforeHitM`, `PlacedMark`.
- **Sim ([marks.md](modules/marks.md)):** module `marks` right behind `hazards`, `skills` depends on it. Marks and patches are entities with `Position` and `InZone`: `GroundMark`,
  `HazardPatch`. Events `marks.ended`, `hazards.patch_ended`, `skills.hit.mark?`; `SKILLS_ERRORS.no_way_out` (creatures only); `Casting.mark?`; `attackAfterCast`;
  `hazards`: `addPatch`, `endPatches`, `hurtingGroundIn`, `isShelteredFromMarks`, `HazardShelter.fights?`. Systems `marks.watch` and `marks.patches`, `update` 16. Invariant `mark_still`.
- **Sim, step A2 ([skills.md](modules/skills.md)):** `skills`: `SKILLS_ERRORS.staggered`, `.too_close` (both `invalid` on the wire), system `skills.traps` (`update` 16); `effects`: `cleanse`, `isStaggered`,
  `EffectSpec.stagger?`, `.immune?`, `StaggerGuard`; `vitals`: `Shield`, `setShield`, `shieldOf`, `soakOf`, `isFoughtOver`, event `vitals.shield_changed`, system `vitals.shield` (`post_update` −11); `movement`:
  `dash`, `isDashing`, `straightReach`, `MovePath.dash?`; `marks`: `GroundMark.armsMs?`, `sprungTraps`, `endTraps`, result `over`. `absorbed?` in `vitals.damaged`, `combat.attack_resolved`, `skills.hit`, `effects.ticked`,
  `hazards.burned`: their `dmg` / `amount` is what reached the health. `vitals.damaged` can come with `amount` 0. Shared: `shieldAmount`. Invariants `shield_non_negative`, `stagger_bounded`.
- **Step A3 ([R2.md §2.1–2.3](milestones/R2.md)):** content: `stone_rain`, `ground_stomp`, `stone_ring`, `foreman_sweep`, `ash_furrow`, `ash_pillar`, `storm_charge` of six creatures (texts `cs.fights.yaml`). Sim: component
  `StepAside`, system `skills.step_aside` (`update` 17); `marks.marksAround`, `combat.isInReach` exported. Wire: nothing new, `auto_attack {target}` also comes by itself after a step out of a mark.
  Tools: `DuelOptions.dodge`, `PartyFight.dodge`, `dodge.ts`, `nextButton`.
- **content:check:** a creature may cast a skill with `ground` or `interruptible`; the warning ≥ `fairWarnMs`; no slowing of players by creatures; root and mark never in one
  creature; `ground` needs `balance.marks` and `balance.hazards`; `ground.leaves` never for a class; a trap never for a creature; `dash` not for a class before R2.2, along a mark only on a `line`.
- **Bots:** `StepOff(ground, grid, random)`, `onMark`, `onMarkEnd` in the kit; a `Bot` without `hazardsFor` minds no marks.
- **DB:** migration `0019_r2_hotbar_pages`: `character_hotbar_slot_ck` < 20, `character.skills_offered smallint not null default 5`. `HotbarRepository.load` → `{rows, offered}`,
  `save(characterId, slots, offered)`; the transaction locks `character` first and never touches its `version`.
- **Server:** feature `fights` (`features/fights/zone-marks.ts`), feature `bar` (token `HOTBAR_STORE`, out of `ZoneRoom.ts`), hooks `idle` and `ownerState` of the host ([host.md](modules/host.md)).
- **Client until its half comes:** one page (`hotbarSlotsOf` cuts to `HOTBAR_PAGE_SLOTS`), feature `fights` drops the three messages.

## R2.2 contracts (protocol v11 additions, content v13 optional parts, no migration)

Spec and owners: [R2.md §10–§15](milestones/R2.md). Laid before the lanes, the shipped content uses none of it.

- **Protocol (additive):** S→C `blinked {entity, skillId, from, to}`, `ground_mark.pulses? {left, everyMs, nextInMs}`; `SKILL_REJECT_REASONS` + `too_close`, `not_yet`.
- **Content (optional):** effect `blink`; `damage.jump`, `area` of `buff` and `hot`; `skill.only_if`; `ground.{pulses, every_s, max_targets}`; mob `appearance.person` with model
  `person`, `ai.pack_call.band`, `ai.wander_m`, `ai.skill_gap_s`; `voices.calls`; `VOICE_GREETINGS` + `quest`, `ember`, `again2`, `VOICE_CALLS`; new ids in `SKILL_ICONS`, `ITEM_ICONS`, `QUEST_OBJECT_MODELS`.
- **What people say to somebody who walks past (after R2.4, additive, no version):** `voices.passing` (`VoicePassingRulesSchema`), `VOICE_PASSING` `pass1`–`pass3` (`voicePassingOf`), `VoiceCatalog.passing`;
  29 December 2026, lines for a moment: `VOICE_OCCASIONS` `event_won`, `event_lost`, `rain`, `fog`, `evening` (in this order), `passing.evening {from, to}`, `passing.when` (text key → `event {id, aftermath}` or
  `{id, outcome, for_s}`, `quest_done`, `quest_open`), `VOICE_GREETINGS` + `home`; no new message, the client knows all of it.
  `again2` left `VOICE_GREETINGS`, nobody used it. Client: feature `passing`, `NpcLayer.say` / `maySay`, `NameplateRef.slide.speaks`, `GameAudio.speaking`, `Windows.largeOpen`,
  `interface.passingWords` (settings stay v8, account section `view` format 3).
- **Words of a fight that have their moment (29 December 2026, additive, no version, client only):** `VOICE_CALLS` + `lost`, `won`, `doused`, `come`; `VOICE_MOMENTS`; `voices.calls.moments? {radius_m, chance, pause_s, show_s}`;
  `person.calls` + `lost`, `won`, `doused`; `MobTenant.calls` + `phases`, `end`, `used` (quest object → word). Client tokens `EVENT_WORK.doused`, `SEEN.used`. Content-build: `AWAITED_VOICES`.
- **Client:** `RenderCatalog.people` (`mobPeopleOf`), `VoiceCatalog.calls`, `SkillCatalogEntry.onlyIf`, `FIGHTS.blinked(cb)`.
- **Content-build:** `mob-people.ts` (what a person wears, bands), shouts in `voices.ts`, catalog `cs.ashfolk.yaml` with `ashfolk-i18n-keys.ts`; a class may have a `dash`.

## R2.3 contracts: chains of events (protocol v11 additions, content v13 optional part, DB migration 0020, settings v8)

Spec, names and owners: [R2.md §16–§22](milestones/R2.md), rules [events.md](modules/events.md#řetěz-r23), decision [ADR 0089](adr/0089-event-chains.md).
Without a chain in the content nothing of this is read, stored, sent or drawn.

- **Protocol (additive, `events.ts`, `event-chains.ts`):** `EVENT_KINDS` + `chain`; `event_state` + `step?`, `need?`, `done?`, `out?` (indices of the fires that are out), `threat? {count, need, remainingMs?}`, and `wave`, `waves`
  also for a `defend` step; `event_reward.partial?: true` (a lost step); `gm_command event_stop {eventId?}`; new S→C `event_aftermath {id, aftermath | null, nameKey?, remainingMs?}` to the whole zone, when it begins and ends
  and after every `self` while it lasts. `EVENT_LIMITS.maxPoints` 8, `maxStepIdLength` 32. No new C→S message: a fire is put out by `quest_use {objectId}`, answered by `quest_use_state` and `quest_rejected`.
  `system_msg` carries the `notice_key` of a step or an aftermath, without parameters. A client that comes back to its seat also gets the ends it may have missed (`ended`, `aftermath: null`).
- **Content (optional, `event-chains.ts`, `event-parts.ts`, `event-guide.ts`):** `events.chains[]` (steps `douse`, `hunt`, `defend`, `aftermaths`, `presence`, `scale`, `failure_share`, `resume`), `CHAIN_LIMITS` (`maxSteps` 8, `maxAftermaths` 4,
  `maxPoints` 8, `maxAlive` 12); objective `{kind: event, event, step?, outcome: any | success}` (contracts and side quests only); dialogue condition `event {id, step? | aftermath?}`; `chainOf`, `chainOfObject`, `eventNameKeyOf`,
  `eventGuideOf` → client define `__EVENT_GUIDE__`; `AdminCatalog.chains`. Shipped: `event.foreign_fire`, `event.fire_drill`, `mob.raid_{stoker,brander,shieldbearer,master}`, `item.turquoise_ember`, board `ignac_board`
  (7 boards, 36 contracts). Texts `cs.foreign-fire.yaml`, `cs.event-chain.yaml` (`event-chain-i18n-keys.ts`). Checks in content-build `event-chains.ts`, shared with the invasions `event-reward.ts`.
- **Sim (`events`):** slots `invasion` and `chain` (`EventSlot`), both may run at once. System commands `events.chain_saved {chainId, saveId}`, `events.chain_restore {chainId, step, aftermath, aftermathLeftMs, nextInMs, ageMs}`,
  `events.chain_hold {hold}`; `events.stop {reason, eventId?}`. Events `events.object_used`, `events.chain_step_ended`, `events.chain_changed`, `events.chain_unsaved`, `events.aftermath_changed`; `step?` in `events.phase_changed` and `events.ended`.
  Queries `chainRunOf`, `chainStateOf`, `contributionOf(world, characterId, 'chain')`, `contributionsOf(world, 'chain')`; `hastenChain`, `eventObjectFor`, `useEventObject` (callers: `quests`, which now depends on `events`).
  `spawn`: `holdRespawns`, `slotsOfBand`. **Whoever runs a simulation without a server answers `events.chain_changed` with `awaited` by `events.chain_saved`**, or every step waits `CHAIN_SAVE_WAIT_MS` (10 s).
- **Server (`rooms/zone-event-chains.ts`, inside `ZoneEvents`):** stores the state first, then the step pays; a failed write is tried again at every poll. Rewards as for an invasion (reason `event_reward`, claim key `event:<room instance>:<run>:<character>`).
- **DB (migration `0020_r2_3_event_chain`, additive):** table `event_chain (zone_id, chain_id, step, aftermath, aftermath_until, next_at, updated_at)`, PK `(zone_id, chain_id)`; `event_run.kind` + `chain`, nullable `event_run.step`, one row per step,
  `started_by` also `presence`, `chain`, `restart`. Rows of the kind `chain` always have `ends_at` = `started_at`: a server before R2.3 takes any other open row that is no invasion for a manual XP boost.
  `EventRepository` (Drizzle and memory) + `chains(zoneId?)`, `saveChain(input, now)`; `EventRunRecord.step?`, `StartEventRunInput.step?`. `restore-test.sh` counts `event_chain`.
- **Metrics:** `ronnage_event_chain_steps_total{chain,step,outcome}`, `ronnage_event_chain_saves_total{result=saved|failed|timeout}`, `ronnage_event_aftermath{chain,aftermath}`; `ronnage_events_started_total` has the sources `presence`, `chain`
  and `restart`, too; `ronnage_event_mobs_alive` counts the creatures of the raid and of the step, not the patrols of an aftermath.
- **CLI `events`:** `start` also takes a chain, `stop [<eventId>]` (without an id the invasion, else the chain; with the id of a chain also its aftermath; answers `ok: event stopped` or `ok: <id> stopped`), `status` one line per stored chain
  (`--json`: `chains`), `history` shows steps as `<chain>/<step>`.
- **Client:** feature `event-chains` (token `EVENT_WORK`), layer `render/event-fires`, `Atmosphere.setAir(airs, now)`, `NavHud.setEvents`, `EventStore.{chain, chainProgress, aftermaths, sameRoomAgain}`. `PICK_IDS.eventFire` −903 … −910,
  `PICK_IDS.eventPlate` −911 and −912 (only laid out). Photo mode: `fires=<x>,<z>;<x>,<z>`, `cold=<n>` (the first n are out), `air=calm|smoke`.
- **Bots:** `withoutEvents` (`apps/bots/src/rare.ts`), `chainPlaceKey`; the load test ignores `event_aftermath` and takes no contract with an event.
- **Tools:** `sim:run -- --scenario chain` (30 short plays, `--ticks`, `--walkers` and `--max-tick-p99-ms` do nothing; exit 1 = another end than planned, not paid exactly once, or a violated invariant); E2E `chain` (in `game` and `all` after `ashfolk`,
  before `maintenance`; events and inventory CLIs and `RONNAGE_E2E_DATABASE_URL`), `restForeignFire` (also in `ashfolk`, which therefore needs the events CLI), `ZoneClient.eventAftermaths`; `withTestChain` of `@ronnage/sim/testing`;
  map-gen `camp-store.ts` (`CAMP_STORE`), the last step of the generator.

## R2.4 contracts: portals, private fights, sets of clothes (protocol v11 additions, content v13 optional parts, no migration, settings v8)

Spec, names and owners: [R2.md §23–§29](milestones/R2.md). Decisions: [ADR 0090](adr/0090-private-fights.md) private fights, [0091](adr/0091-portals.md) portals, [0092](adr/0092-gear-sets.md) sets. Rules:
[encounters.md](modules/encounters.md), [travel.md](modules/travel.md). Without `zone.portals`, `encounters` and `sets` in the content nothing of this is read, sent or drawn.

- **Protocol (additive, `portals.ts`, `encounters.ts`, `travel.ts`):** C→S `portal_use {portalId, seq?}` and `encounter_start {id}` (1/s each).
  - A portal answers like a waystone: `travel_state` with `portal: true` (`to` = its id, also on the message that ends the channel, never a cooldown) or `travel_rejected`, whose reasons grew by `not_at_portal` and `locked`.
  - S→C to the owner `encounter_state {id, mob, phase, phases, remainingMs, preludeMs?, hurried?, result?}` at the start, with every phase, when the pauses get shorter, at the end (`won`, `died`, `left`, `time`, `cancelled`) and after every
    `self` while the fight runs; **after `self` without it there is none**. `encounter_rejected {id, reason, i18nKey}`: `invalid`, `unknown`, `dead`, `sitting`, `in_combat`, `too_far`, `running`, `not_needed`, `busy`, `account_busy` (two characters of the account fight already), checked in this order.
  - S→C to others in sight `encounter_fighters {entities}`: the whole list of who fights something this client does not see, on every change and after every `self` unless empty. Never what they fight.
  - State, `combat_events`, `ground_mark`, `effects` and burns of a private patch go only to whom `mayMeet` allows; the proof is `apps/server/test/private.test.ts`.
- **Content (optional):** `zone.portals[] {id, name_key, at, use_radius_m, arrive, channel_s, requires? {quest}}` (at most 8, ids shared with the waystones), `content/encounters/*.yaml` → `bundle.encounters`, `content/sets.yaml` → `bundle.sets`;
  `damage.hp_share` (at most 0.49) and `ground.at: near` with `near_m`, both only in skills of an encounter; objective `{kind: encounter, encounter}` in every category of quests and in contracts; `person.defeat: fade`, `person.calls.end`;
  `visuals.wardrobe.classes.*.families.*.breath {period_s, low, high}`, `visuals.characters.people.fade`, `visuals.effects.ground.safe_column`, moments `flame_rise`, `flame_phase`, `flame_out`, sounds `gate_wake`, `gate_open`, `flame_rise`,
  `flame_roar`, `flame_out`. A `fire_bowl` of a quest may lie on closed ground when somebody can stand beside it.
  Shipped: portals `hlaska_up`, `hlaska_down`, area `hlaska_top` (exactly the ground nobody walks to), `encounter.kept_flame`, `mob.kept_flame`, `skill.kept_*`, `set.last_keeper`, `item.keeper_*`, `contract.kept_flame` in place of
  `contract.quiet_the_camps` (still 7 boards and 36 contracts; 29 main and 55 side quests, 35 objects).
- **Texts:** `cs.encounters.yaml` (refusals, names, shouts; asked for by the reasons of the protocol and the content), `cs.summit.yaml` (`summit-i18n-keys.ts`), `cs.summit-ui.yaml` (`summit-ui-i18n-keys.ts`), `cs.keeper.yaml` (`keeper-i18n-keys.ts`).
- **Sim:** module `encounters` (system `encounters.lead`, `pre_update` 12; command `encounters.start`, trusted `encounters.away {entity, away}` and `encounters.cancel {entity}`; events `encounters.started`, `encounters.changed`, `encounters.ended`;
  `encounterStateOf`, `encounterFighters`, `registerEncounterNeed`), command `travel.portal`, `registerPortalGate`, `isPortalOpen`; `presence.Private {characterIds}`, `mayMeet(world, a, b)` of `aoi`, `patchesByCharacter` of `hazards`. `quests` answers both
  `register*`; without an answer everything stays shut. `floodStartsOf(zone)` of content-schema = spawn point and arrivals, the one list for „does anybody ever get there?“. `gearBonusOf(items, catalog, sets)` has no default for `sets`.
- **Metrics:** `ronnage_encounters_started_total{encounter}`, `ronnage_encounters_ended_total{encounter,result}`, `ronnage_encounter_won_seconds{encounter}`, `ronnage_portal_trips_total{portal,result=arrived|interrupted}`. No panel yet.
- **Client:** features `encounters` and `portals`; tokens `ENCOUNTERS`, `PORTALS` (`nameKeyOf`, `channel`), `EVENT_BANNER_PLACE`, and `PEOPLE.addThingAtHand`; `SpotVisit`; defines `__ENCOUNTER_GUIDE__`, `__GEAR_SETS__`, and `WorldGuideZone.portals`;
  `KEY_ORDER.encounter` 120, `KEY_ORDER.portal` 140 (after an object of a quest, before a person); `quests/quest-ways.ts` (a goal beyond an arch points at the arch); `gearSetOfItem`, `gearSetText` for every place that shows a piece of a set.
  `PICK_IDS.portal` −913 … −920, `portalPlate` −921 and −922, `encounter` −923 … −926, `encounterPlate` −927 and −928 (plates are only laid out), free from −929 to −999. Photo mode: `portal=`, `bowl=`, `guardian=`, `heat=`, `mark=`, `arena=1`, `shimmer=1`,
  `share=`.
- **Bots:** every portal is `locked` and every start `not_needed`; `withoutEvents` also drops a board with an `encounter`; the load test ignores the three new messages.
- **Tools:** E2E `summit` (in `game` and `all` after `chain`, before `maintenance`; moderation and events CLIs and `RONNAGE_E2E_DATABASE_URL`); `sim-runner` `guardian.test.ts`, `quest-summit.test.ts`, `keeper-set.test.ts`, invariants `private_has_encounter`,
  `private_unseen`, `encounter_bounded`; `withTestEncounter`, `withTestPortals` of `@ronnage/sim/testing`; map-gen `watch-top.ts`, `FLOOD_STARTS`; `pnpm assets:voices` leaves out the empty `free` block (`withoutFree`), the sound of the approved
  clips is held by `HEARD` in `voices.test.ts`.

## R3 contracts: answers and branches (protocol v11 additions, content v13 optional part, DB migration 0021, settings v8)

Full text: `docs/milestones/R3.md` §4, `docs/modules/branches.md`, ADR 0093. R3.1 (20261226.1700) shipped it asleep, R3.2 wakes it with `question` in `branches.yaml`.

- C→S `branch_choose`, `branch_learn` (1/s each, share the budget of the bag). S→C (owner only) `branch_state` (not sent while there is nothing to say; `again` after a reconnection), `branch_rejected`.
- `PlayerState.answer` is the last field; `gm_command answer` lends the own character an answer (role from the database, audit first, never stored).
- Columns `character.answer` (`stay` | `go` | null) and `character.answer_rank` (0–3, since migration 0025 0–6, P6), written by `QuestXpMarks.setAnswer` together with the skill points (a save stores the answer itself only while the row has none), and by `InventoryRepository.apply` with `answer` together with the candle (the rank stays, at least 1).
- **Place** = the skill of the class whose button changes: bar, `known`, cooldowns, `skill_use`, `skill_approach`, `skill_rejected`. **Form** = what the button is now: casts, effects, `combat_events`, marks.
- Client build constants `__BRANCH_GUIDE__` and `__MARK_BLOWS__`.
- Sim module `answers` (above `quests` and `encounters`): `answers.choose`, `answers.learn`, event `answers.failed`. Content (R3.2): `question {quest, candle}` of `branches.yaml`, objective `answer`, dialogue condition `answer`, encounters with `lends` and
  `free_after`, object `old_lamp`, `person.mirror`.
- **Addendum (27 December, additive):** `branch_learn` counts only in an open talk with somebody who has `npc.answers: true` (Alžběta), near enough (`teacherStateOf`); new reason `no_teacher` after `no_answer`. `content:check` wants such a person as soon as there
  is a `question`, and never the smith of the buckles. `NpcGuideEntry.answers`, client feature `lessons`, `GUEST_TABS` (`buckles`, `answer`, always the fifth tab), `NpcLayer.setTeaches`, `net/one-request.ts`.

### P6: ranks IV to VI, asleep (DB migration 0025, nothing else rises)

Full text: `docs/milestones/P6.md` §4. `branches.yaml`: optional `deeper` behind the three buttons (`form`, `level`, `sp`, names, `rule`) and the switch `open_ranks` (absent = 3). `BRANCH_WIRE_LIMITS.maxRanks` 6 for `branch_learn`, `branch_state` and `gm_command answer`; `learn` asks `level` after `not_next`.
`branches.restore` keeps a stored rank whole. `ruleIn`, `deeperRanksOf`, `openRanksOf`, `playedRank` of `@ronnage/shared`, `ruleOf` and `ruleOfKind` of the module `branches`. Once the ranks were open, never an image older than migration 0025.
`content:check`: `RULE_FITS` (`tools/content-build/src/branch-rules.ts`) refuses a word on a button that never does what it waits for and a number that cannot be reached; what `held_readies` readies somebody of the branch must have. A thirteenth word needs a line there.

### Bots (additions to M4.19)

- `gm_command bots_reset` (admin, audit first): every bot leaves, its character is retired like a deleted one and a new one of level 1 takes its name, look and slot. `bots_life.count` = most characters in the game, people
  and bots together; `gm_bots` carries `people`.

## P1 contracts: the sea that comes and goes (protocol v11 additions, content v13 optional parts, DB migration 0022, settings v8)

Spec, names and owners: [T1.md](milestones/T1.md). Decision: [ADR 0095](adr/0095-the-sea-has-a-clock.md). Module: [tide.md](modules/tide.md). **State: joined (P1.5).** Without a
`tide` in the zone nothing of this is read, sent or drawn.

- **Protocol (additive, `tide.ts`):** S→C to the owner `tide_carry {carry: {remainingMs, dir} | null}` (on a change and after `self` while it counts), `finds {found, place | null}`, `find_found {id}` (after it is stored; a `find` never comes as `discovery_found`);
  `path.ride?: true`; `PlayerState.ride` (last field, optional: absent = no). Nothing from the client.
- **Content (optional):** `zone.tide {sea_m, phases_s, warning_s, current_from_m, reach, gullies, chain?, finds?}`, `balance.tide {wade_from_m, step_mps, carry_after_s, ride_mps, along_deg}` (both or none, and somebody with `npcs[].route`: the time of the world comes with them), `portal.look: arch | boat` (a boat needs a prop `boat` within
  8 m instead of the arch), ground types `tideflat`, `gully`, biome `tide_flats`. Compiled: `map.tide {cell_size_m, cols, rows, runs, rise {cols, rows, runs}}` (`compileTides`). `FIND_OBJECT_ID` = `tide_find`.
- **DB (migration `0022_p1_tide_finds`, additive):** `character_discovery.kind` + `find`. An older server takes it for a landmark and drops the unknown id; its hall of fame counts it as a place, the new one does not. The day of a find comes from `discovered_at`.
- **The way back is not free (T2, tried on 27 December 2026 with both images over one database):** the schema is no trouble, but the content up to 20261227.0700 ends at level 20. A character of 21 to 23 that joins an older server is clamped to 20 with 0 XP and **saved so**; a newer
  server does not give the levels back. The rows of its quests and its things stay. After the first level 21 repair forwards; if an older image has to run, first write down `id, level, xp` of `character` with `level > 20` and put them back, with the server stopped, before the newer one starts.
- **Shared:** `tide.ts` (`tideAt`, `seaLevelAt`, `openTideGround`, `floodedKindAt`, `wadeStepOf`, `runFactorOf`, `wadingSpeedMps`), `tide-lines.ts` (`smoothLine`, `openGullies`, `nearestGully`, `chainLinksOf`); `encodeHeightField` of content-schema.
- **Sim:** module `tide` (system `tide.water`, `pre_update` 19; events `tide.carry_changed`, `tide.ride_changed`; an own clicked way out of the gully within two seconds is let go), `registerGroundPrice` and `ride` of `movement`, `setWadeStep` of `locomotion`, `MovePath.ride`, `addFind`, `findsOf`, `discovery.restore.finds`.
- **Client:** define `__TIDE_GUIDE__`, features `tide` (token `TIDE`) and `finds`, layer `render/tide`, `WorldView.motion`, `PlayerSnapshot.ride`, `PortalNow.boat`; texts `cs.tide-ui.yaml` (`tide-ui-i18n-keys.ts`).
- **Finds (P1.4):** the day is the contract day, the place of a day the same for everybody, `quest_use {objectId: 'tide_find'}` with radius and time of `quests.rules`; refusals `not_needed`, `too_far`, `unavailable` (discoveries not loaded). `finds` after every
  `self` (once the discoveries are known), after a find, when the day changes. Texts `find.<id>.name|desc` (`content:check`, 40 and 180 characters), `ui.finds.*` in `cs.finds.yaml` (`finds-i18n-keys.ts`). Client: `NavHud.setFind`, [client-finds.md](modules/client-finds.md).
- **Server config:** `WORLD_CLOCK_OFFSET_S` (0, int 0–86 400; tests only): added to the clock `features/walkers` gives the simulation, so sea, day and walkers move together; the contract day does not. With `NODE_ENV=production` refused unless `PUBLIC_BASE_URL` is a loopback
  address, `docker-compose.prod.yml` pins 0. E2E `tide` (in `game` and `all` after `answers`, before `maintenance`; mail sink and test database) uses it through `RONNAGE_E2E_WORLD_CLOCK_CMD`.

## V3 contracts: the seven buckles (protocol v11 additions, content v13 optional parts, DB migration 0023, settings v8)

Spec, numbers and what the window finds ready: [V3.md](milestones/V3.md). Decision: [ADR 0097](adr/0097-a-buckle-belongs-to-the-place.md). Modules: [buckles.md](modules/buckles.md), [client-buckles.md](modules/client-buckles.md). **State: everything, asleep**
(`balance.buckles.enabled: false`): nothing below is sent or counted, except the answer `unavailable` to a `buckle_temper` somebody sends all the same.

- **Protocol (additive, `buckles.ts`):** C→S `buckle_temper {slot, step 1–9, total}` (1/s and `INVENTORY_MUTATION_RATE_LIMIT`), S→C to the owner `buckles {steps}` (whole, after every `self` and on a change) and `buckle_rejected {slot | null, reason, i18nKey, params?: {level?, missing?}}`
  (`BUCKLE_REJECT_REASONS`); reason `temper` of `inventory_delta`; `PlayerState.buckles` (last field, optional: absent = none), seven digits by `EQUIP_SLOTS` (`encodeBuckles`, `decodeBuckles`).
- **Content (optional):** `balance.buckles {enabled, min_level, grain, steps: [{gold, grains}], bonus: {<class>: {<slot>: [stats per step]}}}` (`BuckleRulesSchema`, each entry **adds** to the one before), `npc.buckles: true`, `NpcGuideEntry.buckles` (only while awake), `item.glowing_grain`.
  `content:check` (`buckles.ts`): grain, classes, smith; awake only when something gives the grain. Texts `cs.buckles.yaml` (`buckles-i18n-keys.ts`).
- **DB (migration `0023_v3_buckles`, additive):** `character_buckle (character_id, slot, step)`, ledger reason `temper` (the check is `NOT VALID` like in 0018). An older server never reads the table and never writes the reason. `restore-test.sh` counts `character_buckle`; a new table has to be there or among the exceptions of `migrations-journal.test.ts`.
- **Shared:** `buckles.ts` (`activeBuckles`, `nextBuckleStep`, `temperedBuckles`, `buckleBonusOf`, `sameBuckles`), `InventorySnapshot.buckles?`, `gearBonusOf(items, catalog, sets, buckles)` without a default for either of the last two.
- **Sim:** module `buckles` (`buckles.temper`, event `buckles.rejected`), `InventoryMutation.buckle`, event `inventory.buckles_changed`, `smithStateOf` of `npc`. `inventory.reload` and `SpawnPayload.inventory` carry `buckles`, absent = none.
- **Server:** `InventoryMutationInput.buckle` (always with `temper` and a price, `buckleInputError`), feature `buckles`. A `db_error` of a step reads bag and buckles again; an `inventory.reload` refused as `busy` is asked for again as soon as nothing of the character is pending, also when that was so already in the same step.
- **Client:** define `__BUCKLE_RULES__` (`BuckleRules | null`, null = asleep), features `buckles` (token `BUCKLES`: `steps`, `onChange`, `takeRefusals`) and `smith` (the tab), `NPC_TALK.registerTab` with `TalkTabPart` (`npc/contracts.ts`), `PlayerSnapshot.buckles`, `render/buckle-glow.ts`; item icon `ember_grain`.

## G1 contracts: guests (protocol v11 additions, content v13 optional part, DB migration 0024, settings v8)

Routes, views, codes, tables, server types and who owns what: [G1.md](milestones/G1.md) §3. Decision: [ADR 0098](adr/0098-a-guest-is-an-account-without-a-password.md). The server: [guests.md](modules/guests.md), the client: [client-guest.md](modules/client-guest.md).

- **Server config:** `GUESTS_MAX` (10, int 0–50, 0 = no guests at all), `GUESTS_PER_DAY` (200, int 0–5000; `docker-compose.override.yml` 5000).
- **DB (migration `0024_guests`, additive):** `account.kind` `guest` with `account_guest_ck`, `email_verification_token.claim_email|claim_password_hash` (both or neither), `guest_control`. An older server refuses a guest with 4007.
- **Content (optional):** `guests {names {prefix, adjectives, nouns}, kept_max, idle_s, novice_keep_days, ledger {burst, per_s}}` (`GuestsContentSchema`, server only), checked by `guests.ts` of content-build. Texts `cs.guest.yaml` (`guest-i18n-keys.ts`).
- **Shared:** `guestNamesOf(guests)` → `{all, has(name)}`.
- **Sim:** `ChestMutation.rows` (rows of `item_ledger` a move with a chest writes); `inventory.mutation_failed too_fast` of such a move becomes `chest.rejected too_fast` and nothing is read again.
- **Server:** `createGuestDoor({content, max, perDay, open, saveOpen, counts})`, `createModerationRepository(db, door)`, store token `GUEST_DOOR` (`isGuest`), `ZoneInventoryHost.isGuest`, `ChatParticipant.silent`.

## D1 contracts: „Družina“ (protocol v11 additions, content v13 optional part, no migration, settings v8)

Messages, refusals, functions, events, guests and who owns what: [D1.md](milestones/D1.md) §3 to §5. Decision: [ADR 0099](adr/0099-a-bond-without-a-leader.md). Module: [party.md](modules/party.md). **State: awake.** With
`balance.party.enabled: false` nothing below is sent or counted, except `party_rejected unavailable` to a request somebody sends all the same.

- **Protocol (additive, `party.ts`):** C→S `party_invite {name}`, `party_answer {id, yes}` (2/s, the others 1/s), `party_leave {}`, `party_remove {member}`, `party_step {member | null}`, `party_meet {member}`, `party_call {call}`, `party_people {}`, `party_again {names ≤ 4}`; S→C
  `party_state {own | null, members}`, `party_invited {invite | null}`, `party_list {people ≤ 100}`, `party_called {member, call, at?}`, `party_loot {member, itemId, qty}`, `party_rejected {request, reason, i18nKey, params?: {seconds?}}` (`PARTY_REJECT_REASONS`); `travel_state.meet?: true`.
- **Content (optional):** `balance.party` (`PartyRulesSchema`; `meet` and `calls` optional on their own), checked by `party.ts` of content-build: `hand.radius_m` = `credit_radius_m` of the quests, a share for each of `max`. `reward.carried {above, times, least}`, `reward.in_step_worth_max`, `invite.unanswered`, `meet.near_m`. Texts `cs.party.yaml` (`party-i18n-keys.ts`).
- **Shared:** `activeParty(balance)`, undefined while asleep; `ordinaryXp`, `groupReward` (null = fewer than two hands), `carriedFactor` (also asked by the client), `isBetterPiece`, `shopGearOf`, `cappedGear`.
- **Sim:** module `party` below `spawn` (`partyOf`, `partyInviteOf`, `crewOf`, `withAHand`, `stepsWith`, `takeTurn`, `setStep`, `stepRefusal`, `registerStepGate`, `registerBondGate` (the server: may he go with all of them?), `refuseParty`; system `party.watch`, `pre_update` 5; components `party.hands`, `party.steps_with`), `bodyLevelOf`, `ownVitalsOf`,
  command `progression.step` and component `progression.body` of `progression`, command `travel.meet` and `meet` in `travel.started` / `travel.ended` / `travelStateOf`, `Loot.shared` and `loot.picked_up.shared`, `applyStatsInShare` and `sameShare` of `vitals`.
- **Server:** feature `party` (last, behind `companions` by id, `ZoneParty`), `Member.social {blocks, mute}` for every feature, token `CONNECTION_SETTINGS {reconnectWindowMs}`; the room saves the health and mana of `ownVitalsOf`. All nine requests are answered by the feature, which queues the command itself:
  a bot, a sleeping bond and a missing `meet` are refused before the simulation hears of them. `travel_state {meet: true}` is not counted as a trip by stone.
- **Metrics:** `ronnage_parties{size}`, `ronnage_party_invites_total{from: player|guest, result: accepted|declined|expired|gone|unseen|limited}`, `ronnage_party_kills_total{hands}`, `ronnage_party_steps_total{end}`, `ronnage_party_meets_total{result: arrived|interrupted}`,
  `ronnage_party_calls_total{call}`; Grafana row „Družina (D1)“.
- **Client:** define `__PARTY_RULES__` (`PartyRules | null`, null = asleep), feature `party` between `map` and `passing`; `TabCandidate.hunted`; `setBlockQuestion` beside `addPlayerMenuRows`.

## D2 contracts: the companion Toník (protocol v11 additions, content v13 optional parts, no migration, settings v8)

Rules, refusals, functions, hooks and who owns what: [D2.md](milestones/D2.md) §3 to §5. Decision: [ADR 0100](adr/0100-a-companion-is-nobodys-enemy.md). Module: [companions.md](modules/companions.md). **State: awake.** With
`balance.companions.enabled: false` nothing below is sent, except `companion_rejected unavailable` to an order somebody sends all the same (counted as an order).

- **Protocol (additive, `companions.ts`):** C→S `companion {do: whistle | wait | come | home}` (1/s); S→C, only to his friend, `companion_state {own | null}`, `companion_body {body | null}`, `companion_pebble {target}`, `companion_brought {}`, `companion_rejected {do, reason, i18nKey}` (`COMPANION_REJECT_REASONS`). No field of the state.
- **Content (optional):** `balance.companions` (`CompanionRulesSchema`), `companions` from `content/companions/*.yaml` (`CompanionSchema`: `person`, `dialogue`, `home`, `quest`, `refuses`, `lines`). `wakeCompanions` of content-build puts the four parts at the end of `npcs`, `dialogues`, `zone.npcs` and `quests` only while they are awake;
  `checkCompanions` runs always. Texts `cs.tonik.yaml` (`tonik-i18n-keys.ts`), lines `companion_line.<name>.<id>` (`companionLineKey`). `COMPANIONS_WITHOUT_VOICE`, `peopleWithoutVoice(npcs)`.
- **Shared:** `activeCompanions(content)`, undefined while asleep.
- **Sim:** module `companions` (right after `answers`), system `companions.lead` (`pre_update` 14), commands `companions.order {do}`, trusted `companions.away {entity, away}` and `companions.leave {entity}`; events `companions.changed {owner, reason?, lost?}`, `companions.pebble`,
  `companions.brought {owner, loot}`, `companions.rejected`; `companionOf`, `companionsOut`, `prepareCompanions(content, zoneId)`, hook `registerCompany(world, has)`, `hasCompany`: `subscribe` asks `partyOf` whether a second member is in the game (`party` in `dependsOn`). Additive in others: `PlanMoveOptions.grid` (`movement`), `registerHelper`, `dropsToFetch`, `loot.claimed.helper` (`loot`),
  `registerElsewhere` (`npc`), `EffectSpec.untold`, `EffectSpec.halts` and `isStopped` (`effects`: a stop that is no stagger), `marksAround(…, at?)` and `wayOutBeside` (`marks`). Tests: `withCompanionsAwake`, `withTestCompanion` of `@ronnage/sim/testing`; `sim:run -- --companions <n>`.
- **Server:** feature `companions` (last). **Metrics:** `ronnage_companions`, `ronnage_companion_orders_total{order,result}`, `ronnage_companion_pebbles_total`, `ronnage_companion_brought_total`, `ronnage_companion_lost_total`. **Client:** define `__COMPANION_GUIDE__` (`CompanionGuide | null`, null = asleep), feature `sidekick` between `seen` and `smith` ([client-companions.md](modules/client-companions.md)), `placeFriendFrame` (`ui/friends/friend-column.ts`, on top of `.hud__left`), one column for D1 and D2 with its numbers in `friend-column.css`; `Party.hasCompany()` of the token `PARTY`; `createHush`, `SMALL_TALK` (`features/passing/public.ts`), `followCompanion` (`npc/presence.ts`), `NavHud.setCompanion`, `PersonFigure.carry`, `throwPebble`, `PICK_IDS.companionPlate`. `interface.companionWords` (settings stay v8, account section `view` format 4).
- **Content, additive by the client lane:** `CompanionSchema.keepsake` (a quest), `visuals.effects.pebble {fly, hit}`, key `ui.companion.stays.<refusal>` for every `refuses[]`.
- **K1, something to eat ([ADR 0104](adr/0104-one-helper-at-a-time.md)), additive and optional:** `balance.companions.food {bun, loaf, deed_s, range_m, words_every_s}`; S→C, only to his friend, `companion_food {kind: bun | loaf, amount}` and `companion_state.own.watches?: true` (a fight in which he helps nobody);
  `helpNow(rules, ask)` of `@ronnage/shared` decides for every helper there will ever be; event `companions.food`, `CompanionView.watches`, `foesOf` (`vitals`); line moments `bun`, `loaf`, `watches` (`COMPANION_FOOD_ANSWERS`: asked for only with `food`); `visuals.effects.food {bun, loaf: {fly, hit}}`, mote drawing `bread` and way `across`,
  sound `food_throw`, key `ui.companion.watches`; metric `ronnage_companion_food_total{kind}`; `throwPebble` is `throwThing` now. Tests: `TEST_FOOD_RULES`, `HuntOptions.parked`, `companion` of `friendsFight` and `partyFight`.

## H1 contracts: floors over the land, the castle (protocol v11, content v13 optional parts, no migration, settings v8)

Everything else is in [H1.md](milestones/H1.md) §4 and §5, the decision in [ADR 0102](adr/0102-floors-over-the-land.md). Nothing on the wire.

- `ZoneMap.floors?: MapFloor[]` (at most 256, needs `height`): `{ x, z, width, depth, y, ramp?: { axis: 'x' | 'z', to }, room? }`, metres, heights over the sea. Tiled: optional object layer `floors`. `createFloorField(floors)` → `at(x, z)`, `roomAt(x, z)`.
  The server and the simulation never read it; the client gets it with the scene.
- A floor carries the whole of every cell whose middle lies on it (`createFloorField`), and 5 cm more for places drawn between two steps of the wire.
- `ZoneArea.way_in?: { x, z, from }` → `WorldGuideArea.wayIn`: quests lead whoever stands in `from` to this point first (client, `wayInto`), and out of the area the way from its waystone counts over it (both sides, `metresFromStone` of `@ronnage/shared`).
- `QuestObject.in_order?: true` → `QuestHint.inOrder`: `hintToward` answers the first open point, not the nearest. `DialogueCondition.quest_open?`: not finished yet.
- `KeyOffer.says?`, `Keys.says?()` of the client host: own word and picture of the round button.
- `WorldScene.heightAt` = land with floors, `WorldScene.landAt` = land alone (camera only).
- `balance.movement.saved_place_radius_m?` (m): `presence.spawn` wakes a character whose saved place is closed now on the nearest open cell of the land of the spawn point (whoever stood on the land: on a floor of `map.floors` only when nothing else is near); absent or 0 = at the spawn point.
- `@ronnage/shared` `castle.ts`: the ground plan both sides build on. `GeneratedMap.bare`, `HeightResult.bare` of map-gen: the land without the castle.
- `quest.beckons?: true` (side quests only, the four of the castle): `isTrivial` of `@ronnage/shared` is never true for it, so both sides keep its mark. `QUEST_OBJECT_MODELS`: `castle_spoon`, `bastion_fire`, `service_book`, `banner_hook`.
- **Tools:** E2E `castle` (`tools/e2e/src/castle-scenario.ts`, in `game` and `all` before `maintenance`): a guest of level 1 on foot from Lipovec to the top of the tower; needs only a server with guests.
- Client only: pick ids `PICK_IDS.castle` (−949 … −960) and `castlePlate` (−961, −962); `QUESTS_IN_TALK.store` offers `catalog` and `openObjects`, too.
- `TownContext.layers?`: the texture array of the town kit, shared. `BuildingFrame.rim?`: a parapet as a building of its own. Slots of a fade are part of the program (`town-kit:<n>`).

## Commands

Run everything from the repo root (`P="npx --yes pnpm@12.30.1"`).

| Goal                        | Command                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Typecheck one package       | `$P --filter @ronnage/sim run typecheck` (or `cd packages/sim && ../../node_modules/.bin/tsc -p tsconfig.json`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Test one package            | `$P vitest run --project sim`. Project names: `sim`, `protocol`, `shared`, `content-schema`, `content-build`, `sim-runner`, `map-gen`, `loadtest`, `e2e`, `mail-sink`, `asset-pipeline`, `server`, `client`, `eslint-config`. Or `$P --filter @ronnage/sim test`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Lint (whole repo or a path) | `$P lint`, `$P exec eslint packages/sim`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Boundaries                  | `$P lint:boundaries`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Content                     | `$P content:check`, `$P content:build` (writes `content/dist/content.bundle.json`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Sim runner                  | `$P sim:run` (builds the bundle first; default scenario `walkers` with 50 walkers on the first zone with a map, mobs populated; extra args: `$P sim:run -- --ticks 500 --seed 7 --scenario idle\|combat\|steer\|loot\|skills\|invasion\|world\|shop\|quests\|chest\|chain`; `chain` (R2.3) every way through the chain of events, with restarts; `chest` (M6.5) 40 characters of 20 accounts at the ten keepers; `quests` (M6.1) 40 characters play chapter 1; `shop` (M6) fighters that talk, sell, buy and buy back; `world` (M6.2) walkers and travellers on the 1024 m zone, `--max-tick-p99-ms 30`; `steer` (M4.6) also takes `--max-desync-m 0.5`; `loot` (M5) drops, pickups and the no-duplication invariants; `skills` (M7) lets fighters use their class skills; `invasion` (M5.1) seeded town invasion, rewards exactly once)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Zone map                    | `$P map:generate` (rewrites `content/maps/`; commit the result; CI runs it and fails on a diff)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Assets (M4.3)               | `$P assets:check` (CI, no vendor), `$P assets:build` (local, needs `assets/vendor/`), `$P assets:credits`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Everything CI runs          | `$P check` (typecheck → lint → lint:boundaries → format:check → content:check → assets:check → content:build → test → build → sim:run)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| E2E (running stack)         | `$P e2e` (= `m1`, default `http://127.0.0.1:8080`), `$P e2e -- m2` / `m3` / `m4`, `verify` (M4.1), `reset` and `report` (P1), `play` (M4.2), `look` (M4.3), `nav` (M4.5), `steer` (M4.6), `chat` (M4.7: needs the moderation CLI, `RONNAGE_E2E_DATABASE_URL` or `RONNAGE_E2E_MODERATION_CMD`), `rest` (M4.8), `loot` (M5), `skills` (M7), `events` (M5.1: needs the moderation, events and inventory CLIs, `RONNAGE_E2E_DATABASE_URL` or `RONNAGE_E2E_EVENTS_CMD` / `RONNAGE_E2E_INVENTORY_CMD`), `guest` (G1), `delete` (M4.11), `admin` (M4.10 + M4.12: needs the moderation, maintenance and bug report CLIs, `RONNAGE_E2E_DATABASE_URL` or `RONNAGE_E2E_MODERATION_CMD` / `RONNAGE_E2E_MAINTENANCE_CMD` / optional `RONNAGE_E2E_REPORTS_CMD`), `world` (M6.2), `shop` (M6), `chest` (M6.5), `ashfolk` (R2.2), `chain` (R2.3) and `summit` (R2.4), `answers` (R3): all four need `RONNAGE_E2E_DATABASE_URL` and the events CLI, `ashfolk` and `summit` also the moderation and `chain` the inventory CLI), `maintenance` (P1.2: needs the maintenance CLI, `RONNAGE_E2E_DATABASE_URL` or `RONNAGE_E2E_MAINTENANCE_CMD`; runs last), `$P e2e -- shell` (M4.4, built client), `$P e2e -- game --base-url http://127.0.0.1:5173` against `pnpm dev` (verify + reset + report + m1–m4 + play + look + nav + steer + chat + rest + loot + skills + events + settings + guest + fame + delete + admin + world + shop + chest + quest + town + wilds + ashfolk + chain + summit + answers + maintenance); `$P e2e -- all` = entrypoint + M4.3 asset delivery + shell + game; needs the dev mail sink (M4.1). |
| Bots (running stack)        | `$P loadtest -- --bots 50 --duration 180 --assert-aoi [--attack] [--run 0.5] [--steer 1] [--chat 4] [--loot] [--auto-loot 0.5] [--attack --skills 0.5] [--shop 0.2] [--quests 0.5] [--spread]` (compose; `--shop`: M6 share of bots that trade; `--quests`: M6.1 share that takes quests and contracts; `--spread`: M6.2 regions); against `pnpm dev`: `--base-url http://127.0.0.1:5173 --metrics-url http://127.0.0.1:9464/metrics`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Bug reports (P1)            | `$P --filter @ronnage/server reports list [--status all]` (dev, `DATABASE_URL`); production `docker compose exec server node dist/reports.js list`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Moderation (M4.7)           | `$P --filter @ronnage/server moderation reports list` / `audit` / `role <name> gm` / `ban <name> --days 1` (dev, `DATABASE_URL`); production `docker compose exec server node dist/moderation.js …`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Inventory (M5)              | `$P --filter @ronnage/server inventory show <name>` / `ledger <name>` / `verify` / `economy` (read-only, `DATABASE_URL`); production `docker compose exec server node dist/inventory.js …`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Quests (M6.1)               | `$P --filter @ronnage/server quests show <name>` / `abandon <name> <quest.id>` (`DATABASE_URL`); production `docker compose exec server node dist/quests.js …`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Maintenance (P1.2)          | `$P --filter @ronnage/server maintenance announce --in 10m --reason update` / `status` / `cancel` / `history` (dev, `DATABASE_URL`); production `docker compose exec server node dist/maintenance.js …`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Events (M5.1)               | `$P --filter @ronnage/server events status` / `start event.gate_drill` / `stop [<eventId>]` / `xp 2` / `xp off` / `history` (dev, `DATABASE_URL`; the server applies start/stop/xp within `EVENTS_POLL_INTERVAL_S`); production `docker compose exec server node dist/events.js …`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Telemetry (P1.2)            | `$P --filter @ronnage/server telemetry heat --since 24h [--format csv]` / `stats` / `purge` (dev, `DATABASE_URL`); production `docker compose exec server node dist/telemetry.js …`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Backups (P1)                | `for f in ops/backup/*.sh; do sh -n "$f"; done`; restore test: `docker compose --profile backup run --rm backup sh /ops/backup/restore-test.sh`; restore: `… backup sh /ops/backup/restore.sh --confirm <dump>` (server stopped); CI job `backup-restore` (+ `restore-drill.sh`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

Tests live next to the code as `src/**/*.test.ts` (or `test/**/*.test.ts`). They must be
deterministic: seeded `Rng` and `ManualClock`, no wall clock, no network unless gated by an env var
(DB tests: `DATABASE_URL=postgres://ronnage:ronnage@localhost:5432/ronnage $P --filter @ronnage/server test`;
CI runs them in the `db-tests` job against a `postgres:19-alpine` service). Migrations run under a
Postgres advisory lock (`persistence/db.ts`), so parallel test files cannot race each other.
`boot()` from `@colyseus/testing` always binds the fixed port 2568; server tests therefore listen
on an ephemeral port instead (`startRoomServer` in `apps/server/test/support-room.ts`, the HTTP
tests in `support-http.ts`), so test files can run in parallel workers.

## M4.18 contracts: ground that hurts, rare hunts, basic actions, best draught (protocol v11 additions, content v13 optional parts, no migration, settings v7)

Spec `docs/milestones/M4.18.md` (§12 lists every place), ADRs 0070–0072.

- **Protocol (additive):** S→C, owner only: `hazard_state {hazard: string | null}` (on a change and after every `self`) and `rare_sighting {mobId,
entity, at: {x, z} | null}` (a new `entity` = the announcement; every 5 s after 8 m of movement; `null` = gone; after `quest_log`).
  `combat_events` entry `hazard?` (`src` 0, no `skill`), `died.hazard?` (`killerId` null). `QuestEntry.hunt?: Record<objective, number>` = ordinary
  kills since this hunter last had it (full until the called mob is dead); `QuestEntry.coming?: true` = it was called and appears within seconds.
- **Hotbar:** `HotbarEntrySchema` += `{type: 'draught', id: 'healing' | 'mana'}` (stored as `type 'action', ref 'draught_<id>'`, older servers
  read an empty slot); `HOTBAR_REJECT_REASONS` += `basic_action` (`error.hotbar_basic_action`): `attack` and `sit` are accepted only while one
  lies on the stored bar (`applyHotbarSet`), so a swap sends the new slot first. `defaultBar` (`@ronnage/shared`) is the default of server and client.
- **Shared:** `hazardBurn`, `hazardProbes`, `bestDraught`, `defaultBar`, `QuestProgress.hunt`.
- **Sim:** module `hazards` (system `hazards.burn`, `update` 30; command `hazards.shelter {entity, away}`, events `hazards.burned`,
  `hazards.changed`); `vitals.applyDamage(…, hazard)` = damage without a fight; component `GroundProof` of `movement` (set by `spawn` from
  `mob.hazard_proof`); `callRare`, `isRareComing`, `isStrongMob`, `livingMobOf`; `quests/hunt.ts` (`openHuntsOf`, `isHuntComing`). Path costs in `movement/ground.ts`; steering does not know them.
  `ZoneSpawn.rare.lair? {center, radius}` (optional, no format change): the rare mob, called or by chance, lives there without a slot
  (`Mob.slot` -1; its ground keeps `count` ordinary mobs); by chance only while none lives or was called.
- **Room:** `rooms/zone-hazards.ts`, `rooms/rare-sightings.ts`.
- **Content (optional):** `balance.hazards {interval_ms, release_ms, regen_pause_s, grace_s, grounds: {<ground>: {hp_pct_per_s, path_cost_m}}}`,
  `balance.spawn.rare_arrival_s`, `mob.hazard_proof`, `item.draught`, `rare.after` of a spawn (required where a `rare_hunt` quest asks for the
  mob, ≤ 20), `sfx.burn` and `rate` in `content/audio.yaml`. `MAX_ZONE_MOBS` 1 200.
- **Client:** `giveAttackItsKey` (no version); account section `pins` is accepted by the
  server for older clients, but neither read nor sent any more; `ronnage.mappin.v1.*` is deleted at start.
- **Tools:** E2E scenario `wilds` (cracks and a whole rare hunt, in `game` and `all`), `settings` step 4b, `shop` step 8b.

## M6.7 contracts: touch (client only; protocol v11, content v13, settings v7, no migration)

Spec `docs/milestones/M6.7.md` (§4 = the frozen contracts), module `docs/modules/client-touch.md`.

- **Client:** `input/touch-mode.ts` (`isTouchMode`, `whenTouch`, `html.is-touch`, `html.has-keys`, `?touch=1|0`), tokens `PLAYER_ACTIONS` (`PlayerActions`) and `DEVICE_STORAGE`, `DROPS.mine`,
  `CombatHud.addView(BarView)`, `ChatUi.openPlayerMenu(name)`, `WorldInputTarget.pick(x, y, reachPx?)` and `held?`, `WorldView.picture` (`resolutionScale`, `strained`,
  `picturesLost`, `onPictureLost`) and `setAllDropLabels`, feature `touch` with its pieces (`TouchPart`), `createTranslator(locale, catalog, touch?)`.
- **Item catalogue of the build:** `ItemCatalog.loot.nearestRadiusM` (`balance.loot.nearest_radius_m`).
- **Content texts:** `touch.<key>` in any part of the catalogue stands in for `<key>` in the touch mode; `content:check` (`checkTouchTexts`) refuses one without its original
  and one with an argument the original does not have. Words only for fingers: `ui.touch.*` (`TOUCH_I18N_KEYS`).
- **Tools:** `tools/touch-check` and `tools/ipad-sim` (`docs/touch-tools.md`), local, not in CI.

## Looks of the actions (client only; protocol v11, content v13 and settings v7 unchanged)

- **Content (optional):** `content/visuals/effects.yaml` → `ContentBundle.visuals.effects` (`EffectsVisualsSchema`): `pool`, `few_motes`,
  `flight`, `palettes`, `looks` (layers `mark | motes | ribbon | light`), `families` (every `vfx`), `skills`, `moments` (every name of
  `FX_MOMENTS`). `checkEffects`: every name leads somewhere, no look is left over. Absent = nothing is drawn.
- **Client:** `render/fx/` (`FxStage.play | fly | begin | end | zone`), feature `effects` (hears `combat_events`, reads `effects` and
  `quest_update` after the core). Details: [client-effects.md](modules/client-effects.md).

## T2 contracts: the shoals inhabited (P2 to P5, additive in v11, content format 13)

Spec with every id and field: [`docs/milestones/T2.md`](milestones/T2.md) §3 and §4.

- **S→C `lamps { groups: [{ id, lit: [{ point, leftMs }] }] }`** (`packages/protocol/src/lamps.ts`): every group of `zone.lamps` and which of its lamps burn; to the zone when one is lit or goes out, and after every `self` in a zone that has lamps. Lighting one is `quest_use { objectId: <group> }`. `zone.lamps[].thanks` (optional): XP for whoever only lit them when the creature is beaten, told by a `system_msg` with its `notice_key`.
  `LAMP_WIRE_LIMITS` equals `LAMP_LIMITS` of the content (`shoals.test.ts`).
- **Reasons that got a new case, no new words:** `quest_use` of a lamp answers like one of a fire (`not_needed` for a bot, `too_far`, `in_combat`), of a point with `under_water` that lies dry `not_needed`, and a channel the water leaves ends `cancelled`; `npc_interact` with somebody whose `when` does not hold for the character `not_found`. `event_state.remainingMs` of a step with `until` counts to the sea and is sent again when its clock jumps.
- **Simulation:** `registerDamageFactor`, `takenDamage` (`vitals`), `fightersOf` (`progression`), `seaNowIn`, `isUnderSea` (`spatial`), `placeFor`, `registerQuestsDone`, `endTalkWithNobody` (`npc`), `Planted`, `turnTo` (`movement`), `spawnMobAt … exact`, `StepRun.seaTide`, `Run.repeats` (`events`). Client: `isHere`, `followStories` (`npc/presence.ts`), `QuestLogStore.setSea`, `lookAtSea`, `GoalView.opensWithFlood`.
- **CLI:** `events status` says when the window of a chain opens (`tideWindows` in `--json`) and reads `WORLD_CLOCK_OFFSET_S`.
- **Content, all optional:** `zone.spawns[].phase`, `zone.lamps`, `zone.npcs[].when`, `zone.tide.lights`, `mob.fighters`, `mob.appearance.{roof, calls, defeat}`, model `stone`, `encounter.stands`, `item.dye`, `quest object.under_water`, contracts with `kind: use`, `chain.start_tide`, `step.until`, `step.lights`, `aftermath.warning_more_s`.
  `damage.hp_share` is allowed to encounters and to creatures with `fighters`.
- **Client defines:** `RenderCatalog.tenants`, `EventStepGuide.{lights, until}`, `EventAftermathGuide.warningMoreMs`, `EncounterGuide.stands`, `NpcGuideEntry.when`, `ItemCatalogEntry.dye`.

## V1 contracts: crusts and floods (additive in v11, content format 13, asleep)

Spec: [`docs/milestones/V1.md`](milestones/V1.md) §3 to §5 and §9, ADR 0096.

- **Wire:** shape `flood` and field `crust {carriesMs?, clod?}` of `ground_mark`; the same id again is news about the same crust. No new message.
- **Content, optional:** `skill.ground.{hardens, glow}`, `balance.marks.crusts`, `encounter.asleep`, model `warm_ground`.
- **Simulation:** component `HazardCrust`, `HazardPatch.glow`, events `hazards.crust_changed {crust}` and `hazards.crust_ended {crust, result}`, system `hazards.crusts` (`update` 31); `crustsOf`, `crustsFor`, `layCrust`, `holdCrusts`, `releaseCrusts`, `endCrustsOf` (`hazards`), `floodsAround`, `isOnIsland` (`marks`),
  `registerApproachHold` (`combat`, a list since HN), `UseSkillOptions.clods`; `encounters.start {id, staff?}`, `staff` only from server code. Tests: `withTestDream` of `@ronnage/sim/testing`.
- **Server:** token `MODERATION_STORE` (`Pick<ModerationRepository, 'staffStatusOf'>`), filled from `ZoneRoomDeps.moderation`; the feature `encounters` reads the role for every start of a fight that sleeps.

## 20261228.1800: a waystone taught by a quest

- Content (optional, format 13 stays): `quest.teaches: <waystone>`; `content:check` refuses an unknown one. `WorldGuideWaystone.taught` tells the client that who knows it may never
  have been there. `learnWaystone` of `discovery` emits `discovery.found {kind: 'waystone', xp: 0}`, so storing and `discovery_found` are the ones of a found stone; no new message.
- `waystone.kotvin` is no longer `known_by_default`: `discoveries` of a new character is `['lipovec']`. Migration `0026_kotvin_known` (data only) writes it down for every character
  that existed before; an older server ignores the row.
- Appearance: `hair.parted` has `bodies: [sturdy]`, `hair.buns` `bodies: [slender]`, as `beard.full` since 1200.

## HN and PV1 contracts: a skin that opens (additive in v11, content format 13, asleep)

Spec: [`docs/milestones/HN-PV1.md`](milestones/HN-PV1.md) §3 to §6, ADR 0103.

- **Wire:** `encounter_state` + `draughtsLeft?`, `openMs?`, `hush?`, `drops?`, `slippedMs?`, `news?` (`ENCOUNTER_NEWS`, `ENCOUNTER_NOISES`); a rope is pulled with `quest_use {objectId, seq?}` (`seq` like in `attack`: the attack that goes on walks under it). A heal, shield or buff for somebody in a fight that counts draughts: `skill_rejected invalid_target` with `error.target_fights_alone` (`FIGHTS_ALONE_I18N_KEY`). New reasons: `encounter_rejected too_low`, `quest_rejected slipped | still_down`, `inventory_rejected draughts_spent`. No new message.
- **Content, optional:** `encounter.{skin, drops, draughts, level, levels}`, `special.{hush, from}` (`hush.rest_s`, default 0: no move so long after a wave) (`special.skill` is optional beside a hush), models `armour_stand`, `stone_stag`; `damage.hp_share` also in an instant skill, only for a blow of an encounter. `ENCOUNTER_LIMITS.maxEncounters` 16, `maxRunning` 16.
- **Simulation:** event `encounters.told`, `isRope`, `ropeToPull`, `beginPull`, `pullRope`, `fightOn` (`encounters`); `strikeFrom`, `applySkill` (`skills`); `GroundMark.loose`, `hasLooseMarks`, `cancelLooseMarks`, `dueLooseMarks` (`marks`); `registerAttackHold`, `isAttackHeld` (`combat`); `registerUseGate` (`inventory`); `registerLoneGate`, `mayHelp` (`vitals`, asked by `skills` and `marks`); `attackOnceClear` (`skills`), `marksAgainst` (`marks`); `spawnMobAt … own`, `mobLevelOf` (`spawn`).
  Tests: `withTestTrial` of `@ronnage/sim/testing`, invariant `encounter_rules`, `GuardianOptions.{hands, draught}`.
- **Client:** `EncounterGuide.{draughts, skin, drops, hush}`, `PICK_IDS.encounter` −980 … −995 (16); −963 … −970 are the ropes and their plates; `CombatHud.setTargetElsewhere`, `EncounterBannerView.trial.body`.

## What a report saw (additive in v11, HTTP and `gm_bug_report` only)

Decision: ADR 0019, addition of 29 December 2026 (numbers instead of a picture).

- **`POST /api/bug-report`:** `context.view?` = `BugReportViewSchema {camera {look, tilt, dist}, heading, floorM, time, weather, tide? {share, rising}, quality, touch, windows ≤ 8, target?}`,
  strict. Directions are degrees of a heading (0 = +z, 90 = +x), `time` 0–1, `share` 0–1. Words and ids are `^[a-z][a-z0-9_.-]{0,63}$`, so a name of a player never fits. An older client sends none.
- **`bugReportViewPath(position, view, classId?)`** (`@ronnage/protocol`) = the address of the same view in the photo mode (`/?debug=photo&x=…`), null without a place or a view.
- **Server:** level and class of the character are the server's own (`CharacterRepository.findOwned`), never sent by the client. `NewBugReportInput.{characterLevel, characterClass, view}`.
- **DB, migration `0027_report_view`:** `bug_report.character_level integer`, `character_class text`, `view jsonb`, all nullable, no backfill. An older server ignores them.
- **`gm_bug_report.report`** + `characterLevel?`, `characterClass?`, `view?` (absent = unknown). CLI `reports show` prints them and the line `open` with the address; `--json` has the fields.
- **Client:** `reportContextOf` (`diagnostics/report-view.ts`), `HostWindows.openIds()`, `bugViewRows` (`admin/admin-bugs.ts`).

## U1 contracts: accounts for the admin (additive in v11; content 13, database and settings unchanged)

Spec: [`docs/milestones/U1.md`](milestones/U1.md), decision [ADR 0106](adr/0106-admin-sees-accounts.md).

- **C→S `gm_command`** (`accounts.ts`, admin only, a `gm` gets `admin_only`): `accounts_list {kind player|guest, order seen|created|level, query? ≤ 64, offset ≤ 100 000, limit 1–50}`, `account_show {account}`, `account_items {account, character?, place bag|chest|shared}`.
  Whole ids here, 8 characters (`ref`) in the commands of M4.12. New reason `account_not_found` (unknown, a bot, or a character of somebody else).
- **S→C, only to who asked, right before `gm_result ok`:** `gm_accounts`, `gm_account`, `gm_account_items`. The only messages with an e-mail address of somebody else; `null` for a guest. Times are epoch ms; `bannedUntil` and `mutedUntil` as in `gm_player` (0 = for ever).
  A row of a search has `deletedMatch` (a name) when only a deleted character explains the hit. Whoever is no admin any more when the read is done gets `admin_only` or `forbidden` and a second audit row instead.
- **Server:** `AccountsAdminRepository {list, show, items}` (read-only) = `ModerationRepository.people?`; `createModerationRepository(db, door, people)`, `createMemoryModerationRepository(door, people)`; `createAccountsAdminRepository(db, accountsAdminRulesOf(content, REFRESH_TOKEN_TTL_S))`;
  `SocialAdmin.levelOf`. Audit `params` of `accounts_list`: `{kind, order, offset, search}`, never the text.
