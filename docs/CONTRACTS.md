# RonnAge – package contracts

Technical contract between workspace packages (state after M0). The public contract is what each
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
  keeps `pathname` for both the HTTP matchmaking calls and the WebSocket URLs.
- **Zod 4:** `z.record(key, value)` takes two arguments. Use `z.strictObject` and `z.url()`/`z.uuid()`
  (top-level format helpers). The issue type is `z.core.$ZodIssue`.
- **Metrics:** `prom-client` is deprecated upstream ("replaced by @prometheus-io/client"), so the
  server depends on `@prometheus-io/client` 0.16.1. It has the same API (`Registry`, `Histogram`,
  `Gauge`, `collectDefaultMetrics`).
- **Server production build:** `tsup` bundles `@ronnage/*` and leaves npm dependencies external.
  `npx --yes pnpm@12.30.1 --filter @ronnage/server deploy --prod <dir>` works with no extra
  config and produces a prod-only `node_modules` (verified). Run migrations through
  `drizzle-orm/node-postgres/migrator`; drizzle-kit is a devDependency only.
- **App version:** `import v from '../../../version.json' with { type: 'json' }` works in tsc, tsx
  and the tsup bundle (verified). The client gets `__APP_VERSION__` from a Vite `define`
  (already in `apps/client/vite.config.ts`).

## Packages and contracts

| Package                   | Path                    | Public contract (src/index.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@ronnage/sim`            | packages/sim            | Core: `EntityId`, `ComponentDef`/`defineComponent`, `World`/`createWorld(bus?)`, `SimEvents` (augmentable) / `EventBus`/`createEventBus`, `Rng`/`createRng(seed)`, `Clock`/`ManualClock`/`createManualClock`, `SimContext`, `PHASES`/`SystemDef`/`Scheduler`/`createScheduler`, `Command`/`CommandHandler`/`CommandResult`, `GameModule` (PRD §5), `ModuleRegistry`/`createModuleRegistry`/`ModuleRegistryError`, `Simulation`/`createSimulation(options)`/`TickReport`/`SimConfigError`, `GAME_MODULES` (empty in M0), `xoshiro128ss` (raw generator, for reference-vector tests). `modules/_template` is not registered. Subpath `@ronnage/sim/testing`: `createTestContent`, `createTestSimulation`, `runTicks`, `eventLog`. |
| `@ronnage/protocol`       | packages/protocol       | `PROTOCOL_VERSION`, `ZONE_ROOM_NAME`, `COLYSEUS_PATH_PREFIX`, `JoinOptionsSchema`, `CLIENT_MESSAGE_SCHEMAS` (all PRD §9 C→S messages), `ClientMessage<K>`, `parseClientMessage`, `ERROR_CODES` (`{code, i18nKey}`), `findErrorByCode`, `parseJoinOptions`, `CLIENT_MESSAGE_RATE_LIMITS`, `PROTOCOL_LIMITS`, `CHAT_CHANNELS`, `ServerMessages`/`ServerMessage<K>` (S→C payload types incl. `welcome`, `error`).                                                                                                                                                                                                                                                                                                                  |
| `@ronnage/content-schema` | packages/content-schema | Id schemas (`MobId`…), `I18nKey`, entity schemas (`MobSchema`, `ItemSchema`, `SkillSchema`, `DropTableSchema`, `ZoneSchema`, `ClassSchema`, `ShopSchema`), `BalanceSchema`, `I18nCatalogSchema`, `CurrencyId`, `CONTENT_COLLECTIONS` (bundle key = content folder), `CONTENT_ID_PREFIXES`, `ContentBundleSchema`/`ContentBundle`, `parseContentBundle`. `balance.currency` is required.                                                                                                                                                                                                                                                                                                                                         |
| `@ronnage/shared`         | packages/shared         | `xpToNext(level, curve)`, `buildXpTable(curve)`, `levelForTotalXp(xp, curve)`, `totalXpForLevel(level, curve)`: pure functions driven by `balance.yaml`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `@ronnage/content-build`  | tools/content-build     | `checkContent(dir)`, `buildContent({contentDir, outFile})` → `ContentResult`, `formatIssues`, `ContentIssue` (with optional `line`), `checkIcuMessage`, `flattenCatalog`, `REQUIRED_I18N_KEYS`. CLI: `src/cli.ts check\|build`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `@ronnage/sim-runner`     | tools/sim-runner        | `Invariant`, `runSimulation(options)` → `RunResult` (`eventCount`, FNV-1a `digest`), `DEFAULT_INVARIANTS`, `SIM_ERROR`, `RunOptions.maxViolations`. CLI: `src/cli.ts --ticks --seed --tick-ms\|--hz --bundle --help`; exit 0 OK, 1 violation/sim error, 2 bad args/bundle.                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `@ronnage/server`         | apps/server             | Leaf. `src/config.ts` holds the env contract (below).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `@ronnage/client`         | apps/client             | Leaf. Vite config with the `/ws` and `/health` proxy plus `__APP_VERSION__`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `@ronnage/loadtest`       | tools/loadtest          | Placeholder until M6.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `@ronnage/eslint-config`  | tools/eslint-config     | Root-owned. Shared ESLint flat config (TS 6 for typescript-eslint).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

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
- Determinism is enforced by ESLint for `packages/sim/**` and `tools/sim-runner/src/index.ts`:
  `Date`, `performance`, `crypto`, `process`, timers and `Math.random` are lint errors there.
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

- **Room and join:** room name `zone`. Join options: `{ protocolVersion: PROTOCOL_VERSION }`.
  `onAuth` validates them with `parseJoinOptions`: a version mismatch (or missing join options) is
  rejected with `ServerError(4001, 'error.outdated_client')`, other malformed options with
  `ServerError(4002, 'error.invalid_message')`.
- **Error codes vs close codes:** our `ERROR_CODES` (4001-4004, 4500) overlap Colyseus' own
  WebSocket close codes (4001 = SERVER_SHUTDOWN, 4002 = WITH_ERROR, ...). Protocol codes are only
  meaningful in a rejected join or an `error` message `{code, i18nKey}`; a leave/close code after a
  successful join is always a Colyseus code. To kick a joined client, send `error` first, then close;
  never `client.leave(<protocol code>)`.
- **Server messages (M0):** `welcome` `{protocolVersion, serverVersion, tickRateHz}` on join;
  `error` `{code, i18nKey}` for an invalid message (the client stays connected). Rate limits:
  one token bucket per client and message type (`CLIENT_MESSAGE_RATE_LIMITS`, unknown types share
  a 2/s bucket, checked before validation); excess messages are dropped and answered with
  `error.rate_limited` at most once per second per type. Colyseus' `maxMessagesPerSecond`
  (disconnect) is set to twice the sum of all limits. Zone state:
  `{zoneId, tick, playerCount}` (`zoneId` is a content id, e.g. `zone.greenhollow`).
- **Public entrypoint:** the client container (nginx, port 8080) serves the SPA and proxies:
  - `/ws/` → `server:2567/` with the prefix stripped and WebSocket upgrade on.
  - `/health` → `server:2567/health`.
  - The client connects to `` `${location.origin}/ws` ``.
  - Vite dev on 127.0.0.1:5173 proxies the same way to `RONNAGE_SERVER_URL` (default `http://127.0.0.1:2567`).
- **Health:** `GET /health` → `{ status: 'ok'|'degraded', version, db: 'ok'|'down' }`. It returns
  200, or 503 when the DB is down.
- **Metrics:** `GET /metrics` is served on a **separate listener** `METRICS_PORT` (9464). Serving
  it on 2567 would expose it publicly as `/ws/metrics` through the prefix-stripping proxy. In
  compose it binds to `METRICS_HOST=server-metrics`, an alias that exists only on `ronnage_obs`,
  so Prometheus scrapes `server-metrics:9464` while the client container (on `ronnage_net`)
  cannot reach it. Per-type message rate limits are counted in `ronnage_msgs_rate_limited_total`.
- **Server env** (`apps/server/src/config.ts`, Zod, fail fast):

  | Variable         | Default                                                                                       |
  | ---------------- | --------------------------------------------------------------------------------------------- |
  | `NODE_ENV`       | `development`                                                                                 |
  | `HOST`           | `0.0.0.0`                                                                                     |
  | `PORT`           | `2567`                                                                                        |
  | `METRICS_PORT`   | `9464`                                                                                        |
  | `METRICS_HOST`   | unset = `HOST` (compose: `server-metrics`)                                                    |
  | `DATABASE_URL`   | `postgres://ronnage:ronnage@localhost:5432/ronnage`                                           |
  | `CONTENT_BUNDLE` | `content/dist/content.bundle.json` (relative to cwd; the dev script defaults it to `../../…`) |
  | `MIGRATIONS_DIR` | `drizzle` (relative to cwd)                                                                   |
  | `LOG_LEVEL`      | `info`                                                                                        |
  | `TICK_RATE_HZ`   | `10`                                                                                          |

  Compose defaults: user/db `ronnage`, password from `POSTGRES_PASSWORD` (dev default `ronnage`).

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
  - `ui.connecting`, `ui.connected`, `ui.disconnected`
  - `ui.players_online`: ICU plural with `one`/`few`/`other`
  - every `ERROR_CODES[*].i18nKey` (`error.outdated_client`, `error.invalid_message`,
    `error.rate_limited`, `error.unauthorized`, `error.server_error`)
  - `error.server_unavailable`, `error.webgl_unavailable`

  `REQUIRED_I18N_KEYS` in tools/content-build is built from this client list plus all
  `ERROR_CODES` keys, so `content:check` fails when one is missing. The client bakes the catalog
  from the content bundle (`bundle.i18n.cs`) into its build.

## Commands

Run everything from the repo root (`P="npx --yes pnpm@12.30.1"`).

| Goal                        | Command                                                                                                                                                                             |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Typecheck one package       | `$P --filter @ronnage/sim run typecheck` (or `cd packages/sim && ../../node_modules/.bin/tsc -p tsconfig.json`)                                                                     |
| Test one package            | `$P vitest run --project sim`. Project names: `sim`, `protocol`, `shared`, `content-schema`, `content-build`, `sim-runner`, `server`, `client`. Or `$P --filter @ronnage/sim test`. |
| Lint (whole repo or a path) | `$P lint`, `$P exec eslint packages/sim`                                                                                                                                            |
| Boundaries                  | `$P lint:boundaries`                                                                                                                                                                |
| Content                     | `$P content:check`, `$P content:build` (writes `content/dist/content.bundle.json`)                                                                                                  |
| Sim runner                  | `$P sim:run` (builds the bundle first; extra args: `$P sim:run -- --ticks 500 --seed 7`)                                                                                            |
| Everything CI runs          | `$P check` (typecheck → lint → lint:boundaries → format:check → content:check → test → build → sim:run)                                                                             |

Tests live next to the code as `src/**/*.test.ts` (or `test/**/*.test.ts`). They must be
deterministic: seeded `Rng` and `ManualClock`, no wall clock, no network unless gated by an env var
(DB tests: `DATABASE_URL=postgres://ronnage:ronnage@localhost:5432/ronnage $P --filter @ronnage/server test`).
