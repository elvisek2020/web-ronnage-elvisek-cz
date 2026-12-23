# Serverová telemetrie (`apps/server`, P1.2)

> Nejde o herní modul simulace (`packages/sim`): telemetrii počítá serverový adaptér z událostí,
> které zónová room už odebírá. Simulace se nemění a o telemetrii neví. Specifikace:
> [docs/milestones/P1.2.md](../milestones/P1.2.md) (§5.3–§5.5, §7), rozhodnutí:
> [ADR 0026](../adr/0026-maintenance-telemetry.md) (body 8–12).

## Účel

Provozovatel chce vidět trychtýř nováčků, kde a na co hráči umírají, jak dlouho hrají, jak
rychle rostou a kde ve světě se zdržují. Vše jen ze serveru, s nízkou kardinalitou a pseudonymně:
**žádný štítek metriky ani sloupec tabulky nikdy nenese id účtu, id postavy, jméno ani IP.**
Entity si `ZoneTelemetry` drží jen v paměti, dokud je hráč v zóně.

## Soubory

| Oblast        | Soubor (`apps/server/src/`)                                                                                          |
| ------------- | -------------------------------------------------------------------------------------------------------------------- |
| Kontrakty     | `telemetry/types.ts` (kroky trychtýře, příčiny smrti, buňka 8 m, repozitář teplotní mapy, nastavení)                 |
| Čisté funkce  | `telemetry/levels.ts` (`levelBandOf`, `levelBands`, `funnelStepsOfLevelUp`, `heatCellOf`, `hourBucketOf`)            |
| Zóna          | `rooms/zone-telemetry.ts` (`ZoneTelemetry`, jedna na room, jen při `TELEMETRY_ENABLED=true`)                         |
| Napojení      | `rooms/ZoneRoom.ts` (existující obsluhy událostí sběrnice, `tick` na konci kroku, `dispose` v `onDispose`)           |
| Úložiště, CLI | `persistence/telemetry.ts`, `persistence/memory-telemetry.ts`, `cli/telemetry*.ts`, úklid `housekeeping.ts` (README) |

## Události → metriky

| Událost simulace (obsluha v ZoneRoom) | Metrika                                                                                                                                                                                               |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `presence.player_entered`             | začátek sezení (nástěnné hodiny); čerstvá postava (bez uloženého postupu, nebo úroveň 1 a 0 XP) = kandidát na první zabití                                                                            |
| `presence.player_left`                | `ronnage_session_duration_seconds` (převzetí ani obnovení spojení entitu nemění, takže sezení trvá dál)                                                                                               |
| `vitals.died` (sledovaný hráč)        | `ronnage_player_deaths_total{cause}`: `mob`, když vrah je mob, jinak `other`                                                                                                                          |
| `progression.xp_gained` se `source`   | `ronnage_newcomer_funnel_total{step="first_kill"}` jednou za čerstvou postavu                                                                                                                         |
| `progression.leveled_up`              | `ronnage_level_ups_by_band_total{band}` (`2-5`, `6-10`, `11-15`, `16-20`; horní mez posledního pásma = `balance.xp_curve.max_level`) a kroky `level_2`, `level_5` trychtýře, které level-up překročil |

**Objevy a trychtýř (M6.2).** Zkušenosti za objev kamene nebo místa mají `source` null, takže
krok `first_kill` nespustí, úroveň ale zvýšit můžou: `level_2` (a `level_5`) tak dosáhne i hráč,
který jen prozkoumává. A kdo na úroveň 2 vystoupil objevy, odešel a prvního moba zabil až po
návratu, už není čerstvá postava a do `first_kill` se nezapočítá. Krok `level_2` proto může být
vyšší než `first_kill`; je to vlastnost měření, ne chyba dat.

Kroky trychtýře `account_created`, `email_verified` a `character_created` počítají HTTP routy
(i při vypnuté telemetrii).

**První postava účtu (M4.9, M4.11, ADR 0042).** Trychtýř zůstává po účtech i při třech postavách
a mazání: `character_created` se počítá jen tehdy, když účet ještě neměl **žádný** řádek postavy,
smazané včetně (`CreateCharacterResult.firstOfAccount`, počítá se pod zámkem řádku účtu), a kroky
ze zóny (`first_kill`, `level_2`, `level_5`) jen pro nejstarší postavu účtu vůbec
(`CharacterRepository.firstCharacterIdOfAccount`, smazané včetně; `ZoneAuth.funnelNewcomer` se
zjišťuje v `onAuth` jen se zapnutou telemetrií a pod poslední úrovní trychtýře). Smazání a nové
založení se tak nikdy nezapočítá znovu; když hráč první postavu smaže, další postavy účtu kroky
ze zóny nepočítají (rozjezd účtu už proběhl nebo byl opuštěn). Konstruktor `ZoneTelemetry` předem vytvoří nulové série (všechna
pásma, obě příčiny, všech šest kroků, všechny oblasti zóny + `none`), takže Grafana ukazuje nulu
místo „no data“.

**Super režim správců (M4.15).** Kdo ho zapnul, zmizí z trychtýře do konce sezení, i když ho hned
vypne (`ZoneTelemetry.superUsed`). Dokud je některý přepínač zapnutý, nepočítají se jeho postupy
na úroveň do pásem ani jeho poloha do teplotní mapy; v počtu hráčů podle oblastí zůstává.

## Vzorkování a teplotní mapa

Každých `TELEMETRY_SAMPLE_INTERVAL_S` (výchozí 10 s, první vzorek jeden interval po prvním
kroku room) projde živé hráče (spawnutí, ovládaní spojením, ne v lingeru, živí, s pozicí):

- `ronnage_players_by_area{zone, area}` = počet hráčů podle oblasti zóny z obsahu (`areaAt`, první
  shoda vyhrává, mimo všechny oblasti `none`); nastaví se každý štítek, i nulový;
- teplotní mapa: do paměťového agregátu `(hodina UTC, buňka x, buňka z)` přičte 1 za hráče
  (buňka = `floor(souřadnice / 8)`, nikdy záporná); `ronnage_telemetry_heat_samples_total`.

Každých `TELEMETRY_HEAT_FLUSH_INTERVAL_S` (výchozí 300 s) a při zrušení room `flush()` přičte
agregát do tabulky `telemetry_heat` (upsert `samples = samples + excluded.samples`). Flush nikdy
nehází a nikdy neběží dvakrát současně; při chybě vrátí řádky zpět do agregátu
(`ronnage_telemetry_heat_flushes_total{result="error"}`, `warn`) a zkusí je příště. Když po
neúspěchu agregát přesáhne 100 000 klíčů (databáze nedostupná velmi dlouho), zahodí se
s logem `error`. Řádky starší než `TELEMETRY_RETENTION_DAYS` (90) maže úklid. Čtení: CLI
`telemetry heat` nebo SQL z README. Teplotní mapa v Grafaně není (Grafana nemá přístup k DB).

`dispose()` (z `onDispose`) počká na běžící flush, provede poslední a odstraní série
`ronnage_players_by_area` této zóny.

## Testy

`telemetry-levels.test.ts` (pásma včetně obsahu s max. úrovní 12, kroky trychtýře, buňky, hodiny),
`zone-telemetry.test.ts` (falešný host a repozitář: sezení, smrti, první zabití jen jednou a jen
pro čerstvé postavy, pásma, vzorkování po oblastech, flush a vrácení po chybě, mez agregátu,
`dispose`), `zone-room-telemetry.test.ts` (Colyseus: první zabití s level-upem, veterán bez
prvního zabití, smrt od moba a délka sezení, oblasti a teplotní mapa, žádné id v textu metrik).

## Známá omezení

- Ověření e-mailu provedené obnovou hesla se do trychtýře nepočítá.
- Účet, který smazal svou první postavu, už kroky ze zóny nepřidá (M4.11, záměr: smyčky mazání
  a zakládání trychtýř nenafukují).
- Pád serveru mezi zabitím a uložením může krok `first_kill` nebo úroveň započítat dvakrát
  (postava se vrátí jako čerstvá); pro trend to stačí.
- Sezení přerušené restartem se změří do okamžiku despawnu při vypnutí; sezení přes dva procesy
  se počítá jako dvě.
