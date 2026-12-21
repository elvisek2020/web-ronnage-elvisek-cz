# Modul `combat`

Kód: `packages/sim/src/modules/combat/`. Rozhodnutí: [ADR 0009](../adr/0009-mobs-combat-death.md),
specifikace: [M3 §5.4](../milestones/M3.md).

## Účel

Tab-target výběr cíle a automatický útok (auto-attack): přiblížení na dosah přes `movement`,
údery každých `1 / atkSpeed` s, výpočet poškození vzorcem `resolveAttack` a předání poškození
modulu `vitals`. Hráči používají příkazy `combat.target` / `combat.attack`, moby funkci
`startAutoAttack` z modulu `ai`. Neřeší skilly (M4), projektily (kouzelník útočí okamžitě na
dálku), LOS ani tabulku hrozby.

## Závislosti

- `dependsOn`: `['spatial', 'movement', 'vitals']` – `Position`, `InZone` (spatial), `planMove`,
  `stopMoving`, `MovePath` (movement), `Health`, `Dead`, `CombatStats`, `Faction`, `applyDamage`,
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
4. chybí `Faction` u jednoho z nich, stejné frakce nebo cíl = útočník → `not_attackable`;
5. vzdálenost (střed–střed v rovině XZ) > `R.max_target_distance_m` → `out_of_range`;
6. cíl je mrtvý → `target_dead`.

## Příkazy

| Typ příkazu     | Payload                | Zdroj (C→S)                    | Chyby (`reason`), v pořadí kontrol                                                                             |
| --------------- | ---------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `combat.target` | `{ entityId \| null }` | `target {entityId}` (10/s)     | `invalid_payload` → `invalid_actor` → `dead` → `not_found` → `out_of_range`                                    |
| `combat.attack` | `{ entityId, seq? }`   | `attack {entityId, seq}` (5/s) | `invalid_payload` → `invalid_actor` → `dead` → `not_found` → `not_attackable` → `out_of_range` → `target_dead` |

- **`combat.target`**: payload (`entityId` celé číslo ≥ 0 nebo `null`). `null` → jen kontrola 1,
  odebere `Target` a ukončí běžící auto-útok (`auto_attack_stopped`, důvod `command`), viz
  rozhodnutí níže. Jinak kontroly 1, 3, 4 a 6 (mrtvý cíl i vlastní frakci lze vybrat, mrtvý aktér
  ne) → `Target`. Výběr nemá události.
- **`combat.attack`**: payload (`entityId` celé číslo ≥ 0, `seq` volitelně uint32), pak
  `startAutoAttack(actor, entityId, { seq })`.

### `startAutoAttack`

Kontroly 1, 3–7. Úspěch → `Target { entity: target }`; stejný cíl, na který už útočí → žádná
událost (při novém `seq` se uloží `seq` a vynuluje `goal`/`repathAtMs`, aby se přiblížení
přeplánovalo s novým `seq`); jinak nový `AutoAttack { target, seq: seq ?? 0, repathAtMs: 0,
goal: null }` a událost `combat.auto_attack_started` (i při přepnutí cíle, bez `stopped` mezi tím).

### `stopAutoAttack`

Odebere `AutoAttack`; má-li entita `MovePath.by === 'combat'`, zavolá `stopMoving(…, 'halted')`;
emituje `combat.auto_attack_stopped { entity, target, reason }`.

## Odběr událostí (rušení auto-útoku)

| Událost                   | Podmínka                                                   | Akce                                                   |
| ------------------------- | ---------------------------------------------------------- | ------------------------------------------------------ |
| `movement.started`        | entita má `AutoAttack` a její `MovePath.by !== 'combat'`   | `stopAutoAttack(…, 'command')` (vlastní `move_to`, AI) |
| `movement.stop_requested` | každý přijatý příkaz `movement.stop` (i když entita nešla) | `stopAutoAttack(…, 'command')`                         |
| `vitals.died`             | auto-útok mrtvé entity; každý auto-útok na ni (vzestupně)  | `attacker_died`; `target_died`                         |
| `entity.destroyed`        | auto-útoky na zničenou entitu; `Target` na ni              | `target_lost`; `Target` se tiše odebere                |

## Systém `combat.update`

| Systém          | Fáze     | Pořadí | Co dělá                                                                                    |
| --------------- | -------- | ------ | ------------------------------------------------------------------------------------------ |
| `combat.update` | `update` | 10     | Po `movement.advance`: pro každý `AutoAttack` vzestupně ověří cíl, přiblíží se nebo udeří. |

Pro každého útočníka (komponenty se čtou znovu, předchozí úder mohl auto-útok ukončit):

1. Útočník mrtvý → `attacker_died`. Cíl zmizel, nemá `Health`, je v jiné zóně, útočníkovi chybí
   `Position`/`InZone`/`CombatStats`, nebo je cíl dál než `R.max_target_distance_m` →
   `target_lost`; cíl mrtvý → `target_died`.
2. `reach = attackRange + R.range_tolerance_m`; `d ≤ reach` → běžící cesta se zastaví
   (`stopMoving('halted')`), heading se natočí k cíli (`atan2(dx, dz)`, jen při `d > 0`, nový
   objekt `Position`), a je-li `now ≥ SwingTimer.readyAtMs` (chybí = připraveno) → **úder**.
3. Mimo dosah → přiblížení. Neběží-li cesta `combat` (první plán, po příchodu, po zastavení) →
   plánuje se hned, kromě čekání po `busy` (`goal = null` a `now < repathAtMs`). Běžící cesta
   `combat` se přeplánuje nejdřív v `repathAtMs` a jen když se cíl vzdálil od `goal` o víc než
   `R.repath_min_shift_m`. `goal` = pozice cíle posunutá k útočníkovi o
   `max(0, attackRange − R.approach_margin_m)`; `planMove(ctx, útočník, goal, { seq, by: 'combat',
maxPathLengthM: R.max_chase_path_m })`. Úspěch → `repathAtMs = now + R.repath_interval_ms`,
   uloží `goal`; `busy` → `repathAtMs` totéž a `goal = null` (zkusí znovu); jiná chyba →
   `target_lost`.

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

| Událost (`SimEvents`)        | Payload                                 | Kdo ji emituje         | Kdo poslouchá                                                            |
| ---------------------------- | --------------------------------------- | ---------------------- | ------------------------------------------------------------------------ |
| `combat.auto_attack_started` | `{ entity, target }`                    | `startAutoAttack`      | server (`auto_attack` vlastníkovi)                                       |
| `combat.auto_attack_stopped` | `{ entity, target, reason }`            | `stopAutoAttack`       | server (`auto_attack {target: null, reason}`), `ai` (při dalším myšlení) |
| `combat.attack_resolved`     | `{ src, dst, dmg, crit, miss, killed }` | systém `combat.update` | server (dávka `combat_events`, metriky)                                  |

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

`resolveAttack`: `packages/shared/src/formulas.test.ts` (minutí, kritický zásah, meze rozptylu,
`min_damage`, `pdef` 0, čistota).

Invariant pro `tools/sim-runner` (W5): žádný `AutoAttack` u mrtvého útočníka.
