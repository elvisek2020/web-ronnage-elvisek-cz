# Modul `<id>`

> Šablona dokumentace herního modulu. Zkopíruj ji jako `docs/modules/<id>.md` a vyplň.
> Kód šablony modulu je v `packages/sim/src/modules/_template/` (registrovaný není).

## Účel

Jednou až dvěma větami: co modul řeší a co záměrně neřeší.

## Závislosti

- `dependsOn`: moduly, které musí být zaregistrované a inicializované dřív (např. `stats`).
- Obsah: sekce content bundlu, které modul čte (`contentSchemas`, např. `drop_tables`).

## Komponenty

| Komponenta (`defineComponent`) | Pole            | Popis |
| ------------------------------ | --------------- | ----- |
| `<id>.example`                 | `value: number` | …     |

Hodnotu komponenty nikdy neměň uvnitř objektu, vždy zapiš novou přes `world.add`: `aoi` i projekce místnosti podle téhož objektu poznají, že se nic nezměnilo. `world.query` vrací
tentýž seznam, dokud některou z komponent nikdo nezískal ani neztratil; seznam jen čti (typ je `readonly`). Pamatuje-li si systém něco mezi ticky, píše do paměti jen on, výsledek
na ní nezávisí a hlídá to test proti výpočtu od nuly ([ADR 0101](../adr/0101-the-same-object-means-no-change.md)).

## Příkazy

| Typ příkazu | Payload      | Zdroj (C→S zpráva z `@ronnage/protocol`) | Chyby (`reason`)  |
| ----------- | ------------ | ---------------------------------------- | ----------------- |
| `<id>.do_x` | `{ target }` | `do_x`                                   | `invalid_actor` … |

## Události

| Událost (`SimEvents`) | Payload              | Kdo ji emituje  | Kdo poslouchá (známé moduly) |
| --------------------- | -------------------- | --------------- | ---------------------------- |
| `<id>.happened`       | `{ entity, amount }` | systém / příkaz | `progression`, persistence   |

Změna payloadu existující události = nová událost (nová verze), nikdy tichá změna.

## Systémy

| Systém        | Fáze     | Pořadí | Co dělá |
| ------------- | -------- | ------ | ------- |
| `<id>.tick_x` | `update` | 0      | …       |

## Data a balanc

- YAML soubory v `content/…`, schéma v `packages/content-schema`.
- Konstanty v `content/balance.yaml`, vzorce v `packages/shared/src/formulas.ts`. Žádná magická čísla v kódu.
- i18n klíče hráčských textů v `content/i18n/cs.yaml`.

## Testy

- Scénáře ve `packages/sim/src/modules/<id>/*.test.ts` se seedovaným `Rng` a `ManualClock`
  ve stylu „given seed 42 …, when …, then …“ (vzor: `_template/template.test.ts`).
- Pomocníci z `@ronnage/sim/testing`: `createTestContent()` (nejmenší platný content bundle),
  `createTestSimulation({ modules, seed })`, `runTicks(sim, n)`, `eventLog(reports)`.
- Invarianty pro `tools/sim-runner` (pokud modul nějaké zavádí, např. „HP nikdy pod 0“).

## Postup přidání nového modulu (PRD §11)

1. Zkopíruj `packages/sim/src/modules/_template/` do `packages/sim/src/modules/<id>/` a přejmenuj
   id (`_template.*` → `<id>.*`) v příkazech, událostech, komponentách a systémech. Id modulu je
   snake_case, příkazy, systémy a komponenty mají tvar `<id>.<snake_case>` (registr jinak hlásí `invalid_id`).
2. Příkazy, které posílá klient, dostanou Zod schéma v `packages/protocol` (C→S zpráva + rate
   limit). Události deklaruj v `events.ts` rozšířením `SimEvents`, komponenty v `components.ts`.
3. Potřebuje-li modul obsah, přidej schéma do `packages/content-schema`, ukázkový YAML do
   `content/` a texty do `content/i18n/cs.yaml`.
4. Zaregistruj modul v `packages/sim/src/modules/registry.ts` (`GAME_MODULES`) a deklaruj `dependsOn`.
5. Má-li modul co říct hráči nebo ukládat, připoj ho k místnosti jako funkci serveru
   (`apps/server/src/features/<id>/feature.ts`, [host.md](host.md)). `ZoneRoom.ts` se kvůli tomu neotevírá.
6. Má-li ho hráč vidět nebo ovládat, přidej funkci klienta (`apps/client/src/features/<id>/feature.ts`: zprávy, okno, `Esc`, klik, `F`,
   vrstva 3D světa, [client-host.md](client-host.md)). `app.ts`, `net/connection.ts` ani `render/world-view.ts` se kvůli tomu neotevírají.
   Celý postup pro obě strany je v [host.md](host.md#celá-funkce-na-obou-stranách).
7. Napiš testy scénářů a scény do záznamu serveru i klienta a ověř:
   `pnpm test && pnpm content:check && pnpm lint:boundaries`.
8. Vyplň tento dokument jako `docs/modules/<id>.md`. Doplň části Server a Klient níž, když je funkce má.

## Server a klient

Jen když má modul funkci mimo simulaci:

| Otázka                                            | Server (`RoomFeature`)                | Klient (`ClientFeaturePart`)                 |
| ------------------------------------------------- | ------------------------------------- | -------------------------------------------- |
| Které zprávy vlastní                              | `commands`, `messages`                | `messages`, `hears`                          |
| Co se stane po vstupu, převzetí a návratu spojení | `joinState`                           | `selfReady`                                  |
| Co skončí a kvůli čemu                            | `release` (vyjmenované příčiny)       | `roomChanged`, `died`, `dispose`             |
| Který jiný záměr hráče ji ukončí                  | rozhoduje simulace                    | `otherIntent`                                |
| Co se ukládá a kdo na to při vypnutí čeká         | `load`, `settle`, `settleBeforeSaves` | –                                            |
| Okno, `Esc`, klik, `F`, věc ve světě (rozsah id)  | –                                     | `windows`, `escape`, `picks`, `keys`, vrstva |
| Tokeny, které dává a bere                         | `rooms/host/tokens.ts`, `public.ts`   | `host/tokens.ts`, `public.ts`                |

**Zakázáno:** importovat interní soubory jiného modulu (jen jeho `index.ts`), sahat ze sim
na DB, síť nebo souborový systém, měnit existující události bez nové verze.
