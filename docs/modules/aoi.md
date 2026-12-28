# Modul `aoi`

Kód: `packages/sim/src/modules/aoi/`. Rozhodnutí: [ADR 0007](../adr/0007-map-movement-aoi.md),
specifikace: [M2 §5.4](../milestones/M2.md).

## Účel

Oblast zájmu (area of interest): rozdělí zónu na čtvercové buňky a každému pozorovateli (hráči)
určí, které entity vidí, totiž ty v jeho buňce a buňkách kolem ní. Změny hlásí událostmi
`aoi.entered` / `aoi.left`, které server zrcadlí do Colyseus `StateView`, takže klient dostává jen
okolí. Neřeší přenos dat ani výběr polí (to je věc serveru) a nesdílí pohledy mezi hráči.

## Závislosti

- `dependsOn`: `['spatial', 'presence']` (`Position` z `spatial`, událost
  `presence.player_entered`, obojí jen přes `index.ts`).
- Obsah (`contentSchemas`): `balance.aoi`.

## Veřejné rozhraní (`index.ts`)

| Export                       | Popis                                                                                                                                                                                                                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aoiModule`                  | Definice modulu pro `modules/registry.ts`.                                                                                                                                                                                                                                            |
| `AoiCell`, `AoiObserver`     | Komponenty `aoi.cell` a `aoi.observer` (mimo modul jen ke čtení).                                                                                                                                                                                                                     |
| `visibleTo(world, observer)` | Entity, které pozorovatel právě vidí (vzestupně, včetně sebe); pro ne-pozorovatele prázdné pole.                                                                                                                                                                                      |
| `mayMeet(world, a, b)`       | (R2.4, [ADR 0090](../adr/0090-private-fights.md)) smějí se ti dva vidět a zasáhnout? Souměrné; bez `presence.private` vždy ano. **Kdo hledá podle vzdálenosti nebo podle strany, ptá se tady.** Čte jen komponenty `presence`, proto ji volá i modul, který `aoi` nemá v `dependsOn`. |
| `aoiStats(world)`            | `{ tracked, occupiedCells, observers }` pro metriky (`ronnage_aoi_cells`).                                                                                                                                                                                                            |
| `AoiStats`                   | Typ výsledku `aoiStats`.                                                                                                                                                                                                                                                              |

## Komponenty

| Komponenta (`defineComponent`) | Pole                       | Popis                                                                                                                                                 |
| ------------------------------ | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aoi.cell`                     | `cx: number`, `cz: number` | Buňka AOI každé entity s `Position` (přiděluje `aoi.update` s hysterezí). Entita, která `Position` ztratí, ztratí i `aoi.cell`.                       |
| `aoi.observer`                 | `visible: EntityId[]`      | Entita, která sleduje okolí (hráč, přidá se při `presence.player_entered`). `visible` je vzestupně seřazené, po prvním `aoi.update` vždy včetně sebe. |

## Příkazy

Žádné.

## Události

| Událost (`SimEvents`) | Payload                | Kdo ji emituje | Kdo poslouchá                                                      |
| --------------------- | ---------------------- | -------------- | ------------------------------------------------------------------ |
| `aoi.entered`         | `{ observer, entity }` | `aoi.update`   | `ZoneRoom` (`client.view.add`, metrika `ronnage_aoi_events_total`) |
| `aoi.left`            | `{ observer, entity }` | `aoi.update`   | `ZoneRoom` (`client.view.remove`, metrika)                         |

Pořadí v ticku: pozorovatelé vzestupně podle id; u každého nejdřív všechna `aoi.left` (entity
vzestupně), pak všechna `aoi.entered` (vzestupně). Zničená entita (despawn) z viditelných množin
zmizí **potichu**, bez `aoi.left`: server smaže její stav, a tím ji odstraní ze všech pohledů.

## Odběry (`subscribe`)

- `presence.player_entered` → entitě se přidá `AoiObserver { visible: [] }` (pokud ho ještě nemá).
  Sebe i okolí uvidí hráč v `aoi.update` téhož ticku.
- `entity.destroyed` → id se odebere z `visible` všech pozorovatelů (bez událostí).

## Systémy

| Systém       | Fáze          | Pořadí | Co dělá                                                                                                 |
| ------------ | ------------- | ------ | ------------------------------------------------------------------------------------------------------- |
| `aoi.update` | `post_update` | 0      | Po pohybu přidělí buňky a přepočítá viditelnou množinu každému pozorovateli, u kterého se něco změnilo. |

R2.4: soukromé entity (`presence.private`) do společného indexu nepatří. Projdou se zvlášť a uvidí je jen ten, komu patří (stejná odpověď jako `mayMeet`, ale pro všechny naráz: `hiddenByCharacter`), takže ostatní dvojice
nikdo na nic neptá.

Postup `aoi.update`:

1. Pro každou entitu s `Position` (vzestupně): `raw = (floor(x / size), floor(z / size))`. Bez
   `AoiCell` → nastaví `raw`. Liší-li se `raw` od současné buňky, přepne se jen tehdy, když je pozice
   mimo současnou buňku rozšířenou o `hysteresis_m` na každou stranu
   (`x < cx·size − h || x ≥ (cx + 1)·size + h`, totéž pro z). Entita s nekonečnou pozicí, která
   ještě buňku nemá, se nesleduje.
2. Index buňka → entity (vzestupně) zůstává mezi ticky, mění se jen u toho, kdo změnil buňku (viz „Paměť mezi ticky“).
3. Pro každého pozorovatele s `AoiCell` (vzestupně): nová množina = všechny entity v buňkách
   s `|Δcx| ≤ r` a `|Δcz| ≤ r`, vzestupně (včetně sebe). Rozdíl proti uložené množině → `aoi.left`,
   pak `aoi.entered`; nová množina se uloží (nový objekt). Beze změny se nic nezapisuje.

Viditelnost je symetrická (všichni mají stejnou velikost buňky a poloměr). Složitost
O(entity + pozorovatelé × 9 buněk), entity v devíti buňkách projde jen pozorovatel, kolem kterého se něco změnilo.

### Paměť mezi ticky (`memory.ts`)

Skoro všichni stojí nebo jdou uvnitř své buňky. Modul si proto pro každý svět pamatuje, co viděl naposledy, a co se nezměnilo, znovu nepočítá.
Výsledek ani pořadí událostí na tom nezávisí, `memory.test.ts` ho v náhodném životě zóny porovnává s výpočtem od nuly.

- U každé entity objekt `Position`, který viděl naposledy. Tentýž objekt = nepohnula se. **Pozici proto nikdy neměň uvnitř objektu**, vždy `world.add` s novým.
- U každé buňky číslo posledního updatu, ve kterém se změnil její seznam. Pozorovatel se přeskočí, když má tutéž buňku, týž `AoiObserver` a žádná z devíti buněk se od jeho posledního pohledu nezměnila.
- Komu patří něco soukromého, toho se zkratka netýká a počítá se celý: soukromé věci v seznamech buněk nejsou a jejich pohyb v nich není vidět. Ostatních se cizí souboje nedotknou.
- Kdo přibyl, zmizel nebo dostal či ztratil `presence.private`, se pozná podle toho, že `world.query` vrátil jiný seznam.
- **Do paměti píše jen `aoi.update`.** `aoiStats` z ní jen čte, a když od posledního updatu někdo zmizel, buňky spočítá od nuly. Smí se na něj proto zeptat kdokoli a kdykoli, i posluchač `aoi.left` uprostřed updatu.

Pravidlo pro všechny systémy a naměřená čísla: [ADR 0101](../adr/0101-the-same-object-means-no-change.md). Na počítači Mac s 300 chodci klesl `aoi.update` z 0,51 na 0,15 ms.

## Data a balanc

`content/balance.yaml`, sekce `aoi` (schéma `AoiRulesSchema`):

| Klíč           | Význam                                                                                |
| -------------- | ------------------------------------------------------------------------------------- |
| `cell_size_m`  | hrana čtvercové buňky v metrech (32)                                                  |
| `radius_cells` | Čebyševův poloměr viditelných buněk (1 = vlastní buňka + 8 sousedních, 96 × 96 m)     |
| `hysteresis_m` | o kolik metrů musí entita překročit hranici, než změní buňku (2; < `cell_size_m / 2`) |

Žádné hráčské texty.

## Rozhodnutí implementace (M2)

- **AOI sleduje všechny entity s `Position`**, nejen hráče, takže moby z M3 budou vidět bez změny
  modulu; pozorovateli jsou ale jen hráči.
- **Hystereze platí jen pro změnu buňky, ne pro první přidělení** (nová entita dostane přímo
  svou buňku).
- **Pozorovatel bez `Position`** (nemělo by nastat) se v `aoi.update` přeskočí a jeho množina
  zůstane, jak byla.

## Testy

- `packages/sim/src/modules/aoi/aoi.test.ts` (seed 42, otevřená zóna 320 × 320 m, pozice se mezi
  ticky zapisují přímo): první update (sebe + sousedé, nic dalšího), soused odejde o dvě buňky
  a vrátí se (symetricky), skok přes víc buněk, hystereze (kmitání ±1 m kolem hranice nic
  neemituje, přechod o ≥ 2 m přepne, totéž zpět), pozorovatel odejde a vrátí se, pořadí (`left`
  před `entered`, vzestupně), zničená entita zmizí potichu, spawn i despawn v jednom ticku,
  entita bez pozorovatele (budoucí mob) a ztráta `Position`, `radius_cells` z balancu, `aoiStats`,
  determinismus.
- `memory.test.ts`: 4 náhodné životy zóny po 400 ticích (pohyb, skoky, zánik, ztráta pozice, soukromé entity i jejich změna) proti výpočtu od nuly: buňky, viditelné množiny, události i jejich pořadí, `aoiStats`; dotaz uprostřed updatu nic nezmění pozorovatelům, kteří teprve přijdou na řadu.
- Invarianty v `tools/sim-runner` (scénář `walkers`): `aoi_self_visible`, `aoi_symmetric`.
