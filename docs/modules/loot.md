# Modul `loot`

Kód: `packages/sim/src/modules/loot/`. Rozhodnutí: [ADR 0028](../adr/0028-loot-rights.md),
specifikace: [M5 §4.3](../milestones/M5.md).

## Účel

Dropy zabitých mobů: hod podle tabulky dropů (deterministicky, vlastní proud náhody odvozený
ze seedu simulace, ticku a moba), rozložení dropů vedle mrtvoly, práva na loot (kdo dal nejvíc
poškození, vlastní drop `protect_s`), zmizení po `despawn_s`, sebrání (`loot.pickup`,
`loot.pickup_nearest`) včetně dojití k dropu jako u útoku a převedení sebrání na změnu inventáře.
Dropy se nikdy neukládají (restart serveru je zahodí). Neřeší dělení lootu ve skupině (M8)
ani zahazování předmětů na zem (vyřazeno v M5).

## Závislosti

- `dependsOn`: `['spatial', 'movement', 'presence', 'vitals', 'combat', 'spawn', 'inventory']`.
  Ze `spatial` `Position`, `InZone`, `navGridFor`, `nearestWalkable`; z `movement` `planMove`,
  `stopMoving`, `isMoving`, `MovePath`; z `presence` `Player`, `findPlayerEntity`; z `vitals`
  `Dead`, `Health`, `isInCombat`; ze `spawn` `Mob` a `spawn.mob_killed`; z `inventory`
  `planGrant`, `requestMutation`, `isInventoryBusy`, `inventoryOf` a události commitu. `combat`
  jen kvůli pořadí a události `combat.auto_attack_started`.
- Obsah (`contentSchemas`): `mobs` (`drop_table`), `items`, `drop_tables`, `balance.loot`,
  `balance.currency`; za běhu i `balance.movement.snap_radius_m`.

## Veřejné rozhraní (`index.ts`)

| Export                                                 | Popis                                                                                 |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `lootModule`                                           | Definice modulu pro `modules/registry.ts`.                                            |
| `Loot`, `DamageTally`, `LootApproach`                  | Komponenty (mimo modul jen ke čtení).                                                 |
| `lootOf(world, entity)`, `lootCount(world)`            | Drop entity / počet dropů (metriky, invarianty).                                      |
| `mayPickUp(loot, characterId, nowMs)`                  | Smí postava drop vzít? (bez vlastníka, vlastník, nebo po skončení ochrany).           |
| `LOOT_COMMANDS`, `LOOT_ERRORS`, `LOOT_MODULE_ID`, typy | Kontrakt (zmražený v M5, `types.ts`); `LOOT_MODULE_ID` = `MovePath.by` cesty k dropu. |

Interní soubory: `drops.ts` (`lootSeed`, `lootRollSeed`, `rollDropTable`, `lootOwnerOf`, `dropLoot`,
`evictOverCap`, `removeLoot`), `pickup.ts` (kroky sebrání), `state.ts` (poslední známé HP mobů ve
`WeakMap<World, …>`).

## Komponenty

| Komponenta          | Pole                                                                                                                                                      | Popis                                                                                                                                     |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `loot.loot`         | `itemId`, `qty`, `ownerCharacterId`, `ownerEntity`, `protectUntilMs`, `protectionEnded`, `despawnAtMs`, `mobTemplateId`, `claimMutationId`, `droppedTick` | Drop na zemi; entita má i `Position` a `InZone` (AOI ho vidí jako každou umístěnou entitu). Peníze mají `itemId` = `balance.currency.id`. |
| `loot.damage_tally` | `byCharacter: {characterId → {damage, reachedTick, entity}}`                                                                                              | Poškození moba od hráčů od posledního plného zdraví.                                                                                      |
| `loot.approach`     | `lootId`, `seq`                                                                                                                                           | Hráč jde k dropu a po příchodu ho sebere.                                                                                                 |

## Poškození a vlastník

- `vitals.damaged` moba od hráče přičte **efektivní** poškození: zabíjející úder se počítá jen do
  HP, které mob ještě měl (přebití se nepočítá; poslední známé HP si modul pamatuje po každém
  zásahu a na konci každého ticku). `reachedTick` = tick posledního zásahu.
- Vlastník dropů = nejvyšší součet (shoda: menší `reachedTick`, pak menší id entity). Bez záznamu
  a s hráčem jako vrahem vlastní vrah, jinak nikdo (drop smí vzít kdokoli hned).
- `ownerEntity` je aktuální entita postavy (mohla se mezitím znovu přihlásit), jinak null.
  Během ochrany ji modul drží aktuální: `presence.player_left` vlastníka ji nastaví na null,
  `presence.player_entered` vlastnické postavy na novou entitu, vždy s `loot.owner_changed`
  (stav `ownerId`). Práva se tím nemění, `mayPickUp` kontroluje `ownerCharacterId`.
- `loot.expire` smaže záznam živého moba, který je zase na plném HP a mimo boj.

## Dropy (`spawn.mob_killed`)

1. Šablona bez `drop_table` → nic.
2. Vlastník podle odstavce výše.
3. Náhoda `createRng(lootRollSeed(ctx, tick, mob))` – sdílený proud simulace (boj, AI, spawny) se
   nezmění. S injektovaným `ctx.keyedSeeds` (server) je seed `keyedSeeds.seed('loot', tick, mob)`:
   HMAC-SHA256 tajným 256bitovým klíčem místnosti (`apps/server/src/rooms/keyed-seeds.ts`, z
   `node:crypto`, neloguje se). Klient vidí tick, id moba i výsledek hodu, takže z veřejného
   31bitového seedu by šly další hody spočítat dopředu (bezpečnostní revize M5); s klíčem ne.
   Bez klíče (testy, `sim:run`) `lootSeed = ((seed >>> 0) ^ imul(tick, 0x9e3779b1) ^ imul(mob,
0x85ebca6b)) >>> 0`.
4. Nejdřív peníze (`chance` → `int(min, max)`, jen > 0), pak každá skupina (`chance` →
   `weightedIndex` → `int(min, max)`); každý zásah = jeden drop.
5. Drop i z n leží na spirále zlatého úhlu: `r = scatter_radius_m · √((i + 0,5) / n)`, `a = i ·
2,399963`, bod přichycený `nearestWalkable(…, snap_radius_m)` (jinak místo smrti), oříznutý do
   zóny.
6. Entita s `Position`, `InZone`, `Loot` (`protectUntilMs = now + protect_s`, bez vlastníka
   `now` a `protectionEnded = true`; `despawnAtMs = now + despawn_s`), pak `loot.dropped`.
7. Nad `max_ground_items` v zóně se odstraní nejstarší nezabrané dropy (`droppedTick`, id) s
   `loot.removed {evicted}`.

## Příkazy

| Typ příkazu           | Payload          | Zdroj (C→S)           | Chyby (`reason`)                                                                                                                         |
| --------------------- | ---------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `loot.pickup`         | `{lootId, seq?}` | `loot_pickup`         | `invalid_payload`, `invalid_actor`, `dead`, `not_found`, `not_owner`, `claimed`, `busy`, `inventory_full`, `unreachable`, `out_of_range` |
| `loot.pickup_nearest` | `{seq?}`         | `loot_pickup_nearest` | `invalid_payload`, `invalid_actor`, `dead`, `nothing_nearby`, `busy`, `inventory_full`, `unreachable`                                    |

Pořadí `loot.pickup`: 1. payload (Zod `lootId ≥ 1`) → `invalid_payload`; actor s `Player`,
`Inventory`, `Position`, `InZone` → `invalid_actor`; `Dead` → `dead`. 2. drop s `Loot` v zóně
hráče → `not_found`. 3. `mayPickUp` → `not_owner`. 4. zabraný drop → `claimed`. 5. čekající změna
inventáře → `busy`. 6. `planGrant` → `inventory_full`. 7. vzdálenost ≤ `pickup_range_m` →
**claim**: `requestMutation` (důvod `loot`, `loot: {lootId}`, `gained`), `claimMutationId`,
`loot.claimed`; případná dřívější cesta k jinému dropu skončí. 8. vzdálenost ≤ `approach_max_m` →
`planMove(…, {seq, by: 'loot'})` (odmítnuto → `unreachable`) a `LootApproach`. 9. jinak
`out_of_range`.

`loot.pickup_nearest`: kandidáti = dropy v zóně do `nearest_radius_m`, které hráč smí vzít a nikdo
je nezabral, od nejbližšího (vzdálenost, id); žádný → `nothing_nearby`; čekající změna → `busy`;
první kandidát, který se vejde, pokračuje krokem 7/8; žádný se nevejde → `inventory_full`.

Sedící postava (M4.8): claim v kroku 7 ji nechá sedět, přibližovací cesta v kroku 8 ji zvedne
(`movement.started` → `rest.sit_changed` s důvodem `action`, `docs/modules/rest.md`). Posazení
během přibližovací cesty cestu tiše zruší (žádné `loot_rejected`). Totéž platí pro začátek
sesílání dovednosti s `cast_time_s > 0` (M7); okamžitá dovednost cestu nezastaví a hráč drop
po příchodu sebere.

Dva hráči, kteří v jednom ticku seberou stejný drop: první příkaz drop zabere, druhý dostane
`claimed`. Databáze navíc odmítne druhý `loot_claim` se stejným klíčem (ADR 0028).

## Události

| Událost              | Payload                                                                     | Kdo ji emituje                                  | Kdo poslouchá                                       |
| -------------------- | --------------------------------------------------------------------------- | ----------------------------------------------- | --------------------------------------------------- |
| `loot.dropped`       | `{entity, itemId, qty, x, z, ownerEntity, isProtected, mob, mobTemplateId}` | odběr `spawn.mob_killed`                        | server (`state.loot`, metriky)                      |
| `loot.owner_changed` | `{entity, ownerEntity}`                                                     | odběr `presence.player_left/entered`            | server (`ownerId` chráněného dropu)                 |
| `loot.unprotected`   | `{entity}`                                                                  | `loot.expire`                                   | server (`ownerId = 0`, `isProtected = false`)       |
| `loot.claimed`       | `{entity, by, mutationId}`                                                  | sebrání v dosahu                                | testy, invarianty                                   |
| `loot.picked_up`     | `{entity, by, characterId, itemId, qty}`                                    | odběr `inventory.committed`                     | server, metriky                                     |
| `loot.removed`       | `{entity, reason: picked_up \| despawned \| evicted}`                       | commit, `loot.expire`, limit, `already_claimed` | server (smaže `state.loot`); pak `entity.destroyed` |
| `loot.pickup_failed` | `{entity, lootId, reason}`                                                  | příchod po cestě, selhání commitu               | server (`loot_rejected` hráči)                      |

## Odběry

- `vitals.damaged` → `DamageTally` (viz výše); `entity.destroyed` → zapomene poslední HP.
- `spawn.mob_killed` → dropy.
- `inventory.committed` změny s `loot` → je-li drop pořád zabraný touto změnou: `loot.picked_up`,
  `loot.removed {picked_up}`, zničení (i když hráč mezitím odešel – DB předmět má).
- `inventory.mutation_failed` změny s `loot` → `already_claimed`: drop pryč (`evicted`) a
  `pickup_failed {claimed}`; jinak uvolnění claimu a `pickup_failed {failed}`.
- Zrušení cesty k dropu (tiše): vlastní `movement.started` s `MovePath.by !== 'loot'`,
  `movement.stop_requested`, `movement.steer_intent`, `combat.auto_attack_started` hráče,
  `vitals.died` hráče, `rest.sit_changed {sitting: true}` hráče (M4.8: posazení zastaví cestu jen
  událostí `movement.stopped`, takže bez toho by příští tick hlásil `pickup_failed out_of_range`)
  a `skills.cast_started` hráče (M7: začátek sesílání s `cast_time_s > 0` zastaví cestu stejně;
  okamžitá dovednost cestu ani přiblížení neruší).

## Systémy

| Systém          | Fáze          | Pořadí | Co dělá                                                                                                                                                                                              |
| --------------- | ------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loot.approach` | `update`      | 20     | Hráči s `LootApproach`: drop zmizel → `pickup_failed not_found`; v dosahu → zastaví cestu a projde kroky 1–7 (chyby jako `pickup_failed`); cesta skončila mimo dosah → `pickup_failed out_of_range`. |
| `loot.expire`   | `post_update` | 5      | Konec ochrany (`loot.unprotected`, jednou), zmizení nezabraných dropů po `despawn_s` (zabraný čeká na commit), úklid `DamageTally` vyléčených mobů, záznam HP mobů na konci ticku.                   |

## Data a balanc

- Tabulky dropů: `content/drop_tables/*.yaml` (`currency {min, max, chance}`, `groups [{chance,
items [{item, min, max, weight}]}]`), odkaz z moba `drop_table`.
- `balance.loot`: `protect_s` 30, `despawn_s` 120, `pickup_range_m` 2,5, `approach_max_m` 30,
  `nearest_radius_m` 12, `scatter_radius_m` 0,9, `max_ground_items` 400.
- Peníze (`balance.currency.id`) padají jako jeden drop s množstvím.

## Testy

- `loot/loot.test.ts` (seed 42, `testing/inventory-fixture.ts`, falešná služba
  `autoCommitInventory`): vzorec `lootSeed`, `lootRollSeed` s klíčem a bez, přesné hody pevné tabulky pro seed 42, dropy vedle
  mrtvoly (vlastník, ochrana, despawn, spirála, průchozí buňky), mob bez tabulky, kill bez hráče,
  vlastník podle poškození a shody, přebití se nepočítá, úklid záznamu po vyléčení, limit
  `max_ground_items`, hody dropů nemění výsledky boje, sebrání v dosahu a commit, všechna
  odmítnutí v pořadí, dva sběrači v jednom ticku, časování ochrany, despawn (zabraný drop čeká),
  `already_claimed` / jiné selhání DB, commit po odchodu sběrače, dojití k dropu, `out_of_range`,
  `unreachable` (uzavřená kapsa na mapě), pravidla zrušení cesty, selhání po příchodu,
  `pickup_nearest`, determinismus.
- sim-runner: scénář `loot` (bojovníci sbírají své dropy) a invarianty `loot_committed_once`,
  `no_stale_claim` (+ `positions_walkable` pro dropy).
