# ADR 0001: Technologický stack

- **Stav:** přijato
- **Datum:** 2026-12-20

## Kontext

RonnAge je prohlížečová MMORPG s tab-target bojem pro 100–300 souběžných hráčů. Server musí
být autoritativní (dosah, cooldowny, damage i drop počítá on), klient jen zobrazuje stav
a posílá záměry. Vývoj probíhá převážně přes Claude Code, takže stack má být jednotný, dobře
typovaný a s co nejméně vlastní síťové infrastruktury.

## Rozhodnutí

| Vrstva         | Volba                                             | Verze (pin)                         |
| -------------- | ------------------------------------------------- | ----------------------------------- |
| Runtime        | Node.js                                           | 26 LTS (`.nvmrc`, `engines`)        |
| Jazyk          | TypeScript strict, ESM                            | `tsc` 7.1 (typecheck)               |
| Monorepo       | pnpm workspaces                                   | pnpm 12.30.1 (`packageManager`)     |
| Game server    | Colyseus (`@colyseus/core`, `ws-transport`)       | `~0.18.x`                           |
| Synchronizace  | `@colyseus/schema` (builder `schema()` + `t.*`)   | `^5.0.53` (min. 5.0.34)             |
| Klient         | Vite + three (klasický `WebGLRenderer`) + HTML UI | three `~0.187.0`, Vite 8            |
| Klient SDK     | `@colyseus/sdk`                                   | `~0.18.x`                           |
| Validace       | Zod (zprávy, obsah, konfigurace)                  | 4.x                                 |
| DB a migrace   | PostgreSQL + Drizzle ORM + node-postgres          | Postgres 19, drizzle-orm 0.45       |
| Obsah          | YAML validovaný Zodem, build do JSON bundlu       | `yaml` 2.x                          |
| Testy          | Vitest (projekty v kořenovém `vitest.config.ts`)  | 5.x                                 |
| Lint           | ESLint flat config + typescript-eslint, Prettier  | ESLint 10                           |
| Hranice modulů | dependency-cruiser                                | 18.x                                |
| Logy a metriky | pino (JSON), `@prometheus-io/client`              | Prometheus, Grafana, Loki v compose |

Doplňující rozhodnutí:

- **Interní balíčky exportují zdrojový TS** (`exports` → `./src/index.ts`). Vite, Vitest
  a tsx je čtou napřímo. Produkční build serveru je bundle přes tsup: balíčky `@ronnage/*`
  jsou uvnitř, npm závislosti zůstávají externí a do image jdou přes `pnpm deploy --prod`.
- **Dvě verze TypeScriptu.** `tsc` 7 nemá JS compiler API, typescript-eslint proto běží
  na TS 6.0 izolovaném v `tools/eslint-config`. V tsconfigu nepoužívej volby, které zná jen TS 7.
- **`@prometheus-io/client` místo `prom-client`.** prom-client je upstream deprecated, nástupce má stejné API.
- **Bez dekorátorů.** Schema 5 se píše builderem `schema({...}, 'Name')`, takže není potřeba
  `experimentalDecorators` ani `useDefineForClassFields: false`.
- **Session ukládá jen hash tokenu.** Tabulka `session` má místo `token` z PRD sloupec
  `token_hash` (SHA-256 neprůhledného tokenu). Únik databáze tak neprozradí použitelné tokeny.
  Řádky se nemění (rotace = nový řádek), proto `session` nemá sloupec `version`.
- **Chybové kódy protokolu (4001–4004, 4500) se kryjí s close kódy Colyseus** (4001 =
  SERVER_SHUTDOWN). Kód z `ERROR_CODES` proto platí jen v odmítnutém joinu (`ServerError`)
  nebo ve zprávě `error`; close kód po úspěšném joinu klient vždy bere jako kód Colyseus.
- Redis (presence pro víc procesů) až ve fázi F3+.

## Důsledky

- Jeden jazyk a sdílené typy v celém repu, protokol i obsah jsou typově kontrolované na obou stranách.
- Colyseus a three mají breaking changes mezi minor verzemi, proto jsou pinované tildou
  a upgrade major/minor verze vyžaduje nové ADR.
- Render lze později vyměnit bez dopadu na server, protože klient neobsahuje herní pravidla.
