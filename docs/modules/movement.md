# Modul `movement`

Kód: `packages/sim/src/modules/movement/`. Rozhodnutí: [ADR 0007](../adr/0007-map-movement-aoi.md),
[ADR 0008](../adr/0008-fair-path-search.md) (hledání omezené délkou, férový rozpočet),
specifikace: [M2 §5.3](../milestones/M2.md), změny M3: [M3 §5.1](../milestones/M3.md),
[ADR 0009](../adr/0009-mobs-combat-death.md), změny M4.2: [M4.2 §6](../milestones/M4.2.md),
[ADR 0012](../adr/0012-partial-paths-client-movement.md) (částečné cesty, důvod `detour`).

## Účel

Pohyb klikem do mapy pro každou entitu s `spatial.position` a `spatial.in_zone` (hráče teď, moby
od M3). Příkaz `movement.move_to` ověří cíl, naplánuje cestu A\* po navigační mřížce zóny
a vyhladí ji, systém `movement.advance` pak entitu po cestě každý tick posouvá. Od M3 stejnou
logiku volají herní systémy přes funkci `planMove` (přibližování v boji, chůze mobů), entity mají
vlastní rychlost (`MoveSpeed`) a mrtví se nehýbou (`Immobile`). Od M4.2 hráčův `move_to` u dlouhé
objížďky ujde jen začátek skutečné trasy (částečná cesta) místo odmítnutí. Neřeší kolize mezi
entitami (záměrně nikdy, PRD §11), rychlostní buffy (M4) ani přechody mezi zónami.

## Závislosti

- `dependsOn`: `['spatial']` (komponenty `Position`, `InZone` a navigační mřížka `navGridFor`,
  `cellAt`, `nearestWalkable`, `cellCenter`, `navRegions`, jen přes `modules/spatial/index.ts`). Na `presence`
  záměrně nezávisí, aby pohyb mohli použít i moby (ADR 0007).
- Obsah (`contentSchemas`): `zones` (rozměry, odkaz na mapu) a `balance.movement`. Mapy
  (`content.maps`) čte `spatial`.

## Veřejné rozhraní (`index.ts`)

| Export                                                        | Popis                                                                                                   |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `movementModule`                                              | Definice modulu pro `modules/registry.ts`.                                                              |
| `planMove(ctx, entity, target, options?)`                     | M3: totéž co `move_to` pro libovolnou entitu, volby `{ seq, speed, by, maxPathLengthM, allowPartial }`. |
| `stopMoving(ctx, entity, reason = 'halted')`                  | M3: zastaví jdoucí entitu (`movement.stopped`), vrací `true`; nešla-li, `false` bez události.           |
| `setImmobile(world, entity, on, by)`                          | M3: přidá / odebere `Immobile { by }`. Rozběhnutou cestu sama nezastaví (volající volá `stopMoving`).   |
| `MoveSpeed`, `Immobile`                                       | M3: komponenty `movement.speed { mps }` a `movement.immobile { by }`.                                   |
| `PlanMoveOptions`                                             | Typ voleb `planMove`.                                                                                   |
| `MovePath`, `Waypoint`                                        | Komponenta `movement.path` a typ bodu `{ x, z }`.                                                       |
| `isMoving(world, entity)`                                     | `true`, dokud má entita `MovePath` (server ji promítá jako `moving`).                                   |
| `findPath(grid, start, goal, { maxNodes, maxCost? })`         | Čistá funkce A\* nad `NavGrid`, vrací buňky cesty a počet expanzí (pro moby v M3, sim-runner a testy).  |
| `pathCostBound(maxLengthM, cellSizeM)`                        | Mez ceny mřížkové cesty pro `maxCost`: délka v buňkách × `GRID_PATH_SLACK` × 1000.                      |
| `hasLineOfSight(grid, a, b)`                                  | Přímá viditelnost úsečky po buňkách (supercover).                                                       |
| `smoothPath(grid, start, cells, goal)`                        | String pulling: z buněk A\* udělá málo rohových bodů.                                                   |
| `truncatePath(points, maxLengthM)`                            | M4.2: začátek lomené čáry dlouhý přesně `maxLengthM` (bod řezu dopočítaný na úsečce), kratší = kopie.   |
| `STEP_COST`                                                   | Celočíselné ceny kroku `{ straight: 1000, diagonal: 1414 }`.                                            |
| `MOVEMENT_COMMANDS`, `MOVEMENT_ERRORS`                        | Typy příkazů a kódy `reason`.                                                                           |
| `MoveToPayload`, `StopPayload`, `StopReason`, `MovementError` | Typy payloadů; `StopReason` = `'arrived' \| 'stopped' \| 'halted'` (M3).                                |
| `PATH_SEARCH_SECTION`                                         | Sekce profileru `movement.path_search` (server z ní plní histogram `ronnage_path_search_duration_ms`).  |
| `PathSearchLimits`, `PathSearchResult`, `PathSearchFailure`   | Typy vstupu a výsledku `findPath` (neúspěch: `unreachable` \| `too_far` \| `limit`).                    |

## Komponenty

| Komponenta (`defineComponent`) | Pole                                                                   | Popis                                                                                                                                                                                                                                                                                                                            |
| ------------------------------ | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `movement.path`                | `waypoints: { x, z }[]`, `speed: number`, `seq: number`, `by?: string` | Existuje, jen dokud entita jde. `waypoints` jsou zbývající body (další první, poslední je případně přichycený cíl), `speed` v m/s, `seq` je číslo kliknutí klienta. `by` (M3) = id modulu, který cestu naplánoval přes `planMove` (`combat`, `ai`); chybí u vlastního `move_to`. Vlastní ji jen `movement`, ostatní ji jen čtou. |
| `movement.search_credit`       | `nodes: number`, `atMs: number`                                        | Kredit uzlů A\* entity (ADR 0008): `nodes` zbývalo v simulovaném čase `atMs`, doplňuje se `search_credit_per_s` až do `max_search_nodes`. Chybí = plný. Čte a píše jen `planMove` (tedy i `move_to`).                                                                                                                            |
| `movement.speed` (M3)          | `mps: number`                                                          | Rychlost chůze entity. Chybí = `player_speed_mps`. Zapisuje ji `spawn` pro moby (`stats.move_speed`).                                                                                                                                                                                                                            |
| `movement.immobile` (M3)       | `by: string`                                                           | Entita se nesmí hýbat (mrtvá). Jen přes `setImmobile`; `move_to` a `planMove` pak vrací `immobile`.                                                                                                                                                                                                                              |

Modul zapisuje do `spatial.position` (vždy nový objekt přes `world.add`, nikdy úpravou na místě).

## Příkazy

Oba příkazy posílá klient (`actor` = entita hráče), server je mapuje ze zpráv `move_to` a `stop`
(`MESSAGE_COMMANDS` v `apps/server/src/rooms/commands.ts`), validované Zodem v `@ronnage/protocol`
a omezené rate limitem (10/s a 5/s).

| Typ příkazu        | Payload          | Zdroj (C→S)           | Chyby (`reason`), v pořadí kontrol                                                                                             |
| ------------------ | ---------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `movement.move_to` | `{ x, z, seq? }` | `move_to {x, z, seq}` | `invalid_actor` → `invalid_payload` → `immobile` → `out_of_bounds` → `too_far` → `blocked` → `unreachable` → `busy` → `detour` |
| `movement.stop`    | `{ seq? }`       | `stop {seq}`          | `invalid_actor` → `invalid_payload`                                                                                            |

### `movement.move_to` a `planMove` (kroky 1–11)

Od M3 je tělo příkazu ve funkci `planMove(ctx, entity, target, options)` v `api.ts`. Příkaz
`move_to` jen ověří payload Zodem (při chybném payloadu ale nejdřív zkontroluje aktéra, aby
pořadí `invalid_actor` → `invalid_payload` zůstalo jako v M2) a zavolá
`planMove(ctx, actor, { x, z }, { seq, allowPartial: true })` (M4.2). Rozdíly `planMove` proti M2
jsou v krocích 2, 2b, 10 a 11 níže.

**Dvě hranice délky (M4.2, ADR 0012).** `walkLimit = min(max_path_length_m,
options.maxPathLengthM)` je nejdelší cesta, kterou entita na jedno volání ujde.
`searchLimit = allowPartial ? max(walkLimit, max_detour_path_length_m) : walkLimit` omezuje
hledání A\*. Bez `allowPartial` (boj, AI) jsou obě hranice stejné a delší cesta je `detour`;
s `allowPartial` (jen hráčův `move_to`) se cesta mezi oběma hranicemi zkrátí na prvních
`walkLimit` metrů a entita jde (**částečná cesta**). `too_far` od M4.2 znamená jen vzdušnou
vzdálenost (krok 4), všechno ostatní kolem délky cesty je `detour`.

1. `actor` je `null`, neexistuje, chybí mu `Position` nebo `InZone`, jeho zóna není v obsahu nebo
   jeho pozice leží mimo mřížku zóny → `invalid_actor`.
2. Payload (Zod uvnitř modulu): konečná čísla `x`, `z`; `seq` chybí nebo je celé číslo
   0 až 2³² − 1 → jinak `invalid_payload`. Chybějící `seq` = 0. U `planMove` se stejně ověří
   `target` a volby: `speed` a `maxPathLengthM` konečné > 0, `by` řetězec, `allowPartial`
   boolean.
   2b. (M3) Entita má `Immobile` → `immobile`.
3. Cíl mimo obdélník zóny (`isInsideZone`) → `out_of_bounds`.
4. Přímá vzdálenost pozice → cíl > `max_target_distance_m` → `too_far`.
5. `goal = nearestWalkable(grid, x, z, snap_radius_m)`; `null` → `blocked`.
6. Pozice → `goal` < 0,01 m: `{ ok: true }` bez hledání. Pokud entita šla, odebere se `MovePath`
   a emituje `movement.stopped { reason: 'arrived' }`. Jinak se nestane nic (žádná událost).
7. Startovní a cílová buňka. Stejná buňka → cesta `[start]`, 0 expanzí, bez rozpočtu (kroky 8–10
   se přeskočí).
8. Oblasti: `navRegions(grid)`; leží-li cíl v jiné průchozí oblasti než start → `unreachable`
   v O(1), bez hledání. (Start na blokované buňce nemá oblast; rozhodne A\*.)
9. Rozpočty (ADR 0008): kredit postavy = uložené `nodes` + doplnění
   `(nowMs − atMs) · search_credit_per_s / 1000`, nejvýš `max_search_nodes` (bez komponenty plný).
   Rozpočet zóny v privátní `WeakMap<World, { tick, used }>` (nuluje se při změně
   `ctx.clock.tick`): je-li `used >= search_budget_per_tick`, smí hledání nejvýš
   `search_nodes_when_busy` expanzí. `limit = ⌊min(max_search_nodes, kredit, limit zóny)⌋`;
   `limit < 1` → `busy`.
10. `profiled(ctx, PATH_SEARCH_SECTION, () => findPath(…, { maxNodes: limit, maxCost:
pathCostBound(searchLimit, cellSize) }))`. Expanze se přičtou do rozpočtu zóny
    a odečtou z kreditu (i při neúspěchu). Neúspěch: `unreachable` → `unreachable`; `too_far`
    (A\* dokázal, že každá cesta je delší než mez) → `detour`; `limit` → `detour`, byl-li limitem
    `max_search_nodes`, jinak `busy`.
11. `points = smoothPath(grid, pozice, buňky, goal)`, `length = pathLength(points)`:
    - `length > searchLimit` → `detour` (vyhlazení cestu nikdy neprodlouží, ale mřížková mez má
      rezervu `GRID_PATH_SLACK`);
    - `length > walkLimit` → s `allowPartial` `points = truncatePath(points, walkLimit)`
      a cesta je částečná; bez něj `detour`;
    - `points.length > max_waypoints` (po zkrácení) → `detour`.

    Jinak `world.add(entity, MovePath, { waypoints: points.slice(1), speed, seq, by? })` s
    `speed = options.speed ?? MoveSpeed.mps ?? player_speed_mps` (`by` jen když je zadané;
    nahradí rozběhnutou cestu bez `stopped` mezi tím), emituje `movement.started` (u částečné
    cesty s `partial: true`, jinak pole chybí), vrátí `ok`.

**Odmítnutý příkaz nikdy nemění rozběhnutou cestu.**

### `movement.stop`

Kroky 1 a 2 jako u `move_to`. Entita nejde → `ok` (idempotentní, i s `Immobile`).
Jde → odebere `MovePath` a emituje `movement.stopped { reason: 'stopped', x, z, heading }` s
aktuální pozicí. V obou případech pak emituje `movement.stop_requested { entity }` (M3, oprava po
revizi): záměr „zůstaň stát“ i u entity, která nešla (útočník sekající na dosah). Modul `combat` na
`stop_requested` ruší auto-útok.

### `stopMoving` a `setImmobile` (M3)

- `stopMoving(ctx, entity, reason = 'halted')`: jde-li entita, odebere `MovePath`, emituje
  `movement.stopped { reason, x, z, heading }` a vrátí `true`; jinak `false` bez události.
  `halted` znamená „zastavil herní systém“ (útok na dosah, smrt).
- `setImmobile(world, entity, on, by)`: `on` → `Immobile { by }`, jinak komponentu odebere.
  Neexistující entita = nic. `vitals` při smrti volá nejdřív `stopMoving`, pak `setImmobile`.

## Algoritmy

- **A\*** (`findPath`): 8 sousedů, diagonála jen když jsou obě ortogonální sousední buňky průchozí
  (žádné řezání rohů), ceny 1000/1414, oktilová heuristika `1000·(dmax − dmin) + 1414·dmin`.
  Otevřený seznam je binární halda řazená podle (f, h, index buňky), takže shody se rozhodují
  pevně. Startovní buňka se bere jako průchozí (postava nikdy neuvízne). Blokovaná cílová buňka
  nebo buňka mimo mřížku → `unreachable` bez expanze. `expanded` = počet uzavřených uzlů.
  S `maxCost` se neotevře soused, jehož `g + h` mez přesahuje; vyprázdní-li se pak otevřený
  seznam, výsledek je `too_far` (bez ořezu `unreachable`). Cíl mimo prvních `maxNodes` expanzí →
  `limit`. Halda je v typovaných polích, která se znovu používají. Pomocná pole (g, rodič, razítka) se znovu používají pro tutéž mřížku
  (`WeakMap<NavGrid, …>`) s číslem generace, takže výsledek nikdy nezávisí na předchozím hledání.
- **Line of sight** (`hasLineOfSight`): projde každou buňku, které se úsečka dotkne (supercover
  DDA). Úsečka přesně přes roh buňky potřebuje průchozí obě boční buňky. Koncový bod mimo zónu
  nebo nekonečný → `false`.
- **Zkrácení** (`truncatePath`, M4.2): ponechá body, jejichž kumulativní délka je ≤ mez, a přidá
  bod přesně ve vzdálenosti `maxLengthM` na úsečce, která mez překročí (leží-li tam přesně roh,
  žádný duplicitní bod). Kratší vstup vrátí jako kopii. Bod řezu leží na úsečce vyhlazené cesty,
  tedy na průchozím místě s přímou viditelností z předchozího rohu.
- **Vyhlazení** (`smoothPath`): kotva = přesný start; jde po buňkách a drží nejvzdálenější střed
  buňky, který je z kotvy ještě vidět; ten vydá, přesune kotvu a pokračuje. Poslední střed nahradí
  přesný cíl (není-li cíl z poslední kotvy vidět, zůstane před ním střed cílové buňky). Když stojí
  start na blokované buňce, krok A\* se vezme i bez viditelnosti, aby cesta vždy postupovala.
  Výsledek má aspoň 2 body a nově vytvořené objekty.
- **Posun** (`movement.advance`): rozpočet `speed · tickMs / 1000` metrů na tick se přenáší přes
  rohy (entita ujde přesně 0,5 m po lomené čáře za tick při 5 m/s a 10 Hz). Bod blíž než zbytek
  rozpočtu + 1e-9 m se počítá za dosažený (zaokrouhlení nikdy nepřidá tick s mikroskopickým
  krokem). `heading = atan2(dx, dz)` (0 = +Z, π/2 = +X), při nulovém kroku se nemění.
  Vzdálenosti vždy přes `Math.sqrt`.

## Události

| Událost (`SimEvents`)     | Payload                                                       | Kdo ji emituje                                                                                                                                   | Kdo poslouchá                                                                                        |
| ------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `movement.started`        | `{ entity, seq, points, speed, tick, searchNodes, partial? }` | `planMove` (příkaz `movement.move_to`, systém `combat.update`, `ai`; i při nahrazení cesty)                                                      | `ZoneRoom` (zpráva `path` vlastníkovi, histogram `path_search_nodes`), `combat` (zrušení auto-útoku) |
| `movement.stopped`        | `{ entity, reason, x, z, heading }`                           | systém `movement.advance` (`arrived`), `planMove` (`arrived` u triviálního kroku za chůze), `movement.stop` (`stopped`), `stopMoving` (`halted`) | `ZoneRoom` (projekce `moving`), sim-runner                                                           |
| `movement.stop_requested` | `{ entity }`                                                  | `movement.stop` při každém přijatém příkazu (po případném `stopped`)                                                                             | `combat` (ruší auto-útok i bez chůze)                                                                |

`movement.started` u `move_to` vzniká v obsluze příkazu, tedy před posunem v tomtéž ticku;
přibližování v boji plánuje `combat.update` až po `movement.advance`, entita se tedy rozejde
v dalším ticku. `points[0]` je vždy přesná pozice při plánování, poslední bod je (případně
přichycený) cíl, u částečné cesty (`partial: true`, M4.2) bod řezu ve vzdálenosti `walkLimit`. `MovePath` je při emitování už zapsaná, posluchač tedy může číst `MovePath.by`.

## Systémy

| Systém             | Fáze     | Pořadí | Co dělá                                                                                                              |
| ------------------ | -------- | ------ | -------------------------------------------------------------------------------------------------------------------- |
| `movement.advance` | `update` | 0      | Entity s `MovePath` a `Position` vzestupně podle id posune po bodech; v cíli odebere `MovePath` a emituje `stopped`. |

## Data a balanc

`content/balance.yaml`, sekce `movement` (schéma `MovementRulesSchema`):

| Klíč                       | Význam                                                                                                                                                                       |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `player_speed_mps`         | rychlost chůze hráče v m/s (klient ji dostává ve `welcome.playerSpeedMps`)                                                                                                   |
| `max_target_distance_m`    | nejdelší přímá vzdálenost ke kliknutému cíli                                                                                                                                 |
| `max_path_length_m`        | nejdelší vyhlazená cesta, kterou postava ujde na jedno kliknutí (M4.2: delší objížďka se na ni zkrátí)                                                                       |
| `max_detour_path_length_m` | M4.2: hranice hledání hráčova `move_to` (≥ `max_path_length_m`, hlídá `content:check`); delší cesta → `detour`                                                               |
| `snap_radius_m`            | poloměr přichycení blokovaného cíle na nejbližší průchozí buňku (0 = vypnuto)                                                                                                |
| `max_search_nodes`         | pojistka expanzí na jedno hledání a kapacita kreditu postavy; `content:check` žádá ≥ `pathSearchAreaCells(max(max_path_length_m, max_detour_path_length_m))` (M4.2: 160 000) |
| `search_credit_per_s`      | doplňování kreditu uzlů každé postavy za sekundu                                                                                                                             |
| `search_budget_per_tick`   | pojistka zóny: expanze všech hledání v ticku, pak už jen `search_nodes_when_busy` na hledání                                                                                 |
| `search_nodes_when_busy`   | kolik expanzí smí každé hledání i při vyčerpaném rozpočtu zóny                                                                                                               |
| `max_waypoints`            | nejvíc bodů cesty (≤ `PROTOCOL_LIMITS.maxPathPoints`, hlídá content-build)                                                                                                   |

Hráčské texty odmítnutí mapuje server přes `MOVE_REJECT_REASONS` na i18n klíče
(`error.move_out_of_bounds`, `error.move_blocked`, `error.move_too_far`, `error.move_detour` (M4.2),
`error.move_unreachable`, `error.server_busy`, `error.invalid_message`). Částečnou cestu server
posílá jako `path {…, partial: true}`, klient ukáže `ui.world.partial_path`.

## Rozhodnutí implementace (M2)

- **Aktér mimo svou mřížku nebo v neznámé zóně je `invalid_actor`** (krok 1). Specifikace to
  výslovně neuvádí; běžně to nenastane (presence i pohyb drží entitu v zóně).
- **Rozpočet zóny na tick sedí v modulu** (`WeakMap<World, …>`), ne v komponentě, aby se
  nepromítal do stavu světa. Dvě simulace (např. dvě zóny) mají oddělené rozpočty. Kredit postavy
  je naopak komponenta (zmizí se zničením entity, je součástí deterministického stavu).
- **Limit kreditu/zóny vs. pojistka:** narazí-li hledání na limit daný kreditem nebo zónou, je to
  `busy` (zkus později); narazí-li na `max_search_nodes`, je to `too_far`, od M4.2 `detour`
  (pojistka pokrývá celou plochu hledání v mezích délky, viz ADR 0008 a 0012).
- **Kredit spotřebuje i neúspěšné hledání**, jinak by útočník mohl donekonečna posílat drahá
  hledání zdarma. Hráč, který rychle opakovaně kliká daleko za překážku, proto může krátce
  dostávat `busy`.
- **Limit uzlů:** hledání smí uzavřít nejvýš `maxNodes` uzlů, `expanded` tedy nikdy nepřekročí
  limit (cesta, která potřebuje právě `maxNodes` expanzí, projde).
- **Vyhlazení bez duplicit:** stejné po sobě jdoucí body se vynechají (kromě případu start = cíl).

## Rozhodnutí implementace (M3)

- `planMove` a příkaz sdílejí jeden kód (`api.ts`), pomocné funkce `resolveMover` a `stopWalking`
  jsou interní (nejsou v `index.ts`).
- `movement.stop` se při `Immobile` chová jako dřív (je idempotentní, mrtvý nejde).
- `setImmobile` nekontroluje `by` při odebrání (v M3 ho nastavuje jen `vitals`).

## Rozhodnutí implementace (M4.2)

- `allowPartial` dostává jen příkaz `movement.move_to`; `combat` (přibližování) a `ai` volají
  `planMove` bez něj, takže částečné cesty nikdy nedostanou a dlouhou objížďku mají jako `detour`
  (kontrolují jen `ok`).
- Rozpočty ADR 0008 se nemění: částečné hledání spotřebuje kredit postavy a rozpočet zóny stejně
  jako každé jiné, pojistka `max_search_nodes` (160 000) pokrývá plochu hledání pro 200 m.
- Kontrola `max_waypoints` probíhá až po zkrácení: dlouhá trasa s mnoha rohy, jejíž začátek se
  do limitu vejde, projde jako částečná.
- Částečná cesta se nikdy sama neprodlužuje (žádné skryté opakované hledání); hráč po dojití
  klikne znovu.

## Testy

- `pathfinding.test.ts`: A\* na otevřené mřížce (oktilová cena), pevné rozhodování shod
  na symetrické mřížce, objížďka zdí s mezerou, zákaz řezání rohů (obě i jedna blokovaná
  ortogonála), zazděný cíl (vyčerpání dosažitelné oblasti), blokovaný cíl a buňky mimo mřížku bez
  expanze, limit uzlů (přesně `maxNodes`, důvod `limit`), mez ceny (`too_far`, bez expanze při
  přímé vzdálenosti nad mez, `unreachable` bez ořezu), dlouhá objížďka zdi ~150 m nad 16 000
  expanzí, která s odvozenou pojistkou projde, a ~196 m, která skončí `too_far`, blokovaný start, start = cíl, řeka s jedním mostem,
  nezávislost na předchozích hledáních; line of sight (blokovaná buňka, supercover, roh, mimo
  zónu, okraj zóny, symetrie); vyhlazení (otevřená mřížka → 2 body, chodba do L, zeď s mezerou,
  jediná buňka, start na blokované buňce); `truncatePath` (řez uvnitř úsečky, na první úsečce,
  na šikmé úsečce, roh přesně v místě řezu bez duplicity, kratší vstup = nová kopie, prázdný
  vstup).
- `movement.test.ts` (seed 42, ručně kreslené mapy přes `createTestMap`): chůze 0,5 m/tick
  a přesný tick příchodu, konvence headingu, výchozí `seq`, nahrazení cesty (dvakrát `started`,
  žádné `stopped`), odmítnutý příkaz nemění cestu, triviální krok (v klidu i za chůze),
  `out_of_bounds`, `too_far` (přímo, objížďkou, počtem bodů), okraj zóny, `invalid_actor`,
  `invalid_payload`, `stop` (i idempotentní a s chybným payloadem), objížďka zdi bez šlápnutí do
  zdi s přenosem rozpočtu přes rohy, přechod řeky jen po mostě, `unreachable` (i bez hledání díky
  oblastem), pojistka uzlů → `too_far`, objížďka nad `max_path_length_m` → `too_far`,
  přichycení (i shoda vzdáleností), `blocked`, vyčerpaný rozpočet zóny (krátký krok projde přes
  `search_nodes_when_busy`, dlouhý `busy`, reset v dalším ticku), započtení neúspěšného hledání,
  kredit postavy (vyčerpaný → `busy` jen pro ni, po doplnění opět `ok`), tři útočníci se
  drahými hledáními každý tick nezpůsobí `busy` krátkému kroku jiné postavy, oddělené rozpočty
  dvou simulací, determinismus, profiler volaný jednou na hledání bez vlivu na výsledky.
  M4.2: částečná cesta (délka přesně `walkLimit`, `partial: true`, průchozí bod řezu, `MovePath`
  končí v něm a entita tam dojde), bez `partial` u krátké cesty, `planMove` bez `allowPartial` →
  `detour`, `maxPathLengthM` s `allowPartial` řeže na užší mez, cesta nad hranicí hledání →
  `detour` (vyhlazená délka i důkaz A\*), `too_far` jen vzdušnou čarou i s `allowPartial`, příliš
  mnoho bodů po zkrácení → `detour`, částečné hledání čerpá kredit (pojistka → `detour`, pak
  `busy`). Testy, kde příčinou byla délka cesty, mají místo `too_far` nově `detour`.
  M3: `planMove` (rychlost, `seq`, `by`, výchozí hodnoty, `MoveSpeed` u `move_to` i `planMove`,
  výchozí `player_speed_mps`, `maxPathLengthM` → `too_far` u objížďky a horní mez z balance,
  chybné volby → `invalid_payload`, neznámá entita), `Immobile` (odmítnutí `move_to` i `planMove`
  po kontrole payloadu, `stop` dál `ok`, po `setImmobile(false)` chůze funguje, rozběhnutá cesta
  běží dál do `stopMoving`), `stopMoving` (událost `halted`, idempotence, vlastní důvod).
  Pomocník `contextOf(sim)` z `@ronnage/sim/testing` dává `SimContext` pro volání API mezi kroky.
- Invarianty v `tools/sim-runner` (scénář `walkers`): `positions_walkable`, `speed_bounded`.
- `tools/sim-runner/src/detour.test.ts` (M4.2, skutečný obsah a mapa): z tržiště (60,140) klik na
  (20,140) → částečná cesta dlouhá `max_path_length_m`; z (28,140) na (10,140) a z (112,250) na
  (126,250) → `detour`.
