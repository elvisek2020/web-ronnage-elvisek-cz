# Modul `inventory`

Kód: `packages/sim/src/modules/inventory/`. Rozhodnutí: [ADR 0027](../adr/0027-inventory-ledger.md),
specifikace: [M5 §4.4](../milestones/M5.md).

## Účel

Paměťový obraz inventáře každého hráče (taška, výstroj na postavě, peníze), plánování každé změny
(nasazení, sundání, přesun, zničení, použití, sebrání lootu přes `loot`, GM dar) a její
uplatnění, **až když ji serverová InventoryService zapsala do databáze** (`inventory.commit`).
Simulace nikdy nemění inventář dřív než databáze (žádný optimistický stav); každá postava smí mít
nejvýš jednu čekající změnu (`busy`). Modul neřeší obchod (M6), sklad ani dělení stohů (M5 je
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

## Veřejné rozhraní (`index.ts`)

| Export                                         | Popis                                                                                                                                                       |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inventoryModule`                              | Definice modulu pro `modules/registry.ts`.                                                                                                                  |
| `Inventory`, `PendingMutation`, `UseCooldown`  | Komponenty (mimo modul jen ke čtení).                                                                                                                       |
| `inventoryOf(world, entity)`                   | Komponenta `Inventory`, nebo `undefined`.                                                                                                                   |
| `inventorySnapshotOf(world, entity)`           | Snímek `{revision, currency, items}` seřazený podle `compareSlotKeys` (server: celá zpráva `inventory`).                                                    |
| `equippedItemOf(world, entity, slot)`          | Předmět v `equip:<slot>`.                                                                                                                                   |
| `isInventoryBusy(world, entity)`               | Čeká změna na commit?                                                                                                                                       |
| `planGrant(ctx, entity, grants)`               | Operace, které vloží předměty/peníze: nejdřív doplní stohy téhož předmětu pod `max_stack` (pořadí míst), pak volná místa vzestupně; null = nevejde se celé. |
| `requestMutation(ctx, entity, draft)`          | Zaregistruje změnu (`busy`, `invalid_actor`), přidělí `mutationId`, přidá `PendingMutation` a emituje `inventory.mutation_requested`.                       |
| `pendingMutations(world)`                      | Čekající změny od nejstarší (server: drain při vypnutí, testy, invarianty).                                                                                 |
| `useCooldownLeftMs(ctx, entity)`               | Ms do dalšího použití spotřebního předmětu (server: `params.seconds` u `cooldown`).                                                                         |
| `INVENTORY_COMMANDS`, `INVENTORY_ERRORS`, typy | Kontrakt (zmražený v M5, `types.ts`).                                                                                                                       |

Soukromý stav modulu je ve `WeakMap<World, …>`: čítač `mutationId` (od 1) a mapa čekajících změn.
Záznam čekající změny přežije odchod entity, takže pozdní commit pořád najde svou změnu (`loot`
pak odstraní sebraný drop).

## Komponenty

| Komponenta               | Pole                                                          | Popis                                                                                      |
| ------------------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `inventory.inventory`    | `characterId`, `revision`, `currency`, `items: {slot → item}` | Kopie stavu DB na `revision`; mění ji jen `inventory.commit` a `inventory.reload`.         |
| `inventory.pending`      | `mutationId`                                                  | Existuje, dokud změna čeká na commit (nejvýš jedna).                                       |
| `inventory.use_cooldown` | `readyAtMs`                                                   | Kdy smí hráč použít další spotřební předmět (`balance.inventory.use_cooldown_s`, sdílené). |

## Příkazy

Hráčské příkazy (actor = entita hráče) mají společný začátek: actor null → `forbidden`; payload
(Zod) → `invalid_payload`; actor bez `Inventory` → `invalid_actor`; `Dead` → `dead`; čekající
změna → `busy`. Úspěch znamená jen „změna naplánována“; projeví se až po commitu. Sedící
postava (M4.8, modul `rest`) smí všechny hráčské příkazy a sedí dál: žádný z nich nehýbe ani
neútočí, takže podle pravidel vstání (ADR 0025 §8) nikoho nezvedne (`docs/modules/rest.md`).

| Typ příkazu         | Payload           | Zdroj (C→S)    | Další kontroly (v pořadí)                                                                                                                | Operace                                                                                     |
| ------------------- | ----------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `inventory.equip`   | `{instanceId}`    | `item_equip`   | instance v `bag:*` (`not_found`); předmět má `slot` (`not_equippable`); třída smí (`wrong_class`); `req_level ≤ Level` (`level_too_low`) | prázdné místo → `move`, jinak `swap` s nasazeným                                            |
| `inventory.unequip` | `{slot, toSlot?}` | `item_unequip` | `equip:<slot>` obsazené (`not_found`); `toSlot` platné a prázdné, jinak první volné místo; žádné → `bag_full`                            | `move`                                                                                      |
| `inventory.move`    | `{from, to}`      | `item_move`    | obě místa jsou `bag:*` v tašce a různá (`invalid_payload`); `from` obsazené (`not_found`)                                                | prázdné → `move`; stejný stohovatelný předmět s místem → `add` n + `remove` n; jinak `swap` |
| `inventory.destroy` | `{instanceId}`    | `item_destroy` | instance kdekoli (`not_found`)                                                                                                           | `remove` celé množství                                                                      |
| `inventory.use`     | `{instanceId}`    | `item_use`     | instance v tašce (`not_found`); spotřební s `use` (`not_usable`); cooldown (`cooldown`); HP (MP) plné (`not_needed`)                     | `remove` 1 + efekt; nastaví `UseCooldown` (při selhání DB se vrátí)                         |

Systémové příkazy (actor musí být null, jinak `forbidden`):

| Typ příkazu        | Payload                                                                      | Kdo ho posílá                                                                                                            | Chování                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------ | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inventory.grant`  | `{entity, itemId, qty, sourceRef?}`                                          | GM `/gm give` (server)                                                                                                   | entita s `Inventory` (`invalid_actor`); předmět nebo měna (`unknown_item`); nečeká změna (`busy`); `planGrant` (`bag_full`) → změna `gm_grant` s `gained` a `sourceRef`.                                                                                                                                                                                                                                                                                                                                                |
| `inventory.commit` | `{mutationId, ok, revision, created}` nebo `{mutationId, ok: false, reason}` | server po DB transakci                                                                                                   | Neznámé id → `unknown_mutation` (bez události). Jinak se změna vyřadí z čekajících. `ok`: entita existuje a `revision === expectedRevision` → `applyInventoryOps` s id z `created` → uloží, `inventory.equipment_changed` za každé změněné `equip:*`, nový `GearBonus` + `refreshStats`, efekt (`restoreVitals`, `inventory.item_used`), nakonec `inventory.committed {applied: true}`. Entita pryč / jiná revize / lokální selhání → `committed {applied: false}`. `ok: false` → `inventory.mutation_failed {reason}`. |
| `inventory.reload` | `{entity, snapshot}`                                                         | server po `conflict` a po návratu postavy, jejíž obraz je starší než DB (odchod + okamžitý návrat, revize correctness-1) | Čeká-li změna → `busy` (její konflikt vyvolá další reload). Jinak nahradí obraz, přepočte výstroj a staty, emituje `equipment_changed` za změněná místa a `inventory.reloaded`.                                                                                                                                                                                                                                                                                                                                         |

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

## Odběry

- `presence.player_entered` → `Inventory` ze `event.inventory` (bez něj prázdný s revizí 0;
  položky s místem mimo současnou velikost tašky zůstávají – pravdou je DB), `inventory.loaded`.
  Staty s výstrojí už spočítal `vitals` (dřívější modul) ze stejného snímku.

## Systémy

Žádné.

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
  neplatné klíče), destroy (i nasazené výstroje), use (léčení s ořezem, cooldown, `not_needed`,
  vrácení cooldownu po selhání DB), grant, reload (i `busy`), ledger == stav, determinismus.
- Falešná InventoryService `autoCommitInventory(sim, {delayTicks})` z `@ronnage/sim/testing`
  (paměťová DB, ledger, klíče lootu `run:<lootId>`, id `00000000-0000-4000-8000-<čítač>`,
  `failNext`, `setDelayTicks`, `ledgerOf`, `snapshotOf`, `lootKeys`).
- sim-runner: scénář `loot` a invarianty `ledger_matches_inventory`, `loot_committed_once`,
  `no_stale_claim` (`tools/sim-runner/src/invariants.ts`).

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
