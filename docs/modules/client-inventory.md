# Inventář, výbava a kořist v klientovi (`apps/client`, M5)

> Nejde o herní modul simulace (`packages/sim`), ale o část klienta: panel inventáře (`I`),
> tooltipy s porovnáním, potvrzení zničení, kořist na zemi s popisky, sbírání (`G`, klik na
> popisek), oznámení „Získáno: …“, řádky v Deníku, zbraň v ruce postavy a hvězdička vzácných tvorů.
> Specifikace: [docs/milestones/M5.md](../milestones/M5.md) §3, §5.4, §8–§10, rozhodnutí:
> [ADR 0027](../adr/0027-inventory-ledger.md) (inventář a ledger) a
> [ADR 0028](../adr/0028-loot-rights.md) (kořist a právo na ni), drát:
> `packages/protocol/src/inventory.ts`, simulace: [inventory.md](inventory.md), [loot.md](loot.md).
> Navazuje na skořápku ([client-shell.md](client-shell.md): překryvy, pořadí `Esc`), chat
> ([client-chat.md](client-chat.md): Deník, `/gm`) a registr kláves ([client-nav.md](client-nav.md)).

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

## Známá omezení

- Panel je modální překryv: s otevřeným inventářem se nechodí ani nesbírá (`G`), jako u mapy.
- Během odpočtu údržby (P1.2, banner nahoře uprostřed) začíná panel pod bannerem a končí nad
  chatem; je pak nižší a obsah se posouvá (`inventory.css`, ověřeno při 1280 × 720).
- Zbraň na kvalitě `low` (procedurální postava) se nekreslí; v lobby výchozí zbraň třídy.
- Dělení stohů, vyhazování na zem a obchod nejsou (M5 §1 Cut, M6).
- Předměty nejdou dát na konfigurovatelnou lištu M7 (sloty jsou jen akce a dovednosti), lektvar
  se pije z inventáře. Viz `docs/modules/client-skills.md` (Omezení).
