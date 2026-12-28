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

| Export                                                                                     | Popis                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `discoveryModule`                                                                          | Definice modulu pro `modules/registry.ts`.                                                                                                                                                                       |
| `Discoveries`                                                                              | Komponenta `discovery.discoveries` (mimo modul jen ke čtení).                                                                                                                                                    |
| `discoveriesOf(world, content, entity)`                                                    | `{ waystones, landmarks }` seřazené vzestupně, kameny včetně `known_by_default` zóny. Čisté čtení.                                                                                                               |
| `hasDiscoveredWaystone(world, content, entity, id)`                                        | `true`, když postava kámen zná (uložený nebo `known_by_default`).                                                                                                                                                |
| `learnWaystone(ctx, entity, id)`                                                           | Kámen, který postavě někdo ukázal (`quest.teaches`, volá `quests` při přijetí): zapamatuje se a vydá `discovery.found` s 0 XP jako u nalezeného, takže ho server uloží. `false` = neznámý kámen, nebo ho už zná. |
| `DISCOVERY_COMMANDS`, `DISCOVERY_ERRORS`, `SIM_DISCOVERY_KINDS`                            | Typ příkazu `discovery.restore`, kódy `reason` a druhy objevů (`waystone`, `landmark`, od P1 `find`; shodné s DB, protokol má v `DISCOVERY_KINDS` jen první dva).                                                |
| `addFind(ctx, entity, id, day)`, `findsOf(world, entity)`                                  | P1: nález, který nechal odliv (`zone.tide.finds.ids`): zapamatuje ho s dnem a vydá `discovery.found {kind: 'find', xp: 0}`; `{ ids, lastDay }`. Kdy, kde a který je na řadě, řekne volající.                     |
| `openFindOf(ctx, entity, day)`, `areFindsKnown(ctx, entity)`, `findPlaceOfDay(day, count)` | P1: `{ id, place, x, z }` nálezu dne, `null` = dnes nic (už ho má, má všechny, bot, zóna bez nálezů, uložené se nepodařilo načíst); jestli se vůbec ví, co má; pořadí místa dne.                                 |

## Komponenty

| Komponenta (`defineComponent`) | Pole                                         | Popis                                                                                                                                                       |
| ------------------------------ | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `discovery.discoveries`        | `waystones: string[]`, `landmarks: string[]` | Uložené objevy (seřazené, bez duplicit); `known_by_default` kameny se nikdy neukládají (přidá je dotaz).                                                    |
| `discovery.entered`            | `tick: number`                               | Interní: tick vstupu entity. Sken entitu v tomto ticku přeskočí, protože `discovery.restore` z handleru `player_entered` doběhne až v dalším.               |
| `discovery.unknown`            | (prázdná)                                    | Interní (oprava z revize): uložené objevy se nepodařilo načíst (`restore {unknown: true}`). Sken entitu přeskakuje, dokud ho restore bez `unknown` nezruší. |

## Příkazy

| Typ příkazu         | Payload                                              | Zdroj                           | Chyby (`reason`), v pořadí kontrol            |
| ------------------- | ---------------------------------------------------- | ------------------------------- | --------------------------------------------- |
| `discovery.restore` | `{ entity, waystones, landmarks, unknown?, finds? }` | jen server (actor `null`), M6.2 | `forbidden` → `invalid_payload` → `not_found` |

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

## Nálezy odlivu (P1)

`finds.ts`: **jeden denně, vždy další, který postava nemá, bez XP a od 1. úrovně.** Den je den zakázek (04:00 v Praze) a říká ho volající: `quests/use.ts` podle něj odpoví na `quest_use` předmětu `FIND_OBJECT_ID`
(`tide_find`) běžným kanálem, bez úkolu a bez otevřeného deníku. Místo dne je pro všechny stejné (`findPlaceOfDay`: krok 7 mezi šestnácti místy, každé jednou za šestnáct dní), věc má každý svou. Když se den
změní pod rukama, práce skončí `cancelled` a další věc leží jinde. Nic se nenajde, dokud se neví, co má postava uložené (`discovery.unknown` → `unavailable`).

**Právě jednou** drží tři věci: komponenta `Finds` v simulaci, klíč tabulky `character_discovery (postava, zóna, druh, id)` a nezapsané řádky v `ZoneWorld`, které přežijí odchod i návrat a zkoušejí se znovu při
každém autosave a naposledy při údržbě a vypnutí serveru (`settled`; totéž platí pro kameny a místa). `find_found` dostane vlastník až po zápisu, `finds` po každém `self` (až jsou objevy načtené), po nálezu, i když zápis selhal, a po změně dne. Řádek nese čas nálezu; když den v simulaci
o tick zaostal za hodinami, uloží se konec toho dne, za který věc byla.
Řádky zapsané právě teď si `ZoneWorld` ještě jeden až dva autosave pamatuje a přidá je k návratu postavy: při pomalé databázi se uložené mohlo přečíst dřív, než zápis dojel, a věc by na písku ležela znovu.

## Události

| Událost (`SimEvents`) | Payload                                            | Kdo ji emituje              | Kdo poslouchá                                                                 |
| --------------------- | -------------------------------------------------- | --------------------------- | ----------------------------------------------------------------------------- |
| `discovery.found`     | `{ entity, kind, id, xp, day? }` (`day` jen nález) | `discovery.scan`, `addFind` | server (`ZoneWorld`: zápis do DB, pak `discovery_found`), metriky, sim-runner |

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
- P1: `quests/finds.test.ts` (den, pořadí, plná sbírka, dva hráči, neznámé objevy, den pod rukama), `apps/server/test/zone-room-finds.test.ts` (nový server, výpadek spojení, chyba zápisu i čtení, dvě stránky,
  dvě postavy účtu, čtvrtá ráno), záznam `server-tide-find`, `tools/content-build/src/finds.test.ts` (texty, co přinese výlet člunem na 1. úrovni).
- sim-runner scénář `world`: invariant `discovery_monotonic` (postava během běhu žádný objev
  neztratí).
