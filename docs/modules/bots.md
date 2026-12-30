# Boti serveru („Pocestní“, M4.19)

> Rozhodnutí: [ADR 0064](../adr/0064-server-bots.md), zadání a vlastnictví souborů:
> [docs/milestones/M4.19.md](../milestones/M4.19.md). Tento dokument popisuje hotový stav, naměřená čísla jsou v §14.

## Cesta jednoho bota

1. Admin ve „Správě hry“ pustí boty do hry (nejvyšší počet postav), nebo zapne zátěžový test. Přání uloží server (`bot_control`, `bot_load_run`).
2. Služba `apps/bots` se každé 2 s zeptá na plán (`POST /internal/bots/v1/sync`) a řekne, kdo hraje a co selhalo.
3. Pro každou pozici plánu si vyžádá token (`/session`). Poprvé server založí účet a postavu a uloží je do
   `bot_profile`; příště vrátí tytéž.
4. Bot vstoupí do hry jako prohlížeč, přes nginx (`BOTS_GAME_URL`). Server znovu ověří druh účtu, token a strop.
5. Když ho plán už nechce, místnost ho propustí (4009), nebo odejde sám.

## Server

| Soubor                       | Obsah                                                                  |
| ---------------------------- | ---------------------------------------------------------------------- |
| `src/bots/types.ts`          | kontrakty: `BotRepository`, `BotsDirector`                             |
| `src/bots/director.ts`       | plán: oživení, zátěžový test, poslední slovo služby                    |
| `src/bots/load-recorder.ts`  | měření jednoho kroku testu (`StepRecorder`) a pojistka (`LoadGuard`)   |
| `src/bots/roster.ts`         | kdo je bot dané pozice: jméno (`roster.names`), povolání, vzhled       |
| `src/bots/api-server.ts`     | vnitřní rozhraní na `BOTS_API_PORT`                                    |
| `src/bots/process-meter.ts`  | procesor a paměť procesu („Monitor výkonu“ i zátěžový test)            |
| `src/rooms/zone-bots.ts`     | místnost: přítomnost, strop, propouštění, rozmístění, záložka „Boti“   |
| `src/metrics/bot-metrics.ts` | metriky `ronnage_bots_*`                                               |
| `src/persistence/bots.ts`    | tabulky `bot_profile`, `bot_control`, `bot_load_run` (a `memory-bots`) |

### Plán (`BotsDirector`)

- **Jedny hodiny.** `settle(now)` dožene konec oživení, kroky a konec testu a řekne posluchačům, že se plán změnil. Volá ho
  každý dotaz (služba, vstup, místnost, záložka), takže nic nezávisí na tom, že místnost už tiká.
- **Oživení** se nejdřív uloží a teprve pak platí; když zápis selže, nezmění se nic (`error`). **Zastavení je opačně:** platí hned
  a zápis se opakuje každých 10 s, dokud nevyjde. Stejně se dopíše zpráva o testu. Zastavení vyhraje i nad
  přáním, které se právě ukládá.
- <a id="lidé-mají-přednost"></a>**Lidé mají přednost.** Správce nastavuje **nejvyšší počet postav ve hře** (`BotsLifeWish.count`, sloupec `bot_control.life_count`), ne počet botů. Botů má být
  `max(0, min(50, počet − lidé v zóně))`. Lidi tím server nikdy neomezí. Když člověk přijde, plán klesne do vteřiny a bot s nejvyšší pozicí odejde sám jako po
  nižším počtu. Když člověk odejde, jeho místo se `PLACE_KEPT_MS` (3 minuty) drží: platí **nejvíc lidí za poslední tři minuty** (`placesOfPeople`), takže výpadek spojení, krátká pauza ani přepnutí
  na druhou postavu s boty nehne. Spojení, které čeká na obnovení, a postava po boji jsou pořád člověk (`state.playerCount`). Zátěžový test lidi nepočítá.
  Sloupec i omezení 0–50 zůstaly bez migrace: starší server číslo přečte jako počet botů, tedy stejně nebo o pár botů víc. Proto taky strop nejde nastavit nad 50.
  Hned po startu serveru o lidech neví: pár botů navíc se pak do 5 minut vytratí.
- **Vypnutí bez spěchu.** Po automatickém konci a po „Poslat boty domů“ zůstává plán ještě 5 minut `life` s nulou, aby služba posílala boty domů
  po jednom; `off` by je propustil všechny naráz. „Odvolat hned“ a „Zastavit test“ dají `off` hned.
- **Odchod.** Po změně hodin nebo nižším počtu smí bot zůstat ještě 5 minut (`LEAVE_GRACE_MS`, `mayStay`), služba je mezitím posílá
  domů po jednom. Po „Zastavit“ a při každé změně, které se týká zátěžového testu, platí jen plán.
- **Hodiny** jsou celé hodiny v pásmu `timezone` z `content/bots.yaml`, `from > to` znamená přes půlnoc, `to: 24` do půlnoci.
- **Pozice** dostane účet a postavu při první žádosti o token, zakládá se vždy jedna najednou. Obsazené jméno = další jméno téže
  pozice. Vzhled plyne z `roster.seed`; po nasazení ho neměň, noví boti by vypadali jinak.

### Jména

- **Psaný seznam** `roster.names` v `content/bots.yaml` (nepovinný): 84 jmen, jaká si volí hráči. Pozice n má n-té jméno, od 51. jsou
  náhradní pro ty, jejichž jméno už má hráč (`writtenBotNames`). Teprve když jsou obsazená i náhradní, skládá se jméno ze semínka:
  s krokem `NAME_STEP`, aby se sousedé nerýmovali, a bez jmen proti pravopisu („Hyčyka“).
- **`content:check`** (`tools/content-build/src/bots.ts`) pustí jen jméno, které by si mohl dát hráč (délka, písmena, vyhrazená jména),
  bez slov z filtru chatu, a odmítne dvojníky (stejné nebo o jedno písmeno jiné, bez háčků a čárek) i slova ze jmen lidí, tvorů, míst
  a obchodů hry. Že jméno není z cizí hry, knihy nebo filmu a nepatří skutečnému člověku, hlídá ten, kdo ho píše.
- **Přejmenování při startu:** bot, jehož jméno v seznamu není, dostane nové, když ředitel čte pozice, tedy dřív, než ho tenhle proces zná
  a než by ho `admits` pustil do hry. Bot ve světě se proto nikdy nepřejmenuje. Kdo jméno ze seznamu má (kterékoli), zůstane, další start
  tedy nic nemění. Jsou-li obsazená všechna, nechá si staré a zkusí to příští start; stejně po chybě databáze.
- `BotRepository.rename` mění jen `name` a `name_key` živé postavy s účtem druhu `bot` na své pozici, nikdy postavu hráče. Vzhled, úroveň,
  věci, `version` i `updated_at` (= kdy se naposledy hrálo) zůstávají. O souběhu rozhoduje unikátní index jmen (`name_taken` → další jméno).
- Do logu jde jeden řádek `bots: names from the list` s počty `changed` a `kept`, bez jmen.
- Vyškrtnutí jména ze seznamu přejmenuje při dalším startu bota, který ho má. Nová jména přidávej na konec.

### Začít znovu

`bots_reset` (jen admin, s otázkou, řádek auditu napřed) udělá z každého bota novou postavu: první úroveň, žádné zkušenosti, zlaťáky, úkoly ani objevy a
startovní výbava při prvním vstupu. Účet, pozice, jméno a vzhled zůstávají.

1. `BotsDirector.reset`: plán je hned `off`, místnost všechny propustí v tomtéž kroku a nikoho nepustí dovnitř. Během zátěžového testu se odmítne (`bots_load_running`), podruhé
   naráz také (`bots_reset_running`).
2. Čeká (do 6 s), až v zóně není ani jedna z těch postav (`CharacterDeletionGate.isPresent`, tedy i bez rozběhnutého odchodu) a až se to dozví služba: kdyby `off` neslyšela, vrátila by
   všechny naráz. Slyšela ho každá otázka po začátku, i v téže milisekundě: rozhoduje pořadí volání, ne hodiny. Pak počká na jejich poslední uložení (`CharacterSaveBarrier`). Kdo nestihl odejít = `bots_reset_busy` a nezměnilo se nic.
3. `BotRepository.restart`: **jedna transakce pro všechny, nebo pro nikoho.** Stará postava se vyřadí stejně jako smazaná (`retire`, společné s `softDelete`, ADR 0042): `deleted_at`, předměty, kniha i audit zůstávají
   a `inventory verify` dál sedí. Hned se založí nová pod týmž jménem a pozice se přepíše na ni.
4. Oživení pokračuje samo a boti přicházejí po jednom jako první den (`arrival_s`).

- **Postavy hráče se to nemůže dotknout:** pod zámkem musí sedět druh účtu `bot`, účet i postava pozice a postava musí být živá. Co nesedí, se přeskočí, i kdyby tabulka `bot_profile` ukazovala na
  hráče. Hlídají to stejné scény nad pamětí i PostgreSQL (`bots-repository.test.ts`, `bots-repository.db.test.ts`).
- Staré postavy botů jsou pořád boti: `isBot` je pozná do konce procesu, `inventory economy` podle druhu účtu (dřív podle pozice).

**Kde pak boti jsou.** Všichni začínají v Lipovci a tvorové první a druhé úrovně žijí jen do 150 m od něj (64 kusů, 20 lovišť). Bez omezení by tam naráz lovilo až 26 botů a bez bota by
zbyla v nejhorší chvíli 3 loviště z 20. Proto `life.beginners` v `content/bots.yaml`: na loviště s tvory do úrovně `level` smí **naráz jen `hunters` (8) botů**, ať mají úroveň jakoukoli; ostatní zatím chodí, odpočívají,
mluví a obchodují (`Commons.huntWithBeginners`). Změřeno napodobeninou se skutečnými hlavami a světem, bez úkolů a hráčů (`apps/bots/test/beginners.test.ts`, delší běh s výpisem
`BOTS_HOURS=4`), 30 botů:

|                                          | bez omezení  | 8 lovců      |
| ---------------------------------------- | ------------ | ------------ |
| nejvíc lovců naráz u začátečníků         | 26           | 10           |
| lovišť bez bota v nejhorší chvíli (z 20) | 3            | 9            |
| volných tvorů v nejhorší chvíli          | 81 %         | 91 %         |
| do 170 m od Lipovce po 1 / 2 / 3 h       | 30 / 29 / 16 | 29 / 28 / 20 |
| úrovně po 2 h                            | 3–4          | 2–4          |

Těla kolem Lipovce tedy první dvě až tři hodiny jsou (nejvýš tři postavy v okruhu 20 m), místo na lov ale zůstává. Dál platí všechna pravidla ustupování.

### Zátěžový test

- Kroky a jejich podíly jsou v `content/bots.yaml` (`load.steps`). Prvních `settle_s` se neměří, u krátkého kroku nejvýš polovina.
  `joined` a `errors` platí za celý krok, ostatní sloupce jen za měřenou část.
- Tick: přesné kvantily ze všech délek kroku místnosti. Procesor: `process.cpuUsage` (100 = jedno jádro). Zdržení smyčky:
  `monitorEventLoopDelay` po 10 ms, od naměřené mezery se těchto 10 ms odečítá. Zprávy: přírůstek `ronnage_msgs_in_total`.
- Mimo test se neměří nic (žádné pole, žádný histogram).
- **Pojistka** běží celý test, i v neměřené části: p99 ticků za posledních `for_s` sekund, nebo p99 zdržení smyčky v horší ze dvou
  posledních sekund, je na mezi po celých `for_s` sekund → konec `guard`.
- Konce: `finished`, `stopped`, `guard`, `service_lost` (služba mlčí 45 s), `anchor_left` (postava správce je pryč 30 s), `closed`
  (údržba, vypnutí), `restart` (test zůstal otevřený po pádu serveru). Nedokončený krok má řádek od 10 s měření, po `guard` vždy
  (i z neměřené části: právě ten krok server neunesl).
- Uložených je posledních 10 zpráv, záložka dostává a ukazuje jen poslední.

### Místnost (`ZoneBots`)

- Jednou za sekundu řekne řediteli, kolik je botů a hráčů a kde stojí postava správce (`observe`), a srovná svět s plánem
  (`enforce`); totéž hned při změně plánu a při vstupu bota.
- `ZoneRoom.dismissBot` bota **odstraní ze světa hned** a spojení zavře až potom: zavření čeká na odpověď druhé strany a zaseknutá
  služba by jinak boty ve hře držela. Platí i pro postavu, která dobíhá po boji.
- Místo v testu: kolem správce slunečnicový vzor podle pozice (`sunflowerPoint`, `gather_radius_m`), po světě pozice postupně obcházejí kraje
  (`wild`). Kdo je od svého místa daleko (64 m, po světě 120 m: umřel, nebo místo nebylo průchozí), dostane nové; pětkrát hned, pak nejvýš
  jednou za 10 s.
- Bot oživení, který vstoupí v kraji nad svou úrovní (tam ho nechal poslední krok testu nebo pád serveru), se hned přesune k některému
  cestovnímu kameni kraje, kam smí (`sendHome`; přednost mají kraje vybrané adminem).
- **Země, kam vede jen oblouk (R2.4), dnes vrchol Hlásky, není pro boty** (`src/bots/on-foot.ts`, `FootLand`). Oblouky jsou pro ně zavřené oběma směry, takže by tam zůstali
  navždy, a krok testu „po světě“ háže náhodná místa i do ní (leží v kraji `highland`). Místo se proto vybírá znovu, dokud se k němu nedojde pěšky. Stojí-li nahoře postava
  správce, shromáždí se boti tam, kde končí cesta dolů. Koho tam dostane něco jiného (přivolání správcem, uložená pozice), toho místnost do sekundy přesune dolů, v testu i v oživení.
- Transakce může skončit, až když je bot pryč ze světa. Statistiky peněz a úkolů se proto ptají podle id postavy (`isBotCharacter`), ne
  simulace.
- Na atlasu gm a admina jsou i boti (`gm_map` s `bot: true`, `zone-staff-map.ts`, [gm.md](gm.md)); posílá se i bez `BOTS_SERVICE_TOKEN`.
- `gm_bots` dostává jen správce, který o něj požádal (`bots_watch`), každé 2 s a hned po změně plánu. Kdo odešel nebo ztratil roli, ze
  seznamu vypadne.

### Vnitřní rozhraní

Pořadí kontrol: trasa → token → velikost → JSON → Zod → akce. Před tokenem se z požadavku nečte nic a odpověď je vždy stejná (401
na známé trase, jinak 404). Špatný token se počítá v `ronnage_bots_api_requests_total{result="unauthorized"}` a do logu jde nejvýš
jeden řádek za minutu, bez hodnoty. Server je kvůli tomuto rozhraní členem sítě `ronnage_bots`, proto na téže adrese hned zavírá
spojení na herní port (`src/bots/game-port.ts`): boti chodí přes nginx jako všichni. Nejvýš 5 žádostí o token za sekundu, 16 spojení, pomalý požadavek skončí po 5 s.

### Co boti neovlivní

Právo na kořist: má-li na tvorovi podíl skutečný hráč, podíly botů se nepočítají ([loot.md](loot.md)). Dál `playerCount`, `ronnage_ccu`,
délka relací, smrti (`ronnage_deaths_total` jen hráči a mobové), úrovně, trychtýř nováčků, hráči podle oblastí, teplotní mapa, `ronnage_currency_flow_total`,
příběhový trychtýř a počty úkolů, `inventory economy` (jejich peníze jsou na zvláštním řádku a v `--json` v poli `bots`), síň slávy a body
v invazi. Technické metriky (`ronnage_msgs_in_total`, transakce inventáře, délka ticku, `ronnage_xp_*`, obchody podle krámu) je počítají: měří zátěž.
`moderation role` bota odmítne, databáze také (`account_bot_ck`).

Testy: `test/bots-*.test.ts` (plán, měření, rozhraní, repozitáře, identita), `zone-bots.test.ts`, `zone-room-bots*.test.ts`;
jména `bots.test.ts` v `tools/content-build`.
`bots-repository.db.test.ts` maže tabulky botů, potřebuje proto databázi jen pro testy.

## Služba

`apps/bots` je samostatný proces (image `…-bots`, compose služba `bots` v profilu `bots`). Nemá stav, databázi ani seznam účtů: plní
plán serveru a smí kdykoli zmizet. Chování sdílí s nástrojem na zátěž, ale jen přes `@ronnage/loadtest/kit` (hlídá
`lint:boundaries`, pravidlo `bots-only-loadtest-kit`).

| Soubor                 | Obsah                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------ |
| `src/index.ts`         | start, kontrola živosti na smyčce `BOTS_HEALTH_PORT`, SIGTERM                                    |
| `src/service.ts`       | smyčka: hlášení → plán → pauza; bez serveru 60 s nikdo nehraje (`PLAN_LOST_MS`)                  |
| `src/server-api.ts`    | klient vnitřního rozhraní, chyby nesou jen název                                                 |
| `src/fleet.ts`         | kdo má hrát: příchody, odchody, nové pokusy, hlášení (`FleetCore`, čas a náhoda zvenku)          |
| `src/player.ts`        | rozhraní jednoho bota pro flotilu                                                                |
| `src/outcome.ts`       | čím může spojení skončit a jak se to jmenuje v hlášení                                           |
| `src/load/load-bot.ts` | bot zátěžového testu = `Bot` z nástroje na zátěž, jen cíle chůze jsou z plánu                    |
| `src/life/mind.ts`     | rozhodování bota oživení, čistá funkce stavu: vjem dovnitř, jeden záměr ven                      |
| `src/life/life-bot.ts` | jeho tělo: spojení, převod stavu na vjem a záměru na zprávu, dovednosti a obchod ze sdílené sady |
| `src/life/world.ts`    | co bot ví o zóně z obsahu: loviště, místa, lidé, kraje                                           |
| `src/life/errand.ts`   | další krok úkolů; `gear.ts` lepší kus výbavy a lektvar; `commons.ts` domluva botů mezi sebou     |

### Příchody a odchody (`FleetCore`)

- V testu vstupuje nejvýš jeden bot za 0,7 s (nginx dovolí 2 za sekundu), v oživení jeden za `life.arrival_s`. Nejvýš 6 vstupů čeká
  na odpověď. Každý vstup má čerstvý token.
- Spadlé spojení: nový pokus za 5 s, pak dvojnásobek až do minuty, s rozptylem. Kdo vypadl se serverem, drží si místo: po restartu se
  vracejí všichni hned tempem 0,7 s (50 botů do minuty), ne po jednom jako noví.
- 4009 = plán bota nechce: žádná chyba, čeká na plán. 4010 = údržba, také není chyba. 4001 = minutu to nezkouší nikdo. 4004 = jednou
  hned s novým tokenem.
- V oživení odcházejí po jednom, nejdřív ti, kdo zrovna nebojují, a všichni do 4 minut (server by zbylé vyhodil po 5). Vypnutí a každá
  změna testu platí hned. Jiný režim = bot odejde a vrátí se s druhou hlavou.
- SIGTERM: všichni se odhlásí, nejvýš 10 s, konec 0.
- Hlášené chyby: `join_failed`, `join_refused`, `session`, `lost`, `timeout`, `rate_limited` (texty `ui.admin.bots.error_reason`).

### Oživení (`life`)

Čísla jsou jen v `content/bots.yaml` (`life`), tady je, co znamenají. Bot přemýšlí každých 0,4 s a rozhoduje v tomto pořadí: smrt →
**skuteční hráči** → invaze → obrana → vlastní boj → vlastní kořist → zotavení → co zrovna dělá → co dál.

- **Hráč má přednost.** Bot nikdy nezaútočí na tvora, který má cíl, je zraněný, má ho vybraného kdokoli jiný, nebo stojí do `creature_m` od
  hráče. Vlastní boj pustí, jakmile se do něj hráč zapojí. Bojuje-li hráč do `fight_m`, bot lov ukončí, odejde aspoň `retreat_m` daleko
  a `away_s` se tam nevrátí. Brání se jen tvorovi, u kterého žádný hráč není, jinak uteče.
- **Kořist:** po každém `self` pošle `set_auto_loot off` (automat by bral i to, co po hráči zbylo) a zvedá jen `isProtected` drop
  s vlastním `ownerId`.
- **Žhavá země (M4.18):** viz [níže](#žhavá-země-a-vzácní-tvorové-m418). Na útočníka, který na ní stojí, bot počká 5 s (na dosah udeří hned), pak odejde.
- **Lov:** jen loviště s tvory od `prey.below` pod do `prey.above` nad svou úrovní, v krajích, které admin vybral (nic = všechny)
  a které se úrovní potkávají. Loviště, kde se o ně dělí silnější útočný tvor
  (smíšené skupiny od M4.18, `Ground.danger` nad `prey.above`), vynechá. Nikdy vzácný tvor, tvor invaze ani silák (`leash_reset`). Posledních `leave_creatures` volných tvorů nechá
  být. Mezi dvěma tvory čeká `kill_pause_s`: to určuje, jak rychle roste a kolik píše do ledgeru. Když vyrostl z okolí, vydá se na jednu
  dlouhou cestu k nejbližšímu vhodnému lovišti. U začátečníků loví naráz nejvýš `beginners.hunters` botů ([proč](#začít-znovu)). **Nevyhovuje-li úrovni žádný vybraný kraj, bot neloví** a zůstává v osadách.
- **Žádný dav:** boti jednoho procesu si říkají, kam jdou a koho loví (`Commons`). Kde je `crowd.max` postav v okruhu `crowd.radius_m`, tam
  bot nejde a nezůstane; dva boti nikdy neloví téhož tvora.
- **Nestojí v cestě:** neusedne blíž než `clear_m` od člověka, cestovního kamene a předmětu úkolu; zraněný bot nejdřív poodejde.
- **Ostatní:** procházka k rozcestí, kameni nebo vyhlídce (do `trip_m`), odpočinek vsedě, rozhovor (`talk_s`), obchod (prodá nepotřebné, koupí
  lektvar, nechá si, co chtějí úkoly), úkoly (odevzdat → pokračovat → vzít nový, nejvýš tři najednou), cesta domů. Vybírá se podle
  vah `activities`; co nejde, to se přeskočí.
- **Invaze:** od ohlášení do konce nikdo nejde k napadené osadě a kdo tam je, odejde. Body za ni bot nemá (`Player.bot`).
- **Nikdy nepošle `chat`.** Server ho od bota nepřijme.

### Žhavá země a vzácní tvorové (M4.18)

Platí pro oba druhy botů; `pnpm loadtest` se tím nemění (`BotConfig.hazardsFor`, `leaveRare` a `leaveMobs` dává jen `LoadBot`).

- **Cíl nikdy neleží na zemi, která pálí,** ani na jejím okraji (0,5 m): `hurtingGroundOf` (`tools/loadtest/src/hazards.ts`) ji ze
  schůdné mřížky vyřízne, takže ji nezná procházka, loviště, odpočinek, ústup ani místo v zátěžovém testu. Tvora, který na ní stojí, bot nenapadne.
- **Kdo na ní přesto stojí** (dobojoval tam, vstoupil do hry, dal ho tam server), sejde nejkratší cestou dřív než cokoli jiného: reflex `StepOff`, v oživení
  do 0,4 s, v testu do 0,25 s od zprávy `hazard_state`. Kdo přes prasklinu jde, jde dál. Reflex je v těle bota, hlava vidí jen přerušenou cestu.
- **Z plochy na zemi odejde** (R2.1, [marks.md](marks.md)) týmž reflexem: 0,4–0,9 s po zprávě `ground_mark` (vlastní proud náhody) jde bot nejkratší cestou ven
  (`wayOut`), dřív než cokoli jiného, a dokud plocha neskončí, zůstane venku. Totéž platí pro hořící zem, která po ní zbude.
- **Stružka na mělčinách** (P1, [tide.md](tide.md), `tools/loadtest/src/sea.ts`) není cílem v žádnou hodinu, ani její okraj, a dokud teče, nikdo v ní nestojí: týž reflex, čas světa bere ze zpráv `walkers` a `walker_state`. Proud bota nikdy neveze, jen by
  tam překážel. Přejít ji smí a mělčina ho zdržuje jako hráče. Čluny má zavřené jako všechny oblouky, nálezy nehledá.
- **Za lidmi, kteří chodí, boti nejdou** (M6.5, `src/walkers.ts`): rozhovor by je na cestě zdržel. Neberou ani úkol, který takového člověka potřebuje, a na jejich zastávkách
  nestojí.
- **Vzácného tvora nenapadne nikdo,** ani když ho přivolal lovec a stojí hned vedle; před útočícím bot oživení odejde. Úkoly, které vzácného tvora
  chtějí (`rareHuntsOf`), boti neznají (`src/rare.ts`): svými úlovky by ho přivolali a nechali stát.

- **Hrad patří hráčům** (H1, `castlesOf` v `@ronnage/content-schema`, `src/castles.ts`): landmark s vlastními podlahami (`map.floors`) není bodem zájmu ani jeho cestovní kámen (procházka služby, `sendHome` serveru), jeho lidi bot nenavštíví a nevezme úkol, který tam začíná, končí nebo vede. Žádné jméno hradu v kódu není, platí to
  i pro příští.
- **Události patří hráčům** (R2.3): v simulaci bot řetěz nezačne, nezvětší, nemá body a oheň mu nejde uhasit. Bot oživení navíc odejde z místa běžícího kroku a
  nechodí tam (`chainPlaceKey`), úkol s cílem `event` nevezme a tabuli s takovou zakázkou celou vynechá (`withoutEvents`): zakázky dne se losují z celé tabule, jedna
  z nich se vyjmout nedá.
- **Popeláře nenapadne nikdo** (R2.2): tvorové, kteří jsou lidé (`appearance.person`, `creaturePeopleOf`), patří hráčům jako ti vzácní, protože jejich tábory jsou část
  příběhu. Bot oživení před útočícím odejde, jejich dvojice nejsou lovištěm. Kapitolu, která do táborů vede, boti neznají celou (`withoutCreaturePeople`).

### Zátěžový test (`load`)

Bot útočí, sbírá, polovina běhá, polovina používá dovednosti a plní úkoly, pětina obchoduje, nikdo nemluví. Shromáždění chodí do
`load.gather_radius_m` kolem postavy správce, plán nese její polohu. Kdo je o 6 m dál (správce odešel, honil tvora), nechá všeho a běží
zpátky (`BotConfig.recall`), a navštěvuje jen lidi v tomhle dosahu: správce má mít všechny na dohled. Rozptýlení se potulují do 40 m kolem místa, kam je dal server.

### Ladění

`LOG_LEVEL=debug` ukáže, proč kdo skončil, `trace` každý záměr a každé odmítnutí serveru. Lokálně: server s `BOTS_SERVICE_TOKEN`,
`pnpm dev` a `pnpm --filter @ronnage/bots dev` (`BOTS_GAME_URL` = adresa Vite), nebo compose `--profile bots`.

Testy (`pnpm vitest run --project bots`): `mind.test.ts` (každé pravidlo ustupování jednou scénou), `fleet.test.ts` (tempo, každý konec,
SIGTERM), `bodies.test.ts` (obě těla proti falešné místnosti: každá zpráva projde schématem protokolu), `life-world.test.ts` (skutečný
obsah), `service.test.ts`; `hazards.test.ts` v `tools/loadtest`. Celek proti běžícímu stacku: `pnpm e2e -- bots`.

## R2.4: vrchol Hlásky botům nepatří

Portál botovi řekne vždy `locked` (i ten dolů) a strážce `not_needed`, ať má v deníku cokoli; rozhoduje to simulace (`travel.portal`, `encounters.start`), ne služba. Bot
proto nikdy není v aréně ani nezabírá jedno z osmi míst. Úkol a zakázku se strážcem služba nebere (`apps/bots/src/rare.ts`). Ze stejného místa nebere ani úkol [společníka](companions.md) (D2, `withoutCompanions`): bot ho nikdy nemá a jeho příkaz server odmítne `invalid`.

R3: bot nemá odpověď zkoušky ([branches.md](branches.md), `ranksOf` = 0) a úkol s cílem `answer` služba nevezme.

## P2 až P5: mělčiny

Boti smějí na úroveň 21 až 23 a na mělčinách loví jako jinde. Co jim nepatří, vyřadí z obsahu jediná funkce `contentForBots` (`src/rare.ts`), kterou mají obě hlavy; nové pravidlo patří do ní.

- **`withoutTide`:** loviště tvorů s `phase` (Pan domácí), úkoly a celé tabule, které chtějí takového tvora nebo věc pod vodou. Pan domácí je navíc `rare`, takže ho nenapadne ani zátěžový bot.
- **Bdělí** jsou lidé (`appearance.person`), platí pro ně totéž co pro Popeláře; s nimi odpadne celá kapitola 9 a tabule Háty.
- **Velká voda:** bot ji nezačne, nezvětší a z místa kroku odejde jako u každého řetězu. Lampu nerozsvítí (`not_needed`), do `fighters` se nepočítá.
- **Kdo po příběhu stojí jinde** (`npcs[].when`), stojí pro bota tam, kde příběh začíná (`isPlacedFor(řádek, () => false)`), i pro zátěžový nástroj.
