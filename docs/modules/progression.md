# Modul `progression`

Kód: `packages/sim/src/modules/progression/`. Rozhodnutí:
[ADR 0010](../adr/0010-progression-stats.md), specifikace: [M4 §5.3](../milestones/M4.md); M5
(staty s výstrojí): [M5 §4.2](../milestones/M5.md); M7 (staty s buffy):
[ADR 0031](../adr/0031-skills-effects.md), [M7](../milestones/M7.md).

## Účel

Úroveň, zkušenosti (XP), body dovedností (SP) a karta postavy hráčů. Za zabitého moba dostane
zabiják XP/SP podle rozdílu úrovní, při level-upu se přepočítají odvozené staty a doplní HP/MP.
Od M5 se do odvozených statů započítává bonus nasazené výstroje (`vitals.gearBonusOfEntity`).
Od D1 dělí zkušenosti mezi členy družiny a drží úroveň těla v kroku („Srovnat krok“).

## Závislosti

- `dependsOn`: `['spatial', 'presence', 'vitals', 'spawn', 'party']` – `Player` a `presence.player_entered`
  (presence), `applyStats`, `gearBonusOfEntity` (M5), `withStatModifiers` (M7) a `vitals.died`
  (vitals), `spawn.mob_killed` (spawn). Vše jen přes `index.ts` těch modulů. Pořadí registru:
  `progression` je za `vitals`, takže v `presence.player_entered` už `vitals` zapsal
  `Health`/`Mana`/`CombatStats` a `GearBonus`. Volá ho `inventory` (M5, `refreshStats` po změně
  výstroje); na `progression` závisí `inventory` (M5) a `skills` (M7).
- Obsah (`contentSchemas`): `classes` (atributy, růst), `mobs` (`level`), `balance.xp_curve`
  (`max_level`), `balance.progression`, `balance.stats`, `balance.combat` (`crit_chance`).
- `@ronnage/shared`: `clampLevel`, `xpRequired`, `killReward`, `addXp`, `derivePlayerStats`.

## Veřejné rozhraní (`index.ts`)

| Export                                       | Popis                                                                                         |
| -------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `progressionModule`, `PROGRESSION_MODULE_ID` | Definice modulu pro `modules/registry.ts`.                                                    |
| `Level`, `Experience`, `StatSheet`           | Komponenty (viz níže); server je čte pro projekci a ukládání.                                 |
| `grantXp(ctx, entity, xp, sp, source)`       | Přidá XP/SP (level-up, strop, události), vrací `{ level, xp, sp, gained }` nebo `null`.       |
| `spendSp(ctx, entity, amount)`               | R3: utratí SP za tlačítko odpovědi (`answers`); méně jich nemá = `false` a nic se nestane.    |
| `progressOf(world, content, entity)`         | `{ level, xp, xpToNext, sp }` nebo `undefined` (bez `Level`/`Experience`); zpráva `progress`. |
| `statSheetOf(world, entity)`                 | `StatSheet` nebo `undefined` (základ s výstrojí, bez buffů).                                  |
| `effectiveStatSheetOf(ctx, entity)`          | M7: `StatSheet` s buffy/debuffy (`vitals.withStatModifiers`); server z něj staví `stats`.     |
| `refreshStats(ctx, entity)`                  | M5: přepočet statů na aktuální úrovni s aktuální výstrojí, bez doplnění HP/MP. Viz níže.      |
| `GrantResult`, `ProgressSnapshot`            | Typy výsledků.                                                                                |

## Komponenty

| Komponenta (`defineComponent`) | Pole                  | Popis                                                                                 |
| ------------------------------ | --------------------- | ------------------------------------------------------------------------------------- |
| `progression.level`            | `level`               | Úroveň `1..max_level` (jen hráči).                                                    |
| `progression.experience`       | `xp`, `sp`            | `xp` = postup uvnitř úrovně (`0 ≤ xp < xpToNext`, na stropu 0), `sp` = nasbírané SP.  |
| `progression.stat_sheet`       | `attributes`, `stats` | Atributy povolání a `DerivedStats` aktuální úrovně (přepočet při spawnu a level-upu). |

Vše se zapisuje vždy novým objektem přes `world.add`.

## Příkazy

`progression.step {member | null}` (D1, protokol `party_step`), viz „Srovnat krok“ níže.

## Odběr událostí

`R = balance.progression`, `max = balance.xp_curve.max_level`.

- **`presence.player_entered`**: `level = clampLevel(progress?.level ?? 1, max)`;
  `xp = clamp(floor(progress.xp), 0, max(0, xpRequired(level) − 1))` (na stropu 0);
  `sp = max(0, floor(progress.sp))`. Přidá `Level`, `Experience` a `StatSheet { attributes,
stats: derivePlayerStats(třída, level, balance, gearBonusOfEntity(entity)) }` (M5: bonus výstroje
  uložil `vitals` ze spawnového inventáře). Bez událostí. Změněná tabulka XP tedy
  uložené XP jen ořízne (žádný automatický level-up při načtení).
- **`spawn.mob_killed { entity, templateId, killer, xp, sp }`**: zabiják `null`, neexistující nebo
  bez `Level` (např. mob) → nic. `mobLevel = content.mobs[templateId].level` (neznámý → 1);
  `r = killReward({ xp, sp }, level, mobLevel, R.level_diff_xp)`; `grantXp(ctx, killer, r.xp,
r.sp, entity)`. Odměnu dostane i zabiják, který je v tu chvíli mrtvý (zůstane mrtvý).
- **`vitals.died`** entity s `Level`: `loss = floor(R.death_xp_penalty_pct · xpRequired(level))`,
  `xp = max(0, xp − loss)`, bez ztráty úrovně a bez události. V M4 je konstanta 0 → beze změny.

## Funkce

### `grantXp(ctx, entity, xp, sp, source)`

1. Neexistující entita nebo bez `Level`/`Experience` → `null`.
2. Množství `max(0, floor(·))`, nekonečné / `NaN` → 0.
3. `a = addXp(level, xp0, xp, R.xp_to_next, max)` (více úrovní najednou, na stropu `xp = 0`
   a přebytek propadá); `Experience { xp: a.xp, sp: sp0 + sp }` (SP se přičítají i na stropu).
4. Při `a.gained > 0`: `Level { a.level }`, `d = derivePlayerStats(…, gearBonusOfEntity(entity))`
   (M5: výstroj zůstává započtená), nový `StatSheet`,
   `applyStats(ctx, entity, d, true)` (doplní HP/MP, mrtvý zůstává na 0), emituje
   `progression.leveled_up { entity, level: a.level, previousLevel }` – jednou i za více úrovní.
5. Pak, je-li `xp > 0` nebo `sp > 0`, emituje `progression.xp_gained { entity, xp, sp, source,
level: a.level, totalXpInLevel: a.xp }`.
6. Vrací `{ level, xp, sp, gained }`.

### `refreshStats(ctx, entity)` (M5)

Neexistující entita, entita bez `Level` nebo s neznámým povoláním → nic. Jinak `d =
derivePlayerStats(třída, level, balance, gearBonusOfEntity(entity))`, nový `StatSheet`,
`applyStats(ctx, entity, d, false)` (HP/MP se jen ořízne na nová maxima) a, liší-li se `d` od
předchozího `StatSheet.stats`, událost `progression.stats_changed { entity }`. Volá ho `inventory`
po každém commitu nebo reloadu, který změnil místo `equip:*`.

## Události

| Událost (`SimEvents`)            | Payload                                             | Kdo ji emituje | Kdo poslouchá                                       |
| -------------------------------- | --------------------------------------------------- | -------------- | --------------------------------------------------- |
| `progression.leveled_up`         | `{ entity, level, previousLevel }`                  | `grantXp`      | server (`level_up`, metrika), `skills` (M7)         |
| `progression.xp_gained`          | `{ entity, xp, sp, source, level, totalXpInLevel }` | `grantXp`      | server (`xp_gain` vlastníkovi, metrika)             |
| `progression.stats_changed` (M5) | `{ entity }`                                        | `refreshStats` | testy, nástroje (server posílá `stats` podle diffu) |

Pořadí jedné odměny: `leveled_up` (už s přepočtenými staty) → `xp_gained`. Celý řetězec běží
synchronně uvnitř `vitals.died` moba: `vitals.died` → `spawn.mob_killed` → (`leveled_up`) →
`xp_gained`.

## Systémy

Žádné (tabulka fází M3 se nemění).

## Data a balanc

- `content/balance.yaml`: `xp_curve.max_level` (strop 20), `progression.xp_to_next` (19 hodnot
  generovaných `round(100 · L^2.4)`, uložených jako data; content-build hlídá délku a růst),
  `progression.level_diff_xp { free_levels 2, penalty_per_level 0.25, min_factor 0.1 }`,
  `progression.death_xp_penalty_pct` (0), `stats` (faktory atributů).
- `content/classes/*.yaml`: `attributes`, `base_hp`/`base_mp`, `hp_per_level`/`mp_per_level`,
  `combat`, `growth`. `content/mobs/*.yaml`: `level`, `xp`, `sp`.
- Vzorce v `packages/shared/src/formulas.ts` (`clampLevel`, `xpRequired`, `levelDiffXpFactor`,
  `killReward`, `addXp`, `derivePlayerStats`), testy ve `formulas.test.ts`.
- Hráčské texty (`ui.progress.*`, `ui.stats.*`) zobrazuje klient.

## Rozhodnutí implementace (M4)

- `StatSheet.attributes` je kopie atributů povolání (sdílený objekt obsahu se do světa nedává).
- Neznámé povolání hráče (nemělo by nastat, presence ho odmítne) → level-up bez přepočtu statů.
- `progressOf` počítá `xpToNext` vždy z aktuální tabulky; na stropu vrací 0.

## Testy

`packages/sim/src/modules/progression/progression.test.ts` (seed 42, otevřená testovací zóna,
třída přes `createTestClass` s růstem, pasivní testovací moby přes `createTestMob` s vlastními
XP/SP, testovací tabulka `round(100 · L²)` se stropem 10, zabití jednou ranou přes `applyDamage`):
spawn bez progrese → 1/0/0 a karta úrovně 1; ořez uložené progrese (úroveň nad stropem, XP nad
požadavek, záporné hodnoty, zlomky); strop (`xpToNext` 0, staty i HP z úrovně); mrtvý save si
nechá úroveň; zabití dá XP/SP (`xp_gained` se zdrojem); přesný práh → úroveň 2, xp 0, `leveled_up`
před `xp_gained`, doplněné HP/MP, nové `CombatStats` a `StatSheet`; víc úrovní jednou odměnou
(jeden `leveled_up`, `previousLevel` 1); strop (XP propadá, SP se přičítají); snížené XP za moba
o 3+ úrovně níž a minimální faktor; plná odměna v rámci volných úrovní; mrtvý zabiják dostane XP
a zůstane mrtvý; zabití bez zabijáka nebo mobem nic nedá; determinismus; `grantXp`/`progressOf`/
`statSheetOf` bez komponent; ořez množství; postih za smrt 0 a nastavený postih (bez ztráty
úrovně, ne pod 0). M5: `refreshStats` s bonusem výstroje (bez doplnění HP, jediná
`stats_changed`, beze změny žádná), level-up si výstroj ponechá; staty s výstrojí při spawnu
a po equipu testuje `inventory/inventory.test.ts`.

Invarianty pro `tools/sim-runner` (W4): `1 ≤ level ≤ max_level`, `0 ≤ xp < xpToNext` (na stropu
0), `sp ≥ 0`.

## M7 (ADR 0031)

`progression.leveled_up` poslouchá i modul `skills` a emituje `skills.learned` s dovednostmi
třídy, které se novou úrovní odemkly (`level_required`). `applyStats` při level-upu zapisuje
s ostatními čísly i `matk`/`mdef` (z `derivePlayerStats`). `derivePlayerStats` se v M7 nemění,
buffy jsou samostatná vrstva (`vitals.effectiveCombatStats`). Pořadí odvozených statů je tedy:
základ povolání a úrovně → bonus výstroje M5 (`derivePlayerStats(…, gearBonusOfEntity)`, uložený
ve `StatSheet` a `CombatStats`) → buffy a debuffy M7 (`applyModifiers` přes
`vitals.withStatModifiers`, jen při čtení: `effectiveCombatStats`, `effectiveStatSheetOf`).
`refreshStats` po změně výstroje proto buffy nesmaže ani nezapočte dvakrát. Zkušenosti za zabití
dovedností nebo tikem dot přicházejí beze změny přes `spawn.mob_killed`.

## M5.1 – násobek zkušeností (ADR 0033, [M5.1 §6.4](../milestones/M5.1.md))

- **`setXpFactor(ctx, factor)`** uloží násobek simulace (WeakMap podle světa, výchozí 1)
  oříznutý `clampXpFactor(factor, content.events?.xp_boost.max_factor ?? 1)` (bez části `events`
  vždy 1) a vrátí účinnou hodnotu. Volá ho jen modul `events` (`events.set_xp_boost`).
- **`xpFactorOf(world)`**: účinný násobek (1 = žádný).
- Odběr `spawn.mob_killed` předává `xpFactorOf(world)` jako 5. argument `killReward`: násobí se jen
  XP za zabití (po modifikátoru rozdílu úrovní), nikdy SP. Násobek má jedno desetinné místo,
  vzorec násobí celými desetinami (`floor(xp × desetiny / 10)` s malou tolerancí), takže
  ×1,4 ze 45 XP dá přesně 63. `grantXp` sám nenásobí (odměny
  událostí, GM a nástroje zůstávají přesné).
- Testy: `progression.test.ts` (`M5.1: XP boost factor`), `formulas.test.ts`
  (`clampXpFactor`, `killReward` s násobkem).

## D1 – družina a „Srovnat krok“ (ADR 0099, [D1 §4.4 a §4.5](../milestones/D1.md))

- **Zabití člena svazku**: když mají prsty (`party.withAHand`) aspoň dva, dostane každý z nich `groupReward` (`@ronnage/shared`), jinak platí dnešní `killReward` do posledního bodu. Díly se spočítají všem dřív, než kdokoli něco dostane: nová úroveň jednoho nesmí změnit díl druhého.
- **`Level` se krokem nikdy nemění.** Komponenta `progression.body {friend, level}` je jen na postavě v kroku; `level` je skutečná úroveň kamaráda a zůstává, i když je pryč.
- **`bodyLevelOf(world, entity)`** = menší z vlastní úrovně a úrovně těla. Ptají se jí jen: přepočet statů, doplnění po nové úrovni, `fighters` a `shouldEvade` modulu `ai`. Nový dotaz na sílu v boji patří sem, všechno ostatní na `Level`.
- Čísla těla: `derivePlayerStats(třída, úroveň těla, …, cappedGear(vlastní bonus, shopGearOf(třída, úroveň těla)))`, stat po statu to menší; sady a přezky jsou ve vlastním bonusu, takže je strop vezme také.
- **Zdraví a mana drží podíl** oběma směry (`vitals.applyStatsInShare`), i když kamarád postoupí. Vlastní nová úroveň doplní tělo, ne víc. `progression.stats_changed` přijde i po kroku.
- **`ownVitalsOf(ctx, entity)`** je to, co se ukládá: zdraví a mana přepočtené na vlastní sílu. Kdo ukládá postavu jinudy, uložil by zdraví slabšího těla.
- `progression.step`: pořadí odmítnutí v D1 §4.3, každé je jedno `party.rejected`. `member: null` se neodmítá nikdy (kromě spánku), v boji počká. Testy: `step.test.ts`.
