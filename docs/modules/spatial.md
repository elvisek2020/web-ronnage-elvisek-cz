# Modul `spatial`

Kód: `packages/sim/src/modules/spatial/`. Rozhodnutí: [ADR 0006](../adr/0006-zone-presence.md),
[ADR 0007](../adr/0007-map-movement-aoi.md), specifikace: [M1 §5.1](../milestones/M1.md),
[M2 §5.1](../milestones/M2.md).

## Účel

Vlastní komponenty pozice a příslušnosti k zóně a geometrii zóny: je bod uvnitř zóny, kde je spawn
point a (od M2) navigační mřížku zóny, tedy které buňky 0,5 × 0,5 m jsou průchozí. Sám nic nehýbe:
pohyb dělá modul `movement`, moby přijdou v M3. Ostatní moduly čtou a zapisují pozici a mřížku jen
přes `index.ts` tohoto modulu.

## Závislosti

- `dependsOn`: žádné (`[]`).
- Obsah: žádná vlastní sekce (`contentSchemas` nemá). Pomocné funkce zóny dostávají objekt `Zone`
  od volajícího; `navGridFor` čte `content.zones[zoneId]` a u zóny s mapou
  `content.maps[zone.map].nav` (zkompilovaná mapa z Tiled, viz ADR 0007).

## Veřejné rozhraní (`index.ts`)

| Export                                 | Popis                                                                                                                                                                                                                               |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `spatialModule`                        | Definice modulu pro `modules/registry.ts`.                                                                                                                                                                                          |
| `Position`                             | Komponenta i typ `{ x, z, heading }`.                                                                                                                                                                                               |
| `isInsideZone(zone, x, z)`             | `true`, když jsou `x` i `z` konečná čísla a platí `0 ≤ x ≤ size.width`, `0 ≤ z ≤ size.depth` (okraje patří dovnitř).                                                                                                                |
| `zoneSpawnPosition(zone)`              | Spawn point zóny jako nová `Position` `{ x: spawn_point.x, z: spawn_point.z, heading: 0 }` (pokaždé nový objekt).                                                                                                                   |
| `InZone`                               | Komponenta i typ `{ zoneId }` (M2).                                                                                                                                                                                                 |
| `navGridFor(content, zoneId)`          | Navigační mřížka zóny (`NavGrid`), viz níže. Výsledek je sdílený, jen ke čtení.                                                                                                                                                     |
| `cellAt(grid, x, z)`                   | Buňka `{ col, row }` pod bodem, nebo `null` (nekonečné souřadnice, mimo `[0, width] × [0, depth]`). Bod na vzdáleném okraji (`x == width`, `z == depth`) patří poslední buňce.                                                      |
| `cellCenter(grid, col, row)`           | Střed buňky v metrech.                                                                                                                                                                                                              |
| `isCellWalkable(grid, col, row)`       | Buňka je v mřížce a není blokovaná.                                                                                                                                                                                                 |
| `isWalkable(grid, x, z)`               | Bod leží v zóně na průchozí buňce.                                                                                                                                                                                                  |
| `nearestWalkable(grid, x, z, radiusM)` | Bod se nejdřív ořízne do zóny; je-li průchozí, vrátí se (kopie). Jinak střed nejbližší průchozí buňky v eukleidovské vzdálenosti ≤ `radiusM` (shoda → menší index buňky), jinak `null`. Prohledává jen čtverec kolem poloměru.      |
| `navRegions(grid)`                     | Souvislé průchozí oblasti (ADR 0008): `Int32Array` s 0 pro blokovanou buňku a 1… pro oblast; spojení jen přes hrany (= konektivita A\* bez řezání rohů), čísla v pořadí průchodu řádků. Jednou na mřížku (flood fill), pak z cache. |
| `routeGraph(grid, tileCells, hazard?)` | M4.15 (ADR 0048): hrubý graf zóny pro dlouhé cesty (`RouteGraph`), viz níže. Sdílený, jen ke čtení.                                                                                                                                 |
| `NavGrid`, `GridCell`, `Point2`        | Typy mřížky, buňky a bodu.                                                                                                                                                                                                          |

## Komponenty

| Komponenta (`defineComponent`) | Pole                                        | Popis                                                                                                                                                              |
| ------------------------------ | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `spatial.position`             | `x: number`, `z: number`, `heading: number` | Pozice v metrech na rovině zóny (souřadnice od `(0, 0)` do `(width, depth)`). `heading` v radiánech kolem osy +Y v konvenci three.js: `0` míří na +Z, `π/2` na +X. |
| `spatial.in_zone`              | `zoneId: string`                            | Zóna, ve které entita žije (M2). Nastavuje se spolu s `Position` (`presence.spawn`, moby v M3), aby `movement` našel navigační mřížku.                             |

## Navigační mřížka (M2)

- Buňka `(col, row)` pokrývá `x ∈ [col·cell, (col + 1)·cell)`, `z` obdobně; index = `row · cols + col`.
  `blocked` má jeden bajt na buňku (1 = blokovaná).
- **Zóna s mapou:** `content.maps[zone.map].nav` se dekóduje přes `decodeBlockedRuns`
  z `@ronnage/content-schema` (RLE běhy průchozí/blokovaná). `width = cols · cell_size_m`,
  `depth = rows · cell_size_m` (content:check hlídá, že sedí s `zone.size`).
- **Zóna bez mapy** (testovací zóny): celá průchozí mřížka buněk `MAP_CELL_SIZE_M` (0,5 m),
  `cols = ceil(width / 0,5)`, `rows = ceil(depth / 0,5)`; `width`/`depth` jsou přesně rozměry zóny
  (poslední sloupec/řádek může být neúplný, když rozměr není násobkem 0,5 m).
- **Cache:** modulová `WeakMap` klíčovaná objektem `nav` (zóna s mapou) nebo objektem zóny (bez
  mapy), uvnitř podle `zoneId`. Opakované volání je O(1), nový content bundle nikdy nedostane
  starou mřížku a zóny sdílející jednu mapu sdílejí i pole `blocked`.
- Neznámá zóna (i zděděné klíče jako `toString`) nebo chybějící mapa → výjimka (content-build
  obojí vylučuje, v simulaci jde o chybu).

## Hrubý graf zóny (M4.15, ADR 0048)

`routeGraph(grid, tileCells)` rozřeže mřížku na čtvercové dlaždice (`balance.movement.route.tile_m`,
8 m = 16 buněk). **Uzel** je jedna souvislá průchozí část dlaždice (spojení přes hrany buněk, stejná
konektivita jako A\*), **hrana** spojuje části, které se dotýkají přes hranici dlaždic. Graf je
proto přesný v dosažitelnosti: dvě buňky jsou spojené v mřížce právě tehdy, když jsou spojené
jejich uzly. Nepřesná je jen délka.

- `x`, `z`: zástupný bod uzlu = střed jeho buňky nejblíž těžišti (shoda: menší index), tedy vždy
  průchozí. Cena hrany je vzdálenost zástupných bodů v metrech.
- **Hrany do rohu** spojují i části dvou dlaždic, které se dotýkají jen rohem, když vedou obě
  cesty kolem rohu (přes dlaždici vedle i přes dlaždici pod nebo nad). Dosažitelnost nemění, bez
  nich by ale šikmá cesta vycházela jako schodiště až o 41 % delší. Odhad délky je s nimi proti
  skutečné nejkratší cestě v mediánu +1,5 %, nejhůř +12 %.
- `nodeOfCell` (Int32, 17 MB pro 2048²), `edgeStart` / `edgeTo` / `edgeCost` v typovaných polích, id
  uzlů v pořadí průchodu dlaždicemi (deterministické). Cache podle mřížky a velikosti dlaždice jako
  `navRegions`.
- Skutečná mapa: 13 211 uzlů, 96 520 hran, stavba asi 60 ms při startu zóny
  (`movement.prepareNavigation`).

## Zem, která bolí (M4.18, ADR 0070)

`hazardGridFor(content, zoneId)` vrací mřížku navigačních buněk s kódem nebezpečné země (`cells`, `ids`, `bounds` = obdélník, ve
kterém všechny leží), nebo `null` pro obsah a mapy bez ní. `hazardAt(grid, x, z)` řekne id země pod bodem. Staví se jednou
z vrstvy `ground` zkompilované mapy, sdílená, jen ke čtení. Čte ji `hazards` (popálení) a `movement` (cena cesty).

## Příkazy

Žádné.

## Události

Žádné. Vznik a zánik entit hlásí jádro (`entity.created` / `entity.destroyed`), příchod
a odchod hráčů modul `presence`, pohyb modul `movement`.

## Systémy

Žádné.

## Data a balanc

- Rozměry, spawn point a odkaz na mapu zóny jsou v `content/zones/*.yaml` (`size`, `spawn_point`,
  `map`). Schéma už při sestavení obsahu ověří, že spawn point leží uvnitř zóny; content:check
  navíc, že leží na průchozí buňce mapy.
- Mapa: `content/maps/<jméno>.tmj` (Tiled), kompiluje ji `tools/content-build` do
  `ContentBundle.maps` (ADR 0007).
- Žádné konstanty ani hráčské texty.

## Testy

- `packages/sim/src/modules/spatial/spatial.test.ts`: `isInsideZone` (uvnitř, přesně na okrajích,
  mimo, `NaN` a `±Infinity`), `zoneSpawnPosition` (hodnoty, heading 0, nový objekt při každém
  volání) a headless běh modulu se seedem 42 (komponenta se zaregistruje, modul nic neemituje).
- `packages/sim/src/modules/spatial/nav.test.ts` (ručně kreslené mapy přes `createTestMap`):
  otevřená mřížka (i rozměr, který není násobkem 0,5 m), dekódovaná mřížka, cache (stejný bundle
  → stejný objekt, nová mapa → nový objekt, sdílená mapa → vlastní `zoneId` a sdílené `blocked`),
  výjimky pro neznámou zónu a chybějící mapu; `cellAt` (okraje, mimo zónu, `NaN`/`Infinity`),
  `cellCenter`, `isCellWalkable`, `isWalkable`; `nearestWalkable` (průchozí bod, oříznutí do zóny,
  přichycení, shoda vzdáleností → menší index, poloměr včetně hranice, nekonečný vstup);
  `navRegions` (oblasti v pořadí průchodu, kapsa spojená jen diagonálou je vlastní oblast, cache,
  otevřená zóna = jedna oblast).
- `packages/sim/src/modules/registry.test.ts`: pořadí modulů `spatial`, `movement`, `presence`,
  `aoi` při libovolném pořadí v seznamu.
- `packages/sim/src/modules/spatial/route-graph.test.ts` (M4.15): části dlaždice, zástupný bod, hrany přes
  hranici a do rohu, neúplné dlaždice a jediný sloupec, stejné souvislé části jako `navRegions` na
  náhodných mapách, cache a determinismus, otevřená zóna 1024 × 1536 m.
