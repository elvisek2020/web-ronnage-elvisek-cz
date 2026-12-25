# Lidé, rozhovor a obchod v klientovi (`apps/client/src/{npc,shop}`, `ui/{npc,shop}`, M6)

> Část klienta, ne modul simulace. Pravidla rozhovoru a obchodu jsou na serveru: [npc.md](npc.md),
> [shop.md](shop.md), rozhodnutí [ADR 0049](../adr/0049-npcs-dialogue.md) a
> [ADR 0050](../adr/0050-shop-economy.md), drát `packages/protocol/src/npc.ts`. Specifikace:
> [docs/milestones/M6.md](../milestones/M6.md) §12, vzhled a klávesy
> [docs/milestones/M6-UI.md](../milestones/M6-UI.md) §8, §9, §13. Společné díly oken:
> [client-ledger.md](client-ledger.md). Postavy lidí ve světě, jmenovky, minimapa a atlas:
> [client-render-world.md](client-render-world.md).

## Účel

Klik (levý i pravý) na postavu nebo `F` či mezerník (akce `pickup`) v její blízkosti pošle `npc_interact`; server k ní postavu
dovede a pošle uzel rozhovoru. Klient jen ukazuje, co server poslal: **žádný optimistický stav**. Peníze,
batoh, razítko, zvuk i věta obchodníka se mění až potvrzenou `inventory_delta`.

## Soubory

| Soubor                         | Co dělá                                                                                                                                                    |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `net/npc-messages.ts`          | kontrola tvaru šesti zpráv S→C, stropy z `NPC_LIMITS`, texty odmítnutí jen z tabulek protokolu                                                             |
| `npc/npc-controller.ts`        | stav rozhovoru: cesta k postavě, otevřené okno, volba, zavření, „už víš“                                                                                   |
| `npc/dialogue-model.ts`        | skupiny, pořadí a čísla řádků, hustota seznamu, ikony rolí (čisté)                                                                                         |
| `npc/contracts.ts`             | rozhraní světa (`NpcLayer`) a přípojky úkolů M6.1                                                                                                          |
| `shop/shop-model.ts`           | čistá pravidla: porovnání, skupiny zboží, co se otevře vybrané, list (`dealOf`), otázky, soupis k prodeji                                                  |
| `shop/shop-desk.ts`            | stav okna obchodu bez DOM: výběr, počet, otázka, právě koupené a prodané                                                                                   |
| `shop/shop-net.ts`             | jeden požadavek naráz, konec podle důvodu delty, 8 s bez odpovědi, „Koupit a nasadit“                                                                      |
| `npc/talk-view.ts`             | kam se posune obraz, aby oba stáli nad oknem (čisté)                                                                                                       |
| `shop/bag-grid.ts`             | šipky v batohu s mezerami (čisté)                                                                                                                          |
| `inventory/mutation-budget.ts` | zrcadlo `INVENTORY_MUTATION_RATE_LIMIT`, společné pro batoh a obchod                                                                                       |
| `ui/npc/npc-windows.ts`        | spojení všeho pro jednu návštěvu světa (`createNpcWindows`), volá ho funkce níž                                                                            |
| `features/npc/feature.ts`      | připojení k hostiteli ([client-host.md](client-host.md), M4.20): zprávy, klik, `F`; `public.ts` = co smí vidět jiné funkce                                 |
| `ui/npc/dialogue-window.ts`    | okno rozhovoru                                                                                                                                             |
| `ui/shop/*`                    | okno obchodu: `goods-column` (zboží, zpětný odkup), `deed` (list), `sale-list` (soupis), `bag-column` (batoh, „Máš na sobě“), `shop-window` (myš, klávesy) |

## Rozhovor

- `talk(npcId)` bere `seq` ze společného čítače pohybu. Štítek „Jdeš k: …“ svítí od `path` s tímto `seq`
  do `npc_dialogue`, `npc_rejected`, `path` s novějším `seq` nebo **jakéhokoli** jiného záměru hráče
  (`otherIntent`: chůze, řízení, stop, útok, sesílání, sezení, cesta kamenem, sbírání). `path` se starším
  `seq` (odpověď na dřívější klik, další úsek dlouhé cesty) cestu k postavě neruší (`isOlderSeq`).
- Odmítnutý `npc_interact` nechá běžet i předchozí chůzi: `walk.refused(seq)` hostitele vrátí její značku na zem.
- Odmítnutý `npc_interact` **nechá otevřený** rozhovor s někým jiným; `npc_closed` zavře jen okno té
  postavy, kterou jmenuje.
- Zavření je okamžité (`npc_close`); odpovědi, které byly ještě na cestě, se do `npc_closed` ignorují.
- Uzel se zodpoví jednou; bez odpovědi jdou řádky znovu po 1,5 s.
- Obchod se zavírá i s rozhovorem (M4.16): `Esc` i × pošlou `npc_close`, cesta zpět do rozhovoru není.
- Oba rozhovory zavře `self`, vlastní smrt, nová místnost i odchod (`reset`; drain údržby `npc_closed`
  neposílá). Jen po `attacked` přijde oznámení „Rozhovor přerušil útok.“
- Dokud je otevřený rozhovor, obraz světa se posune tak, aby **oba**, kdo mluví, stáli nohama nad oknem
  a uprostřed (`npc/talk-view.ts` `talkShift` nad obdélníkem `WorldView.talkBox`, `picture` okna v `npc-windows.ts`, [client-host.md](client-host.md)).
  Kamera se o 14 % přiblíží (`CameraRig.setCloseUp`, přiblížení hráče se nemění), ztmavení kolem dvojice
  nechá světlo (`.rl-scrim.is-lit`), jmenovky hráčů i lidí zmizí a vlastní kroužek zesvětlá (`WorldView.setTalk`).
- **Odstup (M6.3):** rozhovor začne do 2,5 m od postavy. Kdo stojí blíž, tomu nakreslená postava ustoupí na 1,45 m
  (`render/npc-space.ts`). `WorldView.setTalk` navíc ukončí vlastní chůzi (`SelfMotion.settle`): cestu, kterou server
  utnul během prvního ticku, klient dřív došel až k jejímu konci, tedy do člověka, a zůstal tam.
- **Výška okna (M6.3)** se řídí obsahem: 70–100 % `--dh` (1180 × 484 px na velké obrazovce, jinak 880 × 372; dlouhý seznam víc, viz níže), stojí dole na lištách a roste nahoru. Portrét
  je stejně vysoký jako okno. Stránka úkolu (`data-page="extension"`) má vždy plnou výšku.
- Chat za oknem schová seznam i záložky, zůstane řádek pro psaní s počtem nových zpráv
  ([client-chat.md](client-chat.md)).

### Seznam ve skupinách (M4.17)

- Pořadí je pevné (`DIALOGUE_GROUPS`): **Příběh → Vedlejší úkoly → Zakázky dne → Obchod → Zeptat se**, pod nimi za linkou
  odchod (`Esc`), který se s řádky neposouvá. Prázdná skupina se nekreslí, jediná skupina nemá nadpis. Uvnitř skupiny úkolů je první to, co jde odevzdat.
  Nadpisy jsou `ui.npc.group.*` (`cs.atlas.yaml`).
- Čísla `1`–`9` a `0` (desátý řádek) běží přes všechny skupiny a přeskočí řádek „Od úrovně N“; **obchod už nemá stálou klávesu**.
  Šipky, `Home` a `End` procházejí všechny řádky, nadpis fokus nikdy nedostane.
- Fokus začíná na prvním řádku k odevzdání, ať je v kterékoli skupině, jinak na prvním řádku (`leading` v `dialogue-window.ts`).
- Zlatý podklad má jen příběh. Pod nadpisem „Obchod“ už řádek nenese štítek „Obchod“, nová zakázka místo „Zakázka dne“ ukazuje úroveň.
- Rozložení počítá `talkList`: `few` (řádky + nadpisy ≤ 5, na velké obrazovce vyšší řádky), jinak `dense`.
  `is-dense` zvedne `--dh` na 508 px (až pod kompas, velká obrazovka 660 px, úzká místnost beze změny; stránka úkolu zůstává na `--page-h`), řádky mají 28 px a list s řečí je jen
  tak vysoký jako text; zbytek se posouvá pod měkkým okrajem a vedle šipky stojí, kolik řádků ještě je (`ui.npc.more`, `countBelow`). `scroll-padding` drží zaměřený řádek mimo okraj a prvnímu ve skupině nechá vidět i nadpis.
- Čtečky: skupina je `role="group"` se jménem nadpisu, uvnitř seznam.

Řádky úkolů dodává přípojka M6.1 ([client-quests.md](client-quests.md)): `rows` (každý řádek nese `group`), `open`, `attach` a stránka
v témže rámu (`DialogueHost`).

## Obchod

- **Vlastní řeč obchodníka (M6.3):** `ShopWindow` nejdřív hledá klíč `<klíč>_own.<id bez „npc.“>` (dnes jen `ui.shop.quip.poor_own.*`
  pro šest obchodníků Kotvína), jinak platí společná věta.
- „max“ je zašedlé („max 0“), když nejde zaplatit ani jeden kus. Údaje na listu se lámou jen za tečkou (`metaLine`).

Vlevo zboží, uprostřed jediný list s vybranou věcí, vpravo batoh. V úzké místnosti je batoh třetí záložka.

- **Lepší** = skóre roste a nic se nezhorší. Zbraně a runy se měří hlavní vlastností povolání, ostatní
  `max_hp / 10 + pdef + mdef / 2`. Zisk se ztrátou nemá nálepku, jen čísla.
- Otevře se na nejdražším vylepšení, na které měšec stačí → nejdražší vylepšení → nejbližší vylepšení
  z vyšší úrovně → prázdný list. Nikdy na něčem horším.
- **Ptá se na listu** (fokus na „Zrušit“): prodej vzácné a epické věci, suroviny na úkol, koupě něčeho, co
  teď nejde nasadit nebo co už máš na sobě, a **jen po dvojkliku** útrata nad `confirm_price_share` měšce.
- V seznamu má vyplněný odznak „Lepší“ jen jedno zboží (`topUpgrade`: to, na kterém se obchod otevře),
  ostatní obrys. Jméno je krémové, vzácnost nese rámeček políčka a slovo na listu.
- **Po nasazení** je list hotová stránka (`ShopDesk.dressed`): „Máš na sobě“, co věc přinesla, kolik stála.
  U každé věci, kterou postava nosí, vede zlaté tlačítko na „Další vylepšení“ (`nextUpgrade`: nejdražší,
  na které měšec stačí); když žádné není, zlaté tlačítko chybí. „Koupit další“ je vedlejší a ptá se.
  Fokus přejde ze stisknutého tlačítka na zlaté: další `Enter` nikdy nekoupí druhý kus. Otázka
  „Koupit další?“ už počítá od dnešního měšce (`ShopDesk.paid`).
- **Volné místo na listu patří obrázku:** když zbývá přes 120 px, je věc velká nahoře uprostřed
  (`is-roomy`); bez porovnání jdou počet a součet hned pod ni (`is-bare`). Tlačítka zůstávají na místě.
- Prodej z batohu nabízí celý stoh. Po prodeji list ukáže, co odešlo (nejvýš šest obrázků a „+N“), a částku;
  jednu věc jde „Vzít zpět“ rovnou, u více vede tlačítko na záložku „Zpětný odkup“.
- Po větším prodeji, než kolik si obchodník nechává (deset řádků), to list řekne (`ui.sale.back_limit`).
- Odmítnutí nechá stránku a napíše důvod pod součet i do hlavičky (bez uvozovek, mluví hra). Jakmile
  přestane platit, vrátí se věta obchodníka (`clearNote`).
- Nákup, prodej a zpětný odkup nemají oznámení „Získáno“; do Deníku jde jeden řádek
  „Nákup: … za …“ / „Prodej: … za …“ (`journalOfTrade`).

### Soupis k prodeji (M4.18)

Prodat jde cokoli najednou: soupis (`ShopDesk`, mapa instance → kusy) leží na listu místo kupního listu (`ui/shop/sale-list.ts`).

- **Do soupisu:** zaškrtnutí v rohu věci (při najetí a fokusu, při otevřeném soupisu na všech), Ctrl nebo Cmd + klik, `Shift + Enter`, nebo
  tlačítko „Prodat víc věcí“ pod batohem. To začne soupis se všemi volnými surovinami a jejich cenu má na sobě (dřívější „Prodat
  haraburdí“). Při otevřeném soupisu každý klik i pravé tlačítko věc přidá nebo vyřadí;
  druhá půlka dvojkliku se zahodí, jinak by věc hned zase vypadla. Řádek kláves dole říká, co klik, `Enter` a `Esc` v soupisu dělají. Ctrl + klik na Macu je pravé tlačítko, proto
  nikdy neprodá hned.
- **Celé druhy** (`isOfKind`): Haraburdí (všechny suroviny; hráč si je pak v soupisu přebere), Slabší výbava (obyčejná a neobvyklá, horší nebo
  stejná jako nošená, i pro jiné povolání; věc v něčem lepší a v něčem horší ne), Lektvary a jídlo; „Nic“ soupis vyprázdní. Výběr
  svítí, když je v soupisu celý druh, a má pomlčku (`aria-pressed="mixed"`), když jen část. Klik doplní, co chybí, a kusy nastavené ručně
  nechá; když nechybí nic, druh vyřadí. Vzácné a epické věci jen ručně, v soupisu mají ◆ a otázka před prodejem je jmenuje.
- **Část hromádky:** − číslo +, „vše“, číslo jde i napsat (platí po `Enter` nebo opuštění pole). Nepoužitelné „vše“ jen zešedne, nikdy nezmizí:
  fokus by spadl na stránku a další `Enter` by prodal celý soupis.
- **Chráněné:** co ještě chtějí rozdělané úkoly (`NeededItems.pieces`, součet přes úkoly), zůstává z prvních hromádek; přidat jdou jen
  kusy navíc („12 z 20“ se značkou úkolu). Věc, ze které nezbývá nic, je šedá bez zaškrtnutí a po kliknutí list řekne proč. Nošené věci
  v batohu nejsou.
- **Prodej** je jedno `shop_sell` (nejvýš 40 řádků, jedna transakce). List pak ukáže obrázky, počet a částku; Deník jmenuje prvních šest věcí.
- Pohled na zboží soupis neztratí, tlačítko pod batohem ho vrátí. `Esc` a „Zrušit“ ho zahodí (nejdřív otázku). Soupis se sám opraví, když
  věc zmizí nebo se hromádka zmenší.

### Čekání na odpověď

`ShopNet` skončí jen deltou s **vlastním** důvodem (`shop_buy`, `shop_sell`, `shop_buyback`, `equip`),
odmítnutím téže akce, nebo po 8 s (`ui.shop.no_answer`). Delta `loot` čekání neukončí: obchod mohl
počkat za automatickým sbíráním. Nic se samo neopakuje. Požadavek nad limit neodejde hned, ale jakmile ho
limit dovolí (mezera 350 ms mezi obchody a společný kbelík s batohem).

## Myš a klávesy

| Vstup                | Rozhovor              | Obchod                                                                 |
| -------------------- | --------------------- | ---------------------------------------------------------------------- |
| klik                 | odpověď               | vybere                                                                 |
| dvojklik             | –                     | koupí jeden kus / prodá celý stoh                                      |
| pravé tlačítko       | –                     | v batohu prodá, na zboží jen vybere, v soupisu přidá                   |
| Ctrl / Cmd + klik    | –                     | věc do soupisu a z něj                                                 |
| `Shift + Enter`      | –                     | totéž pro věc s fokusem                                                |
| `1`–`9`, `0`         | řádek                 | nechává liště akcí                                                     |
| `Enter`              | zaměřený řádek        | zlaté tlačítko, na jiném tlačítku to tlačítko; v soupisu na věci přidá |
| `F`, mezerník        | jako `Enter`          | `F` nic, mezerník jen tlačítko s fokusem                               |
| `↑` `↓`              | mezi řádky            | výběr                                                                  |
| `←` `→`              | –                     | zboží ↔ batoh, v batohu po věcech; na záložce další záložka            |
| `+` `−`              | –                     | počet (na české klávesnici horní řada číslic zůstává liště)            |
| `Alt`                | –                     | výkupní ceny                                                           |
| `Tab`, `Home`, `End` | pohyb                 | pohyb                                                                  |
| `I`                  | konec, batoh          | fokus do batohu                                                        |
| `Esc`                | stránka úkolu → konec | otázka → soupis → zavře obchod i rozhovor                              |

Dokud obchod čeká na odpověď, šipky výběrem ani fokusem nehnou: `Enter` potom patří řádku, který svítí.
Druhá půlka dvojkliku na tlačítko listu se zahodí, když mu první dala jiný význam (otázka, „Nasadit“,
„Koupit a nasadit“); opakovaný nákup téhož dál funguje.

**`F` a mezerník v rozhovoru (M4.16):** řádek s fokusem ukazuje vpravo klávesu akce `pickup` (`confirmKey`). Klávesy této akce (`confirms`) stisknou tlačítko nebo řádek s fokusem, jinak
zlaté tlačítko stránky úkolu nebo první odpověď. Nikdy z držené klávesy a nejdřív 250 ms po tom, co se uzel nebo
stránka ukázaly, takže stisk, který rozhovor otevřel, zároveň neodpoví. V obchodě `F` nedělá nic.

Rozhovor, obchod, Úkoly, síň slávy ([client-fame.md](client-fame.md)), okno Postava a kniha dovedností se navzájem vylučují (skupina `large`, [client-host.md](client-host.md)); WASD a klik do světa fungují pořád.
Okno nevezme fokus hráči, který zrovna píše do chatu; platí to i pro stránky úkolů (`DialogueHost.focus`).

## Přípojky pro M6.1

Token `QUESTS_IN_TALK` (`features/npc/public.ts`, `{ extension, needed }`), na který se okno zeptá při otevření; bez něj platí `NO_DIALOGUE_EXTENSION`
a `NO_NEEDED_ITEMS`:

- `DialogueExtension.rows(npcId)` přidá řádky do skupin `story`, `side` a `contracts`; `open(id, host)` smí ukázat stránku ve
  stejném rámu (`host.openPage(element, keys)`; klávesy dostává stránka první, `Esc` ji zavře).
- `NeededItems.questFor(itemId)`: odznak v batohu a otázka před prodejem jedné věci; `pieces` (kolik kusů rozdělané úkoly ještě chtějí)
  a `asked` (chce ji vůbec nějaký úkol hry) pro soupis.

## Přípojka pro hlasy a další funkce (`NPC_TALK`, M4.20)

| Odběr                        | Kdy                                                                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `onGreeting(npcId, textKey)` | jednou za rozhovor, až jeho okno stojí: kdo mluví a text prvního uzlu                                                                      |
| `onEnd()`                    | konec, ať ho způsobí cokoli: `Esc`, ×, jiné okno, jiný člověk, `npc_closed`, `self`, smrt, nová místnost, odchod. Obchod k rozhovoru patří |
| `onNear(npcId)`              | nejbližší člověk do 14 m (`NEAR_M`, jako portréty) je jiný, `null` = nikdo. Bez posluchače se nic nepočítá                                 |

Každý vrací funkci, která odběr ukončí; chyba posluchače rozhovor nezastaví. Kdo je používá, má `after: ['npc']`.

## Testy

`net/npc-messages.test.ts`, `npc/{npc-controller,dialogue-model,talk-view}.test.ts`,
`ui/npc/dialogue-window.test.ts` (skupiny, klávesy, fokus nad falešným DOM),
`shop/{shop-model,shop-desk,shop-net,bag-grid}.test.ts`, `inventory/{mutation-budget,inventory-controller}.test.ts`
a `ui/escape.test.ts` (pořadí `Esc`). Serverová cesta: E2E `pnpm e2e -- shop`.
