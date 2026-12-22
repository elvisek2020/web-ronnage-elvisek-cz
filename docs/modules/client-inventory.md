# Inventář, výbava a kořist v klientovi (`apps/client`, M5, M4.10)

> Nejde o herní modul simulace (`packages/sim`), ale o část klienta: panel inventáře (`I`),
> tooltipy s porovnáním, potvrzení zničení, kořist na zemi s popisky, sbírání (`G`, klik na
> popisek), oznámení „Získáno: …“, řádky v Deníku, zbraň v ruce postavy a hvězdička vzácných tvorů.
> Specifikace: [docs/milestones/M5.md](../milestones/M5.md) §3, §5.4, §8–§10, rozhodnutí:
> [ADR 0027](../adr/0027-inventory-ledger.md) (inventář a ledger) a
> [ADR 0028](../adr/0028-loot-rights.md) (kořist a právo na ni), drát:
> `packages/protocol/src/inventory.ts`, simulace: [inventory.md](inventory.md), [loot.md](loot.md).
> Navazuje na skořápku ([client-shell.md](client-shell.md): překryvy, pořadí `Esc`), chat
> ([client-chat.md](client-chat.md): Deník, `/gm`) a registr kláves ([client-nav.md](client-nav.md)).
>
> **M4.10** ([docs/milestones/M4.10.md](../milestones/M4.10.md) §8, [ADR 0035](../adr/0035-auto-loot-short-drops.md),
> [ADR 0036](../adr/0036-hotbar-items.md)): automatické sbírání kořisti (nastavení, `set_auto_loot`,
> tichý řádek „batoh je plný“), výraznější kořist na zemi (paprsek, kroužek, větší popisky, blikání
> před zmizením po 15 s) a použitelné předměty na liště akcí (viz níže).

## Účel

Klient jen zobrazuje a posílá záměry. O všem rozhoduje server: kdo smí kořist sebrat, jestli se
vejde do batohu, jestli postava předmět unese (povolání, úroveň), co se stane při přetažení.
Pohled klienta na inventář se mění **jen** zprávami `inventory` (celý stav) a `inventory_delta`
(jedna potvrzená DB transakce); žádný optimistický stav, žádná předpověď (ADR 0027). Veškerý text
jde do DOM přes `textContent`, barvy vzácnosti přes CSS proměnnou `--rarity-color` nastavenou ze
skriptu (CSP).

## Soubory

| Oblast           | Soubor (`apps/client/src/`)                                                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Katalog předmětů | `inventory/item-catalog.ts` – `bakedItemCatalog()` z `__ITEM_CATALOG__`, `catalogItem`, `itemDisplayName`, `currencyAmountText`, `TEST_ITEM_CATALOG`         |
| Model inventáře  | `inventory/inventory-model.ts` – `InventoryModel` (celý stav, delty s kontrolou revize, příznak `busy`), klíče míst `bag:<n>` / `equip:<slot>`               |
| Model kořisti    | `inventory/loot-model.ts` – `LootModel`, `isMine`, `lootLabel`, `lootLabelVisible`, `rarityColor`                                                            |
| Tooltip          | `inventory/tooltip-model.ts` – `tooltipOf`, `statLines`, `compareItems` (▲/▼), `requirementsOf`, `actionsOf`, `primaryAction`                                |
| Přetahování      | `inventory/panel-rules.ts` – `dropIntent` (pravidla §10.2)                                                                                                   |
| Záměry           | `inventory/inventory-net.ts` – `InventoryNet` (`equip`, `unequip`, `move`, `destroy`, `use`, **`pickupNearest()`**, **`pickupAt(entityId)`**)                |
| Řadič            | `inventory/inventory-controller.ts` – `InventoryController` (zprávy → modely, oznámení, Deník, zvuky, panel)                                                 |
| Kontrola zpráv   | `net/inventory-messages.ts` – `toInventory`, `toInventoryDelta`, `toInventoryRejected`, `toLootRejected`                                                     |
| Stav zóny        | `net/zone-state.ts` – mapa `state.loot` (`LootSnapshot`, nepovinné `lootAdded/Changed/Removed`)                                                              |
| Spojení          | `net/connection.ts` – `onInventory`, `onInventoryDelta`, `onInventoryRejected`, `onLootRejected`                                                             |
| Panel            | `ui/inventory/inventory-panel.ts`, `item-tooltip.ts`, `item-icons.ts` (vlastní SVG ikony kreslené v kódu), `destroy-dialog.ts`, `loot-toast.ts`, `index.ts`  |
| Styly            | `ui/inventory/inventory.css` (panel, tooltip, dialog, oznámení, popisky kořisti, vzácní tvorové)                                                             |
| Kořist ve světě  | `render/loot.ts` – `LootFigures` (pytlíky, hromádky mincí, popisky, Alt) + háčky ve `render/world-view.ts` (`upsertLoot`, `setLootClick`, `lootIdAt`)        |
| Zbraň v ruce     | `render/figures/appearance-render.ts` – `equippedGearOf`, `resolveLook(…, equipped)`; `render/players.ts` předá `PlayerSnapshot.weapon/offhand`              |
| Vzácní tvorové   | `render/mobs.ts` – hvězdička a barva `rareMobColor` (`.nameplate--rare`)                                                                                     |
| M4.10 auto loot  | `inventory/auto-loot.ts` – `AutoLootSender` (odesílání `set_auto_loot` pod limitem 2/s); řádek Deníku v `InventoryController.onLootRejected` (`auto`)        |
| M4.10 značky     | `render/loot-beams.ts` – `LootMarkers` (sdílené geometrie, materiál na vzácnost × tón), `markerTone`, `expiryFade`, `blinkFactor`, `lootMarkerQuality`       |
| M4.10 lišta      | `ui/hotbar-item-slot.ts` (čistý model slotu s předmětem), `inventory/item-cooldown.ts` (`ItemCooldown`), `ui/inventory/bar-drag-bridge.ts` (tažení na lištu) |
| Klávesy          | `input/keymap.ts` (akce `pickup` G, `inventory` I, pevné řádky `loot_click`, `loot_labels`), `input/inventory-keys.ts` (vlastní posluchač)                   |
| Deník a GM       | `chat/journal.ts` (`journalOfInventoryDelta`), `chat/chat-controller.ts` (`addJournal`, překlad `item` v `gm_result`), `chat/slash-commands.ts` (`/gm give`) |

Logika je v čistých modulech bez DOM (`inventory/*`, `net/inventory-messages.ts`,
`input/inventory-keys.ts`) a testuje se ve Vitestu v prostředí node; DOM a CSS2D jsou tenké lepidlo.

## Co hráč vidí

- **Kořist na zemi.** Malé nízkopolygonové pytlíky (mince pro peníze) u mrtvoly, tónované
  a jemně zářící barvou vzácnosti, vzácné a epické mají slabý světelný sloup. Popisek nad nimi:
  vlastní (nebo už volná) kořist barvou vzácnosti (`Vlčí kožešina ×3`, `37 zlaťáků`), cizí
  chráněná kořist šedě s „(cizí)“. Výchozí: popisky jen vlastní kořisti do 40 m; **podržený Alt**
  ukáže všechny (i cizí). Klik na popisek (levým i pravým) = sebrat (postava případně dojde).
- **`G`** sebere nejbližší kořist, kterou smí sebrat (server vybere, případně dojde).
- **Oznámení** „Získáno: 2× Ušákova srst“ / „Získáno: 12 zlaťáků“ (nejvýš 3 nad sebou, 3 s) a stejné
  řádky v záložce Deník; použití a zničení zapíše „Použito / Zničeno: …“. Při sebrání zazní
  existující zvuk rozhraní (`GameAudio.ui('click')`), žádný nový soubor.
- **Inventář (`I`)** jako překryv: výbava vlevo (hlava, pravá ruka, tělo, levá ruka, ruce, nohy,
  chodidla), batoh 8 × 5 vpravo, peníze dole. Najetí myší ukáže tooltip (název barvou vzácnosti,
  typ a místo, bonusy, porovnání ▲ zeleně / ▼ červeně s nasazeným předmětem téhož místa, požadavky
  červeně, když nejsou splněné). Pravé tlačítko nebo dvojklik = nasadit / sundat / použít. Klik
  předmět vybere a pod mřížkou nabídne akce včetně „Zničit“ (potvrzovací dialog, `Delete` ho otevře
  taky). Přetažení: batoh → batoh přesun (slučování a výměnu udělá server), batoh → vlastní místo
  výbavy nasazení, výbava → batoh sundání. Během čekání na odpověď jsou akce vypnuté („Ukládám…“).
  `Esc`, klik mimo panel, „Zavřít“ i `I` panel zavřou.
- **Zbraň v ruce** podle `PlayerState.weapon/offhand` (vidí ji všichni): předmět s `visual`
  ukáže svůj model (`asset.weapon_cudgel`, `asset.staff`, `asset.shield_round`), prázdná ruka nic,
  předmět bez modelu výchozí model třídy. Kvalita `low` kreslí procedurální postavu bez zbraní
  (jako dosud). Lobby dál ukazuje výchozí zbraň třídy (GET `/api/characters` výbavu nevrací).
- **Vzácní tvorové** mají před jménem hvězdičku a jméno barvou `balance.ui.rare_mob_color`.

## Pravidla

- **Revize.** Delta musí nést `známá + 1`. Jinak ji model nepoužije (`gap` / `stale`), řadič mezeru
  zapíše do diagnostického bufferu (`errors.record('error', …, 'inventory')`, přiloží se k hlášení
  chyby) a nic si neříká; čeká na další celé `inventory`. Před prvním `inventory` se delty ignorují.
- **Busy.** Jeden požadavek `item_*` naráz (jako jedna čekající mutace na serveru); příznak zruší
  delta, celé `inventory`, `inventory_rejected` nebo po `BUSY_TIMEOUT_MS` (4 s, zpráva zahozená
  rate limitem nemá odpověď). Sbírání kořisti busy nepoužívá.
- **`seq` sbírání.** `pickupAt` / `pickupNearest` berou `seq` ze sdíleného čítače záměrů pohybu
  (`App.moveSeq`, `nextMoveSeq`), stejně jako `attack`: přibližovací `path` se stejným `seq` postava
  následuje, starší odpovědi se zahazují. Před odesláním převezme řízení od kláves WASD.
- **Klávesy.** `pickup` a `inventory` jsou v registru (výchozí G a I). Vydání s M7 zvedá
  nastavení jednou na `version` 5 pro M5 i M7: migrace v4 → v5 dá nejdřív těmto akcím jejich
  klávesu (`ADDITIVE_ACTIONS`, jen když ji nepoužívá jiná akce) a pak akcím M7
  (`migrateBindingsToV5`, `docs/modules/client-skills.md`). Stisky zpracovává `input/inventory-keys.ts` vlastním
  posluchačem (ne `pointer.ts`): nic při psaní, s Ctrl/Alt/Meta ani při autorepeat; `I` zavře
  otevřený panel i jako překryv, otevře ho jen ve světě bez jiného překryvu; `G` jen ve světě.
- **Popisky.** `lootLabelVisible`: s Altem vše, jinak jen „moje“ (nechráněný drop, nebo chráněný s `ownerId` = vlastní entita; chráněný s `ownerId` 0 patří postavě, která v zóně není)
  do `NAMEPLATE_MAX_DISTANCE_M`. Popisky jdou do sdíleného rozmísťování jmenovek
  (`NameplateDeclutter`), takže se nepřekrývají. Alt se sleduje na `window` (`keydown`/`keyup`
  AltLeft/AltRight, `blur` ho shodí); levý Alt mimo textová pole dostane `preventDefault`
  (Firefox by jinak otevřel nabídku), pravý nikdy (AltGr píše znaky).
- **GM.** `/gm give Jméno item.id [počet]` (počet 1–999, výchozí 1, id se převede na malá
  písmena); výsledek `ui.gm.result.given` přeloží `params.item` přes katalog (`itemName`).

## Napojení na M4.8 (myš na kořist, hotovo při sloučení)

Klik myší na kořist ve světě jde stejnou cestou jako klik na tvora (`input/pointer.ts`,
`input/click-intent.ts`, `docs/modules/client-mouse.md`):

1. **Výběr:** `WorldView.pick` zahrnuje i `LootFigures.pickCandidates({mineOnly: true})`, tedy jen
   kořist, kterou vlastní postava smí sebrat (`isMine`). Cizí chráněná kořist se kliknout nedá:
   server by ji odmítl (`not_owner`) dřív, než postava udělá krok, takže klik projde na zem nebo
   tvora za ní. Vlastní kořist při plné tašce se kliknout dá (hláška `inventory_full`). O tom, co se trefí, rozhoduje
   čistá funkce `preferLootHit` (`util/targeting.ts`): kořist vyhraje, když je na paprsku blíž,
   když nic jiného zasaženo nebylo, nebo když je před ní mrtvola (drop leží u mrtvoly, kterou jde
   jen vybrat). Živý tvor stojící před kořistí vyhrává, takže útok kliknutím funguje dál.
   `WorldView.lootIdAt` zůstává jako samostatný dotaz jen na kořist.
2. **Druh:** `App.classifyEntity` vrátí pro id ze `state.loot` druh `loot` (id entit se
   s moby ani hráči nepřekrývají).
3. **Levý klik na kořist** = záměr `pickup` → `App.pickupAt(entityId)` (levý = jednat, jako útok
   na tvora; omezovač kliků na zem se vyprázdní, aby postava neodešla jinam).
4. **Pravý klik bez tažení** = `interact` → `App.interact(entityId)`: kořist sebere
   (`pickupAt`, omezovač kliků na zem se vyprázdní jako u levého kliku), jinak výběr cíle
   a jednorázová poznámka `ui.mouse.interact_soon`; M6 sem přidá dialog s NPC.
5. **Popisek kořisti** leží ve vrstvě popisků nad plátnem. Levý klik na něj sebere (`setLootClick`
   → `pickupAt`). Pravý stisk popisek nechá probublat: nese `data-loot-id`, takže `pointer.ts`
   z pravého kliknutí udělá `interact` na ten drop, z tažení pravým otáčení kamery a kontextové
   menu prohlížeče potlačí.

`G`, klik na popisek a Alt + klik na popisek fungují beze změny. Případy `pickup` a `inventory`
zůstávají ve vlastním posluchači `input/inventory-keys.ts` (přesun do `pointer.ts` je volitelný).

## M4.10: automatické sbírání kořisti

- Nastavení **„Automaticky sbírat kořist“** (`controls.autoLoot`, výchozí zapnuto, Nastavení →
  Ovládání, nápověda `ui.auto_loot.setting_hint {radius}` s poloměrem z
  `ItemCatalog.loot.autoPickupRadiusM`). Zdrojem pravdy je klient: po každém `self` (spawn,
  převzetí, obnovení spojení) a při každé změně nastavení pošle `set_auto_loot {on}`
  (`App.syncAutoLoot`, `AutoLootSender` drží odstup pod limitem serveru 2/s, posílá jen nejnovější
  hodnotu, hodnotu vrácenou zpět před odesláním zahodí). Server preferenci neukládá.
- Samotné sbírání dělá server (sim `loot.auto_pickup`, do 3,5 m, bez chůze, stejnou transakcí
  a ledgerem jako ruční sebrání). Klient nic nepředpovídá: sebraná kořist přijde běžnou
  `inventory_delta {reason: 'loot'}` se `gained`, takže oznámení „Získáno: …“, řádek Deníku i zvuk
  jsou stejné jako u ručního sebrání.
- Plný batoh: server pošle nejvýš jednou na drop `loot_rejected {reason: 'inventory_full', auto:
true}` (`toLootRejected` příznak zachová). Klient z něj udělá jen **tichý řádek Deníku**
  `ui.auto_loot.bag_full {item}` (název dropu z `LootModel`, u peněz částka, u stohu `název ×počet`;
  neznámý drop → obecné `error.loot.inventory_full`), bez oznámení v HUD a bez zvuku, a navíc ho
  deduplikuje podle `lootId` (zapomene ho při zmizení dropu a v nové místnosti). Ruční odmítnutí
  (`G`, klik) dál ukazuje oznámení. Od opravy z revize posílá server s `auto` i `failed` (DB
  automatický claim odmítla, automat ho už nezkusí) a `claimed`; klient je ukáže stejně tiše jako
  řádek Deníku s textem `i18nKey`, jednou na drop. Příkaz inventáře nebo ruční sebrání během
  ukládání automatického claimu server neodmítne `busy`, ale odloží (klient nic neopakuje).
- Ruční sbírání (`G`, levý klik, pravý klik, klik na popisek) funguje beze změny.

## M4.10: kořist na zemi

- **Paprsek** nad každým dropem v barvě vzácnosti (výška a jas podle vzácnosti: běžná nízký
  a slabý, epická vysoký), jen na kvalitě `medium`/`high` (`RenderQuality.lootBeams`). Nahradil
  sloup M5 u vzácné a epické kořisti. **Kroužek** na zemi svítí na všech kvalitách. Figura se na
  `medium`/`high` pohupuje a otáčí, na `low` stojí (`lootMotion`). Přepnutí kvality se projeví hned
  (`LootFigures.setQuality`). Od M6.2 kroužek leží na svahu (`layRingOnGround`, znovu jen při změně
  výšky terénu pod dropem) a má `polygonOffset`, takže se jeho horní část nezanoří; paprsek zůstává
  svislý.
- Rozpočet: dvě sdílené geometrie na celou stránku a jeden materiál na vzácnost × tón (`normal`,
  `dim`, `expiring`), takže drop přidá nejvýš dvě meshe a žádný materiál ani texturu
  (`loot-beams.test.ts` hlídá cache).
- **Cizí chráněná kořist** (`isProtected` a `ownerId` není vlastní postava) má ztlumený paprsek
  a kroužek (`DIM_FACTOR` 0,35) i popisek (kurzíva, průhlednost) a v tooltipu
  `ui.loot_ground.protected_other`.
- **Mizení:** server nastaví `LootState.expiring` posledních `expiry_warning_s` (5 s) z celkových
  15 s. Klient od příchodu příznaku dropem bliká (2 Hz, `blinkFactor`) a stmívá ho na 30 %
  (`expiryFade`, paprsek a kroužek se zužují, popisek bliká přes `style.opacity`); v tooltipu
  `ui.loot_ground.expiring`. Žádná synchronizace hodin (jednorázový příznak, ADR 0035 §4).
- **Popisky** jsou větší (13 px, okraj a záře v barvě vzácnosti), `název ×počet` u stohů. Každý drop
  do `ItemCatalog.loot.labelRadiusM` (6 m) od vlastní postavy ukazuje popisek vždy (i cizí chráněný,
  ztlumený); vlastní kořist do vzdálenosti jmenovek jako dřív; Alt ukáže všechny (beze změny).
  Rozmístění řeší dál sdílené rozmístění jmenovek.

## M4.10: předměty na liště akcí

- Slot lišty může držet **šablonu použitelného předmětu** (`{type: 'item', id}`, jen předměty
  s `use`, tj. lektvary a tonika). Model `itemSlotModel` (`ui/hotbar-item-slot.ts`): ikona, počet
  kusů v batohu (součet všech stohů, výbava se nepočítá), první stoh (nejnižší `bag:<n>`),
  zašednutí při 0 kusech (záznam zůstává), zakázáno i pro mrtvou postavu, odpočet sdíleného
  přebíjení předmětů. `action-bar.ts` z něj jen udělá slot druhu `item` (odznak počtu, barva
  vzácnosti, třída `action-slot--none-left`, styly `ui/styles/hotbar-items.css`).
- Stisk slotu (klávesa lišty nebo klik) = `App.useItemSlot`: najde první stoh a pošle běžné
  `item_use {instanceId}` přes `InventoryNet` (jedna žádost naráz, zrcadlený rozpočet
  `INVENTORY_MUTATION_RATE_LIMIT`). Žádný kus → oznámení `ui.hotbar_item.none_left`; běžící
  přebíjení → text serveru `error.inventory.cooldown {seconds}`.
- Přebíjení (`ItemCooldown`): potvrzené `inventory_delta {reason: 'use'}` spustí celé
  `ItemCatalog.useCooldownS`, `inventory_rejected {action: 'use', reason: 'cooldown',
params.seconds}` zbývající čas opraví, každé `self` ho zapomene. Na liště jde pod klíčem
  `ITEM_COOLDOWN_KEY` mezi časovače dovedností, takže se HUD překresluje stejně jako u dovedností.
- Na lištu se předmět dostane **tažením** z batohu (jen použitelný předmět v `bag:<n>`; panel je
  modální překryv, proto `bar-drag-bridge.ts` po dobu tažení pustí ukazatel přes překryv a zruší
  `inert` u předků lišty, po `dragend` vše vrátí) nebo tlačítkem **„Na lištu“** v řádku akcí
  vybraného předmětu (první prázdný slot, při plné liště `ui.hotbar_item.bar_full`). Oba způsoby
  pošlou `hotbar_set`; server vybavení odmítne `hotbar_rejected not_usable`
  (`error.hotbar_not_usable`), neznámý předmět `invalid`.

## Testy

`net/inventory-messages.test.ts`, `inventory/inventory-model.test.ts`, `loot-model.test.ts`,
`tooltip-model.test.ts`, `panel-rules.test.ts`, `inventory-net.test.ts`,
`inventory-controller.test.ts`, `input/inventory-keys.test.ts`, doplněné
`net/zone-state.test.ts`, `net/connection.test.ts`, `input/keymap.test.ts`,
`input/world-keys.test.ts`, `chat/journal.test.ts`, `chat/slash-commands.test.ts`,
`chat/chat-controller.test.ts`, `render/figures/appearance-render.test.ts`,
`render/loot.test.ts` (výběr jen dropů, které smí vlastní postava sebrat, `data-loot-id`, levý
stisk na popisku zastaví, pravý probublá), `input/pointer-mouse.test.ts` (levé i pravé na kořist,
pravé kliknutí a tažení z popisku, kontextové menu, omezovač).

M4.10: `inventory/auto-loot.test.ts` (odesílání po `self`, odstup pod 2/s, vrácená hodnota),
`inventory/item-cooldown.test.ts`, `ui/hotbar-item-slot.test.ts` (počet, první stoh, zašednutí,
odpočet, model lišty s předmětem pro 5 i 10 slotů, tooltip, tažení s předmětem),
`render/loot-beams.test.ts` (kvalita, tóny, výšky, stmívání a blikání, cache materiálů),
doplněné `render/loot.test.ts` (paprsky podle kvality a za běhu, ztlumení, mizení, popisky do 6 m),
`inventory/loot-model.test.ts` (`lootLabelVisible` s poloměrem, `lootLabelHints`),
`inventory/inventory-controller.test.ts` (tichý řádek plného batohu jednou na drop) a
`net/inventory-messages.test.ts` (příznak `auto`).

## Známá omezení

- Panel je modální překryv: s otevřeným inventářem se nechodí ani nesbírá (`G`), jako u mapy.
- Během odpočtu údržby (P1.2, banner nahoře uprostřed) začíná panel pod bannerem a končí nad
  chatem; je pak nižší a obsah se posouvá (`inventory.css`, ověřeno při 1280 × 720).
- Zbraň na kvalitě `low` (procedurální postava) se nekreslí; v lobby výchozí zbraň třídy.
- Dělení stohů, vyhazování na zem a obchod nejsou (M5 §1 Cut, M6).
- M4.10: na lištu jdou jen použitelné předměty (vybavení ne). Přebíjení předmětů po obnovení
  spojení klient nezná, dokud předmět znovu nepoužije nebo nedostane odmítnutí `cooldown`.
- M4.10: tažení z inventáře na lištu je jen pro myš (HTML5); na dotykových zařízeních slouží
  „Na lištu“. Automatické sbírání nemá filtr vzácnosti a nikdy nechodí (sbírá do 3,5 m).
