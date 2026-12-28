# Modul `loot`

Kód: `packages/sim/src/modules/loot/`. Rozhodnutí: [ADR 0028](../adr/0028-loot-rights.md),
[ADR 0035](../adr/0035-auto-loot-short-drops.md) (M4.10: automatické sbírání, životnost 15 s),
specifikace: [M5 §4.3](../milestones/M5.md), [M4.10 §4](../milestones/M4.10.md).

## Účel

Dropy zabitých mobů: hod podle tabulky dropů (deterministicky, vlastní proud náhody odvozený
ze seedu simulace, ticku a moba), rozložení dropů vedle mrtvoly, práva na loot (kdo dal nejvíc
poškození, vlastní drop `protect_s`), zmizení po `despawn_s`, sebrání (`loot.pickup`,
`loot.pickup_nearest`) včetně dojití k dropu jako u útoku a převedení sebrání na změnu inventáře.
Od M4.10 navíc automatické sbírání dropů v okolí postavy (`loot.auto_pickup`, volba
`loot.set_auto`) a upozornění na blížící se zmizení dropu (`loot.expiring`).
Dropy se nikdy neukládají (restart serveru je zahodí). Neřeší zahazování předmětů na zem (vyřazeno v M5).

## Závislosti

- `dependsOn`: `['spatial', 'movement', 'presence', 'vitals', 'combat', 'spawn', 'progression', 'party', 'inventory']`.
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
| `Loot`, `DamageTally`, `LootApproach`, `AutoLoot`      | Komponenty (mimo modul jen ke čtení).                                                 |
| `lootOf(world, entity)`, `lootCount(world)`            | Drop entity / počet dropů (metriky, invarianty).                                      |
| `mayPickUp(loot, characterId, nowMs)`                  | Smí postava drop vzít? (bez vlastníka, vlastník, nebo po skončení ochrany).           |
| `autoLootEnabled(world, entity)`                       | M4.10: sbírá hráč automaticky? (bez `AutoLoot` ano, neexistující entita ne).          |
| `LOOT_COMMANDS`, `LOOT_ERRORS`, `LOOT_MODULE_ID`, typy | Kontrakt (zmražený v M5, `types.ts`); `LOOT_MODULE_ID` = `MovePath.by` cesty k dropu. |

Interní soubory: `drops.ts` (`lootSeed`, `lootRollSeed`, `rollDropTable`, `lootOwnerOf`, `dropLoot`,
`evictOverCap`, `removeLoot`), `pickup.ts` (kroky sebrání, společný claim `claimDrop {auto}`),
`auto-pickup.ts` (M4.10: příkaz `loot.set_auto` a systém `loot.auto_pickup`), `state.ts` (ve
`WeakMap<World, …>`: poslední známé HP mobů, dvojice hráč–drop, kterým automatické sbírání už
ohlásilo plný batoh, `autoFailed`: dvojice, jejichž automatický claim v DB
selhal, a `autoConflicts`: ty z nich, u kterých byl jen zastaralý batoh).

## Komponenty

| Komponenta          | Pole                                                                                                                                                                                   | Popis                                                                                                                                                                                                                                                                                        |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loot.loot`         | `itemId`, `qty`, `ownerCharacterId`, `ownerEntity`, `protectUntilMs`, `protectionEnded`, `despawnAtMs`, `mobTemplateId`, `claimMutationId`, `claimAuto`, `expiryWarned`, `droppedTick` | Drop na zemi; entita má i `Position` a `InZone` (AOI ho vidí jako každou umístěnou entitu). Peníze mají `itemId` = `balance.currency.id`. M4.10: `claimAuto` = čekající claim je automatický (jen se zabraným dropem, po uvolnění zpět `false`), `expiryWarned` = `loot.expiring` už zazněl. |
| `loot.damage_tally` | `byCharacter: {characterId → {damage, reachedTick, entity}}`                                                                                                                           | Poškození moba od hráčů, které si ještě nevyléčil.                                                                                                                                                                                                                                           |
| `loot.approach`     | `lootId`, `seq`                                                                                                                                                                        | Hráč jde k dropu a po příchodu ho sebere.                                                                                                                                                                                                                                                    |
| `loot.auto_loot`    | `on`                                                                                                                                                                                   | M4.10: volba automatického sbírání na entitě hráče. **Chybí = zapnuto.** Neukládá se; obnovení spojení ji zachová (stejná entita), klient ji posílá po každém `self`.                                                                                                                        |
| `loot.deferred`     | `type`, `payload`                                                                                                                                                                      | M4.10 (oprava z revize): ruční sebrání odložené za automatickým claimem (nejvýš jedno na hráče); spustí ho `loot.auto_pickup` jako první, jakmile žádná změna nečeká.                                                                                                                        |

## Poškození a vlastník

- `vitals.damaged` moba od hráče přičte **efektivní** poškození: zabíjející úder se počítá jen do
  HP, které mob ještě měl (přebití se nepočítá; poslední známé HP si modul pamatuje po každém
  zásahu a na konci každého ticku). `reachedTick` = tick posledního zásahu.
- Vlastník dropů = nejvyšší součet (shoda: menší `reachedTick`, pak menší id entity). M4.19: má-li na mobovi
  podíl aspoň jeden skutečný hráč, podíly botů serveru se nepočítají (`DamageTally …bot`): bot, který hráči ustoupil,
  si kořist nenechá. Bez záznamu
  a s hráčem jako vrahem vlastní vrah, jinak nikdo (drop smí vzít kdokoli hned).
- D1 (družina): nároky posádky (`party.crewOf`) se proti cizím sčítají. Vyhraje-li a mají prsty (`withAHand`) aspoň dva, jde každý drop jednomu z nich po řadě (`takeTurn`: peníze a věci zvlášť, obléknutelný kus
  nejdřív tomu, komu je lepší než to, co má na sobě, pak prvnímu, čí třída ho nosí a komu chybí nejvýš `party.loot.wear_above_level` úrovní; pořadí věcí a kdo je první mezi rovnými, dolosuje tentýž proud až po hodech na kořist); s jedním je všechno jeho, bez nich platí dnešní pravidlo. **Majitel dropu je vždy jeden** a kostka se hází jednou stejným proudem.
  `Loot.shared` mají věci (ne peníze) rozdané po řadě; `loot.picked_up.shared` je jen, když je sebral majitel nebo někdo z jeho svazku.
- `ownerEntity` je aktuální entita postavy (mohla se mezitím znovu přihlásit), jinak null.
  Během ochrany ji modul drží aktuální: `presence.player_left` vlastníka ji nastaví na null,
  `presence.player_entered` vlastnické postavy na novou entitu, vždy s `loot.owner_changed`
  (stav `ownerId`). Práva se tím nemění, `mayPickUp` kontroluje `ownerCharacterId`.
- M6: při `spawn.mob_killed` modul nejdřív vydá `loot.kill_shares {mob, templateId, x, z, killer,
shares: [{characterId, share}]}` (podíly na poškození, součet 1, vzestupně podle id postavy, bez záznamu
  prázdné; i u moba bez tabulky dropů), teprve pak hází dropy a záznam smaže. Je to zdroj zásluh za
  zabití pro úkoly (M6.1); záznam poškození se z mrtvoly číst nedá.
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

| Typ příkazu           | Payload          | Zdroj (C→S)             | Chyby (`reason`)                                                                                                                                 |
| --------------------- | ---------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `loot.pickup`         | `{lootId, seq?}` | `loot_pickup`           | `invalid_payload`, `invalid_actor`, `dead`, `not_found`, `not_owner`, `claimed`, `busy`, `inventory_full`, `held`, `unreachable`, `out_of_range` |
| `loot.pickup_nearest` | `{seq?}`         | `loot_pickup_nearest`   | `invalid_payload`, `invalid_actor`, `dead`, `nothing_nearby`, `busy`, `inventory_full`, `held`, `unreachable`                                    |
| `loot.set_auto`       | `{on}`           | `set_auto_loot` (M4.10) | `invalid_payload` (striktní objekt, `on` boolean), `invalid_actor` (actor bez `Player`); jde i mrtvé postavě, opakování je idempotentní          |

Pořadí `loot.pickup`: 1. payload (Zod `lootId ≥ 1`) → `invalid_payload`; actor s `Player`,
`Inventory`, `Position`, `InZone` → `invalid_actor`; `Dead` → `dead`. 2. drop s `Loot` v zóně
hráče → `not_found`. 3. `mayPickUp` → `not_owner`. 4. zabraný drop → `claimed`. 5. čekající změna
inventáře → `busy`. 6. `planGrant` → `inventory_full`. 7. vzdálenost ≤ `pickup_range_m` →
**claim**: `requestMutation` (důvod `loot`, `loot: {lootId}`, `gained`), `claimMutationId`,
`loot.claimed`; případná dřívější cesta k jinému dropu skončí. 8. vzdálenost ≤ `approach_max_m` →
`planMove(…, {seq, by: 'loot'})` (odmítnuto → `unreachable`; M4.9: odmítnuto s `held`, protože
hráč sedí, → `held`) a `LootApproach`. 9. jinak `out_of_range`. Sebrání na dosah (krok 7) pohyb
nepotřebuje, projde i vsedě a postava sedí dál.

`loot.pickup_nearest`: kandidáti = dropy v zóně do `nearest_radius_m`, které hráč smí vzít a nikdo
je nezabral, od nejbližšího (vzdálenost, id); žádný → `nothing_nearby`; čekající změna → `busy`;
první kandidát, který se vejde, pokračuje krokem 7/8 (jeho výsledek se vrátí beze změny, takže
i `held`); žádný se nevejde → `inventory_full`.

**M4.9 (nejdřív vstát, dodatek ADR 0025):** `LOOT_ERRORS.held` = sedící hráč a drop mimo
`pickup_range_m`; nevznikne `LootApproach` ani cesta a postava sedí dál. Server ho hlásí jako
`loot_rejected {reason: 'out_of_range', i18nKey: 'error.sit_stand_first'}`. Test
`rest/rest-items.test.ts` (`pickup` i `pickup_nearest` → `held`, po `sit false` stejné sebrání
postavu dovede).

Sedící postava (M4.8): claim v kroku 7 ji nechá sedět, přibližovací cesta v kroku 8 ji zvedne
(`movement.started` → `rest.sit_changed` s důvodem `action`, `docs/modules/rest.md`). Posazení
během přibližovací cesty cestu tiše zruší (žádné `loot_rejected`). Totéž platí pro začátek
sesílání dovednosti s `cast_time_s > 0` (M7); okamžitá dovednost cestu nezastaví a hráč drop
po příchodu sebere. Stejně tiše cestu ke kořisti i odložené sebrání ukončí začátek cestování ke
kameni (M6.2) a přesun správcem (`gm.teleport`).

Dva hráči, kteří v jednom ticku seberou stejný drop: první příkaz drop zabere, druhý dostane
`claimed`. Databáze navíc odmítne druhý `loot_claim` se stejným klíčem (ADR 0028).

`loot.set_auto {on}` uloží volbu do `AutoLoot`. Když se hodnota změní, modul zapomene ohlášené
plné batohy toho hráče (po vypnutí a zapnutí může plný batoh zaznít ještě jednou u každého dropu).

## Automatické sbírání (M4.10, `loot.auto_pickup`)

Každý tick (fáze `update`, pořadí 21, hned po `loot.approach`, takže hráč, který právě došel
k ručně vybranému dropu, sebere nejdřív ten) projde hráče s `Player`, `Position` a `InZone`
**vzestupně podle id entity** (determinismus):

1. Přeskočí hráče s vypnutou volbou (`autoLootEnabled`), s `LootApproach` (ruční cesta má
   přednost; po jejím konci sbírání pokračuje), s čekající změnou inventáře (`isInventoryBusy`;
   to je celá fronta: další drop přijde na řadu v ticku, kdy commit dorazí), mrtvé a nenačtené
   (`resolvePicker`).
2. Kandidáti: dropy v zóně hráče bez claimu, které smí vzít (`mayPickUp`: vlastní chráněný nebo
   nechráněný), do `balance.loot.auto_pickup_radius_m` (3,5 m); řazení podle vzdálenosti, pak id.
3. První kandidát, kterému `planGrant` najde místo, se zabere **stejnou cestou jako ruční
   sebrání v kroku 7** (`claimDrop {auto: true}`: `requestMutation` s důvodem `loot`,
   `loot: {lootId}`, `gained`; `claimMutationId`, `claimAuto = true`; `loot.claimed {…, auto:
true}`) a hráč je pro tento tick hotový (nejvýš jeden claim na hráče a tick). Kandidát, který se
   nevejde, vydá `loot.pickup_failed {reason: 'inventory_full', auto: true}` – **nejvýš jednou na
   dvojici (hráč, drop)** – a pokračuje se dalším (peníze se vejdou vždy, menší hromádka možná).
4. Automatický claim postavou nehne, nezastaví ji, nezvedne ze sedu, nezruší auto-útok ani
   sesílání a nezruší cizí ani vlastní cestu (na rozdíl od ručního claimu neruší `LootApproach`).
5. **Pomocník (D2, `helper.ts`):** `registerHelper(world, (player) => EntityId | null)` dá sbírání druhý střed. Drop do `HELPER_REACH_M` (1 m) od pomocníka platí jako drop u hráče, ale **jen vlastní chráněný**, nikdy volný ani cizí. Claim, transakce, „plný batoh“ jednou
   i paměť selhání jsou tytéž, nejvýš jeden claim na hráče a tick, a pomocník nikdy nic nevlastní. `loot.claimed` pak nese `helper`. Kam má jít, říká `dropsToFetch(ctx, player, withinM)`: co automat sám nedosáhne, vejde se a ještě neselhalo. Dnes jím je jen
   [společník](companions.md).
6. Zapamatované dvojice z kroku 3 zmizí s `loot.removed` dropu, `entity.destroyed` hráče a se
   změnou volby (`loot.set_auto`).

**Nejdřív hráč, žádné opakování selhání (oprava z revize, ADR 0035 §7).** Automatický claim je
změna inventáře **na pozadí** (`background: true`). Ruční `loot.pickup` / `loot.pickup_nearest`,
které přijde, když čeká jen ona, se neodmítne `busy`: uloží se jako `LootDeferred` (odpověď `ok`)
a `loot.auto_pickup` ho na začátku ticku spustí dřív, než cokoli nároku automaticky; hráče
s čekajícím odloženým sebráním automat přeskočí. Odmítnutí pak = `loot.pickup_failed` (`lootId`
z payloadu, u nejbližšího null). Odložené sebrání je záměr jako přibližovací cesta: zruší ho
tiše tytéž události jako `LootApproach` (viz Odběry, „Zrušení cesty k dropu“), takže po commitu
nepřebije pozdější `move_to` vlastní cestou a postavě, která si mezitím sedla, nevrátí hlasité
`held` (oprava z revize sloučení M4.9 × M4.10). Obdobně čekají hráčské příkazy inventáře (`docs/modules/inventory.md`).
Selže-li automatický claim v DB (`conflict`, `invalid_state`, `not_found`, `db_error`), claim se
uvolní, dvojice (hráč, drop) se zapamatuje v `autoFailed` a automat ji už sám nezkusí (žádná
bouře transakcí v tempu ticků proti nemocné DB). Jediná výjimka je `conflict`: s dropem nic není, jen batoh v simulaci byl starší než
v DB (typicky po ztracené odpovědi), proto takovou dvojici vrátí do hry `inventory.reloaded` hráče. Hráč dostane jednou `loot.pickup_failed {reason:
'failed', auto: true}` (tichý řádek), ruční sebrání dál funguje. `already_claimed` automatického
claimu → `claimed` s `auto`. Paměť zmizí s `loot.removed` dropu a `entity.destroyed` hráče.

Dva hráči u téhož nechráněného dropu v jednom ticku: zabere ho hráč s menším id, druhý ho
přeskočí (drop už má `claimMutationId`). Automatické sbírání nikdy nechodí: drop dál než 3,5 m
(např. pod mobem zabitým kouzlem na 10 m) musí hráč sebrat ručně (klik, `F`).

## Události

| Událost              | Payload                                                                     | Kdo ji emituje                                                                                             | Kdo poslouchá                                       |
| -------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `loot.dropped`       | `{entity, itemId, qty, x, z, ownerEntity, isProtected, mob, mobTemplateId}` | odběr `spawn.mob_killed`                                                                                   | server (`state.loot`, metriky)                      |
| `loot.owner_changed` | `{entity, ownerEntity}`                                                     | odběr `presence.player_left/entered`                                                                       | server (`ownerId` chráněného dropu)                 |
| `loot.unprotected`   | `{entity}`                                                                  | `loot.expire`                                                                                              | server (`ownerId = 0`, `isProtected = false`)       |
| `loot.claimed`       | `{entity, by, mutationId, auto?}`                                           | sebrání v dosahu, `loot.auto_pickup` (`auto`)                                                              | testy, invarianty                                   |
| `loot.picked_up`     | `{entity, by, characterId, itemId, qty, auto?}`                             | odběr `inventory.committed`                                                                                | server, metriky (`mode` auto/ručně)                 |
| `loot.expiring`      | `{entity}`                                                                  | `loot.expire` (M4.10, jednou)                                                                              | server (`LootState.expiring = true`)                |
| `loot.removed`       | `{entity, reason: picked_up \| despawned \| evicted}`                       | commit, `loot.expire`, limit, `already_claimed`                                                            | server (smaže `state.loot`); pak `entity.destroyed` |
| `loot.pickup_failed` | `{entity, lootId \| null, reason, auto?}`                                   | příchod po cestě, selhání commitu, odložené sebrání, automat (`auto`: plný batoh, selhaný nebo cizí claim) | server (`loot_rejected` hráči, s `auto` tiše)       |

`auto: true` nesou jen automatické claimy (u ručních pole chybí); `loot.picked_up.auto` se bere
z `Loot.claimAuto` zabraného dropu.

## Odběry

- `vitals.damaged` → `DamageTally` (viz výše); `entity.destroyed` → zapomene poslední HP.
- M4.13 (`tally.ts`, `forgetHealed`): když HP moba stoupne (regenerace, reset, léčení), všechny podíly
  se zmenší v poměru vyléčených a chybějících HP, takže součet odpovídá skutečně chybějícímu zdraví.
  Kdo moba zranil a odešel, nevezme kořist tomu, kdo ho pak opravdu dorazil.
- `spawn.mob_killed` → dropy.
- `inventory.committed` změny s `loot` → je-li drop pořád zabraný touto změnou: `loot.picked_up`
  (s `auto: true`, byl-li claim automatický), `loot.removed {picked_up}`, zničení (i když hráč
  mezitím odešel – DB předmět má).
- `inventory.mutation_failed` změny s `loot` → `already_claimed`: drop pryč (`evicted`) a
  `pickup_failed {claimed}`; jinak uvolnění claimu (`claimAuto` zpět na `false`); byl-li claim automatický, dvojice
  (hráč, drop) se zapamatuje v `autoFailed` a automatické sbírání ji už nezkusí, po `conflict` až do `inventory.reloaded` (ruční
  sebrání dál funguje), pak `pickup_failed {failed}` (u automatického jednou s `auto: true`).
- M4.10: `loot.removed` → drop zmizí z paměti ohlášených plných batohů; `entity.destroyed` hráče
  → jeho záznam taky.
- Zrušení cesty k dropu (tiše, odstraní `LootApproach` i odložené `LootDeferred`): vlastní
  `movement.started` s `MovePath.by !== 'loot'`,
  `movement.stop_requested`, `movement.steer_intent`, `combat.auto_attack_started` hráče,
  `vitals.died` hráče, `rest.sit_changed {sitting: true}` hráče (M4.8: posazení zastaví cestu jen
  událostí `movement.stopped`, takže bez toho by příští tick hlásil `pickup_failed out_of_range`)
  `skills.cast_started` hráče (M7: začátek sesílání s `cast_time_s > 0` zastaví cestu stejně;
  okamžitá dovednost cestu ani přiblížení neruší), `travel.started` hráče (M6.2: cestování ke
  kameni; odložené sebrání by jinak po commitu vyrazilo ke kořisti a cestování přerušilo),
  `gm.teleported` hráče (přesun správcem) a `npc.dialogue` s `first: true` (M6: hráč začal mluvit
  s postavou, rozhovor cestu zastaví), stejně `npc.chest_opened` s `first: true` (M6.5: truhla bez rozhovoru).

## Systémy

| Systém             | Fáze          | Pořadí | Co dělá                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------ | ------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loot.approach`    | `update`      | 20     | Hráči s `LootApproach`: drop zmizel → `pickup_failed not_found`; v dosahu → zastaví cestu a projde kroky 1–7 (chyby jako `pickup_failed`); cesta skončila mimo dosah → `pickup_failed out_of_range`.                                                                                                                                                                         |
| `loot.auto_pickup` | `update`      | 21     | M4.10: automatické sbírání (viz výše), nejvýš jeden claim na hráče a tick, plný batoh jednou na drop.                                                                                                                                                                                                                                                                        |
| `loot.expire`      | `post_update` | 5      | Konec ochrany (`loot.unprotected`, jednou), od M4.10 `loot.expiring` (jednou, `expiry_warning_s` před zmizením, i u zabraného dropu, před případným odstraněním ve stejném ticku), zmizení nezabraných dropů po `despawn_s` (zabraný čeká na commit), úklid a zmenšení `DamageTally` vyléčených mobů, záznam HP mobů na konci ticku (jen u toho, komu se od minula změnilo). |

## Data a balanc

- Tabulky dropů: `content/drop_tables/*.yaml` (`currency {min, max, chance}`, `groups [{chance,
items [{item, min, max, weight}]}]`), odkaz z moba `drop_table`.
- `balance.loot`: `protect_s` 10 (do M4.10 30), `despawn_s` 15 (do M4.10 120), `pickup_range_m`
  2,5, `approach_max_m` 30, `nearest_radius_m` 12, `scatter_radius_m` 0,9, `max_ground_items` 400,
  `auto_pickup_radius_m` 3,5 (M4.10), `expiry_warning_s` 5 (M4.10). Testovací pravidla sim
  (`TEST_LOOT_RULES`) drží `protect_s` 30 a `despawn_s` 120 z M5, testy M4.10 přepínají čísla
  obsahu přes `loot` override.
- content-build (`tools/content-build/src/inventory.ts`): `despawn_s > protect_s`,
  `pickup_range_m ≤ nearest_radius_m ≤ approach_max_m`, od M4.10 `pickup_range_m ≤
auto_pickup_radius_m ≤ nearest_radius_m` a `expiry_warning_s < despawn_s`.
- Kompromis M4.10 (ADR 0035 §5): vlastník svou kořist sebere automaticky hned po boji, ochrana 10 s
  stačí; ostatní mají na volný drop 5 s a nechtěný drop rychle zmizí. Kdo po boji odběhne, umře
  nebo má plný batoh, přijde o kořist dřív než v M5.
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
  `pickup_nearest`, determinismus. Od M4.10 hráči těchto scénářů ruční sběr testují s vypnutým
  automatickým sbíráním (`spawnPlayer(…, {autoLoot: false})` = `AutoLoot {on: false}` bez kroku
  navíc); totéž `loot-skills.test.ts` a ruční sebrání vsedě v `rest/rest-items.test.ts`.
- `loot/loot-travel.test.ts` (M6.2, seed 42): cestování ke kameni a `gm.teleport` během cesty ke
  kořisti i s odloženým sebráním – žádné `pickup_failed`, žádná vlastní cesta, cestování doběhne.
- `loot/auto-pickup.test.ts` (M4.10, seed 42, `ManualClock`, `autoCommitInventory`): validace
  `loot.set_auto` (payload, actor, idempotence, mrtvá postava), výchozí zapnutí bez příkazu,
  pořadí podle vzdálenosti a jeden claim za tick (další v ticku commitu), čekající změna
  (`busy`) počká, vypnutí a zapnutí, hrana poloměru (3,49 m ano, 3,6 m ne, bez chůze), cizí
  chráněný drop až po `protect_s` (10 s), dva hráči u jednoho dropu (menší id), ruční
  `LootApproach` má přednost, mrtvý nesbírá, plný batoh (drop zůstane, jedno `pickup_failed
{auto}` na drop, peníze se vejdou, po vypnutí a zapnutí znovu, zapomenutí po zmizení dropu
  a po zničení hráče), claim nechá běžet auto-útok a postavou nehne, sedící postava zůstane
  sedět, determinismus; `loot.expiring` přesně jednou v `despawn − expiry_warning_s`, zmizení
  v 15 s, zabraný drop dostane upozornění a čeká na commit; `loot.picked_up.auto`.
- sim-runner: scénář `loot` (bojovníci nechávají automatické sbírání zapnuté a `F` neposílají,
  každý třetí bojovník (index 0, 3, 6, …) ho vypne `loot.set_auto {on: false}` a sbírá ručně;
  souhrn `autoPickups` / `manualPickups`, oba musí být > 0, jinak `sim:run -- --scenario loot`
  skončí s kódem 1) a invarianty `loot_committed_once`, `no_stale_claim`, od M4.10
  `loot_lifetime` (na konci ticku žádný nezabraný drop po `despawnAtMs` a každý drop
  v posledních `expiry_warning_s` má `expiryWarned`) (+ `positions_walkable` pro dropy).
  Scénáře bez falešné InventoryService (`combat`, `skills`, `walkers`) mají automatické sbírání
  taky zapnuté: první claim hráče tam čeká navždy (nikdo neodpoví), drop zůstane ležet a hráč
  už nic dalšího nesbírá; na invarianty to nemá vliv, server odpovídá vždy.
