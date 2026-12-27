# Okno postavy, inventář, výbava a kořist v klientovi (`apps/client`, M5, M4.10, M4.14)

> Nejde o herní modul simulace (`packages/sim`), ale o část klienta: okno postavy (`C`, `I`),
> tooltipy s porovnáním, potvrzení zničení, kořist na zemi s popisky, sbírání (`F`, klik na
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
>
> **M4.14** ([docs/milestones/M4.14.md](../milestones/M4.14.md) §6,
> [ADR 0047](../adr/0047-character-window-camera-tilt.md)): inventář a panel postavy jsou **jedno
> nemodální okno**: vlastnosti, živá postava s výbavou kolem a batoh. Samostatný překryv inventáře,
> panel vlastností na `C` a `bar-drag-bridge.ts` zanikly.

## Účel

Klient jen zobrazuje a posílá záměry. O všem rozhoduje server: kdo smí kořist sebrat, jestli se
vejde do batohu, jestli postava předmět unese (povolání, úroveň), co se stane při přetažení.
Pohled klienta na inventář se mění **jen** zprávami `inventory` (celý stav) a `inventory_delta`
(jedna potvrzená DB transakce); žádný optimistický stav, žádná předpověď (ADR 0027). Veškerý text
jde do DOM přes `textContent`, barvy vzácnosti přes CSS proměnnou `--rarity-color` nastavenou ze
skriptu (CSP).

## Malované ikony (M4.15)

Ikonu předmětu kreslí všude `itemArt(itemId, icon)` z `ui/art-icon.ts`: batoh, výbava, tooltip, potvrzení
zničení, oznámení „Získáno“, lišta akcí, výběr předmětu ve Správě hry, karta odměny a peníze
(`currency.gold`). Odkud ikony jsou a jak je přidat: [assets.md](../assets.md) „Malované ikony“.

- **Náhrada:** vektorová ikona se nakreslí hned, obrázek ji nahradí po načtení (0,15 s prolnutí, bez
  animace při omezeném pohybu). Co už se na stránce jednou načetlo, kreslí se rovnou, takže překreslení
  batohu neproblikne. Chyba nechá vektorovou ikonu a stejný soubor se znovu zkusí nejdřív za 60 s
  (`ART_RETRY_MS`). Předmět bez malované ikony nic nestahuje.
- **Vzácnost:** rám 2 px a měkká záře za obrázkem v `--rarity-color`; běžné předměty (`data-rarity="common"`)
  mají rám tlumený, aby lepší kusy vynikly. Prázdná místa výbavy mají dál vektorovou siluetu.
- **Nejde použít** (povolání, úroveň): červený roh se zámkem a tenká červená linka uvnitř rámu. Obrázek se
  jen lehce ztlumí (`grayscale(.25) brightness(.85)`), rám i záře vzácnosti zůstávají.
- Obrázek nikdy nebere ukazatel myši (`pointer-events: none`), tažení a klik patří místu.
- `inventory-controller.ts` posílá oznámení jako `LootToastContent {text, itemId, icon}`.
- Test: `ui/art-icon.test.ts`.

Vektorová ikona předmětu s `dye` má jeho barvu (`itemIcon(id, třída, dye)`), malovaná se nebarví.

## Soubory

| Oblast           | Soubor (`apps/client/src/`)                                                                                                                                                                                 |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Katalog předmětů | `inventory/item-catalog.ts` – `bakedItemCatalog()` z `__ITEM_CATALOG__`, `catalogItem`, `itemDisplayName`, `currencyAmountText`, `TEST_ITEM_CATALOG`                                                        |
| Model inventáře  | `inventory/inventory-model.ts` – `InventoryModel` (celý stav, delty s kontrolou revize, příznak `busy`), klíče míst `bag:<n>` / `equip:<slot>`                                                              |
| Model kořisti    | `inventory/loot-model.ts` – `LootModel`, `isMine`, `lootLabel`, `lootLabelVisible`, `rarityColor`                                                                                                           |
| Tooltip          | `inventory/tooltip-model.ts` – `tooltipOf`, `statLines`, `compareItems` (▲/▼), `requirementsOf`, `actionsOf`, `primaryAction`                                                                               |
| Přetahování      | `inventory/panel-rules.ts` – `dropIntent` (pravidla §10.2)                                                                                                                                                  |
| Záměry           | `inventory/inventory-net.ts` – `InventoryNet` (`equip`, `unequip`, `move`, `destroy`, `use`, **`pickupNearest()`**, **`pickupAt(entityId)`**)                                                               |
| Řadič            | `inventory/inventory-controller.ts` – `InventoryController` (zprávy → modely, oznámení, Deník, zvuky, `confirmDestroy`)                                                                                     |
| Kontrola zpráv   | `net/inventory-messages.ts` – `toInventory`, `toInventoryDelta`, `toInventoryRejected`, `toLootRejected`                                                                                                    |
| Stav zóny        | `net/zone-state.ts` – mapa `state.loot` (`LootSnapshot`, nepovinné `lootAdded/Changed/Removed`)                                                                                                             |
| Spojení          | `net/connection.ts` – `onInventory`, `onInventoryDelta`, `onInventoryRejected`, `onLootRejected`                                                                                                            |
| Okno (M4.14)     | `ui/character-window/`: `character-window.ts` (skořápka: stav, výběr, tažení, klávesy), `stats-view.ts`, `equipment-view.ts`, `bag-view.ts`, `slot-view.ts`, čisté `character-window-model.ts` a `types.ts` |
| Postava v okně   | `render/character-preview.ts` – `createCharacterPreview` se záběrem `window`, `maxFps`, `animate`, `setActive`, `faceFront`; předmět do ruky dává `App.characterFigureSubject`                              |
| Části panelu     | `ui/inventory/`: `item-tooltip.ts`, `item-icons.ts` (vlastní SVG ikony kreslené v kódu), `destroy-dialog.ts`, `loot-toast.ts`, `index.ts`                                                                   |
| Ikony (M4.15)    | `ui/art-icon.ts` – `itemArt`, `skillArt`, `actionArt`, `prefetchArt` (malovaná ikona podle id, vektorová jako náhrada), `ui/styles/art-icon.css`                                                            |
| Styly            | `ui/character-window/character-window.css` (rozvržení okna), `ui/inventory/inventory.css` (místa předmětů, tooltip, dialog, oznámení, popisky kořisti, vzácní tvorové)                                      |
| Kořist ve světě  | `render/loot.ts` – `LootFigures` (pytlíky, hromádky mincí, popisky, Alt) + háčky ve `render/world-view.ts` (`upsertLoot`, `setLootClick`, `lootIdAt`)                                                       |
| Zbraň v ruce     | `render/figures/appearance-render.ts` – `equippedGearOf`, `resolveLook(…, equipped)`; `render/players.ts` předá `PlayerSnapshot.weapon/offhand`                                                             |
| Vzácní tvorové   | `render/mobs.ts` – hvězdička a barva `rareMobColor` (`.nameplate--rare`)                                                                                                                                    |
| M4.10 auto loot  | `inventory/auto-loot.ts` – `AutoLootSender` (odesílání `set_auto_loot` pod limitem 2/s); řádek Deníku v `InventoryController.onLootRejected` (`auto`)                                                       |
| M4.10 značky     | `render/loot-beams.ts` – `LootMarkers` (sdílené geometrie, materiál na vzácnost × tón), `markerTone`, `expiryFade`, `blinkFactor`, `lootMarkerQuality`                                                      |
| M4.10 lišta      | `ui/hotbar-item-slot.ts` (čistý model slotu s předmětem), `inventory/item-cooldown.ts` (`ItemCooldown`)                                                                                                     |
| Klávesy          | `input/keymap.ts` (akce `pickup` G, `inventory` I, pevné řádky `loot_click`, `loot_labels`), `input/inventory-keys.ts` (vlastní posluchač)                                                                  |
| Deník a GM       | `chat/journal.ts` (`journalOfInventoryDelta`), `chat/chat-controller.ts` (`addJournal`, překlad `item` v `gm_result`), `chat/slash-commands.ts` (`/gm give`)                                                |

Logika je v čistých modulech bez DOM (`inventory/*`, `net/inventory-messages.ts`,
`input/inventory-keys.ts`) a testuje se ve Vitestu v prostředí node; DOM a CSS2D jsou tenké lepidlo.

## Co hráč vidí

- **Kořist na zemi.** Malé nízkopolygonové pytlíky (mince pro peníze) u mrtvoly, tónované
  a jemně zářící barvou vzácnosti, vzácné a epické mají slabý světelný sloup. Popisek nad nimi:
  vlastní (nebo už volná) kořist barvou vzácnosti (`Vlčí kožešina ×3`, `37 zlaťáků`), cizí
  chráněná kořist šedě s „(cizí)“. Výchozí: popisky jen vlastní kořisti do 40 m; **podržený Alt**
  ukáže všechny (i cizí). Klik na popisek (levým i pravým) = sebrat (postava případně dojde).
- **`F`** nebo mezerník (do M4.16 `G`) sebere nejbližší kořist, kterou smí sebrat (server vybere, případně dojde).
- **Oznámení** „Získáno: 2× Ušákova srst“ / „Získáno: 12 zlaťáků“ (nejvýš 3 nad sebou, 3 s) a stejné
  řádky v záložce Deník; použití a zničení zapíše „Použito / Zničeno: …“. Při sebrání zazní
  existující zvuk rozhraní (`GameAudio.ui('click')`), žádný nový soubor.
- **Okno postavy** (`C`, `I`, tlačítko Postava u lišty; podrobně níže): vlastnosti, postava
  s výbavou kolem, batoh 8 × 5 s penězi. Najetí myší ukáže tooltip (název barvou vzácnosti,
  typ a místo, bonusy, porovnání ▲ zeleně / ▼ červeně s nasazeným předmětem téhož místa, požadavky
  červeně, když nejsou splněné). Pravé tlačítko nebo dvojklik = nasadit / sundat / použít. Klik
  předmět vybere a pod mřížkou nabídne akce včetně „Zničit“ (potvrzovací dialog, `Delete` ho otevře
  taky). Přetažení: batoh → batoh přesun (slučování a výměnu udělá server), batoh → vlastní místo
  výbavy nebo kamkoli na postavu nasazení, výbava → batoh sundání, použitelný předmět → lišta.
  Během čekání na odpověď jsou akce vypnuté („Ukládám…“).
- **Zbraň v ruce** podle `PlayerState.weapon/offhand` (vidí ji všichni): předmět s `visual`
  ukáže svůj model (od M6.5 má každá věc do ruky vlastní, [client-armour.md](client-armour.md)), prázdná ruka nic,
  předmět, který build nezná, výchozí model třídy. Kvalita `low` kreslí procedurální postavu bez zbraní
  (jako dosud). Lobby ukazuje výbavu postavy ze seznamu (`gear`). Oblečení popisuje [client-armour.md](client-armour.md).
- **Vzácní tvorové** mají před jménem hvězdičku a jméno barvou `balance.ui.rare_mob_color`.

## Pravidla

- **Revize.** Delta musí nést `známá + 1`. Jinak ji model nepoužije (`gap` / `stale`), řadič mezeru
  zapíše do diagnostického bufferu (`errors.record('error', …, 'inventory')`, přiloží se k hlášení
  chyby) a nic si neříká; čeká na další celé `inventory`. Před prvním `inventory` se delty ignorují.
- **Busy.** Jeden požadavek `item_*` naráz (jako jedna čekající mutace na serveru); příznak zruší
  delta, celé `inventory`, `inventory_rejected` nebo po `BUSY_TIMEOUT_MS` (4 s, zpráva zahozená
  rate limitem nemá odpověď). Sbírání kořisti busy nepoužívá.
- **`seq` sbírání.** `pickupAt` / `pickupNearest` berou `seq` ze sdíleného čítače záměrů pohybu
  (`OwnIntents.approach`, [client-host.md](client-host.md)), stejně jako `attack`: přibližovací `path` se stejným `seq` postava
  následuje, starší odpovědi se zahazují. Před odesláním převezme řízení od kláves WASD.
- **Klávesy.** `pickup` a `inventory` jsou v registru (výchozí G a I). Vydání s M7 zvedá
  nastavení jednou na `version` 5 pro M5 i M7: migrace v4 → v5 dá nejdřív těmto akcím jejich
  klávesu (`ADDITIVE_ACTIONS`, jen když ji nepoužívá jiná akce) a pak akcím M7
  (`migrateBindingsToV5`, `docs/modules/client-skills.md`). Stisky zpracovává `input/inventory-keys.ts` vlastním
  posluchačem (ne `pointer.ts`): nic při psaní, s Ctrl/Alt/Meta ani při autorepeat; `I`
  i `F` platí jen ve světě (`state().inWorld`), co udělá otevřené okno, řeší `App`.
- **Popisky.** `lootLabelVisible`: s Altem vše, jinak jen „moje“ (nechráněný drop, nebo chráněný s `ownerId` = vlastní entita; chráněný s `ownerId` 0 patří postavě, která v zóně není)
  do `NAMEPLATE_MAX_DISTANCE_M`. Popisky jdou do sdíleného rozmísťování jmenovek
  (`NameplateDeclutter`), takže se nepřekrývají. Alt se sleduje na `window` (`keydown`/`keyup`
  AltLeft/AltRight, `blur` ho shodí); levý Alt mimo textová pole dostane `preventDefault`
  (Firefox by jinak otevřel nabídku), pravý nikdy (AltGr píše znaky).
- **GM.** `/gm give Jméno item.id [počet]` (počet 1–999, výchozí 1, id se převede na malá
  písmena); výsledek `ui.gm.result.given` přeloží `params.item` přes katalog (`itemName`).

## Okno postavy (M4.14)

**Klávesy a stav** (`types.ts`: `toggleSection`, `toggleWindow`, volá `App.toggleCharacterWindow`):

| Vstup                       | Okno zavřené            | Okno otevřené                               |
| --------------------------- | ----------------------- | ------------------------------------------- |
| `C`                         | otevře na části postava | na části postava zavře, z batohu přejde sem |
| `I`                         | otevře na části batoh   | v batohu zavře, z postavy přejde sem        |
| tlačítko Postava u lišty    | otevře                  | zavře                                       |
| `Esc`, ×                    | –                       | zavře                                       |
| `K` (kniha dovedností)      | –                       | zavře okno, otevře knihu (a naopak)         |
| smrt, nová místnost, odchod | –                       | zavře                                       |

- Okno je `role=dialog` bez překryvu: chodí se, bojuje a sbírá dál. Pod otevřeným překryvem (mapa,
  nabídka, dialog) se klávesami neotevře. Při každém otevření volá `App`
  `tutorial.panelOpened('character')`, takže krok průvodce splní i `I` a tlačítko.
- Požadovaná část dostane fokus jako celek (`tabindex=-1`) a 600 ms svítí (při omezeném pohybu jen
  lem). Klávesy tím zůstávají světu. Dovnitř vede `Shift+Tab` (první místo části), pak šipky, `Home`,
  `End` mezi místy, `Tab` dál, `Enter`/mezerník vybere, `Delete` otevře zničení; jen tyto klávesy okno
  neposílá světu (`isWindowKey`). Stisk myší fokus na ovládacím prvku nenechá. Tlačítko akce, které
  po odpovědi zmizí, předá fokus místu předmětu.
- **Vlastnosti:** šest atributů, devět bojových hodnot (`stats`), zkušenosti a body dovedností
  (`progress`). Nad předmětem, který si postava může nasadit, ukáže u hodnot ▲/▼ rozdíl proti
  nasazenému (`previewDeltas`; rychlost útoku ze součtu procent celé výbavy jako
  `derivePlayerStats`). Čísla posílá server, klient počítá jen náhled rozdílu.
- **Předmět, který postava nosit nemůže** (`unusableReason`: povolání, pak úroveň, jako server) má
  červený roh se zámkem, v `aria-label` důvod. Nasazení i puštění na postavu ukáže důvod textem
  serveru a nic neposílá.
- **Tažení:** cílem nasazení je celý střední sloupec (`figureDrop`), během tažení je na postavě „Pusť
  a předmět se nasadí“ nebo důvod, proč to nejde. Nejjasnější je cílové místo: `character-window--dragging`
  během tažení ztlumí ostatní místa výbavy a zhasne rámečky najetí a výběru. Okno není překryv, takže lišta
  přijme předmět přímo. Od M4.16 jde o pointer events společné vrstvy `ui/drag`
  ([client-hud.md](client-hud.md) „Přetahování“), funguje tedy i prstem (po 12 px); dlouhé podržení prstu není pravé tlačítko.
- **Výběr** drží `instanceId`, takže předmět zůstane vybraný i po nasazení a sundání.
- **Mrtvá postava** okno otevře a čte, akce a tažení jsou vypnuté (`ui.character_window.dead`),
  panel smrti zůstává nad oknem.
- **Obchod** (M6): v okně obchodu `I` jen přesune fokus do jeho batohu, jinak rozhovor skončí a otevře se tohle
  okno. Obchod sdílí vrstvu okna i kbelík změn (`inventory/mutation-budget.ts`); delty `shop_*` nemají oznámení
  „Získáno“, do Deníku jde jeden řádek `ui.shop.journal_buy` / `journal_sell`.
- **Rozvržení** (`character-window.css`): vrstva `.hud__character-slot` končí 8 px nad řadou ukazatelů
  (stejné tokeny jako spodní celek) a je kontejner `character-room`, takže `cqw`/`cqh` a container
  queries počítají v místních px. Vše se odvozuje od velikosti místa `--slot` (32–48 px). Vpravo drží
  200 px pro minimapu, pod místní šířkou 1100 px jen 8 px; od 1600 × 740 px se vejde pod minimapu a drží
  12 px (200 px jen s otevřeným panelem cestovního kamene). Pod 736 px jdou vlastnosti dolů, pod 540 px
  je jeden sloupec. Vyšší obsah se posouvá uvnitř okna. Místa výbavy mají čtyři společné řádky: hlava | –,
  tělo | nohy, ruce | chodidla, pravá | levá ruka. Bojové hodnoty jsou ve třech skupinách, pruh
  zkušeností leží hned pod řádkem „Zkušenosti“.
- **Vlastní postava vedle okna:** `HostWindows.arrange` ([client-host.md](client-host.md)) předá obdélník okna do `viewShiftFor`; když okno
  zakrývá střed obrazovky, obraz světa se plynule posune (`WorldView.setViewShift({x, y})`): vlevo, když stačí
  10 % šířky, jinak nahoru do volného pruhu nad oknem (1280 × 720, 1024 × 768); bez místa nad oknem
  (měřítko 1,4 na 1280 × 720) zůstává. S obrazem nahoře (`hud__character-slot--raised`) stojí hlášky
  vpravo vedle postavy, ne na ní.
- **Oznámení o kořisti s otevřeným oknem** stojí na jeho horní hraně (`--character-window-h` z
  `ui/window-stage.ts`) a nad ním ve vrstvách: vpravo od středu, s obrazem nahoře vlevo od postavy. Bez
  místa nad oknem zakryjí nejvýš řádek s názvem, nikdy postavu ani předměty.
- **Řádek akcí** pod batohem má stálou výšku: bez výběru ukazuje nápovědu `ui.character_window.hint`,
  u předmětu nad úroveň nebo pro jiné povolání vypnuté „Nasadit“ a na řádku se jménem vpravo
  krátký důvod (`shortReason`). „Zničit“ je vždy na pravém konci řádku tlačítek.
  Dvojklik, pravé tlačítko a tažení takového předmětu odpoví celou hláškou.
- **Vrstvy:** cestování 4–5 < okno 6 < hlášky (jen s otevřeným oknem) 7 < panel smrti 8 < údržba 10.
- **Postava** (`render/character-preview.ts`) je malý druhý WebGL kontext: vzniká až při prvním
  otevření (dva snímky po zobrazení okna), kreslí nejvýš 30 snímků za sekundu s poměrem pixelů ≤ 1,5,
  pohupuje se kolem pohledu zepředu (`PREVIEW_POSES` podle stylu útoku, zbraň i štít zůstanou po celou
  dobu v plátně; celé otočení tažením, každé otevření začíná zepředu) a se
  zavřeným oknem nekreslí nic. Kvalita `low` má procedurální
  postavu, která se překreslí jen při změně nebo tažení. Změna kvality ji postaví znovu
  (`resetFigure`), bez WebGL je místo ní `ui.character_window.figure_unavailable`. Stejný text ji zastoupí,
  když prohlížeč kontext odebere (`onContext`); po obnovení se postava sama znovu nakreslí.

## Sada výstroje (R2.4)

Kusy, které k sobě patří (`content/sets.yaml`, [ADR 0092](../adr/0092-gear-sets.md)), klient zná z `__GEAR_SETS__`. **Všechna slova o bonusu mají jediné místo**, `inventory/tooltip-model.ts`:

| Funkce                                 | Co říká                                                                                                              |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `gearSetOfItem(id, třída, gear)`       | sada, do které předmět patří: kolik kusů je na těle, které řádky platí; společný kus mluví k třídě toho, kdo se dívá |
| `wornGearSets(gear)`                   | sady, ze kterých má postava aspoň kus                                                                                |
| `gearSetChanges(předmět, místo, gear)` | co by nasazení začalo (▲ „Získáš bonus…“) nebo ukončilo (▼ „Přijdeš o bonus…“)                                       |
| `gearSetSum`                           | součet jedné vlastnosti přes řádky sad, pro ▲/▼ vedle vlastností                                                     |
| `gearSetText(sada, t)`                 | celá sada jedním textem: pro čtečky a pro `title` malých obrázků (odměny, podržení prstu)                            |

`gear` = `{ sets, worn }`, z batohu ho dá `wornGearOf(model)` (`inventory/gear-sets.ts`). Kreslí ho jeden blok `ui/inventory/gear-set-view.ts`; plný a prázdný kroužek říká, co platí, i bez barvy.

- **Okno Postava:** naproti hlavě, kde se nic nenosí, je znak sady s počtem (`3/5`) a dílky. Najetí, fokus i ťuknutí ukáže všechny řádky; bez kusu sady tam nic není.
  Kus, který si postava jen zkouší, se počítá a znak má čárkovaný okraj; kus nad její úroveň se jen ukáže na postavě a do počtu nejde. ▲/▼ vedle vlastností bonus sady započítává, protože ho započítá i server.
- **Bublina předmětu** (i nad výběrem prstem), **list obchodu** a **list truhly** mají pod čísly tentýž blok; bublina a obchod navíc větu o získaném nebo ztraceném bonusu.
  Kus, který postava nesmí nosit, nic neslibuje.
- Na lištu sada nepatří (jdou tam jen použitelné předměty). Odměny úkolů si berou `gearSetText`.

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
   (`pickupAt`, omezovač kliků na zem se vyprázdní jako u levého kliku), s postavou NPC
   začne rozhovor (M6, [client-npc.md](client-npc.md)), jinak výběr cíle.
5. **Popisek kořisti** leží ve vrstvě popisků nad plátnem. Levý klik na něj sebere (`setLootClick`
   → `pickupAt`). Pravý stisk popisek nechá probublat: nese `data-loot-id`, takže `pointer.ts`
   z pravého kliknutí udělá `interact` na ten drop, z tažení pravým otáčení kamery a kontextové
   menu prohlížeče potlačí.

`F`, klik na popisek a Alt + klik na popisek fungují beze změny. Případy `pickup` a `inventory`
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
  (`F`, klik) dál ukazuje oznámení. Od opravy z revize posílá server s `auto` i `failed` (DB
  automatický claim odmítla, automat ho už nezkusí) a `claimed`; klient je ukáže stejně tiše jako
  řádek Deníku s textem `i18nKey`, jednou na drop. Příkaz inventáře nebo ruční sebrání během
  ukládání automatického claimu server neodmítne `busy`, ale odloží (klient nic neopakuje).
- Ruční sbírání (`F`, levý klik, pravý klik, klik na popisek) funguje beze změny.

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
- Na lištu se předmět dostane **tažením** z batohu (jen použitelný předmět v `bag:<n>`; od
  M4.14 okno není překryv, takže most pro tažení není potřeba) nebo tlačítkem **„Na lištu“** v řádku akcí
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

R2.4: `inventory/tooltip-model.test.ts` (sady: řádky podle třídy, získaný a ztracený bonus), `character-window-model.test.ts` (▲/▼ se sadou), scéna `client-set` v záznamu klienta.

M4.14: `ui/character-window/types.test.ts` (otevření, zavření, přechod mezi částmi),
`character-window-model.test.ts` (řádky vlastností, náhled rozdílů, důvody, puštění na postavu,
klávesy a pohyb mezi místy), `render/character-preview.test.ts` (záběr okna, `frameDue`),
`ui/escape.test.ts` a `ui/hud-scale-css.test.ts` (umístění a vrstvy). Okno samo se ověřuje
v prohlížeči.

## Známá omezení

- Okno zakryje část chatu, pod místní šířkou 1100 px i minimapu (1280 × 720 při měřítku 1,4).
- Zbraň na kvalitě `low` (procedurální postava) se nekreslí.
- Dělení stohů, vyhazování na zem a obchod nejsou (M5 §1 Cut, M6).
- M4.10: na lištu jdou jen použitelné předměty (vybavení ne). Přebíjení předmětů po obnovení
  spojení klient nezná, dokud předmět znovu nepoužije nebo nedostane odmítnutí `cooldown`.
- Automatické sbírání nemá filtr vzácnosti a nikdy nechodí (sbírá do 3,5 m).
