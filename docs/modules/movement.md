# Modul `movement`

Kód: `packages/sim/src/modules/movement/`. Rozhodnutí: [ADR 0007](../adr/0007-map-movement-aoi.md),
[ADR 0008](../adr/0008-fair-path-search.md) (hledání omezené délkou, férový rozpočet),
specifikace: [M2 §5.3](../milestones/M2.md), změny M3: [M3 §5.1](../milestones/M3.md),
[ADR 0009](../adr/0009-mobs-combat-death.md), změny M4.2: [M4.2 §6](../milestones/M4.2.md),
[ADR 0012](../adr/0012-partial-paths-client-movement.md) (částečné cesty, důvod `detour`),
změny M4.5: [M4.5 §6.2](../milestones/M4.5.md), [ADR 0016](../adr/0016-running.md) (násobič
rychlosti, přečasování cesty), změny M4.6: [M4.6 §4](../milestones/M4.6.md),
[ADR 0022](../adr/0022-wasd-steering.md) (pohyb klávesami WASD, řízení bez A\*), změny M4.9:
[M4.9 §4.1](../milestones/M4.9.md), dodatek [ADR 0025](../adr/0025-mouse-controls-resting.md)
(držení na místě `MoveHold`, nejdřív vstát).

## Účel

Pohyb klikem do mapy pro každou entitu s `spatial.position` a `spatial.in_zone` (hráče teď, moby
od M3). Příkaz `movement.move_to` ověří cíl, naplánuje cestu A\* po navigační mřížce zóny
a vyhladí ji, systém `movement.advance` pak entitu po cestě každý tick posouvá. Od M3 stejnou
logiku volají herní systémy přes funkci `planMove` (přibližování v boji, chůze mobů), entity mají
vlastní rychlost (`MoveSpeed`) a mrtví se nehýbou (`Immobile`). Od M4.2 hráčův `move_to` u dlouhé
objížďky ujde jen začátek skutečné trasy (částečná cesta) místo odmítnutí. Od M4.5 má entita
obecný násobič rychlosti (`SpeedFactor`, běh z modulu `locomotion`, později buffy) a jeho změna
za chůze přečasuje rozběhnutou cestu bez nového A\*. Od M4.6 umí i řízení klávesami: příkaz
`movement.steer` nese záměr „jdi tímto směrem“ (16bitový úhel, `null` = stůj) a systém
`movement.steer` entitu každý tick posune o `rychlost · tick` sdíleným deterministickým krokem
`stepWithCollision` (`@ronnage/shared`) se skluzem po stěnách navigační mřížky, bez A\*. Neřeší kolize mezi entitami (záměrně nikdy,
PRD §11), pravidla běhu (ta drží `locomotion`) ani přechody mezi zónami.

## Závislosti

- `dependsOn`: `['spatial']` (komponenty `Position`, `InZone` a navigační mřížka `navGridFor`,
  `cellAt`, `nearestWalkable`, `cellCenter`, `navRegions`, jen přes `modules/spatial/index.ts`). Na `presence`
  záměrně nezávisí, aby pohyb mohli použít i moby (ADR 0007).
- Obsah (`contentSchemas`): `zones` (rozměry, odkaz na mapu) a `balance.movement`. Mapy
  (`content.maps`) čte `spatial`.

## Veřejné rozhraní (`index.ts`)

| Export                                                        | Popis                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `movementModule`                                              | Definice modulu pro `modules/registry.ts`.                                                                                                                                                                                                                                                                                             |
| `planMove(ctx, entity, target, options?)`                     | M3: totéž co `move_to` pro libovolnou entitu, volby `{ seq, speed, by, maxPathLengthM, allowPartial, grid }`. D2: `grid` = vlastní mřížka chodce, tytéž buňky a víc zavřených; co je v ní zavřené, je pro hledání zeď, ne cena. Oblasti se dál berou z mřížky zóny, s `allowRoute` se nespojuje. Má ji jen [společník](companions.md). |
| `stopMoving(ctx, entity, reason = 'halted')`                  | M3: zastaví jdoucí entitu (`movement.stopped`), vrací `true`; nešla-li, `false` bez události.                                                                                                                                                                                                                                          |
| `setImmobile(world, entity, on, by)`                          | M3: přidá / odebere `Immobile { by }`. Rozběhnutou cestu sama nezastaví (volající volá `stopMoving`).                                                                                                                                                                                                                                  |
| `MoveSpeed`, `Immobile`                                       | M3: komponenty `movement.speed { mps }` a `movement.immobile { by }`.                                                                                                                                                                                                                                                                  |
| `MoveHold`, `setMoveHold(world, entity, by, held)`            | M4.9: komponenta `movement.hold { by: string[] }` (množina držitelů) a jediný zapisovatel; viz níže.                                                                                                                                                                                                                                   |
| `isMoveHeld(world, entity)`                                   | M4.9: `true`, dokud entita má `MoveHold` (čte ho `combat` při útoku vsedě).                                                                                                                                                                                                                                                            |
| `SpeedFactor`, `speedFactorOf(world, entity)`                 | M4.5: komponenta `movement.speed_factor { factor }` a její hodnota (bez komponenty a u cizí entity 1).                                                                                                                                                                                                                                 |
| `setSpeedFactor(ctx, entity, factor)`                         | M4.5: nastaví násobič (1 = odebrat) a přečasuje rozběhnutou cestu; `true`, jen když cestu přečasoval.                                                                                                                                                                                                                                  |
| `endRoute(ctx, entity, reason)`                               | M4.15: vzdá zbytek dlouhé cesty, rozdělaný úsek postava dojde (`movement.route_ended`). Volá ho `locomotion` po zásahu a `effects` při znehybnění (pavučina nemá poškození; postava zůstane stát).                                                                                                                                     |
| `prepareNavigation(content, zoneId)`                          | M4.15: předem postaví průchozí oblasti a hrubý graf zóny (server při startu zóny).                                                                                                                                                                                                                                                     |
| `findRoute`, `routeLength`, `legTarget`                       | M4.15: čisté funkce nad hrubým grafem (A\* přes uzly, odhad délky, cíl dalšího úseku).                                                                                                                                                                                                                                                 |
| `PathRoute`, `RouteInfo`, `RouteEndCause`                     | M4.15: zbytek dlouhé cesty v `MovePath.route`, jeho podoba v událostech a důvod konce.                                                                                                                                                                                                                                                 |
| `PlanMoveOptions`                                             | Typ voleb `planMove`.                                                                                                                                                                                                                                                                                                                  |
| `MovePath`, `Waypoint`                                        | Komponenta `movement.path` a typ bodu `{ x, z }`.                                                                                                                                                                                                                                                                                      |
| `isMoving(world, entity)`                                     | `true`, dokud má entita `MovePath`, nebo (M4.6) řídí a poslední krok ji posunul (`moving`).                                                                                                                                                                                                                                            |
| `Steer`, `steerStateOf(world, entity)`                        | M4.6: komponenta `movement.steer` a její pohled `SteerState` (bez času heartbeatu; bez komponenty null).                                                                                                                                                                                                                               |
| `steerVelocityOf(world, entity)`                              | M4.6: `{ vx, vz }` v m/s u entity, která řídí a posledním krokem se pohnula, jinak `null`.                                                                                                                                                                                                                                             |
| `stopSteering(ctx, entity, reason = 'superseded')`            | M4.6 (oprava po revizi): ukončí aktivní řízení (`movement.steer_ended`); volá ho `combat` při startu útoku.                                                                                                                                                                                                                            |
| `resetSteering(ctx, entity)`                                  | M4.6 (oprava po revizi): ukončí aktivní řízení (`superseded`) a odebere `Steer` (převzetí postavy).                                                                                                                                                                                                                                    |
| `SteerPayload`, `SteerState`, `SteerEndReason`                | M4.6: payload `{ angle, seq }`, stav řízení a důvod konce (`released`, `expired`, `immobile`, `superseded`).                                                                                                                                                                                                                           |
| `findPath(grid, start, goal, { maxNodes, maxCost? })`         | Čistá funkce A\* nad `NavGrid`, vrací buňky cesty a počet expanzí (pro moby v M3, sim-runner a testy).                                                                                                                                                                                                                                 |
| `pathCostBound(maxLengthM, cellSizeM)`                        | Mez ceny mřížkové cesty pro `maxCost`: délka v buňkách × `GRID_PATH_SLACK` × 1000.                                                                                                                                                                                                                                                     |
| `hasLineOfSight(grid, a, b)`                                  | Přímá viditelnost úsečky po buňkách (supercover).                                                                                                                                                                                                                                                                                      |
| `smoothPath(grid, start, cells, goal)`                        | String pulling: z buněk A\* udělá málo rohových bodů.                                                                                                                                                                                                                                                                                  |
| `truncatePath(points, maxLengthM)`                            | M4.2: začátek lomené čáry dlouhý přesně `maxLengthM` (bod řezu dopočítaný na úsečce), kratší = kopie.                                                                                                                                                                                                                                  |
| `STEP_COST`                                                   | Celočíselné ceny kroku `{ straight: 1000, diagonal: 1414 }`.                                                                                                                                                                                                                                                                           |
| `MOVEMENT_COMMANDS`, `MOVEMENT_ERRORS`                        | Typy příkazů a kódy `reason`.                                                                                                                                                                                                                                                                                                          |
| `MoveToPayload`, `StopPayload`, `StopReason`, `MovementError` | Typy payloadů; `StopReason` = `'arrived' \| 'stopped' \| 'halted'` (M3) \| `'steered'` (M4.6).                                                                                                                                                                                                                                         |
| `PATH_SEARCH_SECTION`                                         | Sekce profileru `movement.path_search` (server z ní plní histogram `ronnage_path_search_duration_ms`).                                                                                                                                                                                                                                 |
| `PathSearchLimits`, `PathSearchResult`, `PathSearchFailure`   | Typy vstupu a výsledku `findPath` (neúspěch: `unreachable` \| `too_far` \| `limit`).                                                                                                                                                                                                                                                   |

## Komponenty

| Komponenta (`defineComponent`) | Pole                                                                                               | Popis                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------ | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `movement.path`                | `waypoints: { x, z }[]`, `speed: number`, `seq: number`, `by?: string`, `fixedSpeed?: true`        | Existuje, jen dokud entita jde. `waypoints` jsou zbývající body (další první, poslední je případně přichycený cíl), `speed` v m/s, `seq` je číslo kliknutí klienta. `by` (M3) = id modulu, který cestu naplánoval přes `planMove` (`combat`, `ai`); chybí u vlastního `move_to`. `fixedSpeed` (M4.5) = cesta má explicitní `PlanMoveOptions.speed` (procházky mobů) a násobič ji nemění; jinak pole chybí. Vlastní ji jen `movement`, ostatní ji jen čtou.                                                                                                                   |
| `movement.search_credit`       | `nodes: number`, `atMs: number`                                                                    | Kredit uzlů A\* entity (ADR 0008): `nodes` zbývalo v simulovaném čase `atMs`, doplňuje se `search_credit_per_s` až do `max_search_nodes`. Chybí = plný. Čte a píše jen `planMove` (tedy i `move_to`).                                                                                                                                                                                                                                                                                                                                                                        |
| `movement.speed` (M3)          | `mps: number`                                                                                      | Rychlost chůze entity. Chybí = `player_speed_mps`. Zapisuje ji `spawn` pro moby (`stats.move_speed`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `movement.immobile` (M3)       | `by: string`                                                                                       | Entita se nesmí hýbat (mrtvá). Jen přes `setImmobile`; `move_to` a `planMove` pak vrací `immobile`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `movement.steer` (M4.6)        | `seq`, `angle: number \| null`, `active`, `heardAtMs`, `steps`, `moved`, `speed`, `tick`, `ended?` | Záměr řízení klávesami. Přidá ho první `movement.steer`, pak zůstává po celý život entity; ukončený záměr má `active: false`, `ended` a své `seq` (heartbeat stejného `seq` ho neoživí). `heardAtMs` = simulovaný čas posledního příkazu s tímto `seq`, `steps` = ticky, ve kterých systém záměr použil (i zablokované), `moved` = poslední krok změnil pozici, `speed` = m/s posledního kroku, `tick` = tick posledního kroku nebo konce (−1 před prvním). Ostatní ho čtou jen přes `steerStateOf` / `steerVelocityOf`. Pozice řízené entity je vždy celý násobek 1/1024 m. |
| `movement.speed_factor` (M4.5) | `factor: number`                                                                                   | Násobič rychlosti chůze (`MoveSpeed`, jinak `player_speed_mps`) u cest bez explicitní rychlosti. Chybí = 1. Zapisuje ho jen `setSpeedFactor` (modul `locomotion` pro běh: `run_factor` nebo 1).                                                                                                                                                                                                                                                                                                                                                                              |

Modul zapisuje do `spatial.position` (vždy nový objekt přes `world.add`, nikdy úpravou na místě).

## Příkazy

Příkazy posílá klient (`actor` = entita hráče), server je mapuje ze zpráv `move_to`, `stop`
a (M4.6) `steer` (`MESSAGE_COMMANDS` v `apps/server/src/rooms/commands.ts`), validované Zodem
v `@ronnage/protocol` a omezené rate limitem (10/s, 5/s a 20/s).

| Typ příkazu            | Payload          | Zdroj (C→S)                                                                                    | Chyby (`reason`), v pořadí kontrol                                                                                                      |
| ---------------------- | ---------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `movement.move_to`     | `{ x, z, seq? }` | `move_to {x, z, seq}`                                                                          | `invalid_actor` → `invalid_payload` → `immobile` → `held` → `out_of_bounds` → `too_far` → `blocked` → `unreachable` → `busy` → `detour` |
| `movement.stop`        | `{ seq? }`       | `stop {seq}`                                                                                   | `invalid_actor` → `invalid_payload`                                                                                                     |
| `movement.steer`       | `{ angle, seq }` | `steer {angle, seq, run?}` (M4.6; `run` → nejdřív `locomotion.set_run`)                        | `invalid_actor` → `invalid_payload` → `immobile` → `held`                                                                               |
| `movement.steer_reset` | `{}`             | žádná zpráva: důvěryhodný příkaz `ZoneRoom` při převzetí a obnovení spojení (oprava po revizi) | `invalid_actor` → `invalid_payload`                                                                                                     |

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
   2c. (M4.9) Entita má `MoveHold` (sedí) → `held`. Nic se nezmění: žádné hledání, kredit ani
   rozpočet zóny, žádná událost, řízení zůstane, jak bylo. Týká se vlastního `move_to`
   i přibližovacích cest `combat` a `loot`, takže odmítnutý záměr postavu nikdy nezvedne.
3. Cíl mimo obdélník zóny (`isInsideZone`) → `out_of_bounds`.
4. Přímá vzdálenost pozice → cíl > `max_target_distance_m` → `too_far`. M4.15: s `allowRoute`
   (vlastní `move_to`) a obsahem `route` platí místo toho `route.max_length_m` a kroky 9–11
   nahrazuje [dlouhá cesta](#dlouhé-cesty-m415-adr-0048).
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

    Jinak `world.add(entity, MovePath, { waypoints: points.slice(1), speed, seq, by?, fixedSpeed? })`
    s `speed = options.speed ?? (MoveSpeed.mps ?? player_speed_mps) × speedFactorOf(entity)`
    (M4.5; `by` jen když je zadané, `fixedSpeed: true` jen s explicitní `options.speed`;
    nahradí rozběhnutou cestu bez `stopped` mezi tím), emituje `movement.started` (u částečné
    cesty s `partial: true`, jinak pole chybí), vrátí `ok`.

**Odmítnutý příkaz nikdy nemění rozběhnutou cestu.**

### `movement.stop`

Kroky 1 a 2 jako u `move_to`. Entita nejde → `ok` (idempotentní, i s `Immobile`).
Jde → odebere `MovePath` a emituje `movement.stopped { reason: 'stopped', x, z, heading }` s
aktuální pozicí. V obou případech pak emituje `movement.stop_requested { entity }` (M3, oprava po
revizi): záměr „zůstaň stát“ i u entity, která nešla (útočník sekající na dosah). Modul `combat` na
`stop_requested` ruší auto-útok.

Od M4.6 `movement.stop` navíc ukončí aktivní řízení s důvodem `superseded` (před
`stop_requested`).

### `movement.steer` (M4.6, ADR 0022)

Pořadí kontrol (M4.6.md §4.2):

1. Aktér přes `resolveMover` (existuje, má `Position` a `InZone`, zná zónu, stojí v mřížce), jinak
   `invalid_actor`.
2. Payload: striktní Zod `{ angle: celé číslo 0–65535 | null, seq: u32 }` (žádné další pole, tedy
   ani `run`), jinak `invalid_payload`.
3. **Stejné `seq` jako uložený záměr = heartbeat:** je-li záměr aktivní, obnoví `heardAtMs`;
   `ok` vždy (úhel se ignoruje, ukončený záměr se neoživí).
4. **Nové `seq`, `angle: null`:** aktivní řízení skončí s `released` (`movement.steer_ended`
   se starým `seq`), uloží se stojící záměr `{ seq, angle: null, active: false, steps: 0, ended:
'released' }`; `ok`.
5. **Nové `seq` s úhlem a `Immobile`:** aktivní starý záměr skončí s `immobile`, nový se uloží jako
   ukončený (`ended: 'immobile'`) a příkaz vrátí `immobile`.
   5b. (M4.9) **Nové `seq` s úhlem a `MoveHold`:** totéž, jen příkaz vrátí `held`. Neemituje se
   `movement.steer_intent` ani `steer_started`, takže `rest` postavu nezvedne, a heartbeaty
   odmítnutého `seq` (krok 3) záměr neoživí ani po vstání; chodit začne až nové `seq`. Nový důvod
   konce řízení nevzniká (`steer_ack.ended` je výčet protokolu v9).
6. **Nové `seq` s úhlem:** rozběhnutá cesta (i přiblížení v boji) se zastaví
   (`movement.stopped { reason: 'steered' }`), záměr je aktivní s `steps: 0`, `tick: −1`; nebyla-li
   entita v řízení, emituje se `movement.steer_started` (nový úhel za řízení jen restartuje
   `steps`, bez `steer_started`). Pro **každý** takový záměr (i nový směr za řízení) se pak emituje
   `movement.steer_intent`; na něj `combat` ruší auto-útok (oprava po revizi: dřív jen
   `steer_started`, takže upravený klient mohl novými `seq` sekat za pohybu). Příkazy běží před
   systémy, takže první krok proběhne v tomtéž ticku.

### `movement.steer_reset` (M4.6, oprava po revizi)

Důvěryhodný příkaz bez klientské zprávy (payload `{}`, `actor` = entita postavy): `resetSteering`
ukončí aktivní řízení s `superseded` a odebere `Steer`. `ZoneRoom` ho zařadí při každém převzetí
postavy (duplicitní přihlášení, návrat během combat-logout lingeru) a při obnovení spojení. Nová
stránka totiž začíná počítadlo `seq` od nuly; kdyby její první `seq` náhodou odpovídalo uloženému,
příkaz `movement.steer` by ho vzal jako heartbeat starého záměru (krok 3) a postava by se nehnula,
nebo by šla dál směrem staré karty. Po resetu je jakékoli `seq` nový záměr a nové spojení nedostane
`steer_ack` starého záměru.

Konec řízení (`endSteering`, interní): `Steer` dostane `active: false`, `ended` a aktuální tick,
`movement.steer_ended` nese aktuální pozici; `MovePath` se nikdy nemění. Řízení ukončí:

- `planMove` (vlastní `move_to`, přiblížení v boji, AI) s `superseded` hned po zapsání cesty
  (před `movement.started`); také triviální krok „už tam stojím“, protože i ten je nový záměr
  pohybu. Odmítnutý `move_to` řízení nechá běžet.
- `movement.stop` s `superseded`.
- `stopSteering` z `combat` s `superseded`: start auto-útoku (`startAutoAttack`, i s cílem na
  dosah) a větev „na dosah“ systému `combat.update`. Vlastní útok a řízení se tedy na serveru
  vylučují (oprava po revizi).
- `movement.steer_reset` s `superseded` (a `Steer` zmizí).
- systém `movement.steer` s `immobile`, `expired` nebo `superseded` (viz Systémy).

### `MoveHold`: držení na místě (M4.9, dodatek ADR 0025)

Komponenta `movement.hold { by: string[] }` říká, že entitu na místě drží herní moduly (v M4.9 jen
`rest`: postava sedí). Na rozdíl od `Immobile` (smrt z `vitals`, kořen z `effects`, vždy jeden
zapisovatel) je to **množina** držitelů seřazená podle id a nikdy prázdná (prázdná = komponenta
zmizí), takže dva moduly si držení navzájem nezruší a `MoveHold` ani `Immobile` se navzájem
neovlivňují.

- `setMoveHold(world, entity, by, held)`: přidá (`held: true`) nebo odebere držitele `by`;
  idempotentní, bez událostí, neznámá entita = nic. Rozběhnutou cestu ani řízení sama nezastaví
  (`rest.sit` je zastaví předtím).
- `isMoveHeld(world, entity)`: `true`, dokud komponenta existuje.
- Účinek: `planMove` krok 2c (`held`), `movement.steer` krok 5b (`held`) a pojistka v systému
  `movement.steer`, který aktivní záměr držené entity ukončí se `superseded` bez kroku (běžně se
  nestane, sednutí řízení ukončí). `movement.stop` projde (`ok`, nic nedělá).
- Moby `MoveHold` nikdy nemají. Neukládá se. Server ho promítá jen nepřímo (odmítnutí
  `move_rejected {reason: 'immobile', i18nKey: 'error.sit_stand_first'}`; M4.9 nepřidává žádný
  tvar protokolu, vydává se v protokolu v10 společně s M4.10).

### `stopMoving` a `setImmobile` (M3)

- `stopMoving(ctx, entity, reason = 'halted')`: jde-li entita, odebere `MovePath`, emituje
  `movement.stopped { reason, x, z, heading }` a vrátí `true`; jinak `false` bez události.
  `halted` znamená „zastavil herní systém“ (útok na dosah, smrt).
- `setImmobile(world, entity, on, by)`: `on` → `Immobile { by }`, jinak komponentu odebere.
  Neexistující entita = nic. `vitals` při smrti volá nejdřív `stopMoving`, pak `setImmobile`.

### `setSpeedFactor` a přečasování (M4.5, ADR 0016)

`setSpeedFactor(ctx, entity, factor)`:

1. Neexistující entita, nekonečný `factor` nebo `factor` mimo `SPEED_FACTOR_RANGE` (0,1–4) →
   `false`, nic se nezmění.
2. `factor` 1 odebere `SpeedFactor`, jinak zapíše `{ factor }`.
3. Jde-li entita po cestě bez `fixedSpeed`: `speed = (MoveSpeed.mps ?? player_speed_mps) ×
factor`. Liší-li se od `MovePath.speed` o víc než 1e-9, zapíše nový objekt `{ ...path, speed }`
   (body, `seq` i `by` zůstávají), emituje `movement.retimed { entity, seq, points: [aktuální
pozice, ...zbývající body], speed, tick }` a vrátí `true`. Jinak `false`.

Přečasování nikdy nespouští A\*, nesahá na `SearchCredit` (žádná spotřeba kreditu ani rozpočtu
zóny) a neemituje `movement.started` ani `stopped`. Proto neruší auto-útok (`combat` ruší útok jen
na `movement.started` s jinou cestou než vlastní a na `stop_requested`). Cesty s `fixedSpeed`
(procházky mobů) se nepřečasují nikdy.

## Algoritmy

- **A\*** (`findPath`): 8 sousedů, diagonála jen když jsou obě ortogonální sousední buňky průchozí
  (žádné řezání rohů), ceny 1000/1414, oktilová heuristika `1000·(dmax − dmin) + 1414·dmin`.
  Otevřený seznam je binární halda řazená podle (f, h, index buňky), takže shody se rozhodují
  pevně. Startovní buňka se bere jako průchozí (postava nikdy neuvízne). Blokovaná cílová buňka
  nebo buňka mimo mřížku → `unreachable` bez expanze. `expanded` = počet uzavřených uzlů.
  S `maxCost` se neotevře soused, jehož `g + h` mez přesahuje; vyprázdní-li se pak otevřený
  seznam, výsledek je `too_far` (bez ořezu `unreachable`). Cíl mimo prvních `maxNodes` expanzí →
  `limit`. Halda (`open-heap.ts`) je v typovaných polích, která se znovu používají; místo po odebraném vrcholu nechá
  prázdné pro další vložení, které skoro vždy následuje. Ceny jsou celá čísla (cenu země zaokrouhlí `ground.ts`), proto se
  f a h řadí jako jedno číslo (`CostHeap`); hrubá trasa má délky v metrech a haldu pro libovolná čísla (`OpenHeap`).
  Pomocná pole (g, rodič, stav buňky)
  se znovu používají s číslem generace, takže výsledek nikdy nezávisí na předchozím hledání.
  **M6.2 (okénkové A\*, M6.2 §7.1):** hledání běží jen v okně `searchWindow(grid, start, maxCost)`
  (čtverec o poloměru `ceil(maxCost / 1000) + 1` buněk kolem startu, oříznutý mřížkou; bez `maxCost`
  celá mřížka). Každá rozbalená buňka má `g + h ≤ maxCost`, tedy nejvýš `floor(maxCost / 1000)`
  kroků od startu, a její sousedé o krok dál, takže okno obsahuje vše, na co by sáhlo hledání nad
  celou mřížkou. Pomocná pole (16 B na buňku) jsou jedna sdílená sada indexovaná lokálním indexem
  `(row − r0) · w + (col − c0)` po řádcích, roste na největší okno (s limity M6.2 asi 883² buněk
  = 12,5 MB místo 67 MB pro 2048²). Lokální index řadí buňky stejně jako globální, halda proto
  vybírá ve stejném pořadí a výsledek (buňky, důvod selhání, `expanded`) je totožný s hledáním nad
  celou mřížkou (testy porovnávají s `findPathFullGrid`). Mřížka nad `WINDOW_REQUIRED_CELLS`
  (1 000 000 buněk) bez `maxCost` vyhodí chybu (programová chyba; `planMove` mez předává vždy).
  `planMove` zaznamená velikost okna každého hledání (`drainPathWindowSamples(world)`, metrika
  serveru `ronnage_path_window_cells`); rozpočty ADR 0008/0012 se nemění.
- **Paměť neúspěchů** (`failed-searches.ts`): nejdražší je hledání, které nic nenajde (`too_far` honby za cílem přes zeď projde
  asi 4 000 uzlů), a útočník se na totéž ptá za pár ticků znovu. Mřížka se nemění a hledání je její čistá funkce, proto
  `findPathOnce` drží posledních 64 neúspěchů (start, cíl, mez ceny) i s počtem uzlů a vrátí tutéž odpověď bez hledání.
  Kredit, rozpočet zóny i `searchNodes` platí stejně, jako by se hledalo; s menším `maxNodes`, než kolik odpověď stála,
  je to `limit`. Hledání s cenou země (`avoid`) se nepamatuje.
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
  Dokud v obdélníku buněk mezi kotvou a středem nic nestojí, úsečky se nezkoušejí (`OpenBox`): žádná z něj nevyjde.
- **Psané na rychlost:** smyčka hledání, halda, přímá viditelnost a vyhlazení pracují s holými indexy a čísly, bez uzávěrů
  a bez objektu na buňku. Prostý zápis téhož stojí v `pathfinding-reference.test.ts` a tisíce náhodných mřížek (dražší
  zem s cenou v celých jednotkách, okno u kraje, blokovaný start) musí dát tytéž buňky, body i počet uzlů. Kdo mění jedno, mění
  obojí: na počtu uzlů stojí kredit (ADR 0008) a na pořadí sčítání poslední bit rohu cesty.
- **Naměřeno** (Mac, 20 000 týchž hledání na skutečné mapě, před a po, [ADR 0101](../adr/0101-the-same-object-means-no-change.md)): hledání 602 → 305 ms, vyhlazení 134 → 69 ms. Paměť neúspěchů ušetří
  v zástupu s dovednostmi 62 % všech uzlů, v obyčejném boji 17 %.
- **Posun** (`movement.advance`): rozpočet `speed · tickMs / 1000` metrů na tick se přenáší přes
  rohy (entita ujde přesně 0,5 m po lomené čáře za tick při 5 m/s a 10 Hz). Bod blíž než zbytek
  rozpočtu + 1e-9 m se počítá za dosažený (zaokrouhlení nikdy nepřidá tick s mikroskopickým
  krokem). `heading = atan2(dx, dz)` (0 = +Z, π/2 = +X), při nulovém kroku se nemění.
  Vzdálenosti vždy přes `Math.sqrt`.

## Události

| Událost (`SimEvents`)           | Payload                                                       | Kdo ji emituje                                                                                                                                                                               | Kdo poslouchá                                                                                                               |
| ------------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `movement.started`              | `{ entity, seq, points, speed, tick, searchNodes, partial? }` | `planMove` (příkaz `movement.move_to`, systém `combat.update`, `ai`; i při nahrazení cesty)                                                                                                  | `ZoneRoom` (zpráva `path` vlastníkovi, histogram `path_search_nodes`), `combat` (zrušení auto-útoku), `rest` (vstání, M4.8) |
| `movement.stopped`              | `{ entity, reason, x, z, heading }`                           | systém `movement.advance` (`arrived`), `planMove` (`arrived` u triviálního kroku za chůze), `movement.stop` (`stopped`), `stopMoving` (`halted`), `movement.steer` (`steered`, M4.6)         | `ZoneRoom` (projekce `moving`), sim-runner                                                                                  |
| `movement.stop_requested`       | `{ entity }`                                                  | `movement.stop` při každém přijatém příkazu (po případném `stopped`)                                                                                                                         | `combat` (ruší auto-útok i bez chůze)                                                                                       |
| `movement.retimed` (M4.5)       | `{ entity, seq, points, speed, tick }`                        | `setSpeedFactor`, když přečasuje rozběhnutou cestu bez `fixedSpeed`                                                                                                                          | `ZoneRoom` (zpráva `path` s `retimed: true` vlastníkovi), sim-runner (`speed_bounded`)                                      |
| `movement.steer_started` (M4.6) | `{ entity, seq, tick }`                                       | `movement.steer` při přechodu neaktivní → aktivní (ne při novém úhlu za řízení)                                                                                                              | `ZoneRoom` (metrika `ronnage_steer_started_total`)                                                                          |
| `movement.steer_intent` (M4.6)  | `{ entity, seq, angle, tick }`                                | `movement.steer` při každém přijatém novém záměru s úhlem (i nový směr za řízení; ne heartbeat), po případném `steer_started`                                                                | `combat` (zrušení auto-útoku `command`), `rest` (vstání `action`, M4.8)                                                     |
| `movement.steer_ended` (M4.6)   | `{ entity, seq, reason, x, z, tick }`                         | `movement.steer` (`released`, `immobile`), `planMove`, `movement.stop`, `stopSteering`, `movement.steer_reset` (`superseded`), systém `movement.steer` (`immobile`, `expired`, `superseded`) | `ZoneRoom` (metrika `ronnage_steer_ended_total{reason}`); potvrzení `steer_ack` server staví ze `steerStateOf`              |

`movement.started` u `move_to` vzniká v obsluze příkazu, tedy před posunem v tomtéž ticku;
přibližování v boji plánuje `combat.update` až po `movement.advance`, entita se tedy rozejde
v dalším ticku. `points[0]` je vždy přesná pozice při plánování, poslední bod je (případně
přichycený) cíl, u částečné cesty (`partial: true`, M4.2) bod řezu ve vzdálenosti `walkLimit`. `MovePath` je při emitování už zapsaná, posluchač tedy může číst `MovePath.by`.

Sezení (M4.8, modul [rest](rest.md)): `movement` o sezení neví. Sedící postava vstane
(`rest.sit_changed {reason: 'action'}`) ve stejném ticku, kdy pro ni vznikne `movement.started`
(vlastní `move_to` i přiblížení `combat`) nebo `movement.steer_intent` (nový záměr řízení s úhlem).
Odmítnutý `move_to`, heartbeat řízení (stejné `seq`), záměr bez úhlu ani `movement.stop` ji
nezvednou. Příkaz `rest.sit` sám zastaví běžící cestu (`stopMoving` `halted`) a řízení
(`stopSteering` `superseded`), než postava usedne.

## Systémy

| Systém             | Fáze     | Pořadí | Co dělá                                                                                                              |
| ------------------ | -------- | ------ | -------------------------------------------------------------------------------------------------------------------- |
| `movement.advance` | `update` | 0      | Entity s `MovePath` a `Position` vzestupně podle id posune po bodech; v cíli odebere `MovePath` a emituje `stopped`. |
| `movement.steer`   | `update` | 1      | M4.6: entity s aktivním `Steer`, `Position` a `InZone` vzestupně podle id: ukončí, nebo posune o jeden krok (níže).  |

Systém `movement.steer` (M4.6.md §4.3) pro každou aktivní entitu:

1. `Immobile` → konec `immobile`; `clock.nowMs − heardAtMs > steer_timeout_s × 1000` → konec
   `expired` (bez kroku); existuje `MovePath` nebo (M4.9) `MoveHold` (pojistky) → konec
   `superseded`.
2. `speed = (MoveSpeed?.mps ?? player_speed_mps) × (SpeedFactor?.factor ?? 1)` (stejná funkce jako
   u `planMove`, čte se každý tick, takže běh i bojová prodleva platí od dalšího kroku),
   `stepUnits = steerStepUnits(speed, tickMs)` (5 m/s → 512 jednotek, běh 9 m/s od M4.8.1 → 922 =
   4 podkroky kolize, dřívějších 7 m/s → 717).
3. `stepWithCollision(navGridFor(zóna), x, z, angle, stepUnits)` v jednotkách 1/1024 m: krok po
   osách v podkrocích nejvýš půl buňky, na zablokované buňce nebo okraji zóny se osa zastaví na
   hraně své buňky (skluz podél stěny, šikmou mezerou mezi dvěma blokovanými buňkami neprojde).
4. Zapíše `Position { x, z, heading: headingOfSteerAngle(angle) }` (nový objekt) a `Steer`
   s `steps + 1`, `moved`, `speed` a `tick`.

Heartbeat v ticku T s `steer_timeout_s` 0,6 drží záměr do ticku T + 6 včetně (600 ms není víc
než 600), v ticku T + 7 skončí `expired`.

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
| `steer_timeout_s`          | M4.6: po jak dlouhé době bez heartbeatu řízení skončí `expired` (0,6; schéma 0,3–2)                                                                                          |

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

## Rozhodnutí implementace (M4.5)

- Základní rychlost (`MoveSpeed`, jinak `player_speed_mps`) a násobená rychlost počítají
  interní funkce v `api.ts` jedním způsobem pro `planMove` i `setSpeedFactor`, takže přečasovaná
  a nově naplánovaná cesta mají přesně stejnou rychlost (5 × 1,8 v obsahu, 5 × 1,4 v testech).
- `setSpeedFactor` zapisuje komponentu i tehdy, když entita nejde nebo jde po cestě s
  `fixedSpeed`: násobič platí pro příští plán.
- `points[0]` v `movement.retimed` je aktuální pozice entity (chybí-li `Position`, pole začíná
  prvním bodem cesty; běžně nenastane).
- Přečasování během ticku: `locomotion.unlock` (pre_update) přečasuje před `movement.advance`,
  takže entita ujde už tento tick novou rychlostí; zámek z úderu v `combat.update` přečasuje až po
  posunu (tento tick ještě běžela). Invariant `speed_bounded` v sim-runneru proto bere v úvahu i
  rychlosti z `movement.retimed` daného ticku.

## Rozhodnutí implementace (M4.6)

- **Start řízení z pozice cesty:** pozice po `movement.advance` není násobek 1/1024 m, krok ji
  převede `Math.round` (`toSteerUnits`). Leží-li těsně (do půl jednotky) pod hranou buňky, zaokrouhlení
  by ji posunulo do sousední buňky; je-li ta zablokovaná a skutečná pozice průchozí, použije se
  `floor`/`ceil` na průchozí straně. Řízení tak nikdy nezačne ve zdi; u pozic, které už řídily, je
  převod identita.
- **Triviální `move_to` řízení ukončí** (`superseded`): klient po kliknutí přestane řídit, server
  by jinak nechal postavu jít až do vypršení heartbeatu.
- **`moved` se porovnává v jednotkách** (výsledek kroku proti zaokrouhlenému startu), takže
  zaokrouhlení pozice z cesty se za pohyb nepočítá a postava zatlačená do zdi má `moving` false.
- **`steerVelocityOf` vrací zamýšlenou rychlost** (`steerDirection / 16384 × speed`), i když
  entita klouže po stěně a jedna složka je zablokovaná; `combat` cíl, který nejde naplánovat, zkusí
  ještě jednou se stojícím cílem.
- **Smrt během ticku:** `vitals` nastaví `Immobile` v `combat.update` (po kroku řízení), řízení
  proto skončí `immobile` až systémem v dalším ticku (podle M4.6.md §4.4). Invariant
  `steer_state_valid` v sim-runneru s tím počítá.
- **Otevřené zóny s rozměrem, který není násobkem 0,5 m,** mají poslední sloupec/řadu mřížky
  částečnou; řízení i klientská mřížka (`openCollisionGrid`) ji berou celou, takže by entita mohla
  stát až o necelou buňku za okrajem zóny. Herní zóny mají mapu (žádná taková zóna neexistuje).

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
  M4.5 (`SpeedFactor and re-timing`): násobič u nových plánů hráče i entity s `MoveSpeed`
  (7 a 6 m/s), odebrání komponenty při 1, explicitní rychlost násobič ignoruje (`fixedSpeed`)
  a nepřečasuje se, přečasování za chůze (stejné body, `seq`, `by`, jedna událost `retimed`
  s aktuální pozicí, kredit i počet hledání beze změny, stejný násobič podruhé nic), dřívější
  příchod (81 místo 112 ticků na 56 m) a návrat na chůzi, odmítnuté násobiče (0, 0,05, 4,5, −1, NaN, ∞)
  a neznámá entita. Přečasování přiblížení v boji bez zrušení útoku testuje `locomotion.test.ts`.
- `steer.test.ts` (M4.6, seed 42, ručně kreslené mapy): první krok v ticku příkazu, 0,5 m/tick
  přesně na mřížce 1/1024 m, `steer_started` jen při přechodu do řízení, nový úhel restartuje
  `steps` a emituje jen `steer_intent`, `movement.steer_reset` (po resetu uložené ukončené `seq`
  znovu rozjede postavu, aktivní záměr skončí `superseded`, idempotence a pořadí kontrol), `SpeedFactor` čtený každý tick (717 jednotek s testovacím násobičem 1,4); pořadí kontrol (`invalid_actor` před
  `invalid_payload`, striktní payload včetně zakázaného `run`), heartbeat a vypršení přesně po
  `steer_timeout_s` (bez kroku v ticku konce), heartbeat ukončený záměr neoživí, nové `seq` ano,
  `released` (i opakované bez události), `Immobile` (smrt za řízení → `immobile` v dalším ticku,
  odmítnutí nového záměru, staré `seq` zůstane mrtvé, po oživení nové `seq` jde), nahrazení
  cestou (`stopped: steered`, `move_to` → `superseded` před `started`, odmítnutý `move_to` nic,
  triviální `move_to` → `superseded`, `stop` → `superseded` před `stop_requested`, `planMove` od
  `combat`, pojistka s `MovePath`), kolize (zastavení na hraně zdi, `moved`/`isMoving` false,
  pozice z cesty těsně pod hranou se nezaokrouhlí do zdi, skluz podél repliky západní hradby
  města x = 25,0 pro z 110–170 ze spawnu (60, 140): na západ do zdi, pak 40 kroků na severozápad
  s x = 25 a z − 362 jednotek na krok, za koncem zdi znovu volně), determinismus dvou běhů.
- Sdílený krok a predikce: `packages/shared/src/steering.test.ts` (zlatá tabulka směrů, |d| na 4096
  úhlech, symetrie, zdi, skluz, rohy, šikmé mezery, 2m krok neprotuneluje, okraje, blokovaný start,
  opakování 1000 náhodných kroků) a `steer-predictor.test.ts` (krokování, smiřování, model se
  zpožděním 75 ± 20 ms každým směrem: p50 0, p95 0, max ≈ 0,7 m na 1432 potvrzeních, žádný vstup
  do zdi).
- Invarianty v `tools/sim-runner` (scénář `walkers`): `positions_walkable`, `speed_bounded`
  (M4.5: i s rychlostmi z `movement.retimed`), `run_lockout` (M4.5, viz
  [locomotion](locomotion.md)).
- `tools/sim-runner/src/detour.test.ts` (M4.2, skutečný obsah a mapa): z tržiště (60,140) klik na
  (20,140) → částečná cesta dlouhá `max_path_length_m`; z (28,140) na (10,140) a z (112,250) na
  (126,250) → `detour`.

## M7 (ADR 0031 §9)

- **`setSpeedFactor(ctx, entity, factor, source = 'locomotion')`**: násobič se pamatuje pro každý
  zdroj (`movement.speed_sources`, privátní: `locomotion` = běh, `effects` = zpomalení
  a zrychlení), `SpeedFactor` je jejich součin v pořadí id zdroje oříznutý na
  `SPEED_FACTOR_RANGE` (0,1–4). Násobek 1 zdroj odebere. Přečasování běžící cesty funguje jako
  v M4.5 (podle výsledného součinu). Klient předpovídá stejně: `playerSpeedMps × (effects ×
běh)`.
- **Znehybnění** (`root` z modulu `effects`) je `Immobile {by: 'effects'}`: `effects` předtím
  zastaví cestu (`stopMoving(…, 'halted')`) a řízení (`stopSteering(…, 'immobile')`), `move_to`
  a nový směr řízení se pak odmítnou s `immobile`. Uvolní ho jen `effects` a jen s vlastním `by`;
  smrt přepíše `by` na `vitals`.
- Vlastní `movement.started`, `movement.steer_intent` a `movement.stop_requested` přeruší sesílání
  dovednosti (odběr v `skills`).

Testy: `movement.test.ts` (zdroje `SpeedFactor`, mez součinu), `effects/effects.test.ts`
(zpomalení × běh, znehybnění).

## M4.9 (nejdřív vstát)

`MoveHold` a kroky 2c / 5b viz výše. Testy `hold.test.ts` (seed 42, otevřená testovací zóna):
množina držitelů (řazení, idempotence, odebrání jednoho nechá ostatní, neznámá entita, žádné
události a rozběhnutá cesta se nezastaví), `move_to` držené entity → `held` bez cesty, kreditu
a událostí (i triviální krok a přibližovací `planMove` s `by`), pořadí `invalid_payload` → `held`
před `out_of_bounds` a `immobile` před `held`, po odebrání posledního držitele chůze funguje,
`stop` dál `ok`; nový záměr řízení → `held`, uložený jako ukončený, 12 heartbeatů nic nezmění,
ani po uvolnění odmítnuté `seq` neožije a nové `seq` jde; uvolnění (`null`) `ok`; odmítnutý záměr
ukončí aktivní starý s `immobile`; pojistka systému (`superseded`, bez kroku); `MoveHold`
a `Immobile` se navzájem neruší.

## M6.2 (ADR 0038, 0040, [M6.2 §6.4, §7.1](../milestones/M6.2.md))

- **`teleport(ctx, entity, x, z, reason)`** (aditivní veřejné API, důvody `travel`, `respawn`, `jump` a od R2.2 `blink`):
  přesune živou i mrtvou entitu s `Position` a `InZone` na `(x, z)` přichycené k nejbližší
  průchozí buňce do `snap_radius_m`; zastaví cestu (`halted`) a řízení klávesami (`superseded`,
  uložené `seq` zůstává, staré heartbeaty ho neoživí), heading zůstává, vydá
  `movement.teleported {entity, x, z, heading, reason}`. Vrátí bod přistání, nebo `null` (nic se
  nezměnilo) pro neznámou entitu či zónu, bod mimo zónu nebo bez průchozí buňky poblíž. Server
  posílá jen běžnou změnu pozice (vlastník přichytí jako po `gm.teleported`). Volá ho modul
  `travel`; `gm.teleport` zůstává beze změny.
- **Okénkové A\*** viz Algoritmy; nové exporty `searchWindow`, `pathScratchCells` (velikost sdílené
  pomocné paměti, výpis sim-runneru), `WINDOW_REQUIRED_CELLS`, `drainPathWindowSamples`.
- Testy: `pathfinding.test.ts` (každé hledání stávajících testů běží okénkově i nad celou mřížkou
  se stejným výsledkem; náhodné mřížky s překážkami a mezemi ceny; okraj mřížky a strop uzlů;
  mřížka 1100² vyžaduje `maxCost` a alokuje jen okno), `travel/travel.test.ts` (teleport při
  cestě a oživení).

## Dlouhé cesty (M4.15, ADR 0048)

Kód `route.ts` (čisté funkce), `api.ts` (`planRoute`, `planLeg`, `extendRoute`, `endRoute`) a systém
`movement.route`. Platí jen pro vlastní `move_to` (`allowRoute: true`) a jen když má obsah nepovinnou
část `balance.movement.route`; bez ní, pro boj, AI i kořist zůstávají limity z M4.2.

**Plánování** (po kroku 8):

1. A\* přes `spatial.routeGraph` od uzlu postavy k uzlu cíle. Uzly se platí ze stejného kreditu
   postavy a rozpočtu zóny jako přesné hledání (nedostatek = `busy`). Nenajde-li se, `unreachable`;
   odhad délky nad `max_length_m` = `too_far`.
2. Cíl do `max_target_distance_m` vzdušnou čarou a do `direct_length_m` po trase dostane jedno přesné
   hledání jako dřív. Když narazí na limit délky nebo počtu bodů, pokračuje se bodem 3.
3. Jinak první **úsek**: přesná cesta k nejvzdálenějšímu uzlu trasy do
   `min(max_path_length_m, max(leg_min_m, rychlost × leg_s))`, nejméně k dalšímu uzlu, nebo rovnou
   k cíli. Zbytek nese `MovePath.route {goal, nodes, next, remainingM}` (`remainingM` = odhad od
   posledního bodu cesty k cíli).

**Navazování** (`movement.route`, fáze `update`, pořadí 2, entity vzestupně): když do konce úseku zbývá
nejvýš `max(refill_min_m, rychlost × refill_s)`, naplánuje se další z bodu `overlap_m` před postavou
(nejméně čtvrtina té vzdálenosti, aby při vysoké rychlosti spoj ležel i před postavou v klientovi),
konec cesty za tím bodem se nahradí a vydá se `movement.extended` se stejným `seq`. Postava tedy nikdy
neprochází středem dlaždice a na spojích se nezastaví. `busy` se zkouší každý tick znovu, v posledním
ticku úseku ještě jednou s `search_nodes_when_busy` uzly bez ohledu na kredit; když ani to nevyjde,
`endRoute('interrupted')`.

**Konec trasy.** Trasa je součást `MovePath`, takže ji bez zvláštních pravidel a bez události ukončí
vše, co cestu nahradí nebo odebere: `stop`, nový záměr řízení, nová cesta (i přiblížení k boji
a ke kořisti), sesílání, posazení, smrt, přesun. Zásah (i minutý, rozdaný i schytaný) ukončí jen
trasu: `locomotion` volá `endRoute(…, 'combat')`, postava dojde rozdělaný úsek a vlastník dostane
`route_ended`. Znehybnění (pavučina bez poškození) zavolá totéž z `effects` a postava zůstane stát.
Přečasování (`setSpeedFactor`) trasu zachová.

Postavu nesmí vést dál stránka, která o cestě neví: `ZoneRoom` při převzetí postavy a na začátku
bojového setrvání zařadí `movement.stop` (`endOwnWalk`; sesílající postavu nechá být, ta stojí a `stop`
by sesílání přerušil). Obnovené spojení cestu nechává, táž stránka její `seq` zná.

**Události:** `movement.started`, `movement.retimed` a `movement.extended` nesou `route {x, z, remainingM}`
(tady `remainingM` = odhad od prvního bodu události), poslední úsek ho nemá; `movement.route_ended
{entity, seq, reason: combat|interrupted, x, z, tick}`. Sekce profileru `movement.route_search`.

**Rychlost** (M4.15): meze násobiče a skládání zdrojů jsou `SPEED_FACTOR_LIMITS` (0,1–6)
a `composeSpeedMps` v `@ronnage/shared/speed.ts`, stejný výraz používá předpověď klienta. Zdroje
v pořadí `effects`, `gm` (super režim), `locomotion`.

**Testy:** `route.test.ts` (bludiště 400 × 300 m s ostrůvkem a otevřená zóna 1000 × 600 m: krátký
cíl beze změny, daleký cíl přes více úseků a přesný příchod, délka do 10 % od nejkratší, bez
zastavení při 5, 9 a 27 m/s, `unreachable`, `too_far`, `busy`, start z blokované buňky, starý obsah, každý
způsob zrušení, `endRoute`, přečasování, čekání na kredit, 100 chodců, determinismus), skutečná mapa
v `tools/sim-runner/src/detour.test.ts`, invariant `route_state_valid` ve všech scénářích.

## Zem, která bolí (M4.18, ADR 0070)

Kód `ground.ts`. Zem z `balance.hazards.grounds` stojí hledání cesty víc než svou délku, zdí není nikdy.

- **Cena:** vstup na takovou buňku stojí navíc `path_cost_m` buněk (metr praskliny = 6 m navíc). `findPath` a `smoothPath`
  dostanou `avoid {cells, extra}`; vyhlazená úsečka nesmí přejít víc takových buněk než kousek cesty, který nahrazuje. Leží-li
  celé okno hledání mimo takovou zem (`HazardGrid.bounds`), `avoid` se nepředá a výsledek je totožný jako dřív.
- **Limity jsou metry:** hledání s obcházením smí použít nejvýš čtvrtinu `max_search_nodes` a polovinu toho, co postavě zbývá, a obyčejnému
  hledání nechá aspoň `search_nodes_when_busy` uzlů. Ve vytíženém ticku a v posledním pokusu úseku se proto neobchází, zato krátký klik vyjde.
  Když neuspěje, je cesta delší než limit nebo má moc bodů, rozhodne obyčejné hledání.
- **Kdo neobchází:** entita s `GroundProof {ids}` (dává ji `spawn` z `mob.hazard_proof`). Řízení klávesami se nemění.
- **Konec přiblížení:** `isWalkingOffGround` nechá bojovníka, sesílajícího i sběrače dojít nejvýš o 1,5 m dál, když by jinak zůstal
  stát na takové zemi a cíl má v dosahu i odtamtud. `planApproach` v `combat` míří rovnou na neškodné místo. Klik do praskliny vede do ní.
- `routeGraph` bere za zástupce dílu neškodnou buňku, pokud ji díl má.

Test `ground.test.ts`; měření na skutečné mapě v ADR 0070.

**Cena, kterou říká jiný modul** (P1, [ADR 0095](../adr/0095-the-sea-has-a-clock.md), `ground-price.ts`): `registerGroundPrice(world, provider)` jako `registerDialogueFacts` u `npc`. `GroundPrice` = `cells` (kódy buněk, pro mapu napořád
táž), `bounds` a `extraMetres(ctx, entity)`: kolik metrů navíc stojí metr v tomto ticku podle kódu. Ptá se jen hledání, jehož okno na takovou zem dosáhne, a platí pro něj všechno výš. Leží-li v okně i zem, která bolí, platí obě ceny
(`joinAvoided`). Použije ji `tide` pro zatopené mělčiny.

**Dlouhá cesta tu cenu zná celá** (`priced-route.ts`): `graphFor` dá chodci, kterému teď něco stojí víc, hrubý graf s týmiž díly a hranami, ale úseky končí na nejlevnější buňce dílu a hrana stojí tolik, kolik je v průměru drahá její zem. Bez toho by
úseky poslušně obcházely vodu kolem bodů, které leží uprostřed ní (Brodec → Konec světa za přílivu 47 s místo 40). Díly jsou stejné, takže cesta smí přejít z jednoho grafu do druhého uprostřed. První takový klik stojí asi 25 ms, další tolik co dřív. Dokud se voda hýbe, je nová cena
několikrát za sekundu a s ní nový graf (`withPrice`, asi 0,3 ms v ticku toho, kdo zrovna klikne): co se v něm mění, je proto připravené předem (`Parts`).

## Rozběh (R2.1)

`dash(ctx, entity, to, {speedMps, by, seq?})` v `dash.ts`: jedna rovná úsečka pevnou rychlostí, končí před první zavřenou buňkou (`straightReach`). Pro všechny okolo je to
obyčejná cesta (`movement.started`, vlastníkovi `path`), jen `MovePath.dash` je `true`. Ukončí řízení klávesami, sám skončí každým vlastním pohybem. Odmítne znehybněného, sedícího a toho, kdo
stojí čelem ke zdi. Patří dovednosti, ne chůzi: **auto-útok ho přežije** a `combat.update` počká (`isDashing`), než doběhne; stejně tak `ai`.

**Hráč (R2.2, Zteč):** nový záměr kláves (`movement.steer` s úhlem) během rozběhu běh nezastaví. Uloží se rovnou jako ukončený (`superseded`), odpověď je `ok` a klient dostane `steer_ack`, po kterém
nechá klávesy odpočinout. Otočení kamery s drženým `W` je totiž nový záměr patnáctkrát za vteřinu a rozběh by nepřežil první z nich. Klik a `stop` běh ukončí dál.

## Svezení (P1, ADR 0095)

`ride(ctx, entity, line, {speedMps, by})` v `ride.ts`: proud veze entitu po čáře, kterou řekne volající (`tide`), pevnou rychlostí, bez hledání. Obyčejná cesta s `MovePath.ride` (`path.ride` vlastníkovi), končí před prvním kusem, kde něco stojí, a
`max_waypoints` pro ni neplatí. Ukončí řízení klávesami; ukončí ji cokoli, co nahradí nebo zruší cestu. Odmítne znehybněného a sedícího.

**Krok 5d `movement.steer`:** nový záměr s úhlem nejvýš `balance.tide.along_deg` od směru k dalšímu bodu jízdy se uloží rovnou jako ukončený (`superseded`, 0 kroků), odpověď je `ok`, nic se neemituje a jízda trvá; klient dostane `steer_ack` a páčku nechá
odpočinout. Dál od proudu platí krok 6. Směr si modul počítá z vlastní cesty, na `tide` nezávisí.

## Přeskok (R2.2)

`teleport` s důvodem `blink` volá jen `skills`. Od ostatních přesunů se liší dvěma věcmi: nedává úkryt (`hazards`), jinak by to byla cesta přes žár a z plochy do plochy, a **neukončí řízení klávesami**: kdo utíká
s drženou klávesou, běží z nového místa dál.

Testy: `pathfinding.test.ts` (`straightReach`), `skills/fights.test.ts`, `skills/late-skills.test.ts`.
