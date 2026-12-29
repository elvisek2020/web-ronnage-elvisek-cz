# Roadmapa RonnAge po M4.4

Návrh pořadí dalších milníků (prosinec 2026). Hotové jsou M0–M4, M4.1–M4.15, M4.3.1, P1
včetně druhé části P1.2, M4.16, M5, M5.1, M7 a M6.2. M4.6 a M4.7 vyšly společně s protokolem v7. M4.8 (ovládání myší
a sezení) s klientskou dávkou M4.8.1 (běh 9 m/s, skrytí chatu, panel „O hře“, koule životů
a many s lištou akcí), P1.2 (ohlášená údržba a telemetrie), M5 (kořist, inventář, výstroj
a účetní kniha), M7 (dovednosti, efekty a nastavitelná lišta akcí) a M5.1 (události lite) vyšly 22. 12. 2026 ve společném nočním vydání 20261222.0536 s protokolem v9 (jedno zvýšení z produkční v7, vývojová v8 z M4.8 se nevydala). Vydání 20261222.1937 (22. 12. 2026) přineslo společně dávku M4.9 podle přání hráčů po nočním vydání (vsedě nejdřív vstát, nápis „Odpočíváš“ nad postavou, runové ukazatele životů a many, lišta akcí s 10 pozicemi, širší kniha dovedností, až tři postavy na účet; sama protokol ani databázi nemění), M4.10 (automatické sbírání kořisti, 15s kořist, předměty na liště, správcovské menu), M4.11 (HUD v2 s vodorovnými ukazateli, záložky nastavení, mazání postav), M4.12 („Správa hry“ 2: větší okno, jednotná tlačítka, hlášení chyb ve hře, ban a unban ze hry pro GM i admina) a M6.2 (větší svět: jedna zóna 1 × 1 km, cestovní kameny, objevy a atlas světa); vyšly s protokolem v10, obsahem formátu 11 a migracemi `0011_m4_10_hotbar_items`, `0012_m6_2_discovery` a `0013_m4_11_character_delete`. Co přijde po R2, říká §2 („Po R2“). M4.3 (grafika a vzhled postavy) je hotová, v produkci běží jedna zóna Lipovské pomezí (1 × 1 km). Pořadí určuje
**hodnota pro hráčstvo ÷ úsilí a riziko**. Nejdřív jdou levné výhry v orientaci a ovládání, potom
sociální základ (chat), MVP podle PRD (M5, M7, M6) a nakonec obsah, který na nich stojí (úkoly,
události, větší svět). Bumpy protokolu se sdružují, **nejvýš jeden na milník**, protože každý
bump odpojí přihlášené klienty (4001).

Nápady uživatele jsou označené ★. Odhady: S = dny, M = do 2 týdnů, L = 2–4 týdny, XL = víc.

## 1. Tabulka milníků

| Milník   | Obsah                                                                                                                                                                                                                                                                                                                                                                                                                                    | Přijetí                                                                                                                                          | Odhad | Závislosti         |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----- | ------------------ |
| M4.3 ★   | **lepší grafika**: terén, modely postav, vzhled postavy (hotovo)                                                                                                                                                                                                                                                                                                                                                                         | textury terénu, modely postav, vzhled vidí ostatní                                                                                               | L     | M4.2               |
| M4.3.1 ★ | druhý průchod grafikou: světlo a obloha, dlažba, kamenné hradby, voda, travní porost, modely kance a brouků (hotovo)                                                                                                                                                                                                                                                                                                                     | referenční pohledy výrazně lepší, výkon v rozpočtu M4.3                                                                                          | M     | M4.3               |
| P1       | provoz (souběžně): zálohy DB s testem obnovy, ohlášená údržba, obnova hesla, serverová telemetrie, „Nahlásit chybu“, ADR bez placených výhod (hotovo: zálohy, obnova hesla, hlášení chyb a ADR v P1, ohlášená údržba a telemetrie v P1.2)                                                                                                                                                                                                | obnova zálohy v CI projde, restart ohlásí odpočet a nic se neztratí                                                                              | M     | –                  |
| M4.5 ★   | orientace a ovládání: **kompas**, **minimapa**, mapa na `M` se špendlíkem, **běh na Shift**, registr kláves, jmenovky a barvy úrovní, nápis oblasti (hotovo)                                                                                                                                                                                                                                                                             | na minimapě je vidět okolí, běh je o 40 % rychlejší a v boji se vypne                                                                            | L     | M4.3               |
| M4.6 ★   | **pohyb WASD** (`steer`, kolize, skluz po stěně), kamera za postavou, průvodce prvními kroky (hotovo)                                                                                                                                                                                                                                                                                                                                    | WASD bez cukání při 150 ms pingu, 50 botů se `steer`, desync pod 0,5 m                                                                           | L     | M4.5               |
| M4.7     | chat (okolí, zóna, šepot, systém), bubliny, blokování a nahlášení, minimální GM nástroje s auditem (hotovo, protokol v7 společně s M4.6)                                                                                                                                                                                                                                                                                                 | dva prohlížeče si píšou, blokovaná postava je skrytá, GM příkaz je v auditu                                                                      | L     | P1                 |
| M4.8 ★   | **ovládání myší** (levé tlačítko na tvora útočí, pravé = interakce, vstup pro NPC z M6) a **sezení** s trojnásobnou regenerací (hotovo, vydáno 22. 12. 2026 s protokolem v9 spolu s P1.2, M5 a M7); dávka UI M4.8.1: běh 9 m/s, skrytí chatu, „O hře“, koule a lišta akcí                                                                                                                                                                | útok levým tlačítkem, vsedě regenerace ×3, v boji si sednout nejde                                                                               | M     | M4.7               |
| M5       | drop, pickup, inventář, equip + štítky kořisti, popisky a porovnání výbavy, vzácné pojmenované moby, pravidla práva na kořist (hotovo, vydáno 22. 12. 2026 s protokolem v9 spolu s M4.8, P1.2 a M7)                                                                                                                                                                                                                                      | předmět přežije restart, cizí kořist nejde sebrat v ochranné době                                                                                | XL    | M4.7               |
| M5.1 ★   | **události lite**: invaze na město a víkend dvojnásobných XP (rozvrh nebo GM; hotovo, vydáno 22. 12. 2026 v nočním vydání)                                                                                                                                                                                                                                                                                                               | invaze proběhne se seedem v `sim:run`, odměnu dostanou všichni, kdo přispěli                                                                     | M     | M5, M4.7           |
| M7       | skilly a třídy (F2) + lišta rychlých akcí, lišta sesílání a buffů, cíl cíle a assist, první dovednosti mobů (sezení přešlo do M4.8; hotovo, vydáno 22. 12. 2026 s protokolem v9 spolu s M4.8, M5 a P1.2)                                                                                                                                                                                                                                 | nová třída jen přes YAML, lišta přežije přihlášení na jiném počítači                                                                             | XL    | M5                 |
| M4.9 ★   | **dávka UI a lobby** podle přání po nočním vydání: vsedě nejdřív vstát (server odmítne pohyb klíčem `error.sit_stand_first` ve stávajících zprávách; vydává se s M4.10: protokol v10, obsah formátu 11, migrace 0011), nápis „Odpočíváš“ nad postavou, bez spodní nápovědy, runové ukazatele, lišta 10 pozic (1–9, 0), širší kniha dovedností, tlačítka úvodu a lobby, až 3 postavy (hotovo, vydáno 22. 12. 2026 ve verzi 20261222.1937) | vsedě pohyb odmítnut a postava sedí dál, lobby se 3 postavami, lišta 1–9 a 0                                                                     | S     | M7, M5.1           |
| M4.10 ★  | **pohodlí s kořistí**: automatické sbírání do 3,5 m (vypínatelné), kořist 15 s s ochranou 10 s, výraznější kořist na zemi; **předměty na liště akcí**; **správcovské menu** „Správa hry“ (hráči online, oznámení, události, údržba pro admina; hotovo, vydáno 22. 12. 2026 ve verzi 20261222.1937, protokol v10)                                                                                                                         | kořist v batohu bez zprávy `loot_pickup` (E2E), admin ohlásí údržbu ze hry                                                                       | M     | M5, M7, M5.1, P1.2 |
| M4.11 ★  | **HUD v2, záložky nastavení a mazání postav**: vodorovné ukazatele životů a many, tlačítka oken u lišty akcí, herní nabídka vlevo nahoře, minimapa v rohu, vypínatelný stavový panel, Nastavení se záložkami (Ovládání je záložka), měkké mazání postav v lobby (hotovo, vydáno 22. 12. 2026 ve verzi 20261222.1937, protokol v10 beze změny, migrace `0013`)                                                                            | smazání postavy v lobby (E2E `delete`), jméno i místo zase volné                                                                                 | S     | M4.9               |
| M4.12 ★  | **„Správa hry“ 2** podle připomínek k oknu z M4.10: větší a čitelnější okno, jednotná tlačítka a formuláře, záložka **Hlášení chyb** (seznam, filtr, detail, změna stavu, odznak nových), GM akce na záložce Hráči včetně **banu ze hry pro GM i admina** (jen na nižší roli), hledání hráče a umlčení i mimo hru (hotovo, vydáno 22. 12. 2026 ve verzi 20261222.1937, protokol v10 jen rozšířený, bez migrace)                          | GM zabanuje hráče ze hry (4008, přihlášení 403), přečte a označí hlášení chyby (E2E)                                                             | S     | M4.10, P1          |
| M4.13 ★  | **připomínky z hraní:** zraněný mob se hned neuzdraví a boj jde dokončit, 565 mobů místo 325 (mírumilovná zvěř kolem Lipovce), ukazatele životů a many přes celou spodní lištu, dvojnásobný chat, širší panel cestovního kamene se jmenovkou nad kamenem, kategorie při předávání předmětu (hotovo, vydáno 23. 12. 2026 ve verzi 20261223.0505, [spec](milestones/M4.13.md))                                                             | mág úrovně 4 uloví srnku v 50 z 50 běhů, u každé strany městečka je aspoň 5 mobů                                                                 | M     | M4.12, M6.2        |
| M4.14 ★  | **jedno okno Postava, přehledné lobby a kamera 10–90°** podle připomínek po vydání 20261222.1937: vlastnosti, živá postava s výbavou a batoh v jednom nemodálním okně, dvě obrazovky lobby, mapa se zavírá i klávesou `M` (hotovo, vydáno 23. 12. 2026 ve verzi 20261223.0505; jen klient, [spec](milestones/M4.14.md))                                                                                                                  | předmět přetažený na postavu si vezme, `C`/`I`/`M` okno otevřou i zavřou, kamera 10° i 90°                                                       | S     | M4.11, M5          |
| M4.15 ★  | **připomínky z hraní v Safari:** zvuk v Safari, načítací obrazovka bez náhradní grafiky, chůze kamkoli v zóně po úsecích, super režim pro GM a admina, větší Nastavení, malované ikony (hotovo, vydáno 23. 12. 2026 ve verzi 20261223.0505, [spec](milestones/M4.15.md))                                                                                                                                                                 |
| M4.16 ★  | **připomínky z hraní 2:** nové výchozí klávesy (běh sám, `F` a mezerník mluví a sbírají), nastavení v účtu, dovednost dojde na dosah, `Tab` podle obrazu, přetahování na liště i v Safari, „Monitor výkonu“, celá obrazovka, `Esc` zavře obchod, odměny invaze podle úrovně (hotovo, vydáno ve verzi 20261223.1845, protokol v11 jen rozšířený, migrace `0016`, [spec](milestones/M4.16.md))                                             | dovednost z dálky dojde a zasáhne (E2E `skills`), nastavení platí v druhém prohlížeči (E2E `settings`), nájezd vyplatí podle úrovně (E2E `raid`) | M     | M4.15, M5.1        |
| M4.19 ★  | **boti serveru a síň slávy:** oživení světa a zátěžový test ze „Správy hry“ (nejvýš 50, oddělený kontejner), Síň slávy (hotovo, vydáno ve verzi 20261224.0400, migrace `0017`, [spec](milestones/M4.19.md)); od 20261224.1400 u totemů v osadách ([ADR 0065](adr/0065-hall-of-fame.md))                                                                                                                                                  | 50 botů 15 minut na ostré hře se zprávou po krocích                                                                                              | M     | M4.16, M4.17       |
| M4.20 ★  | **přestavba kódu na menší části:** funkce se připojují k hostiteli na klientovi i serveru, okna, vlastní záměry a věci ve světě mají jedno místo, nahrávky chování hlídají každý další krok (hotovo, vydáno ve verzi 20261225.0430, [spec](milestones/M4.20.md), [ADR 0082](adr/0082-feature-hosts.md))                                                                                                                                  | nahrávky beze změny, E2E `all`, tik se 100 boty jako dřív                                                                                        | M4.19 |
| M6       | NPC obchod, perzistence, ledger, load test + rozhovory s NPC jako vstup do služeb (hotovo bez skladu, vydáno 23. 12. 2026 ve verzi 20261223.0830, [spec](milestones/M6.md))                                                                                                                                                                                                                                                              | 300 botů, tick p99 pod 30 ms, nákup jen přes ledger                                                                                              | L     | M7                 |
| M6.1 ★   | **úkoly**: příběh v šesti kapitolách, vedlejší úkoly, předměty ve světě, denní zakázky, okno Úkoly                                                                                                                                                                                                                                                                                                                                       | nová postava dohraje první kapitolu, odměna právě jednou (E2E `quest`)                                                                           | XL    | M6                 |
| M6.2 ★   | **větší svět** jako jedna otevřená zóna 1024 m (Lipovské pomezí): 10 krajů úrovní 1–20, cestovní kameny, objevy, body oživení, atlas světa, denní cyklus, počasí a nové vykreslování (uživatel ho předřadil před M6 a M6.1; hotovo, vydáno 22. 12. 2026 ve verzi 20261222.1937 s M4.9–M4.12)                                                                                                                                             | z Lipovce do Rákosné, objev kamene, cesta zpět, objev přežije nové přihlášení (E2E `world`)                                                      | XL    | M7                 |
| M6.2.1   | **vizuální průchod** světem: hustší osady, ucelená vegetace, pestřejší zem, zastínění koutů (ambient occlusion), život v okolí, noc (další krok po vydání M6.2)                                                                                                                                                                                                                                                                          | referenční pohledy výrazně lepší než v M6.2, výkon v rozpočtu M6.2                                                                               | M     | M6.2               |
| M6.3 ★   | **jižní pobřeží a město Kotvín** (vydání R1): zóna roste na 1024 × 1536 m, otevřené moře, opevněné přístavní město, maják, noční světla, 13 lidí, 6 obchodů, 6 úkolů, 54 tvorů (vydáno ve verzi 20261223.2200, [spec](milestones/M6.3.md)). Více zón s přechody branou, mlha mapy na serveru a svitek návratu se přesouvají do M10/M11                                                                                                   | z Lipovce kamenem na náměstí, pěšky na konec mola a k majáku (E2E `town`)                                                                        | XL    | M6, M6.1           |
| M4.17 ★  | **průchozí starý svět, mapy a rozhovory** podle připomínek k vydání 20261223.1230: audit chůze klávesami, řidší lesy, rovná voda, Kamenná lávka, Tábor v olšinách s cestovním kamenem, mapy jen k prohlížení, přesun GM a admina ke kamenům, skupiny v rozhovoru (vydáno ve verzi 20261223.2200)                                                                                                                                         | audit: nejvýš 1 % chůzí klávesami skončí bez viditelné překážky; E2E `game`                                                                      | M     | M6.3               |
| M4.18 ★  | **připomínky z hraní 3** podle hraní vydání 20261223.2200: žhavá země pálí, 1 198 tvorů ve skupinách po 6–8, hony na vzácná zvířata s jistým koncem, prodej čehokoli najednou, útok (`E`) a sednutí (`V`) vedle lišty, nová výchozí lišta s nejlepším lektvarem, sledované úkoly nikdy nezmizí, legenda atlasu bez špendlíku, kód polohy pro správce, cesta ke Kamennému stolu a čtyři brody                                             | hotovo, vydáno ve verzi 20261224.0130; [spec](milestones/M4.18.md), ADR 0070–0072                                                                |
| M6.4 ★   | **pobřeží v celé šířce** (R2 z M6.3): Slaniska a Vraní útesy s osadami, čtyři nové kameny, čtyři lidé, čtyři úkoly a zakázky, 288 tvorů, Hraniční vrchy a tři cesty místo zdi na z 1024, mosty, mola a palisády průchozí tak, jak jsou nakreslené, nová Vyhlídka na Hřebeni (hotovo, vydáno ve verzi 20261224.0700, [spec](milestones/M6.4.md))                                                                                          | pěšky třemi cestami ze starého kraje do Solniček, Kotvína a Podmajáčí; E2E `town`                                                                | L     | M6.3, M4.18        |
| M8       | party (sdílené XP, rámečky členů), přátelé a seznam online, enchant (F2)                                                                                                                                                                                                                                                                                                                                                                 | testy šancí se seedem, XP se dělí podle `balance.yaml`                                                                                           | L     | M6.2               |
| M8.1 ★   | **velké události**: světový boss s fázemi a varováním na zemi, podíl na boji, sezónní akce                                                                                                                                                                                                                                                                                                                                               | boss se seedem v `sim:run` (scénář `boss`), kořist podle podílu                                                                                  | L     | M8, M5.1           |
| M9       | trade, craft, klany (F3) + sběr surovin, žebříčky, kosmetika z úspěchů, heuristiky proti botům                                                                                                                                                                                                                                                                                                                                           | trade bez duplikace (test souběhu)                                                                                                               | XL    | M8                 |
| M10      | PvP a karma, instance (F3–F4) + první dungeon pro skupinu                                                                                                                                                                                                                                                                                                                                                                                | stavový automat karmy pokryt testy, instance se po odchodu zruší                                                                                 | XL    | M9                 |
| M11      | dlouhodobý růst: úrovně 21–40, druhé povolání, škálování na více procesů (Redis), anglická verze                                                                                                                                                                                                                                                                                                                                         | 300 botů ve 3 zónách na 2 procesech, p99 pod 30 ms                                                                                               | XL    | M10                |

Kde skončily nápady uživatele:

| ★ Nápad                       | Milník     | Poznámka                                                                                                        |
| ----------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------- |
| kompas a minimapa             | M4.5       | hotovo; čistě klient, bez nových dat ze serveru (AOI zůstává)                                                   |
| běh na Shift                  | M4.5       | hotovo; `run` v `move_to`, `set_run`, „vždy běžet“, zámek v boji                                                |
| pohyb WASD                    | M4.6       | největší technické riziko sady, vlastní milník a ADR                                                            |
| lepší grafika                 | M4.3, M6.2 | hotovo (M4.3 + M4.3.1); výškový terén, voda, denní cyklus a počasí v M6.2                                       |
| větší svět a další zóny       | M6.2, M6.3 | M6.2 = jedna zóna 1 km, M6.3 = pobřeží s Kotvínem v téže zóně, další zóny v M10/M11                             |
| eventy                        | M5.1, M8.1 | lite verze hned po kořisti, boss a sezónní akce po party                                                        |
| questy                        | M6.1       | po NPC; když se M7 protáhne, jde M6.1 hned po M5 (ledger existuje od M5)                                        |
| automatické sbírání           | M4.10      | hotovo; server sbírá do 3,5 m stejnou transakcí, kořist žije 15 s                                               |
| předměty na liště             | M4.10      | hotovo; jen použitelné předměty, počet a čekání na pozici                                                       |
| menu pro správce              | M4.10      | hotovo; okno „Správa hry“ nad `gm_command`, ban ze hry přidal M4.12                                             |
| nový HUD, mazání postav       | M4.11      | hotovo; vodorovné ukazatele, tlačítka oken, záložky nastavení, měkké smazání s uvolněním jména                  |
| správa hry 2, ban ze hry      | M4.12      | hotovo; větší okno, hlášení chyb ve hře, ban a unban pro GM i admina (jen nižší role)                           |
| okno Postava s inventářem     | M4.14      | hotovo; vlastnosti, živá postava a batoh vedle sebe, nasazení přetažením na postavu                             |
| kamera 10–90°                 | M4.14      | hotovo; přesně shora i nízko nad zemí, kopce a budovy kameru nezakryjí                                          |
| zvuk v Safari, čisté načítání | M4.15      | hotovo; tlačítko zvuku v HUD, načítací obrazovka do prvního úplného snímku                                      |
| chůze kamkoli z mapy          | M4.15      | hotovo; hrubá trasa a přesné úseky za chůze, vlaječka cíle                                                      |
| mapy jen k prohlížení         | M4.17      | hotovo; klik do map postavu neposílá (kromě super režimu), známý kámen odkryje svůj kraj                        |
| nové kraje jako jeden celek   | M6.4       | hotovo; vrchy místo zdi, pobřeží od kraje ke kraji, atlas bez prázdného papíru                                  |
| super režim pro správce       | M4.15      | hotovo; tři vypínače, audit, konec odchodem nebo ztrátou role                                                   |
| žhavá země, víc tvorů, hony   | M4.18      | hotovo; pravidlo „země, která zraní“ (`balance.hazards`) počítá i s pozdějšími útoky na zem                     |
| klávesy, nastavení v účtu     | M4.16      | hotovo; druhá řada lišty přes `Shift` a klany na `G` mají klávesy volné                                         |
| aplikace pro Mac a Windows    | ADR 0054   | hotovo, balíčky se vydají zvlášť; Electron nad živou hrou, stažení z `/download/`, tlačítko na úvodní obrazovce |
| úprava vzhledu postavy        | –          | odloženo; vzhled je po založení neměnný (ADR 0015), potřebuje server, pravidla a ADR                            |

## 2. Nové milníky

### P1 Provoz (souběžně s ostatními)

- **Proč:** produkce běží a ztráta postupu nebo zapomenuté heslo dnes znamená ztracenou postavu.
  Hlášení chyb ze hry zrychlí vývoj přes AI.
- **Co:** kontejner `backup` (pg_dump, šifrování, rotace, kopie mimo stroj) a CI job obnovy.
  Ohlášená údržba přes S→C `server_notice {i18nKey, params, shutdownAt?}`, pak autosave
  a zavření. Obnova hesla e-mailem. Serverová telemetrie z EventBus do Prometheus (úrovně, smrti,
  trychtýř nováčků, teplotní mapa 8 m). Tlačítko „Nahlásit chybu“ v Esc menu (verze, zóna,
  pozice, poslední chyby konzole). Krátká ADR „bez placených výhod“.
- **Technika:** `POST /api/auth/password-reset/{request,confirm}` po vzoru M4.1 (SHA-256
  tokeny, jednorázové, request vždy 204, confirm zneplatní refresh tokeny). `POST /api/bug-report`
  s limitem na účet, uložení do tabulky `bug_report` (migrace). Telemetrie jen se serverovou
  stranou a nízkou kardinalitou, pseudonymní id a retence 90 dní. `server_notice` je nová S→C
  zpráva, takže se přibalí k bumpu M4.5.
- **Rizika:** zálohy bez testu obnovy jsou falešný pocit bezpečí. Hlášení chyb nesmí sbírat
  osobní údaje (jen technický kontext).
- **Stav (2026-12-21, rozpracováno):** první část je hotová ve větvi P1
  ([docs/milestones/P1.md](milestones/P1.md)): obnova hesla e-mailem (ADR 0018), „Nahlásit
  chybu“ s tabulkou `bug_report`, CLI `reports` a retencí 90 dní (ADR 0019), služba `backup`
  v profilu `backup` (pg_dump každých 6 h, rotace, test obnovy v CI job `backup-restore`,
  ADR 0020) a ADR 0021 „bez placených výhod“. Šifrování záloh a kopie mimo stroj zůstávají na
  hostiteli (vlastní image s `age` je navazující úkol).
- **Stav (2026-12-21, hotovo):** druhá část P1.2 ([docs/milestones/P1.2.md](milestones/P1.2.md),
  ADR 0026): ohlášená údržba (CLI `maintenance announce|cancel|status|history` → tabulka
  `maintenance_window` → poll serveru, S→C `server_notice` s odpočtem, v čase údržby uložení všech
  a zavření zóny s kódem 4010, stejné slušné ukončení při SIGTERM, klientský pruh a obrazovka
  údržby s novými pokusy) a serverová telemetrie (metriky z událostí s ohraničenými štítky,
  trychtýř nováčků, teplotní mapa 8 m v tabulce `telemetry_heat` s retencí 90 dní a CLI
  `telemetry`, sekce v Grafaně). `server_notice` nakonec nejel s M4.5/M4.6, ale se společným
  bumpem protokolu v9 nočního vydání (M4.8 + P1.2 + M5 + M7; vývojová v8 z M4.8 se nevydala). P1 je tím hotový.

### M4.5 Orientace a ovládání ★

- **Proč:** kamera 360° a otevřená louka bez orientace, playtest M4.2 ukázal ztracené nováčky.
  Tři nápady uživatele za nízkou cenu.
- **Co:** registr akcí a přemapování kláves (konflikty, výchozí rozložení, generovaný panel
  ovládání). Kompas nahoře (světové strany, cíl, špendlík, městečko). Kruhová minimapa
  s přiblížením, otáčením a klikem pro `move_to`. Mapa zóny na `M` se špendlíkem a mlhou
  neprozkoumaného (v1 v localStorage). Nápis při vstupu do oblasti s doporučenou úrovní.
  Jmenovky s barvou podle rozdílu úrovní a ikonou útočnosti, rámeček cíle s cílem cíle.
  Kontextové kurzory. Základ přístupnosti (měřítko UI a písma, reduced motion, tvar vedle barvy).
  Ukazatel pingu. Běh se Shiftem a přepínač „vždy běžet“.
- **Technika:** minimapa se kreslí do canvasu z dat scény, která klient už má (žádné commitované
  PNG, determinismus enkodéru je pro CI křehký), překreslení 10 Hz. Tečky jen z `state.players`
  a `state.mobs`, takže AOI nic neprozradí. Funkce barvy podle úrovně do `packages/shared`,
  pásma v `balance.yaml` (`ui.con_bands`). `MobState` dostane aditivní `aggressive` a `targetId`.
  Běh: příznak `run` v `move_to` (a později ve `steer`), rychlost `player_speed_mps ×
balance.movement.run_factor`, prodleva po boji `balance.movement.run_combat_lockout_s`.
  Změna chůze jen přepočítá časování stejných bodů cesty (bez nového A*) a pošle nový `path`
  se `speed`. AI mobů upraví leash a pronásledování na rychlejší postavu. Oblasti
  a `level_range` v `content/zones/*.yaml`. Jeden bump protokolu (`run`, `server_notice`,
  nová pole Schema), ADR k běhu.
- **Rizika:** nekonečný běh bez staminy je jen +40 % s daní na prstu, proto přepínač a lockout.
  Rozsah milníku je široký: dělit na PR podle prvků, běh a jmenovky jako poslední.

### M4.6 Pohyb WASD ★

- **Proč:** jen myš je ve 3D nepřirozená a unavuje. Klávesy dnešní hráčstvo čeká.
- **Co:** WASD vzhledem ke kameře, klik do terénu dál funguje. Klávesa zruší kliknutou cestu
  i auto-útok, postava klouže podél zdí. Kamera se při pohybu klávesami natáčí za postavu
  (kolize kamery se zdmi mohou přijít později). `S` přestane být stop (stop = puštění kláves
  nebo `X`). Hned potom průvodce prvními kroky (`content/tutorial.yaml`, localStorage), který
  učí i WASD.
- **Technika:** C→S `steer {angle: u16 | null, seq, run?}` při každé změně a jako heartbeat
  každých 200 ms, záměr vyprší po 600 ms (kratší hodnoty zastavují postavy na Wi-Fi). Sim
  `movement.steer` posouvá postavu o `speed·dt` bez A* s kolizí proti navigační mřížce.
  Sdílená deterministická `stepWithCollision` v `packages/shared` počítaná na mřížce nebo ve
  fixed-pointu, ne ve floatech. Klient dostane kolizní bitmapu (512 × 512 bitů, asi 32 kB)
  z Vite modulu a smiřuje pozici podle potvrzeného `seq`, nad 3 m skočí. Nová ADR (mění 0007
  a 0012), bump protokolu, loadtest boti se `steer`. Nejdřív ověřit vestavěnou predikci
  Colyseus 0.18.
- **Stav (prosinec 2026):** hotovo ve větvi `wip/wasd` (akceptace 21. 12. 2026: 50 botů se
  `steer` při simulovaných 150 ms proti skutečnému serveru, p95 odchylky předpovědi 0 m, maximum
  0,71 m, žádná pozice ve zdi; E2E `steer`, `m1` a `nav` zelené; opravy po revizi: převzetí
  postavy zapomene uložený záměr řízení, útok a řízení se na serveru vylučují). Ruční kontrola
  ve světě proběhla 21. 12. 2026 po sloučení s M4.7 v Docker stacku (chůze WASD, běh, skluz po
  hradbě, průvodce, psaní do chatu nehýbe postavou); kritérium „bez cukání při 150 ms“ je
  ověřené jen bez prohlížeče (loadtest `--lag 150`), v prohlížeči při místní latenci.
  Spike vestavěné predikce Colyseus 0.18 skončil rozhodnutím pro vlastní protokol (ADR 0022 bod 1:
  `@colyseus/sdk/predict` obchází Zod a limity zpráv a smiřuje kvantovaná pole stavu). Kolizní
  mřížka jde do klienta jako RLE (asi 13 kB místo 32 kB bitmapy), krok je celočíselný (1/1024 m).
  Protokol v7 je jeden bump společně s M4.7 (chat), obsah formátu 8. Headless měření
  (`sim:run -- --scenario steer`, 50 chodců, 75 ms + 0–20 ms každým směrem): p95 odchylky
  predikce 0 m, p99 0,70 m (jeden krok běhu na přechodu mezi směry), maximum 1,5 m, žádný skok.
  Specifikace a výsledky v [docs/milestones/M4.6.md](milestones/M4.6.md).
- **Rizika:** smiřování pozice je typické místo desynchronizace a gumového pohybu. Bitmapa
  v klientovi prozradí kolize mapy, což je přijatelné (mapa je veřejná). Spike před milníkem.

### M4.7 Chat a moderace

- **Proč:** MMORPG bez chatu je opuštěná i se 100 lidmi online. PRD má chat v MVP a je podmínkou
  eventů a party.
- **Co:** kanály Okolí, Zóna, Šepot (`/w Jméno`), Systém a záložka Deník (XP, úroveň, smrt).
  Bubliny nad hlavou. Blokování a nahlášení z kontextové nabídky, filtr vulgarit a spamu.
  Minimální GM: kick, mute, announce, teleport k postavě, start eventu, nevypnutelný audit.
- **Technika:** schéma `chat {channel, text}` už v `packages/protocol` je, chybí obsluha. Sim
  modul `chat` (okolí přes AOI, šepot přes presence), S→C `chat_message`, `chat_rejected`,
  `system_msg {i18nKey, params}`. Text jen přes `textContent`. Tabulky `account_block`,
  `player_report`, `account_sanction`, `gm_audit`, sloupec `account.role` (migrace). GM příkaz
  `gm_command` jako Zod discriminated union, role ověřená znovu v DB. Kontext nahlášení
  z kruhového bufferu v paměti, chat se trvale neukládá. Filtr v `content/moderation.yaml`.
  Ban v `onAuth` novým kódem (4008). ADR (role, moderace), bump protokolu.
- **Rizika:** spam a toxicita v malé komunitě, proto limit 1/s s burstem a přísnější limity pro
  nové postavy. Webový GM panel až později.
- **Stav (2026-12-21):** hotovo (vzniklo souběžně s M4.6, vychází s ním v jednom vydání; přejímka
  v [docs/milestones/M4.7.md](milestones/M4.7.md) §16), specifikace
  [docs/milestones/M4.7.md](milestones/M4.7.md), rozhodnutí ADR
  [0023](adr/0023-chat.md) a [0024](adr/0024-roles-moderation.md). Proti plánu: chat je tenká
  serverová služba (`apps/server/src/chat/`), ne sim modul, protože svět nemění a stojí na datech
  účtu v DB; jediný zásah do světa (teleport GM) jde přes nový sim modul `gm`. Bump protokolu na
  v7 je jeden společný s M4.6, formát obsahu M4.7 nemění (`moderation.yaml` je nepovinná část
  bundlu). Ban z CLI (kód 4008), kick 4009, migrace `0006`, operátorské CLI `moderation`, E2E
  `chat`, boti `--chat`. Odloženo: start eventu (dodal M5.1), ban ze hry (dodal M4.12), kontextová
  nabídka na postavách ve 3D světě (vstup patří M4.6, jméno v chatu ji má), webový GM panel,
  trvalá historie chatu a chat skupiny přes zóny.

### M4.8 Ovládání myší a sezení ★

- **Proč:** přání uživatele (prosinec 2026): levé tlačítko na tvora má útočit, pravé tlačítko
  patří NPC a rozhovorům (úkoly), postava si má umět sednout a regenerovat třikrát rychleji. Útok
  je o kliknutí rychlejší a po boji hráč nečeká jen stáním.
- **Co:** levé tlačítko na zem = chůze, na živého tvora = výběr a hned auto-útok (nastavení
  „útok až druhým kliknutím“), na hráče = jen výběr. Pravé tlačítko bez tažení = interakce
  (`App.interact(entityId)`: kořist na zemi sebere (po sloučení s M5), jinak jen výběr; vstupní
  bod pro rozhovory s NPC v M6), tažení pravým = kamera. Sezení na `V`, tlačítkem v HUD nebo `/sednout`:
  regenerace HP i MP × `balance.regen.sit_factor` (3), nejde v boji ani mrtvý, pohyb, útok, zásah
  a smrt postavu zvednou, ostatní ji vidí sedět.
- **Technika:** C→S `sit {sit}`, S→C `sit_state {sitting, regenFactor, reason?}` a
  `sit_rejected`, `PlayerState.sitting` (vyvíjeno jako protokol v8, vychází ve společném bumpu v9 s P1.2, M5 a M7), sim modul `rest` a obecný
  `vitals.RegenFactor`, obsah formátu 9 (`regen.sit_factor`), procedurální sedící póza,
  nastavení klienta verze 4. ADR [0025](adr/0025-mouse-controls-resting.md).
- **Stav (2026-12-21):** hotovo (vydáno 22. 12. 2026, verze 20261222.0536), specifikace a výsledky akceptace v
  [docs/milestones/M4.8.md](milestones/M4.8.md). Proti původnímu plánu M7 je sezení jednoduché
  (bez emocí a nábytku), klip sezení z balíčků assetů odložen.
- **Dávka M4.8.1 (jen klient a obsah):** běh 9 m/s (`run_factor` 1,8), skrytí chatu na `H`
  se záložkou nepřečtených, nové rozložení panelu „O hře“ (příběh, autoři, bez seznamu balíčků)
  a bojový HUD s koulemi životů a many a lištou akcí s pěti sloty (útok, sezení, tři volné pro
  dovednosti z M7, takže M7 lištu jen naplní). Popis v [docs/milestones/M4.8.md](milestones/M4.8.md)
  §M4.8.1.

### M5.1 Události lite ★

- **Proč:** nápad uživatele co nejdřív a bez questů. Společný boj svede lidi dohromady.
- **Co:** invaze vln mobů na bránu nebo k brodu a víkend dvojnásobných XP. Start podle rozvrhu
  nebo GM příkazem. Oznámení, odpočet a postup pro celou zónu.
- **Technika:** sim modul `world_events`, definice v `content/events/*.yaml` (typy
  `xp_multiplier`, `invasion`, později `world_boss`), čas jen přes injektovaný Clock a systémový
  příkaz ze ZoneRoom. Spawny přes veřejné API modulu `spawn`. Odměny jsou XP a kořist eventových
  mobů přes InventoryService a ledger, příspěvek = poškození a léčení během eventu.
  S→C `world_event {id, phase, endsAt, progress}` celé zóně. Invariant v `sim:run` (počet
  eventových mobů omezený).
- **Rizika:** spory o kořist, proto M5 musí předem rozhodnout o právu na kořist.
- **Stav (2026-12-22):** hotovo (vydáno 22. 12. 2026, verze 20261222.0536) ve větvi `wip/events` nad nočním vydáním
  (protokol v9 jen rozšířený, obsah formátu 10 s nepovinnou částí `events`, migrace
  `0010_m5_1_events`), specifikace [docs/milestones/M5.1.md](milestones/M5.1.md), rozhodnutí
  [ADR 0033](adr/0033-events-lite.md). Proti textu výše: modul se jmenuje `events`, obsah je jeden
  soubor `content/events.yaml`, zpráva `event_state` (plus `event_progress` a `event_reward`);
  útočníci nemají kořist (proti farmení), odměna je pevná pro každého, kdo má aspoň 2 % bodů, a jde
  přes InventoryService s důvodem `event_reward`. Start: rozvrh ze serveru, `/gm event
start|stop|xp` a CLI `events` (fronta `event_request`). Odloženo: poškození města, odměna podle
  podílu, uschovaná odměna přes restart, události ve více zónách (M8.1).

### M4.10 Pohodlí s kořistí, předměty na liště, menu pro správce ★

- **Proč:** nápady uživatele po prvním hraní nočního vydání: sbírání kořisti zdržuje, kořist na
  zemi je málo vidět a leží zbytečně dlouho, lektvar se nedá dát na lištu a správce má jen
  příkazy v chatu.
- **Co:** automatické sbírání kořisti, kterou postava smí vzít, do 3,5 m (vypínatelné v
  nastavení), kořist žije 15 s (ochrana 10 s, posledních 5 s bliká), sloup světla a záře v barvě
  vzácnosti, krátké popisky do 6 m; použitelné předměty na liště akcí (počet, čekání, šedá při
  nule); okno „Správa hry“ pro GM a admina (hráči online s akcemi, oznámení, události, údržba
  jen pro admina).
- **Technika:** sim `loot` systém `loot.auto_pickup` přes stávající nárokování a transakci
  inventáře (žádná zkratka kolem ledgeru), stav `LootState.expiring`; položka lišty `item`
  (migrace `0011`), použití přes stávající `item_use`; GM příkazy `who`, `maintenance_announce`,
  `maintenance_cancel` s kontrolou role v DB a auditem, údržba přes repozitář P1.2. Protokol v10
  (sdílený s M4.9), nastavení klienta v6 (sdílené s M4.9).
- **Rizika:** krátká ochrana (10 s) dává ostatním dřív šanci na cizí kořist; automat ale nikdy
  nevezme cizí chráněnou kořist a ochrana zůstává kratší než životnost (ADR 0035).
- **Stav (2026-12-22):** hotovo, vydáno 22. 12. 2026 ve verzi 20261222.1937 (větev `wip/m410`, souběžně s M4.9), specifikace
  [docs/milestones/M4.10.md](milestones/M4.10.md), rozhodnutí
  [ADR 0035](adr/0035-auto-loot-short-drops.md), [ADR 0036](adr/0036-hotbar-items.md) a
  [ADR 0037](adr/0037-admin-menu.md). Odloženo: uložení volby automatu na serveru, filtr
  vzácnosti pro automat, výbava na liště, živě obnovovaný seznam hráčů, ban z menu (doplnil
  M4.12).

### M4.11 HUD v2, záložky nastavení a mazání postav ★

- **Proč:** připomínky k rozhraní z M4.9 (svislé ukazatele zabíraly místo, okna šla otevřít jen
  klávesou, nabídka a minimapa si překážely) a chybějící mazání postav při limitu tří na účet.
- **Co:** vodorovné ukazatele životů a many nad lištou akcí s medailonem úrovně, čtyři tlačítka
  oken (Inventář, Postava, Dovednosti, Mapa), herní nabídka vlevo nahoře se stavovým panelem, který
  jde skrýt, minimapa v pravém horním rohu, Nastavení se záložkami včetně Ovládání a „Smazat
  postavu“ v lobby s potvrzením napsaným jménem.
- **Technika:** `DELETE /api/characters/:characterId`, měkké smazání `character.deleted_at`
  a částečný unikátní index jména (migrace `0013_m4_11_character_delete`), ochrana proti souběhu
  se vstupem `CharacterDeletionGate`, nastavení klienta zůstává v6 (nové pole
  `interface.showStatus`). Protokol v10 a obsah formátu 11 beze změny.
- **Rizika:** starší image po migraci nejde bez ručního zásahu vrátit (ADR 0042); smazané jméno
  může převzít jiný účet, proto okno „Správa hry“ v tom případě varuje a míří na konkrétní účet.
- **Stav (2026-12-22):** hotovo, vydáno 22. 12. 2026 ve verzi 20261222.1937, specifikace
  [docs/milestones/M4.11.md](milestones/M4.11.md), rozhodnutí
  [ADR 0042](adr/0042-character-deletion.md) (mazání postav) a
  [ADR 0043](adr/0043-hud-layout-settings-tabs.md) (rozložení HUD a záložky nastavení). Odloženo:
  obnova smazané postavy hráčem, čištění smazaných řádků.

### M4.12 „Správa hry“ 2 ★

- **Proč:** uživatel si okno „Správa hry“ z M4.10 vyzkoušel: je malé a špatně čitelné, tlačítka
  mají různé velikosti, hlášení chyb jde jen odeslat (správce je čte jen v CLI) a na záložce
  Hráči chybí GM příkazy včetně banu. Rozhodnutí uživatele: ban smějí dávat i GM.
- **Co:** větší okno s pevnou výškou a větším písmem, bez zápatí; jeden systém tlačítek
  a formulářových řádků; záložka Hlášení chyb (nejnovější první, filtr stavu s počty,
  stránkování, detail se všemi poli, změna stavu, odznak nových); na záložce Hráči akce zarovnané
  vpravo („Dát předmět…“ poslední), dialogy umlčení a banu s předvolbami, potvrzení a povinným
  důvodem banu, pole „Hráč podle jména“ i pro postavy mimo hru; úpravy rozložení Oznámení, Událostí
  a Údržby.
- **Technika:** nové varianty `gm_command` (`ban`, `unban`, `player_lookup`, `bug_reports_list`,
  `bug_report_show`, `bug_report_mark`) a S→C `gm_player`, `gm_bug_reports`, `gm_bug_report` na
  konci seznamů protokolu v10 (bez zvýšení), ban stejnou transakcí jako CLI a odpojení 4008,
  pravidla nižší role a vlastního účtu, role z DB a audit před účinkem; nepovinné předvolby délek
  v `content/moderation.yaml`; bez migrace, nastavení klienta v6.
- **Rizika:** ban v rukou GM; omezuje ho pravidlo nižší role (GM jen hráče), povinný důvod,
  audit a admin může ban zrušit (ADR 0045).
- **Stav (2026-12-22):** hotovo, vydáno 22. 12. 2026 ve verzi 20261222.1937 (větev `wip/m412`, souběžně s M4.11 a M6.2),
  specifikace [docs/milestones/M4.12.md](milestones/M4.12.md), rozhodnutí
  [ADR 0045](adr/0045-admin-tools-ban-bug-inbox.md). Odloženo: hlášení hráčů (`player_report`)
  v panelu, změna role ze hry, živé doplňování nových hlášení, seznam hráčů napříč zónami.

### M4.13 Připomínky z hraní ★

- **Proč:** uživatel hrál vydání 20261222.1937 za mága úrovně 4. Lesní zvěř nešlo dorazit (utekla
  a vyléčila se), kolem městečka nic nežilo, chat byl malý, panel cestovního kamene lámal řádky
  a správce neměl jak najít předmět k předání.
- **Co:** zranění mobi se neléčí naráz a leknou se nejvýš jednou za boj; 565 mobů místo 325, hlavně
  mírumilovná zvěř kolem Lipovce a podél cest; řada životů a many přes lištu i tlačítka oken;
  dvojnásobně vysoký chat pevné velikosti; panel kamene 300 px s vystředěným tlačítkem mapy
  a jmenovka nad kamenem; výběr předmětu s kategoriemi a hledáním.
- **Technika:** obsah formátu 12 (`balance.ai.chase`, `ai.leash_reset`), protokol v10, databáze
  i nastavení klienta beze změny, mapa se negenerovala znovu (kruhové spawny).
- **Rizika:** obyčejného moba do dvou úrovní nad hráčem jde bezpečně ustřílet přes vodu (přijaté
  omezení, ADR 0046); silní a mnohem silnější mobi se v takovém boji vyléčí.
- **Stav (2026-12-23):** hotovo, vydáno 23. 12. 2026 ve verzi 20261223.0505, specifikace
  [docs/milestones/M4.13.md](milestones/M4.13.md), rozhodnutí
  [ADR 0046](adr/0046-wounded-mobs.md). Odloženo: vyvážení mága v počáteční výbavě na úrovních
  6–8 (bez dovedností prohrává), úprava elit úrovně 4 a 6 pro jednoho hráče.

### M4.14 Okno Postava, lobby a kamera ★

- **Proč:** připomínky uživatele po hraní vydání 20261222.1937: mapu zavře jen `Esc`, tlačítko
  „Zapomenout prozkoumaná místa“ je zbytečné, pohled chce naklánět 10–90°, zakládání postavy je
  nepřehledné a Inventář s Postavou patří do jednoho okna.
- **Co:** nemodální okno „Postava“ (vlastnosti | živá postava mezi místy výbavy | batoh) na `C`
  i `I`, tři tlačítka oken, výběr a založení postavy jako dvě obrazovky kolem živé postavy (založení
  se třemi očíslovanými částmi), náklon kamery 10–90° s pravidly pro kopce a budovy, `M` mapu
  otevře i zavře.
- **Technika:** jen klient; druhý malý WebGL kontext (`createCharacterPreview`), který při zavřeném
  okně stojí. Protokol v10, databáze i nastavení v6 beze změny, obsah
  bez nových polí (formát 12 je z M4.13).
- **Rizika:** jen při měřítku rozhraní 1,4 na 1280 × 720 není nad oknem místo, takže tam zakrývá vlastní
  postavu ve světě (jedna klávesa ho zavře). Jinde se obraz posune vedle okna nebo nad něj.
- **Stav (2026-12-23):** hotovo, vydáno 23. 12. 2026 ve verzi 20261223.0505, specifikace
  [docs/milestones/M4.14.md](milestones/M4.14.md), rozhodnutí
  [ADR 0047](adr/0047-character-window-camera-tilt.md). Odloženo: změna vzhledu hotové postavy,
  modely zbroje na postavě.

### M4.15 Zvuk v Safari, čisté načítání, dlouhé cesty a super režim ★

- **Proč:** uživatel hrál vydání 20261222.1937 v Safari na Macu. Nehrál žádný zvuk, při načítání
  problikl rozestavěný svět, klik dál než 80 m hra odmítla, mapa se neotevřela na postavě a na
  zkoušení hry chyběl správci režim bez umírání.
- **Co:** zvuk v Safari a tlačítko zvuku v HUD; načítací obrazovka do prvního úplného snímku a závoj při
  skoku jinam; chůze kamkoli v zóně z terénu, minimapy i atlasu (levé tlačítko chodí, pravé dává
  špendlík); tři vypínače super režimu pro GM a admina; návrat ze „Správy hry“ a hlášení chyb do
  nabídky; větší Nastavení; malované ikony předmětů a dovedností; písmo nadpisů RonnAge Cinzel.
- **Technika:** protokol v10 jen s přidanými zprávami (`super_state`, `route_ended`, pole u `path`), obsah
  formátu 12, databáze i nastavení klienta beze změny. Hrubý graf dlaždic 8 m a přesné úseky za
  chůze; ikony přes `pnpm assets:icons`.
- **Rizika:** první vstup v Safari trvá o několik sekund déle (překlad shaderů, jednou na počítač);
  čtvrtina bodů mapy leží ve skále a klik tam se odmítne.
- **Stav (2026-12-23):** hotovo, vydáno 23. 12. 2026 ve verzi 20261223.0505, specifikace
  [docs/milestones/M4.15.md](milestones/M4.15.md), rozhodnutí
  [ADR 0048](adr/0048-long-walks.md). Odloženo: přichycení kliknutí do skály k nejbližší cestě,
  panely Grafany pro nové metriky.

### M6.1 Úkoly ★

- **Proč:** úkoly dávají lovu směr a vedou nováčky světem. Úvodní linka je největší páka na
  udržení hráčstva.
- **Stav:** hotovo, vydáno 23. 12. 2026 ve verzi 20261223.1230 ([spec](milestones/M6.1.md), [ADR 0051](adr/0051-quests.md)): 24 hlavních
  a 40 vedlejších úkolů, 25 denních zakázek na pěti tabulích, 22 předmětů ve světě, migrace `0015_m6_1_quests`,
  CLI `quests`, E2E `quest`. V klientovi značky nad lidmi, na minimapě a v atlasu, nabídka a odevzdání
  v rozhovoru, okno Úkoly na `J`, sledování pod minimapou a předměty ve světě ([client-quests](modules/client-quests.md)).
- **Nezařazeno:** doprovod, úkoly na čas, větvení a pověst. Hostinec, úspěchy a centrum oznámení jsou v M6.6.

### M6.5 Truhly, viditelná zbroj, lidé na cestách a hlasy

- Vlastní truhla postavy a společná truhla účtu u správců úschovy, zbroj vidět na postavě, stráže a lidé, kteří chodí po cestách,
  namluvené pozdravy ([spec](milestones/M6.5.md), ADR [0083](adr/0083-chests.md) až [0086](adr/0086-voices.md)).
- **Stav:** hotovo, vydáno ve verzi 20261225.1100 (25. 12. 2026, migrace `0018_m6_5_chests`).
- **Vyňato:** lampářka, která rozsvěcí lucerny, šest bezejmenných kolemjdoucích, bubliny s řečí u brány a stráž, která se otočí za nájezdem.

### R2 Souboje a Popeláři

- **Proč:** mezi 9. a 20. úrovní nepřibude žádná dovednost a silný tvor se od slabého liší jen čísly. Vlastník souhlasil s dvanácti dovednostmi,
  ohlášenými útoky a druhou stránkou lišty na `Shift` (25. 12. 2026).
- **Čtyři vydání** ([spec](milestones/R2.md)): R2.1 souboje, R2.2 lidští nepřátelé, R2.3 řetěz událostí, R2.4 vrchol Hlásky.
- **Stav:** hotové celé. R2.1 vydáno 20261225.2330, R2.2 vydáno 20261226.0230, R2.3 vydáno 20261226.0730 (migrace `0020_r2_3_event_chain`), R2.4 vydáno 20261226.1030. Přibyly dvě stránky lišty, útoky ohlášené
  na zemi, přerušení, štít, pasti, dovednosti 10. až 20. úrovně obou tříd, tábory Popelářů, řetěz událostí „Cizí oheň“ ([ADR 0089](adr/0089-event-chains.md)), oblouky na vrchol Hlásky
  ([ADR 0091](adr/0091-portals.md)), vlastní strážce ([ADR 0090](adr/0090-private-fights.md)), celá 7. kapitola a sada posledního strážce ([ADR 0092](adr/0092-gear-sets.md)).
- **Hlášky lidí:** druhé namluvené pozdravy (56 vět) říkají lidé tomu, kdo jde kolem ([client-voice.md](modules/client-voice.md#hlášky-lidí-když-jdeš-kolem)). Večer, počasí a věty po událostech čekají
  na nové nahrávky, nejlépe do 31. 12. 2026.
- **Zůstalo stranou:** metriky řetězu, soubojů a oblouků nemají panel v Grafaně.

### R3 – Zkouška na úrovni 20

- **Stav:** R3.1 vydáno 20261226.1700 (migrace `0021_r3_answers`): tlačítka čtyř odpovědí jsou ve hře, ale spí, půjčit si je umí jen správa ([spec](milestones/R3.md), [ADR 0093](adr/0093-a-branch-is-a-changed-button.md)).
  R3.2 vydáno 20261227.0700: úkol „Dva stíny“ u Alžběty, stará lampa na Hlásce, souboje s vlastními dvěma stíny, první tlačítko za odpověď, další dvě za 25 000 a 50 000 dovednostních bodů, jiná odpověď za svíčku.
- **Zůstalo stranou:** noci u lampy (každý večer jedna věta příběhu), další hodnosti tlačítek (až s vyšší úrovní), malované ikony ran stínu.

### Po R2

Pořadí po 25. 12. 2026, každý krok dostane vlastní specifikaci, než začne:

1. **Zkouška na úrovni 20:** dvě větve na povolání a využití SP (z M11).
2. **Příliv I a Příliv II:** nové kraje na jihu, ve druhém díle vylepšování výbavy (z M8). Zóna má 1 716 tvorů z nejvýš 1 720. Tik je po zrychlení o 26 až 54 % kratší (p99),
   takže místo je: další krok asi 500 tvorů (strop kolem 2 200), asi tisíc by jich snědlo celou úsporu ([ADR 0101](adr/0101-the-same-object-means-no-change.md)). Strop zvedne až ten, kdo tvory přidá a tick změří.
   Příliv I má šest vydání, první **P1 „Moře se vrací“** (země, příliv, Brodec a nálezy, bez nepřátel, [spec](milestones/T1.md), [ADR 0095](adr/0095-the-sea-has-a-clock.md)) a P2 až P5 podle
   [T2](milestones/T2.md) vyšly najednou 20261227.1430. P6 (hodnosti IV až VI odpovědi, [spec](milestones/P6.md)) je hotové a spí: otevře ho jedno číslo a nové vydání, až si je majitel zahraje s půjčenou odpovědí. Co má rozhodnout, je v §6 specifikace.
3. **Hrad Strážov:** díl **H1 „Otevřeno“** (celý hrad nad zemí, čtyři úkoly, nikdo v něm neútočí) vyšel 20261228.2100 ([spec](milestones/H1.md), [ADR 0102](adr/0102-floors-over-the-land.md)). Potom H2 sklep, H3 Nikdo a večeře o devíti židlích, H4 průchod do Podvěží.
   Souboj s Nikým se napřed zkouší na Hlásce.
4. **Dřímající Výheň** a návrat do starých krajů se srovnanou úrovní (M8.1). První díl **V1 „První sen“** vyšel 20261227.1930 a spí, stejně jako **V3 „Sedm přezek“** ([spec](milestones/V3.md)) ([spec](milestones/V1.md), [ADR 0096](adr/0096-the-blow-makes-the-ground-safe.md)): jeden souboj jen pro správu, o pravidle rozhodne
   pět soubojů majitele.
5. **Podvěží:** první oddělené místo (M10), po něm družina (M8) a další kraje (M11).
6. Úrovně 31–40 až potom.

Vizuální průchod (M6.2.1) a hostinec s úspěchy (M6.6) zatím v pořadí nejsou. Assety mají 45,2 MB ze 128 (limit zvedl vlastník 26. 12. 2026), hlasy 9,35 MB z 10.

### M6.6 Hostinec a úspěchy (návrh)

- Hostinec s odpočinkem (bonus XP po offline době), úspěchy a tituly, centrum oznámení. Původně část M6.1.

### M6.7 Ovládání prsty ★

- Celá hra na iPadu bez klávesnice a myši: ťuknutí věc udělá, podržení o ní řekne, podržení s tažením ji nese; kulatá tlačítka u palců, okna s místy
  aspoň 44 px, softwarová klávesnice, ikona na ploše ([spec](milestones/M6.7.md), [client-touch](modules/client-touch.md),
  [ADR 0087](adr/0087-touch-tap-hold-carry.md)). Jen klient, na počítači se nic nemění.
- **Stav:** hotové, vydání `20261225.2030`. Otázky pro majitele po první zkoušce: [M6.7 §9](milestones/M6.7.md).

### M6.2 Větší svět ★

- **Proč:** 256 m zóna se rychle okouká a pro 300 lidí nestačí. Nápad uživatele („opravdu otevřený
  svět“, 22. 12. 2026), předřazený před M6 a M6.1.
- **Co (dodáno jako jedna zóna):** `zone.greenhollow` 1024 × 1024 m v rámci kvantizace 0–1024 m,
  stará úžlabina na místě, devět nových krajů úrovní 5–20 s osadami, průsmyky, řekami a jezerem,
  cestovní kameny s objevy, skrytá místa a vyhlídky, body oživení, atlas světa (přehled světa),
  výškový terén, denní cyklus, počasí, nálady krajů a režim fotografie. Bible světa
  [docs/world/greenhollow-world.md](world/greenhollow-world.md), specifikace
  [docs/milestones/M6.2.md](milestones/M6.2.md), ADR 0038–0041.
- **Technika:** protokol jen aditivně (vychází ve v10 s M4.10), obsah formátu 11, migrace `0012_m6_2_discovery`, sim
  moduly `discovery` a `travel`, okénkové A\* a uspávání mobů, výškové pole jen pro klienta
  (server zůstává 2D), sdílený deterministický rozptyl stromů.
- **Rizika:** sloučení s M4.9 a M4.10, výkon serveru na 16× ploše (měřit `tick_duration_ms`, boti
  `--spread`), slabé GPU (přísné kvality), balanc obsahu na velké ploše.

### M6.2.1 – vizuální průchod

- **Proč:** svět 1 × 1 km je hotový, ale místy působí prázdně a jednotvárně. Je to další krok po
  společném vydání M4.9 + M4.10 + M4.11 + M4.12 + M6.2. (Číslo M6.3 patří jižnímu pobřeží s Kotvínem.)
- **Co:** hustší osady, ucelená vegetace (porosty, které k sobě a ke kraji patří), pestřejší zem,
  zastínění koutů a kontaktů (ambient occlusion), život v okolí (drobný pohyb a zvířena bez vlivu
  na hru) a hezčí, dobře čitelná noc.
- **Technika:** staví na vykreslování z M6.2 (ADR 0039, 0041) a na režimu fotografie jako
  srovnání před a po. Assety jen podle ADR 0014.
- **Rizika:** výkon na slabších GPU (platí rozpočty M6.2 §10.7), nové rekvizity nesmí zahradit
  cesty ani změnit průchodnost bez přegenerování mapy.

### Více zón (M10/M11, návrh)

- **Proč:** další regiony (úrovně 21+ z M11, instance M10) se do jedné zóny 1 km nevejdou a jedna
  zóna je jeden proces.
- **Co:** přechody branou s obrazovkou načítání, svitek návratu, mlha mapy na serveru, objevy po
  zónách (PK `character_discovery` už obsahuje `zone_id`).
- **Technika:** jedna ZoneRoom na zone id (`filterBy(['zoneId'])`), nová ADR nahrazuje ADR 0006
  §7. Portály v Tiled (`zone_exit {target_zone, target_spawn}`) s kontrolou referencí
  v content-build. Přechod: uložení v DB transakci, jednorázový podepsaný transfer ticket,
  S→C `zone_transfer`, join s `transferTicket` (bump protokolu). Duplicitní přihlášení (4006)
  musí platit napříč zónami. Sloupec `zone_id` už existuje. Klient načítá scény po zónách.
- **Rizika:** duplikace postav a předmětů při přechodu, výkon více zón v jednom procesu.

### M8.1 Velké události ★

- **Proč:** vrcholný společný cíl pro komunitu, důvod tvořit družiny.
- **Co:** světový boss v časovém okně s fázemi a plošnými útoky s varováním na zemi, kořist
  podle podílu (družina jako celek). Sezónní akce (zimní slavnost, dožínky) s vlastními úkoly
  a kosmetickými odměnami.
- **Technika:** staví na modulu `events` (M5.1), skillech (M7) a party (M8). S→C `telegraph
{shape, x, z, radius, castMs}`, tabulka ohrožení v AI. `content/seasons/*.yaml` s oknem
  data, migrace `character_unlock`. Scénář `boss` v `sim:run`.
- **Rizika:** výkon při mnoha útočnících na jedné entitě. Vyvážení pro proměnlivý počet lidí.

### M11 Dlouhodobý růst

- **Proč:** po úrovni 20 dnes není co dělat a nárazový příliv lidí může jeden proces zahltit.
- **Co:** úrovně 21–40 s novými zónami, zkouška a druhé povolání na úrovni 20, více procesů,
  anglická verze.
- **Technika:** prodloužení `xp_curve` a `xp_to_next`, strom tříd v `content/classes/*.yaml`
  (`parent`, `transfer_level`). Redis pro presence, matchmaking, limity a 4006 napříč procesy,
  sticky routing v nginx. `content/i18n/en.yaml` a kontrola úplnosti jazyků.
- **Rizika:** obsah pro 20 úrovní je velký. Škálování přidává provozní složitost.

### Rozšíření stávajících milníků

- **M5:** právo na kořist (první zásah nebo nejvíc poškození, ochranná doba), štítky podle
  vzácnosti s Alt, sebrání nejbližšího předmětu (server ověří dosah), popisky s porovnáním
  výbavy, vzácné pojmenované moby (`rare` ve spawnu zóny).
  **Stav (2026-12-22):** hotovo (vydáno 22. 12. 2026, verze 20261222.0536), z větve `wip/loot` sloučeno pro noční vydání
  spolu s M4.8, P1.2 a M7 (protokol v9, obsah formátu 10, migrace `0007_m5_inventory`), specifikace
  [docs/milestones/M5.md](milestones/M5.md), rozhodnutí ADR
  [0027](adr/0027-inventory-ledger.md) (inventář, InventoryService, účetní kniha) a
  [0028](adr/0028-loot-rights.md) (kořist). Rozhodnuto: kořist patří hráči s největším
  poškozením (shoda: kdo ho dosáhl dřív) na 30 s, pak komukoli, mizí po 120 s; každý pohyb
  předmětu a peněz je jedna DB transakce se zápisem do `item_ledger` dřív, než ho simulace
  použije; startovní výbava při prvním vstupu (i starým postavám); měna zůstává zlaťáky. Odloženo:
  náhled nasazené zbraně v lobby, obouruční zbraně, dělení stohů, zahození na zem, vlastní zvuk
  sebrání, kořist na zemi přes restart serveru.
- **M7:** lišta uložená na serveru (`character_hotbar`, C→S `hotbar_set`), S→C `cooldowns`,
  lišta sesílání a buffů (buffy skládají `vitals.RegenFactor` z M4.8 násobením se sezením),
  `/assist` a „zaměř toho, kdo mě bije“ (`T`), první dovednosti mobů (volání smečky, síť, útěk).
  První iterace má jednu řadu s pěti pozicemi ([ADR 0032](adr/0032-hotbar-persistence.md));
  **lišta 12 + 12 pozic** (druhá řada a stránky) se odkládá na pozdější rozšíření bez změny
  tabulky (slot do 11). Odloženo také: úrovně dovedností a utrácení SP, plošné poškození,
  omráčení, přerušení zásahem, viditelnost cíle, ukládání přebíjení a efektů
  ([docs/milestones/M7.md](milestones/M7.md) §1).
- **M6 (hotovo, vydáno 23. 12. 2026 ve verzi 20261223.0830, [spec](milestones/M6.md), ADR 0049 a 0050):** dvacet lidí v osadách a u kamenů,
  rozhovory (`content/dialogues/*.yaml`, `npc_interact`, `npc_choose`), obchod jako volba rozhovoru a zpětný
  odkup, v klientovi postavy s portréty a okna rozhovoru a obchodu (levý i pravý klik nebo `G`,
  `App.interact(entityId)` z M4.8). Přípojky pro úkoly (řádky rozhovoru, značky nad hlavou, potřebné suroviny)
  využívá M6.1. Sklad účtu se odkládá.
- **M8:** přátelé (`friendship`, `/api/friends`), seznam online, sdílený špendlík družiny.
- **M9:** sběr surovin a výroba, žebříčky (s volbou skrýt se), kosmetika z úspěchů,
  heuristiky proti botům pro GM frontu.
- **M10:** první dungeon pod rozpadlou věží na Skalnatém svahu jako instance pro družinu.

## 3. Zásobník nápadů

Seřazeno podle poměru hodnoty a úsilí, v závorce hodnota 1–5 a úsilí.

**UI/UX**

1. Seznam hráčů online `/who` s úrovní a oblastí (4, S): rychlý pocit, že svět žije.
2. Kontextová nabídka na postavě (šeptat, pozvat, blokovat, prohlédnout) (4, S): jeden vstup
   do sociálních akcí.
3. Režim bez HUD na klávesu a fotomód (3, S): hráčstvo sdílí snímky a dělá hře reklamu.
4. Tipy na obrazovce načítání a v lobby (3, S): levné učení mechanik bez návodu.
5. Zvuky prostředí podle oblasti (potok u brodu, ptáci na louce) (3, S): atmosféra za pár řádků.
6. Výrazný efekt a zvuk při level-upu a vzácném dropu (3, S): radost z postupu.
7. Přesouvatelné a uložené panely HUD (3, M): rozložení obrazovky podle sebe.
8. Denní a noční cyklus a počasí (4, M): navazuje na M4.3 a svět působí živě.

**Hratelnost**

9. Skryté lore kameny a poklady k objevení (4, S): odměňuje průzkum a staví vlastní příběh.
10. Bestiář poražených mobů s popisem, úrovní a dropy (4, M): sbírání a nápověda zároveň.
11. Dočasná slabost po smrti místo ztráty XP (3, S): napětí bez trestání malé komunity.
12. Zničitelná hnízda mobů jako cíl skupiny (3, M): střídá stereotyp lovu.
13. Duely 1 na 1 se souhlasem a bez karmy (3, M): PvP ochutnávka dlouho před M10.
14. Rybaření u brodu jako odpočinková aktivita (3, M): klidná činnost a zdroj surovin.
15. Mazlíček nebo jízdní zvíře (3, L): motivace na dlouho, vhodné ke kosmetice.

**Sociální**

16. Mentorský bonus za hraní v družině s nováčkem (4, S): komunita pomáhá sama.
17. Emoce a gesta (`/mávat`, `/tančit`; `/sednout` je od M4.8 skutečné sezení) (3, S): levná
    sociální interakce.
18. Tabule hledání skupiny podle oblasti a úrovně (3, M): družiny se najdou i bez známých.
19. Veřejný profil postavy na webu (3, S): sdílitelný odkaz láká nové lidi.
20. Pošta mezi postavami s přílohou přes ledger (3, M): obchod a dárky i offline.

**Technické**

21. Feature flagy v `balance.yaml` pro postupné zapínání (4, S): bezpečnější vydávání.
22. Syntetický E2E test proti produkci každých 15 min (4, S): výpadek je vidět dřív než od lidí.
23. Záznam vstupů a seedu pro přehrání chyby v `sim:run` (4, M): rychlá reprodukce hlášených chyb.
24. Cache assetů přes service worker (3, S): rychlejší druhé spuštění.
25. Klientská telemetrie FPS se souhlasem (2, S): až bude potřeba ladit výkon grafiky.

**Zaparkováno:** cesta po silnicích na vzdálené místo (s cestovními kameny ztrácí hodnotu
a usnadňuje boty), rozložení pro telefony (mobil je non-goal PRD; tablet řeší M6.7), postih XP za smrt (až s daty
z telemetrie), serverová mlha mapy před více zónami.

## 4. Řádky pro tabulku milníků v README

Sloupce podle README (`Milník | Obsah | Akceptace | Stav`). Řádky M5–M10 nahrazují stávající,
nové se vloží v tomto pořadí.

```markdown
| P1 | provoz: zálohy s testem obnovy, obnova hesla, nahlášení chyby, ohlášená údržba, telemetrie (P1.2) | obnova zálohy v CI projde, restart ohlásí odpočet a nic se neztratí | hotovo |
| M4.5 | kompas, minimapa, mapa se špendlíkem, běh na Shift, přemapování kláves, jmenovky, nápis oblasti | minimapa ukáže okolí, běh se v boji vypne | hotovo |
| M4.6 | pohyb WASD s kolizemi, kamera za postavou, průvodce prvními kroky | 50 botů se `steer`, rozdíl pozic pod 0,5 m | hotovo |
| M4.7 | chat (okolí, zóna, šepot), blokování a nahlášení, minimální GM nástroje s auditem | dva prohlížeče si píšou, GM příkaz je v auditu | hotovo (vydání spolu s M4.6) |
| M4.8 | ovládání myší (levé tlačítko na tvora útočí, pravé = interakce), sezení s trojnásobnou regenerací; dávka UI M4.8.1 (běh 9 m/s, skrytí chatu, „O hře“, koule a lišta akcí) | útok levým tlačítkem, vsedě regenerace ×3, v boji si sednout nejde | hotovo |
| M5 | drop, pickup, inventář, equip, právo na kořist, porovnání výbavy, vzácné moby | předmět přežije restart | hotovo |
| M5.1 | události lite: invaze na město, víkend dvojnásobných XP | invaze se seedem v `sim:run`, odměna pro všechny, kdo přispěli | hotovo |
| M4.10 | ★ automatické sbírání kořisti, 15s kořist výraznější na zemi, předměty na liště akcí, správcovské menu „Správa hry“ | kořist v batohu bez sebrání (E2E), admin ohlásí údržbu ze hry | hotovo (vydáno 22. 12. 2026) |
| M4.11 | ★ HUD v2 (vodorovné životy a mana, tlačítka oken, nabídka vlevo, minimapa v rohu), vypínatelný stavový panel, záložky nastavení, mazání postav | smazání postavy v lobby (E2E `delete`), jméno i místo zase volné | hotovo (vydáno 22. 12. 2026) |
| M4.12 | ★ „Správa hry“ 2: větší okno, jednotná tlačítka, záložka Hlášení chyb, ban a unban ze hry pro GM i admina (jen nižší role), hledání hráče a umlčení i mimo hru | GM zabanuje hráče ze hry (4008, přihlášení 403), přečte hlášení | hotovo (vydáno 22. 12. 2026) |
| M4.13 | ★ připomínky z hraní: zraněný mob se hned neuzdraví a boj jde dokončit, 565 mobů místo 325 (mírumilovná zvěř kolem Lipovce), ukazatele životů a many přes celou spodní lištu, dvojnásobný chat, širší panel cestovního kamene se jmenovkou nad kamenem, kategorie při předávání předmětu | mág úrovně 4 uloví srnku v 50 z 50 běhů, u každé strany městečka je aspoň 5 mobů | vydáno 23. 12. 2026 ve verzi 20261223.0505 |
| M4.14 | ★ jedno okno Postava (vlastnosti, živá postava s výbavou, batoh), dvě obrazovky lobby, náklon kamery 10–90°, `M` mapu i zavře | předmět přetažený na postavu si vezme, `C`/`I`/`M` okno otevřou i zavřou | vydáno 23. 12. 2026 ve verzi 20261223.0505 |
| M4.15 | ★ zvuk v Safari a tlačítko zvuku, načítání bez náhradní grafiky, chůze kamkoli v zóně, super režim pro GM a admina, větší Nastavení, malované ikony | klik 1 km daleko dojde bez zastávky, zvuk ve WebKitu hraje i po přerušení | vydáno 23. 12. 2026 ve verzi 20261223.0505 |
| M7 | skilly a třídy (F2), lišta rychlých akcí, buffy, assist, dovednosti mobů; před M6 | nová třída jen přes YAML, lišta přežije přihlášení jinde | hotovo |
| M4.9 | dávka UI a lobby: nejdřív vstát, runové ukazatele, lišta 10, kniha dovedností, 3 postavy | vsedě pohyb odmítnut, lobby se 3 postavami, lišta 1–9 a 0 | hotovo (vydáno 22. 12. 2026) |
| M6 | lidé v osadách, rozhovory a obchod, řemeslná výbava | 300 botů, tick p99 pod 30 ms | hotovo, vydáno 23. 12. 2026 ve verzi 20261223.0830 |
| M6.1 | úkoly a denní zakázky, příběh v šesti kapitolách | nová postava dohraje 1. kapitolu, odměna právě jednou (E2E `quest`) | hotovo, vydáno 23. 12. 2026 ve verzi 20261223.1230 |
| M6.2 | větší svět: jedna otevřená zóna 1024 m, kraje úrovní 1–20, cestovní kameny, atlas, denní cyklus | z Lipovce do Rákosné a zpět, objev přežije nové přihlášení (E2E `world`) | hotovo, sloučeno s M4.9–M4.12, vydáno 22. 12. 2026 |
| M6.2.1 | vizuální průchod světem: hustší osady, ucelená vegetace, pestřejší zem, zastínění koutů, život v okolí, noc | referenční pohledy výrazně lepší než v M6.2, výkon v rozpočtu M6.2 | plán (další krok po vydání M6.2) |
| M6.3 | jižní pobřeží a město Kotvín (zóna 1024 × 1536 m) | z Lipovce kamenem na náměstí, pěšky na molo a k majáku | hotovo, vydáno ve verzi 20261223.2200 |
| M10/M11 | více zón s přechody, svitek návratu, mlha mapy na serveru (návrh) | přechod do 2. zóny a zpět bez duplikace | plán |
| M6.4 | pobřeží v celé šířce: Slaniska, Vraní útesy, Hraniční vrchy místo zdi, mosty a palisády jako na obraze | pěšky třemi cestami do Solniček, Kotvína a Podmajáčí (E2E `town`) | hotovo, vydáno ve verzi 20261224.0700 |
| M6.5 | truhla postavy a společná truhla účtu, viditelná zbroj, stráže a lidé na cestách, namluvené pozdravy | dvě postavy jednoho účtu si předají věc přes společnou truhlu (E2E `chest`), `inventory verify` bez nesouladu | hotovo, vydáno ve verzi 20261225.1100, [spec](milestones/M6.5.md) |
| R2 | souboje: ohlášené útoky na zemi, přerušení, dvanáct dovedností 10.–20. úrovně, druhá stránka lišty; pak lidští nepřátelé, řetěz událostí a vrchol Hlásky | kdo vidí značku, stihne z ní odejít i se zpožděním 200 ms | hotovo, vydané celé, [spec](milestones/R2.md) |
| M6.6 | hostinec s odpočatými zkušenostmi, úspěchy a tituly, centrum oznámení (vyňato z M6.1) | – | návrh |
| M6.7 ★ | ovládání prsty na iPadu: tlačítka u palců, podržení, velká místa v oknech, klávesnice, texty bez kláves | celá hra na iPadu bez klávesnice, na počítači beze změny (záznamy a obrázky) | hotovo, vydáno ve verzi 20261225.2030, [spec](milestones/M6.7.md) |
| V1 | Dřímající Výheň, první sen: rána nechá bezpečnou kůru, pak stoupne žár; zatím jen pro správu | pět soubojů majitele na iPadu | hotovo, spí, vydáno ve verzi 20261227.1930, [spec](milestones/V1.md) |
| G1 | hrát bez přihlášení jako host, registrace později a s toutéž postavou | host po registraci pokračuje se vším, co má (E2E `guest`) | hotovo, vydáno ve verzi 20261228.0800, [spec](milestones/G1.md) |
| D1 | družina: dva nebo tři spolu bez vůdce, „Srovnat krok“, „Sejít se“ a pokřiky | postavy na úrovni 20, 14 a 4 hrají spolu tentýž souboj (E2E `party`) | hotovo, vydáno ve verzi 20261228.1800, [spec](milestones/D1.md); další: zvednout kamaráda a psaní v družině (D3), společný souboj (D4) |
| D2 | Toník, společník pro toho, kdo hraje sám: nebije, mluví, varuje, hodí kamínek, přinese kořist | nejvýš + 15 % k hodině lovu (`companion-gate.test.ts`) | hotovo (E2E `companion`), vydáno ve verzi 20261228.1800, [spec](milestones/D2.md) |
| H1 | hrad Strážov nad Pobořenou branou: celý se projde, nikdo v něm neútočí, čtyři úkoly | kamarád na úrovni 1 dojde pěšky na věž | hotovo, vydáno ve verzi 20261228.2100, [spec](milestones/H1.md) |
| HN, PV1 | zkoušky „Nikdo“ (hrad Strážov) a „Naslouchač“ (Podvěží), jen pro správu | pět soubojů majitele s každým na iPadu | hotovo, vydáno ve verzi 20261228.2300, spí, čeká na hru majitele ([jak si to zkusí](milestones/HN-PV1.md#13-jak-si-to-majitel-zkusí)), [spec](milestones/HN-PV1.md) |
| K1 | tři kulaté dovednosti pod palcem, popisky s výsledkem, Toník léčí | hodina lovu nejvýš o 15 % lepší | hotovo, vydáno ve verzi 20261229.1900, nové první oblečení a věty pro chvíli ve verzi 20261229.2300. Dál podle domluvy s majitelem z 29. 12.: osm tlačítek místo jedenácti, pes, hvězdičky |
| M8 | party, přátelé, enchant (F2) | testy šancí se seedem | plán |
| M8.1 | světový boss, podíl na boji, sezónní akce | scénář `boss` v `sim:run`, kořist podle podílu | plán |
| M9 | trade, craft, klany (F3), žebříčky, kosmetika | trade bez duplikace (test souběhu) | plán |
| M10 | PvP/karma, instance a první dungeon (F3–F4) | stavový automat karmy pokryt testy | plán |
| M11 | úrovně 21–40, druhé povolání, více procesů, angličtina | 300 botů ve 3 zónách na 2 procesech | plán |
```
