# Modul `ai`

Kód: `packages/sim/src/modules/ai/`. Rozhodnutí: [ADR 0009](../adr/0009-mobs-combat-death.md),
specifikace: [M3 §5.6](../milestones/M3.md), běh hráčů (M4.5): [ADR 0016](../adr/0016-running.md),
[M4.5 §6.4](../milestones/M4.5.md).

## Účel

Chování mobů: procházky kolem domova, aggro agresivních mobů na blízké hráče, oplácení útoku
(pasivní i agresivní), leash (mob, který se příliš vzdálí od domova, boj vzdá, uzdraví se a vrátí
se) a návrat do klidu. Mob chodí přes `planMove` z `movement` a bojuje přes `startAutoAttack`
z `combat`; vlastní pohyb ani údery nepočítá. Neřeší tabulku ohrožení, pomoc mezi moby ani LOS
(jen vzdálenost, viz M3 §13).

## Závislosti

- `dependsOn`: `['spatial', 'movement', 'vitals', 'combat', 'spawn']` (vše jen přes `index.ts`:
  `Position`, `InZone`; `planMove`, `stopMoving`, `isMoving`, `MovePath`; `isAlive`, `healFull`,
  `Faction`; `startAutoAttack`, `stopAutoAttack`, `autoAttackTargetOf`; `mobTemplateOf`
  a událost `spawn.mob_spawned`).
- Obsah (`contentSchemas`): `mobs` (`ai {type, aggro_range, leash_range}`, `stats.move_speed`),
  `balance.ai`.

## Veřejné rozhraní (`index.ts`)

| Export                | Popis                                                                         |
| --------------------- | ----------------------------------------------------------------------------- |
| `aiModule`            | Definice modulu pro `modules/registry.ts`.                                    |
| `Brain`, `BrainState` | Komponenta `ai.brain` (mimo modul jen ke čtení) a typ stavu.                  |
| `AI_THINK_SECTION`    | Sekce profileru `ai.think` (server: histogram `ronnage_ai_tick_duration_ms`). |

## Komponenty

| Komponenta (`defineComponent`) | Pole                                                                                                  | Popis                                                                                                          |
| ------------------------------ | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `ai.brain`                     | `state: 'idle' \| 'engaged' \| 'returning'`, `homeX`, `homeZ`, `nextThinkMs`, `nextWanderMs`, `enemy` | Mozek moba. Domov = bod spawnu. `nextThinkMs` je rozložené náhodně, aby moby nemyslely všechny v jednom ticku. |

## Příkazy

Žádné.

## Události

Modul žádné vlastní události nemá; jeho účinky jsou vidět v událostech jiných modulů
(`movement.started/stopped` s `MovePath.by = 'ai'`, `combat.auto_attack_started/stopped` s důvodem
`leash`).

## Odběry (`subscribe`)

- `spawn.mob_spawned` → `Brain { state: 'idle', home = bod spawnu, nextThinkMs = now +
rng.int(0, think_interval_ms − 1), nextWanderMs = now + rng.float(min, max)·1000, enemy: null }`.
- `vitals.damaged` moba ve stavu `idle` (živý, zásah ho nezabil) od živého zdroje →
  `startAutoAttack(mob, zdroj)`; při úspěchu zastaví procházku (`stopMoving` jen u cesty `by 'ai'`),
  stav `engaged`, `enemy = zdroj`. Ve stavu `returning` se zásahy ignorují.
- Smrt moba nebo konec jeho auto-útoku se řeší při nejbližším přemýšlení (kontrola stavu).

## Systémy

| Systém     | Fáze         | Pořadí | Co dělá                                                                                                                                                                                       |
| ---------- | ------------ | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ai.think` | `pre_update` | 10     | Celý běh v `profiled(ctx, AI_THINK_SECTION, …)`. Moby s `Brain` vzestupně; mrtvé a ty s `now < nextThinkMs` přeskočí, jinak `nextThinkMs = now + think_interval_ms` a rozhodnutí podle stavu. |

Rozhodnutí podle stavu:

- **`engaged`**: vzdálenost od domova > `leash_range` → `stopAutoAttack('leash')`, `healFull`,
  cesta domů (`planMove` s `by 'ai'`, `maxPathLengthM = 2·leash_range + 10`), stav `returning`,
  `enemy = null`. Jinak když mob už neútočí (nepřítel umřel, ztratil se) → cesta domů, `returning`.
- **`returning`**: dokud jde, nic. Stojí-li do 1 m od domova → `healFull`, stav `idle`, nová pauza
  před procházkou. Jinak (cesta selhala) nové naplánování cesty domů – nikdy teleport.
- **`idle`**: agresivní mob hledá nejbližšího živého hráče (`Faction player`) ve stejné zóně do
  `aggro_range` (shoda vzdáleností → nižší id); úspěšný `startAutoAttack` → zastaví procházku,
  `engaged`. Jinak když `now ≥ nextWanderMs` a mob nejde: cíl = domov + náhodný posun (`r =
wander_radius_m·√rng.next()`, `a = rng.float(0, 2π)`), `planMove` s `by 'ai'`, rychlostí
  `move_speed·wander_speed_factor` a `maxPathLengthM = 3·wander_radius_m` (selhání se ignoruje);
  nová pauza `rng.float(min, max)` s.

Konstanty modulu (`constants.ts`, dané specifikací, ne balancem): dosažení domova 1 m, rezerva
cesty domů 10 m, délka procházky nejvýš 3 poloměry.

## Data a balanc

- `content/mobs/*.yaml`: `ai.type` (`passive` / `aggressive`), `ai.aggro_range`, `ai.leash_range`
  (≥ `aggro_range`), `stats.move_speed`.
- `balance.ai`: `think_interval_ms` (500), `wander_radius_m` (6), `wander_pause_s {4, 10}`,
  `wander_speed_factor` (0,4).
- Regenerace HP mimo boj je ve `vitals` (`balance.regen.mob_hp_pct_per_s`).

## Testy

`ai/ai.test.ts` – křížové scénáře se skutečnými moduly spatial, presence, movement, vitals, combat,
spawn a ai (seed 42, otevřená testovací zóna, `createTestMob` / `createTestClass`):

- Brain po spawnu (domov, rozložené časy) a měření přes sekci profileru `ai.think`;
- **aggro vlka** (hráč 5 m → `engaged` do jednoho intervalu, údery dopadají), hráč mimo dosah,
  nejbližší hráč;
- **pasivní mob** ignoruje hráče, ale oplatí zásah;
- **leash** (hráč mob vyláká za `leash_range` → `auto_attack_stopped leash`, plné HP, návrat,
  `idle` do 1 m od domova);
- **zabití a respawn** (`spawn.mob_killed` s vrahem, mrtvola po `corpse_s`, nový mob s novým id
  po `respawn_s`);
- **smrt hráče** (silný mob zabije hráče, vrátí se domů, mrtvého hráče neaggruje, `vitals.respawn`
  → město s plným HP);
- **procházky** zůstávají v `wander_radius_m` a mají zpomalenou rychlost;
- **determinismus** (dva běhy, stejný log událostí);
- **běžící hráči (M4.5, s modulem `locomotion`)**: odemčený běžící hráč (7 m/s) uteče vlkovi
  s rychlostí 6 m/s dřív, než vlk poprvé sekne (celý útěk nezamčený, `auto_attack_stopped leash`,
  vlk se vrátí domů s plnými HP); kontrola: stejný útěk chůzí vlk dožene a sekne; hráč zasažený
  mobem je zamčený a jde 5 m/s, mob s rychlostí 5,5 m/s ho dožene a seká dál.

## Běh hráčů (M4.5)

AI se kvůli běhu nemění: aggro, pronásledování (`startAutoAttack` z `combat`) i leash počítají se
vzdáleností, ne s rychlostí. Procházky mobů mají explicitní rychlost (`planMove` se `speed`), jsou
tedy `fixedSpeed` a násobič rychlosti je nemění; cesty domů a pronásledování mobů žádný násobič
nemají (moby nemají komponentu `Run`).

Scénářový test odhalil skutečný problém v pronásledování (`combat`, ne `ai`): mob mířil na
odstupový bod za starou pozicí hráče, který šel rovně pryč, docházel do něj, ztrácel tick
příchodu a na dosah se nedostal nikdy, ať byl jakkoli rychlý (zastavil se 2,1–2,5 m za hráčem
při dosahu 2 m). Od M4.5 útočník míří na bod na cestě cíle, kde cíl bude za jeden interval
přepočtu cesty (viz [combat](combat.md)). Rychlejší mob tedy hráče v boji (který jen chodí)
dožene, běžící hráč mimo boj uteče, jak předpokládá ADR 0016.

Známé omezení: agresivní mob u hráče, na kterého nedojde (jiná oblast mřížky), se v cyklu
aggro → `target_lost` → návrat opakuje; každý pokus je omezený rozpočty hledání cest (ADR 0008)
a intervalem přemýšlení.

## Řízení hráčů klávesami (M4.6)

AI se kvůli WASD nemění ([ADR 0022](../adr/0022-wasd-steering.md)): aggro i leash počítají se
vzdáleností, pronásledování dělá `combat`, který u řízeného hráče (bez `MovePath`) míří na bod
podle jeho rychlosti ze `steerVelocityOf` (viz [combat](combat.md)). Moby nikdy neřídí. Testy
v `ai.test.ts` (`steering players`): agresivní mob s 5,5 m/s udrží krok s hráčem, který řízením
utíká chůzí (5 m/s), a dál seká; odemčený běžec (řízení + `set_run`, 7 m/s) uteče vlkovi s 6 m/s
bez jediného zásahu, vlk se za `leash_range` vzdá, vyléčí a vrátí domů; kontrola: stejný útěk
chůzí vlk s 6 m/s dožene.
