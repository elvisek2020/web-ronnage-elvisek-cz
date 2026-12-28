# Modul `inventory`

Kód: `packages/sim/src/modules/inventory/`. Rozhodnutí: [ADR 0027](../adr/0027-inventory-ledger.md),
specifikace: [M5 §4.4](../milestones/M5.md).

## Účel

Paměťový obraz inventáře každého hráče (taška, výstroj na postavě, peníze), plánování každé změny
(nasazení, sundání, přesun, zničení, použití, sebrání lootu přes `loot` – ruční i od M4.10
automatické, obojí stejnou změnou s důvodem `loot`, GM dar) a její
uplatnění, **až když ji serverová InventoryService zapsala do databáze** (`inventory.commit`).
Simulace nikdy nemění inventář dřív než databáze (žádný optimistický stav); každá postava smí mít
nejvýš jednu čekající změnu (`busy`). Modul neřeší obchod (modul `shop`, M6), sklad ani dělení stohů (M5 je
vyřadil, viz M5.md §1).

## Závislosti

- `dependsOn`: `['presence', 'vitals', 'progression']` (`Player` a `presence.player_entered`
  z `presence`; `Dead`, `Health`, `Mana`, `setGearBonus`, `restoreVitals` z `vitals`; `Level`
  a `refreshStats` z `progression`; vše jen přes `index.ts`).
- Obsah (`contentSchemas`): `items`, `classes`, `balance.inventory` (`slots`, `max_stack`,
  `use_cooldown_s`), `balance.currency` (`id`).
- `@ronnage/shared`: `applyInventoryOps` (jediná funkce, která rozhoduje o výsledku každé změny –
  stejně v simulaci, v paměťovém i v Drizzle repozitáři), `gearBonusOf`, klíče míst
  (`bagSlotKey`, `equipSlotKey`, `parseSlotKey`, `compareSlotKeys`, `firstFreeBagSlot`).

## Klíče míst

`bag:<n>` (0 ≤ n < `balance.inventory.slots`, bez úvodních nul) a `equip:<slot>` pro
`right_hand`, `left_hand`, `head`, `chest`, `legs`, `hands`, `feet`. Stejné řetězce používá DB
(`item_instance.slot`) i protokol. Instance předmětů mají UUID z InventoryService.

M6.5: `chest:<n>` je místo v truhle. Platí jen tam, kde volající předá `ApplyOptions.chestSlots`, tedy v `applyChestOps`; batohu, výstroji
ani žádnému příkazu tohoto modulu se nic nezměnilo. Pravidla truhel, jejich databáze a zámky: [chest.md](chest.md). `COMMIT_FAILURES` mají navíc
`chest_conflict` (jiná revize truhly) a důvody změn `chest_put`, `chest_take`, `chest_move`. Změna s truhlou má `InventoryMutation.chest {action, before}`: potvrzení
ji přepočítá přes `applyChestOps` a `inventory.committed` nese truhlu po přesunu (`chest`). Odmítnutí a nové čtení řeší modul `chest`.

## Veřejné rozhraní (`index.ts`)

| Export                                         | Popis                                                                                                                                                       |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inventoryModule`                              | Definice modulu pro `modules/registry.ts`.                                                                                                                  |
| `Inventory`, `PendingMutation`, `UseCooldown`  | Komponenty (mimo modul jen ke čtení).                                                                                                                       |
| `inventoryOf(world, entity)`                   | Komponenta `Inventory`, nebo `undefined`.                                                                                                                   |
| `inventorySnapshotOf(world, entity)`           | Snímek `{revision, currency, items}` seřazený podle `compareSlotKeys` (server: celá zpráva `inventory`).                                                    |
| `equippedItemOf(world, entity, slot)`          | Předmět v `equip:<slot>`.                                                                                                                                   |
| `isInventoryBusy(world, entity)`               | Čeká změna na commit?                                                                                                                                       |
| `isBackgroundPending(world, entity)`           | M4.10: čeká právě změna na pozadí (automatické sebrání, `background: true`)?                                                                                |
| `hasDeferredIntent(world, entity)`             | M4.10: čeká odložený příkaz hráče (`DeferredIntent`)?                                                                                                       |
| `planGrant(ctx, entity, grants)`               | Operace, které vloží předměty/peníze: nejdřív doplní stohy téhož předmětu pod `max_stack` (pořadí míst), pak volná místa vzestupně; null = nevejde se celé. |
| `planGrantOn(content, draft, grants)`          | M6: totéž nad libovolným inventářem (`{items, currency}`), např. po naplánovaném odebrání; bez přístupu ke světu.                                           |
| `planExchange(ctx, entity, take, give)`        | M6.1: odebere zboží z batohu, pak naplánuje odměnu; jinak `missing_items`, `bag_full` (kolik míst chybí), `invalid`.                                        |
| `bagCountOf(world, entity)`                    | M6.1: funkce id předmětu → počet kusů v batohu (bez nošených).                                                                                              |
| `registerDeferrable(world, handlers)`          | M6: příkazy jiného modulu smějí čekat za změnou na pozadí jako příkazy batohu (volá se jednou ze `subscribe`).                                              |
| `deferBehindBackground(ctx, command)`          | M6: co s čekající změnou: null = žádná, `{ok: true}` = příkaz teď čeká jako `DeferredIntent`, jinak `busy`.                                                 |
| `requestMutation(ctx, entity, draft)`          | Zaregistruje změnu (`busy`, `invalid_actor`), přidělí `mutationId`, přidá `PendingMutation` a emituje `inventory.mutation_requested`.                       |
| `pendingMutations(world)`                      | Čekající změny od nejstarší (server: drain při vypnutí, testy, invarianty).                                                                                 |
| `registerUseGate(world, gate)`                 | PV1: modul nad `inventory` řekne, proč teď lektvar nejde vypít (`draughts_spent`). Ptá se až po všech ostatních kontrolách a z batohu nic nezmizí.          |
| `useCooldownLeftMs(ctx, entity)`               | Ms do dalšího použití spotřebního předmětu (server: `params.seconds` u `cooldown`).                                                                         |
| `INVENTORY_COMMANDS`, `INVENTORY_ERRORS`, typy | Kontrakt (zmražený v M5, `types.ts`).                                                                                                                       |

Soukromý stav modulu je ve `WeakMap<World, …>`: čítač `mutationId` (od 1) a mapa čekajících změn.
Záznam čekající změny přežije odchod entity, takže pozdní commit pořád najde svou změnu (`loot`
pak odstraní sebraný drop).

Součet výbavy počítá `gearBonusOf(items, catalog, sets, buckles)` z `@ronnage/shared`; `sets` = `content.sets` (R2.4, `gear-sets.ts`), `buckles` = čí přezky se počítají (V3, `undefined` = porovnává se jen výbava).
Ani jedno nemá výchozí hodnotu, aby na ně nikdo nezapomněl.

**Přezky (V3, [ADR 0097](../adr/0097-a-buckle-belongs-to-the-place.md), [buckles.md](buckles.md)):** `Inventory.buckles` a `InventorySnapshot.buckles` jsou stupně přezek sedmi míst pod toutéž revizí jako batoh, chybějící pole = žádné.
Mění je jen změna s `InventoryMutation.buckle` (důvod `temper`), jinou změnou projdou beze změny. `applyInventoryOps` o nich neví. Kdo skládá `inventory.reload` nebo `SpawnPayload.inventory`, musí je předat. Při každé změně, i po novém načtení,
přijde `inventory.buckles_changed` a staty se přepočtou.

**Sady (R2.4, [ADR 0092](../adr/0092-gear-sets.md)):** `content/sets.yaml` říká, které kusy k sobě patří a co přidají dva, tři a pět z nich; řádky se sčítají. Počítají se jen
nasazené kusy (`setBonusOf`), simulace o sadách nic dalšího neví. Dnes jedna: `set.last_keeper` (rodina `keeper`, úroveň 20, jen za úkoly). Její přínos proti nejlepšímu z obchodu
drží `keeper-set.test.ts` v `tools/sim-runner`, pravidla obsahu `keeper.test.ts` a `r24.test.ts` v `tools/content-build`.

## Komponenty

| Komponenta                  | Pole                                                          | Popis                                                                                      |
| --------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `inventory.inventory`       | `characterId`, `revision`, `currency`, `items: {slot → item}` | Kopie stavu DB na `revision`; mění ji jen `inventory.commit` a `inventory.reload`.         |
| `inventory.pending`         | `mutationId`                                                  | Existuje, dokud změna čeká na commit (nejvýš jedna).                                       |
| `inventory.use_cooldown`    | `readyAtMs`                                                   | Kdy smí hráč použít další spotřební předmět (`balance.inventory.use_cooldown_s`, sdílené). |
| `inventory.deferred_intent` | `type`, `payload`, `sinceTick`                                | M4.10: hráčský příkaz odložený za změnou na pozadí (nejvýš jeden na entitu).               |

## Příkazy

Hráčské příkazy (actor = entita hráče) mají společný začátek: actor null → `forbidden`; payload
(Zod) → `invalid_payload`; actor bez `Inventory` → `invalid_actor`; `Dead` → `dead`; čekající
změna → `busy`. M4.10 (ADR 0035 §7, oprava z revize): když čeká jen změna **na pozadí**
(automatické sebrání kořisti, `MutationDraft.background`) a žádný jiný příkaz hráče nečeká,
příkaz se neodmítne, ale uloží jako `DeferredIntent` a odpoví `ok`; systém
`inventory.resume_deferred` ho spustí, jakmile žádná změna nečeká (dřív než automat nároku další
kořist). Dokud záměr čeká, je každý další příkaz `busy`, i když se změna na pozadí právě uložila
(potvrzení přišlo ve stejném ticku před ním): nic ho nepředběhne. Úspěch znamená jen „změna naplánována“; projeví se až po commitu. Sedící
postava (M4.8, modul `rest`) smí všechny hráčské příkazy a sedí dál: žádný z nich nehýbe ani
neútočí, takže podle pravidel vstání (ADR 0025 §8) nikoho nezvedne (`docs/modules/rest.md`).

| Typ příkazu         | Payload           | Zdroj (C→S)    | Další kontroly (v pořadí)                                                                                                                                                                                                       | Operace                                                                                     |
| ------------------- | ----------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `inventory.equip`   | `{instanceId}`    | `item_equip`   | instance v `bag:*` (`not_found`); předmět má `slot` (`not_equippable`); třída smí (`wrong_class`); `req_level ≤ Level` (`level_too_low`)                                                                                        | prázdné místo → `move`, jinak `swap` s nasazeným                                            |
| `inventory.unequip` | `{slot, toSlot?}` | `item_unequip` | `equip:<slot>` obsazené (`not_found`); `toSlot` platné a prázdné, jinak první volné místo; žádné → `bag_full`                                                                                                                   | `move`                                                                                      |
| `inventory.move`    | `{from, to}`      | `item_move`    | obě místa jsou `bag:*` v tašce a různá (`invalid_payload`); `from` obsazené (`not_found`)                                                                                                                                       | prázdné → `move`; stejný stohovatelný předmět s místem → `add` n + `remove` n; jinak `swap` |
| `inventory.destroy` | `{instanceId}`    | `item_destroy` | instance kdekoli (`not_found`)                                                                                                                                                                                                  | `remove` celé množství                                                                      |
| `inventory.use`     | `{instanceId}`    | `item_use`     | instance v tašce (`not_found`); spotřební s `use` (`not_usable`); `req_level` (`level_too_low`); cooldown (`cooldown`); vlastní souboj už další nedovolí (`draughts_spent`, PV1, až jako poslední); HP (MP) plné (`not_needed`) | `remove` 1 + efekt; nastaví `UseCooldown` (při selhání DB se vrátí)                         |

Systémové příkazy (actor musí být null, jinak `forbidden`):

| Typ příkazu        | Payload                                                                      | Kdo ho posílá                                                                                                                                                                                                                                          | Chování                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------ | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inventory.grant`  | `{entity, itemId, qty, sourceRef?}`                                          | GM `/gm give` (server)                                                                                                                                                                                                                                 | entita s `Inventory` (`invalid_actor`); předmět nebo měna (`unknown_item`); nečeká změna (`busy`); `planGrant` (`bag_full`) → změna `gm_grant` s `gained` a `sourceRef`.                                                                                                                                                                                                                                                                                                                                                |
| `inventory.commit` | `{mutationId, ok, revision, created}` nebo `{mutationId, ok: false, reason}` | server po DB transakci                                                                                                                                                                                                                                 | Neznámé id → `unknown_mutation` (bez události). Jinak se změna vyřadí z čekajících. `ok`: entita existuje a `revision === expectedRevision` → `applyInventoryOps` s id z `created` → uloží, `inventory.equipment_changed` za každé změněné `equip:*`, nový `GearBonus` + `refreshStats`, efekt (`restoreVitals`, `inventory.item_used`), nakonec `inventory.committed {applied: true}`. Entita pryč / jiná revize / lokální selhání → `committed {applied: false}`. `ok: false` → `inventory.mutation_failed {reason}`. |
| `inventory.reload` | `{entity, snapshot}`                                                         | server po `conflict`, po `db_error` (odpověď se mohla ztratit; truhly čte po svém `features/chest`; nepovedené čtení opakuje automatické ukládání) a po návratu postavy, jejíž obraz je starší než DB (odchod + okamžitý návrat, revize correctness-1) | Čeká-li změna → `busy`; server ho zopakuje, jakmile nic nečeká, i když změna skončila v témže kroku. Jinak nahradí obraz, přepočte výstroj a staty, emituje `equipment_changed` za změněná místa a `inventory.reloaded`.                                                                                                                                                                                                                                                                                                |

## Události

| Událost                        | Payload                                                    | Kdo ji emituje                   | Kdo poslouchá                                                |
| ------------------------------ | ---------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------ |
| `inventory.loaded`             | `{entity, characterId, revision}`                          | odběr `presence.player_entered`  | testy, `autoCommitInventory`                                 |
| `inventory.mutation_requested` | `{mutation}`                                               | `requestMutation`                | server (`InventoryRepository.apply`), testovací služba       |
| `inventory.committed`          | `{mutation, entity, applied, revision, changed, currency}` | `inventory.commit`               | server (`inventory_delta`), `loot` (odstraní drop)           |
| `inventory.mutation_failed`    | `{mutation, reason}`                                       | `inventory.commit` s `ok: false` | server (`inventory_rejected`, reload), `loot` (uvolní claim) |
| `inventory.equipment_changed`  | `{entity, slot, itemId \| null}`                           | commit, reload                   | server (`PlayerState.weapon/offhand`)                        |
| `inventory.item_used`          | `{entity, itemId, kind, amount}`                           | commit změny `use`               | server, testy                                                |
| `inventory.reloaded`           | `{entity, revision}`                                       | `inventory.reload`               | server (celá zpráva `inventory`)                             |
| `inventory.intent_rejected`    | `{entity, type, payload, reason}`                          | `inventory.resume_deferred`      | server (`inventory_rejected` jako u odmítnutého příkazu)     |

## Odběry

- `presence.player_entered` → `Inventory` ze `event.inventory` (bez něj prázdný s revizí 0;
  položky s místem mimo současnou velikost tašky zůstávají – pravdou je DB), `inventory.loaded`.
  Staty s výstrojí už spočítal `vitals` (dřívější modul) ze stejného snímku.

## Systémy

| Systém                      | Fáze, pořadí | Co dělá                                                                                                                                                                                                                                                            |
| --------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `inventory.resume_deferred` | update, 19   | M4.10: pro entity s `DeferredIntent` bez čekající změny (vzestupně podle id) odebere záměr a spustí jeho handler s původním payloadem (všechny kontroly znovu); odmítnutí → `inventory.intent_rejected`. Běží před `loot.approach` (20) a `loot.auto_pickup` (21). |

## Data a balanc

- Předměty: `content/items/*.yaml` (`slot`, `classes`, `req_level`, `stats`, `use`, `stackable`).
- `balance.inventory`: `slots` 40, `max_stack` 999, `use_cooldown_s` 10; `balance.currency.id`
  (`currency.gold`, zlaťáky).

## Testy

- `inventory/inventory.test.ts` (seed 42, `testing/inventory-fixture.ts`, falešná služba
  `autoCommitInventory`): načtení a řazení, staty s výstrojí při spawnu, `planGrant` (stohy, volná
  místa, měna, nevejde se), request/commit (bez optimistického stavu, id ze služby,
  `unknown_mutation`, nesouhlas revize, commit po odchodu hráče), equip/swap a všechna odmítnutí,
  unequip (`toSlot`, náhradní místo, `bag_full`), move (přesun, sloučení i částečné, swap,
  neplatné klíče), destroy (i nasazené výstroje), use (léčení s ořezem, `req_level`, cooldown, `not_needed`,
  vrácení cooldownu po selhání DB), grant, reload (i `busy`), ledger == stav, determinismus.
- Falešná InventoryService `autoCommitInventory(sim, {delayTicks})` z `@ronnage/sim/testing`
  (paměťová DB, ledger, klíče lootu `run:<lootId>`, id `00000000-0000-4000-8000-<čítač>`,
  `failNext`, `setDelayTicks`, `ledgerOf`, `snapshotOf`, `lootKeys`).
- sim-runner: scénář `loot` a invarianty `ledger_matches_inventory`, `loot_committed_once`,
  `no_stale_claim`, od M4.10 `loot_lifetime` (`tools/sim-runner/src/invariants.ts`,
  `createInventoryInvariants`).
- M4.10 (ADR 0035): automatické sbírání (`loot.auto_pickup`, `docs/modules/loot.md`) nemá vlastní
  cestu do inventáře: každý drop je jedna změna `loot` přes `requestMutation`, pravidlo jedné
  čekající změny na postavu je jeho fronta (další drop až v ticku commitu) a `isInventoryBusy`
  zůstává jediný zámek. Oprava z revize (correctness-1): automatické nárokování je změna na pozadí
  (`background: true`) a hráčský příkaz za ní čeká (`DeferredIntent`, `inventory.resume_deferred`)
  místo `busy`, takže pití lektvaru z lišty hned po zabití se neztratí.

## M5.1 – odměny událostí (ADR 0033)

- Nový důvod mutace a ledgeru **`event_reward`** (`InventoryMutationReason`, DB `LEDGER_REASONS`,
  migrace `0010_m5_1_events`). Mutaci žádá modul `events` přes `planGrant` + `requestMutation`
  (nikdy přímý zápis): peníze (`balance.currency.id`) a nejvýš jeden předmět v jedné mutaci,
  `gained` pro `inventory_delta`, `sourceRef` `event:<eventId>#<runId>`.
- `InventoryMutation.eventReward {runId, eventId}` (kopíruje ho `requestMutation` z `MutationDraft`):
  server z něj odvodí klíč `event:<instance roomu>:<runId>:<characterId>` (`InventoryApplyInput
.lootKey`), takže druhý zápis téže odměny skončí `already_claimed`, který `events` bere jako
  doručení.
- Falešná InventoryService `autoCommitInventory` (`@ronnage/sim/testing`) od M5.1 drží i tento
  klíč (`event:<runId>:<characterId>` v `lootKeys()`), takže se v testech a v sim-runneru chová
  jako skutečná služba.

## M4.11 – smazané postavy (ADR 0042)

- Mazání postavy je měkké (`character.deleted_at`): `item_instance`, měna, `item_ledger`
  a `loot_claim` smazané postavy zůstávají beze změny (ledger je jen pro přidávání), smažou se jen
  její řádky `character_hotbar`. Smazaná postava se už nespawnuje (vstup 4005), takže modul
  `inventory` ji nikdy nenačte a nic za ni nežádá.
- CLI `inventory` (jen čtení): `InventoryCharacterRef.deletedAt`; jméno najde nejdřív živou
  postavu, jinak naposledy smazanou (jména se po smazání opakují), UUID kteroukoli; `show`,
  `ledger` a `verify` vypíšou za jménem `(deleted <čas>)`, JSON má `deletedAt`. `verify` bez
  postavy kontroluje i smazané postavy (součet ledgeru musí dál odpovídat drženým předmětům).
- Testy: `inventory-cli.test.ts` (označení smazané postavy), `character-delete.db.test.ts`
  (předměty a ledger po smazání beze změny, `verify` ok, hledání podle jména dává přednost živé).

**R3:** `InventoryMutation.answer` (důvod `use`) = svíčka za jinou odpověď; táž transakce zapíše `character.answer`, takže jedno bez druhého nezůstane; co po ní následuje, ví modul `answers` ([branches.md](branches.md)). Její selhání hráči neřekne `inventory_rejected`, ale `branch_rejected`.
