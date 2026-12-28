# Modul `combat`

Kód: `packages/sim/src/modules/combat/`. Rozhodnutí: [ADR 0009](../adr/0009-mobs-combat-death.md),
specifikace: [M3 §5.4](../milestones/M3.md), změny M4.5: [ADR 0016](../adr/0016-running.md)
(přečasování cesty neruší útok, pronásledování jdoucího cíle), změny M4.6:
[ADR 0022](../adr/0022-wasd-steering.md), [M4.6 §4.4](../milestones/M4.6.md) (řízení klávesami
ruší útok, pronásledování řízeného cíle).

## Účel

Tab-target výběr cíle a automatický útok (auto-attack): přiblížení na dosah přes `movement`,
údery každých `1 / atkSpeed` s, výpočet poškození vzorcem `resolveAttack` a předání poškození
modulu `vitals`. Hráči používají příkazy `combat.target` / `combat.attack`, moby funkci
`startAutoAttack` z modulu `ai`. Neřeší skilly (M4), projektily (kouzelník útočí okamžitě na
dálku), LOS ani tabulku hrozby.

## Závislosti

- `dependsOn`: `['spatial', 'movement', 'vitals']` – `Position`, `InZone` (spatial), `planMove`,
  `stopMoving`, `MovePath`, `steerVelocityOf`, `MOVEMENT_ERRORS` (movement), `Health`, `Dead`, `CombatStats`, `Faction`, `applyDamage`,
  `markInCombat` (vitals); jen přes `index.ts`.
- `@ronnage/shared`: `resolveAttack` (čistý vzorec).
- Obsah (`contentSchemas`): `balance.combat` (dále `R`).

## Veřejné rozhraní (`index.ts`)

| Export                                                                  | Popis                                                                                        |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `combatModule`                                                          | Definice modulu pro `modules/registry.ts`.                                                   |
| `Target`, `AutoAttack`, `SwingTimer`                                    | Komponenty (viz níže).                                                                       |
| `startAutoAttack(ctx, attacker, target, { seq? })`                      | Kontroly 1, 3–7, pak `Target` + `AutoAttack`; vrací `CommandResult`. Volá ho i `ai` (seq 0). |
| `stopAutoAttack(ctx, attacker, reason)`                                 | Ukončí auto-útok, vrací `false`, pokud žádný neběžel.                                        |
| `autoAttackTargetOf(world, attacker)`                                   | Na koho entita právě útočí, nebo `null`.                                                     |
| `COMBAT_COMMANDS`, `COMBAT_ERRORS`, `COMBAT_SECTION`                    | Typy příkazů, kódy chyb, sekce profileru `combat.update`.                                    |
| `TargetPayload`, `AttackPayload`, `AutoAttackStopReason`, `CombatError` | Typy.                                                                                        |

## Komponenty

| Komponenta (`defineComponent`) | Pole                                  | Popis                                                                                                                                    |
| ------------------------------ | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `combat.target`                | `entity`                              | Vybraný cíl (hráči přes `combat.target`, každý přes `startAutoAttack`).                                                                  |
| `combat.auto_attack`           | `target`, `seq`, `repathAtMs`, `goal` | Běžící auto-útok: cíl, `seq` pro cesty přiblížení (ze zprávy `attack`, moby 0), nejbližší čas dalšího přeplánování a cíl poslední cesty. |
| `combat.swing_timer`           | `readyAtMs`                           | Odkdy smí entita znovu udeřit. Přežije konec auto-útoku, takže opakované `attack` nikdy neudeří rychleji než `atkSpeed`.                 |

## Kontroly (`checkTarget`, sdílené)

Číslování podle M3 §5.4, krok 2 = payload Zodem v obsluze příkazu:

1. útočník existuje a má `Position`, `InZone`, `Health`, `CombatStats` → jinak `invalid_actor`;
2. útočník je mrtvý → `dead`;
3. cíl existuje, má `Position`, `InZone`, `Health` a je ve stejné zóně → jinak `not_found`;
4. chybí `Faction` u jednoho z nich, stejné frakce nebo cíl = útočník → `not_attackable`; cíl, který teprve vstává (`vitals.Rising`), → `not_risen`;
5. vzdálenost (střed–střed v rovině XZ) > `R.max_target_distance_m` → `out_of_range`;
6. cíl je mrtvý → `target_dead`.

## Příkazy

| Typ příkazu     | Payload                | Zdroj (C→S)                    | Chyby (`reason`), v pořadí kontrol                                                                                             |
| --------------- | ---------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `combat.target` | `{ entityId \| null }` | `target {entityId}` (10/s)     | `invalid_payload` → `invalid_actor` → `dead` → `not_found` → `out_of_range`                                                    |
| `combat.attack` | `{ entityId, seq? }`   | `attack {entityId, seq}` (5/s) | `invalid_payload` → `invalid_actor` → `dead` → `not_found` → `not_attackable` → `out_of_range` → `target_dead` → `held` (M4.9) |

- **`combat.target`**: payload (`entityId` celé číslo ≥ 0 nebo `null`). `null` → jen kontrola 1,
  odebere `Target`, ukončí běžící auto-útok (`auto_attack_stopped`, důvod `command`), viz
  rozhodnutí níže, a vždy vydá `combat.target_cleared` (M7). Jinak kontroly 1, 3, 4 a 6 (mrtvý
  cíl i vlastní frakci lze vybrat, mrtvý aktér ne) → `Target`. Výběr nemá události.
- **`combat.attack`**: payload (`entityId` celé číslo ≥ 0, `seq` volitelně uint32), pak
  `startAutoAttack(actor, entityId, { seq })`.

### `startAutoAttack`

Kontroly 1, 3–7. M4.9 (dodatek ADR 0025, nejdřív vstát): je-li útočník držený na místě
(`isMoveHeld`, sedí) a cíl je mimo dosah (`isInReach`: vzdálenost ≤ `attackRange` +
`R.range_tolerance_m`, stejný dosah jako krok 2 systému, sdílený pomocník `reachOf`), vrátí `held`
dřív, než se cokoli změní (žádné `stopSteering`, `Target`, `AutoAttack` ani událost; postava sedí
dál a dřívější výběr cíle zůstane). Na dosah se pokračuje beze změny a `combat.auto_attack_started`
postavu zvedne (`rest`, `action`), úder padne ve stejném ticku. Moby `MoveHold` nemají. Server
`held` hlásí jako `combat_rejected {reason: 'out_of_range', i18nKey: 'error.sit_stand_first'}`.
Úspěch → `Target { entity: target }`; stejný cíl, na který už útočí → žádná
událost (při novém `seq` se uloží `seq` a vynuluje `goal`/`repathAtMs`, aby se přiblížení
přeplánovalo s novým `seq`); jinak nový `AutoAttack { target, seq: seq ?? 0, repathAtMs: 0,
goal: null }` a událost `combat.auto_attack_started` (i při přepnutí cíle, bez `stopped` mezi tím).

### `stopAutoAttack`

Odebere `AutoAttack`; má-li entita `MovePath.by === 'combat'`, zavolá `stopMoving(…, 'halted')`;
emituje `combat.auto_attack_stopped { entity, target, reason }`.

## Odběr událostí (rušení auto-útoku)

| Událost                   | Podmínka                                                                        | Akce                                                    |
| ------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `movement.started`        | entita má `AutoAttack`, její `MovePath.by !== 'combat'` a není to `dash` (R2.1) | `stopAutoAttack(…, 'command')` (vlastní `move_to`, AI)  |
| `movement.stop_requested` | každý přijatý příkaz `movement.stop` (i když entita nešla)                      | `stopAutoAttack(…, 'command')`                          |
| `movement.steer_intent`   | M4.6: entita s `AutoAttack` poslala nový záměr řízení                           | `stopAutoAttack(…, 'command')` (jako vlastní `move_to`) |
| `vitals.died`             | auto-útok mrtvé entity; každý auto-útok na ni (vzestupně)                       | `attacker_died`; `target_died`                          |
| `entity.destroyed`        | auto-útoky na zničenou entitu; `Target` na ni                                   | `target_lost`; `Target` se tiše odebere                 |

`movement.retimed` (M4.5, změna rychlosti běžící cesty přes `setSpeedFactor`) auto-útok **nikdy
neruší**: `combat` ji neodebírá, cesta (`by`, `seq`, body) zůstává stejná. Hráč, který během
přiblížení přepne chůzi a běh, tedy dál útočí (test v `locomotion.test.ts`).

Řízení klávesami (M4.6): nový záměr s úhlem zastaví běžící cestu (i přiblížení `combat`,
`movement.stopped { reason: 'steered' }`) a `movement.steer_intent` pak útok ukončí s `command`;
tuto událost emituje každý nový záměr (i nový směr za řízení), heartbeat ne. Naopak `attack`
během řízení řízení ukončí: `startAutoAttack` volá `stopSteering(…, 'superseded')`, i když je cíl
už na dosah, a větev „na dosah“ v `combat.update` ho ukončí také. Vlastní útok a řízení se tedy na
serveru vylučují; upravený klient nemůže sekat a přitom se novými `seq` pohybovat (oprava po
revizi, dřív řízení s cílem na dosah běželo dál a rušil ho jen `steer_started`).

## Systém `combat.update`

| Systém          | Fáze     | Pořadí | Co dělá                                                                                    |
| --------------- | -------- | ------ | ------------------------------------------------------------------------------------------ |
| `combat.update` | `update` | 10     | Po `movement.advance`: pro každý `AutoAttack` vzestupně ověří cíl, přiblíží se nebo udeří. |

Pro každého útočníka (komponenty se čtou znovu, předchozí úder mohl auto-útok ukončit):

1. Útočník mrtvý → `attacker_died`. Cíl zmizel, nemá `Health`, je v jiné zóně, útočníkovi chybí
   `Position`/`InZone`/`CombatStats`, nebo je cíl dál než `R.max_target_distance_m` →
   `target_lost`; cíl mrtvý → `target_died`.
2. `reach = attackRange + R.range_tolerance_m` (`reachOf`, od M4.9 sdílený se `startAutoAttack`); `d ≤ reach` → běžící cesta se zastaví
   (`stopMoving('halted')`), heading se natočí k cíli (`atan2(dx, dz)`, jen při `d > 0`, nový
   objekt `Position`), a je-li `now ≥ SwingTimer.readyAtMs` (chybí = připraveno) → **úder**.
3. Mimo dosah → přiblížení (`approach.ts`, `planApproach`; od M4.16 ji sdílí `skills` pro dojití na dosah
   dovednosti, chování auto-útoku se nezměnilo). Neběží-li cesta `combat` (první plán, po příchodu, po zastavení) →
   plánuje se hned, kromě čekání po `busy` (`goal = null` a `now < repathAtMs`). Běžící cesta
   `combat` se přeplánuje nejdřív v `repathAtMs` a jen když se cíl vzdálil od `goal` o víc než
   `R.repath_min_shift_m`. `goal`: stojí-li cíl (nemá `MovePath`), pozice cíle posunutá
   k útočníkovi o `max(0, attackRange − R.approach_margin_m)`; jde-li cíl (M4.5), bod na jeho
   zbývající cestě ve vzdálenosti `MovePath.speed × R.repath_interval_ms / 1000` od jeho pozice
   (nejvýš poslední bod cesty), bez odstupu; řídí-li cíl klávesami a posledním krokem se pohnul
   (M4.6, `steerVelocityOf` není `null`), bod `pozice + v × R.repath_interval_ms / 1000` (bez
   odstupu). `planMove(ctx, útočník, goal, { seq, by: 'combat', maxPathLengthM:
R.max_chase_path_m })`; u řízeného cíle se při `blocked`, `out_of_bounds` nebo `unreachable`
   (bod ve zdi, za okrajem zóny, za vodou) zkusí jednou znovu se stojícím cílem. Úspěch → `repathAtMs = now + R.repath_interval_ms`,
   uloží `goal`; `busy` nebo `immobile` → `repathAtMs` totéž a `goal = null` (zkusí znovu); jiná chyba → jeden
   další pokus přímo na pozici cíle (M4.13), teprve potom `target_lost`.
   Od V1 se může přiblížení **zadržet** (`registerApproachHold`): útočník stojí a zkouší to dál, útok nekončí. Říká to jen `skills` o postavě, která stojí na kůře a kolem je žár ([marks.md](marks.md)); od HN a PV1 je to seznam a stačí jeden.
   Od PV1 se útok může **zadržet celý** (`registerAttackHold`, dotaz `isAttackHeld`): nejde ani nebije, ale nekončí, a čeká i chůze na dosah dovednosti (`skills.approach`). Říká to `encounters`, dokud tvor poslouchá ([encounters.md](encounters.md)).

**Úder:** `rolls = { miss: rng.next(), crit: rng.next(), variance: rng.next() }` (vždy tři
hodnoty v tomto pořadí, determinismus nezávisí na výsledku); `outcome = resolveAttack({ patk },
{ pdef: cíl.CombatStats.pdef ?? 0 }, rolls, R')`, kde `R' = { ...R, crit_chance:
CombatStats.critChance ?? R.crit_chance }` (M4: hráč má vlastní šanci na kritický zásah z
`derivePlayerStats`, moby bez `critChance` používají hodnotu z balancu); `killed = !miss && dmg >= hp cíle`; emituje
`combat.attack_resolved { src, dst, dmg, crit, miss, killed }` **před** `applyDamage`; minutí →
`markInCombat` obou, jinak `applyDamage(ctx, dst, dmg, src)`; nakonec `SwingTimer.readyAtMs =
now + 1000 / atkSpeed`. Smrtelný úder spustí přes `vitals.died` ukončení auto-útoků.

Celý běh je v `profiled(ctx, COMBAT_SECTION, …)` (měření je volitelné a výsledky nemění).

## Události

| Událost (`SimEvents`)        | Payload                                 | Kdo ji emituje                         | Kdo poslouchá                                                                      |
| ---------------------------- | --------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------- |
| `combat.auto_attack_started` | `{ entity, target }`                    | `startAutoAttack`                      | server (`auto_attack` vlastníkovi), `rest` (vstání `action`, M4.8)                 |
| `combat.auto_attack_stopped` | `{ entity, target, reason }`            | `stopAutoAttack`                       | server (`auto_attack {target: null, reason}`), `ai` (při dalším myšlení)           |
| `combat.attack_resolved`     | `{ src, dst, dmg, crit, miss, killed }` | systém `combat.update`                 | server (dávka `combat_events`, metriky), `locomotion`, `rest` (vstání `dst`, M4.8) |
| `combat.target_selected`     | `{ entity, target }`                    | přijatý příkaz `combat.target` (M4.16) | `skills` (jiný cíl ukončí dojití na dosah dovednosti)                              |
| `combat.target_cleared`      | `{ entity }`                            | příkaz `combat.target {null}`          | `skills` (zahodí obnovení auto-útoku po sesílání, M7 oprava z revize)              |

Sezení (M4.8, modul [rest](rest.md)): `combat` o sezení neví. Modul `rest` poslouchá
`combat.auto_attack_started` (sedící útočník vstane s důvodem `action`) a `combat.attack_resolved`
(sedící `dst` vstane s důvodem `attacked`, i při minutí). Příkaz `rest.sit` naopak sám ukončí
běžící auto-útok přes `stopAutoAttack(…, 'command')`, než postava usedne. Chování `combat` se tím
nemění.

## Data a balanc

`content/balance.yaml`, sekce `combat`: `range_tolerance_m`, `miss_chance`, `crit_chance`,
`crit_multiplier`, `damage_variance`, `defense_constant`, `min_damage` (vzorec v
`packages/shared/src/formulas.ts`), `approach_margin_m`, `max_target_distance_m`,
`repath_interval_ms`, `repath_min_shift_m`, `max_chase_path_m`. Bojová čísla entit jsou
v `CombatStats` (vitals; hráčům je od M4 počítá `derivePlayerStats` z atributů a úrovně, včetně
`critChance`). Hráčské texty odmítnutí mapuje server (`COMBAT_REJECT_REASONS`).

## Rozhodnutí implementace (M3)

- **`target {entityId: null}` ukončí i auto-útok** (`command`). Klient na Esc posílá právě
  `target null`.
- **`stop` (klávesa S) ukončí auto-útok i během sekání na dosah** (oprava po revizi M3). Útočník
  na dosah nemá `MovePath`, takže `movement.stop` neemituje `movement.stopped`; `combat` proto
  poslouchá `movement.stop_requested`, kterou `movement.stop` emituje při každém přijatém příkazu.
- **`isAutoAttacked(world, entity)`**: útočí-li na entitu kdokoli (i během přiblížení). Server ho
  používá pro odchod z boje (ADR 0009 §10).
- **Na dosah se zastaví jakákoli cesta**, ne jen `combat`: pokud hráč zahájil útok za chůze
  (vlastní cesta auto-útok neruší, vznikla dřív), zastaví se, jakmile je cíl na dosah.
- **Přiblížení bez běžící cesty se plánuje hned** (po příchodu do cíle, který se mezitím posunul),
  běžící cesta nejvýš jednou za `repath_interval_ms`. Stav „čekám po `busy`“ je zakódovaný jako
  `goal = null` + `repathAtMs` v budoucnu (tvar komponenty se neměnil).
- **Nový `seq` na stejný cíl** vynuluje `goal` a `repathAtMs`, takže další cesta přiblížení nese
  nejnovější `seq` klienta (jinak by ji klient ignoroval jako starý záměr).

## Rozhodnutí implementace (M4.5)

- **Přiblížení plánované bez explicitní rychlosti** používá násobič rychlosti útočníka
  (`SpeedFactor`): běžící hráč se k mobovi přiblíží během, první úder ho ale zamkne (modul
  `locomotion`) a další přiblížení už jde chůzí.
- **Pronásledování jdoucího cíle míří před něj** (oprava nalezená scénářovými testy běhu). Do M4.4
  útočník mířil na odstupový bod za starou pozicí cíle; u cíle, který šel rovně pryč, do něj
  došel dřív, než se cesta přeplánovala, ztratil tick příchodu a ustálil se 2,1–2,5 m za cílem
  (dosah moba 2 m), takže žádný mob nedohnal ani chodícího hráče. Nově je `goal` bod na cestě cíle
  o jeden interval přepočtu (`repath_interval_ms`) dál: útočník rychlejší než cíl se k němu
  plynule přibližuje a na dosah ho zastaví krok 2. Stojící cíl se řeší jako dřív (s odstupem).
  Bez nových čísel v balancu; dopad na hru: mob rychlejší než 5 m/s dožene chodícího hráče
  (v boji, kdy běh nejde), běžící hráč mimo boj uteče i mobovi s 5,5 m/s.

## Rozhodnutí implementace (M4.6)

- **Řízení je vlastní záměr pohybu** jako kliknutí: `movement.steer_intent` ruší auto-útok
  s `command`. Odebírá se každý nový záměr (nové `seq` s úhlem), ne každý krok, takže heartbeaty
  nic neruší. Útok naopak řízení ukončí (`stopSteering`), takže obojí současně neběží nikdy.
- **Řízený cíl nemá cestu**, pronásledování proto bere jeho rychlost ze `steerVelocityOf`
  (zamýšlený směr × rychlost, i při skluzu po stěně) na stejný interval přepočtu jako u jdoucího
  cíle. Cíl zatlačený do zdi (`moved` false) se pronásleduje jako stojící. Bod před cílem často
  padne do zdi nebo za okraj zóny; místo `target_lost` se proto jednou zkusí stojící cíl. Bez
  nového čísla v balancu.
- **Dopad na hru (testy):** mob s 5,5 m/s udrží krok s řízeným chodcem a dál sekne, mob
  s 3 m/s ho nedožene; odemčený běžec (7 m/s v testech, ve hře od M4.8.1 9 m/s) uteče i vlkovi s 6 m/s za `leash_range`.

## Testy

`packages/sim/src/modules/combat/combat.test.ts` (seed 42, otevřená testovací zóna, třída přes
`createTestClass`, moby sestavené ručně z komponent): výběr a zrušení cíle bez událostí, výběr
hráče a mrtvého cíle, všechna odmítnutí `target` i `attack` v pořadí kontrol, mrtvý aktér smí
zrušit výběr, zrušení výběru ukončí auto-útok; útok na dosah udeří hned a pak přesně každých
10 ticků při `atkSpeed` 1 (natočení k cíli, `SwingTimer`); deterministická řada poškození pro
seed 42 ověřená proti `resolveAttack` s ručně taženými trojicemi z `createRng(42)` a shodná ve
dvou bězích; opakované `attack` neudeří rychleji než časovač (ani po zastavení); přepnutí cíle
(jen `started`); minutí bez `vitals.damaged`; přiblížení z 10 m (cesta `by 'combat'` se `seq`,
zastavení `halted` přesně na dosahu, úder ve stejném ticku); utíkající cíl (běžící cesta se
přeplánuje nejdřív po 5 ticích, po příchodu hned, údery dopadají); `busy` hledání (auto-útok
zůstane, nový pokus po 500 ms); `too_far` přiblížení → `target_lost`; `move_to` při přiblížení
i na dosah a `stop` při přiblížení → `command`; `stopAutoAttack` zastaví jen cestu `combat`;
smrt cíle (pořadí `attack_resolved` → `damaged` → `died` → `stopped target_died`, `killed` jen
jednou), smrt útočníka (`attacker_died` a `target_died` protistrany), zničený cíl (`target_lost`,
`Target` zmizí i jiným hráčům), cíl dál než 40 m a v jiné zóně → `target_lost`, mob oplácí údery.
M4: hráč s vysokou obratností (DEX 60 → `critChance` 0,28) dává kritické zásahy i na hodech nad
`balance.combat.crit_chance` (řada ověřená proti `resolveAttack` s `crit_chance` 0,28); mob bez
`critChance` kritizuje přesně podle balancu.
M4.5: jdoucí cíl se pronásleduje na bod jeho cesty o jeden interval přepočtu dál (bez odstupu);
utíkající cíl dožene útočník po méně přeplánováních než dřív.

`steer.test.ts` (M4.6): řízení během přiblížení (pořadí `movement.stopped` → `steer_started` → `steer_intent` →
`auto_attack_stopped command`, cesta i útok pryč) a během sekání na dosah (žádné další údery),
`attack` během řízení řízení ukončí přiblížením (`superseded`), útok na cíl na dosah za řízení
řízení ukončí hned (heartbeaty starého `seq` postavou nepohnou), nová `seq` na dosah útok zruší
a za pohybu žádný úder nepadne, nový směr útok zahájený mezitím zruší; pronásledování řízeného cíle míří
na `pozice + v × 0,5 s`, cíl zatlačený do okraje zóny na stojící cíl s odstupem, bod za okrajem
zóny se zkusí znovu se stojícím cílem (útok trvá, cesta `combat`), útočník s 5,5 m/s chodce dožene
a udeří, s 3 m/s ne. AI scénáře s řízenými hráči jsou v `ai.test.ts`.

`resolveAttack`: `packages/shared/src/formulas.test.ts` (minutí, kritický zásah, meze rozptylu,
`min_damage`, `pdef` 0, čistota).

Invariant pro `tools/sim-runner` (W5): žádný `AutoAttack` u mrtvého útočníka.

## M7 (ADR 0031)

- **Efektivní vlastnosti:** `updateAttacker` a úder čtou `vitals.effectiveCombatStats`
  (`CombatStats` × `StatModifiers` z modulu `effects`) pro útočníka i `pdef` obránce, takže
  posílení a oslabení mění auto-útok i interval úderů (`SwingTimer` = `1 / atkSpeed` po
  modifikátorech). Bez účinků je výsledek stejný jako dřív (vrací se přímo `CombatStats`).
- **Znehybněný útočník:** `planMove` pronásledování selže s `immobile` (oslabení `root`) → stejně
  jako `busy`: útok trvá a nový pokus přijde po `repath_interval_ms`; na dosah se dál útočí.
- **`delaySwing(ctx, entity, untilMs)`:** `SwingTimer.readyAtMs = max(současný, untilMs)`. Volá
  ho `skills` při provedení dovednosti (o jeden tick), aby dovednost a úder nepadly do stejného
  ticku. Okamžitá dovednost auto-útok neruší, sesílání ho zastaví a po dokončení obnoví
  (`startAutoAttack`), zastavení přes `stopAutoAttack` je pak `command`.
- `combat.auto_attack_started` vlastní entity přeruší její sesílání (odběr v `skills`).

Testy: `effects/effects.test.ts` (buff a oslabení mění poškození, rychlost útoku zkrátí interval,
znehybněný útočník drží útok), `skills/skills.test.ts` (`delaySwing`, obnovení útoku po
sesílání).

## M4.9 (nejdřív vstát)

Chyba `COMBAT_ERRORS.held` a kontrola v `startAutoAttack` (viz výše). Výběr cíle
(`combat.target`) vsedě dál projde. Pronásledování v kroku 3 systému `held` dostat nemůže (vsedě
nikdy neexistuje `AutoAttack`: sednutí ho zastaví a start útoku na dosah postavu zvedne); kdyby
přesto přišlo, auto-útok skončí jako u ostatních chyb plánování (`target_lost`). Testy
v `rest/rest.test.ts`: útok mimo dosah vsedě → `held` beze změny `Target` i `AutoAttack`, hranice
dosahu přesně `attackRange + range_tolerance_m`, výběr cíle vsedě, útok na dosah zvedne a udeří
v tomtéž ticku.

## M4.13 (přiblížení na pozici cíle, ADR 0046)

Odstupový bod (nebo bod na cestě jdoucího cíle, typicky leknuté zvěře) může ležet ve skále či za
velkou oklikou, i když k samotnému cíli cesta vede. Dřív hráči auto-útok tiše skončil. Od M4.13 se
při každé chybě plánování kromě `busy` a `immobile` jednou zkusí pozice cíle; útočník se dál
zastaví hned, jak je na dosah. Když první hledání skončilo `detour` (vyčerpalo kredit) a druhé
`busy`, platí `detour`, jinak by se obě hledání opakovala donekonečna. Platí i pro moby. Test:
„given a stand-off point inside a wall, retries with the own position of the target“; že auto-útok
hráče drží od prvního zásahu do zabití, hlídá `tools/sim-runner/src/hunt.test.ts`.

Když ani potom cesta nevede (`unreachable`, `detour`, `blocked`), nese `combat.auto_attack_stopped`
s důvodem `target_lost` navíc `unreachable: true`. Čte ho jen `ai` (mob se vyhne mnohem slabšímu
střelci, ADR 0046), klientovi se neposílá.

## M4.15 (zabití jednou ranou)

Výsledek `resolveAttack` prochází před událostí `combat.attack_resolved` funkcí `vitals.lethalHit`
(super režim správců, [vitals](vitals.md)). Tři losy na úder zůstávají. Totéž dělá `skills` u efektu
`damage`; tiky `dot` se neupravují.

## R2.1

`combat.attack_resolved.dmg` je jen to, co došlo ke zdraví; co vzal štít cíle, nese `absorbed`. Kdo běží rozběhem dovednosti (`isDashing`), auto-útok drží, ale nebije ani
nejde blíž, dokud nedoběhne. Útok, který skončil krokem z plochy na zemi, obnoví [`skills`](skills.md) („Uhnout a bít dál“). Ochromeného útočníka drží časovač úderu (`delaySwing` z `skills`).

## R2.4 (soukromý tvor)

`checkTarget` se hned po existenci cíle ptá `mayMeet` (modul `aoi`): soukromý tvor někoho jiného pro postavu neexistuje, výběr i útok vrátí `not_found`. Tvor bez
strany (`vitals.joinFaction(…, null)`) je `not_attackable`.

Než vlastní souboj začne (`prelude_s`), nese tvor navíc `vitals.Rising` a útok i dovednost na nepřítele vrátí `not_risen`. Na drátě to nic nového není: `combat_rejected not_attackable`
a `skill_rejected invalid_target`, jen s klíčem `error.target_not_risen` (`NOT_RISEN_I18N_KEY`, „Ještě chvilku, souboj teprve začíná.“). Klient takový klíč přijme jen u těchto dvou důvodů.

## P6 (spolknutá rána)

Úder, který zasáhl, se před štítem zeptá `vitals.isBlowSwallowed`. Spolknutý má v `combat.attack_resolved` `dmg` 0, `absorbed` celou ránu a nikdy `killed`; místo `applyDamage` přijde `swallowDamage`. Tři losy zůstávají. Časovač dalšího úderu nastavuje
`delaySwing` až po ráně: rána sama mohla útočníka ochromit (rozbité světlo Lucerny) a dřív, než se vzpamatuje, neudeří.
