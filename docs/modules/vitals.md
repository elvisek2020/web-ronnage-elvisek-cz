# Modul `vitals`

Kód: `packages/sim/src/modules/vitals/`. Rozhodnutí: [ADR 0009](../adr/0009-mobs-combat-death.md),
specifikace: [M3 §5.3](../milestones/M3.md); M4 (staty z úrovně): [ADR 0010](../adr/0010-progression-stats.md),
[M4 §5.2](../milestones/M4.md); M4.8 (násobič regenerace při sezení): [ADR 0025](../adr/0025-mouse-controls-resting.md),
[M4.8 §5.4](../milestones/M4.8.md); M5 (výstroj, spotřební předměty): [M5 §4.2](../milestones/M5.md).

## Účel

Životy (HP), mana (MP), smrt a respawn hráčů i mobů a regenerace mimo boj. `applyDamage` je
**jediná** cesta ke snížení HP. Modul také drží bojová čísla (`CombatStats`) a frakci, které čte
`combat`. Neřeší výpočet poškození (to je `combat` + `resolveAttack`), zkušenosti a úrovně
(`progression`), postih za smrt (`progression`) ani ukládání (server čte `Health`/`Mana` ze
simulace).

## Závislosti

- `dependsOn`: `['spatial', 'movement', 'presence']` – `Position`, `InZone`, `zoneSpawnPosition`
  (spatial), `stopMoving`, `setImmobile` (movement), událost `presence.player_entered` (presence).
  Vše jen přes `index.ts` těch modulů.
- Obsah (`contentSchemas`): `zones` (spawn point pro respawn), `classes` (`attributes`, `base_hp`,
  `base_mp`, `hp_per_level`, `mp_per_level`, bloky `combat` a `growth`), `balance.regen`,
  `balance.xp_curve` (`max_level`), `balance.stats`, `balance.combat` (`crit_chance`); M5 `items`
  (staty nasazené výstroje).
- `@ronnage/shared`: `clampLevel`, `derivePlayerStats` (jediný zdroj hráčských statů, M4; M5 s
  bonusem výstroje), `gearBonusOf` (M5), `regenPerTick` (M4.8, přírůstek regenerace za tick).

## Veřejné rozhraní (`index.ts`)

| Export                                                                              | Popis                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vitalsModule`                                                                      | Definice modulu pro `modules/registry.ts`.                                                                                                                                                            |
| `Health`, `Mana`, `Dead`, `CombatStats`, `Faction`, `CombatClock`, `FactionId`      | Komponenty (viz níže); `spawn` je zapisuje mobům při vytvoření entity.                                                                                                                                |
| `applyDamage(ctx, target, amount, source)`                                          | Sníží HP, vrací `{ hp, died }`. Viz níže.                                                                                                                                                             |
| `healFull(ctx, entity)`                                                             | Živé entitě nastaví HP (a MP) na maximum, bez události (AI při leashi silných mobů).                                                                                                                  |
| `markInCombat(ctx, entity, foe?)`                                                   | `CombatClock.lastMs = now` (jen entity s `Health`), hráč si pamatuje i soupeře `foe`.                                                                                                                 |
| `isAlive(world, entity)`                                                            | Existuje, má `Health` a nemá `Dead`.                                                                                                                                                                  |
| `isInCombat({world, clock, content}, entity)`                                       | Zásah před méně než `regen.out_of_combat_s` a boj neskončil dřív (viz „Konec boje“).                                                                                                                  |
| `isFightOver({world, clock, content}, entity)`                                      | Boj hráče skončil dřív (`regen.fight_over_s`). Zámek běhu v `locomotion`.                                                                                                                             |
| `foesOf({world, clock, content}, player)`                                           | K1: tvorové, se kterými si hráč v posledních `regen.out_of_combat_s` vyměnil ránu a kteří tu ještě jsou, i právě padlí.                                                                               |
| `registerFightSource(world, source)`, `FightSource`                                 | Důvod, proč boj trvá, od vyššího modulu (`combat`, `skills`, `effects`).                                                                                                                              |
| `hpPercent(hp, maxHp)`                                                              | Procenta HP pro stav: `ceil(hp / maxHp · 100)`, živý 1..100, mrtvý 0 (server, `hpPct`).                                                                                                               |
| `applyStats(ctx, entity, stats, refill)`, `StatsUpdate`                             | M4: zapíše nová max. HP/MP a `CombatStats` (volá `progression` při level-upu). Viz níže.                                                                                                              |
| `applyStatsInShare(ctx, entity, stats)`, `sameShare(value, from, to, least?)`       | D1: totéž, ale zdraví a mana drží podíl v obou směrech („Srovnat krok“, volá `progression`). Dolů se zaokrouhluje dolů, nahoru nahoru, takže cesta tam a zpět nikdy nepřidá a podruhé už nic neubere. |
| `GearBonus`, `GearBonusComponent`                                                   | M5: součet bonusů nasazené výstroje (komponenta `vitals.gear_bonus`).                                                                                                                                 |
| `gearBonusOfEntity(world, entity)`                                                  | M5: bonus výstroje entity (nulový, když komponentu nemá).                                                                                                                                             |
| `setGearBonus(world, entity, bonus)`                                                | M5: uloží bonus entitě s `Health` (`inventory` po změně výstroje); staty nepřepočítá.                                                                                                                 |
| `restoreVitals(ctx, entity, {hp?, mp?})`, `RestoreResult`                           | M5: doplní HP/MP živé entitě (spotřební předměty). Viz níže.                                                                                                                                          |
| `VITALS_COMMANDS`, `VITALS_ERRORS`, `RespawnPayload`, `VitalsError`                 | Příkaz `vitals.respawn` a jeho kódy chyb.                                                                                                                                                             |
| `RegenFactor`, `setRegenFactor(ctx, entity, factor, source?)`, `REGEN_FACTOR_RANGE` | M4.8 / M7: násobič regenerace (komponenta, jediný zapisovač, zdroje, 1–10). Viz níže.                                                                                                                 |
| `regenFactorOf(world, entity)`                                                      | M4.8: násobič regenerace entity (1, nemá-li `RegenFactor` nebo neexistuje).                                                                                                                           |
| `StatModifiers`, `setStatModifiers(ctx, entity, factors \| null)`                   | M7: násobky bojových vlastností z buffů a oslabení (zapisuje jen `effects`). Viz níže.                                                                                                                |
| `effectiveCombatStats(ctx, entity)`                                                 | M7: `CombatStats` s použitými `StatModifiers` (čte `combat` a `skills`). Viz níže.                                                                                                                    |
| `withStatModifiers(ctx, entity, stats)`                                             | M7: jediné pravidlo skládání: `stats` s použitými `StatModifiers` (bez nich beze změny).                                                                                                              |
| `applyHeal(ctx, target, amount, source)`                                            | M7: léčení živé entity, událost `vitals.healed`, vrací obnovené HP. Viz níže.                                                                                                                         |
| `spendMana(ctx, entity, amount)`                                                    | M7: zaplatí manu (dovednosti), `false` bez dostatku. Viz níže.                                                                                                                                        |

## Komponenty

| Komponenta (`defineComponent`)  | Pole                                                            | Popis                                                                                                                                                                          |
| ------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `vitals.health`                 | `hp`, `maxHp`                                                   | Celé HP v `0..maxHp`; 0 jen spolu s `Dead`.                                                                                                                                    |
| `vitals.mana`                   | `mp`, `maxMp`                                                   | Mana (v M3 jen hráči, utrácet ji budou skilly v M4).                                                                                                                           |
| `vitals.dead`                   | `atMs`, `killer`                                                | Entita je mrtvá: čas smrti a entita, která zasadila poslední ránu (už nemusí existovat).                                                                                       |
| `vitals.combat_stats`           | `patk`, `pdef`, `atkSpeed`, `attackRange`, `critChance?`        | Bojová čísla pro `combat`. Hráčům je píše `vitals` z `derivePlayerStats` (M4, včetně `critChance`), mobům `spawn` ze `stats` (bez `critChance` = hodnota z balancu).           |
| `vitals.faction`                | `id: 'player' \| 'monster'`                                     | Strana; `combat` dovolí útok jen mezi různými frakcemi (žádné PvP v M3).                                                                                                       |
| `vitals.rising`                 | žádné                                                           | Na žádné straně, ale za chvíli bude: tvor vlastního souboje, který teprve vstává. Píše jen `joinFaction(…, {rising})`, každá další strana (i žádná) ji smaže.                  |
| `vitals.combat_clock`           | `lastMs`                                                        | Kdy entita naposledy dala nebo dostala ránu (i minutí); řídí regeneraci. Na startu `-Infinity`.                                                                                |
| `vitals.regen_carry` (privátní) | `hp`, `mp`                                                      | Zlomky regenerovaných bodů, které se ještě nepřičetly (HP/MP jsou celá čísla).                                                                                                 |
| `vitals.gear_bonus` (M5)        | `patk`, `pdef`, `matk`, `mdef`, `atkSpeedPct`, `maxHp`, `maxMp` | Součet `stats` nasazených předmětů (`gearBonusOf`). Píše ho `vitals` při spawnu a `inventory` přes `setGearBonus`; čte ho každé `derivePlayerStats` (`vitals`, `progression`). |
| `vitals.regen_factor` (M4.8)    | `factor: number`                                                | Násobič regenerace HP i MP (1–10). Chybí = 1. Zapisuje ho jen `setRegenFactor` jako součin zdrojů (M7): `rest` (sezení, `sit_factor`, při vstání 1) × `effects` (buffy).       |

Vše se zapisuje vždy novým objektem přes `world.add`. Při smrti modul nastaví `movement.immobile`
(`by: 'vitals'`) a při respawnu ho odebere.

## Odběr událostí

`presence.player_entered` (třída z `classId` události = `Player.classId`):
`level = clampLevel(progress?.level ?? 1, balance.xp_curve.max_level)`, M5: `gear =
gearBonusOf(inventory?.items ?? [], items)` (jen místa `equip:*`) se uloží jako `GearBonus`, `d =
derivePlayerStats(třída, level, balance, gear)`; `maxHp = d.maxHp`, `maxMp = d.maxMp` (uložené HP
se tedy ořízne na maximum s výstrojí);
`hp = clamp(round(vitals.hp), 1, maxHp)`, chybí-li `vitals`, pak `maxHp`;
`mp = clamp(round(vitals.mp), 0, maxMp)`, jinak `maxMp`. Přidá `Health`, `Mana`, `CombatStats
{ patk, pdef, atkSpeed, attackRange, critChance }` z `d`, `Faction { id: 'player' }` a `CombatClock
{ lastMs: -Infinity }`. S atributy na `stats.attribute_base` a úrovní 1 vyjdou přesně základní
čísla povolání (chování M3). Mrtvý save (`hp <= 0`) sem
přijde bez `vitals` (řeší ho `presence`), takže postava má plné HP.

## Funkce

### `applyDamage(ctx, target, amount, source)`

1. Neexistující cíl nebo cíl bez `Health` → `{ hp: 0, died: false }`, nic se nestane.
2. Mrtvý cíl → `{ hp, died: false }`, nic se nestane.
3. `amount = max(0, floor(amount))` (nekonečné / `NaN` = 0); 0 → nic.
4. `hp = max(0, hp − amount)`, `markInCombat(target)` a `markInCombat(source)`, pokud zdroj
   existuje; emituje `vitals.damaged { entity, source, amount, hp, maxHp }`.
5. Při `hp = 0`: `Dead { atMs: now, killer: source }`, `stopMoving(target, 'halted')` (emituje
   `movement.stopped`, pokud šel), `setImmobile(true, 'vitals')`, odebere `RegenCarry`, emituje
   `vitals.died { entity, killer, x, z }` a vrátí `{ hp: 0, died: true }`.

### `applyStats(ctx, entity, stats, refill)` (M4)

Neexistující entita nebo entita bez `Health` → nic. Jinak `maxHp = max(1, round(stats.maxHp))`;
živá entita s `refill` dostane `hp = maxHp`, bez `refill` `hp = min(hp, maxHp)`, mrtvá zůstává na
`hp 0`. `Mana` (je-li) obdobně s `maxMp`. `CombatStats` se přepíše pěti čísly ze `stats`. Při
doplnění se zahodí `RegenCarry`. Žádná událost: server změnu pošle přes `vitals` a `stats`.

### `restoreVitals(ctx, entity, {hp?, mp?})` (M5)

Mrtvá nebo neznámá entita → `{hp: 0, mp: 0}`. Jinak `floor` množství (záporné, nekonečné a `NaN`
= 0), přičte nejvýš do maxima a vrátí, co opravdu přičetl. `CombatClock` se nemění (pití není
boj), žádná událost (server pošle `vitals`). Volá ho `inventory` při commitu změny `use`.

### `setRegenFactor(ctx, entity, factor, source = 'rest')` (M4.8, zdroje od M7)

Neexistující entita, entita bez `Health`, nekonečný `factor` nebo `factor` mimo
`REGEN_FACTOR_RANGE` (1–10, stejné meze jako `balance.regen.sit_factor` ve schématu obsahu) →
`false`, nic se nezmění. Od M7 má každý zdroj (`source`) vlastní násobek: `factor` 1 zdroj
odebere, jiná hodnota ho zapíše; `RegenFactor` je součin zdrojů oříznutý na 1–10 (součin 1 nebo
žádný zdroj = komponenta se odebere). Sezení je zdroj `rest` (modul `rest` ho předává výslovně),
buffy zdroj `effects`, takže sezení × 3 platí přesně i bez buffu. Vrací `true`. Žádná událost (stav sezení hlásí `rest.sit_changed`). Pravidlo „mimo boj“ se
nemění: v boji entita neregeneruje při žádném násobiči.

Pořadí událostí jedné smrtelné rány: (`combat.attack_resolved`) → `vitals.damaged` →
(`movement.stopped`) → `vitals.died` → reakce posluchačů `died` (`combat` zruší auto-útoky,
`spawn` zapíše mrtvolu).

## Příkazy

| Typ příkazu      | Payload | Zdroj (C→S)  | Chyby (`reason`), v pořadí kontrol               |
| ---------------- | ------- | ------------ | ------------------------------------------------ |
| `vitals.respawn` | `{}`    | `respawn {}` | `invalid_actor` → `invalid_payload` → `not_dead` |

1. Aktér `null`, neexistuje, chybí mu `Health`, `Position` nebo `InZone`, nebo jeho zóna není
   v obsahu → `invalid_actor`.
2. Payload musí být prázdný objekt (`z.strictObject({})`) → jinak `invalid_payload`.
3. Aktér není mrtvý → `not_dead`.
4. Odebere `Dead`, `setImmobile(false)`, HP a MP na maximum, odebere `RegenCarry`,
   `Position = zoneSpawnPosition(zone)` (heading 0), `CombatClock { lastMs: -Infinity }`, emituje
   `vitals.respawned { entity, x, z, heading }`. Postih za smrt v M3 není.

## Události

| Událost (`SimEvents`) | Payload                                 | Kdo ji emituje          | Kdo poslouchá                                                                            |
| --------------------- | --------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------- |
| `vitals.damaged`      | `{ entity, source, amount, hp, maxHp }` | `applyDamage`           | `ai` (oplácení útoku), server (zpráva `vitals` vlastníkovi přes cache)                   |
| `vitals.died`         | `{ entity, killer, x, z }`              | `applyDamage`           | `combat` (zrušení auto-útoků), `spawn` (`mob_killed`, mrtvola), server (`died`, metriky) |
| `vitals.respawned`    | `{ entity, x, z, heading }`             | příkaz `vitals.respawn` | server (projekce, `vitals`)                                                              |

## Systémy

| Systém         | Fáze          | Pořadí | Co dělá                                                                                                                                             |
| -------------- | ------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vitals.regen` | `post_update` | −10    | Regenerace živých entit mimo boj (`!isInCombat`), bez událostí. Kdo má plno a nemá `RegenCarry` ani `RegenPause`, toho opustí hned (skoro všichni). |

Regenerace: pro entity s `Health` a `CombatClock` vzestupně, mrtvé se přeskočí. Sazba HP =
`mob_hp_pct_per_s` pro `Faction monster`, jinak `player_hp_pct_per_s`; MP (jen ne-monstra
s `Mana`) `player_mp_pct_per_s`. `carry += regenPerTick(max, sazba, tickMs, násobič)`
(= `sazba · max · násobič · tickMs / 1000`, `násobič = regenFactorOf(entity)`, M4.8), přičte se
`floor(carry)` bodů (nejvýš do maxima), zlomek zůstává v `RegenCarry`. Při dosažení maxima se
zlomek nuluje; když nic nechybí, `RegenCarry` se odebere. S násobičem 1 je výpočet bit po bitu
stejný jako před M4.8 (násobení jedničkou je přesné), takže dřívější deterministické běhy se
nemění. Moby `RegenFactor` nedostávají (nikdy nesedí), systém by ho ale respektoval i u nich.

## Konec boje (`fight.ts`)

Jediné místo, které rozhoduje, kdy boj skončil. Ptá se ho regenerace, sednutí, rozhovor, úkoly, cestování, bojové setrvání
po odchodu (`isInCombat`) i zámek běhu (`isFightOver`). Klient žádný vlastní čas nemá, řídí se `run_state` a odpověďmi serveru.

- Bez dalšího trvá boj `regen.out_of_combat_s` (8 s) po posledním úderu a zámek běhu `movement.run_combat_lockout_s` (4 s).
- **Hráči** oboje skončí už `regen.fight_over_s` (1,5 s) po posledním úderu, když proti němu nic živého nebojuje. Pole je
  nepovinné, bez něj platí vždy plné časy. Pro moby platí vždy plný čas, jejich regenerace se nemění.
- Boj naopak trvá dál, dokud platí aspoň jedno:
  - něco živého na postavu útočí nebo k ní teprve jde, nebo ona útočí na něco živého (`combat`, i přivolaná smečka);
  - nepřítel na ni sesílá, nebo ona sesílá či jde s dovedností na živého nepřítele (`skills`; léčení přítele boj není);
  - působí na ni jed (`effects`), i když jeho původce už nežije;
  - tvor, se kterým si v posledních 8 s vyměnila ránu (`vitals.foes`), žije a je **zraněný**, ať dělá cokoli.
- Poslední bod je pojistka proti vodění: leknutý tvor se vrátí a obyčejný zraněný tvor cestou domů se sám začne léčit až za
  8 s, takže vedle něj neodpočívá ani hráč. Silný mob se při vzdání vyléčí naplno a nezraněný jen odejde: tam boj končí hned.
- Žhavá země boj není (viz M4.18), jen dál pozastaví regeneraci.

Testy: `vitals/fight.test.ts` se skutečnými moduly.

## Data a balanc

- `content/classes/*.yaml`: `attributes`, `base_hp`, `base_mp`, `hp_per_level`, `mp_per_level`,
  blok `combat { patk, pdef, matk, mdef, atk_speed, attack_range }` a `growth` (vzorec
  `derivePlayerStats` v `packages/shared/src/formulas.ts`, faktory v `balance.stats`).
- `content/balance.yaml`, sekce `regen`: `out_of_combat_s`, nepovinné `fight_over_s`, `player_hp_pct_per_s`,
  `player_mp_pct_per_s`, `mob_hp_pct_per_s` (od M4.13 0,05, dřív 0,1: pro obyčejné moby je to jediný
  způsob léčení, okamžité vyléčení mají jen silní, [ADR 0046](../adr/0046-wounded-mobs.md)); od M4.8 `sit_factor` (3, čte ho modul `rest`).
- Hráčské texty (`error.not_dead`, `ui.death.*`) mapuje server a klient.

## Rozhodnutí implementace (M3)

- Regenerace běží už v ticku spawnu (čerstvý hráč má `CombatClock -Infinity`), uložené snížené
  HP se tedy začne doplňovat hned. Zneužít to odchodem uprostřed boje nejde: server postavu, která
  odešla v boji, nechá ve světě, dokud není mimo boj (`isInCombat`) nebo mrtvá (ADR 0009 §10), a
  při odchodu mimo boj by regenerace začala tak jako tak. Zbývá jen případ vypršení limitu
  `balance.combat.logout_linger_max_s` (30 s) uprostřed stále trvajícího boje.
- Při respawnu se `Target` ani jiné bojové komponenty nemažou; auto-útok mrtvého hráče ukončil
  `combat` už při smrti.
- `healFull` také zahodí `RegenCarry` (plné HP nemá co doplňovat).

## Testy

`packages/sim/src/modules/vitals/vitals.test.ts` (seed 42, otevřená testovací zóna, třída přes
`createTestClass`, mob sestavený ručně z komponent, `contextOf(sim)` pro volání API mezi kroky):
spawn bez a s uloženými hodnotami (zaokrouhlení, ořez nahoru i dolů, mrtvý save → spawn point
s plnými HP/MP); `applyDamage` (snížení, `CombatClock` obou stran, událost `damaged`, nulové /
zlomkové / záporné / `NaN` množství, neznámá entita, smrt: pořadí `damaged` → `stopped halted` →
`died`, `Dead`, `Immobile`, žádná cesta, poškození mrtvého = nic, `move_to` mrtvého → `immobile`);
`healFull`, `markInCombat`, `hpPercent`; regenerace (8 s nic po zásahu, pak přesné body HP i MP
hráče, sazba moba se zlomkem a zastavením na maximu, minutí také odkládá regeneraci, mrtví
neregenerují); `vitals.respawn` (pořadí chyb, úspěch: pozice, HP/MP, odebrané `Dead`/`Immobile`,
reset `CombatClock`, událost, `move_to` pak funguje). M4: neutrální úroveň 1 = čísla povolání
(+ `critChance` z balancu), uložená úroveň 3 → max. HP/MP podle vzorce a zachované uložené HP,
úroveň nad stropem se ořízne, atributy + růst → odvozené `CombatStats`; `applyStats` s doplněním,
bez něj (ořez na nižší maxima), mrtvá entita zůstává na 0, entita bez `Health` se nemění. M5:
maxima a `CombatStats` s nasazenou výstrojí ze spawnového inventáře (taška se nepočítá),
`gearBonusOfEntity` / `setGearBonus`, `restoreVitals` (ořez na maximum, celá čísla, záporné
množství, mrtvá a neznámá entita).

M4.8 (`vitals.test.ts`, „vitals.regen with RegenFactor“): násobič 3 dá přesně +60 HP / +30 MP za
sekundu (1000 HP / 500 MP, 2 % za s), zlomkový násobič 1,5 se sčítá v `RegenCarry`, návrat na 1;
v boji ani mrtvá entita neregeneruje ani s násobičem 10, zastavení na maximu, mob s násobičem;
meze `setRegenFactor` (1 komponentu odebere, 0 / 0,5 / 10,5 / záporné / `NaN` / nekonečno
odmítnuto, neznámá entita a entita bez `Health` → `false`). Celé sezení testuje
`rest.test.ts` (modul [rest](rest.md)); vzorec `regenPerTick` testuje
`packages/shared/src/formulas.test.ts`.

Invarianty pro `tools/sim-runner` (W5): `Health.hp` celé číslo v `0..maxHp`, `Dead ⇔ hp == 0`.

## M7 (ADR 0031)

- **`CombatStats.matk` / `mdef`** (nepovinné, chybí = 0): hráčům je při vstupu do zóny i při
  level-upu (`applyStats`) píše `vitals` z `derivePlayerStats`, mobům `spawn` ze `stats.matk` /
  `stats.mdef`. Čtou je dovednosti (magické poškození, léčení, dot/hot).
- **`vitals.stat_modifiers`** (`patk`, `pdef`, `matk`, `mdef`, `atkSpeed`, násobky, chybí = beze
  změny) zapisuje jen `setStatModifiers` (modul `effects`, složeno `composeModifiers`); `null`
  nebo samé jedničky komponentu odeberou. `CombatStats` zůstává základ (třída, úroveň, v M5
  výbava).
- **`effectiveCombatStats(ctx, entity)`** = `applyModifiers(CombatStats, StatModifiers,
balance.stats.min_atk_speed)` z `@ronnage/shared` (`patk`… zaokrouhlené, rychlost útoku
  nejméně `min_atk_speed`), bez modifikátorů přímo `CombatStats`, bez `CombatStats`
  `undefined`. Bojová čísla čte všechno jen přes ni (`combat`, `skills`). Samotné skládání je
  `withStatModifiers` (oprava z revize architecture-3), stejné pravidlo používá
  `progression.effectiveStatSheetOf` pro zprávu `stats`.
- **`setRegenFactor(ctx, entity, factor, source = 'rest')`**: násobič se pamatuje pro každý zdroj
  (`vitals.regen_sources`, privátní), `RegenFactor` je jejich součin v pořadí id zdroje oříznutý
  na 1–10: sezení (`rest`) 3 × buff (`effects`) 1,5 = 4,5. Násobek 1 zdroj odebere.
- **`applyHeal(ctx, target, amount, source)`**: živé entitě přičte `floor(amount)` HP (nejvýš do
  `maxHp`) a emituje `vitals.healed {entity, source, amount, hp, maxHp}`, jen když se něco
  obnovilo; vrací obnovené HP (mrtvá nebo neznámá entita 0). Nikoho neoznačí v boji.
- **`spendMana(ctx, entity, amount)`**: odečte `floor(amount)` MP; méně many nebo bez `Mana` →
  `false` a nic; 0 vždy `true`. Bez události (server posílá `vitals`).
- Při smrti modul `effects` smaže účinky; `Immobile` od `vitals` přitom zůstává (účinky uvolňují
  jen vlastní `by: 'effects'`).

Testy (`vitals.test.ts`, část M7): skládání zdrojů regenerace, `setStatModifiers`
a `effectiveCombatStats` (včetně spodní meze rychlosti útoku), `applyHeal`, `spendMana`.

## M4.15 (super režim správců)

Dvě komponenty, které zapisuje jen modul `gm` (nikdy se neukládají):

- **`setEndless(ctx, entity, on)`** (`vitals.endless`, dotaz `isEndless`): zapnutí doplní živé postavě HP
  i MP (mrtvou neoživí). `applyDamage` pak drží HP na maximu, ale dál značí boj a vydá
  `vitals.damaged` se skutečným zásahem (čísla, zámek běhu, agrese), takže ani jed postavu nezabije;
  `spendMana` uspěje a nic neodečte; `applyStats` vždy doplní na nové maximum.
- **`setOneHit(ctx, entity, on)`** (`vitals.one_hit`, dotaz `hasOneHit`) a čistá funkce
  **`lethalHit(ctx, src, dst, outcome)`**: výsledek úderu, který `combat` a `skills` hlásí a použijí.
  Zásah takového útočníka do **moba** nikdy nemine a dá nejméně jeho zbývající HP; hráčů se netýká.
  Nelosuje, takže posloupnost náhodných čísel je se zapnutým i vypnutým režimem stejná. `killed`
  počítá tatáž funkce (u `Endless` cíle vždy `false`).

Testy: `gm/super.test.ts`.

## M4.18 (zem, která bolí, ADR 0070)

- `applyDamage(ctx, target, amount, source, hazard?)`: s `hazard` nejde o boj. Nenastaví `CombatClock`, jen `RegenPause`
  (`balance.hazards.regen_pause_s`), po kterou `vitals.regen` entitu přeskočí. `vitals.damaged`, `vitals.died` i `Dead` nesou `hazard`.

## R2.1 (štít)

Kód `shield.ts`, komponenta `vitals.shield {points, untilMs}`. Neukládá se.

- **`setShield(ctx, entity, points, durationMs)`**: nový nahradí starý, jen když není slabší než to, co ze starého zbývá. Nikdy se nesčítají.
- **`applyDamage`** vezme ránu nejdřív ze štítu, i popálení a plochu. `vitals.damaged.amount` je jen ztráta zdraví, `absorbed` vzal štít. **I rána, kterou vzal štít celou, je rána:** událost
  přijde s `amount` 0, platí boj, zámek běhu, konec sezení, rozhovoru i cestování.
- **`soakOf(ctx, entity, amount)`**: kolik by štít vzal teď. Kdo ránu hlásí před `applyDamage` (`lethalHit`, tik jedu, popálení), dělí ji touhle funkcí, aby
  `killed` neohlásil smrt, kterou štít zadržel.
- **`shieldOf(ctx, entity)`** → `{shield, remainingMs}` pro server, událost `vitals.shield_changed {entity}` při každé změně. Prošlé uklízí `vitals.shield` (`post_update` −11).
- **`isFoughtOver(world, entity)`**: útočí na entitu něco, nebo ona na něco? (`registerFightSource`, na jakékoli straně.) Ptá se jí rozmach strážce.

Testy: `skills/fights.test.ts`.

## R2.4 (souboj, který patří jedné postavě)

| Export                                   | Popis                                                                                                                                      |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `joinFaction(world, entity, id \| null)` | strana entity; `null` = žádná: nikdo na ni nemůže zaútočit a ona na nikoho                                                                 |
| `setExposed(ctx, entity, factor, ms)`    | po tu dobu ji každá rána bolí `factor`×, i jed (komponenta `vitals.exposed`, `exposedDamage`). Počítá se v `lethalHit`, tedy dřív než štít |
| `shieldHoldOf(ctx, entity)`              | R3: kdo a čím dal štít, do kterého se smí udeřit celá plocha (`Shield.holds`, pátý parametr `setShield`); ví o něm jen `skills`            |
| `holdRegen(ctx, entity, ms)`             | po tu dobu se neregeneruje, ať v boji je, nebo není; delší pauzu nikdy nezkrátí                                                            |

## Čím víc jich bojuje, tím míň rána vezme (P3)

- **`registerDamageFactor(world, (target) => number)`** (`factor.ts`): modul nad `vitals` řekne ze svého `subscribe`, čím se rána do tohoto cíle násobí. Víc důvodů se násobí mezi sebou, na ničem nezáleží pořadí a nikdo netahá náhodu.
- **`takenDamage(ctx, entity, amount)`** = `exposedDamage` a pak tyto důvody: celé číslo, žádná rána se nezmění na 0. Ptají se jí `lethalHit` (údery, dovednosti, plochy) a tik jedu, tedy každý, kdo ránu hlásí **před** `applyDamage`. Samo `applyDamage` už nic nedělí:
  číslo nad hlavou, podíl na kořisti, body události i zásluha jsou tak vždy to, co se opravdu vzalo. Kdo přidá další zdroj ran do tvorů, zeptá se jí také.
- **`registerLoneGate(world, (entity) => boolean)`** a **`mayHelp(world, helper, entity)`** (`aid.ts`, HN a PV1): modul nad `vitals` řekne, kdo teď bojuje bez pomoci druhých; sobě smí každý vždy. Ptá se `skills` (cíl dovednosti pro spojence, přátelé kolem, nejslabší, každý účinek `heal`, `hot`, `buff`, `shield`, `mana`, `cleanse`) a `marks` (světlo pro přátele). Dnes to říká jen `encounters` o souboji s `draughts`.
- Jediný důvod dnes dává `progression` (`fighters.ts`, `mob.fighters`): ÷ `fightersFactorOf(…)`. Počítá se hráč (ne bot), který tvora zranil v posledních `within_s`, žije, je do `within_m` a za tu dobu udělal aspoň `fair_share` (u Pana domácího 0,4) poškození toho, kdo ho dělá nejvíc (cizí, kdo si jen občas sekne, tak souboj nikomu neztíží); nejsilnější je zdarma, každý další přidá podíl podle úrovně, nejvýš `max`
  lidí. Paměť je komponenta `progression.fighters` na tvorovi a zmizí s ním. První rána nového spolubojovníka se ještě nepočítá.

Test `progression/fighters.test.ts`.

## Rána, kterou nikdo neucítí, a štít, který ví, čí je (P6)

- **`registerBlowSwallower(world, (target) => boolean)`** (`swallow.ts`): modul nad `vitals` řekne, že zásah auto-útokem do tohoto cíle spolkne, a tím se spotřebuje. Ptá se jen `combat` a jen u rány, která zasáhla, **dřív než štítu** (`isBlowSwallowed`). Minutí, dovednosti, plochy, jed ani zem se neptají.
- **`swallowDamage(ctx, target, amount, source)`** ji pak ohlásí místo `applyDamage`: je to rána jako každá jiná (oba v boji, `vitals.damaged` s `amount` 0, `absorbed` celá rána, `swallowed: true`), jen se nedotkne zdraví ani štítu.
- **`Shield.from`** `{source, skillId}`: kdo štít dal a čím. `skills` ho řekne jen za toho, kdo má pravidlo, které se o štít stará; jen pak nese `vitals.damaged` pole `shield` a přijde
  **`vitals.shield_broken`** `{entity, from, by}`, když rána vezme poslední bod před vypršením (`by` null = zem), po `vitals.damaged` a před `vitals.died`. Vypršení, náhrada ani odchod to nejsou.
- **`hasFought(ctx, player, foe)`**: vyměnil si s ním hráč v posledních `regen.out_of_combat_s` ránu? I s tím, kdo právě padl.
- Pátý parametr `setShield` jsou teď značky štítu `{holds?, from?}`.

Test `skills/deeper.test.ts`.
