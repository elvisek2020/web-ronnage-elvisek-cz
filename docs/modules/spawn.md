# Modul `spawn`

Kód: `packages/sim/src/modules/spawn/`. Rozhodnutí: [ADR 0009](../adr/0009-mobs-combat-death.md),
specifikace: [M3 §5.5](../milestones/M3.md), vzácní moby [M5 §4.5](../milestones/M5.md).

## Účel

Moby zóny: počáteční zalidnění (`spawn.populate`), evidence smrti (`spawn.mob_killed` s vrahem
a odměnami pro M4), odklizení mrtvoly po `corpse_s` a respawn nového moba po `respawn_s`. Moby se
nikdy neukládají. M5: vzácní pojmenovaní moby (`rare` u spawnu zóny) nahrazují s malou šancí
základního moba slotu. Neřeší chování mobů (to je `ai`), boj (`combat`) ani loot (`loot`).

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
zalidněné zóny a pole slotů `{ index, zoneId, mobId, rare, templateId, area, entity, respawnAtMs,
corpses }` (M5: `rare = {mobId, chance} | null` ze spawnu zóny, `templateId` = šablona aktuálního
nebo posledního moba slotu).

## Příkazy

| Typ příkazu      | Payload      | Zdroj                                                                    | Chyby (`reason`)                                                    |
| ---------------- | ------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| `spawn.populate` | `{ zoneId }` | systémový příkaz (`actor: null`): `ZoneRoom.onCreate`, sim-runner, testy | `forbidden`, `invalid_payload`, `unknown_zone`, `already_populated` |

Pořadí kontrol: `actor !== null` → `forbidden`; payload (Zod, `zoneId` neprázdný řetězec) →
`invalid_payload`; neznámá zóna → `unknown_zone`; zóna už zalidněná → `already_populated`.
Pak vzniknou sloty v pořadí `spawns` zóny a v rámci položky podle `count` (`slot` = průběžný
index) a každý slot hned spawne moba. Odkaz na neznámého moba (i v `rare`) nebo neexistující
`mob_area` je chyba obsahu (content-build ji odmítne); simulace v tom případě vyhodí výjimku dřív,
než cokoli změní.

### Spawn slotu

0. M5: šablona – slot s `rare` táhne při každém pokusu o (re)spawn jedno číslo ze sdíleného proudu
   (`rng.chance(rare.chance)`) a při zásahu vezme `rare.mobId`, jinak `mobId`. Sloty bez `rare`
   netáhnou nic, takže obsah bez vzácných spawnů má beze změny stejný proud náhody.
1. Oblast: obdélník `mob_area` z mapy zóny (`area`), nebo kruh `center` + `radius`. Vzácný mob s `rare.lair` má vlastní kruh
   (viz „Doupata“).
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

`templateId` je vždy šablona konkrétního moba (u vzácného moba jeho vlastní, M5); server podle
`rank: rare` počítá `ronnage_rare_spawns_total` ze `spawn.mob_spawned`.

## Odběry (`subscribe`)

- `vitals.died` moba → `spawn.mob_killed` (vrah, `xp`/`sp` ze šablony); slot: `entity = null`,
  mrtvola s `removeAtMs = now + corpse_s·1000`, `respawnAtMs = now + respawn_s·1000` (počítá se
  od smrti, ne od odklizení; `respawn_s` mrtvého moba, u vzácného tedy jeho vlastní).
- `entity.destroyed` živého moba slotu (zničil ho někdo jiný než `spawn`) → slot se uvolní
  a respawne za `respawn_s` zničeného moba (`templateId` slotu); zničená mrtvola se z evidence
  vyřadí.

## Systémy

| Systém          | Fáze         | Pořadí | Co dělá                                                                                                                                                                          |
| --------------- | ------------ | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `spawn.respawn` | `pre_update` | 0      | Sloty vzestupně: nejdřív odklidí mrtvoly, jejichž čas vypršel (`spawn.mob_removed` + `destroyEntity`), pak spawne sloty s `now ≥ respawnAtMs`. Obojí může nastat v jednom ticku. |

## Data a balanc

- Moby: `content/mobs/*.yaml` (`stats`, `ai`, `xp`, `sp`, `respawn_s`, `appearance`, M5 `rank`
  a `drop_table`), spawny: `content/zones/*.yaml` (`spawns: [{ mob, count, area, rare? }]`, M5
  `rare: { mob, chance }`; content-build vyžaduje `rank: rare` u vzácného a `normal` u základního
  moba), oblasti: vrstva `areas` mapy (`docs/maps.md`).
- M5 obsah: Stará mechovka (`mob.mossback_matriarch`, Medová louka, 6 %), Šedotesák
  (`mob.greyfang_elder`, vlci v Kotlině, 5 %), Pramatka snovaček (`mob.silkmother`, okraj Kotliny,
  5 %).
- `balance.spawn`: `corpse_s` (4 s), `spawn_attempts` (20).
- Nový mob = vždy nová entita s novým id (id se nerecyklují).

## Testy

- `spawn/spawn.test.ts` (seed 42, ruční mapa z `createTestMap` s oblastí a zdí): pořadí slotů
  a komponenty, body uvnitř oblasti a na průchozích buňkách (více seedů), determinismus, kruhová
  forma, pořadí přes více položek `spawns`, všechny chyby příkazu, nouzová nejbližší buňka,
  opakování bez průchozího místa, `mob_killed` s vrahem, odklizení přesně po `corpse_s`, respawn
  přesně po `respawn_s` s novým id, odklizení i respawn v jednom ticku, respawn po cizím zničení.
  Smrt se simuluje přímo událostí `vitals.died` (spawn boj nepotřebuje). M5: vzácné spawny
  (šance 1 a 0, deterministický hod pro seed, slot bez `rare` netáhne náhodu navíc, respawn
  a `mob_removed` podle šablony vzácného moba, neznámý vzácný mob).
- Křížové scénáře se všemi moduly (zabití a respawn s vrahem) jsou v `ai/ai.test.ts`.
- Invarianty pro sim-runner: počet mobů ≤ počet slotů, moby jen na průchozích buňkách zóny.

## M7 (ADR 0031)

`spawnSlot` píše mobům do `CombatStats` také `matk` a `mdef` ze `stats` šablony (dovednosti).
Šablona má nově `skills` (čte `ai` a `skills`), `ai.pack_call` a `ai.flee` (čte `ai`); `spawn`
je jen předává přes `mobTemplateOf`. Kredit za zabití dovedností nebo tikem dot jde stejnou
cestou (`vitals.died.killer` = sesilatel → `spawn.mob_killed`).

## M5.1 (ADR 0033, [M5.1 §6.2](../milestones/M5.1.md))

- **`spawnMobAt(ctx, {templateId, zoneId, x, z, heading?})`**: jeden mob mimo spawn sloty (útočníci
  invaze, modul `events`). Stejné komponenty jako mob slotu (společná `createMobEntity` v
  `slots.ts`), `Mob.slot` = `LOOSE_SLOT` (-1), domov = bod objevení; bod se přichytí na nejbližší
  průchozí buňku do `balance.movement.snap_radius_m` (žádná → `null`). Pak `spawn.mob_spawned`
  se `slot: -1`. Sám nebere nic ze sdíleného `ctx.rng` (Brain z `ai` ano, jako u každého moba).
  Neznámá šablona → výjimka (rozbitý obsah).
- **Volné mrtvoly:** smrt moba bez slotu přidá jeho mrtvolu do `SpawnState.looseCorpses`
  (`removeAtMs = smrt + corpse_s`); `spawn.respawn` je po smyčce slotů odstraní
  (`spawn.mob_removed` + destroy). Takový mob se nikdy neobnovuje. `entity.destroyed` ho ze
  seznamu vyřadí.
- **`removeMob(ctx, entity)`**: odstraní živého i mrtvého moba hned (`spawn.mob_removed`, pak
  `world.destroyEntity`); slot se obnoví jako po každém zničení, volná mrtvola se zapomene. Pro
  nemoby `false`.
- Chování slotů, pořadí a proudy náhody se nemění (stávající testy beze změny); sim-runner
  `mob_count_bounded` počítá jen moby slotů.
- Testy: `spawn.test.ts` (`spawnMobAt and removeMob (M5.1)`).

## M6.2 ([M6.2 §7.3, §8](../milestones/M6.2.md))

- Modul se nemění. Zóna `zone.greenhollow` má po M6.2 kolem 325 živých mobů (29 původních + asi
  296 v nových regionech, rozmístění W1 v `content/zones/greenhollow.yaml`), všichni vznikají při
  `spawn.populate` (líné vytváření po oblastech zamítnuto, šetří uspávání v `ai`).
- Nové šablony (`content/mobs/*.yaml`): 29 běžných a 9 vzácných nebo bosů s id podle M6.2 §8,
  modely `snake`, `frog`, `wasp`, `stag`, `deer`, `fox`, `bull` a stávající; vzácní (`rank: rare`)
  se objevují přes `ZoneSpawn.rare`, minibos `stoneback_colossus` je samostatný spawn s `count: 1`
  a `respawn_s: 600`.

## M4.13 ([M4.13 §3](../milestones/M4.13.md))

- Kód modulu se nemění. `zone.greenhollow` má 565 mobů (dřív 325, strop 600 hlídá `content:check`):
  přibylo 89 kruhových spawnů (`center` + `radius`, `docs/maps.md`) a 11 mírumilovných šablon na
  stávajících modelech. V úžlabině `brook_frog`, `pasture_piglet`, `linden_roe`, `hedge_fox`
  a `linden_buck` (úrovně 1–4), v regionech `shore_doe`, `mist_croaker`, `dusk_doe`,
  `alder_nibbler`, `barrow_vole` a `cinder_beetle` (úrovně 9–17).
- Nové spawny jsou v seznamu zóny **na konci**, takže sloty 0–324 mají stejný index jako dřív.
- Pravidla kruhů (dosažitelnost, podíl průchozí plochy, odstupy od osad, kamenů a bodů oživení)
  hlídá `checkWorldRules` v `tools/content-build/src/maps/world-checks.ts`.
- Testy nad skutečným obsahem: `tools/sim-runner/src/density.test.ts` (hustota, moby uvnitř kruhů
  a na dosažitelných buňkách, bez hráčů spí aspoň 95 % mobů) a `beginner.test.ts` (postava stejné
  úrovně bez výbavy a dovedností porazí nové moby úrovní 1–3 s aspoň polovinou HP a srnce
  úrovně 4 přežije).

## M4.18 ([M4.18 §3, §4](../milestones/M4.18.md), ADR 0071)

- **`callRare(ctx, victim, templateId, ground)`**: slot právě zabitého moba přivede příště tuto šablonu, `balance.spawn.rare_arrival_s` po
  ráně. Má-li půda (`ground` = položky `zone.spawns`) vlastního silného moba (`isStrongMob`), přijde jen do slotu, který ho má jako `rare`,
  a nikdy, dokud tam silný mob žije: Popelavý vládce tak nestojí vedle předáka. Vrací `false` i tehdy, když takový mob v zóně žije nebo
  je na cestě (`isRareComing`). Los při oživení proběhne tak jako tak, takže se proud náhody
  neposune. Volá ho jen `quests` (vzácný lov).
- **`livingMobOf(world, zoneId, templateId)`** a **`spawnIndexOf(world, entity)`** (položka `zone.spawns`, ze které mob je).
- `mob.hazard_proof` → komponenta `GroundProof` z `movement`: tvor chodí po té zemi rovně.
- Greenhollow má 1 198 mobů (dřív 645), limit `MAX_ZONE_MOBS` je 1 200. Nové spawny jsou na konci `zone.spawns`; skupina = víc
  spawnů ve stejném kruhu.

## R2.2 ([R2 §14.2](../milestones/R2.md)): tábory Popelářů

- Dvacet Popelářů stojí **v řádcích dvaceti škvárových brouků** `zone.spawns`: řádek se dvěma brouky jsou dva řádky po jednom člověku. Počet losů
  zůstal, takže všichni ostatní tvorové zóny mají pro dané semínko stejná místa. **1 488 zůstává 1 488.** Kdo by řádky smazal uprostřed a přidal na konec,
  posune všechny za nimi.
- **Dvojice = dva řádky se stejným středem a poloměrem 1 m.** S `ai.wander_m` 1,5 jsou ti dva od sebe nejvýš 5 m a od další dvojice aspoň 7 m, volání skupiny
  (`pack_call.band: ash_people`) dosáhne 6 m. Opatrný hráč tedy potká vždy dva.
- `respawn_s` je 60 s (jinde v pustině 35): runový mág bojuje s Popelmistrem a zvoníkem i 66 s a první z nich se nesmí vrátit dřív, než je po boji.
- Kanci u jezera (dřív (671, 611)) se posunuli na (653, 608): u oblouku stojí Ignác a mimo osadu musí být 30 m od dosahu každého útočníka.

## R2.4: stádo pod Černou Hláskou

Tři krunýři a čtyři tuři žili 6 m od hrany útesu, na jehož vrchol teď vede portál. Jejich dva řádky `zone.spawns` se na svém místě posunuly na (794, 629) (`SCATTER_THIN_CIRCLES`
s nimi). Počítá se i toulání 6 m kolem domova: blíž než 19 m k hraně žádný tvor nepřijde, takže ho shora nikdo nepostřílí (mág dosáhne 18,5 m) a sám nikomu nezabrání
zavolat strážce („mimo boj“). Hlídá `watch-top.test.ts` v map-gen.
Strážce (`mob.kept_flame`) není v žádném řádku: volá ho modul [encounters](encounters.md).

## R2.3: sloty, které čekají ([events.md](events.md#řetěz-r23))

`holdRespawns(world, sloty)` zastaví návrat právě těchto slotů (nahradí předchozí množinu, prázdná = nikdo nečeká). Kdo žije, zůstává; čas návratu běží dál, takže po
uvolnění přijdou všichni, kterým už uplynul. Netahá náhodu. Jediný volající je dozvuk řetězu, sloty tlupy mu vrátí `slotsOfBand(ctx, zóna, tlupa)`.

## Doupata (`rare.lair`)

Vzácný mob bez `lair` se objeví v oblasti spawnu, tedy uprostřed obyčejných. U začátečníků to znamenalo Pramatku (úroveň 5) mezi
snovačkami úrovně 2. Nepovinné `rare.lair { center, radius }` ji dá do vlastního kouta:

- `chance`, `after` i počítání lovu zůstávají, mění se místo, kde se vzácný mob objeví a kde má domov. Platí i pro přivolaného
  (`callRare`), i když ho přivolá tvor ze sousedního spawnu téže půdy. Lovcům ho ukazuje `rare_sighting` jako dřív, protože posílá
  skutečnou polohu.
- **Lovišti nikoho nebere:** v doupěti žije mimo sloty (`LOOSE_SLOT`) a slot přivede zároveň i svého obyčejného tvora. Jinak by louka
  měla o vlka méně, dokud by Šedotesáka někdo náhodou nenašel. Po přivolání přijde obyčejný tvor až za svůj `respawn_s`, aby lov
  neuspíšil návrat silného moba. Po smrti se vzácný mob sám neobnovuje, další přijde zase losem nebo přivoláním.
- Náhodou nepřijde, dokud jeden takový v zóně žije nebo je přivolaný na cestě (`isRareComing`), v koutě by se jinak nepozorovaně
  hromadili. Los slotu proběhne vždy.
- Do limitu `MAX_ZONE_MOBS` se doupě počítá jako jeden mob navíc.
- `content:check` drží doupě ve stejných pravidlech jako kruhové spawny (dosažitelnost, města, kameny, cesty).
- **V úžlabině** mají doupě Šedotesák (242, 16) a Pramatka (202, 8), oba v severovýchodním koutě Kotliny. Prastarý kamenokrunýř
  má kruhový spawn (146, 239) v jihozápadním rohu Skalnatého svahu, mimo chrousty. Stará mechovka je mírumilovná a o úroveň vyšší,
  zůstává na louce.
- `tools/sim-runner/src/valley-lairs.test.ts` hlídá každou dvojici: silný nebo aspoň o 3 úrovně vyšší agresivní tvor musí mít od
  domova slabších víc než svůj dosah (`aggro_range`, `pack_call`) a toulání obou (`wander_radius_m`).

## Tvor, který přichází s přílivem (P3)

`zone.spawns[].phase { from, to }` (`phases.ts`, [T2 §4.1](../milestones/T2.md)): slot se neřídí časem `respawn_s`, ale mořem.

- **Přijde**, když začne `from`, **jednou za příliv** (`Slot.broughtTide` = číslo přílivu, ve kterém se okno otevřelo): poražený se vrátí až s příštím. Okno, které jde přes odliv, patří přílivu, ve kterém začalo. Start zóny uprostřed okna ho přivede hned.
- **Odejde** (`removeMob`), když začne `to`. Kdo je v boji (`isInCombat`), až boj skončí. Mrtvola a kořist zůstanou jako po každém jiném.
- **Hodiny, které skočí zpátky, nepřivedou nikoho podruhé**; přes půlnoc roku je číslo přílivu jen větší. Kdo se nevešel (žádné volné místo), zkouší to po 5 s.
- `spawn.populate` takový slot jen založí, tvora přivede až `spawn.respawn`: teprve v ticku se ví, kolik je hodin.
- Bez moře nepřijde nikdo. `rare` takový slot nemá (schéma) a `callRare` ho nepoužije. `holdRespawns` ho drží jako každý jiný.

Obsah bez `phase` si netáhne ani o číslo náhody víc: otisky simulace se nezměnily. Testy `phases.test.ts`, scény `tide-visitor*` záznamu serveru.

**`spawnMobAt(…, { exact: true })`** (P4) postaví tvora přesně tam, i na zavřenou zem. Smí to jen ten, kdo nechodí (`Planted`, viz [encounters](encounters.md#tvor-který-jen-stojí-p4)).

**`spawnMobAt(…, { own: {level, stats} })`** (PV1) dá tvorovi jinou úroveň a čísla než šablona; co v `stats` není, zůstává. Úroveň nese `Mob.level`, ptej se `mobLevelOf`: `template.level` u takového tvora neplatí (stav na drátě i zkušenosti ji berou odtud).
