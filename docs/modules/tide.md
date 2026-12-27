# Modul `tide` (příliv)

Kód: `packages/shared/src/{tide,tide-lines}.ts` (hodiny, zem, čáry), `packages/sim/src/modules/tide/`, `tools/content-build/src/{tide,maps/tide-grid}.ts` (vrstva mapy), `apps/server/src/features/tide/`,
`apps/client/src/{tide,features/tide,render/tide}/`. Rozhodnutí: [ADR 0095](../adr/0095-the-sea-has-a-clock.md), rozhraní a práce: [T1](../milestones/T1.md).

> **Stav:** vydáno 20261227.1430 (pravidla, země, obraz, lidé a nálezy). Obraz popisuje [client-tide.md](client-tide.md), nálezy [client-finds.md](client-finds.md).

## Účel

Moře, které odchází a vrací se. Za přílivu **mělčina zdržuje a stružka nese**. Nic nezavírá, nikoho nezraní, tvorů se netýká; boty zdržuje jako hráče, ale nikdy je neveze. Neřeší vzhled vody ani kreslení řetězu a nikomu neříká, kdy voda přijde: to ví každý sám.

## Hodiny

`tideAt(zone.tide, worldMs)` → `{ phase, sinceMs, leftMs, share, flow, warning, tide }`. Čas je vždy **čas světa** (`worldMsOf` v simulaci, `ctx.clock.worldMs()` v klientovi), první odliv začal v okamžiku 0.

| Část      | Trvá  | `share` | Proud (`flow`)                                     |
| --------- | ----- | ------- | -------------------------------------------------- |
| `ebb`     | 12:30 | 0       | stojí; poslední minuta je `warning`                |
| `rising`  | 2:30  | 0 → 1   | domů (1), jakmile moře dosáhne `current_from_m`    |
| `flood`   | 6:00  | 1       | domů                                               |
| `falling` | 3:48  | 1 → 0   | ven (−1), dokud moře neklesne pod `current_from_m` |

Hladina v místě = `sea_m[0] + (sea_m[1] − sea_m[0]) × share × rise` (`seaLevelAt`); `rise` říká mapa, v přístavu Kotvína je 0.

## Kde voda něco dělá

`map.tide` počítá content-build (`compileTideGrid`): po metru `shoal` | `gully` | nic, po vzorku výškového pole `rise` (0–100). Platí jen buňka s povrchem `tideflat` nebo `gully`, nad kterou za přílivu stojí aspoň
`balance.tide.wade_from_m` vody. `openTideGround` k tomu jednou při otevření mapy dopočítá `cover`: od kolikátého dílu přílivu buňka platí. Pravidla, cena cest, predikce, atlas i boti se ptají jen `floodedKindAt` nebo `cover`,
**nikdy na druh země**.

## Závislosti

- `dependsOn`: `spatial`, `movement`, `locomotion`, `presence`, `progression` (úroveň), `gm` (super režim), `npc` (čas světa, kdo mluví), `hazards` (kdo je pryč, `HazardShelter`) a `vitals`, `rest`, `combat`, `skills`, `travel`, `quests` (kdo něco dělá,
  toho proud nevezme). Na `tide` nezávisí nikdo, v pořadí modulů je poslední. Kdo pod ním chce vědět, jak je moře (`spawn`, `events`, `quests`), ptá se `spatial`: `seaNowIn`, `isUnderSea` (`registerSea`, zapíše se `tide` sám).
- Obsah: `zones.*.tide`, `balance.tide`, `maps.*.tide` a `height`. Chybí-li kterákoli část, modul nedělá nic.

## Komponenty

| Komponenta  | Pole                      | Popis                                                              |
| ----------- | ------------------------- | ------------------------------------------------------------------ |
| `tide.wait` | `gully`, `dir`, `sinceMs` | postava stojí v tekoucí stružce a proud ji vezme (`carry_after_s`) |
| `tide.ride` | `gully`, `flow`           | proud ji veze; cesta je `MovePath` s `ride`. Nic se neukládá       |

## Události

| Událost              | Payload                                           | Kdo poslouchá                              |
| -------------------- | ------------------------------------------------- | ------------------------------------------ |
| `tide.carry_changed` | `{ entity, carry: { remainingMs, dir } \| null }` | server → `tide_carry` vlastníkovi          |
| `tide.ride_changed`  | `{ entity, riding }`                              | server → `PlayerState.ride` všem na dohled |

## Systémy

| Systém       | Fáze         | Pořadí | Co dělá                                                                              |
| ------------ | ------------ | ------ | ------------------------------------------------------------------------------------ |
| `tide.water` | `pre_update` | 19     | brodění, čtyři vteřiny, svezení; před `locomotion.unlock`, ať má tick jednu rychlost |

Pro každou postavu hráče i bota: nejdřív jede-li dál, pak jak rychle smí běžet, nakonec jestli ji proud vezme. Dívá se tam, kde krok tohoto ticku **začíná**; klient se ptá na totéž místo.

## Brodění

`floodedKindAt` není `none` → `wadeStepOf(úroveň)` → `setWadeStep` modulu `locomotion`: do úrovně 20 chůze (5 m/s), 21 dá 6, 22 dá 7,2, od 23 voda nezdržuje. Je to třetí důvod v `Run` vedle přání a zámku po ráně (`runFactorOf`), nic se kvůli
němu neposílá, rozběhnutou cestu přečasuje jako přepnutí běhu. Nová úroveň uprostřed kroku platí od dalšího ticku, klient ji zná o cestu zprávy později (`--scenario steer`, `levelUpTick`). Kdo jde nebo bojuje, vodu nepozná, proto je **boj ve vodě tentýž boj jako na souši** a každá ohlášená plocha stejně férová. Super režim správců (`superModeOf`) voda nezdržuje.

## Svezení

1. **Čtyři vteřiny.** Postava je v buňce `gully`, proud běží (`flow`) a před ní zbývá aspoň 15 m čáry: vznikne `TideWait` a `tide.carry_changed`. Krok na mělčinu, cokoli ze seznamu níž nebo proud, který se obrátil, počítání ruší a začne se znovu.
   Šipka kruhu se otočí, až když se stružka stočí o 20°.
2. **Jízda.** `ride` modulu `movement`: obyčejná cesta pevnou rychlostí `ride_mps` po zbytku čáry, s `MovePath.ride`, nikdo ji nehledá. K čáře se přidá aspoň 4 m před sebou, takže nejdřív neskočí napříč. `seq` je poslední záměr, který server slyšel.
3. **Konec.** `ridesOn` se dívá každý tick, neposlouchá: cesta zmizela nebo ji nahradila jiná (klik, `stop`, sednutí, smrt, přesun), proud stojí nebo se obrátil, nebo postava něco dělá. Jen dovednost bez sesílání po sobě v komponentách nic nenechá, tu
   hlásí `skills.used`. Kdo konec způsobil sám, ten tick už jde svou rychlostí.

**Nikdy neveze:** bota, mrtvého, znehybněného, sedícího, kdo bojuje (`isInCombat`), útočí, jde použít dovednost nebo sesílá, jde ke své kořisti (`LootApproach`, ruční sebrání dál než na dosah), mluví nebo jde mluvit, cestuje, kope, je v rozběhu dovednosti nebo je pryč (`HazardShelter.away`: výpadek spojení a bojové
setrvání). Všechno drží jediná funkce `letsItselfBeCarried`; nový důvod patří do ní.

**Páčka.** Nový záměr `steer`, který míří nejvýš `along_deg` od proudu, není vlastní krok (`holdsAlongRide` v `movement`): uloží se jako ukončený a jízda trvá. Dál od proudu ji ukončí. Klient se ptá téže funkce `isAlongFlow`.

**Kdo ve stružce usne,** dojíždí: s přílivem k pláži, s odlivem do Nádechu, jednou za příliv každým směrem. Je to schválně.

## Cena cest

`registerGroundPrice` (`price.ts`): metr zatopené země stojí o tolik metrů víc, o kolik je pomalejší (`9 ÷ krok − 1`), takže klik vede po hřbetech, a to i dlouhá cesta (hrubý graf, viz [movement.md](movement.md#zem-která-bolí-m418-adr-0070)). Metr
**stružky, která teče**, stojí ještě metr navíc každého hráče, i toho, koho voda nezdržuje: cesta podél ní by skončila jinde, než kam ukázal. Přejít ji smí vždy. Kdo běží, toho proto klik mezi místy,
kam se tu chodí, neodnese (test nad skutečnou zemí). Kde se dvě stružky scházejí (kolem 475, 1820), je přechod dlouhý kolem 20 m, tedy právě čtyři vteřiny chůze: z 2 100 náhodných kliků na úrovni 20 za tekoucího proudu odnesl proud osm.
Proto platí ještě jedno pravidlo: **kdo jde vlastním kliknutím a do dvou vteřin po naplnění kruhu ze stružky vyjde, toho proud nechá** (`NEARLY_OUT_S`, `leavesWithin`), teď neodnese nikoho. Kruh zůstane plný, dokud nevyjde. Páčka a klávesy
takový odklad nemají: kam povedou, server neví. Vyšší cena to nespraví (i osminásobná nechá dva a cesty prodlouží). Tvorům, a kdo je po ráně zamčený na chůzi, nestojí voda nic.

## Dotazy

`tideGroundFor(content, zoneId)`, `tideNowIn(ctx, zoneId)`, `tideCarryOf(ctx, entity)`, `isRiding(world, entity)`.

## Co přichází, otevírá se a končí s přílivem (P3 až P5)

Čisté otázky jsou v `@ronnage/shared` `tide-moments.ts`, ptá se jimi server i klient a nikdo si nepíše druhou.

| Co                                    | Kdo to dělá                                                                                     |
| ------------------------------------- | ----------------------------------------------------------------------------------------------- |
| tvor s `spawns[].phase`               | [spawn](spawn.md#tvor-který-přichází-s-přílivem-p3), jednou za příliv                           |
| věc s `under_water`                   | [quests](quests.md#co-otevírá-moře-p3), v klientovi `features/tide/quests.ts` a `QuestLogStore` |
| řetěz se `start_tide`, krok s `until` | [events](events.md#řetěz-který-začíná-a-končí-mořem-p5)                                         |

**Rozhoduje se vždy až v ticku.** Čas světa přijde příkazem `npc.world_clock` v prvním ticku; v `onCreate` a v příkazu `spawn.populate` by moře ještě stálo na začátku všech časů. Co se má stát „jednou za příliv“, pamatuje si `TideNow.tide`, ne čas:
hodiny smějí skočit dopředu i zpátky.

## Čáry

Stružky a řetěz jsou v obsahu pár bodů. `smoothLine` z nich dělá křivku, `nearestGully` a `flowHeading` říkají, kudy a kam proud teče, `chainLinksOf` články řetězu: stojí a leží střídavě a **každý třetí stojící je povalený**, aby řetěz nebyl plot
pro klávesy a palec. Pevné jsou jen ty, co stojí. Generátor mapy i klient berou články odsud.

## Server a klient

| Otázka                | Server (`features/tide`)                       | Klient (`features/tide`)                                                      |
| --------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------- |
| Které zprávy vlastní  | posílá `tide_carry`, píše `PlayerState.ride`   | `tide_carry`; `finds` a `find_found` vlastní funkce `finds`                   |
| Co se stane po `self` | znovu `tide_carry`, jen když běží              | nic, moře se počítá z hodin                                                   |
| Co se ukládá          | nic; nálezy `character_discovery` druhu `find` | –                                                                             |
| Tokeny, které dává    | –                                              | `TIDE` (`now`, `levelAt`, `wadeStepAt`, `ground`, `gullies`, `zone`, `rules`) |

`motion.ts`: předpovězený krok se ptá na vodu tam, kde začíná (`SelfMotion.setStepSpeed` → `wadingSpeedMps`), takže postava zpomalí na čáře vody a nečeká na server. `path.ride` ji posadí na proud (`SelfMotion.ride`), ať má jakékoli `seq`. Skončí-li
jízda sama, klávesy a páčka, které hráč ještě drží, zase platí (`STEERING.resume`); po vlastním příkazu ne. Podrobnosti [client-steer.md](client-steer.md#voda-a-proud-p1).

Boti (`tools/loadtest/src/{sea,hazards}.ts`, [bots.md](bots.md#žhavá-země-a-vzácní-tvorové-m418)) se ptají týchž funkcí, čas světa berou z `walkers` a `walker_state`.

**Pozor:** čas světa v simulaci existuje, jen když v obsahu někdo chodí (`npc.world_clock` jinak nic nenastaví a moře by šlo podle času simulace). Zóna s `tide` proto potřebuje aspoň jednoho chodce, hlídá to `content:check`.

`feature.ts` klienta jen spojuje dvě půlky se společným rozhraním `TidePart`: `motion.ts` hýbe vlastní postavou, `picture.ts` ukazuje. Bez `tide` v obsahu (`__TIDE_GUIDE__` je `null`) nevznikne nic. Prázdná `PlayerState.ride` znamená „neveze se“.

## Testy

`tide.test.ts` a `tide-lines.test.ts` (shared), `tools/content-build/src/tide.test.ts` (vrstva proti hrubé síle), `modules/tide/{tide,water,current}.test.ts` (scény `water-testing.ts`), `movement/{ground-price,priced-route}.test.ts`,
`apps/server/test/zone-room-tide.test.ts` a `zone-room-tide-ride.test.ts` (dva klienti, výpadek, převzetí, údržba), `features/tide/{feature,motion}.test.ts`, `render/self-motion-ride.test.ts` (75 ms tam, 75 zpět), `tools/loadtest/src/sea.test.ts`.
**Všechno najednou** `apps/server/test/shoals-storm.test.ts`: skutečná místnost a obsah, náhodný sled skoků moře, výpadků, chyb databáze a pádů serveru, vždy stejný (větší `SHOAL_STORMS=200`, se všemi tvory `SHOAL_FULL=1`).
**Nad skutečnou zemí** `tools/sim-runner/src/tide.test.ts`: tabulka cest, osm jízd, 1 000 přechodů, skoky hodin, restart, klávesy se 150 ms, souboje. Rukou `pnpm sim:run -- --scenario steer --tide rising`; v každém běhu hlídá invariant `tide_valid`.
Testovací příliv: `withTestTide(content, zoneId)` a `TEST_TIDE_MS` (`@ronnage/sim/testing`), v klientovi `tide/tide-fixture.ts`. Moře, se kterým test hýbe rukou, pro moduly pod `tide`: `seaByHand` (`packages/sim/src/testing/sea.ts`).
