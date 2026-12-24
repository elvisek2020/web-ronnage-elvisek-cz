# ADR 0016: Běh na Shift, bojová prodleva a přečasování cesty (M4.5)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Upřesňuje:** ADR [0007](0007-map-movement-aoi.md) (pohyb po cestě ze serveru),
  ADR [0012](0012-partial-paths-client-movement.md) (klient sleduje serverovou cestu bez předpovědi)

## Kontext

Playtest po M4.2 a nápad uživatele: chůze rychlostí 5 m/s je na 256m mapě pomalá a hráčstvo
z jiných her čeká běh na `Shift`. Současně nesmí běh rozbít boj: kdo je v boji, nemá utéct
mobovi, který ho honí (moby chodí 3–5,5 m/s), ani mít výhodu v pozdějším PvP. Stamina by
znamenala nový ukazatel, regeneraci a balanc. Pohyb je autoritativní na serveru: klient posílá cíl
(`move_to`), server plánuje A\* a posílá `path` s body a rychlostí, klient po ní kreslí postavu.

## Rozhodnutí

1. **Záměr běhu drží server.** Nová C→S zpráva `set_run {run: boolean}` (limit 4/s, klient
   posílá jen změny a slučuje je) a nepovinné pole `move_to.run`. Je-li `run` v `move_to`
   přítomné, server nejdřív nastaví záměr a pak plánuje cestu (jedno kliknutí je atomické, žádný
   souběh se `set_run`); bez pole zůstává dosavadní záměr (boti, starší kód). Záměr se neukládá do
   DB: klient ho po každém `self` (vstup, převzetí, obnovení spojení) pošle znovu. Server odpovídá
   S→C `run_state {run, locked}` vlastníkovi při změně a po vstupu.
2. **Rychlost běhu** = `balance.movement.player_speed_mps × run_factor` (5 × 1,4 = 7 m/s).
   `run_factor` je v rozsahu 1–2 (1 = běh vypnutý), takže krok za tick (0,7 m) zůstává malý
   vůči buňce mřížky a invariant `speed_bounded` ho pokryje (bere rychlost z `MovePath`).
3. **Bojová prodleva místo staminy.** Každý úder (i minutí) a každý zásah, který postava zasadí
   nebo dostane, zamkne běh na `balance.movement.run_combat_lockout_s` (4 s) od posledního úderu.
   Během prodlevy postava chodí, i když hráč drží `Shift`; po jejím vypršení se běh sám obnoví.
   Kdo stojí u moba a mlátí se s ním, neuteče; kdo je mimo boj, běží. Žádný nový ukazatel, jen
   indikátor „V boji jen chůze“.
4. **Nový sim modul `locomotion`** (závisí na `movement`, `presence`, `vitals`, `combat`): komponenta
   `Run {intent, lockedUntilMs, active}`, příkaz `locomotion.set_run`, systém `locomotion.unlock`
   (pre_update, pořadí 20) a odběr událostí `combat.attack_resolved`, `vitals.damaged`,
   `vitals.respawned`. Pravidla běhu nejsou v `movement`, protože ten nesmí záviset na `vitals`
   a `combat` (ty závisí na něm).
5. **`movement` dostane obecný násobič rychlosti** `SpeedFactor` (komponenta) a API
   `setSpeedFactor(ctx, entity, factor)`. `planMove` bez explicitní rychlosti počítá
   `(MoveSpeed nebo player_speed_mps) × factor`. Cesty s explicitní rychlostí (procházky mobů) jsou
   označené `fixedSpeed` a násobič je nemění. Násobič později poslouží i buffům a zpomalením (M7).
6. **Změna chůze a běhu za chůze přečasuje stejnou cestu.** `setSpeedFactor` u běžící cesty
   jen přepíše `MovePath.speed`, body ani `seq` nemění a nespouští nové A\* (žádná spotřeba kreditu
   hledání, ADR 0008). Emituje `movement.retimed` a server pošle vlastníkovi `path` se stejným
   `seq`, body od aktuální pozice, novou `speed` a příznakem `retimed: true`. Klient ho zpracuje
   jako každou `path` (`SelfMotion.follow`), protože `seq` odpovídá poslednímu záměru. Na rozdíl od
   `movement.started` neruší auto-útok.
7. **Ostatní hráči běh poznají z rychlosti.** Žádné nové pole v `PlayerState`: animace postav už
   volí klip podle kreslené rychlosti (M4.3) a nové pravidlo vzhledu `run_clip_speed_mps` (5 m/s)
   zrychlí smyčku `run` úměrně rychlosti, takže běžící postava je vidět jako rychlejší. Samostatný
   klip sprintu (UAL1 `Sprint_Loop`) vyžaduje pipeline assetů a přijde s grafickou prací.
8. **AI mobů se nemění.** Pronásledování a vodítko (`leash_range`) počítají se vzdáleností od
   domova, ne s rychlostí; rychlejší hráč mimo boj mobovi uteče (mob se po vodítku vrátí
   a vyléčí), hráč v boji chodí a mob ho dožene. Scénářové testy to hlídají.
   Dodatek z implementace: scénářové testy odhalily chybu pronásledování v modulu `combat`
   (útočník mířil na bod za starou pozicí cíle a ustálil se 2,1–2,5 m za ním, takže žádný mob
   nedohnal ani jdoucího hráče). Oprava: má-li cíl `MovePath`, útočník míří na bod jeho cesty
   `speed × repath_interval_ms / 1000` před ním (nejvýš na její konec). Důsledek pro balanc:
   mob rychlejší než 5 m/s teď dožene jdoucího (i zamčeného) hráče; běžící hráč mimo boj dál
   uteče. Žádné nové číslo v `balance.yaml`.
9. **Jeden bump protokolu na milník: v6.** `set_run`, `move_to.run`, `run_state`,
   `path.retimed` a nová pole `MobState` (`aggressive`, `targetId` pro jmenovky a cíl cíle)
   jdou do jedné verze. Klient a server se nasazují spolu; klient v5 dostane 4001 a obnoví
   stránku. Případná S→C zpráva `server_notice` z provozního milníku P1 se přibalí ke stejné verzi.

## Důsledky

- Běh je +40 % rychlosti bez staminy. Přepínač „vždy běžet“ (klávesa `R` a nastavení) ušetří
  držení `Shift`; podržený `Shift` pak naopak přepne na chůzi.
- Klient kreslí chůzi i běh stejně jako dřív: čeká na `path`, nic nepředpovídá (ADR 0012).
  Přečasovaná cesta navazuje plynule, protože začíná v aktuální pozici serveru.
- Bojová prodleva se odvozuje od úderů, ne od `CombatClock` (8 s regenerace), aby šla ladit
  zvlášť. Prodleva 0 s běh v boji povolí.
- Loadtest a `sim:run` mají boty, kteří běhají; invariant hlídá, že zamčená postava neběží.
- Pozdější WASD (M4.6) přidá `steer {…, run?}` se stejným modulem `locomotion`.
- _Dodatek M4.8.1 (prosinec 2026):_ `run_factor` se zvýšil z 1,4 na **1,8** (běh 9 m/s, +80 %),
  bez změny kódu serveru, simulace i protokolu (rozsah 1–2 platí dál). Důsledky: krok za tick
  je 0,9 m (922/1024 m), kolize řízení ho dělí na 4 podkroky po nejvýš půl buňky, takže zdi
  platí přesně; běžící hráč mimo boj uteče i rychlejším mobům (vlk 6 m/s), v boji se nic nemění
  (bojová prodleva). Klient zvedl strop zrychlení klipu běhu na 1,8× (`RUN_CLIP_SCALE_MAX`),
  `run_clip_speed_mps` zůstává 5. E2E `nav`/`steer` a boti berou rychlosti z `welcome`, testovací
  balance serveru a simulace drží 1,4 záměrně.
- _Dodatek (24. 12. 2026):_ bojová prodleva 4 s platí, jen dokud proti postavě něco živého bojuje. Po smrti posledního soupeře
  končí stejně jako boj sám 1,5 s po poslední ráně (`balance.regen.fight_over_s`, jediné pravidlo ve `vitals/fight.ts`,
  `docs/modules/vitals.md` „Konec boje“). Zraněný živý tvor drží plné časy, takže vodění výhodu nedává.
