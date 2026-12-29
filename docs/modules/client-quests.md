# Úkoly v klientovi (`apps/client/src/quests`, `ui/quests`, M6.1)

> Část klienta, ne modul simulace. Pravidla: [quests.md](quests.md), rozhodnutí
> [ADR 0051](../adr/0051-quests.md), drát `packages/protocol/src/quests.ts`. Specifikace:
> [docs/milestones/M6.1.md](../milestones/M6.1.md) §9, vzhled [M6-UI.md](../milestones/M6-UI.md) §6, §8,
> §10, §11. Značky nad hlavami, předměty úkolů, minimapa, kompas a atlas:
> [client-render-world.md](client-render-world.md), [client-nav.md](client-nav.md),
> [client-world-map.md](client-world-map.md).

## Účel

Server posílá jen deník postavy (`quest_log`, `quest_update`, `quest_completed`). Co je dostupné, co je
hotové, jaká značka visí nad kým a kam se jde dál, počítá klient z katalogu úkolů **stejnými čistými
funkcemi** jako server (`@ronnage/shared` `quests.ts`). Druhé pravidlo v klientovi nepiš. Přijetí,
odevzdání i zahození čeká na odpověď serveru, žádný optimistický stav.

## Soubory

| Soubor                         | Co dělá                                                                                                         |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `vite-quests.ts`               | `virtual:ronnage-quests`: katalog z content bundlu jako vlastní chunk; používá ho i projekt `client` ve Vitestu |
| `net/quest-messages.ts`        | kontrola tvaru pěti zpráv, stropy `QUEST_LIMITS`, texty odmítnutí jen z tabulky protokolu                       |
| `quests/contracts.ts`          | zmrazená rozhraní mezi okny a světem (`QuestStore`, `QuestWorld`, `AtlasThumbnail`)                             |
| `quests/quest-store.ts`        | `QuestLogStore`: deník + katalog + batoh + úroveň → pohledy; přepočet jen při změně                             |
| `quests/quest-tracking.ts`     | sledované úkoly (nejvýš 7) a sbalení, `ronnage.quests.v1.<id postavy>`                                          |
| `quests/quest-target.ts`       | kam úkol pokračuje, vzdálenost k okraji oblasti, směr (čisté)                                                   |
| `quests/quest-text.ts`         | `QuestWords`: názvy úkolů, cílů, lidí a míst                                                                    |
| `quests/own-log.ts`            | vlastní deník pro panel „Správa hry“, který staví `app.ts` a o úkolech neví (client-admin.md)                   |
| `quests/quest-net.ts`          | jeden požadavek naráz, konec podle odpovědi, 8 s bez odpovědi, rozpočet batohu u odevzdání                      |
| `quests/dialogue-rows.ts`      | řádky úkolů u postavy a jejich pořadí (čisté)                                                                   |
| `quests/journal-model.ts`      | kapitoly, řádky záložek, „příběh pokračuje“, výřez mapy (čisté)                                                 |
| `quests/moment-queue.ts`       | fronta pruhu nahoře uprostřed: oblast, splněný úkol, kapitola (čisté)                                           |
| `quests/use-cast.ts`           | kanál u předmětu úkolu pro pruh sesílání M7                                                                     |
| `ui/quests/quests-ui.ts`       | spojení všeho pro jednu návštěvu světa (`createQuestsUi`), volá ho `app.ts`                                     |
| `ui/quests/dialogue-quests.ts` | nabídka, odevzdání s volbou a stránka „Vyřízeno“ jako `DialogueExtension`                                       |
| `ui/quests/quest-window.ts`    | okno „Úkoly“ (`J`), k němu `twig.ts` (kapitoly) a `quest-map.ts` (malá mapa)                                    |
| `ui/quests/tracker.ts`         | sledované úkoly pod minimapou                                                                                   |
| `ui/quests/tracker-place.ts`   | kde tracker stojí: seznam, řádek, nebo řádek u chatu (čisté, M4.18)                                             |
| `ui/quests/completion.ts`      | věnec po splnění úkolu a kapitoly                                                                               |
| `ui/ledger/quest-mark.ts`      | jediná kresba značek: `questMark` (SVG) a `paintQuestMark` (plátno: minimapa, atlas)                            |

## Deník a jeho pasti

- **Zavřený deník** (`available: false`) přijde po rychlém návratu nebo po odevzdání, jehož odpověď se
  ztratila. Prázdné seznamy nic neznamenají: `who()` je null a pohledy prázdné, ale sledované úkoly
  zůstanou, tracker i okno nechají poslední obraz a otevřený rozhovor se nezavře. Teprve po 2 s okno řekne
  `ui.quests.unavailable`.
- `quest_update` nese celý záznam, vždy ho **nahradí**. `quest_completed` může přijít i po deníku, který už
  úkol v hotových má, a znovu s `currency: 0` a bez věcí (doplacené zkušenosti): ukáže se jen to, co nese.
- `deliver` se nikdy nepočítá z deníku, jen z batohu (`bag:*`, nošená výbava ne).
- **Věc, kterou nikdo netrousí a dávají ji jen zakázky** (tyrkysový uhlík), vede k člověku s tou tabulí: `questCatalogOf` dá cíli `deliver` jeho místo (`contractGiverOf`) a
  tracker, kompas i mapy ukazují na něj a jmenují ho, dokud jí hráč nemá dost. Dřív neukazovaly nikam.
- **Popis věci** (`description_key` předmětu) je v bublině batohu, na listu obchodu a truhly a po najetí nebo podržení prstem i u každé odměny (`aboutItem`), před slovy o sadě.
- **Připraveno** se ohlásí jednou, při přechodu (`onReady`): řádek oznámení, Deník, zvuk. Po otevření deníku
  a po prvním načtení batohu se nehlásí nic, co už hotové bylo. Připravený úkol jde ve sledovaných před
  ostatní, takže na něj ukazují i mapy.
- `acceptedToday` se počítá z běžících a dnes hotových zakázek (`acceptedTodayOf`), ne ze zprávy.
- **Pořadí sledovaných** (`trackedOrder`, čisté): úkol, na který hráč klikl (`picked`, uložené), k odevzdání, příběh,
  ostatní podle přijetí. Přijetí příběhu nebo nový úkol k odevzdání klik zruší. Mapy, kompas a řádek u cestovního kamene berou totéž pořadí
  z `leads()` (bez sledovaných úkolů další krok příběhu) a ukazují na první, u kterého postava ještě nestojí.
- **Člověk, který chodí (M6.5) nebo stojí jinde před úkolem a po něm (P4, `when`):** cíl jde s ním, i když se deník nezmění. Nápověda na něj je jen jedna a má v katalogu `npc` a `withWalkers` jí po načtení dá živé `x` a `z`, takže tracker, kompas,
  minimapa ani atlas o chodcích nevědí. Slova řeknou trasu („Posel Bohouš, mezi Lipovcem a Rákosnou“), ne ves, kterou zrovna prochází. Kdo si cíl opíše (`{...target}`), má místo té chvíle.
- **Jedna značka na cíl:** `runningMark(druh, připraveno)` v `@ronnage/shared`: běžící příběh `main_run` (zlatý obrys
  s kosočtvercem), vedlejší `active` (obrys), zakázka `daily_run` (obrys květu), `ready` jen u skutečného odevzdání. Stejnou
  má tracker, seznam, malá mapa, minimapa, kompas, atlas i člověk, se kterým se má mluvit (`npcMark`).
- `steps(id)` = cíle a odevzdání jako poslední čárkovaný krok, když úkol bere někdo jiný než zadavatel. Cíl typu `kill`
  bez vlastního textu je „Poraz: …“.
- Nový prohlížeč začne sledovat prvních sedm běžících úkolů; kdo si seznam vyprázdní, má ho prázdný.

## Rozhovor

- Úkoly stojí na záložce „Úkoly“ (M4.20, [client-npc.md](client-npc.md)): k odevzdání, k převzetí, a šedě bez tlačítka rozdělané a „Od úrovně N“ (jen když chybí
  pouze úroveň). Kam který patří, říká `PLACE` v `quests/dialogue-rows.ts`; uvnitř je pořadí příběh, vedlejší, zakázky (`QUEST_GROUP`).
- Stránky se kreslí vpravo od záložek (`DialogueHost.openPage`), mají jednu velikost, dlouhý text se posouvá
  na listu. Zlaté tlačítko tiskne klávesa akce `pickup` (`F`, stojí na něm: `DialogueHost.confirmKey`), mezerník i `Enter` (i z vybrané karty), šipky vybírají odměnu, `Esc` jde zpět, `1`–`3` jsou záložky (u správce truhel i `4`).
- U volby není nic předem vybrané; tlačítko do té doby říká „Vyber si odměnu“. Nabízí se jen to, co povolání
  unese (`rewardChoice`); jediný takový kus je mezi jistými odměnami a zpráva `choice` se neposílá.
- Po přijetí řekne postava text `progress` na stejné stránce: „Úkol přijat“, „Co dál“ (značka, krok, vzdálenost a směr) a zlaté
  „Vyrazit“ (`F`), které rozhovor ukončí (`DialogueHost.leave`). Má-li pro hráče ještě něco nového nebo k odevzdání (u přijaté
  zakázky i další zakázky), jde zpět na záložku „Úkoly“. Po odevzdání **příběhu** se otevře nabídka dalšího příběhového úkolu
  téže postavy (`next`); po vedlejším úkolu a zakázce vždy záložka „Úkoly“ (M4.17). `bag_full` napíše důvod vedle tlačítka a nabídne „Otevřít batoh“.
- Po návratu ze stránky (odevzdání, nabídka, `Esc`) řekne postava větu `.again`, nikdy znovu tu z prvního setkání
  (`greetingAgain` v `dialogue-window.ts`).
- Stránka „Vyřízeno“ má dole blok „Co dál“: značka, další krok, vzdálenost a směr. Ukáže se, když `quest_update` právě splnil cíl `talk` u této postavy a existuje text
  `quest.<id>.say.<cíl>`.
- **Otevřená stránka jde za deníkem, ne jen za odpovědí:** když se odpověď ztratí nebo přijde až po 8 s, nabídka úkolu,
  který už běží, i odevzdání hotového úkolu samy ustoupí (`follow`, `onCompleted` v `dialogue-quests.ts`). Odmítnutí, jehož
  stránku hráč mezitím opustil (`Esc`, „Teď ne“), řekne oznámení; druhý požadavek během prvního odpoví `error.quest_busy`.
- Stránky berou fokus jen přes `DialogueHost.focus` (`mayFocus` okna M6): rozepsaný chat o něj nikdy nepřijde.
- Přípojky M6 rozšířené o M6.1: `DialogueExtension.attach`, od R2.2 `speaksFirst` (u člověka čeká cíl „promluv“ s vlastními slovy: pozdrav se ukáže celý až za nimi), `DialogueHost.refresh` a
  `closePage(slova)` a `leave` (`npc/contracts.ts`).

## Okno „Úkoly“ (`J`)

- Patří mezi výlučná okna (rozhovor, obchod, postava, dovednosti) ve společném slotu; smrt a nová místnost
  ho zavřou a mrtvé postavě se neotevře (`canOpen`), leželo by pod otázkou na návrat. `Esc`: otázka „Zahodit úkol?“ → okno.
- Větvička: jeden list na kapitolu z dat. Hotové a dosažené kapitoly jsou tlačítka, pozdější jen „od úrovně
  N“. Kapitola přeskočená díky úrovni (`or_level`) je obrys se jménem.
- Příběh = úkoly kapitoly, kde příběh pokračuje; když nic neběží, list ukáže další krok s mapou k zadavateli.
  Zakázky mají tři nadpisy: „Rozdělané“ (obrys, pruh postupu, vzdálenost k cíli), „K převzetí“ (kdo a kde ji dá a jak daleko; vyčerpaný denní
  limit = řádek nejde vybrat) a „Dnes hotové“. Počet „Dnes ještě“ (`contractsLeft`) je menší z čísel zbývající limit a zakázky, které jde
  opravdu vzít; při nule „Další dnes nejsou“, a když jsou všechny zaplacené, „Pro dnešek hotovo“.
- Splněný úkol ukáže poslední slova, odškrtané cíle, malovanou památku podle předmětu (`keepsake`, `asset.icon_ui_*`)
  s razítkem a odměnu. Po konci příběhu je místo stránky trofej (`trophyPage`): zlatý věnec se zbraní z posledního úkolu (podle povolání), runa, zvon
  a razítko, „Příběh dokončen“, jméno postavy, malovaný znak každé kapitoly (`CHAPTER_EMBLEMS`, nová kapitola bez obrázku má
  jen list) a tlačítko „Zakázky“. Vejde se bez posouvání i při 1280 × 720.
- V místnosti do 1499 px nebo pod 780 px teče text zadavatele vedle mapy (nejvýš 4 kroky). Odměna každého úkolu příběhu je
  při 1280 × 720 vidět bez posouvání, hlídá to `quest-window-fit.test.ts`.
- Řádky a cíle se při postupu **jen aktualizují**; seznam se staví znovu při jiné záložce, filtru, kapitole
  nebo když úkol přibude či zmizí.
- Malá mapa je jeden `<img>` s `blob:` adresou zmenšeného atlasu (`NavHud.atlasThumbnail`), posunutý přes
  vlastní vlastnosti CSS. Dokud atlas není namalovaný, stojí v rámečku prázdný pergamen se značkou, takže nic neposkočí;
  dotaz na obrázek malování popožene (`WorldAtlas.paintMore`).
- Dokud je deník zavřený, stojí poslední obraz a nic na něm nejde stisknout (`frozen`), rozdělaná otázka se zruší. Zahazování
  a jeho odmítnutí patří svému úkolu: na stránce jiného úkolu se neukáže, odmítnutí pak řekne oznámení.
- `Enter` v okně stiskne tlačítko s fokusem, jinak neudělá nic; chat neotevře ani v Safari, kde klik tlačítku fokus nedá.
- „Ukázat na mapě“ otevře atlas přesně nad cílem a klik doprostřed tam postavu pošle. Střed člověka, kamene, věže
  nebo obřího smrku ale není průchozí, proto klik do minimapy i atlasu prochází `mapWalkPoint` (`npc/map-walk.ts`):
  před tvář člověka, jinak na nejbližší volné místo na straně, odkud postava jde (do 16 m, uzavřené kapsy se přeskočí).

## Tracker a pravý sloupec

- `.hud__right` (`quest-hud.css`) stojí pod minimapou a končí 4 px nad řadou životů. První je panel cestovního
  kamene, pod ním úkoly.
- **Hon na vzácné zvíře (M4.18)** ukazuje pod cílem „7 z 16“ a „Lov tam zvěř, ať se ukáže“, po posledním úlovku „16 z 16“ a „Už se blíží, rozhlédni se“
  (`QuestEntry.coming` od serveru; plný počet bez něj říká „Je blízko, jen lov dál“), a jakmile přijde `rare_sighting`, „Už je tady, jdi za značkou!“.
- **Aspoň jeden řádek je vidět vždy (M4.18).** O místě rozhoduje čistá funkce `trackerPlace` (`ui/quests/tracker-place.ts`, test) desetkrát za
  sekundu z obdélníků sloupce, panelu kamene a otevřených oken, výsledek je v `data-place`:
  1. `list` – celý seznam, dokud na něj má sloupec místo; nad oknem, které do sloupce zasahuje, kratší (řádky se složí, viz níže);
  2. `line` – jen hlavička s prvním úkolem (značka, co dál, šipka, metry): pod panelem kamene (široká jako on) nebo vedle rozhovoru, obchodu
     a okna Úkoly (184 px, bez klávesy); pokyn, který se nevejde, nahradí jméno místa nebo člověka;
  3. `dock` – když okno nebo panel zabere i to místo (obchod v 1024 × 600, vysoký panel kamene), stejný řádek stojí nad vstupem chatu a je
     široký jako chat; nad složeným chatem 260 px. Pro prsty je jen tak široký jako složený chat (na iPadu mini 151 px): název má celý řádek, šipka, metry a počet stojí pod ním.
  4. `foot` – leží-li okno i přes chat (1024 × 600 při velikosti rozhraní 1,4), je řádek dole vedle ukazatele běhu.
- Na všech místech je to tentýž prvek, jen mění rodiče. Klik na řádek mimo `list` otevře okno Úkoly. `visibility: hidden` ani
  `display: none` tracker nikdy nedostane (hlídá `quest-hud-css.test.ts`), jen celoobrazovkové překryvy (atlas, nastavení, správa, smrt) kryjí celý HUD.
- Ověřeno v 1024 × 600, 1280 × 720 a 2150 × 1328 při velikosti rozhraní 0,8, 1 a 1,4 ve světě, u kamene, v rozhovoru, obchodu, Úkolech, postavě
  a knize dovedností. Kdo přidá okno, které může sloupec zakrýt, dopíše jeho selektor do `WINDOWS` v `tracker.ts`.
- Volba, pořadí i sbalení jdou za účtem (oddíl `tracking`, [client-account-settings.md](client-account-settings.md)).
- **Vzácný lov (M4.18):** pod cílem „7 z 16“ s proužkem a „Lov tam zvěř, ať se ukáže“ (`GoalView.hunt` z `QuestEntry.hunt` a `QuestCatalog.hunts`),
  a jakmile tvor přijde, zlatě „Už je tady, jdi za značkou!“. Oznámení (hláška, Deník, zvuk objevu) přijde jednou na entitu tvora, i při víc lovech najednou
  (`App.rareSighted`); místa drží `QuestLogStore.applySighting`, nový deník je zahodí a server je pošle znovu. Mapy: [client-nav.md](client-nav.md).
- Řádek = značka, jméno, šipka podle kamery, vzdálenost k okraji oblasti („jsi na místě“ uvnitř), cíle
  současného kroku. Do sloupce se vejde až sedm úkolů (`MAX_TRACKED`): když je nízký, poslední řádky se složí do jednoho řádku (jméno,
  šipka, metry; `wholeRows`, test), první má cíle vždy, a teprve potom se seznam posouvá kolečkem. Nic se nevynechá ani nepočítá.
  Posunutí zůstane, dokud je první týž úkol; s jiným prvním (klik, k odevzdání) se seznam vrátí nahoru (`keptScroll`, test).
  V 1280 × 720 se celých sedm vejde bez posouvání.
- Levý klik = tento úkol první (míří na něj mapy) a otevře se v okně; pravý klik = nesledovat; hlavička
  sbalí. Vedle okna postavy a knihy dovedností má seznam 184 px (`listWidth`).
- Klik myší nechá fokus, kde byl (jako ostatní tlačítka HUD), takže `Enter` dál otevírá chat; otevřené okno fokus dostane,
  jen když hráč zrovna nepíše.
- Bez sledovaných úkolů jeden řádek s pokynem: název dalšího úkolu a zlatě „Promluv: Rychtář Matěj“, nebo „Příběh
  pokračuje od úrovně N“.

## Pruh nahoře uprostřed

Název oblasti, objev, splněný úkol a kapitola se střídají v jedné frontě: nikdy dva naráz, cokoli vystřídá oblast hned,
jiný okamžik nikdy. Objevené místo se řekne jen jednou: jeho prostá cedule se do 10 s zahodí, ať přijde dřív, nebo
později. Dokud v pruhu stojí objev nebo věnec, jméno vlastní postavy je schované (`setOwnPlateHidden`), víc než tři čekající úkoly se spojí („Úkol splněn +2 další“). Banner invaze a rámeček cíle
po dobu věnce zprůhlední (`data-quest-moment`). Kapitola přijde po posledním hlavním úkolu kapitoly
a pod názvem řekne, co následuje (`chapterAfter`, i s úrovní, když chybí). Věnec, název i odměna stojí ve velké místnosti na
jednom širokém pruhu, listy padají jen po jeho stranách. Nad otevřeným rozhovorem je pruh nižší (věnec vedle textu) a končí nad
obloukem portrétu.
**Poslední úkol příběhu (R2.4)** má místo pruhu kapitoly vlastní list s posledními slovy (`FINALES` v `completion.ts`, okamžik `finale`, 11 s): kapitola byla kratší a svůj konec už jednou
oznámila. V nízké místnosti má neprůhledný podklad, protože leží přes otevřený rozhovor ([client-encounters.md](client-encounters.md#konec-7-kapitoly)).
Přinese-li odevzdání novou úroveň (`leveledUp`, `level_up` nejvýš 1,5 s předem), řekne to zlatý řádek pod názvem a oznámení
„Nová úroveň“ se po dobu věnce schová; naučená dovednost počká, až věnec
zmizí (`afterMoment`), ostatní oznámení leží nad ním. Řádky „Získáno“ a cílů se pod otevřeným oknem schovají. Kdo má
omezený pohyb, vidí hned konečný stav bez animací.

Postup cílů je řádek v zásobníku oznámení o kořisti (`LootToasts.put`), jeden na cíl, aktualizovaný na místě.
Odměna `quest_reward` vlastní oznámení „Získáno“ nemá, ukazuje ji věnec; řádky v Deníku zůstávají.

## Klávesa a tlačítko

Akce `quest_journal` (výchozí `J`, `input/inventory-keys.ts`); uložené nastavení bez ní dostane `J`, jen když je
volné (`ADDITIVE_ACTIONS`), verze nastavení zůstává 6. Čtvrté tlačítko vedle lišty má počet úkolů
k odevzdání (`HudMenu.setReadyQuests`); tokeny šířky `--menu-count` 4, `--cluster-full` 718, `--cluster-min` 476.

## Testy

`quests/*.test.ts` (sklad, sledování, cíle, požadavky, okno, řádky, fronta, kanál), `net/quest-messages.test.ts`,
`ui/quests/dialogue-quests.test.ts` (ztracené, pozdní a opuštěné odpovědi nad falešným DOM), `quests/session.test.ts` (nahraná relace proti skutečnému katalogu, potřebuje `pnpm content:build`),
`ui/quests/quest-hud-css.test.ts` a společná pravidla listů v `ui/ledger/ledger-css.test.ts`.
