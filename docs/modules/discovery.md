# Modul `discovery`

Kód: `packages/sim/src/modules/discovery/`. Rozhodnutí: [ADR 0040](../adr/0040-waystones-discovery.md),
specifikace: [M6.2 §6.2](../milestones/M6.2.md), bible světa
[§6 a §8](../world/greenhollow-world.md).

## Účel

Co která hráčská postava ve světě našla: cestovní kameny (přiblížení na
`balance.world.waystone_discover_radius_m`, 8 m) a oblasti s `discover` (skrytá místa s jednorázovým
XP) nebo `vista` (vyhlídky, kamera jen v klientovi). Objevy se nikdy nezapomínají; po spawnu je
z DB vrátí důvěryhodný příkaz `discovery.restore` a server ukládá každý nový `discovery.found`
(`INSERT … ON CONFLICT DO NOTHING`, tabulka `character_discovery`). Modul `travel` objevy čte přes
veřejné dotazy. Neřeší cestování, mlhu mapy (zůstává v prohlížeči) ani více zón (M6.3).

## Závislosti

- `dependsOn`: `['spatial', 'presence', 'vitals', 'progression']` – `Position`, `InZone`
  (spatial), událost `presence.player_entered` a komponenta `Player` (presence), `isAlive`
  (vitals), `grantXp` (progression). Vše přes `index.ts` a `EventBus`.
- Obsah (`contentSchemas`): `zones` (`waystones`, `areas[].discover|vista`) a nepovinné
  `balance.world` (bez něj je skenování vypnuté).

## Veřejné rozhraní (`index.ts`)

| Export                                                          | Popis                                                                                                             |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `discoveryModule`                                               | Definice modulu pro `modules/registry.ts`.                                                                        |
| `Discoveries`                                                   | Komponenta `discovery.discoveries` (mimo modul jen ke čtení).                                                     |
| `discoveriesOf(world, content, entity)`                         | `{ waystones, landmarks }` seřazené vzestupně, kameny včetně `known_by_default` zóny. Čisté čtení.                |
| `hasDiscoveredWaystone(world, content, entity, id)`             | `true`, když postava kámen zná (uložený nebo `known_by_default`).                                                 |
| `DISCOVERY_COMMANDS`, `DISCOVERY_ERRORS`, `SIM_DISCOVERY_KINDS` | Typ příkazu `discovery.restore`, kódy `reason` a druhy objevů (`waystone`, `landmark`, shodné s protokolem a DB). |

## Komponenty

| Komponenta (`defineComponent`) | Pole                                         | Popis                                                                                                                                                       |
| ------------------------------ | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `discovery.discoveries`        | `waystones: string[]`, `landmarks: string[]` | Uložené objevy (seřazené, bez duplicit); `known_by_default` kameny se nikdy neukládají (přidá je dotaz).                                                    |
| `discovery.entered`            | `tick: number`                               | Interní: tick vstupu entity. Sken entitu v tomto ticku přeskočí, protože `discovery.restore` z handleru `player_entered` doběhne až v dalším.               |
| `discovery.unknown`            | (prázdná)                                    | Interní (oprava z revize): uložené objevy se nepodařilo načíst (`restore {unknown: true}`). Sken entitu přeskakuje, dokud ho restore bez `unknown` nezruší. |

## Příkazy

| Typ příkazu         | Payload                                      | Zdroj                           | Chyby (`reason`), v pořadí kontrol            |
| ------------------- | -------------------------------------------- | ------------------------------- | --------------------------------------------- |
| `discovery.restore` | `{ entity, waystones, landmarks, unknown? }` | jen server (actor `null`), M6.2 | `forbidden` → `invalid_payload` → `not_found` |

`discovery.restore` (ADR 0040 §6): `actor !== null` → `forbidden`; payload není přesně `{entity:
int ≥ 1, waystones: string[] (≤ 256), landmarks: string[] (≤ 256), unknown?: boolean}` →
`invalid_payload` (meze `WORLD_LIMITS.maxDiscoverablesPerZone` z `@ronnage/content-schema`); entita
není hráč v známé zóně → `not_found`. Jinak `Discoveries` = seřazené sjednocení dosavadních objevů
a těch id z payloadu, která v zóně existují (kameny ze `zone.waystones` bez `known_by_default`,
místa z oblastí s `discover` nebo `vista`). Neznámá id zahodí, nic nezapomene, žádnou událost
nevydá. Room ho řadí z handleru `presence.player_entered` (běží tedy na začátku dalšího ticku)
s řádky načtenými v `onAuth` a s řádky, jejichž zápis do DB ještě neproběhl. Oprava z revize: když
načtení v `onAuth` selže, room pošle `unknown: true` a entita dostane `discovery.unknown`, takže sken
pro ni nic nenachází (ani XP za místo, které už má uložené); každý autosave načtení zopakuje
a úspěšné pošle úplný restore bez `unknown`, který značku zruší a sken obnoví.

## Události

| Událost (`SimEvents`) | Payload                    | Kdo ji emituje   | Kdo poslouchá                                                                 |
| --------------------- | -------------------------- | ---------------- | ----------------------------------------------------------------------------- |
| `discovery.found`     | `{ entity, kind, id, xp }` | `discovery.scan` | server (`ZoneWorld`: zápis do DB, pak `discovery_found`), metriky, sim-runner |

Vydá se jednou za id a entitu, až po zápisu do `Discoveries` a u místa s `discover.xp > 0` až po
`progression.grantXp(ctx, entity, xp, 0, null)` (takže `progression.xp_gained` předchází).

## Systémy

| Systém           | Fáze          | Pořadí | Co dělá                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------- | ------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `discovery.scan` | `post_update` | 20     | Každých `discovery_check_interval_ticks` ticků (`tick % n === 0`, jen s `balance.world`) pro každou živou postavu s `Discoveries` (vzestupně, ne v ticku jejího vstupu): kameny do `waystone_discover_radius_m` (v pořadí obsahu), pak všechny oblasti s `discover`/`vista`, které pozici obsahují (polootevřený obdélník jako `areaAt`, všechny, ne první shoda). Nečerpá z Rng. |

## Data a balanc

- Kameny a oblasti: `content/zones/greenhollow.yaml` (`waystones`, `areas[].discover {xp}`,
  `areas[].vista`), schéma `packages/content-schema/src/world.ts`.
- Čísla: `balance.world` (`waystone_discover_radius_m` 8, `discovery_check_interval_ticks` 5).
- Texty: `waystone.<id>.name`, `area.greenhollow.<id>` a `ui.discovery.*` v `content/i18n/cs.yaml`.

## Testy

- `discovery/discovery.test.ts` na světové testovací zóně (`@ronnage/sim/testing`
  `createWorldTestSimulation`, seed 42): restore (sjednocení, zahození neznámých a výchozích id,
  chyby), sken (poloměr, interval, výchozí kámen se nehlásí, překrývající se oblasti, XP před
  událostí, mrtvý nic neobjeví, bez `balance.world` nic), spawn ve skenovacím ticku na známém místě
  nic znovu neobjeví, determinismus.
- sim-runner scénář `world`: invariant `discovery_monotonic` (postava během běhu žádný objev
  neztratí).
