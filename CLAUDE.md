# CLAUDE.md – pravidla projektu RonnAge

## Kontext

RonnAge je prohlížečová MMORPG s tab-target bojem, mechanikami inspirovaná Lineage II, ale ve
**vlastním světě**. Stack: TypeScript strict (ESM, Node 26), Colyseus 0.18 + Schema 5,
three r187, PostgreSQL + Drizzle, Zod 4, pnpm workspaces. Hra je česky, kód anglicky.

- PRD a research: `_docs/` (jen lokálně, je v `.gitignore`). Kontrakty balíčků: `docs/CONTRACTS.md`.
- Rozhodnutí: `docs/adr/`. Dokumentace modulů: `docs/modules/<id>.md`.
- Aktuální milník a tabulka milníků: `README.md`.

## Architektonická pravidla (MUST)

- **Herní logika jen v `packages/sim`.** Sim je čistý TS bez I/O: žádné importy colyseus, pg,
  drizzle, pino, three, `fs` ani `node:*`. Čas a náhoda jen přes injektovaný `Clock` a `Rng`
  (`Date`, `Math.random`, `performance`, časovače a `crypto` v sim hlídá `pnpm lint`).
- **Moduly** (`packages/sim/src/modules/<id>/`) komunikují jen přes `EventBus` a veřejné
  `index.ts`. Nikdy neimportuj interní soubor jiného modulu.
- **Server je autoritativní:** klient posílá záměry, nikdy výsledky. `ZoneRoom` je tenký
  adaptér: validace Zodem → příkaz simulace → projekce stavu do Schema.
- **Každá C→S zpráva** má Zod schéma v `packages/protocol` a rate limit
  (`CLIENT_MESSAGE_RATE_LIMITS`, vynucuje `ZoneRoom`). Chyby se vrací jako
  `{code, i18nKey}`. Nekompatibilní změna protokolu = zvýšit `PROTOCOL_VERSION`.
- **Obsah** (moby, itemy, skilly, dropy, čísla) jen v `content/**/*.yaml`. Vzorce
  v `packages/shared/src/formulas.ts`, konstanty v `content/balance.yaml`. Žádná magická čísla v kódu.
- **Hráčské texty jen přes i18n klíče** v `content/i18n/cs.yaml` (ICU MessageFormat, čeština
  má tři plurálové tvary `one`/`few`/`other`).
- **Klient** (`apps/client`) jen renderuje a posílá záměry. Neimportuje `@ronnage/sim` ani server.
- Pohyb předmětů a měny jen přes InventoryService v DB transakci + ledger (od M5).
- Hranice hlídá `pnpm lint:boundaries` (dependency-cruiser, `.dependency-cruiser.cjs`).

## Jak přidat herní systém

Postupuj podle `docs/modules/_template.md`: zkopíruj `packages/sim/src/modules/_template`,
přidej schémata (protocol, content-schema), zaregistruj modul v
`packages/sim/src/modules/registry.ts`, napiš testy a `docs/modules/<id>.md`.

## Příkazy

pnpm není nainstalované globálně a Node 26 nemá corepack. Spouštěj ho přes npx (verze je
v `packageManager` v `package.json`):

```bash
alias pnpm='npx --yes pnpm@12.30.1'
```

| Příkaz                                      | Co dělá                                                                                                    |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `pnpm install`                              | instalace (CI: `--frozen-lockfile`)                                                                        |
| `pnpm dev`                                  | postgres v Dockeru + content build + server (tsx watch) + klient (Vite)                                    |
| `pnpm check`                                | vše, co spouští CI (typecheck → lint → boundaries → format:check → content:check → test → build → sim:run) |
| `pnpm typecheck`                            | `tsc` (TS 7) ve všech balíčcích                                                                            |
| `pnpm lint` / `pnpm format`                 | ESLint / Prettier (`pnpm format:check` jen kontroluje)                                                     |
| `pnpm lint:boundaries`                      | hranice modulů (dependency-cruiser)                                                                        |
| `pnpm content:check` / `pnpm content:build` | validace YAML a referencí / zápis `content/dist/content.bundle.json`                                       |
| `pnpm test`                                 | Vitest (projekty: `pnpm vitest run --project sim` apod.)                                                   |
| `pnpm build`                                | content bundle + build serveru (tsup) a klienta (Vite)                                                     |
| `pnpm sim:run`                              | content build + headless simulace s invarianty (`pnpm sim:run -- --ticks 500 --seed 7`)                    |
| `pnpm db:generate` / `pnpm db:migrate`      | Drizzle migrace (`apps/server/drizzle`, commitují se)                                                      |

Docker: `docker compose up -d --build` (dev, klient na http://127.0.0.1:8080),
`--profile observability` přidá Prometheus, Grafanu (127.0.0.1:3000) a Loki.

## Integrační konstanty

- Room `zone`. Join options `{ protocolVersion }`. Nesoulad verze → join odmítnut v `onAuth`
  přes `ServerError(4001, 'error.outdated_client')`.
- Kódy z `ERROR_CODES` se kryjí s close kódy Colyseus (4001 = SERVER_SHUTDOWN). Platí jen
  v odmítnutém joinu nebo ve zprávě `error` `{code, i18nKey}`; po joinu nikdy `client.leave(<kód>)`,
  nejdřív pošli `error`, pak zavři spojení (viz `docs/CONTRACTS.md`).
- Veřejný vstup je jen kontejner `client` (nginx :8080): `/ws/` → `server:2567` (bez prefixu,
  websockety), `/health` → server. Klient se připojuje na `` `${location.origin}/ws` ``.
- `GET /health` → `{status, version, db}`, při výpadku DB 503. `/metrics` jen na interním
  listeneru `METRICS_PORT` 9464 (v compose jen v síti `ronnage_obs`), nikdy přes veřejný vstup.
- Server tiká 10 Hz (`TICK_RATE_HZ`). Konfigurace z env validovaná Zodem v `apps/server/src/config.ts`.

## Workflow

- Před změnou modulu si přečti `docs/modules/<id>.md` a relevantní ADR.
- Malé kroky: jeden milník = více PR, každý PR s testy. Testy jsou deterministické (seed, `ManualClock`).
- Před commitem: `pnpm check` (minimálně `pnpm test && pnpm content:check && pnpm lint:boundaries`).
- Architektonickou změnu zapiš jako ADR do `docs/adr/`.
- Verze aplikace je CalVer `RRRRMMDD.HHMM` v `/version.json`. Při vydání ji zvyš: server ji
  vrací v `/health`, klient ji má zapečenou v buildu a ukazuje v rohu.
- Commit, push ani změnu git konfigurace nedělej bez výslovného pokynu.
- Jazyk: README, CLAUDE.md, ADR a dokumentace modulů česky. Identifikátory, komentáře v kódu
  a commit messages anglicky.

## Docker konvence

- Non-root, `read_only: true` + `tmpfs`, `cap_drop: [ALL]`, `no-new-privileges`, `mem_limit`,
  `pids_limit`, healthcheck v Dockerfile i compose (node image nemá curl → `node -e "fetch(…)"`).
- Sítě `internal: true`. DB jen v síti se serverem. Lokálně se publikuje jen na `127.0.0.1`.
- Nikdy `docker.sock`, `privileged`, `network_mode: host`. Tajné údaje jen v `.env` (commituje se `.env.example`).

## Zákazy

- Žádné názvy, texty, lore, data ani kód z Lineage II / L2J (ADR 0004). Vymýšlej vlastní.
- Neupgraduj major (u Colyseus a three ani minor) verze závislostí bez ADR.
- Neměň `PROTOCOL_VERSION` ani DB schéma bez migrace a poznámky.
- Žádné hráčské texty natvrdo v kódu.
