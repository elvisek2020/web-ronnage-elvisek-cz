# Modul `vitals`

Kód: `packages/sim/src/modules/vitals/`. Rozhodnutí: [ADR 0009](../adr/0009-mobs-combat-death.md),
specifikace: [M3 §5.3](../milestones/M3.md); M4 (staty z úrovně): [ADR 0010](../adr/0010-progression-stats.md),
[M4 §5.2](../milestones/M4.md).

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
  `balance.xp_curve` (`max_level`), `balance.stats`, `balance.combat` (`crit_chance`).
- `@ronnage/shared`: `clampLevel`, `derivePlayerStats` (jediný zdroj hráčských statů, M4).

## Veřejné rozhraní (`index.ts`)

| Export                                                                         | Popis                                                                                    |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `vitalsModule`                                                                 | Definice modulu pro `modules/registry.ts`.                                               |
| `Health`, `Mana`, `Dead`, `CombatStats`, `Faction`, `CombatClock`, `FactionId` | Komponenty (viz níže); `spawn` je zapisuje mobům při vytvoření entity.                   |
| `applyDamage(ctx, target, amount, source)`                                     | Sníží HP, vrací `{ hp, died }`. Viz níže.                                                |
| `healFull(ctx, entity)`                                                        | Živé entitě nastaví HP (a MP) na maximum, bez události (AI při resetu po leashi).        |
| `markInCombat(ctx, entity)`                                                    | `CombatClock.lastMs = now` (jen entity s `Health`); volá ho `combat` i při minutí.       |
| `isAlive(world, entity)`                                                       | Existuje, má `Health` a nemá `Dead`.                                                     |
| `isInCombat({world, clock, content}, entity)`                                  | Zásah (daný či přijatý) před méně než `regen.out_of_combat_s`; server: odchod z boje.    |
| `hpPercent(hp, maxHp)`                                                         | Procenta HP pro stav: `ceil(hp / maxHp · 100)`, živý 1..100, mrtvý 0 (server, `hpPct`).  |
| `applyStats(ctx, entity, stats, refill)`, `StatsUpdate`                        | M4: zapíše nová max. HP/MP a `CombatStats` (volá `progression` při level-upu). Viz níže. |
| `VITALS_COMMANDS`, `VITALS_ERRORS`, `RespawnPayload`, `VitalsError`            | Příkaz `vitals.respawn` a jeho kódy chyb.                                                |

## Komponenty

| Komponenta (`defineComponent`)  | Pole                                                     | Popis                                                                                                                                                                |
| ------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vitals.health`                 | `hp`, `maxHp`                                            | Celé HP v `0..maxHp`; 0 jen spolu s `Dead`.                                                                                                                          |
| `vitals.mana`                   | `mp`, `maxMp`                                            | Mana (v M3 jen hráči, utrácet ji budou skilly v M4).                                                                                                                 |
| `vitals.dead`                   | `atMs`, `killer`                                         | Entita je mrtvá: čas smrti a entita, která zasadila poslední ránu (už nemusí existovat).                                                                             |
| `vitals.combat_stats`           | `patk`, `pdef`, `atkSpeed`, `attackRange`, `critChance?` | Bojová čísla pro `combat`. Hráčům je píše `vitals` z `derivePlayerStats` (M4, včetně `critChance`), mobům `spawn` ze `stats` (bez `critChance` = hodnota z balancu). |
| `vitals.faction`                | `id: 'player' \| 'monster'`                              | Strana; `combat` dovolí útok jen mezi různými frakcemi (žádné PvP v M3).                                                                                             |
| `vitals.combat_clock`           | `lastMs`                                                 | Kdy entita naposledy dala nebo dostala ránu (i minutí); řídí regeneraci. Na startu `-Infinity`.                                                                      |
| `vitals.regen_carry` (privátní) | `hp`, `mp`                                               | Zlomky regenerovaných bodů, které se ještě nepřičetly (HP/MP jsou celá čísla).                                                                                       |

Vše se zapisuje vždy novým objektem přes `world.add`. Při smrti modul nastaví `movement.immobile`
(`by: 'vitals'`) a při respawnu ho odebere.

## Odběr událostí

`presence.player_entered` (třída z `classId` události = `Player.classId`):
`level = clampLevel(progress?.level ?? 1, balance.xp_curve.max_level)`, `d =
derivePlayerStats(třída, level, balance)` (M4); `maxHp = d.maxHp`, `maxMp = d.maxMp`;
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

| Systém         | Fáze          | Pořadí | Co dělá                                                                                               |
| -------------- | ------------- | ------ | ----------------------------------------------------------------------------------------------------- |
| `vitals.regen` | `post_update` | −10    | Regenerace živých entit mimo boj (`now − CombatClock.lastMs ≥ out_of_combat_s · 1000`), bez událostí. |

Regenerace: pro entity s `Health` a `CombatClock` vzestupně, mrtvé se přeskočí. Sazba HP =
`mob_hp_pct_per_s` pro `Faction monster`, jinak `player_hp_pct_per_s`; MP (jen ne-monstra
s `Mana`) `player_mp_pct_per_s`. `carry += sazba · max · tickMs / 1000`, přičte se
`floor(carry)` bodů (nejvýš do maxima), zlomek zůstává v `RegenCarry`. Při dosažení maxima se
zlomek nuluje; když nic nechybí, `RegenCarry` se odebere.

## Data a balanc

- `content/classes/*.yaml`: `attributes`, `base_hp`, `base_mp`, `hp_per_level`, `mp_per_level`,
  blok `combat { patk, pdef, matk, mdef, atk_speed, attack_range }` a `growth` (vzorec
  `derivePlayerStats` v `packages/shared/src/formulas.ts`, faktory v `balance.stats`).
- `content/balance.yaml`, sekce `regen`: `out_of_combat_s`, `player_hp_pct_per_s`,
  `player_mp_pct_per_s`, `mob_hp_pct_per_s`.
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
bez něj (ořez na nižší maxima), mrtvá entita zůstává na 0, entita bez `Health` se nemění.

Invarianty pro `tools/sim-runner` (W5): `Health.hp` celé číslo v `0..maxHp`, `Dead ⇔ hp == 0`.
