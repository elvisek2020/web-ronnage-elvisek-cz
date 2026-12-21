# Modul `progression`

Kód: `packages/sim/src/modules/progression/`. Rozhodnutí:
[ADR 0010](../adr/0010-progression-stats.md), specifikace: [M4 §5.3](../milestones/M4.md).

## Účel

Úroveň, zkušenosti (XP), body dovedností (SP) a karta postavy hráčů. Za zabitého moba dostane
zabiják XP/SP podle rozdílu úrovní, při level-upu se přepočítají odvozené staty a doplní HP/MP.
Neřeší skupiny a dělení XP, utrácení SP, vybavení ani škálování mobů s úrovní (vše později).

## Závislosti

- `dependsOn`: `['presence', 'vitals', 'spawn']` – `Player` a `presence.player_entered`
  (presence), `applyStats` a `vitals.died` (vitals), `spawn.mob_killed` (spawn). Vše jen přes
  `index.ts` těch modulů. Pořadí registru: `progression` je poslední, takže v
  `presence.player_entered` už `vitals` zapsal `Health`/`Mana`/`CombatStats`.
- Obsah (`contentSchemas`): `classes` (atributy, růst), `mobs` (`level`), `balance.xp_curve`
  (`max_level`), `balance.progression`, `balance.stats`, `balance.combat` (`crit_chance`).
- `@ronnage/shared`: `clampLevel`, `xpRequired`, `killReward`, `addXp`, `derivePlayerStats`.

## Veřejné rozhraní (`index.ts`)

| Export                                       | Popis                                                                                         |
| -------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `progressionModule`, `PROGRESSION_MODULE_ID` | Definice modulu pro `modules/registry.ts`.                                                    |
| `Level`, `Experience`, `StatSheet`           | Komponenty (viz níže); server je čte pro projekci a ukládání.                                 |
| `grantXp(ctx, entity, xp, sp, source)`       | Přidá XP/SP (level-up, strop, události), vrací `{ level, xp, sp, gained }` nebo `null`.       |
| `progressOf(world, content, entity)`         | `{ level, xp, xpToNext, sp }` nebo `undefined` (bez `Level`/`Experience`); zpráva `progress`. |
| `statSheetOf(world, entity)`                 | `StatSheet` nebo `undefined`; zpráva `stats`.                                                 |
| `GrantResult`, `ProgressSnapshot`            | Typy výsledků.                                                                                |

## Komponenty

| Komponenta (`defineComponent`) | Pole                  | Popis                                                                                 |
| ------------------------------ | --------------------- | ------------------------------------------------------------------------------------- |
| `progression.level`            | `level`               | Úroveň `1..max_level` (jen hráči).                                                    |
| `progression.experience`       | `xp`, `sp`            | `xp` = postup uvnitř úrovně (`0 ≤ xp < xpToNext`, na stropu 0), `sp` = nasbírané SP.  |
| `progression.stat_sheet`       | `attributes`, `stats` | Atributy povolání a `DerivedStats` aktuální úrovně (přepočet při spawnu a level-upu). |

Vše se zapisuje vždy novým objektem přes `world.add`.

## Příkazy

Žádné (v M4 nemá klient do progrese co poslat).

## Odběr událostí

`R = balance.progression`, `max = balance.xp_curve.max_level`.

- **`presence.player_entered`**: `level = clampLevel(progress?.level ?? 1, max)`;
  `xp = clamp(floor(progress.xp), 0, max(0, xpRequired(level) − 1))` (na stropu 0);
  `sp = max(0, floor(progress.sp))`. Přidá `Level`, `Experience` a `StatSheet { attributes,
stats: derivePlayerStats(třída, level, balance) }`. Bez událostí. Změněná tabulka XP tedy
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
4. Při `a.gained > 0`: `Level { a.level }`, `d = derivePlayerStats(…)`, nový `StatSheet`,
   `applyStats(ctx, entity, d, true)` (doplní HP/MP, mrtvý zůstává na 0), emituje
   `progression.leveled_up { entity, level: a.level, previousLevel }` – jednou i za více úrovní.
5. Pak, je-li `xp > 0` nebo `sp > 0`, emituje `progression.xp_gained { entity, xp, sp, source,
level: a.level, totalXpInLevel: a.xp }`.
6. Vrací `{ level, xp, sp, gained }`.

## Události

| Událost (`SimEvents`)    | Payload                                             | Kdo ji emituje | Kdo poslouchá                            |
| ------------------------ | --------------------------------------------------- | -------------- | ---------------------------------------- |
| `progression.leveled_up` | `{ entity, level, previousLevel }`                  | `grantXp`      | server (`level_up` vlastníkovi, metrika) |
| `progression.xp_gained`  | `{ entity, xp, sp, source, level, totalXpInLevel }` | `grantXp`      | server (`xp_gain` vlastníkovi, metrika)  |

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
úrovně, ne pod 0).

Invarianty pro `tools/sim-runner` (W4): `1 ≤ level ≤ max_level`, `0 ≤ xp < xpToNext` (na stropu
0), `sp ≥ 0`.
