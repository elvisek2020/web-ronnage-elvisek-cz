# Modul `spawn`

Kód: `packages/sim/src/modules/spawn/`. Rozhodnutí: [ADR 0009](../adr/0009-mobs-combat-death.md),
specifikace: [M3 §5.5](../milestones/M3.md).

## Účel

Moby zóny: počáteční zalidnění (`spawn.populate`), evidence smrti (`spawn.mob_killed` s vrahem
a odměnami pro M4), odklizení mrtvoly po `corpse_s` a respawn nového moba po `respawn_s`. Moby se
nikdy neukládají. Neřeší chování mobů (to je `ai`), boj (`combat`) ani loot (M5).

## Závislosti

- `dependsOn`: `['spatial', 'movement', 'vitals']` (`Position`, `InZone`, navigační mřížka
  a `nearestWalkable` ze `spatial`; `MoveSpeed` z `movement`; `Health`, `CombatStats`, `Faction`,
  `CombatClock` a událost `vitals.died` z `vitals`; vše jen přes `index.ts`).
- Obsah (`contentSchemas`): `mobs`, `zones` (pole `spawns`), `balance.spawn`; za běhu čte i
  `maps[zone.map].areas` (obdélníky `mob_area`).

## Veřejné rozhraní (`index.ts`)

| Export                                  | Popis                                                                  |
| --------------------------------------- | ---------------------------------------------------------------------- |
| `spawnModule`                           | Definice modulu pro `modules/registry.ts`.                             |
| `Mob`                                   | Komponenta `spawn.mob` (mimo modul jen ke čtení).                      |
| `mobTemplateOf(world, content, entity)` | Šablona moba z obsahu, nebo `undefined` pro ne-moby a neznámé šablony. |
| `mobCount(world)`                       | Počet entit mobů (živí i mrtvoly) – metriky a invarianty.              |
| `SPAWN_COMMANDS`, `SPAWN_ERRORS`        | Typ příkazu `spawn.populate` a kódy chyb.                              |
| `PopulatePayload`, `SpawnError`         | Typy payloadu a chyby.                                                 |

## Komponenty

| Komponenta (`defineComponent`) | Pole                                                           | Popis                                                                                   |
| ------------------------------ | -------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `spawn.mob`                    | `templateId: string`, `slot: number`, `homeX`, `homeZ: number` | Entita je mob. `slot` = index spawn slotu, `homeX/homeZ` = bod spawnu (domov pro `ai`). |

Další komponenty nového moba (zapisuje je `spawn` při vytvoření, vlastní je jiné moduly):
`Position`, `InZone`, `Health {hp = maxHp = stats.hp}`, `CombatStats` (ze `stats`), `Faction
monster`, `CombatClock {lastMs: −∞}`, `MoveSpeed {mps: stats.move_speed}`.

Soukromý stav modulu je v `WeakMap<World, SpawnState>` (žádný stav sdílený mezi simulacemi):
zalidněné zóny a pole slotů `{ index, zoneId, mobId, area, entity, respawnAtMs, corpses }`.

## Příkazy

| Typ příkazu      | Payload      | Zdroj                                                                    | Chyby (`reason`)                                                    |
| ---------------- | ------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| `spawn.populate` | `{ zoneId }` | systémový příkaz (`actor: null`): `ZoneRoom.onCreate`, sim-runner, testy | `forbidden`, `invalid_payload`, `unknown_zone`, `already_populated` |

Pořadí kontrol: `actor !== null` → `forbidden`; payload (Zod, `zoneId` neprázdný řetězec) →
`invalid_payload`; neznámá zóna → `unknown_zone`; zóna už zalidněná → `already_populated`.
Pak vzniknou sloty v pořadí `spawns` zóny a v rámci položky podle `count` (`slot` = průběžný
index) a každý slot hned spawne moba. Odkaz na neznámého moba nebo neexistující `mob_area` je chyba
obsahu (content-build ji odmítne); simulace v tom případě vyhodí výjimku dřív, než cokoli změní.

### Spawn slotu

1. Oblast: obdélník `mob_area` z mapy zóny (`area`), nebo kruh `center` + `radius` (zóny bez mapy).
2. Až `balance.spawn.spawn_attempts` náhodných bodů přes `ctx.rng` (obdélník: `x = rng.float(x0,
x0 + width)`, `z = rng.float(z0, z0 + depth)`; kruh: `r = radius·√rng.next()`, `a =
rng.float(0, 2π)`); bere se první průchozí (`isWalkable`).
3. Jinak `nearestWalkable` ze středu oblasti s poloměrem `max(width, depth)` (kruh: `radius + 2`).
4. Ani to nenajde místo → slot zkusí spawn znovu za 5 s (`SPAWN_RETRY_MS`; jen pro rozbitý obsah).
5. `heading = rng.float(0, 2π)`, vznikne entita s komponentami výše a emituje se `spawn.mob_spawned`.

## Události

| Událost (`SimEvents`) | Payload                                        | Kdo ji emituje                             | Kdo poslouchá                                           |
| --------------------- | ---------------------------------------------- | ------------------------------------------ | ------------------------------------------------------- |
| `spawn.mob_spawned`   | `{ entity, templateId, slot, x, z, heading }`  | `spawn.populate`, `spawn.respawn`          | `ai` (Brain), `ZoneRoom` (projekce `state.mobs`)        |
| `spawn.mob_killed`    | `{ entity, templateId, killer, x, z, xp, sp }` | odběr `vitals.died`                        | M4 (XP/SP), M5 (loot), metriky                          |
| `spawn.mob_removed`   | `{ entity, templateId }`                       | `spawn.respawn` těsně před `destroyEntity` | `ZoneRoom` (smaže mob ze stavu); pak `entity.destroyed` |

## Odběry (`subscribe`)

- `vitals.died` moba → `spawn.mob_killed` (vrah, `xp`/`sp` ze šablony); slot: `entity = null`,
  mrtvola s `removeAtMs = now + corpse_s·1000`, `respawnAtMs = now + respawn_s·1000` (počítá se
  od smrti, ne od odklizení).
- `entity.destroyed` živého moba slotu (zničil ho někdo jiný než `spawn`) → slot se uvolní
  a respawne za `respawn_s`; zničená mrtvola se z evidence vyřadí.

## Systémy

| Systém          | Fáze         | Pořadí | Co dělá                                                                                                                                                                          |
| --------------- | ------------ | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `spawn.respawn` | `pre_update` | 0      | Sloty vzestupně: nejdřív odklidí mrtvoly, jejichž čas vypršel (`spawn.mob_removed` + `destroyEntity`), pak spawne sloty s `now ≥ respawnAtMs`. Obojí může nastat v jednom ticku. |

## Data a balanc

- Moby: `content/mobs/*.yaml` (`stats`, `ai`, `xp`, `sp`, `respawn_s`, `appearance`), spawny:
  `content/zones/*.yaml` (`spawns: [{ mob, count, area }]`), oblasti: vrstva `areas` mapy
  (`docs/maps.md`).
- `balance.spawn`: `corpse_s` (4 s), `spawn_attempts` (20).
- Nový mob = vždy nová entita s novým id (id se nerecyklují).

## Testy

- `spawn/spawn.test.ts` (seed 42, ruční mapa z `createTestMap` s oblastí a zdí): pořadí slotů
  a komponenty, body uvnitř oblasti a na průchozích buňkách (více seedů), determinismus, kruhová
  forma, pořadí přes více položek `spawns`, všechny chyby příkazu, nouzová nejbližší buňka,
  opakování bez průchozího místa, `mob_killed` s vrahem, odklizení přesně po `corpse_s`, respawn
  přesně po `respawn_s` s novým id, odklizení i respawn v jednom ticku, respawn po cizím zničení.
  Smrt se simuluje přímo událostí `vitals.died` (spawn boj nepotřebuje).
- Křížové scénáře se všemi moduly (zabití a respawn s vrahem) jsou v `ai/ai.test.ts`.
- Invarianty pro sim-runner: počet mobů ≤ počet slotů, moby jen na průchozích buňkách zóny.
