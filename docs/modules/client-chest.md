# Truhly v klientovi (`apps/client/src/{chest,ui/chest,features/chest}`, `render/chests.ts`, M6.5)

> Část klienta, ne modul simulace. Pravidla, databáze a server: [chest.md](chest.md), rozhodnutí [ADR 0083](../adr/0083-chests.md). Okno je host rozhovoru
> ([client-host.md](client-host.md#okno-jako-host-rozhovoru-npcviewpart)), jeho díly a styl jsou z „Runové knihy“ ([client-ledger.md](client-ledger.md)).

## Účel

U správce v každé osadě stojí truhla. Klik na ni (levý i pravý) nebo čtvrtá záložka rozhovoru „Úschova“ (klávesa `4`, [client-npc.md](client-npc.md#záložky-m420-m65)) otevře okno se dvěma truhlami: „Moje truhla“ a „Společná truhla“.
Vedle je batoh a mezi nimi list s vybranou věcí. **Žádný optimistický stav**: věci i peníze se pohnou, až to řekne server.

## Soubory

| Soubor                      | Co dělá                                                                                               |
| --------------------------- | ----------------------------------------------------------------------------------------------------- |
| `net/chest-messages.ts`     | kontrola tvaru `chest_open`, `chest_delta`, `chest_rejected`; texty odmítnutí jen z tabulky protokolu |
| `chest/chest-model.ts`      | obě truhly, jak je řekl server; změna platí, jen když je přesně další, starší čtení nic nepřepíše     |
| `chest/chest-net.ts`        | jeden požadavek naráz a řada za ním                                                                   |
| `chest/chest-rules.ts`      | čisté výpočty: co vezmou rychlá tlačítka, kolik se ještě vejde, hledání                               |
| `chest/chest-desk.ts`       | stav okna bez DOM: truhla, výběr, počet, peníze, hledání, poznámka, kam co smí spadnout               |
| `chest/chest-keys.ts`       | šipky mezi věcmi a na druhou stranu                                                                   |
| `ui/chest/chest-window.ts`  | okno: hlava, sloupce, myš, prst, klávesy, tažení                                                      |
| `ui/chest/chest-grid.ts`    | místa truhly nebo batohu (stejný díl pro oba)                                                         |
| `ui/chest/chest-leaf.ts`    | list: vybraná věc a kolik z ní, zlaťáky, nebo nápověda                                                |
| `ui/chest/chest.css`        | jen to, čím se liší od obchodu                                                                        |
| `render/chests.ts`          | truhly ve světě s cedulkou „Úschova“, vrstva `chests`                                                 |
| `features/chest/feature.ts` | připojení k hostiteli: zprávy, okno jako host rozhovoru, klik na truhlu                               |

## Okno

Rám, sloupce, buňky i list mají třídy obchodu (`.shop-window`, `.shop-cell`, `.deal-paper`), takže obě okna vypadají a zmenšují se stejně. **Změna `ui/shop/shop.css` mění i truhly**,
prohlédni obojí. Kolik je místa, říká jen `@container rl-room`:

| Místnost (místní px)     | Rozložení                                                                                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| od 1 500 × 780           | tři sloupce, okno 1 340 × 744, pod batohem „Máš na sobě“                                                                                                 |
| 1 001 a víc              | tři sloupce; od 1 240 px je vidět celá truhla (8 × 6) i celý batoh bez posouvání                                                                         |
| do 1 000                 | dva sloupce, „Batoh“ je třetí záložka na místě truhly                                                                                                    |
| 561–1 000 a výška od 760 | tablet na výšku: nahoře truhla a list, pod nimi batoh přes celou šířku                                                                                   |
| do 560                   | šířka telefonu: truhla (nebo batoh) nahoře, list pod ní; hlavička bez cechu a věty                                                                       |
| výška do 330             | nízké okno mimo telefon: bez hledání a srovnání, zlaťáky se posouvají celé. Telefon je má v jedné řadě dole ([client-phone.md](client-phone.md) „Okna“). |

Do 860 px šířky ukazuje počet míst jen otevřená záložka (při hledání všechny), jinak by se „Batoh“ schoval za list.

- **List** říká nahoře, kam věc půjde („Do společné truhly“), u výstroje rozdíl proti tomu, co má postava na sobě. Zlaté tlačítko je „Uložit 40×“ nebo „Vyzvednout“;
  když to nejde, je jeho nápisem důvod („Truhla je plná“, „Až od 5. úrovně“).
- **Zlaťáky** má jen společná truhla: řádek pod ní otevře list s částkou. „vše“ u měšce a u truhly částku vyplní, `+` a `−` jdou po deseti.
  V dotykovém režimu stojí tentýž řádek i pod vlastní truhlou, kterou se okno otevírá („Zlaťáky ve společné truhle“), a rovnou přepne na společnou s listem
  částky (`ChestDesk.choose`). Bez něj tam o penězích nebylo ani slovo a hráč nepoznal, kam je dát. Na počítači je stránka vlastní truhly beze změny.
- **Částka prstem:** dokud se do pole píše, nula v něm není (prst dá kurzor i před ni a z 500 by bylo 5 000); tlačítka pod polem zůstanou nad
  softwarovou klávesnicí ([client-touch.md](client-touch.md) „Klávesnice“).
- **Úroveň:** dokud postava na společnou truhlu nemá, stojí nad ní věta pravidla a obě rychlá tlačítka jsou vypnutá. Co se přesto pustí do truhly, neodejde a okno řekne proč.
  Vyzvednutí na obsazené místo v batohu je výměna, tedy i ukládání.
- **Uložit suroviny** vezme všechny suroviny, **Doplnit hromádky** vše skládací, čeho už v otevřené truhle hromádka je (i lektvary). Co ještě chtějí rozdělané úkoly, zůstane
  (`NeededItems.pieces`, první hromádky, jako v soupisu k prodeji). Obojí je jedno `chest_put`; na co není místo, okno řekne počtem.
- **Hledat** je jen v klientovi: podle slov jména, druhu, vzácnosti a místa na těle, bez diakritiky. Ostatní věci zeslabí, na záložkách ukáže počet nálezů a první nález posune do vidění. **Srovnat** dělá server.
- Změna od druhé postavy účtu se překreslí a okno řekne „Obsah změnila tvoje další postava.“ Nové a narostlé hromádky se rozsvítí.

## Ovládání

| Vstup                                       | Co udělá                                                                                           |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| klik, ťuknutí                               | vybere, věc je na listu                                                                            |
| dvojklik, dvojí ťuknutí, pravé tlačítko     | celá hromádka na druhou stranu                                                                     |
| `Shift` + pravé tlačítko, `Shift` + `Enter` | půlka (dolů, aspoň kus)                                                                            |
| tažení                                      | na místo v truhle i v batohu, uvnitř obou, na záložku = do té truhly; se `Shift` při puštění půlka |
| `Enter`                                     | zlaté tlačítko; klávesnice pak pokračuje další věcí na stejném místě                               |
| šipky, `Home`, `End`                        | po věcech, `→` z truhly a `←` z batohu na druhou stranu, na záložce další záložka                  |
| `+` `−`                                     | počet na listu                                                                                     |
| `I`                                         | fokus do batohu                                                                                    |
| `Esc`                                       | tažení → text v hledání → zavře okno i s rozhovorem                                                |
| `F` a mezerník u správce                    | vždycky rozhovor, nikdy truhla                                                                     |
| `1`–`0`, WASD, klik do světa                | svět, jako v obchodu                                                                               |

- **Prst:** v dotykovém režimu (`html.is-touch`, [client-touch.md](client-touch.md)) má vše, na co se ťuká, aspoň 44 px a znaky kláves zmizí. V mřížce vyšší než okno (`is-long`) prst nahoru a dolů posouvá a do strany bere věc (`finger: 'aside'`
  v [client-hud.md](client-hud.md) „Přetahování“), kterou pak jde nést kamkoli; jinak táhne všemi směry. Dlouhý stisk není pravé tlačítko.
- Z truhly nic nespadne na lištu akcí: `DragPayload.entry` je `null`. Zavřené okno tažení ukončí.

## Požadavky na server

`ChestNet` posílá po jednom. Požadavek končí vlastní `chest_delta` (`mine: true`), `chest_rejected`, `chest_open` s novější truhlou, než na které vznikl (srovnání kterýmkoli), nebo po 8 s bez odpovědi.
`chest_open` se stejnou revizí vyvolala druhá postava účtu a vlastní odpověď teprve přijde. Co hráč udělá mezitím, čeká v řadě; věci stejným směrem
do téže truhly se slijí do jedné dávky (nejvýš 40). Těsně před odesláním se požadavek z řady zkontroluje znovu (`ChestDesk.check`): co mezitím zmizelo nebo se už nevejde, vypadne.
**Odmítnutí řadu vyprázdní**, byla naplánovaná nad jiným obrazem. Po `changed` a `failed` čte server truhly znovu, proto další požadavek počká na `chest_open` (nejvýš 3 s). Rozpočet je společný s batohem a obchodem (`MutationBudget`), srovnání nejvýš jednou za 1,25 s (server dovolí jedno za sekundu, zbytek je na neklid sítě).

`chest_rejected` s `action: 'open'` = truhly se nepovedlo přečíst: hra to řekne a tlačítko v rozhovoru jde stisknout hned znovu. Po kliku rovnou na truhlu žádný rozhovor nestojí, ale na serveru běží, proto funkce pošle `npc_close` sama.

## Truhly ve světě

- Vrstva se ptá průvodce (`NpcGuideEntry.chest`); s `balance.chest.enabled: false` nikdo příznak nemá a truhly nejsou. Pořadí správců = id výběru −100, −101, … (`PICK_IDS.chest`).
- **Místo počítá `chestPlace`** (`render/npc-kits.ts`): 1,35 m vedle správce na straně odvrácené od výchozí kamery, u vozu místo pytle. `freePieces` drží její místo volné i pro kusy pracoviště.
  Kolizi nemá, mapa o ní neví; že všech deset stojí na volné zemi, hlídá `chests.test.ts` nad skutečnou mapou. **Kdo správce přesune, spustí ho.**
- Model `asset.kit_chest` (stejný jako truhla z úkolu „Truhla v olšinách“) má kování přebarvené na modré železo. Na `low` a po chybě stojí procedurální `plainChest`.
- Klik má pořadí `object`: tvor, člověk a vlastní kořist vedle ní vyhrají. Cedulka „Úschova“ patří truhle, i když za ní stojí tělo správce (`plateOverPerson`). Na atlasu má správce u značky malou truhlu (`ui/nav/chest-mark.ts`).

## Testy

`net/chest-messages.test.ts`, `chest/*.test.ts`, `ui/chest/chest-css.test.ts`, `render/chests.test.ts` a scéna `chest` v `testing/app-trace.test.ts`: skutečné okno ve skutečném klientovi
(klik na truhlu, záložka „Úschova“ i u správce bez obchodu, přesuny, peníze, úroveň, tažení, klávesy, chyba čtení, konec místnosti). Celá cesta se serverem: `pnpm e2e -- chest`.
