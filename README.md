# RonnAge

Prohlížečová MMORPG s tab-target bojem, levelováním a vylepšováním výbavy. Mechanikami je
inspirovaná Lineage II, ale svět, názvy i data jsou vlastní. Hra je česky a cílí na komunitu
100–300 souběžných hráčů.

Server je autoritativní (Colyseus 0.18, Node 26). Herní logika žije v čisté simulaci
`packages/sim` a obsah (moby, předměty, skilly, dropy) v YAML souborech validovaných schématem.
Klient je Vite + three s HTML overlay UI.

**Stav:** aktuální vydání je **20261231.2100** (31. 12. 2026, protokol v11, obsah formátu 13, nastavení klienta 8, bez migrace): **hra na telefonu** naležato s vlastním rozložením a uvítáním
([client-phone.md](docs/modules/client-phone.md), [ADR 0105](docs/adr/0105-a-phone-has-its-own-layout.md)) a záložka **„Uživatelé“** ve „Správě hry“ jen pro admina ([U1](docs/milestones/U1.md), [ADR 0106](docs/adr/0106-admin-sees-accounts.md)).

Vydání **20261231.1000** (31. 12. 2026, bez migrace) přineslo **klidný a rychlejší obraz** podle zpětné vazby prvních hráčů.
Svět na střední a vysoké kvalitě nedoskakuje, kamera nekopíruje hrboly ([client-camera.md](docs/modules/client-camera.md)), snímky na střední a vysoké kvalitě jsou levnější ([client-render-world.md](docs/modules/client-render-world.md))
a počítač, který nestíhá, dostane nabídku nižší kvality ([client-shell.md](docs/modules/client-shell.md)).

Vydání **20261230.1200** (30. 12. 2026, bez migrace) položilo tůň Bílé stužky tam, kam voda padá. Od **20261230.0730** mapa neukazuje neobjevené cestovní kameny
([client-world-map.md](docs/modules/client-world-map.md)).

Vydání **20261230.0130** (30. 12. 2026, bez migrace) přineslo osmnáctý cestovní kámen na nádvoří hradu
([H1](docs/milestones/H1.md) §13) a vodopády z hor, které tečou po skále ([client-render-world.md](docs/modules/client-render-world.md)).

Vydání **20261229.2300** (29. 12. 2026, bez migrace) přineslo **nové první oblečení** obou povolání
([client-armour.md](docs/modules/client-armour.md)) a 41 namluvených vět, které zazní jen ve své chvíli ([client-voice.md](docs/modules/client-voice.md)).

Vydání **20261229.1900** (29. 12. 2026, migrace `0027_report_view`) přineslo **štíhlejší postavy**
([client-figure.md](docs/modules/client-figure.md)), **tři dovednosti pod palcem** ([client-touch.md](docs/modules/client-touch.md)), **Toník léčí**
([ADR 0104](docs/adr/0104-one-helper-at-a-time.md)), opravy hradu Strážov po první procházce majitele ([H1](docs/milestones/H1.md)) hlášení, které si pamatuje pohled ([ADR 0019](docs/adr/0019-bug-reports.md)),
a 83 nových namluvených vět ([ADR 0086](docs/adr/0086-voices.md), dodatek).

Vydání **20261228.2300** (28. 12. 2026, bez migrace) přineslo **novou podobu postav** a jejich tvorby
([client-shell.md](docs/modules/client-shell.md)). Uvnitř spí dvě **zkoušky pro správu** na vrcholu Hlásky, „Nikdo“ a „Naslouchač“ ([HN a PV1](docs/milestones/HN-PV1.md), [ADR 0103](docs/adr/0103-a-skin-that-opens.md)).

Vydání **20261228.2100** (28. 12. 2026, bez migrace) přineslo **hrad Strážov** nad Pobořenou branou, celý k projití
a se čtyřmi úkoly ([H1](docs/milestones/H1.md), [ADR 0102](docs/adr/0102-floors-over-the-land.md)).

Vydání **20261228.1900** (28. 12. 2026, bez migrace) přineslo drobnosti na obrazovce: Toníkův rámeček pod sledovanými úkoly, širší sbalený chat na tabletu a popisek
zkušeností uprostřed.

Vydání **20261228.1800** (28. 12. 2026, migrace `0025_p6_ranks` a `0026_kotvin_known`) přineslo
**družinu** pro dva až tři hráče ([D1](docs/milestones/D1.md), [ADR 0099](docs/adr/0099-a-bond-without-a-leader.md)) a **Toníka**, společníka pro toho, kdo hraje sám ([D2](docs/milestones/D2.md),
[ADR 0100](docs/adr/0100-a-companion-is-nobodys-enemy.md)). Uvnitř spí **hodnosti IV až VI** odpovědí ([P6](docs/milestones/P6.md)).

Vydání **20261228.1200** (28. 12. 2026, bez migrace) přineslo
**opravy z kontroly celé hry** ([přehled](docs/review-2026-12-27.md)) a **rychlejší server**: krok světa trvá zhruba polovinu dřívějšího času a chová se do puntíku stejně
([ADR 0101](docs/adr/0101-the-same-object-means-no-change.md)).

Vydání **20261228.0800** (28. 12. 2026, migrace `0024_guests`) přineslo
**hru bez přihlášení**: „Hrát jako host“, postava v databázi, registrace později z herní nabídky se vším, co postava má ([G1](docs/milestones/G1.md),
[ADR 0098](docs/adr/0098-a-guest-is-an-account-without-a-password.md), [guests.md](docs/modules/guests.md), [client-guest.md](docs/modules/client-guest.md)), a posledních jedenáct zvuků převedených z OGG do AAC kvůli Safari.

Předchozí vydání **20261227.1930** (27. 12. 2026, protokol v11, obsah formátu 13, nastavení klienta 8, migrace `0023_v3_buckles`) přineslo
**hlasy tvorů** ([client-creatures.md](docs/modules/client-creatures.md)), učení odpovědí u Alžběty ([client-answers.md](docs/modules/client-answers.md)), záložku **Úkoly** ve „Správě hry“
([client-admin.md](docs/modules/client-admin.md)), druhou část bezpečnostních oprav ([přehled](docs/security-2026-12-27.md)) a drobnosti kolem Přílivu. Uvnitř spí **první sen** Výhně, probudí ho jen správa
([V1](docs/milestones/V1.md), [ADR 0096](docs/adr/0096-the-blow-makes-the-ground-safe.md)), a **sedm přezek** ([V3](docs/milestones/V3.md), [ADR 0097](docs/adr/0097-a-buckle-belongs-to-the-place.md)).

Vydání **20261227.1430** (27. 12. 2026, protokol v11, obsah formátu 13, nastavení klienta 8, migrace `0022_p1_tide_finds`) přineslo
celý **Příliv I (P1 až P5) – Kam chodí moře**: mořské dno jižně od Slanisk s přílivem každých 25 minut, vesnici Brodec a člun z Kotvína ([T1](docs/milestones/T1.md),
[ADR 0095](docs/adr/0095-the-sea-has-a-clock.md), [tide.md](docs/modules/tide.md)), úrovně 21 až 23, nové tvory s Panem domácím, 9. kapitolu, řetěz událostí Velká voda a devět světel ([T2](docs/milestones/T2.md)).

Vydání **20261227.0700** (27. 12. 2026, protokol v11, obsah formátu 13, nastavení klienta 8, bez migrace) přineslo
**R3.2 – Dva stíny**: zkoušku na úrovni 20 u staré lampy, dvě odpovědi pro každou třídu a tlačítka za dovednostní body ([R3](docs/milestones/R3.md), [ADR 0093](docs/adr/0093-a-branch-is-a-changed-button.md)),
**hlášky kolemjdoucích** od 56 lidí ([client-voice.md](docs/modules/client-voice.md)), **Popelný kotel jako spící sopku**, sezení se zkříženýma nohama, souvislé moře v atlasu a úspory
baterie: levnější terén a klid, který kreslí polovinu snímků ([client-render-world.md](docs/modules/client-render-world.md)).

Vydání **20261226.1700** (26. 12. 2026, protokol v11, obsah formátu 13, nastavení klienta 8, migrace `0021_r3_answers`) přineslo
opravy z hraní na iPadu: **kopce místo rovných hradeb** kolem Zelené úžlabiny a Jeleních pasek ([ADR 0094](docs/adr/0094-hills-round-the-valley.md)), **runu a štít devátého hlasu**,
přednačítání prvních setkání, volbu **Šetřit baterii**, novou záložku **Boti** a tři stálé přepínače super režimu. Uvnitř spí **R3.1**, tlačítka čtyř odpovědí: půjčit si je umí
jen správa ([R3](docs/milestones/R3.md), [ADR 0093](docs/adr/0093-a-branch-is-a-changed-button.md)).

Vydání **20261226.1030** (26. 12. 2026, protokol v11, obsah formátu 13, nastavení klienta 8, bez migrace) přineslo
**R2.4 – Vrchol Hlásky**: kamenný oblouk na vrchol, vlastního strážce pro každého, konec 7. kapitoly a výstroj posledního strážce
(viz [níže](#souboje-r2), [ADR 0090](docs/adr/0090-private-fights.md), [0091](docs/adr/0091-portals.md), [0092](docs/adr/0092-gear-sets.md)). R2 je tím celé.

Vydání **20261226.0730** (26. 12. 2026, protokol v11, obsah formátu 13, nastavení klienta 8, migrace `0020_r2_3_event_chain`)
přineslo **R2.3 – Cizí oheň**: řetěz událostí v Popelavé pustině od 15. úrovně a Ignácovu tabuli se zakázkami (viz [níže](#souboje-r2),
[ADR 0089](docs/adr/0089-event-chains.md)), a na iPadu **lištu uprostřed**, nízký proužek zkušeností a užší chat ([client-touch.md](docs/modules/client-touch.md)).

Vydání **20261226.0230** (26. 12. 2026, protokol v11, obsah formátu 13, nastavení klienta 8, bez migrace) přineslo
**R2.2 – Popeláře**: první lidské nepřátele, dovednosti pro 16., 18. a 20. úroveň a začátek 7. kapitoly (viz [níže](#souboje-r2)), a na iPadu
**o polovinu větší spodní lištu** ([client-touch.md](docs/modules/client-touch.md)).

Vydání **20261225.2330** (25. 12. 2026, protokol v11, obsah formátu 13, nastavení klienta 8, migrace `0019_r2_hotbar_pages`) přineslo
**R2.1 – nové souboje**: útoky ohlášené na zemi, přerušení, štít, tři nové dovednosti každého povolání a druhou stránku lišty
(viz [níže](#souboje-r2), [ADR 0088](docs/adr/0088-marks-on-the-ground.md)).

Vydání **20261225.2030** (25. 12. 2026, protokol v11, obsah formátu 13, bez migrace) přineslo
**M6.7 – ovládání prsty na iPadu**: páčku, kulatá tlačítka, podržení, větší okna a softwarovou klávesnici ([client-touch.md](docs/modules/client-touch.md),
[ADR 0087](docs/adr/0087-touch-tap-hold-carry.md)). Na počítači se nic nezměnilo.

Vydání **20261225.1630** (25. 12. 2026, protokol v11, obsah formátu 13, bez migrace) přineslo
**nové efekty** kouzel, úderů, cestovních kamenů, úkolů a kořisti ([client-effects.md](docs/modules/client-effects.md)) a po zabití
**přechod na dalšího útočníka** ([client-mouse.md](docs/modules/client-mouse.md)).

Vydání **20261225.1330** (25. 12. 2026, protokol v11, obsah formátu 13, bez migrace) opravilo
dvě chyby na iPadu: po ťuknutí do chatu přestal svět poslouchat prsty a zvětšená stránka nešla zmenšit ([client-mouse.md](docs/modules/client-mouse.md)).

Vydání **20261225.1200** (25. 12. 2026, protokol v11, obsah formátu 13, bez migrace) přineslo
**opravy pro iPad** (stránka se nezvětší dvěma prsty, podržení prstu nic neoznačí, začíná se na střední kvalitě, ikona na ploše má vlastní
přihlášení, [client-mouse.md](docs/modules/client-mouse.md)) a déšť, ve kterém se lesknou jen loužičky.

Vydání **20261225.1100** (25. 12. 2026, protokol v11, obsah formátu 13, migrace `0018_m6_5_chests`) přineslo
**M6.5**: truhlu postavy a společnou truhlu účtu, zbroj vidět na postavě, stráže a lidi, kteří chodí po cestách, a namluvené pozdravy
(viz [níže](#truhly-viditelná-zbroj-a-lidé-na-cestách-m65)). Zlaté tlačítko úkolu nese klávesu `F` a prst na iPadu už nesebere dovednost z lišty.

Vydání **20261225.0800** (25. 12. 2026, protokol v11, obsah formátu 13, bez migrace) přineslo
**nové okno rozhovoru** se stálými záložkami Úkoly, Obchod a Zeptat se ([client-npc.md](docs/modules/client-npc.md)), hlášku, když
se k cíli útoku nedá dojít, a jména ve světě, která se nepřekrývají.

Vydání **20261225.0430** (25. 12. 2026, protokol v11, obsah formátu 13, bez migrace) přineslo
**M4.20 – přestavbu kódu**: funkce se připojují k hostiteli na klientovi i na serveru ([ADR 0082](docs/adr/0082-feature-hosts.md)),
hráč nepozná nic. Navíc mají Pocestní nová jména ze seznamu a okna nad úvodní obrazovkou drží stálou velikost.

Vydání **20261224.1900** (24. 12. 2026, protokol v11, obsah formátu 13, bez migrace) přineslo
**připomínky z hraní**: boj po zabití posledního soupeře končí za 1,5 s, vzácní silní tvorové údolí mají vlastní kout,
sledovat jde sedm úkolů, výběr postavy začíná u té naposledy hrané, do účtu se ukládají i hlasitosti, velikost rozhraní a monitor
výkonu, „Nahlásit chybu“ je **Zpětná vazba** a na iPadu otáčí a naklání kameru tažení dvěma prsty.

Vydání **20261224.1400** (24. 12. 2026, protokol v11, obsah formátu 13, bez migrace) přineslo
**totemy síně slávy**: v každé osadě stojí vyřezávaný totem, u kterého se okno Síň slávy otevírá kliknutím nebo klávesou `F`;
z herní nabídky zmizelo ([ADR 0065](docs/adr/0065-hall-of-fame.md)). Správci vidí na mapě všechny postavy, stavový panel počítá
i Pocestné a Haraburdí v obchodu zahrnuje všechny suroviny.

Vydání **20261224.1130** (24. 12. 2026, protokol v11, obsah formátu 13, bez migrace) přineslo
**Novinky** na úvodní obrazovce u verze (texty `content/i18n/cs.news.yaml`, každé vydání tam má svůj blok) a jméno
s povoláním pod sebou v bublině na mapě. Jména v davu už netvoří věž nad hlavami a poslední uložení postavy při odchodu se při výpadku
databáze zkouší znovu.

Vydání **20261224.0700** (24. 12. 2026, protokol v11, obsah formátu 13, bez migrace) přineslo
**M6.4 – pobřeží v celé šířce**: Slaniska a Vraní útesy s osadami, lidmi a úkoly, kopce místo zdi mezi starým krajem
a pobřežím, čtyři nové cestovní kameny, mosty a palisády průchozí tak, jak jsou nakreslené (viz [níže](#pobřeží-v-celé-šířce-m64)).

Vydání **20261224.0400** (24. 12. 2026, protokol v11, obsah formátu 13, migrace `0017_m4_19_bots`) přineslo
**M4.19 – boti a síň slávy**: „Pocestní“, které správce pouští ze „Správy hry“ (oživení světa a zátěžový test s výsledkem),
a přehled nejlepších postav Síň slávy. Boty zapne až tajemství `BOTS_SERVICE_TOKEN` a profil `bots`.

Vydání **20261224.0130** (24. 12. 2026, protokol v11, obsah formátu 13, bez migrace) přineslo
**M4.18 – připomínky z hraní**: žhavá země pálí, tvorů je dvakrát tolik, hony na vzácná zvířata mají jistý konec, obchod
vykoupí cokoli najednou a útok se sednutím mají vlastní tlačítka vedle lišty (viz [níže](#připomínky-z-hraní-m418)).

Vydání **20261223.2200** (23. 12. 2026, protokol v11, obsah formátu 13, bez migrace) přineslo
**M6.3 – jižní pobřeží a přístavní město Kotvín** a **M4.17 – průchodná krajina**: řidší lesy, srovnané vody, žádné
neviditelné zdi, mapa jen na dívání, kraj odkrytý cestovním kamenem a rozhovory ve skupinách.

Vydání **20261223.1845** (23. 12. 2026, protokol v11, obsah formátu 13, migrace
`0016_m4_16_account_settings`) přineslo **M4.16 – připomínky z hraní** (nové výchozí klávesy a běh, nastavení v účtu,
dovednost na dálku, přetahování na liště, „Monitor výkonu“, celá obrazovka, odměny invaze podle úrovně; viz
[níže](#připomínky-z-hraní-m416)). Od stejného večera je na úvodní obrazovce aplikace pro macOS a Windows
([ADR 0054](docs/adr/0054-desktop-shell.md)).

Vydání **20261223.1230** (23. 12. 2026, protokol v11, obsah formátu 13, migrace `0015_m6_1_quests`)
přineslo **M6.1 – úkoly**: příběh v šesti kapitolách, 40 vedlejších úkolů, denní zakázky a okno Úkoly
(viz [Úkoly](#úkoly-m61)).

Vydání **20261223.0830** (23. 12. 2026, protokol v11, obsah formátu 13, migrace `0014_m6_shop`)
přineslo **M6 – lidé, rozhovory a obchod**: dvacet lidí v osadách a u cestovních kamenů, osmnáct obchodů
a řemeslnou výbavu pro oba druhy postav (viz [Lidé a obchod](#lidé-a-obchod-m6)).

Ještě předtím vyšlo **20261223.0505** (23. 12. 2026, protokol v10, obsah formátu 12, bez migrace) s připomínkami z hraní: **M4.13** (boje se zvěří jdou dokončit, mírumilovná zvěř kolem Lipovce, širší
rozhraní), **M4.14** (jedno okno Postava, dvě obrazovky lobby, náklon kamery 10–90°) a **M4.15** (zvuk
i v Safari, načítací obrazovka až do hotového obrazu, dlouhá chůze, „Super režim“, malované ikony).

Předchozí vydání **20261222.1937** (22. 12. 2026, protokol v10, obsah formátu 11, migrace
`0011_m4_10_hotbar_items` až `0013_m4_11_character_delete`) přineslo **M4.9** (vsedě nejdřív vstát, lišta
akcí s 10 pozicemi, širší kniha dovedností, tři postavy na účet), **M4.10** (automatické sbírání kořisti,
předměty na liště, správcovské menu), **M4.11** (HUD v2, záložky v Nastavení, mazání postav), **M4.12**
(„Správa hry“ 2) a **M6.2 – Větší svět** (Lipovské pomezí 1 × 1 km, viz [níže](#větší-svět-m62)).

Předchozí noční vydání **20261222.0536** (protokol v9, obsah formátu 10) přineslo
**M4.8** – ovládání myší (levé tlačítko na tvora útočí, pravé tlačítko je interakce) a sezení
s trojnásobnou regenerací s dávkou úprav rozhraní **M4.8.1** (rychlejší běh, skrytí chatu, nový
panel „O hře“, koule životů a many s lištou akcí), druhá část provozu **P1.2** – ohlášená údržba
a serverová telemetrie, **M5** – kořist, inventář, výbava a účetní kniha předmětů, **M7** –
dovednosti tříd, efekty, dovednosti mobů a nastavitelná lišta akcí a **M5.1** – události lite
(invaze na město a víkend dvojnásobných zkušeností).

Dřív vyšly společně milníky **M4.6** – pohyb WASD s kolizemi, kamera za
postavou a průvodce prvními kroky a **M4.7** – chat, blokování, nahlášení a minimální GM nástroje
(protokol v7), před nimi **M4.5** – orientace, ovládání a běh, **P1** – provoz (zálohy, obnova
hesla, nahlášení chyby), **M4.3.1** – druhý průchod grafikou, **M4.3** – grafika světa a postav
a vzhled postavy, **M4.4** – úvodní obrazovka, lobby, nastavení a zvuk a **M4.2** – průchod
hratelností (vše viz níže), postavené na **M4.1** – ověření e-mailu a **M4** – zkušenosti,
úrovně a vlastnosti postavy. Zabitý mob dá tomu, kdo ho dorazil, zkušenosti (XP) a body dovedností (SP); mob
o hodně nižší úrovně dává méně. Po dosažení hranice z tabulky v `balance.yaml` postava postoupí na
další úroveň (maximum 20), vlastnosti spočítané z atributů (Síla, Obratnost, Odolnost, Intelekt,
Moudrost, Vůle) a úrovně vzrostou a životy i mana se doplní. Úroveň vidí i ostatní hráči. Úroveň, XP
a SP přežijí odhlášení. Dole na obrazovce je lišta zkušeností a klávesa `C` otevře okno postavy.
Navazuje na M3 (moby, AI, boj), M2 (pohyb A\*, AOI, mapa zóny) a M1 (účty, postavy, vstup do zóny).
Specifikace a výsledky akceptace jsou v [docs/milestones/M4.md](docs/milestones/M4.md) (§14),
rozhodnutí v [ADR 0010](docs/adr/0010-progression-stats.md), starší milníky v
[M3.md](docs/milestones/M3.md), [M2.md](docs/milestones/M2.md) a [M1.md](docs/milestones/M1.md).

Hotový **M4.1** přidává ověření e-mailu: nový účet (i účty založené před M4.1) musí potvrdit
e-mail odkazem z e-mailu, jinak nevytvoří postavu ani nevstoupí do hry. Specifikace a výsledky
akceptace v [docs/milestones/M4.1.md](docs/milestones/M4.1.md) (§14), rozhodnutí v
[ADR 0011](docs/adr/0011-email-verification.md).

Hotový **M4.2** je průchod hratelností po prvním produkčním playtestu: začátečnická
**Medová louka** severně od městečka s pasivními moby úrovně 1 (Polní ušák, Mechový brouk), menší
a méně útočná vlčí smečka v Kotlině, **brod** přes potok severně od mostu a nová cesta od brány
přes louku a brod do Kotliny, **ukazatele cest** u brány a na rozcestích, pohyb postavy jen po
cestě od serveru (žádné předbíhání přes vodu), částečná cesta u dlouhých objížděk místo odmítnutí,
kamera dokola o 360° a texty, které hráče oslovují bez rozlišení rodu. Specifikace a výsledky
akceptace v [docs/milestones/M4.2.md](docs/milestones/M4.2.md) (§15), rozhodnutí v
[ADR 0012](docs/adr/0012-partial-paths-client-movement.md).

Hotový **M4.4** (jen klient, protokol ani databáze se nemění) přidává úvodní obrazovku
s ilustrací a logem, lobby s živým 3D náhledem postavy, herní nabídku na `Esc`, nastavení
(hlasitost, kvalita grafiky, kamera), které si prohlížeč pamatuje (od M4.16 z části i účet), a hudbu se zvuky přes
Web Audio. Ilustrace, logo, ikony a CC0 hudba se zvuky jsou v `apps/client/public/` (autoři zvuků
jsou od M4.3 v `/CREDITS.md` a `content/assets.yaml`); když některý soubor chybí, hra ukáže CSS pozadí
a textové logo a hraje potichu (viz [Úvodní obrazovka, nastavení a zvuk](#úvodní-obrazovka-nastavení-a-zvuk-m44)).
Specifikace v [docs/milestones/M4.4.md](docs/milestones/M4.4.md), rozhodnutí v
[ADR 0013](docs/adr/0013-client-shell-settings-audio.md).

Hotový **M4.5** přidává orientaci a ovládání: běh na `Shift` (o 40 % rychleji, v boji
a 4 s po posledním úderu jen chůze, přepínač „vždy běžet“ na `R`), kompas nahoře, kulatou
minimapu vpravo nahoře (kliknutím se otevře atlas), mapu zóny na `M` s prozkoumanými místy, nápis s názvem oblasti a doporučenou úrovní při vstupu
(Městečko Lipovec, Medová louka, Kotlina, Skalnatý svah…), barvu jmenovek mobů podle rozdílu
úrovní, značku útočných mobů a cíl cíle v rámečku cíle, přemapování kláves v nastavení,
ukazatel odezvy serveru (od M4.16 součást „Monitoru výkonu“) a velikost rozhraní. Server o běhu rozhoduje sám (protokol v6, obsah
formátu 7, databáze beze změny). Specifikace a výsledky akceptace v
[docs/milestones/M4.5.md](docs/milestones/M4.5.md) (§15), rozhodnutí v [ADR 0016](docs/adr/0016-running.md).

**M4.3** přináší grafiku světa a postav a vzhled postavy. Postavy jsou skutečné low-poly modely
s kostrou a animacemi (stání, chůze, běh, útok nebo kouzlo, zásah, smrt), strážce nosí kyj
a štít, runový mág hůl, vlci, pavouci a polní ušáci jsou animované modely. Terén má akvarelové textury podle druhu
povrchu (tráva, les, cesty, dlažba, brod, koryto potoka), voda se hýbe, stromy, keře a kameny
jsou modely, domy mají textury, dveře, okna a komíny, hradby a brána jsou z hradní stavebnice
a na Skalnatém svahu stojí rozpadlá věž. Při založení postavy si hráč vybere stavbu těla, pleť,
účes, barvu vlasů, vousy a barvu oděvu s živým náhledem (tlačítka „Náhodně“ a „Výchozí vzhled“).
Server volbu ověří proti obsahu, uloží ji k postavě a ostatní hráči ji vidí (protokol v5).
Předvolba kvality „nízká“ zachová vzhled před M4.3 (jednoduché tvary, jen barvy vzhledu).
Modely a textury pochází z CC0 balíčků, autoři jsou v panelu „O hře“ a v `/CREDITS.md`
(viz [Grafika a assety](#grafika-a-assety-m43)). Specifikace v
[docs/milestones/M4.3.md](docs/milestones/M4.3.md), rozhodnutí v
[ADR 0014](docs/adr/0014-asset-pipeline-licensing.md) (pipeline assetů a licence) a
[ADR 0015](docs/adr/0015-character-appearance.md) (vzhled v obsahu, databázi a protokolu).

Hotový **M4.6** přidává **pohyb klávesami WASD** vzhledem ke kameře (`W` dopředu ve směru
pohledu, `A`/`D` úkrok, `S` dozadu, úhlopříčky; `Shift` a „vždy běžet“ platí i pro klávesy),
klouzání podél zdí, okamžitou odezvu i při 150 ms pingu (klient pohyb předpovídá se stejnou
kolizní mřížkou a stejným celočíselným krokem jako server a smiřuje se s jeho potvrzeními),
kameru, která se při chůzi dopředu natáčí za postavu (jde vypnout v nastavení), a **průvodce
prvními kroky**: malý panel v HUD provede novou postavu pohybem, během, výběrem cíle, útokem, mapou
a panelem postavy (průběh se pamatuje v prohlížeči, znovu ho spustí Nastavení → Ovládání).
Zastavení se stěhuje ze `S` na `X`, šipky ←/→ otáčejí kamerou. Pohyb klikem funguje dál, klávesa
ho zruší. Server zůstává autoritativní: klient posílá jen směr, nikdy pozici (protokol v7 společný
s M4.7, obsah formátu 8, databáze beze změny). Specifikace a výsledky akceptace v
[docs/milestones/M4.6.md](docs/milestones/M4.6.md) (§15), rozhodnutí v
[ADR 0022](docs/adr/0022-wasd-steering.md).

Hotový **M4.7** (vznikl souběžně s M4.6, vychází s ním v jednom vydání s protokolem v7) přidává
**chat a moderaci**: panel chatu vlevo dole se záložkami Vše, Okolí (hráči do 30 m), Zóna,
Šepot (`/w Jméno text`, odpověď `/r`), Systém a Deník (zkušenosti, úroveň, smrt), bubliny nad
hlavou u Okolí, kliknutí na jméno (šeptat, blokovat, nahlásit), nastavení chatu (velikost písma,
bubliny, skrývání vulgarismů) a seznam blokovaných. Server zprávy omezuje (1 za sekundu, nové
postavy přísněji), odmítá odkazy, urážky a opakovaný spam a zablokovaný účet se k tomu, kdo ho
zablokoval, nedostane ani šeptem. Účet s rolí GM píše do chatu `/gm …` (vyhodit, umlčet, oznámení
celé zóně, teleport k postavě a přivolání), každý takový příkaz je v auditu, který nejde smazat. Role,
ban a nahlášení obsluhuje provozovatel přes CLI (viz [Moderace](#moderace-m47)). Specifikace
v [docs/milestones/M4.7.md](docs/milestones/M4.7.md), rozhodnutí v
[ADR 0023](docs/adr/0023-chat.md) (chat) a [ADR 0024](docs/adr/0024-roles-moderation.md) (role,
sankce, audit).

Hotový **M4.8** (přání z prosince 2026, vydaný v nočním vydání 20261222.0536) mění **ovládání myší** a přidává **sezení**. Levé
tlačítko na zem dál vede postavu, levé tlačítko na tvora (útočného, neutrálního i pasivní zvíře)
ho vybere a hned na něj zaútočí; kdo chce omylem nezačínat boje, přepne v Nastavení → Ovládání
„Útok levým tlačítkem“ na druhé kliknutí. Levé tlačítko na jiného hráče jen vybírá (PvP zatím
není). Pravé tlačítko bez tažení je **interakce**: kořist na zemi sebere (M5), s postavou NPC
začne rozhovor (M6), hráče či tvora jen vybere; tažení pravým dál otáčí kamerou. Klávesa `V`, tlačítko
„Sednout si“ vedle tlačítka útoku nebo příkaz `/sednout` postavu posadí: mimo boj pak doplňuje
životy i manu **třikrát rychleji** (`balance.regen.sit_factor`) a HUD ukazuje „Odpočíváš
(regenerace ×3)“. Sednout si nejde v boji (8 s od posledního úderu) ani mrtvý; vlastní pohyb,
útok, zásah nebo smrt postavu zvednou. Ostatní hráči sedící postavu vidí. O sezení rozhoduje
server (protokol v9, vychází v jednom vydání s P1.2, M5 a M7, obsah formátu 9, po sloučení s M5
a M7 10, databáze beze změny). Specifikace a výsledky akceptace
v [docs/milestones/M4.8.md](docs/milestones/M4.8.md) (§15), rozhodnutí v
[ADR 0025](docs/adr/0025-mouse-controls-resting.md).

Dávka **M4.8.1** (jen klient a obsah, protokol, databáze ani nastavení se nemění) dolaďuje
rozhraní. **Běh** je rychlejší: 9 m/s místo 7 (`balance.movement.run_factor` 1,8), animace běhu
se zrychlí stejně. **Chat** jde skrýt klávesou `H` nebo šipkou v jeho hlavičce: zůstane z něj
malá záložka „Chat“ s počtem nových zpráv, `Enter` nebo `/` ho dočasně otevře k napsání zprávy
a prohlížeč si volbu pamatuje. Panel **„O hře“** ukazuje příběh, autory, poděkování, verzi
a věnování (úplný seznam souborů je dál v `/CREDITS.md`, panel na něj už neodkazuje). Dole
uprostřed jsou místo pruhů **koule životů a many** a mezi nimi **lišta akcí** s pěti sloty:
1 útok (meč, u runového mága hůl), 2 sednout si / vstát, 3–5 prázdné pro budoucí dovednosti (M7).
Při větším měřítku rozhraní se koule a lišta zmenší, aby zůstaly celé na obrazovce vedle chatu,
a vypnutý slot útoku v tooltipu řekne proč (cíl je mrtvý nebo na něj zaútočit nejde).
Popis a výsledky v [docs/milestones/M4.8.md](docs/milestones/M4.8.md) (§M4.8.1).

Hotová dávka **M4.9** (přání hráčů po nočním vydání, vydáno 22. 12. 2026 ve verzi 20261222.1937) upravuje rozhraní a lobby.
**Sezení:** sedící postava má nad jmenovkou nápis „Odpočíváš“ (ostatní u ní vidí „Odpočívá“),
starý nápis „Odpočíváš (regenerace ×3)“ v HUD zmizel. Vsedě postava **nechodí**: kliknutí na zem,
WASD i útok nebo sebrání kořisti, ke kterým by musela dojít, server odmítne a hráč uvidí „Nejdřív
vstaň (V).“; vstává se klávesou `V`, slotem 2 lišty nebo `/vstat`. Útok na tvora na dosah, použití
dovednosti nebo zásah postavu zvednou jako dřív. Spodní řádek s nápovědou ovládání je pryč
(přehled kláves zůstává v Nastavení → Ovládání). Místo kulatých koulí jsou životy a mana
v **runových krystalech** po stranách **lišty akcí s 10 pozicemi** (klávesy `1`–`9` a `0`; nová
postava má na liště útok, sezení a všech pět dovedností třídy, uložená lišta z M7 má pozice 6–10
prázdné). **Kniha dovedností** (`K`) je širší: nahoře základní akce, pod nimi dovednosti třídy ve
dvou sloupcích karet (v úzkém okně v jednom). Na úvodní obrazovce je „Přihlášený účet: …“
v levém dolním rohu, okno přihlášení má dole pod „Zapomenuté heslo?“ tlačítko „Hlavní nabídka“
a výběr postavy už nemá „Odhlásit se“ (odhlásit jde z úvodní nabídky). Na účet jde založit **až
tři postavy** („Nová postava“ ve výběru postavy, počítadlo „Postavy: 2 / 3“); mazání postav
přidal až M4.11. M4.9 sám protokol, formát obsahu ani databázi nemění (odmítnutí vsedě jde ve stávajících
zprávách s klíčem `error.sit_stand_first`), vydává se ale společně s M4.10 jako protokol v10,
obsah formátu 11 a s migrací `0011_m4_10_hotbar_items` (obojí z M4.10); nastavení klienta verze 6
(klávesy `6`–`9` a `0` pro nové pozice lišty, jen pokud je nemá jiná akce). Specifikace a výsledky
v [docs/milestones/M4.9.md](docs/milestones/M4.9.md), rozhodnutí v dodatku
[ADR 0025](docs/adr/0025-mouse-controls-resting.md).

Hotový **P1** (provoz, běží souběžně s herními milníky) přidává **obnovu hesla e-mailem**
(„Zapomenuté heslo?“ na přihlášení, jednorázový odkaz platný 1 h, nové heslo zneplatní
přihlášení na ostatních zařízeních), **zpětná vazba ze hry** (`Esc` → „Zpětná vazba“, chyby i nápady, popis, kategorie a technický
kontext bez osobních údajů, provozovatel hlášení čte CLI nebo SQL, po 90 dnech se mažou)
a **zálohy databáze** (volitelná služba `backup`: `pg_dump` každých 6 h s rotací a testem obnovy
v CI). Viz [Zálohy a obnova](#zálohy-a-obnova-p1) a [Hlášení chyb](#hlášení-chyb-p1).
Specifikace v [docs/milestones/P1.md](docs/milestones/P1.md), rozhodnutí v ADR
[0018](docs/adr/0018-password-reset.md) (obnova hesla), [0019](docs/adr/0019-bug-reports.md)
(hlášení chyb), [0020](docs/adr/0020-database-backups.md) (zálohy) a
[0021](docs/adr/0021-no-pay-to-win.md) (bez placených výhod). Druhá část **P1.2** přidává
**ohlášenou údržbu**: operátor příkazem `maintenance announce --in 10m` spustí odpočet, hráči
vidí nahoře pruh „Údržba serveru za 10 minut“ a řádek v kanálu Systém, v čase údržby server
všechny uloží, odpojí a do konce údržby nikoho nepustí (kód 4010, hráč vidí „Probíhá údržba“
a klient se sám připojuje znovu); totéž slušné ukončení s uložením platí pro restart bez
ohlášení (SIGTERM). K tomu **serverovou telemetrii** (úrovně podle pásem, smrti hráčů, trychtýř
nováčků, délka sezení, hráči podle oblastí v Prometheu a Grafaně, teplotní mapa pozic po 8 m
v databázi s retencí 90 dní). Viz [Údržba](#údržba-p12) a [Telemetrie](#telemetrie-p12),
specifikace v [docs/milestones/P1.2.md](docs/milestones/P1.2.md), rozhodnutí v
[ADR 0026](docs/adr/0026-maintenance-telemetry.md).

Hotový **M5** (kořist, inventář a výbava; vydáno 22. 12. 2026 spolu s M4.8, P1.2, M7 a M5.1,
protokol v9, obsah formátu 10, migrace `0007_m5_inventory`) přidává **kořist**: zabitý mob nechá
na zemi předměty a zlaťáky (svítící váček s popiskem v barvě vzácnosti, `Alt` ukáže všechny
popisky). Prvních 30 s patří kořist tomu, kdo mobovi způsobil nejvíc poškození, pak komukoli;
nesebraná zmizí po 2 minutách (od M4.10 ochrana 10 s, životnost 15 s a automatické sbírání do
3,5 m, viz níže). `F` (do M4.16 `G`) sebere nejbližší kořist (postava k ní dojde), stejně tak
levé i pravé tlačítko na váček nebo jeho popisek (cizí chráněná kořist se kliknout nedá, klik
projde na zem za ní). **Inventář** na `I` (od M4.14 část okna Postava) má panel výbavy (zbraň, druhá ruka, hlava,
hruď, nohy, ruce, chodidla) a batoh se 40 místy; předměty jde přetahovat, pravým tlačítkem nasadit nebo
použít (léčivý lektvar, tonikum many, společné čekání 10 s) a se souhlasem zničit. Nápověda
ukazuje vlastnosti předmětu a porovnání s nasazeným (▲ zeleně, ▼ červeně). Výbava mění bojové
vlastnosti a ostatní hráči vidí zbraň a štít v ruce. Vzácní pojmenovaní mobové (Stará mechovka,
Šedotesák, Pramatka snovaček) mají zlatou jmenovku s hvězdičkou a lepší kořist. Nová postava
(i postava založená před M5) dostane při prvním vstupu startovní výbavu své třídy. Každý pohyb
předmětu nebo peněz je jedna databázová transakce se záznamem v účetní knize (`item_ledger`, jen
pro přidávání), takže se nic nezdvojí ani neztratí a inventář přežije odhlášení i restart serveru.
Správce může předmět dát příkazem `/gm give Jméno id [počet]` (v auditu), provozovatel inventář
čte CLI `inventory` (viz [Inventář](#inventář-m5)). Specifikace v
[docs/milestones/M5.md](docs/milestones/M5.md), rozhodnutí v
[ADR 0027](docs/adr/0027-inventory-ledger.md) (inventář a účetní kniha) a
[ADR 0028](docs/adr/0028-loot-rights.md) (kořist a právo na ni).

Hotový **M7** (dovednosti a třídy, první iterace; vydaný v nočním vydání 20261222.0536 spolu
s M4.8, P1.2 a M5) dává každé třídě **pět aktivních dovedností** odemykaných na úrovních 1–8. Strážce má Drtivý úder,
Železnou kůži (obranný buff), Bojový pokřik (strhne pozornost mobů a posílí útok), Podseknutí
(zpomalí cíl) a Druhý dech (léčení v čase); runový mág Jiskrovou runu (sesílání 1,5 s), Ochrannou
runu (buff i na spojence), Mrazivou runu (zpomalení), Hojivou runu a Runový výbuch (silné kouzlo na
úrovni 8). Dovednosti stojí manu, mají vlastní přebíjení a společné globální přebíjení 1 s;
sesílání přeruší vlastní pohyb, ne zásah. Buffy a debuffy násobí útok, obranu, rychlost útoku,
pohybu a regenerace (zpomalení se násobí s během, buff regenerace se sezením). Moby mají první
dovednosti: vlk zavolá smečku, pavouk znehybní sítí, ušák při nízkých životech uteče. **Lišta akcí**
je nastavitelná: klávesy `1`–`5`, dovednosti se na ni přetahují z **knihy dovedností** (`K`),
pravé tlačítko pozici vyprázdní a lišta se ukládá na serveru, takže přežije přihlášení na jiném
počítači. Přibyl ukazatel sesílání (vlastní i cíle), přebíjení na liště, ikony buffů a debuffů
u koule životů i v rámečku cíle, klávesa `T` (vybrat tvora, který útočí na mě) a příkaz
`/assist Jméno`. Celá třída jde přidat jen přes YAML (test v sim-runneru). Protokol v9 (jedno zvýšení
s M4.8, P1.2 a M5), obsah formátu 10, migrace `0009_m7_character_hotbar` (po `0007` z M5 a `0008`
z P1.2), nastavení klienta verze 5 (společně s M5). Specifikace v
[docs/milestones/M7.md](docs/milestones/M7.md), rozhodnutí v
[ADR 0031](docs/adr/0031-skills-effects.md) (dovednosti a efekty) a
[ADR 0032](docs/adr/0032-hotbar-persistence.md) (lišta na serveru).

Hotový **M5.1** (události lite; vydáno 22. 12. 2026 ve verzi 20261222.0536 spolu s M4.8, P1.2, M5 a M7) přináší první společný boj
bez úkolů. **Popelavý nájezd**: o víkendu v 19:00 (nebo když ho spustí správce) se ozve oznámení
v kanálu Systém a pod kompasem se objeví pruh s odpočtem. Pak od řeky ke **východní bráně** přijdou
tři vlny popelavých vlčat, uhlíkových kanců a nakonec vůdce smečky; jdou na tržiště a útočí na
každého hráče po cestě. Pruh ukazuje vlnu (např. 2/3), počet zbylých útočníků, zbývající čas a
**vlastní příspěvek** (podíl na boji a zda už odměna platí). Útočníci mají vlastní barvu jmenovky
se značkou ⚔, dávají běžné XP za zabití, ale **žádnou kořist**. Kdo útočníkům ubral životy nebo
léčil zranění, která hráči utrpěli od útočníků (léčení ran od běžných mobů se nepočítá), a má aspoň
2 % všech bodů, dostane po vítězství stejnou pevnou odměnu (XP,
SP, peníze a s určitou pravděpodobností předmět; čísla jsou v `content/events.yaml`); ukáže se
upozornění a řádek v Deníku. Když vlny nikdo neporazí do časového limitu, útočníci zmizí a odměna není. Druhá událost je **víkend
dvojnásobných XP** (sobota 0:00 až neděle 23:59 pražského času): u lišty zkušeností svítí odznak
`XP ×2` a zabití dává dvojnásobné XP (SP ani odměna z invaze se nezdvojují). Správce ho může
ručně zapnout, změnit (1–3, i desetiny) nebo potlačit. Protokol v9 jen rozšiřuje (S→C
`event_state`, `event_progress`, `event_reward`, `MobState.eventMob`), obsah formátu 10 dostal
nepovinnou část `events` (`content/events.yaml`), migrace `0010_m5_1_events`. Specifikace
v [docs/milestones/M5.1.md](docs/milestones/M5.1.md), rozhodnutí v
[ADR 0033](docs/adr/0033-events-lite.md), správa v [Události](#události-m51).

Hotový **M4.10** (pohodlí s kořistí, předměty na liště a správcovské menu; nápady uživatele,
hotovo, vydáno 22. 12. 2026 ve verzi 20261222.1937) **sbírá kořist automaticky**: postava sama sebere každou kořist, kterou
smí vzít (vlastní chráněnou nebo nechráněnou), do 3,5 m od sebe, stejnou databázovou transakcí
a účetní knihou jako ruční sebrání (nikam nechodí, nezvedá se ze sezení, nepřeruší boj). Vypnout
jde v Nastavení → Ovládání („Automaticky sbírat kořist“); `F`, klik i pravé tlačítko fungují dál.
Plný batoh: kořist zůstane ležet a v Deníku je jednou tichý řádek. **Kořist žije jen 15 s**
(dřív 2 minuty) a prvních **10 s** (dřív 30 s) patří tomu, kdo mobovi ubral nejvíc; posledních 5 s
bliká a slábne. **Je víc vidět**: světelný sloup v barvě vzácnosti (na kvalitě nízké vypnutý),
záře na zemi, pomalé pohupování a otáčení, větší popisek s množstvím; cizí chráněná kořist je
ztlumená a krátké popisky kořisti do 6 m svítí i bez `Alt`. **Předměty na liště akcí**: použitelný
předmět (lektvar, tonikum) jde přetáhnout z inventáře na lištu nebo dát tlačítkem „Na lištu“;
pozice ukazuje ikonu, počet v batohu (při nule šedne, ale zůstane) a společné čekání použití
(10 s); výbavu na lištu dát nejde. **Správcovské menu „Správa hry“** (jen role GM a admin, v herní
nabídce na `Esc` nebo klávesou `F10`) má karty Hráči (kdo je online v zóně s úrovní, oblastí,
rolí a umlčením; teleport k hráči, přivolání, umlčení, zrušení umlčení, vykopnutí s potvrzením,
dar předmětu), Oznámení, Události (spustit a zastavit invazi, násobek XP) a Údržba (jen admin:
ohlásit údržbu za N minut s důvodem, zrušit). Vše jde přes příkazy `gm_command` s kontrolou role
v databázi a záznamem v auditu; ban byl v M4.10 jen v CLI (ADR 0024), od M4.12 ho dají GM i admin
i ze hry (níže). **Protokol v10** (nová položka
lišty `item`, C→S `set_auto_loot`, stav kořisti `expiring`, GM příkazy `who`,
`maintenance_announce`, `maintenance_cancel` a S→C `gm_who`), **obsah formátu 11** (nová povinná
pole `balance.loot` a `balance.ui.loot_label_radius_m`), migrace `0011_m4_10_hotbar_items`, nastavení klienta verze 6 (společně s M4.9).
Specifikace v [docs/milestones/M4.10.md](docs/milestones/M4.10.md), rozhodnutí v
[ADR 0035](docs/adr/0035-auto-loot-short-drops.md) (automatické sbírání a 15s kořist),
[ADR 0036](docs/adr/0036-hotbar-items.md) (předměty na liště) a
[ADR 0037](docs/adr/0037-admin-menu.md) (správcovské menu).

### Pobřeží a přístavní město Kotvín (M6.3)

**M6.3** (vydání R1) prodlužuje svět na jih na **1024 × 1536 m**, pořád v jedné zóně. Od Mohyl vede
**Kupecká soutěska** k polím, řece Stříbrnici a k moři, u kterého stojí opevněné město **Kotvín**: hradby se třemi
branami, 85 domů, Kotevní náměstí s kašnou a obří kotvou, radnice, svatyně, hostinec, kovárna, nábřeží se třemi
moly, předměstí Zářečí a maják Vraní oko. Cestovní kámen Kotvína zná každá postava od začátku.
Domy a drobnosti staví klient bez nových souborů ([ADR 0053](docs/adr/0053-town-building-kit.md)), starý svět se
nemění ([ADR 0052](docs/adr/0052-zone-grows-south.md)). Ve městě žije třináct lidí se šesti obchody, je tu šest úkolů
(první je Dopis do Kotvína u rychtáře Matěje, od 4. úrovně), tabule zakázek v přístavu a v Kotvínských luzích (12–14)
54 tvorů. Staví na M6 a M6.1: protokol v11 (pozice do 2048 m), databáze beze změny. Kdo padne na jihu světa a nezná
bližší kámen, probudí se nově v Kotvíně. Co stojí mezi kamerou a postavou, se rozplyne: domy Kotvína i koruny stromů
v celém světě. Vydáno 23. 12. 2026 ve verzi 20261223.2200.
Specifikace a výsledky v [docs/milestones/M6.3.md](docs/milestones/M6.3.md), mapa v [docs/maps.md](docs/maps.md).

### Připomínky z hraní (M4.18)

**M4.18** (připomínky z hraní vydání 20261223.2200, vydáno 24. 12. 2026 ve verzi 20261224.0130; protokol v11 a obsah formátu 13 beze změny, bez migrace):

- **Co svítí, to pálí.** Žhavé praskliny v Popelavých pustinách a v Popelném kotli berou hráči 7 % životů za sekundu:
  proběhnout jednou stojí 3,5 %, stát v nich znamená do 14 sekund smrt. Nad postavou naskakují červená čísla, od nohou
  jiskří, okraj obrazovky zažhne a u vlastních efektů svítí plamen. Cesta po kliknutí prasklinu obejde, když to není daleko;
  s klávesami si hráč rozhoduje sám. Místní tvorové jsou proti žáru odolní. Kdo se v prasklině přihlásí nebo mu spadne
  spojení, tomu se nic nestane, dokud se nepohne, a nepálí ani toho, koho drží pavučina ([ADR 0070](docs/adr/0070-ground-that-hurts.md)).
- **Tvorů je 1 198 místo 645.** Mimo úžlabinu žijí v promíchaných skupinách po 6–8 a obsadili i prázdná místa, nejvíc
  v Kotvínských luzích. Cesty, osady a kameny zůstaly bezpečné.
- **Hon na vzácné zvíře** má jistý konec: lov obyčejné tvory na označeném území, sledovaný úkol počítá („7 z 16“)
  a nejpozději po posledním z nich zvíře přijde. Lovci v zóně dostanou oznámení a na mapách i kompasu svítí hvězda.
  Počet nezahodí restart ani cizí rána a Popelavý vládce přijde jen místo svého předáka
  ([ADR 0071](docs/adr/0071-rare-hunts.md)).
- **Útok (`E`) a sednutí (`V`) mají vlastní tlačítka vlevo od lišty** a lišta je jen na dovednosti a věci. Nové postavy mají
  na 1–5 dovednosti, na 7 nejlepší léčivý lektvar a na 8 nejlepší lektvar many, který zrovna nesou. Uložené lišty zůstávají
  ([ADR 0072](docs/adr/0072-basic-actions-default-bar.md)). Kdo měl z vydání 20261223.1845 útok bez klávesy, dostane `E`.
- **Obchod prodá cokoli najednou:** zaškrtnutím v rohu věci, `Ctrl`/`Cmd` + kliknutím nebo rychlým výběrem (haraburdí, suroviny,
  slabší výbava, lektvary a jídlo), i část stohu. Co potřebuje rozdělaný úkol, zůstane v batohu.
- **Sledované úkoly nikdy nezmizí:** kde jim okno nebo kámen vezme místo, zbude aspoň jeden řádek.
- **Atlas** má přehlednou legendu ve třech skupinách a pruh barev úrovní; špendlík už není. Ke Kamennému stolu vede cestička mezi dvěma
  vztyčenými kameny, přes Lipovku a Mlžnou vedou čtyři nové brody.

- **Drobnosti:** tráva už nemá kruhy, které se posouvaly s kamerou, denní zakázky počítají jen to, co jde opravdu vzít, a výběr postavy
  i úvodní stránka mají srovnaná tlačítka.

Specifikace a výsledky v [docs/milestones/M4.18.md](docs/milestones/M4.18.md).

### Pobřeží v celé šířce (M6.4)

**M6.4** (vydáno 24. 12. 2026 ve verzi 20261224.0700) dokončuje jih světa: na západ od Kotvína leží **Slaniska** (úrovně 14–16) se solnými pánvemi,
osadou Solničky a vrakem Bludice, na východ **Vraní útesy** (17–20) s osadou Podmajáčí, kruhem čedičových sloupů a Bouřným
turem, na kterého nestačí jeden. Rovnou zeď mezi starým krajem a pobřežím nahradily **Hraniční vrchy**: jednotlivé kopce, přes
které se dá na mnoha místech přejít, a vedle Kupecké soutěsky dvě nové cesty, **Olšový průlaz** z Olšin do Solniček a
**Popelný průsmyk** od Hlásky do Podmajáčí ([ADR 0080](docs/adr/0080-hills-instead-of-a-rim.md)).

- **Nové cestovní kameny:** Solničky, Podmajáčí, Vraní útesy a Rákosná jih u Zvěda Víta. Celkem jich je patnáct, v obou osadách je i bod oživení.
- **Lidé a úkoly:** Solařka Blažena, Stařešina Ambrož, Rybářka Zora a Poutnice Libuše, tři obchody, čtyři vedlejší úkoly
  (jeden pro skupinu) a čtyři zakázky na tabuli v přístavu. Ve Slaniskách, na útesech a na vrších žije 288 nových tvorů čtrnácti druhů.
- **Mosty, mola a palisády:** chodí se přesně po nakreslené mostovce až k zábradlí a nikdy za něj, palisáda tábora U Hlásky je zavřená
  po celé délce ([ADR 0081](docs/adr/0081-decks-as-drawn.md)).
- **Vyhlídka na Hřebeni** má nové místo nad Sedlem a ukazuje jezero, Sedlo a Černou Hlásku.

Specifikace a výsledky v [docs/milestones/M6.4.md](docs/milestones/M6.4.md), kraje v [bibli světa](docs/world/greenhollow-world.md) (kapitola 17).

### Truhly, viditelná zbroj a lidé na cestách (M6.5)

**M6.5** (vydáno 20261225.1100; protokol v11 a obsah formátu 13 beze změny, migrace `0018_m6_5_chests`):

- **Truhly:** v každé osadě je jeden správce a vedle něj truhla. Každá postava má vlastní a všechny postavy účtu jednu společnou, po 48 místech;
  zlaťáky leží jen ve společné a ukládat do ní jde od 5. úrovně. Otevře je klik na truhlu nebo záložka „Úschova“ (`4`) v rozhovoru. Každý přesun je jedna
  databázová transakce, která nic nevyrobí ani nezničí ([ADR 0083](docs/adr/0083-chests.md)).
- **Zbroj je vidět** na každé postavě, ve výběru postav i v okně Postava, zbraně a hole mají vlastní modely. Přilba jde skrýt okem v okně Postava
  nebo v Nastavení → Rozhraní, vybraný kus z batohu si postava v okně jen zkusí ([ADR 0084](docs/adr/0084-visible-armour.md)).
- **Lidé na cestách:** Květa s oslicí a obchodem, Bohouš s novým úkolem Dopis bez adresy, Vilém, Tonka a hlídka od Sedla chodí podle denní doby mezi osadami.
  Klik je zastaví, nejdéle na tři minuty, a mapa je ukazuje tam, kde právě jsou ([ADR 0085](docs/adr/0085-people-of-the-road-and-the-watch.md)). Přibylo devět strážných
  a lidé v osadách stojí u svých domů, ne na hromadě.
- **Hlasy:** všech 56 lidí pozdraví nahlas. Hudba se při tom ztlumí, „Hlasy“ mají vlastní posuvník a ztlumené se ani nestahují ([ADR 0086](docs/adr/0086-voices.md)).

Specifikace, výsledky a co zbývá před vydáním v [docs/milestones/M6.5.md](docs/milestones/M6.5.md).

### Souboje (R2)

**R2.1** (vydáno 20261225.2330; protokol v11 a obsah formátu 13 beze změny, migrace `0019_r2_hotbar_pages`):

- **Značky na zemi:** šest silných tvorů svůj velký útok předem ukáže jako kruh, výseč, pruh nebo prstenec. Kdo z něj včas odejde, nedostane nic; času je dost
  i se zpožděním 200 ms ([ADR 0088](docs/adr/0088-marks-on-the-ground.md)).
- **Přerušení:** sesílání se zlatým pruhem jde přerušit, se šedým ne. Dovednost, která to umí, se v tu chvíli na liště rozsvítí.
- **Dovednosti pro 10., 12. a 14. úroveň:** Strážce má Úder štítem, Rozmach a Pevný postoj, Mág Runu ticha, Runovou past a Runový štít. Na lištu přijdou samy.
- **Lišta má dvě stránky** po deseti místech: přepínač `1 | 2`, na počítači i podržený `Shift` (klávesa jde změnit).

**R2.2** (vydáno 20261226.0230; protokol v11 a obsah formátu 13 beze změny, bez migrace):

- **Popeláři:** tři tábory v pustině kolem Hlásky, šest druhů lidí ve dvojicích a jeden Popelmistr. Zvoník a Kouřnice mají sesílání, které jde přerušit. Poražený zahodí šátek a uteče.
- **Dovednosti pro 16., 18. a 20. úroveň:** Strážce má Zteč, Dorážku a Slib hlídky, Mág Řetězovou jiskru, Přeskok a Zpěv kamenů.
- **7. kapitola „Kdo přikládal“** pro úroveň 20: první tři úkoly, noví lidé Ignác a Blanka.

**R2.3 „Cizí oheň“** (vydáno 20261226.0730; protokol v11 a obsah formátu 13 beze změny, migrace `0020_r2_3_event_chain`):

- **Řetěz událostí v Popelavé pustině od 15. úrovně:** nad cestou začne stoupat kouř. Podle toho, jestli se ohně podaří uhasit, pokračuje událost po stopě Popelmistra, nebo obranou
  skladu u brány Tábora u Hlásky. Skončí „Tichou nocí“, „Dusnem“, nebo jen přestávkou. Začne sama, když je v pustině dvě minuty někdo s dost vysokou úrovní, a může běžet i vedle nájezdu
  na Lipovec ([ADR 0089](docs/adr/0089-event-chains.md)).
- **Dá se zahrát sám:** tvorů přibývá podle toho, kolik hráčů je na místě. Jeden uhašený oheň stačí na celou odměnu a i prohraný krok zaplatí 40 %.
- **Oheň** se hasí klávesou `F`, kliknutím nebo ťuknutím. Krok ukazuje pruh pod kompasem, minimapa, atlas i kompas.
- **Ignác má tabuli** se dvěma zakázkami. Ta na „Cizí oheň“ zkrátí čekání na další událost a dává tyrkysové uhlíky.

**R2.4 „Vrchol Hlásky“** (vydáno 20261226.1030; protokol v11 a obsah formátu 13 beze změny, bez migrace):

- **Oblouk vedle Ignáce vede na vrchol Černé Hlásky**, zpátky druhý oblouk nahoře ([ADR 0091](docs/adr/0091-portals.md)). Otevře ho úkol „Poslední uhlík“ a zůstane otevřený.
- **Strážce, který zůstal:** každý má svého, ostatní ho nevidí ani nezraní, bojující postavu ale léčit mohou ([ADR 0090](docs/adr/0090-private-fights.md)). Tři fáze, útoky ohlášené na zemi, sesílání, které jde
  přerušit, a poslední výdech s jediným bezpečným místem. Prohra nic nestojí a zkusit to jde hned znovu. Povolání Strážce si má vzít pět léčivých lektvarů.
- **Konec 7. kapitoly:** úkoly „Tři věci po Eliášovi“ a „Poslední uhlík“, potom denní zakázka na strážce a sedm lidí s novými slovy.
- **Výstroj posledního strážce:** pět kusů pro úroveň 20 z odměny a z výměny tyrkysových uhlíků, nikdy z obchodu ani z tvorů. Kdo jich nosí víc, má bonus, a celá sada září
  ([ADR 0092](docs/adr/0092-gear-sets.md)).

Specifikace a měření v [docs/milestones/R2.md](docs/milestones/R2.md), pravidla v [events.md](docs/modules/events.md#řetěz-r23) a [encounters.md](docs/modules/encounters.md), provoz v části [Události](#události-m51).

### Ovládání prsty (M6.7)

**M6.7** (vydáno 20261225.2030; jen klient, protokol v11, obsah formátu 13, žádná migrace): na iPadu jde hrát bez klávesnice a myši. Na počítači se nic nemění.

- **Jedno pravidlo:** ťuknutí věc udělá, podržení (0,4 s) o ní řekne, podržení s tažením ji přenese ([ADR 0087](docs/adr/0087-touch-tap-hold-carry.md)).
- **Chůze:** ťuknutí na zem, nebo páčka, která se objeví pod palcem vlevo dole: malé vychýlení je chůze, větší běh.
- **Kamera:** tažení dvěma prsty. Dokud levá ruka drží páčku, stačí jeden prst. Roztažení prstů ji přiblíží, sevření oddálí.
- **Pod pravým palcem** jsou kulatá tlačítka Útok a Další cíl a tři dovednosti (podržením se vymění za jiné), vedle nich se podle potřeby ukáže Vzít (Promluvit, Použít, Číst). Vlevo dole je sezení, běh a podle potřeby Stát.
- **Stránka:** hra uhne softwarové klávesnici, obrazovka při hraní nezhasne, a když tablet vezme stránce obraz, hra to řekne a obnoví ho.
- **Texty** v prvních krocích, v nápovědách i v Nastavení mluví o prstech. Přehled gest je v Nastavení → Ovládání, „Prsty“.

Pravidla v [client-touch.md](docs/modules/client-touch.md), specifikace v [docs/milestones/M6.7.md](docs/milestones/M6.7.md), zkušební nástroje v [docs/touch-tools.md](docs/touch-tools.md).

### Hra na telefonu

Vydaná 31. 12. 2026 ve verzi 20261231.2100 (jen klient a texty: protokol, databáze ani server se kvůli ní nemění). Tablet a počítač hrají beze změny, jen iPad držený ve světě na výšku teď také požádá o otočení.

- **Naležato a s výhledem:** střed stránky je volný, vlevo dole páčka, vpravo dole kruhy, celá lišta za jedním tlačítkem ([ADR 0105](docs/adr/0105-a-phone-has-its-own-layout.md)). Okna jsou listy přes celou stránku.
- **Uvítání** jednou řekne, že se hra nejlíp hraje na počítači nebo iPadu, a pošle tam odkaz.
- **Návrat po zamčení** telefonu hned hledá spojení.

Pravidla, rozměry a meze v [client-phone.md](docs/modules/client-phone.md).

### Průchozí starý svět, mapy a rozhovory (M4.17)

**M4.17** (připomínky z hraní vydání 20261223.1230, vydáno 23. 12. 2026 ve verzi 20261223.2200 spolu s M6.3):

- **Starý svět je průchozí tam, kde tak vypadá.** Zemi zavírá jen voda, skála nebo věc, která na ní stojí; přibylo
  asi 72 000 m² volné země. Lesy jsou řidší, hlavně kde žijí tvorové, a v Šerém hvozdu a Černých olšinách je líp
  vidět ve stínu i v noci; mimo ně tam stojí skupiny stromů s kapradím. Na Orlí římsu vede i vyšlapaná cestička ze severu,
  v Popelném kotli se dá chodit po celém dně mezi sítí žhavých puklin.
- **Voda** jezera a řek leží rovně až ke břehu. K soše jelena vede přes Lesklé jezero **Kamenná lávka** z plochých
  kamenů mezi sloupky s červenou stuhou, stejné kameny leží i na Olšovém brodu a na brodu v úžlabině. Řeky tečou i pod mosty.
- **Tábor v olšinách** s cestovním kamenem **Olšiny**, místem oživení a Kramářkou Salomenou: kámen má teď každý kraj.
- **Mapy:** klik do minimapy otevře atlas, kliknutí v atlasu už postavu neposílá (chodí se jen ve světě; výjimkou je
  super režim). Probuzený cestovní kámen odkryje na atlasu celý svůj kraj. GM a admin se kliknutím na kterýkoli kámen
  hned přesunou; vše se zapisuje do auditu.
- **Rozhovor** má skupiny Příběh, Vedlejší úkoly, Zakázky dne, Obchod a Zeptat se. Po odevzdání vedlejšího úkolu nebo
  zakázky se vrátíš na seznam postavy.

Specifikace a výsledky v [docs/milestones/M4.17.md](docs/milestones/M4.17.md), rozhodnutí v ADR
[0060](docs/adr/0060-walkable-old-land.md), [0061](docs/adr/0061-maps-for-looking.md),
[0062](docs/adr/0062-staff-travel.md) a [0063](docs/adr/0063-start-zone-world-ids.md).

### Větší svět (M6.2)

Hotový **M6.2** (vydáno 22. 12. 2026 ve verzi 20261222.1937) zvětšuje zónu `zone.greenhollow` z 256 × 256 m na **1024 × 1024 m**
(„Lipovské pomezí“, jedna otevřená zóna bez přechodů). Stará úžlabina s Lipovcem zůstává na místě
(0–256 m, uložené pozice postav platí bez migrace) a ven z ní vedou tři průsmyky: **Lipová brána**
na východ, **Lesní průsek** a **Potoční soutěska** na jih. Kolem je devět nových krajů:
Jelení paseky a Vřesové návrší (úrovně 5–8), Lesklé jezero s osadou Rákosná a Mlžná blata (8–11),
Šerý hvozd s Obří jedlí (10–14), Černé olšiny (11–14), Hřbetní skály se Stanovištěm Sedlo
a vodopádem Bílá stužka (12–16), Údolí mohyl s Kamenným kruhem a Velkým obloukem (13–16)
a Popelavá pustina s Táborem u Hlásky, Černou Hláskou a Popelným kotlem (16–20). Cesty, řeky,
mosty, brody a povalové chodníky je spojují; terén má výšky (kopce, hřbety, masivy se sněhem,
kráter), server dál počítá pohyb ve 2D (příliš strmá místa jsou neprůchozí).

- **Cestovní kameny:** devět kamenů (Lipovec je známý od začátku). Kámen se probudí, když k němu
  živá postava dojde na 8 m (oznámení „Objev“, řádek v Deníku, záře). Postava, která stojí do 5 m
  od probuzeného kamene, nesedí a není v boji, může cestovat k jinému probuzenému kameni:
  panel cestovního kamene vpravo pod minimapou nebo klik na kámen v atlasu, 4 s sesílání (pohyb,
  útok, dovednost nebo zásah ho přeruší), pak přenos do 2–4 m od cíle a 60 s nabíjení. Cesta je
  zdarma. Objevy se ukládají (tabulka `character_discovery`), nabíjení ne.
- **Objevy:** šest skrytých míst dá jednorázově zkušenosti, dvě vyhlídky při prvním příchodu
  oddálí kameru a ukážou kraj.
- **Oživení:** mrtvá postava se vrátí k nejbližšímu bodu oživení, jehož kámen zná (Lipovec,
  Rákosná, Sedlo, Tábor u Hlásky), ne vždy do Lipovce.
- **Atlas světa** na `M` nahrazuje mapu zóny: ručně malovaná mapa ve zlatém rámu (akvarelové
  barvy krajů, stínovaný reliéf, vrstevnice, lesy, voda, cesty, budovy), názvy krajů s doporučenými
  úrovněmi v barvě obtížnosti, osady, pamětihodnosti, kameny, body oživení, prozkoumaná místa
  (neprozkoumané je čistý papír); tažení posouvá, kolečko přibližuje. Minimapa ořezává
  stejný obraz a ukazuje kameny.
- **Vykreslování:** výškový terén s horským věncem, jezero, řeky a vodopády, vegetace s větrem,
  denní cyklus podle hodin, mlha podle výšky, mraky, počasí a nálady krajů, post-processing
  (na nízké kvalitě vypnuté) a režim fotografie `?debug=photo&view=…` pro srovnávací snímky.
  Tři kola ladění vzhledu (§18.3–18.5): skalní reliéf a jedna paleta skal se svislými puklinami,
  méně oparu s doplňkovým gradem, jeden styl stromů od kamery po obzor, voda odrážející oblohu
  denního cyklu, pestřejší Lipovec a zvlněné hranice krajů.
- **Opravy z revize (§18.7):** skalní reliéf mění jen neprůchozí zemi (průchozí buňky mají přesně
  výšku pole, postavy už nestojí na skalní stěně), poloměr „u kamene“ jde z `balance.world`, po
  selhaném načtení objevů se sken pozastaví (žádné XP za objev podruhé) a autosave načtení opakuje.

Protokol je v10 společně s M4.10 (M6.2 přidává jen nové zprávy), obsah má formát 11, databáze migraci `0012_m6_2_discovery`,
nastavení klienta se nemění. Specifikace v [docs/milestones/M6.2.md](docs/milestones/M6.2.md),
bible světa v [docs/world/greenhollow-world.md](docs/world/greenhollow-world.md), rozhodnutí
v ADR [0038](docs/adr/0038-world-scale-coordinates.md), [0039](docs/adr/0039-terrain-height-model.md),
[0040](docs/adr/0040-waystones-discovery.md) a [0041](docs/adr/0041-render-pipeline-atmosphere.md).

Dávka **M4.11** (přání hráče po vyzkoušení M4.9 a M4.10) **upravuje HUD**: životy
a mana jsou **vodorovné pruhy** nad lištou akcí (zrcadlově, oba ubývají k medailonu s úrovní
uprostřed, čísla uvnitř, bronzový rám s runami; při málo životech pruh pulzuje, se sníženým
pohybem jen svítí). Vpravo od lišty je blok **tlačítek oken** – Inventář (zvýrazněný), Postava,
Dovednosti a Mapa; popisek ukazuje přiřazenou klávesu a stisknuté tlačítko odpovídá otevřenému
oknu. Tlačítko **Herní nabídka** je **vlevo nahoře** se stavovým panelem pod sebou, **minimapa** je
v pravém horním rohu. **Stavový panel** (Připojeno, jméno a úroveň postavy, oblast, hráči) jde vypnout
v Nastavení → Rozhraní („Zobrazovat stavový panel“); vypnutý pořád hlásí změny připojení čtečce
obrazovky a tlačítko nabídky pak ukáže tečku, když hra není připojená. **Nastavení má záložky**
v levém sloupci (Grafika, Zvuk, Rozhraní, Ovládání, Kamera; šipky, Home a End, poslední záložka
se pamatuje do obnovení stránky, v úzkém okně je to vodorovný pás) a **samostatné okno Ovládání
zmizelo** z úvodní i herní nabídky: přemapování kláves, „vždy běžet“, útok kliknutím,
automatické sbírání i spuštění průvodce jsou v záložce Ovládání. **Postavu jde smazat**:
ve výběru postavy tlačítko s košem u vybrané postavy („Smazat postavu …“, nebo klávesa `Delete`
na vybrané postavě) otevře
potvrzení, kam hráč napíše přesné jméno postavy; „Smazat natrvalo“ se povolí až po shodě.
Smazaná postava zmizí ze seznamu, uvolní místo pro novou (limit tří počítá jen živé postavy)
i své jméno; obnovit ji nejde. Postavu, která je právě ve světě (i během odpojení v boji nebo
čekání na obnovení spojení), smazat nejde („Postava je právě ve světě…“). Předměty, účetní kniha
a audit zůstávají v databázi (měkké smazání, `character.deleted_at`). HTTP `DELETE
/api/characters/:id` (Bearer, ověřený e-mail, limit 10 za 10 min na účet), **protokol zůstává
v10**, obsah formátu 11, nastavení klienta verze 6 (nové pole `interface.showStatus`), migrace
`0013_m4_11_character_delete`. Specifikace v [docs/milestones/M4.11.md](docs/milestones/M4.11.md),
rozhodnutí v [ADR 0042](docs/adr/0042-character-deletion.md) (mazání postav)
a [ADR 0043](docs/adr/0043-hud-layout-settings-tabs.md) (rozložení HUD a záložky nastavení).

Hotový **M4.12** („Správa hry“ 2; připomínky uživatele k oknu z M4.10, hotovo, vydáno 22. 12. 2026 ve verzi 20261222.1937
spolu s M4.9, M4.10, M4.11 a M6.2) **zvětšuje okno** (asi 1502 × 939 px na 1920 × 1080, větší písmo, pevná
výška, roluje jen obsah záložky, bez dvou řádků nápovědy v zápatí) a **sjednocuje tlačítka
a formuláře** (jedna výška, varianty hlavní / běžné / nebezpečné, popisek nad polem a tlačítko na
stejném řádku; Oznámení, násobek XP, „Ukončit invazi“ v nadpisu Invaze, Údržba ve dvou sloupcích
s tlačítky vpravo). **Záložka Hlášení chyb** ukazuje hlášení hráčů (nejnovější první, filtr
nová / přečtená / vyřešená / všechna s počty, stránkování, detail s popisem, kategorií, postavou,
zónou a pozicí, verzemi, prohlížečem a zachycenými chybami klienta) a stav jde změnit tlačítky;
odznak na záložce = počet nových; bez e-mailů a IP, účet jen prvními 8 znaky id. **Na záložce
Hráči** má každý řádek akce na jednom řádku zarovnané vpravo („Sankce…“, přesun, přivolání,
„Dát předmět…“ vždy poslední); „Sankce…“ nabídne umlčení s předvolbami (15 min, 1 h, 1 den, 7 dní
nebo vlastní), zrušení umlčení, odpojení a **zákaz hry (ban)** na dny nebo natrvalo s povinným
důvodem, shrnutím „do kdy“ a potvrzením (natrvalo navíc zaškrtnutím); pole „Hráč podle
jména“ najde i postavu mimo hru (role, zákaz, umlčení, posledních 10 sankcí) a umlčí, odbanuje
nebo zabanuje ji. **Ban a unban smějí GM i admin, vždy jen na účet s nižší rolí** (GM hráče,
admin hráče a GM, admina nikdo, nikdy vlastní účet), role se čte z databáze u každého příkazu
a audit se zapíše před účinkem; zabanovaný účet se hned odpojí (4008) a nepřihlásí. Nové GM
příkazy `ban`, `unban`, `player_lookup`, `bug_reports_list`, `bug_report_show`,
`bug_report_mark`, `announce_history`, `maintenance_history`, S→C `gm_player`, `gm_bug_reports`,
`gm_bug_report`, `gm_announcements`, `gm_maintenance_history` (protokol v10 jen
rozšířený), předvolby délek v `content/moderation.yaml`, bez migrace. Kolo 2 úprav přidalo
**historii**: pod oznámením „Poslední oznámení“ (kdo, kdy, text) a pod formulářem údržby „Poslední
údržby“ (začátek, důvod, stav, kdo ohlásil), rychlou volbu 5 / 10 / 30 min / 1 h a jednotku
„min“; dialogy se opouštějí tlačítkem „Zpět“, potvrzení každé sankce (umlčení, odpojení, zákaz)
je červené, výsledek příkazu v hlavičce zmizí po pár sekundách nebo při přepnutí záložky, sankce
na kartě hráče jsou přehledná tabulka s celými daty a řádek s vyšší nebo stejnou rolí ukazuje
„Chráněno rolí“ (nové GM příkazy `announce_history`, `maintenance_history`, S→C
`gm_announcements`, `gm_maintenance_history`, pořád protokol v10). Kolo 3 úprav (jen klient)
dalo akcím řádku **pevné sloupce** (každé tlačítko je ve všech řádcích na stejném místě,
nedostupné je vypnuté s vysvětlením), odlišilo závažnost (umlčení a odpojení jantarově, červený je
jen zákaz hry), nahradilo ovládací prvky prohlížeče vlastními (výběr, zaškrtnutí, číselná pole,
seznam předmětů s ikonou a vzácností), dialogy ukazují cíl (role, ve hře, platný zákaz a umlčení)
a co ještě chybí k potvrzení, tlačítka sledují stav (Ohlásit údržbu, Spustit, Vypnout ruční
násobek), umlčený hráč jde odmlčet přímo ze sloupce Stav a po označení hlášení se otevře další
nové. Kolo 4 (jen klient) drží fokus klávesnice i po překreslení seznamů (šipky v hlášeních),
po obnovení spojení znovu načte otevřený panel a doplnilo přístupnost karet. Specifikace
v [docs/milestones/M4.12.md](docs/milestones/M4.12.md), rozhodnutí v
[ADR 0045](docs/adr/0045-admin-tools-ban-bug-inbox.md).

Dávka **M4.13** (připomínky uživatele po hraní za mága úrovně 4, vydáno 23. 12. 2026 ve verzi 20261223.0505) opravuje boj
se zvěří: **zraněný tvor se už nevyléčí naráz**. Lekne se nejvýš jednou za boj, odběhne 8 m a vrátí
se; když boj opustíš, jde domů zraněný a zdraví se mu vrací pomalu (po 8 s bez zásahu 5 % za
sekundu). Vzácní tvorové, elity a útočníci invaze se za hranicí svého území dál vyléčí naplno, stejně
jako tvor aspoň o tři úrovně silnější, na kterého střílíš z místa, kam nedojde.
**Ve světě je 565 tvorů místo 325**: kolem Lipovce a podél cest žijí skokani, selata, srnky, lišky
a srnci, kteří sami neútočí. Řada **životů a many** vede přes celou lištu i tlačítka oken, **chat** je
dvakrát vyšší (na velké obrazovce i širší; velikost je pevná), **panel cestovního kamene** je širší,
má vystředěné tlačítko mapy a nad kamenem je **jmenovka** s jeho názvem. Správce při předávání
předmětu vybírá z **kategorií** a hledá i bez diakritiky. Specifikace
v [docs/milestones/M4.13.md](docs/milestones/M4.13.md), rozhodnutí
v [ADR 0046](docs/adr/0046-wounded-mobs.md).

Dávka **M4.14** (připomínky uživatele po hraní vydání 20261222.1937, vydáno 23. 12. 2026 ve verzi 20261223.0505)
**spojuje Inventář a Postavu do jednoho okna „Postava“**: vlevo vlastnosti, uprostřed živá postava
mezi místy výbavy, vpravo batoh. Předmět jde nasadit přetažením na postavu, dvojklikem nebo pravým
tlačítkem; při najetí ukážou vlastnosti ▲/▼, co se změní, a předmět, který postava nosit nemůže,
je červený se zámkem a řekne proč. Okno není překryv: svět běží, chodit a bojovat jde i s ním,
použitelný předmět jde přetáhnout rovnou na lištu akcí. Obraz se přitom
posune, aby vlastní postava stála vedle okna nebo nad ním. Otevírá ho `C` (postava) i `I` (batoh),
stejná klávesa ho zavře, tlačítka oken jsou proto tři. **Lobby má dvě přehledné obrazovky**: výběr
postavy (karty vlevo, postava na runové plošině, pod ní „Vstoupit do světa“) a založení (**1 Povolání**
vlevo, **2 Vzhled** vpravo, **3 Jméno postavy** pod postavou; zpět tlačítkem nebo `Esc`). **Kamera se
naklání 10–90°**: u nízkého pohledu kopce a budovy kameru plynule zvednou nebo přitáhnou, úplně
shora se obraz otáčí podle natočení. **`M` mapu i zavře** a tlačítko „Zapomenout prozkoumaná
místa“ z mapy zmizelo (prozkoumaná místa zůstávají). Mění se jen klient a texty: protokol v10,
databáze i nastavení klienta (v6) zůstávají a obsah (formát 12 z M4.13) nové pole nedostal. Specifikace
v [docs/milestones/M4.14.md](docs/milestones/M4.14.md), rozhodnutí
v [ADR 0047](docs/adr/0047-character-window-camera-tilt.md).

Dávka **M4.15** (připomínky uživatele po hraní v Safari, vydáno 23. 12. 2026 ve verzi 20261223.0505): **zvuk** hraje
i v Safari a vrátí se po uspání nebo přepnutí karty; vlevo nahoře vedle Herní nabídky je tlačítko
zvuku (vypnutý / čeká na kliknutí / hraje). **Načítací obrazovka** se skutečným průběhem stojí až do
prvního úplného snímku, na střední a vysoké kvalitě se už neukazuje nic rozestavěného; při cestě
a oživení na chvíli zakryje svět závoj. **Kliknutí daleko**: na zem jde
kliknout kamkoli, kam vede cesta, postava dojde bez zastávek a cíl drží vlaječka (na zemi, na minimapě
i v atlasu). Atlas se otevře vždy na
postavě (chůzi kliknutím do map zrušil M4.17). **Super režim** ve „Správě hry“ (a `/gm super`) má tři vypínače pro GM a admina: rychlejší
pohyb, nekonečné zdraví a manu, moby na jednu ránu; vše se zapisuje do auditu a končí odchodem ze
světa nebo ztrátou role. „Správa hry“ a „Zpětná vazba“ se zavírají zpět do herní nabídky, okno
**Nastavení** je skoro dvakrát větší a předměty a dovednosti mají **malované ikony** (84 obrázků).
Specifikace v [docs/milestones/M4.15.md](docs/milestones/M4.15.md), rozhodnutí
v [ADR 0048](docs/adr/0048-long-walks.md).

### Lidé a obchod (M6)

Hotovo, vydáno 23. 12. 2026 ve verzi 20261223.0830: v osadách a u cestovních kamenů stojí dvacet lidí, osmnáct z nich
obchoduje. Rozhovor vede server, každý nákup, prodej i zpětný odkup je jedna databázová transakce
s účetní knihou a projde právě jednou. Přibylo 63 předmětů, hlavně řemeslná výbava pro úrovně 6, 10, 14
a 18.

Každý z lidí má vlastní oblečení, pracoviště, lucernu a malovaný portrét, za příchozím se otočí a na
minimapě i v atlasu ho ukazuje znak role. Rozhovor otevře levé i pravé tlačítko nebo `F` (vlastní kořist
poblíž má přednost), postava si k němu dojde a `Enter` pokračuje rovnou do obchodu. Obchod má vedle sebe
zboží, kupní list s porovnáním proti nošené výbavě a batoh; umí „Koupit a nasadit“, prodat cokoli najednou ze soupisu
najednou a prodané vzít zpět. Panel cestovního kamene se po dobu rozhovoru schová. Ovládání oken:
[docs/modules/client-npc.md](docs/modules/client-npc.md). Protokol je v11, obsah formátu 13, databáze má migraci `0014_m6_shop`. Specifikace
v [docs/milestones/M6.md](docs/milestones/M6.md), rozhodnutí v [ADR 0049](docs/adr/0049-npcs-dialogue.md)
a [ADR 0050](docs/adr/0050-shop-economy.md).

Přejímka je zelená až na jeden bod: s 300 boty, z nichž pětina obchoduje, je p99 ticku většinou 30–42 ms
(jednou 99 ms na vytíženém stroji) místo cíle pod 30 ms; bez obchodování je to 29–34 ms. Zdržují cesty k obchodníkům, ne samotné obchody. Hra v opravdovém
Safari ještě nebyla vyzkoušená.

### Úkoly (M6.1)

Hotovo, vydáno 23. 12. 2026 ve verzi 20261223.1230: příběh od tržiště v Lipovci po dno Popelného kotle (24 hlavních úkolů v šesti
kapitolách, úrovně 1–19), 40 vedlejších úkolů a 25 denních zakázek na pěti tabulích, dohromady od 19 lidí.
Předměty, zlaťáky i zkušenosti z odevzdání přijdou právě jednou, i když hráč zavře stránku uprostřed nebo
server spadne.

- **Kde začít:** nad hlavou člověka, který tě potřebuje, visí lipový list. Zlatý je příběh, světlý vedlejší
  úkol, tyrkysový květ zakázka dne, list v paprscích znamená „tady odevzdáš“. Stejné značky má minimapa i atlas.
- **Rozhovor** (`F`, levé i pravé tlačítko) ukáže úkoly mezi řádky, nabídku s odměnou a tlačítko „Přijmout
  úkol“. Při odevzdání si u některých úkolů vybereš jednu věc; hra ti rovnou řekne, o kolik je lepší než to,
  co máš na sobě. Plný batoh odměnu odmítne, počká na tebe.
- **Kam jít:** pod minimapou visí až sedm sledovaných úkolů se šipkou a vzdáleností, první z nich ukazuje
  i kompas a okraj minimapy. Klik na úkol ho dá na první místo a otevře ho v okně, pravé tlačítko ho přestane sledovat.
- **Okno Úkoly** (`J`): větvička kapitol, záložky Příběh, Vedlejší, Zakázky a Splněné, mapka s cílem
  a „Ukázat na mapě“ (atlas cíl jen ukáže, dojít se musí ve světě). Úkol jde i zahodit.
- **Předměty ve světě** (byliny, runy, lucerny, zvon…) se při úkolu rozzáří; použiješ je `F` nebo kliknutím,
  trvá to dvě vteřiny a pohyb nebo zásah to přeruší.
- **Zakázky** se mění každý den ve 4:00, přijmout jich jde nejvýš pět denně.

Protokol zůstává v11, obsah formátu 13, databáze má migraci `0015_m6_1_quests`. Specifikace
v [docs/milestones/M6.1.md](docs/milestones/M6.1.md), rozhodnutí v [ADR 0051](docs/adr/0051-quests.md), klient
v [client-quests.md](docs/modules/client-quests.md), příběh a jak přidat úkol v [bibli světa](docs/world/greenhollow-world.md).

### Připomínky z hraní (M4.16)

Vydáno 23. 12. 2026 ve verzi 20261223.1845 (protokol v11 a obsah formátu 13 beze změny, migrace
`0016_m4_16_account_settings`):

- **Klávesy:** postava běží sama, `R` přepíná na chůzi. `F` nebo mezerník promluví, sebere, použije předmět úkolu
  a pokračuje v rozhovoru, útočí se klávesou `E` nebo kliknutím. Změněné klávesy zůstanou, jak
  si je hráč nastavil, a chat jednou řekne, co je kde místo dřívější klávesy; „Původní klávesy“ v Nastavení →
  Ovládání vrátí starou sadu. Na Macu postava neběží dál, když
  se klávesa pustí při drženém `Cmd` ([ADR 0055](docs/adr/0055-default-keys-running.md)).
- **Nastavení v účtu:** ovládání, kamera, zobrazení, chat, průvodce a prozkoumaná mapa jdou za hráčem do
  jiného prohlížeče i do aplikace, od 20261224.1900 i hlasitosti, velikost rozhraní a monitor výkonu; v zařízení zůstává
  kvalita grafiky a celá obrazovka
  ([ADR 0056](docs/adr/0056-account-settings.md)).
- **Boj:** dovednost na vzdáleného tvora postavu dovede na dosah a použije se. `Tab` vybere nejdřív toho, kdo na tebe
  útočí, pak nejbližšího tvora v obraze.
- **Lišta akcí:** dovednosti a předměty jde přetahovat mezi pozicemi, z knihy, z batohu i ven z lišty, také v Safari.
- **Nastavení → Grafika:** „Celá obrazovka“ a „Monitor výkonu“ (snímky, vykreslování, odezva, kdo je okolo, správci
  i tik serveru; „Zkopírovat měření“ a příloha k hlášení chyby).
- **Obchod:** `Esc` i křížek zavřou obchod i rozhovor. **Popelavý nájezd** odměňuje podle úrovně postavy.

Specifikace v [docs/milestones/M4.16.md](docs/milestones/M4.16.md).

### Ovládání

| Vstup                                      | Akce                                                                                                                                                                                                                                        |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `W`/`A`/`S`/`D` (podržet)                  | pohyb vzhledem ke kameře: dopředu, úkrok doleva, dozadu, úkrok doprava (M4.6); zruší chůzi klikem i auto-útok, puštění kláves zastaví                                                                                                       |
| levé tlačítko na zem                       | chůze na místo (zruší auto-útok)                                                                                                                                                                                                            |
| levé tlačítko na tvora                     | výběr a hned auto-útok, postava dojde na dosah (M4.8; v Nastavení → Ovládání jde přepnout na útok až druhým kliknutím na vybraného tvora)                                                                                                   |
| levé tlačítko na hráče                     | výběr cíle (rámeček cíle s úrovní, životy, obtížností a cílem cíle); na hráče se neútočí                                                                                                                                                    |
| levé tlačítko na kořist či její popisek    | sebrat, postava k ní dojde (M5); cizí chráněná kořist se kliknout nedá, klik projde na zem za ní                                                                                                                                            |
| pravé tlačítko na postavu, tvora či kořist | interakce: kořist na zemi (i její popisek) sebere, postava k ní dojde (M5); s postavou NPC začne rozhovor (M6, stejně jako levé); hráče či tvora jen vybere bez útoku (M4.8)                                                                |
| `E`                                        | útok na vybraného tvora, stejně jako první tlačítko vlevo od lišty (M4.18)                                                                                                                                                                  |
| `Tab`                                      | vybrat tvora (M4.16): nejdřív toho, kdo útočí na mě, pak nejbližšího v obraze před kamerou; další stisk jde na dalšího, po chvíli začne znovu                                                                                               |
| `T`                                        | vybrat nejbližšího tvora, který útočí na mou postavu (M7)                                                                                                                                                                                   |
| `/assist Jméno`                            | vybrat cíl jiného hráče v okolí (M7)                                                                                                                                                                                                        |
| `F`, mezerník                              | promluvit s člověkem, sebrat nejbližší kořist (do 12 m, postava k ní dojde), použít předmět úkolu, uhasit oheň události (R2.3), projít obloukem nebo zavolat strážce u ohniště (R2.4); v rozhovoru odpovědět jako `Enter` (M4.16, dřív `G`) |
| `V`, `/sednout`, `/vstat`                  | sednout si / vstát, i druhým tlačítkem vlevo od lišty (M4.18): mimo boj trojnásobná regenerace životů a many; vsedě nejde chodit, nejdřív vstaň; útok na dosah i zásah postavu zvednou                                                      |
| `1`–`9`, `0`, lišta akcí dole uprostřed    | 10 nastavitelných pozic lišty: výchozí 1–5 dovednosti třídy, 7 nejlepší léčivý lektvar, 8 nejlepší lektvar many (M4.18); útok a sednutí mají tlačítka vlevo od ní; ukládá se na serveru                                                     |
| přetažení z knihy na lištu                 | dá dovednost na pozici lišty (M7); pravé tlačítko na pozici ji vyprázdní                                                                                                                                                                    |
| `R`                                        | přepnout běh a chůzi; postava od M4.16 běží sama (9 m/s, v boji a 4 s po posledním úderu jen chůze), i s WASD                                                                                                                               |
| `M`                                        | atlas světa (M6.2): tažení posouvá, kolečko a `+`/`−` přibližují, `Home` najde postavu; levé vybere kámen a ukáže jména (M4.17); klik do minimapy ho otevře také; `M` nebo `Esc` ho zase zavře (M4.14)                                      |
| u probuzeného cestovního kamene            | panel „Cestovní kámen“ vpravo pod minimapou: klik na cíl (nebo na kámen v atlasu) spustí 4 s cestu; pohyb, útok nebo zásah ji přeruší (M6.2)                                                                                                |
| truhla vedle správce, nebo `4` v rozhovoru | otevře vlastní a společnou truhlu (M6.5): klik, tažení nebo dvojklik přenáší věci mezi ní a batohem, ve společné leží i zlaťáky                                                                                                             |
| `Num +` / `Num −`                          | přiblížení a oddálení minimapy                                                                                                                                                                                                              |
| `Esc`                                      | zavře horní překryv nebo mapu, pak obchod a rozhovor, okno Úkoly, knihu dovedností, okno Postava, výběr cíle, jinak otevře herní nabídku                                                                                                    |
| tlačítko „Probudit se“                     | po smrti se postava probudí s plnými životy v nejbližší osadě, jejíž kámen zná                                                                                                                                                              |
| `C`                                        | okno Postava (M4.14): vlastnosti, živá postava mezi místy výbavy a batoh; stejná klávesa ho zavře, svět běží dál                                                                                                                            |
| `K`                                        | kniha dovedností třídy: úroveň, mana, přebíjení, sesílání, dosah a popis; zamčené dovednosti jsou ztlumené (M7)                                                                                                                             |
| `J`                                        | okno Úkoly (M6.1): příběh, vedlejší úkoly, zakázky dne a splněné; stejná klávesa ho zavře                                                                                                                                                   |
| `I`                                        | totéž okno, část Batoh: předmět na postavu přetáhni, dvojklik nebo pravé tlačítko ho nasadí, sundá nebo použije, nápověda s porovnáním (M5, M4.14)                                                                                          |
| `Alt` (podržet)                            | popisky veškeré kořisti kolem (M5); kliknutí na popisek kořist sebere                                                                                                                                                                       |
| `X`                                        | zastavení (do M4.6 na `S`; uložené výchozí klávesy se samy převedou)                                                                                                                                                                        |
| `Enter`                                    | psaní do chatu (`Enter` odešle, `Esc` zavře; při psaní herní klávesy mlčí)                                                                                                                                                                  |
| `/`                                        | psaní do chatu s příkazem (`/w`, `/r`, `/z`, `/o`, `/sednout`, `/vstat`, `/assist`, `/help`, správce `/gm`)                                                                                                                                 |
| `/gm event start\|stop\|xp …`              | jen správce (M5.1): `/gm event start gate_drill` spustí invazi (od R2.3 i řetěz), `/gm event stop [id]` ji ukončí bez odměn, `/gm event xp 2` / `off` násobek XP                                                                            |
| `H`                                        | skrýt / ukázat chat (M4.8.1, také šipka v hlavičce chatu); skrytý chat je záložka s počtem nových zpráv, `Enter` ho dočasně otevře                                                                                                          |
| `←`/`→`, tažení pravým                     | otáčení kamery dokola (360°); při chůzi dopředu klávesami se kamera sama natáčí za postavu (vypnout: Nastavení → Kamera)                                                                                                                    |
| `↑`/`↓`, tažení pravým nahoru/dolů         | náklon pohledu 10–90° (od M4.14, dřív 20–89°): od pohledu po krajině až přesně shora                                                                                                                                                        |
| kolečko myši                               | přiblížení a oddálení kamery                                                                                                                                                                                                                |
| (automaticky)                              | kořist do 3,5 m se sebere sama (M4.10; vypnout v Nastavení → Ovládání), krátké popisky kořisti do 6 m svítí i bez `Alt`                                                                                                                     |
| přetažení předmětu z batohu na lištu       | dá použitelný předmět (lektvar, tonikum) na pozici lišty (M4.10), také „Na lištu“ u vybraného předmětu; pozice ukazuje počet v batohu a čekání použití                                                                                      |
| `F10`                                      | jen správce (M4.10, M4.12): okno „Správa hry“ (hráči online s GM akcemi a banem, hledání hráče, hlášení chyb, oznámení, události, údržba pro admina), také v herní nabídce na `Esc`                                                         |
| tlačítka oken vpravo od lišty akcí         | Postava (s batohem), Dovednosti, Úkoly a Mapa jedním kliknutím (M4.11, od M6.1 čtyři); číslo u Úkolů = kolik jich jde odevzdat; popisek ukazuje klávesy (`C`, `I`, `K`, `J`, `M`)                                                           |

Klávesy jde změnit v Nastavení → Ovládání (od M4.5, od M4.11 záložka okna Nastavení); „Původní klávesy“ tam vrátí sadu
z doby před M4.16 (běh na `Shift`, útok `F`, sbírání `G`). Ovládání, kamera, zobrazení, chat, průvodce
a prozkoumaná mapa patří od M4.16 k účtu (od 20261224.1900 i hlasitosti, velikost rozhraní a monitor výkonu), takže je
hráč najde i v jiném prohlížeči a v aplikaci; v zařízení zůstává kvalita grafiky a celá obrazovka. V Nastavení je od M4.6 i tlačítko „Spustit průvodce
znovu“: panel **První kroky** se sám ukáže postavám do úrovně 3
a po každém splněném kroku přejde na další (pohyb, běh, výběr cíle, útok, mapa, okno Postava);
křížkem ho jde skrýt.

**Kde začít (M4.2):** z tržiště vyjdi východní branou. Hned za ní stojí ukazatel: na sever vede
cesta k **Medové louce** (asi 20 s chůze), kde se pasou pasivní moby úrovně 1. Sami nikoho
nenapadnou, brání se jen, když na ně postava zaútočí, a nová postava s nimi vyhraje i jako runový
mág. Po úrovni 2 až 3 pokračuj
po stejné cestě přes **brod** („Ke Kotlině přes brod“) k vlkům v Kotlině, nebo z brány rovně
přes most na rozcestí („Ke Kotlině“, „Ke Skalnatému svahu“). Ukazatele stojí u brány, na rohu
louky, za brodem a na rozcestí za mostem.

## Požadavky

- Node.js **26** (`.nvmrc`)
- pnpm **12.30.1**. Když ho nemáš globálně (Node 26 nemá corepack), spouštěj ho přes npx:
  `npx --yes pnpm@12.30.1 <příkaz>`, případně `alias pnpm='npx --yes pnpm@12.30.1'`.
- Docker s Compose v2 (pro databázi a běh celého stacku)

## Rychlý start (vývoj)

```bash
pnpm install
pnpm dev
```

`pnpm dev` spustí v Dockeru PostgreSQL (publikovaný na `127.0.0.1:5432`) a vývojový mail sink
(http://127.0.0.1:8025), sestaví content bundle a paralelně pustí server (`tsx watch`, port 2567)
a klienta (Vite, http://127.0.0.1:5173). Vite proxuje `/ws`, `/api` a `/health` na server stejně
jako produkční nginx. Na úvodní obrazovce si založ účet (heslo aspoň 10 znaků). Ověřovací e-mail
nikam neodchází, přistane v mail sinku: otevři http://127.0.0.1:8025, klikni na odkaz
v e-mailu a pak vytvoř postavu a vstup do světa. Na obrazovce nové postavy vybereš jméno,
povolání a vzhled (stavba těla, pleť, účes, barva vlasů, vousy, barva oděvu); náhled vpravo
se mění s každou volbou, „Náhodně“ zvolí náhodný vzhled a „Výchozí vzhled“ vrátí výchozí vzhled
povolání. Vzhled se po založení nemění. `SMTP_HOST= pnpm dev` místo sinku jen zaloguje
odkaz do výstupu serveru. Druhý hráč = druhý profil prohlížeče (nebo anonymní okno) s jiným účtem.

Ve světě se chodí klávesami **`W`/`A`/`S`/`D`** vzhledem ke kameře (od M4.6; puštění kláves
zastaví) nebo **levým klikem** do terénu (server naplánuje cestu kolem domů, přes most nebo brod;
postava se rozejde, až cesta od serveru dorazí; od M4.15 i přes celý svět), `X` zastaví. Kamera: kolečko myši
přibližuje, pravé tlačítko (tažení) nebo šipky `←`/`→` ji dokola otáčí. Klik do domu dojde k jeho zdi.
Místo, kam cesta nevede (skála, ostrov), hra odmítne s hláškou. Boj dlouhou cestu ukončí na konci
rozejitého úseku.

Celý stack v kontejnerech (stejná topologie jako produkce):

```bash
docker compose up -d --build      # klient na http://127.0.0.1:8080
docker compose logs -f server
docker compose down               # data v DB zůstávají ve volume ronnage_postgres_data
```

Bez `.env` vše běží s vývojovými výchozími hodnotami. Pro vlastní nastavení
`cp .env.example .env`. Stejný `.env` načítá i `pnpm dev` (server přes
`tsx --env-file-if-exists`, Vite přes `loadEnv`); když změníš `POSTGRES_PASSWORD` nebo
`POSTGRES_DEV_PORT`, nastav v něm i `DATABASE_URL`.

Testy databáze se spouští jen s nastaveným `DATABASE_URL` (jinak se přeskočí), např. proti
postgresu z `docker compose up -d postgres`:
`DATABASE_URL=postgres://ronnage:ronnage@localhost:5432/ronnage pnpm --filter @ronnage/server test`.
V CI je spouští job `db-tests` s vlastní službou `postgres:19-alpine`.

End-to-end testy proti běžícímu stacku: `m1` (registrace testovacích účtů, postavy, od M4.9
doplnění účtu A do tří postav, odmítnutí čtvrté `character_limit_reached` a vstup druhou postavou, vzájemná
viditelnost, odchod, návrat, duplicitní přihlášení, rotace refresh tokenu), `m2` (klik do domu
je odmítnut, klik do zdi se přichytí k nejbližšímu volnému místu, hráč, který odejde z oblasti
zájmu, zmizí druhému klientovi, pozice se uloží při odchodu) a `m3` (strážce zabije vlka, který
se brání, mrtvola zmizí a objeví se nový vlk, minibos postavu zabije, oživení ve městečku,
odchod mrtvé postavy a návrat živé na spawnu s plnými životy; trvá asi 3–4 minuty), `m4`
(zabití vlků zvýší zkušenosti, level-up a uložení úrovně a zkušeností po návratu), `verify`
(M4.1: neověřený účet nesmí k postavám ani do zóny, e-mail z mail sinku, potvrzení odkazem)
a `play` (M4.2: nový runový mág vyhraje první boj na Medové louce, dojde na úroveň 2, přebrodí
potok, dostane částečnou cestu i odmítnutí `detour` a hned po odchodu vidí v seznamu postav
úroveň 2) a `look` (M4.3: neplatná volba vzhledu vrátí `appearance_invalid`, dva noví hráči
založí strážce a runového mága s různým vzhledem, seznam postav ho vrací, oba ve světě vidí
vzhled toho druhého i po odchodu a návratu; `all` navíc ověří `/CREDITS.md` a doručení GLB
s typem `model/gltf-binary` a dlouhou cache), `reset` (P1: neověřený účet požádá o obnovu hesla,
neznámá adresa dostane také 204 a žádný e-mail, druhá žádost v cooldownu nic nepošle, odkaz
z mail sinku nastaví nové heslo jen jednou, staré heslo i refresh cookie přestanou platit a účet
je ověřený), `report` (P1: hlášení chyby bez přihlášení 401, neplatné 400, platné 201 s id)
a `nav` (M4.5: `run_state` po vstupu, běh rychlostí z `welcome` – od M4.8.1 9 m/s,
přečasovaná cesta při přepnutí chůze a běhu, zámek běhu v boji a jeho uvolnění po 4 s, cíl moba
v `MobState.targetId`, klik do minimapy na 60 m a data oblastí v sestaveném klientovi)
a `chat` (M4.7: dva noví hráči si píšou v Okolí a šeptem, odkaz, urážka a rychlé zprávy jsou
odmítnuté, blokování skryje zprávy, nahlášení se uloží s kontextem, roli GM dá CLI, umlčení,
oznámení a vyhození fungují a jsou v auditu, ban z CLI odpojí živé spojení kódem 4008; potřebuje
operátorské CLI s přístupem k databázi, viz [tools/e2e/README.md](tools/e2e/README.md))
a `rest` (M4.8: `sit_state` po vstupu, posazení a `PlayerState.sitting`; M4.9: vsedě `move_to`,
nový `steer` i útok na vzdáleného tvora server odmítne klíčem `error.sit_stand_first` a postava
sedí dál, po vstání `move_to` vede; sednout si hned po úderu odmítne `in_combat`, regenerace vsedě
je aspoň 2,5× rychlejší než vestoje, vstání),
`loot` (M5: strážce a runový mág dostanou startovní výbavu, mág vidí strážcův kyj a štít,
strážce na Medové louce zabíjí moby, dokud mu jeden nenechá kořist, mág ji během ochrany
nesebere (`not_owner`), strážce ano a kořist zmizí oběma, sundání a nasazení štítu sníží a vrátí
`pdef`, zničení lektvarů, neznámý předmět odmítnut a po odhlášení a návratu je inventář stejný;
od M4.10 mág se zapnutým automatickým sbíráním stojí na strážcově chráněné kořisti a nedostane ji,
strážce po zapnutí automatu dostane kořist do batohu bez jediné zprávy `loot_pickup` a nesebraná
kořist je 10 s chráněná, pak `expiring` a do 15 s + 2 s zmizí)
a `skills` (M7: nový strážce zná Drtivý úder a Železnou kůži a má výchozí lištu,
buff je v `effects` a přebíjí se, druhé použití odmítne `cooldown`, buff vyprší, Drtivý úder zasáhne
moba na Medové louce v `combat_events`, `hotbar_set` změní lištu, cizí dovednost odmítne
`not_class_skill` a lišta přežije nový vstup jiným spojením; od M4.16 začíná první úder z dálky, postava k tvorovi dojde)
a `events` (M5.1: strážce s rolí GM z CLI a runový mág u východní brány, `/gm event xp 1`,
`/gm event start gate_drill` → oznámení, vlna 1/1 a dva útočníci s `eventMob`, první vlče dá
vrahovi 20 XP, po `/gm event xp 2` druhé 40 XP, oba dostanou právě jednu odměnu 50 XP a 20 peněz
i `inventory_delta event_reward`, po novém vstupu druhou ne a účetní kniha má jediný řádek
`event_reward`; `events start` a `events stop` z CLI dojdou k serveru; potřebuje CLI moderace,
událostí a inventáře, viz [tools/e2e/README.md](tools/e2e/README.md))
a `admin` (M4.10: hráč dostane na `who` `forbidden`, GM `who` vypíše oba s rolí a oblastí, dar
předmětu dojde, GM na ohlášení údržby `admin_only`, po povýšení na admina ohlášení ze hry pošle
všem `server_notice scheduled` a CLI `status` ukáže `gm:<jméno>`, zrušení pošle `cancelled`,
audit má všechny příkazy; od M4.12 navíc hlášení chyby hráče B, které GM vypíše, otevře a označí
jako přečtené (CLI `reports show` ukáže `seen`), `player_lookup`, ban hráče C ze hry → 4008
a přihlášení 403, ban admina → `protected`, ban sebe → `self`, umlčení a zrušení umlčení C mimo
hru, unban a nový vstup C; potřebuje CLI moderace, údržby a hlášení chyb, běží před `maintenance`),
`delete` (M4.11: účet se třemi postavami smaže jednu, špatné jméno 400, cizí účet 404, postava
ve světě 409 `character_online`, po odchodu 204, jméno i čtvrté místo jsou zase volné, vstup se
smazaným id 4005, smazání všech postav dá prázdné lobby)
a `world` (M6.2: nová postava doběhne z Lipovce přes Návrší a Rákosnou do Sedla, objeví tři
cestovní kameny, skočí zpět do Rákosné, další cestu hned odmítne `cooldown` a objevy přežijí nové
přihlášení právě jednou; asi 3–4 minuty)
a `shop` (M6: nová postava dojde k bylinkářce Vesně, bez peněz nekoupí, po daru od GM nakoupí
a prodá, zpětný odkup dvojklikem projde jen jednou, odchod rozhovor ukončí a účetní kniha má
u obchodů id obchodníka; potřebuje CLI moderace a inventáře)
a `quest` (M6.1: nová postava odehraje první čtyři úkoly příběhu, dvojí odevzdání zaplatí jen jednou, odchod
uprostřed nic neztratí, plný batoh odměnu odmítne, zakázky dne a shoda s CLI `quests`; asi 2–3 minuty)
a `wilds` (M4.18: popálení na žhavé prasklině, klik kolem ní a hon na vzácné zvíře až do konce; asi 2 minuty, potřebuje CLI
moderace a databázi)
a `ashfolk` (R2.2: tábory Popelářů a začátek 7. kapitoly; asi 5 minut, potřebuje CLI moderace a událostí a databázi)
a `chain` (R2.3: řetěz událostí na cvičném ohni spuštěný z CLI, hráč uprostřed kroku, uhašení a právě jedna odměna; asi 1 minuta,
potřebuje CLI událostí a inventáře a databázi)
a `summit` (R2.4: oblouk na vrchol Hlásky, vlastní strážce a konec 7. kapitoly; asi 75 sekund, potřebuje CLI moderace a událostí a databázi),
`answers` (R3: půjčená odpověď správce a celá zkouška „Dva stíny“, asi 95 sekund, potřebuje totéž co `summit`)
a `settings` (M4.16: nastavení dvou zařízení jednoho účtu, novější změna vyhrává, mlha se sjednotí, smazaná postava)
a `fame` (M4.19: síň slávy, pořadí, čerstvá a cizí postava, cesta k totemu v Lipovci; do minuty).
Mimo `game` je `raid` (M4.16: celý Popelavý nájezd a odměny podle úrovně, asi 3 minuty).
Také `bots` (M4.19: boti serveru, asi 6 minut, stack s `--profile bots`).
Všechny scénáře své testovací účty potvrzují přes mail sink stejně jako hráč (žádná zadní
vrátka), stack proto musí běžet s ním (`docker compose up` i `pnpm dev` ho spouští):

```bash
docker compose up -d --build
pnpm e2e                                               # m1, http://127.0.0.1:8080
pnpm e2e -- m2                                         # pohyb, AOI, uložení pozice
pnpm e2e -- m3                                         # moby, boj, smrt a oživení
pnpm e2e -- m4                                         # zkušenosti, level-up a jejich uložení
pnpm e2e -- verify                                     # ověření e-mailu přes mail sink (M4.1)
pnpm e2e -- reset                                      # obnova hesla přes mail sink (P1)
pnpm e2e -- report                                     # nahlášení chyby (P1)
pnpm e2e -- play                                       # začátečnická louka, brod, částečná cesta (M4.2)
pnpm e2e -- look                                       # vzhled postavy: validace, uložení, vidí ho ostatní (M4.3)
pnpm e2e -- nav                                        # běh, zámek běhu v boji, klik do minimapy (M4.5)
RONNAGE_E2E_DATABASE_URL=postgres://ronnage:ronnage@127.0.0.1:5432/ronnage \
  pnpm e2e -- chat                                     # chat, blokování, nahlášení, GM a ban přes CLI (M4.7)
pnpm e2e -- rest                                       # sezení: vsedě nejdřív vstát (M4.9), odmítnutí v boji, regenerace ×3 (M4.8)
pnpm e2e -- loot                                       # kořist, právo na ni, automatické sbírání, 15s kořist, výbava, inventář po návratu (M5, M4.10)
pnpm e2e -- skills                                     # dovednosti, přebíjení, buff, lišta uložená na serveru (M7)
RONNAGE_E2E_DATABASE_URL=postgres://ronnage:ronnage@127.0.0.1:5432/ronnage \
  pnpm e2e -- events                                   # invaze spuštěná GM a CLI, odměna jednou, XP ×2 (M5.1)
RONNAGE_E2E_DATABASE_URL=postgres://ronnage:ronnage@127.0.0.1:5432/ronnage \
  pnpm e2e -- admin                                    # správcovské menu: who, dar, údržba ze hry jen pro admina, hlášení chyb, ban ze hry, audit (M4.10, M4.12)
pnpm e2e -- guest                                      # hrát jako host, registrace, odkaz z mail sinku, vlastní jméno, chat (G1)
pnpm e2e -- delete                                     # mazání postav: potvrzení jménem, ve světě 409, jméno znovu volné (M4.11)
pnpm e2e -- world                                      # svět 1 km: běh po cestách, objevy, cestovní kameny (M6.2)
RONNAGE_E2E_DATABASE_URL=postgres://ronnage:ronnage@127.0.0.1:5432/ronnage \
  pnpm e2e -- shop                                     # rozhovor, nákup, prodej, zpětný odkup právě jednou, ledger (M6)
RONNAGE_E2E_DATABASE_URL=postgres://ronnage:ronnage@127.0.0.1:5432/ronnage \
  pnpm e2e -- quest                                    # první úkoly příběhu, odměna jednou, předměty ve světě, zakázky (M6.1)
RONNAGE_E2E_DATABASE_URL=postgres://ronnage:ronnage@127.0.0.1:5432/ronnage \
  pnpm e2e -- chain                                    # řetěz událostí: cvičný oheň z CLI, uhašení, odměna jednou (R2.3)
RONNAGE_E2E_DATABASE_URL=postgres://ronnage:ronnage@127.0.0.1:5432/ronnage \
  pnpm e2e -- summit                                   # oblouk na vrchol Hlásky, vlastní strážce, konec 7. kapitoly (R2.4)
RONNAGE_E2E_DATABASE_URL=postgres://ronnage:ronnage@127.0.0.1:5432/ronnage \
  pnpm e2e -- maintenance                              # ohlášená údržba přes CLI, odmítnutý vstup 4010, uložení, zrušení (P1.2)
pnpm e2e -- game --base-url http://127.0.0.1:5173      # verify + reset + report + m1 až m4 + play + look + nav + steer + chat + rest + loot + skills + events + settings + guest + fame + delete + admin + world + shop + chest + quest + town + wilds + ashfolk + chain + summit + maintenance proti pnpm dev
pnpm e2e -- shell                                      # klientská skořápka M4.4 (sestavený klient)
pnpm e2e -- assets                                     # doručení assetů přes nginx se sestaveným klientem (M4.3.1)
pnpm e2e -- manifest                                   # každý soubor z content/assets.yaml se doručí beze změny (M4.3.1)
pnpm e2e -- all                                        # nginx kontroly + assety + manifest + shell + game (jen compose)
```

Podrobnosti a testovací účty v [tools/e2e/README.md](tools/e2e/README.md).

Zátěž botů (`tools/loadtest`): N botů si přes HTTP API založí účty (potvrdí je přes mail sink)
a postavy (každá nová s náhodným platným vzhledem z `/api/meta`), vstoupí do zóny
a chodí na náhodná průchozí místa. Když bota zabije mob, za 1–3 s pošle `respawn`; s `--attack`
boti občas zaútočí na nejbližšího viditelného moba a s `--loot` (M5, jen spolu s `--attack`)
po každém svém zabití sbírají kořist (`loot_pickup_nearest`, nejvýš 1× za sekundu); s `--attack
--skills <podíl>` (M7) ten podíl botů používá první dovednost třídy s poškozením na cíl
s `--shop <podíl>` (M6) chodí za obchodníky, prodává a nakupuje a s `--quests <podíl>` (M6.1) bere
a odevzdává úkoly a zakázky. Na konci vypíše souhrn (připojení, pohyby,
boj, chyby, kolik hráčů každý bot viděl proti celkovému počtu v zóně) a volitelně tick p99 ze
serverových metrik:

```bash
docker compose up -d --build                           # dev override zvedá HTTP_RATE_LIMIT_SCALE na 20
pnpm loadtest -- --bots 50 --duration 180 --assert-aoi
pnpm loadtest -- --bots 50 --duration 180 --attack     # boti bojují s moby
pnpm loadtest -- --bots 20 --duration 90 --chat 4      # boti si píšou 4× za minutu, žádné odmítnutí (M4.7)
pnpm loadtest -- --bots 20 --duration 90 --attack --loot   # boti sbírají kořist, mezera v revizi inventáře = chyba (M5)
pnpm loadtest -- --bots 20 --duration 60 --attack --skills 0.5   # půlka botů v boji používá dovednosti (M7)
pnpm loadtest -- --bots 20 --duration 120 --attack --loot --auto-loot 0.5   # půlka sbírá automaticky, půlka ručně (M4.10)
pnpm loadtest -- --base-url http://127.0.0.1:5173 --metrics-url http://127.0.0.1:9464/metrics   # pnpm dev
```

Headless simulace `pnpm sim:run` (bez serveru) zaplní zónu moby a kontroluje invarianty (životy
celé číslo v 0..max, mrtvý právě při 0, počet mobů, moby na průchozích buňkách, mrtvý neútočí).
`pnpm sim:run -- --scenario combat` nechá každého druhého chodce bojovat s nejbližším mobem
a vypíše zabití, smrti a dobu ticku. `pnpm sim:run -- --scenario steer` (M4.6) nechá chodce řídit
klávesami přes simulovanou síť (75 ms + 0–20 ms každým směrem), hlídá, že nikdo neprojde zdí,
a změří odchylku předpovědi klienta od potvrzených pozic (p95 musí být pod 0,5 m,
`--max-desync-m`). `pnpm sim:run -- --scenario loot` (M5) nechá bojovníky sbírat kořist, nasazovat
výbavu a pít lektvary přes falešnou InventoryService a hlídá, že účetní kniha sedí s inventářem
a žádný drop se nepotvrdí dvakrát. `pnpm --filter @ronnage/sim-runner run start -- --scenario skills` (M7) nechá
bojující strážce a runové mágy používat jejich dovednosti a hlídá, že mana neklesne pod nulu,
přebíjení a globální přebíjení platí, efektů není víc než strop a sesílající postava se nehýbe.
`pnpm sim:run -- --scenario shop` (M6) nechá postavy lovit, prodávat, nakupovat a brát zboží zpět a hlídá,
že peníze sedí s účetní knihou, položka se vrátí nejvýš jednou a nikdo neobchoduje na dálku. `pnpm sim:run -- --scenario quests` (M6.1)
nechá 40 nových postav obou tříd dohrát první kapitolu příběhu a hlídá, že každá odměna přijde právě jednou. `pnpm sim:run -- --scenario chain` (R2.3)
projde řetěz „Cizí oheň“ všemi cestami, sám i ve skupině a s pády serveru v každém kroku. Popis v [tools/sim-runner/README.md](tools/sim-runner/README.md).

M4.6 přidává botům pohyb klávesami a E2E scénář `steer` (klouzání po západní hradbě městečka,
heartbeat a vypršení záměru, přerušení klikem, běh, limit zpráv):

```bash
pnpm loadtest -- --bots 50 --duration 180 --steer 1 --assert-aoi   # všichni boti řídí klávesami
pnpm loadtest -- --bots 50 --duration 180 --steer 1 --lag 150 --assert-aoi   # akceptace: 150 ms odezva, předpověď p95 < 0,5 m
pnpm e2e -- steer
```

Přepínače a návratové kódy v [tools/loadtest/README.md](tools/loadtest/README.md).

Mapa zóny je Tiled mapa `content/maps/greenhollow.tmj` (+ `terrain.png`, `collision.png`), kterou
vyrábí deterministický generátor `pnpm map:generate` (`tools/map-gen`). Výstup se commituje, CI
ho přegeneruje a selže, když se liší. Úpravy v editoru Tiled popisuje [docs/maps.md](docs/maps.md).

### Konfigurace

Všechny proměnné popisuje [`.env.example`](.env.example). Nové v M1 a M2:

| Proměnná                | Výchozí   | Význam                                                                                 |
| ----------------------- | --------- | -------------------------------------------------------------------------------------- |
| `JWT_SECRET`            | –         | klíč access tokenů (min. 32 znaků, `openssl rand -base64 48`); **v produkci povinný**  |
| `ACCESS_TOKEN_TTL_S`    | `900`     | platnost access tokenu (JWT)                                                           |
| `REFRESH_TOKEN_TTL_S`   | `2592000` | platnost refresh cookie (30 dní)                                                       |
| `REFRESH_REUSE_GRACE_S` | `10`      | okno pro souběžný refresh z jiné záložky (409 místo zneplatnění session)               |
| `COOKIE_SECURE`         | `auto`    | příznak `Secure` refresh cookie (`auto` = podle `X-Forwarded-Proto` od proxy)          |
| `RECONNECT_WINDOW_S`    | `20`      | jak dlouho postava po výpadku spojení čeká ve světě na reconnect (0 = vypnuto)         |
| `AUTOSAVE_INTERVAL_S`   | `60`      | periodické ukládání pozice postav (0 = jen při odchodu a vypnutí)                      |
| `HTTP_RATE_LIMIT_SCALE` | `1`       | násobí limity HTTP API na IP/účet (M2); dev compose 20 kvůli E2E a botům, v produkci 1 |

Nové v M4.1 (ověření e-mailu, [ADR 0011](docs/adr/0011-email-verification.md)):

| Proměnná                      | Výchozí                 | Význam                                                                                              |
| ----------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------- |
| `PUBLIC_BASE_URL`             | `http://127.0.0.1:8080` | veřejná adresa hry pro odkazy v e-mailech (https, bez `/` na konci); **v produkci povinná**         |
| `SMTP_HOST`                   | –                       | SMTP relay; prázdný = žádný e-mail (mimo produkci se odkaz jen zaloguje); **v produkci povinný**    |
| `SMTP_PORT`                   | 587 / 25                | prázdný = 587 se `SMTP_USE_TLS=true`, 25 s `false`; port 465 = implicitní TLS                       |
| `SMTP_USE_TLS`                | `true`                  | TLS k relayi (STARTTLS, na portu 465 implicitní TLS); `false` jen pro vývojový mail sink            |
| `SMTP_USER` / `SMTP_PASSWORD` | –                       | přihlášení k relay; prázdný uživatel = bez AUTH; heslo se nikdy neloguje                            |
| `SMTP_FROM`                   | –                       | adresa odesílatele; povinná se `SMTP_HOST`                                                          |
| `SMTP_FROM_NAME`              | `RonnAge`               | jméno odesílatele                                                                                   |
| `SMTP_VALIDATE_CERTS`         | `true`                  | `false` vypne ověření certifikátu (relay zadaný IP adresou, self-signed certifikát)                 |
| `EMAIL_VERIFICATION_REQUIRED` | `true`                  | `false` = chování před M4.1 (bez e-mailů a bez omezení), nedoporučeno                               |
| `EMAIL_VERIFICATION_TTL_S`    | `86400`                 | platnost odkazu (300–604800 s)                                                                      |
| `EMAIL_RESEND_COOLDOWN_S`     | `60`                    | nejkratší rozestup e-mailů jednomu účtu (registrace se počítá); nenásobí ho `HTTP_RATE_LIMIT_SCALE` |
| `EMAIL_RESEND_MAX_PER_DAY`    | `5`                     | nejvýš e-mailů jednomu účtu za 24 h (registrace se počítá)                                          |

Nové v P1 (obnova hesla, hlášení chyb a zálohy, ADR [0018](docs/adr/0018-password-reset.md),
[0019](docs/adr/0019-bug-reports.md), [0020](docs/adr/0020-database-backups.md)):

| Proměnná                     | Výchozí                      | Význam                                                                                                    |
| ---------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------- |
| `PASSWORD_RESET_TTL_S`       | `3600`                       | platnost odkazu pro obnovu hesla (600–86400 s)                                                            |
| `PASSWORD_RESET_COOLDOWN_S`  | `60`                         | nejkratší rozestup e-mailů s obnovou jednomu účtu (10–3600 s); tichý, nenásobí ho `HTTP_RATE_LIMIT_SCALE` |
| `PASSWORD_RESET_MAX_PER_DAY` | `5`                          | nejvýš e-mailů s obnovou jednomu účtu za 24 h (1–100)                                                     |
| `BUG_REPORT_RETENTION_DAYS`  | `90`                         | po kolika dnech úklid smaže hlášení chyb (7–3650)                                                         |
| `HOUSEKEEPING_INTERVAL_S`    | `21600`                      | jak často běží úklid (stará hlášení, prošlé tokeny obnovy hesla a relace; 300–86400 s)                    |
| `COMPOSE_PROFILES`           | –                            | `backup` zapne službu záloh (víc profilů čárkou, např. `backup,observability`)                            |
| `BACKUP_DIR`                 | volume `ronnage_backup_data` | adresář záloh na hostiteli (absolutní cesta, vlastník uid 70, `chmod 700`)                                |
| `BACKUP_INTERVAL_S`          | `21600`                      | rozestup záloh (min. 60 s)                                                                                |
| `BACKUP_START_DELAY_S`       | `300`                        | první záloha po startu služby                                                                             |
| `BACKUP_KEEP`                | `28`                         | kolik nejnovějších záloh zůstává (28 = 7 dní)                                                             |

Obnova hesla se nabízí jen tehdy, když server umí posílat e-maily (stejné SMTP jako ověření).

Nové v M4.7 (chat a moderace, ADR [0023](docs/adr/0023-chat.md),
[0024](docs/adr/0024-roles-moderation.md)):

| Proměnná                       | Výchozí | Význam                                                                                                                             |
| ------------------------------ | ------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `MODERATION_POLL_INTERVAL_S`   | `15`    | jak často zóna znovu načte roli, ban a umlčení připojených účtů, aby se ban a umlčení z CLI projevily ve hře (0–3600, 0 = vypnuto) |
| `PLAYER_REPORT_RETENTION_DAYS` | `180`   | po kolika dnech úklid smaže vyřízená nahlášení hráčů (7–3650); nevyřízená zůstávají                                                |

Limity chatu, poloměr Okolí a seznamy slov nejsou proměnné prostředí, ale obsah
v [`content/moderation.yaml`](content/moderation.yaml).

Nové v M5 (kořist a inventář, ADR [0027](docs/adr/0027-inventory-ledger.md),
[0028](docs/adr/0028-loot-rights.md)):

| Proměnná                    | Výchozí | Význam                                                                                                                  |
| --------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------- |
| `LOOT_CLAIM_RETENTION_DAYS` | `7`     | po kolika dnech úklid smaže záznamy o sebrané kořisti (`loot_claim`, 1–365); účetní kniha `item_ledger` se nemaže nikdy |

Velikost batohu, stohování, ochrana a mizení kořisti, dosahy sbírání a barvy vzácnosti jsou obsah
v [`content/balance.yaml`](content/balance.yaml) (`inventory`, `loot`, `ui.rarity_colors`).

Nové v M5.1 (události, [ADR 0033](docs/adr/0033-events-lite.md)), obě nepovinné:

| Proměnná                  | Výchozí | Význam                                                                                                                                                                               |
| ------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `EVENTS_POLL_INTERVAL_S`  | `5`     | jak často server přepočítá násobek XP a rozvrh invazí a čte požadavky CLI `events` (0–300 s, 0 = vypnuto: rozvrh ani CLI nefungují, příkazy `/gm event` a konec ručního násobku ano) |
| `EVENTS_SCHEDULE_ENABLED` | `true`  | automatické invaze a víkendová okna z `content/events.yaml`; `false` nechá jen ruční spuštění (GM, CLI)                                                                              |

Nové v P1 (příliv, [ADR 0095](docs/adr/0095-the-sea-has-a-clock.md)), nepovinné a **jen pro testy**:

| Proměnná               | Výchozí | Význam                                                                                                                                                                                        |
| ---------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WORLD_CLOCK_OFFSET_S` | `0`     | posune čas světa (moře, den a noc, chodci) o 0–86 400 s dopředu; den zakázek a nálezů zůstává skutečný. V produkci server odmítne start, když `PUBLIC_BASE_URL` není tento počítač (loopback) |

Vlny, odměny, okna zvýšených XP a rozvrh jsou obsah v [`content/events.yaml`](content/events.yaml)
(časy v pásmu `timezone`, Europe/Prague).

Nové v M4.19 (boti serveru, [ADR 0064](docs/adr/0064-server-bots.md)), nepovinné:

| Proměnná             | Výchozí | Význam                                                                                                       |
| -------------------- | ------- | ------------------------------------------------------------------------------------------------------------ |
| `BOTS_SERVICE_TOKEN` | –       | společné tajemství serveru a služby `bots`, aspoň 32 znaků, jiné než `JWT_SECRET`; prázdné = boti neexistují |
| `BOTS_API_PORT`      | `9465`  | vnitřní port pro službu botů, nikdy přes nginx                                                               |
| `BOTS_API_HOST`      | `HOST`  | adresa vnitřního portu; compose nastaví jméno, které existuje jen v síti `ronnage_bots`                      |

Nové v G1 (hra bez přihlášení, [ADR 0098](docs/adr/0098-a-guest-is-an-account-without-a-password.md)), nepovinné:

| Proměnná         | Výchozí | Význam                                                                                                                         |
| ---------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `GUESTS_MAX`     | `10`    | nejvýš hostů ve světě naráz (0–50); `0` = hosté na serveru nejsou a tlačítko zmizí. Zavřít jim dveře umí i správa přímo ve hře |
| `GUESTS_PER_DAY` | `200`   | nejvýš nových hostů za 24 hodin ze všech adres dohromady (0–5 000, z jedné adresy 10); vývojový compose má 5 000 kvůli E2E     |

Jména hostů, kolik jich databáze drží a kdy zmizí, je obsah v [`content/guests.yaml`](content/guests.yaml).

Nové v M6.1 (úkoly, [ADR 0051](docs/adr/0051-quests.md)), nepovinné:

| Proměnná                     | Výchozí | Význam                                                                                                                                    |
| ---------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `QUEST_DAILY_RETENTION_DAYS` | `30`    | po kolika dnech úklid smaže hotové denní zakázky, jejichž XP už jsou uložené (2–365); hotové úkoly ani nezaplacené řádky se nemažou nikdy |

Pravidla, úkoly, zakázky a předměty ve světě jsou obsah v `content/quests/`.

Nové v P1.2 (ohlášená údržba a telemetrie, [ADR 0026](docs/adr/0026-maintenance-telemetry.md)),
všechny nepovinné:

| Proměnná                          | Výchozí | Význam                                                                                                                    |
| --------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------- |
| `MAINTENANCE_POLL_INTERVAL_S`     | `5`     | jak často server čte okno údržby zapsané CLI `maintenance` (0–300 s, 0 = vypnuto: ohlášení z CLI se ke hráčům nedostanou) |
| `MAINTENANCE_DRAIN_TIMEOUT_S`     | `20`    | nejdelší čekání na uložení postav při zavření zóny i při SIGTERM (1–25 s, pod `stop_grace_period` 30 s)                   |
| `TELEMETRY_ENABLED`               | `true`  | telemetrie zóny (metriky z herních událostí, teplotní mapa); `false` ji vypne, čítače registrace a postav z HTTP běží dál |
| `TELEMETRY_SAMPLE_INTERVAL_S`     | `10`    | jak často se počítají hráči podle oblastí a pozice do teplotní mapy (1–600 s)                                             |
| `TELEMETRY_HEAT_FLUSH_INTERVAL_S` | `300`   | jak často se teplotní mapa zapíše do tabulky `telemetry_heat` (10–3600 s; zapíše se i při vypnutí)                        |
| `TELEMETRY_RETENTION_DAYS`        | `90`    | po kolika dnech úklid smaže řádky teplotní mapy (7–3650)                                                                  |

Aplikace pro macOS a Windows ke stažení ([ADR 0054](docs/adr/0054-desktop-shell.md)), nepovinné, čte je jen compose:

| Proměnná                  | Výchozí                 | Význam                                                                                                                                   |
| ------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `RONNAGE_DOWNLOADS_TAG`   | –                       | verze aplikace v produkci (tag image `…-downloads`, třeba `1.0.0`; `latest` není); platí jen s profilem `downloads` v `COMPOSE_PROFILES` |
| `RONNAGE_DOWNLOADS_FILES` | `./ops/downloads/files` | složka s balíčky pro lokální build image `downloads`                                                                                     |

Lokální compose posílá poštu vždy do vývojového mail sinku (`docker-compose.override.yml`
nastaví `SMTP_HOST=mailsink` a `PUBLIC_BASE_URL=http://127.0.0.1:8080`, hodnoty z `.env` se tam
neuplatní). `pnpm dev` míří na sink na `127.0.0.1:2525` a odkazy staví na Vite
(`http://127.0.0.1:5173`).

`HTTP_RATE_LIMIT_SCALE` nastavuje jen `docker-compose.override.yml` (20); pro boty proti
`pnpm dev` ho dej do `.env` (např. `HTTP_RATE_LIMIT_SCALE=20`). V produkci ho nikdy nezvyšuj.

Server v kontejneru běží s `NODE_ENV=production`, a proto `JWT_SECRET` vyžaduje vždy. Lokálně ho
doplní `docker-compose.override.yml` veřejnou vývojovou hodnotou, `pnpm dev` (mimo produkci)
použije vestavěný vývojový klíč. Produkční compose bez `JWT_SECRET` v `.env` odmítne start.

## Skripty

| Příkaz                                      | Co dělá                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm dev`                                  | postgres a mail sink v Dockeru + content build + server a klient ve watch režimu                                                                                                                                                                                                                                                                                                     |
| `pnpm build`                                | content bundle + produkční build serveru (tsup) a klienta (Vite)                                                                                                                                                                                                                                                                                                                     |
| `pnpm typecheck`                            | kontrola typů ve všech balíčcích                                                                                                                                                                                                                                                                                                                                                     |
| `pnpm lint`                                 | ESLint                                                                                                                                                                                                                                                                                                                                                                               |
| `pnpm lint:boundaries`                      | hranice mezi balíčky a moduly (dependency-cruiser)                                                                                                                                                                                                                                                                                                                                   |
| `pnpm test`                                 | unit testy (Vitest)                                                                                                                                                                                                                                                                                                                                                                  |
| `pnpm content:check`                        | validace obsahu: schémata, křížové reference, i18n klíče                                                                                                                                                                                                                                                                                                                             |
| `pnpm content:build`                        | zápis `content/dist/content.bundle.json`                                                                                                                                                                                                                                                                                                                                             |
| `pnpm sim:run`                              | content build + headless simulace s moby a invarianty; scénář `walkers` (výchozí), `combat`, `steer`, `loot`, `skills`, `invasion`, `world`, `shop`, `quests` (M6.1), `chest` (M6.5), `chain` (R2.3) nebo `idle`                                                                                                                                                                     |
| `pnpm format`                               | Prettier (`pnpm format:check` jen kontroluje)                                                                                                                                                                                                                                                                                                                                        |
| `pnpm db:generate`                          | vygeneruje Drizzle migraci ze `apps/server/src/persistence/schema.ts`                                                                                                                                                                                                                                                                                                                |
| `pnpm db:migrate`                           | aplikuje migrace (server je jinak aplikuje sám při startu)                                                                                                                                                                                                                                                                                                                           |
| `pnpm check`                                | vše, co spouští CI: typecheck, lint, boundaries, format, content, assets, content:build, test, build, sim:run                                                                                                                                                                                                                                                                        |
| `pnpm assets:build`                         | jen lokálně: z archivů v `assets/vendor/` vyrobí modely a textury v `apps/client/public/game/`                                                                                                                                                                                                                                                                                       |
| `pnpm assets:check`                         | ověří doručené soubory proti `content/assets.yaml` (SHA-256, rozpočty, licence, `CREDITS.md`)                                                                                                                                                                                                                                                                                        |
| `pnpm assets:credits`                       | přegeneruje `apps/client/public/CREDITS.md` z manifestu                                                                                                                                                                                                                                                                                                                              |
| `pnpm assets:icons`                         | malované ikony z PNG (`-- --from <složka>` a `--kind item`, `skill` nebo `portrait`): WebP, recepty, manifest, důkaz, titulky                                                                                                                                                                                                                                                        |
| `pnpm assets:voices`                        | jen lokálně na macOS: namluvené pozdravy z nahrávek v `assets/vendor/voices/` (`--check`, `--probe`, [docs/assets.md](docs/assets.md#hlasy-obyvatel-m65))                                                                                                                                                                                                                            |
| `pnpm map:generate`                         | přegeneruje mapu zóny `content/maps/greenhollow.tmj` (deterministicky, výstup se commituje)                                                                                                                                                                                                                                                                                          |
| `pnpm e2e`                                  | E2E `-- m1` (výchozí), `m2`–`m4`, `verify`, `reset`, `report`, `play`, `look`, `nav`, `steer`, `chat`, `rest`, `loot`, `skills` (M7), `events` (M5.1), `delete` (M4.11), `admin` (M4.10–12), `world` (M6.2), `shop`, `chest` (M6.5), `quest`, `town`, `wilds`, `ashfolk` (R2.2), `chain` (R2.3), `summit` (R2.4), `maintenance` (P1.2), `game`, `shell`, `assets`, `manifest`, `all` |
| `pnpm --filter @ronnage/server reports`     | hlášení chyb z databáze: `list`, `show <ref>`, `mark <ref> <stav>`, `stats`, `purge` (P1)                                                                                                                                                                                                                                                                                            |
| `pnpm --filter @ronnage/server moderation`  | moderace (M4.7): nahlášení hráčů, umlčení, ban, role GM, sankce, audit (viz [Moderace](#moderace-m47))                                                                                                                                                                                                                                                                               |
| `pnpm --filter @ronnage/server inventory`   | inventář jen pro čtení (M5): `show <postava>`, `ledger <postava>`, `verify [<postava>]` (viz [Inventář](#inventář-m5))                                                                                                                                                                                                                                                               |
| `pnpm --filter @ronnage/server maintenance` | ohlášená údržba (P1.2): `announce --in 10m [--reason …]`, `cancel`, `status`, `history` (viz [Údržba](#údržba-p12))                                                                                                                                                                                                                                                                  |
| `pnpm --filter @ronnage/server events`      | události (M5.1, R2.3): `status`, `start <id>`, `stop [<id>]`, `xp <násobek\|off>`, `history` (viz [Události](#události-m51))                                                                                                                                                                                                                                                         |
| `pnpm --filter @ronnage/server telemetry`   | teplotní mapa pozic hráčů (P1.2): `heat [--since 7d] [--bbox x0,z0,x1,z1] [--format grid\|csv\|json]`, `stats`, `purge` (viz [Telemetrie](#telemetrie-p12))                                                                                                                                                                                                                          |
| `pnpm loadtest`                             | boti v zóně (`-- --bots 50 --assert-aoi [--attack] [--run 0.5] [--steer 1] [--chat 4] [--loot] [--auto-loot 0.5] [--skills 0.5] [--shop 0.2] [--quests 0.5] [--spread \| --gather kotvin]`, `tools/loadtest/README.md`)                                                                                                                                                              |
| `node tools/touch-check/check.mjs`          | jen lokálně: hra pod prsty v Chromu, rozměry a obrázky; `node tools/ipad-sim/check.mjs` totéž ve skutečném Safari v simulátoru iPadu ([docs/touch-tools.md](docs/touch-tools.md))                                                                                                                                                                                                    |
| `node tools/trailer/cut.mjs`                | jen lokálně: natáčení a střih traileru, obrázek pro sdílený odkaz ([docs/trailer-tools.md](docs/trailer-tools.md))                                                                                                                                                                                                                                                                   |

## Struktura

```
apps/
  client/            Vite + three, HTML/CSS UI, @colyseus/sdk (render, ui, net, input, i18n, audio, settings)
                     public/game/ = zpracované modely a textury (M4.3), public/CREDITS.md = autoři
  server/            Colyseus server: HTTP API (/api), rooms, auth, persistence (Drizzle), metrics
packages/
  sim/               čistá herní simulace bez I/O: core (World, EventBus, Scheduler, Rng, Clock) + modules
  protocol/          Zod schémata zpráv, PROTOCOL_VERSION, chybové kódy
  shared/            vzorce řízené konstantami z balance.yaml, pravidla vzhledu postavy (M4.3),
                     deterministický krok řízení a predikce klienta (M4.6)
  content-schema/    Zod schémata obsahu
content/             YAML obsah, balance.yaml, i18n/cs.yaml, maps/, appearance.yaml, assets.yaml,
                     visuals/ (co čím kreslit), licenses/ (kopie důkazů licencí)
tools/
  content-build/     validace a build content bundlu
  asset-pipeline/    pnpm assets:build|check|credits|icons: archivy → GLB/WebP, manifest licencí (M4.3)
  sim-runner/        headless simulace s invarianty (scénáře idle, walkers, combat, steer s měřením
                     predikce, loot s inventářem a účetní knihou a skills s dovednostmi)
  map-gen/           deterministický generátor Tiled mapy zóny (pnpm map:generate)
  e2e/               end-to-end scénáře přes veřejný vstup (fetch + @colyseus/sdk)
  loadtest/          bot runner (pnpm loadtest): boti přes HTTP API a @colyseus/sdk
  mail-sink/         vývojový SMTP sink pro ověřovací e-maily (jen dev compose a pnpm dev)
  eslint-config/     sdílená ESLint konfigurace
desktop/             aplikace pro macOS a Windows (Electron, mimo workspace, ADR 0054)
ops/                 Prometheus, Loki a Grafana (profil observability), backup/ = skripty záloh (profil backup),
                     downloads/ = image s balíčky aplikace (profil downloads)
docs/                ADR, dokumentace modulů, kontrakty balíčků
```

Pravidla architektury a práce s agentem jsou v [CLAUDE.md](CLAUDE.md), rozhodnutí
v [docs/adr](docs/adr), postup přidání herního systému v
[docs/modules/\_template.md](docs/modules/_template.md).

## Docker

Jediný veřejný vstup je kontejner **client** (nginx, port 8080). Servíruje klienta a proxuje
`/ws/` na Colyseus server (WebSockety, prefix se odřízne), `/api/` na HTTP API serveru (cesta
zůstává) a `/health` na server. `/ws/api/` je zablokované (404, v každém zápisu), aby API nešlo obejít druhou
cestou. Matchmaking Colyseus (`/ws/matchmake/`) má v nginx rate limit 2 požadavky/s na adresu
(burst 20) a server z něj vystavuje jen `joinOrCreate` a `reconnect` (zóna je jediná room). Server a databáze nejsou publikované. `/metrics` běží na samostatném portu 9464 jen v síti `ronnage_obs` (Prometheus),
z klientského kontejneru dostupný není. Server posílá ověřovací e-maily (M4.1) přes vlastní síť
`ronnage_egress`, jedinou síť s cestou ven. Volitelná služba `backup` (profil `backup`, P1) je
jen v síti `ronnage_db` a ukládá zálohy do volume `ronnage_backup_data` nebo do `BACKUP_DIR`.

| Služba       | Image                                                                       | Port (interní)       | Síť                                                          |
| ------------ | --------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------ |
| `client`     | `ghcr.io/elvisek2020/web-ronnage-elvisek-cz-client`                         | 8080                 | `ronnage_proxy`, `ronnage_net`, `ronnage_downloads`          |
| `downloads`  | `ghcr.io/elvisek2020/web-ronnage-elvisek-cz-downloads` (profil `downloads`) | 8080                 | `ronnage_downloads`                                          |
| `server`     | `ghcr.io/elvisek2020/web-ronnage-elvisek-cz-server`                         | 2567, 9464 (metriky) | `ronnage_net`, `ronnage_obs`, `ronnage_db`, `ronnage_egress` |
| `postgres`   | `postgres:19-alpine`                                                        | 5432                 | `ronnage_db`                                                 |
| `prometheus` | `prom/prometheus` (profil `observability`)                                  | 9090                 | `ronnage_obs`                                                |
| `loki`       | `grafana/loki` (profil `observability`)                                     | 3100                 | `ronnage_obs`                                                |
| `grafana`    | `grafana/grafana` (profil `observability`)                                  | 3000                 | `ronnage_obs`                                                |
| `backup`     | `postgres:19-alpine` (profil `backup`)                                      | –                    | `ronnage_db`                                                 |
| `mailsink`   | `node:26-alpine` (jen dev override)                                         | 2525 (SMTP), 8025    | `ronnage_dev_mail`                                           |

Všechny sítě kromě `ronnage_egress` jsou `internal: true`. `ronnage_egress` (M4.1,
[ADR 0011](docs/adr/0011-email-verification.md) §7) má cestu ven kvůli SMTP a je na ní jen server
(konvence: aplikace, která musí ven, dostane vlastní síť `<slug>_egress`); klient, databáze ani
observabilita na ní nejsou. Kontejnery běží jako non-root s `read_only`, `cap_drop: [ALL]`,
`no-new-privileges` a limity paměti a procesů.

Volitelná služba `downloads` (profil `downloads`, [ADR 0054](docs/adr/0054-desktop-shell.md)) má balíčky
aplikace pro macOS a Windows. Ven ji pouští jen nginx klienta na `/download/`, bez ní je tam 404.

### Vývoj (lokální build)

`docker-compose.yml` + automaticky načtený `docker-compose.override.yml`, který publikuje
porty **jen na 127.0.0.1**: klient `8080`, postgres `5432`, mail sink `8025` (přijaté e-maily)
a `2525` (SMTP pro `pnpm dev`), s profilem observability Grafana `3000`.

Mail sink (`tools/mail-sink`, služba `mailsink`) existuje jen ve vývoji: server do něj posílá
všechny ověřovací e-maily, http://127.0.0.1:8025 je ukáže a E2E i boti si z něj čtou odkazy.
Zprávy drží jen v paměti (restart je smaže). Má vlastní nevnitřní síť `ronnage_dev_mail` (kvůli
publikování portů), sdílenou jen se serverem. Popis v [tools/mail-sink/README.md](tools/mail-sink/README.md).

```bash
docker compose up -d --build                              # build a start
docker compose up -d --build server                       # rebuild jedné služby
docker compose --profile observability up -d              # + Prometheus, Loki, Grafana
docker compose --profile backup up -d                     # + zálohy databáze (P1)
```

Grafana: http://127.0.0.1:3000 (výchozí `admin` / `admin`), dashboard „RonnAge – server“.

### Produkce (image z GHCR)

GitHub Actions při pushi do `main` spustí CI a pak postaví všechny tři image (server, klient, boti) pro `linux/amd64`
i `linux/arm64` s tagem `sha-<commit>` (prvních 7 znaků) a tag `latest` přesune, až když jsou hotové
všechny. Když celá zkouška (kontroly, testy s databází, E2E, zálohy) už prošla na vlastním stroji a docházejí minuty, jde vydat bez
opakování testů: commit s `[skip ci]` ve zprávě a po pushi ručně `gh workflow run docker.yml --ref main -f tests=false`. Bez toho
`-f tests=false` testy běží vždy. Produkce používá
`docker-compose.prod.yml`, který místo lokálního buildu bere image z GHCR a nepublikuje
žádné porty.

```bash
git clone https://github.com/elvisek2020/web-ronnage-elvisek-cz.git
cd web-ronnage-elvisek-cz
cp .env.example .env
# v .env nastav POSTGRES_PASSWORD (URL-safe znaky; prázdné heslo produkce odmítne),
# JWT_SECRET (openssl rand -base64 48; bez něj produkce nenastartuje),
# PUBLIC_BASE_URL a SMTP (viz níže, bez nich produkce nenastartuje)
# a odkomentuj COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml

docker compose pull
sh ops/deploy/check-images.sh   # oba image mají stejný obsah hry
docker compose up -d
```

Bez `COMPOSE_FILE` v `.env` předávej soubory ručně:
`docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d`.

Aktualizace: `docker compose pull && sh ops/deploy/check-images.sh && docker compose up -d`. Verzi
připni přes `RONNAGE_TAG=sha-<commit>` v `.env`, platí pro oba image. Kontrola porovná otisk obsahu
v obou stažených image: produkční server jiný otisk odmítne a nikdo by se nepřihlásil. Běžícího
serveru se nedotkne. Migrace databáze spouští server sám při startu.

**Před nasazením M4.1 nastav v `.env`** (vedle `docker-compose.yml`; jinak server nenastartuje):

- `PUBLIC_BASE_URL=https://<veřejná adresa hry>` (bez `/` na konci; z ní jsou odkazy v e-mailech),
- `SMTP_HOST` a `SMTP_FROM` (adresa odesílatele), případně `SMTP_FROM_NAME` (výchozí `RonnAge`),
- `SMTP_USE_TLS` (výchozí `true` = STARTTLS, na portu 465 implicitní TLS) a `SMTP_PORT`, když
  relay nepoužívá 587,
- `SMTP_USER` a `SMTP_PASSWORD`, když relay vyžaduje přihlášení,
- `SMTP_VALIDATE_CERTS=false`, když relay nemá certifikát platný pro `SMTP_HOST` (třeba interní
  relay zadaný IP adresou nebo self-signed certifikát); spojení je pak šifrované, ale neověřené,
- staré názvy `SMTP_SECURITY` a `SMTP_VERIFY_CERT` server odmítne s chybou, která řekne nový název,
- volitelně `EMAIL_VERIFICATION_TTL_S`, `EMAIL_RESEND_COOLDOWN_S`, `EMAIL_RESEND_MAX_PER_DAY`;
  `EMAIL_VERIFICATION_REQUIRED=false` celé ověření vypne (nedoporučeno).

Kontejner serveru potřebuje odchozí TCP na port SMTP (síť `ronnage_egress`, firewall hostitele
to musí povolit). Migrace `0002_m4_1_email_verification` označí všechny dosavadní účty jako
neověřené: hráči dostanou odkaz při dalším přihlášení nebo obnovení relace (cookie). Start bez
SMTP se pozná podle chyby konfigurace v `docker compose logs server` (jméno proměnné, nikdy
hodnota). Odkaz má token ve fragmentu (`/verify-email#token=…`), takže se nedostane do access logu
nginx ani reverzní proxy před ním; v proxy kvůli tomu nic nastavovat netřeba.

**Před nasazením P1** (obnova hesla, hlášení chyb, zálohy):

- Server nepotřebuje žádnou novou povinnou proměnnou (jen pokud by produkce běžela bez compose
  s `SMTP_HOST` a vypnutým ověřením e-mailu, chce teď i `PUBLIC_BASE_URL`; produkční compose ho
  vyžaduje vždy). Migrace `0004_p1_password_reset_bug_report` a `0005_p1_credentials_epoch` se
  spustí samy při startu serveru (dvě nové tabulky `password_reset_token` a `bug_report`, sloupec
  `credentials_epoch` s výchozí 0 v `account` a `session`; stávající řádky se nemění, přihlášení
  hráčů zůstanou platná). Obnova hesla používá stejné SMTP jako ověření e-mailu; volitelně
  `PASSWORD_RESET_*`, `BUG_REPORT_RETENTION_DAYS`, `HOUSEKEEPING_INTERVAL_S` (tabulka výše).
- Zálohy zapni v `.env` řádkem `COMPOSE_PROFILES=backup` (nebo spouštěj s `--profile backup`;
  s monitoringem `COMPOSE_PROFILES=backup,observability`). Bez toho se služba `backup` nespustí.
- Volitelně `BACKUP_DIR=/srv/ronnage/backups` (adresář na hostiteli, ze kterého se zálohy kopírují
  pryč): nejdřív ho vytvoř a předej uid 70:
  `sudo mkdir -p /srv/ronnage/backups && sudo chown 70:70 /srv/ronnage/backups && sudo chmod 700 /srv/ronnage/backups`.
  Bez `BACKUP_DIR` se použije pojmenovaný volume `ronnage_backup_data`.
- Volitelně `BACKUP_INTERVAL_S` (výchozí 6 h) a `BACKUP_KEEP` (výchozí 28 záloh = 7 dní).
- Služba bere skripty z `./ops/backup` v adresáři s compose soubory (klon repozitáře), po
  `git pull` je tedy aktuální.
- `docker compose pull && docker compose up -d`.
- Po `BACKUP_START_DELAY_S` (výchozí 5 min) zkontroluj `docker compose ps backup` (healthy)
  a `docker compose logs backup` (řádek `ok ronnage-<čas>.dump (… bytes …)`).
- Jednou spusť test obnovy:
  `docker compose --profile backup run --rm backup sh /ops/backup/restore-test.sh`
  (obnoví nejnovější zálohu do dočasné databáze, porovná počty řádků, dočasnou databázi smaže;
  na konci `OK`).
- Na hostiteli nastav kopii adresáře záloh mimo stroj (rsync nebo restic na NAS, ideálně
  šifrovaně). Zálohy obsahují e-maily a hashe hesel a stack je sám nešifruje ani nikam
  nekopíruje.

**Monitoring v produkci (volitelně).** Grafana není v žádné síti, kterou vidí NPM, a bez
dalšího kroku se k ní nedostaneš. `docker-compose.observability.yml` ji publikuje jen na
`127.0.0.1:3000` hostitele a vyžaduje `GRAFANA_ADMIN_PASSWORD` v `.env`:

```bash
# COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml:docker-compose.observability.yml v .env, nebo:
docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.observability.yml \
  --profile observability up -d
ssh -L 3000:127.0.0.1:3000 <server>                       # lokálně pak http://127.0.0.1:3000
```

NPM nikdy nepřipojuj do `ronnage_net` ani `ronnage_obs` – zpřístupnil bys mu server:2567 i metriky.

**Privátní image.** Repo i image jsou privátní, produkční stroj se musí do GHCR přihlásit
tokenem s oprávněním `read:packages`:

```bash
echo $GITHUB_TOKEN | docker login ghcr.io -u USERNAME --password-stdin
```

### Zálohy a obnova (P1)

Služba `backup` (profil `backup`, [ADR 0020](docs/adr/0020-database-backups.md),
[ops/backup/README.md](ops/backup/README.md)) dělá každých `BACKUP_INTERVAL_S` (6 h)
`pg_dump -Fc` do `ronnage-<RRRRMMDD>T<HHMMSS>Z.dump` (čas UTC) s kontrolním součtem
`.dump.sha256`, ponechá `BACKUP_KEEP` nejnovějších a healthcheck hlídá, že poslední úspěšná
záloha není starší než dvojnásobek intervalu. Běží jako uid 70, read-only, bez capabilities, jen
v síti `ronnage_db`. Test obnovy (`restore-test.sh`) i cvičná obnova přes živou databázi
(`restore-drill.sh`) běží v CI (job `backup-restore`) při každém pushi.

```bash
docker compose --profile backup run --rm backup ls -l /var/lib/postgresql      # seznam záloh
docker compose --profile backup run --rm -e BACKUP_ONCE=1 backup               # záloha hned
docker compose --profile backup run --rm backup sh /ops/backup/restore-test.sh # test obnovy
```

**Obnova ze zálohy** (nahradí živou databázi, starou ponechá jako zálohu):

1. Ohlas odstávku a zastav server: `docker compose stop server` (hráči se odpojí). Skript
   odmítne pokračovat, dokud je k databázi `ronnage` někdo připojený.
2. Vyber zálohu: `docker compose --profile backup run --rm backup ls -l /var/lib/postgresql`.
3. Volitelně nanečisto: `docker compose --profile backup run --rm backup sh /ops/backup/restore-test.sh /var/lib/postgresql/<soubor>`.
4. Obnov: `docker compose --profile backup run --rm backup sh /ops/backup/restore.sh --confirm /var/lib/postgresql/<soubor>`.
   Skript zálohu obnoví do **nové** databáze `ronnage_restore_<čas>` (`pg_restore
--single-transaction --exit-on-error`; při chybě ji smaže a živé databáze se nedotkne)
   a teprve potom v jedné transakci přejmenuje `ronnage` → `ronnage_before_restore_<čas>`
   a novou databázi → `ronnage`. Na disku musí být místo na druhou kopii databáze.
   Nikdy nepouštěj `pg_restore --clean` přímo do živé databáze: s novějším schématem
   (tabulky pozdějších migrací s cizím klíčem na `account`) skončí v půlce a databázi nechá
   rozebranou.
5. Spusť server: `docker compose up -d server`, zkontroluj `/health` a `docker compose logs server`.
   Obnovená databáze má tabulku migrací ze zálohy, takže zálohu starší než image server při
   startu domigruje.
6. Až server běží v pořádku, smaž starou databázi:
   `docker compose --profile backup run --rm backup dropdb --force ronnage_before_restore_<čas>`.
   Návrat k ní (když se obnova nepovedla): zastav server a přejmenuj databáze zpět
   (`ALTER DATABASE … RENAME TO …` v `psql -d postgres`).

**Před nasazením M6** (lidé, rozhovory a obchod; protokol v11, obsah formátu 13, nastavení klienta
verze 6):

- **Migrace `0014_m6_shop`** jen rozšíří povolené důvody v `item_ledger` (`shop_buy`, `shop_sell`,
  `shop_buyback`, `quest_reward`), data nemění. Starší server s ní běží dál; kontrolu z `0010` jde vrátit,
  jen dokud v účetní knize není řádek s novým důvodem (hlavička SQL).
- **Server a klient musí být z jednoho commitu.** Klient posílá otisk obsahu a produkční server jiný
  odmítne (4001 „Obnov prosím stránku“), obnovení stránky pak nepomůže. Proto v `.env` nastav
  `RONNAGE_TAG=sha-<commit>` a **po `docker compose pull`, ještě před `up -d`** spusť
  `sh ops/deploy/check-images.sh`; pokračuj, jen když skončí bez chyby. Později už je pozdě: údržbu
  ukončí první start nového serveru. Po startu sleduj metriku `ronnage_join_rejected_content_total`.
  `pnpm e2e -- verify` je kontrola jen pro testovací stack (čte vývojový mail sink).
- **Návrat ke staršímu image** než M6: oba image zase z jednoho commitu; kontrola na nich skončí chybou
  (otisk ještě nemají) a starý server otisk nekontroluje, takže ji přeskoč.
- **Otevřené záložky** se starším klientem (protokol v10) dostanou při vstupu 4001 a obnoví stránku.
- **Peníze ve hře:** hráči mají zásoby surovin od M5, první dny proto čekej jednorázový příliv zlaťáků.
  Sleduj řádek „Obchod (M6)“ v Grafaně a `inventory economy --since 7d`; první úprava je
  `balance.shop.sell_factor.material`.

**Před nasazením M6.1** (úkoly a denní zakázky; protokol v11 a obsah formátu 13 jako M6):

- **Migrace `0015_m6_1_quests`** jen přidá tabulky `character_quest` a `character_quest_done`. Starší server
  s nimi běží dál a nečte je; odměny zůstanou v účetní knize a rozdělané úkoly po návratu pokračují.
- Po nasazení sleduj řádek „Úkoly (M6.1)“ v Grafaně: `ronnage_main_quest_total` je trychtýř příběhu,
  `ronnage_quest_store_errors_total` má být nula a `ronnage_quest_xp_repaid_total` roste jen po pádu nebo rychlém návratu.

**Před nasazením M6.3** (pobřeží a Kotvín; protokol v11 a obsah formátu 13 jako M6, žádná migrace ani nová proměnná):

- Mapa a kolize se změnily, takže server i klient musí jít ven spolu: `RONNAGE_TAG=sha-<commit>` a před `up -d`
  `sh ops/deploy/check-images.sh` jako u M6. Otevřená karta se starým obsahem dostane
  při dalším připojení 4001 a po obnovení stránky funguje (`contentHash`, ověřuje E2E `verify`).
- **Změna pro hráče:** kdo padne na jihu starého světa a nezná bližší kámen, probudí se v Kotvíně, ne v Lipovci.
  Kámen v Kotvíně zná každý, i stávající postavy.
- Pozice uložených postav se nemění, starý svět je beze změny (`north-frozen.test.ts`).
- Paměť serveru roste asi o 25 MiB (síť cest a navigace většího světa), limit kontejneru stačí.
- **Návrat ke staršímu image** (M6 nebo M6.1): oba image z jednoho commitu jako u M6, s databází se nic nedělá. Hráči
  z pobřeží to poznají: postava uložená na jihu (z ≥ 1024) se probudí v Lipovci, `item.vale_hide` a `item.smoked_fish`
  zůstanou v batohu, ale ukážou se holým id a ryba nejde použít, uzená ryba zmizí z lišty (první změna lišty ji smaže
  i z uložené) a rozdělané úkoly pobřeží nejsou v deníku. Po dalším povýšení předměty i úkoly zase fungují, pozice na
  jihu a místo na liště se nevrátí.

**Před nasazením M4.16** (klávesy, nastavení v účtu, dojití na dosah dovednosti; protokol v11 a obsah formátu 13
beze změny):

- **Migrace `0016_m4_16_account_settings`** přidá tabulku `account_setting` a sloupec `bug_report.performance`
  a jednou uloží dosavadní výchozí lištu postavám, které vlastní nemají (jeden `INSERT … SELECT`, na počtu
  postav závisí nejvýš vteřiny). Starší server s ní běží dál a tabulku nečte.
- **Návrat ke staršímu image** nic nerozbije: nastavení zůstanou i v prohlížečích. Klient staršího vydání ale
  nastavení verze 7 v prohlížeči nečte a použije výchozí.
- Nové proměnné prostředí nejsou. `/api/settings` jde stejnou cestou jako ostatní API (nginx pouští 32 kB,
  server 24 kB).
- Po nasazení sleduj `ronnage_account_settings_total{result="error"}` (má být nula).

**Před nasazením M4.17** (jde ven spolu s M6.3; protokol v11, obsah formátu 13, žádná migrace ani nová proměnná):

- Mapa, kolize i rozptyl stromů se změnily: server i klient jen z jednoho commitu, jako u M6.3.
- Pozice uložených postav se nemění. Kdo stál na místě, které se zavřelo (tábor v olšinách, čtyři kameny u lávky, tři stromy v kotli,
  kámen v Kupecké soutěsce, kmeny západního pásu olšin), vstoupí do hry v Lipovci (stávající pravidlo pro neprůchozí místo).
- **Změna pro hráče:** kliknutí do minimapy a atlasu už neposílá postavu. Prozkoumaná místa zůstanou, kraje se známým kamenem se odkryjí celé.
- **Návrat ke staršímu image:** s databází se nic nedělá; objevený kámen `olsiny` starší server přeskočí a po novém povýšení zase platí.
- S jediným souborem v `content/zones` se nemění nic; druhá zóna potřebuje jednoznačnou startovní (ADR 0063).

**Před nasazením M4.18** (protokol v11, obsah formátu 13, žádná migrace ani nová proměnná):

- Mapa, rozptyl stromů, tvorové i kresba prasklin se změnily: server i klient jen z jednoho commitu.
- Tvorů je 1 198 místo 645: paměť serveru vyroste asi o 40–70 MB, na 100 hráčů roste průměrný tik asi o 2 ms (limit kontejneru stačí).
- **Změna pro hráče:** postavy, které lištu nikdy neměnily a vznikly od vydání 20261223.1845, mají novou výchozí lištu bez útoku. Uložené lišty zůstanou.
  Špendlíky v atlasu zmizí, záznam v účtu (`pins`) server dál přijímá od starších klientů.
- **Návrat ke staršímu image:** s databází se nic nedělá. Položku „nejlepší lektvar“ čte starší server jako prázdnou pozici a rozdělaný
  počet honu na vzácné zvíře jako nulu; po novém povýšení počet pokračuje, pokud ho starší server mezitím nepřepsal.

**Před nasazením M4.19** (boti serveru, zátěžový test ve hře, síň slávy; protokol v11 a obsah formátu 13 beze
změny):

- **Migrace `0017_m4_19_bots`** jen přidá sloupec `account.kind` a tabulky `bot_profile`, `bot_control` a `bot_load_run`.
  Starší server s nimi běží dál.
- Samotné vydání nic viditelně nezmění. Boty zapne až `BOTS_SERVICE_TOKEN` (aspoň 32 znaků, `openssl rand -hex 32`)
  a `bots` v `COMPOSE_PROFILES`. Pak je ovládá admin ve hře: „Správa hry“ → „Boti“.
- Aktualizuj i `docker-compose.yml`, `docker-compose.prod.yml` a `ops/deploy/check-images.sh`. Přesný postup pro stroj
  bez klonu repozitáře je v [docs/milestones/M4.19.md](docs/milestones/M4.19.md) §13.

**Před nasazením M6.4** (Slaniska, Vraní útesy a Hraniční vrchy; protokol v11, obsah formátu 13, žádná migrace ani nová proměnná):

- Mapa, kolize i rozptyl stromů se změnily: server i klient jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`) jako u M6.3.
- Pozice uložených postav se nemění. Kdo stál na místě, které je teď skalní stěna vrchů (asi 0,4 ha), zábradlí mostu nebo okraj mola,
  vstoupí do hry v Lipovci (stávající pravidlo pro neprůchozí místo).
- **Změna pro hráče:** kdo padne ve Slaniskách nebo na útesech a zná kámen osady, probudí se v ní, ostatní dál v Kotvíně.
- Tvorů v zóně přibylo o 288, střední doba tiku se 100 boty vzrostla asi o 1,7 ms. Paměť serveru roste asi o 30 MiB, limit kontejneru stačí.
- **Návrat ke staršímu image:** s databází se nic nedělá. Postava uložená v nových krajích vstoupí v Lipovci, nové kameny a předměty
  (`item.brine_crystal`, `item.basalt_shard`) starší server nezná a po novém povýšení zase platí.

**Před nasazením 20261225.2030** (M6.7, ovládání prsty; protokol v11, obsah formátu 13, nastavení klienta 7, žádná migrace ani nová proměnná): změnil se jen klient a texty,
postup je stejný jako u 20261225.1200. Volba složeného chatu, použitá páčka a odpověď na nabídku nižší kvality zůstávají v zařízení. Návrat ke staršímu image nic nepotřebuje.

**Před nasazením 20261225.1630** (nové efekty, další útočník; protokol v11, obsah formátu 13, žádná migrace ani nová proměnná): změnil se klient a obsah
(`content/visuals/effects.yaml`), postup je stejný jako u 20261225.1200. Nastavení části `controls` v účtu má formát 2: starší klient ho nepřepíše. Návrat ke staršímu image nic nepotřebuje.

**Před nasazením 20261225.1330** (dvě opravy prstů na iPadu; protokol v11, obsah formátu 13, žádná migrace ani nová proměnná): stejný postup jako u 20261225.1200,
nic navíc.

**Před nasazením 20261228.1200** (opravy z kontroly hry, rychlejší server; protokol v11, obsah formátu 13, nastavení klienta 8, žádná migrace ani nová proměnná):

- Změnil se obsah: server, klient i boti jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`). Soubory `docker-compose*.yml`, `.env` ani skripty v `ops/` se nemění.
- **Úklid** teď maže i relace přihlášení den po jejich vypršení (relace hostů nikdy). První běh po nasazení jich může smazat víc naráz, nikoho to neodhlásí.
- Při výpadku databáze smí údržba i vypnutí čekat na poslední uložení celých `MAINTENANCE_DRAIN_TIMEOUT_S` (20 s).
- Zkouška po vydání: sledovaný úkol „Kdo nespí“ vede ke Kašparovi, obrazovka smrti neslibuje náměstí, `ronnage_tick_duration_ms` v Grafaně klesne.
- **Návrat na 20261228.0800** nic nepotřebuje.

**Před nasazením 20261231.2100** (hra na telefonu, „Uživatelé“ ve „Správě hry“; protokol v11, obsah formátu 13, nastavení klienta 8, bez migrace, žádná nová proměnná):

- Změnil se server, klient i texty: všechny image jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`). Soubory `docker-compose*.yml`, `.env` ani skripty v `ops/` se nemění.
- Záložka „Uživatelé“ jen čte. E-mail v ní uvidí jen role `admin`, do logu ani do auditu se nezapíše, každý dotaz má v auditu řádek.
- Zkouška po vydání: na telefonu se poprvé ukáže uvítání a hra běží naležato, na iPadu a počítači se nezměnilo nic, admin má v F10 záložku „Uživatelé“ a GM ne.
- **Návrat na 20261231.1000** nic nepotřebuje.

**Před nasazením 20261231.1000** (klidný a rychlejší obraz; protokol v11, obsah formátu 13, nastavení klienta 8, bez migrace, žádná nová proměnná):

- Změnil se jen klient a texty, otisk obsahu je ale nový: server, klient i boti jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`). Soubory `docker-compose*.yml`, `.env` ani skripty v `ops/` se nemění.
- Odpověď na nabídku nižší kvality zůstává v zařízení (`ronnage.slow.v1`).
- Zkouška po vydání: běh přes paseku s kamerou nízko a blízko nekýve, u skal (Popelný kotel) není skrz kopec vidět obloha. Na slabém notebooku s vysokou kvalitou přijde asi po 10 až 25 s běhu mimo boj
  nabídka nižší kvality (když postava stojí, neměří se).
- **Návrat na 20261230.1200** nic nepotřebuje.

**Před nasazením 20261230.1200** (tůň Bílé stužky pod vodopádem; protokol v11, obsah formátu 13, nastavení klienta 8, bez migrace, žádná nová proměnná): nic zvláštního. Kdo se odhlásil tam, kde je teď voda, probudí se na břehu.

**Před nasazením 20261230.0730** (neobjevené cestovní kameny nejsou na mapách; protokol v11, obsah formátu 13, nastavení klienta 8, bez migrace, žádná nová proměnná):

- Změnily se texty a klient: server, klient i boti jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`). Soubory `docker-compose*.yml`, `.env` ani skripty v `ops/` se nemění.
- Zkouška po vydání: nová postava má na mapě jen kámen v Lipovci a řádek „17 kamenů zbývá objevit“, správce vidí v atlasu všechny.
- **Návrat na 20261230.0130** nic nepotřebuje.

**Před nasazením 20261230.0130** (cestovní kámen na hradě, vodopády; protokol v11, obsah formátu 13, nastavení klienta 8, bez migrace, žádná nová proměnná):

- Změnila se mapa i obsah: server, klient i boti jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`). Soubory `docker-compose*.yml`, `.env` ani skripty v `ops/` se nemění.
- Zkouška po vydání: na nádvoří hradu stojí kámen „Nádvoří hradu“, po objevení se k němu dá cestovat, po smrti se postava dál probouzí v nejbližší osadě.
- **Návrat na 20261229.2300** nic nepotřebuje: objevený kámen hradu starší server přeskočí a řádek v databázi zůstane.

**Před nasazením 20261229.2300** (nové první oblečení, věty pro chvíli; protokol v11, obsah formátu 13, nastavení klienta 8, bez migrace, žádná nová proměnná):

- Změnil se obsah i soubory klienta: server, klient i boti jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`). Soubory `docker-compose*.yml`, `.env` ani skripty v `ops/` se nemění.
- Zkouška po vydání: nová postava má kabát nebo tuniku se zlatým lemem, v batohu leží Lemovaný kabát, Popeláři a Bdělí mají své staré pracovní oblečení.
- **Návrat na 20261229.1900** nic nepotřebuje, id předmětů ani uložený vzhled postav se nemění.

**Před nasazením 20261229.1900** (štíhlejší postavy, tři dovednosti pod palcem, Toník léčí, opravy hradu, pohled v hlášení, nové hlasy; protokol v11, obsah formátu 13, nastavení klienta 8, migrace **`0027_report_view`**, žádná nová proměnná):

- **Nenasazovat během zálohy:** migrace na ni čeká. Přidává jen tři nepovinné sloupce do `bug_report`.
- Změnil se obsah, mapa i soubory klienta: server, klient i boti jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`). Soubory `docker-compose*.yml`, `.env` ani skripty v `ops/` se nemění.
- **Uložená místa:** kdo se odhlásil ve staré zahradě v příkopu, probudí se vedle ní, většinou v předhradí. Nikdo nic dělat nemusí.
- Zkouška po vydání: v příkopu hradu je voda, na tabletu stojí u Útoku kulaté dovednosti, Toník hodí v boji buchtu a nové hlášení má v `reports show` řádek `view:`.
- **Návrat na 20261228.2300** nic nepotřebuje, starší server si sloupců nevšimne.

**Před nasazením 20261228.2300** (nová podoba postav, dvě zkoušky jen pro správu; protokol v11, obsah formátu 13, nastavení klienta 8, bez migrace, žádná nová proměnná):

- Změnil se obsah i soubory postav: server, klient i boti jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`). Soubory `docker-compose*.yml`, `.env` ani skripty v `ops/` se nemění.
- Zkouška po vydání: host si vytvoří postavu, volba účesu přiblíží obličej a ve světě má postava stejnou tvář. Správa vidí na vrcholu Hlásky zbroj a jelena, hráč nic.
- **Návrat na 20261228.2100** nic nepotřebuje, vzhled uložených postav se nemění.

**Před nasazením 20261228.2100** (hrad Strážov; protokol v11, obsah formátu 13, nastavení klienta 8, bez migrace, žádná nová proměnná):

- Změnil se obsah i mapa: server, klient i boti jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`). Soubory `docker-compose*.yml`, `.env` ani skripty v `ops/` se nemění.
- **Uložená místa:** kdo se odhlásil tam, kde teď stojí zeď nebo skála hradu, probudí se na nejbližším volném místě do 40 m, jinak v Lipovci. Nikdo nic dělat nemusí.
- Zkouška po vydání: od Sedla je vidět hrad, host na 1. úrovni dojde na věž, v síni sedí Nikdo a Rostislav nabízí od 14. úrovně úkol.
- **Návrat na 20261228.1900** nic nepotřebuje. Kdo mezitím stál na hradě, probudí se na zemi pod ním; přijaté úkoly z hradu starší server vynechá.

**Před nasazením 20261228.1900** (tři úpravy obrazovky; protokol v11, obsah formátu 13, nastavení klienta 8, bez migrace, žádná nová proměnná):

- Přibyly texty Novinek, takže je jiný otisk obsahu: server, klient i boti jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`). Soubory `docker-compose*.yml`, `.env` ani skripty v `ops/` se nemění.
- Zkouška po vydání: na iPadu stojí Toník vpravo pod Úkoly, sbalený chat sahá k liště a popisek zkušeností je uprostřed.
- **Návrat na 20261228.1800** nic nepotřebuje.

**Před nasazením 20261228.1800** (družina a Toník; hodnosti IV až VI odpovědi spí; protokol v11, obsah formátu 13, nastavení klienta 8, migrace **`0025_p6_ranks`** a **`0026_kotvin_known`**, žádná nová proměnná):

- Server, klient i boti jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`). Soubory `docker-compose*.yml` ani `.env` se nemění.
- **Migrace** jen vymění kontrolu nad `character.answer_rank` (0 až 3 za 0 až 6), žádný řádek nemění. Čeká na běžící zálohu, proto **nikdy během ní**.
- **Migrace `0026`** zapíše každé dnešní postavě kámen v Kotvíně (jeden řádek v `character_discovery`), protože ho nová postava už od začátku nezná. Starší server řádek nevadí.
- **Družina a Toník** jdou uspat obsahem (`balance.party.enabled`, `balance.companions.enabled` na `false`) a novým sestavením. Z družiny se nic neukládá, po restartu si ji hráči obnoví ťuknutím.
- **Hodnosti pro hráče:** žádná změna, dokud je `open_ranks: 3` v `content/branches.yaml`. Jen odmítnutí kvůli nízké úrovni má nová slova. Opravená chyba, která s hodnostmi nesouvisí: kdo odešel ve chvíli, kdy se ztratila odpověď databáze na zaplacenou svíčku, mohl za tutéž odpověď zaplatit podruhé.
- Zkouška po vydání: správce si půjčí hodnost 6 a vrátí ji; Alžběta hráči se třemi tlačítky nic dalšího nenabídne.
- **Otevírá se jedním číslem:** `open_ranks` 4, 5 nebo 6 a nové vydání serveru i klienta. Zavřít zpátky na 3 jde kdykoli, zaplacené hodnosti počkají.
- **Návrat:** dokud hodnosti spí, je návrat na 20261228.1200 bez práce s databází. **Jakmile se otevřely, nikdy za tohle vydání:** starší server hodnost 4 a vyšší neobnoví, a kdo pak odpoví u lampy, přijde o všechno, co zaplatil.

**Před nasazením 20261228.0800** (G1, hra bez přihlášení; protokol v11, obsah formátu 13, nastavení klienta 8, migrace **`0024_guests`**, nové nepovinné proměnné `GUESTS_MAX` a `GUESTS_PER_DAY`):

- Server, klient i boti jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`). Bez nových řádků v `docker-compose.yml` platí výchozí hodnoty (10 hostů naráz, 200 nových denně), řádky jsou potřeba jen
  pro jiné číslo v `.env`. Zkopíruj nový `ops/backup/restore-test.sh`, zkouška obnovy teď počítá i `guest_control`.
- **Migrace** přidá prázdnou tabulku `guest_control`, dva prázdné sloupce v `email_verification_token`, index a kontroly nad `account`. Žádný řádek nemění. Čeká na běžící zálohu, proto **nikdy během ní**.
- **Hosty zavřeš i za běhu:** „Správa hry“ → „Hráči“ → „Hosté“, přepínač přežije restart. `GUESTS_MAX=0` je vypne celé, i s tlačítkem.
- **Změny pro hráče:** po stisku „Hrát“ se odhlášenému ukáže „Jak chceš hrát?“ a teprve potom přihlášení. Kdo je přihlášený, nepozná nic.
- Zkouška po vydání: v soukromém okně „Hrát“ → „Hrát jako host“ → ve světě, v nabídce je „Založit účet“, chat nejde psát; správce vidí kartu „Hosté“. Úklid hostů: `inventory verify` je i po něm čistý.
- **Návrat na 20261227.1930** je bez práce s databází: hosty starší server odmítne kódem 4007 a jejich postavy počkají. Hráčů s účtem se to netýká.

**Před nasazením 20261227.1930** (hlasy tvorů, učení u Alžběty, bezpečnost; spí první sen a přezky; protokol v11, obsah formátu 13, nastavení klienta 8, migrace **`0023_v3_buckles`**, žádná nová proměnná):

- Změnil se obsah, mapa i assety: server, klient i boti jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`). Soubory `docker-compose*.yml` ani `.env` se nemění.
  Zkopíruj nový `ops/backup/restore-test.sh`, zkouška obnovy teď počítá i `character_buckle`.
- **Migrace** přidá prázdnou tabulku `character_buckle` a rozšíří kontrolu důvodů v `item_ledger`, žádný řádek nemění ani nečte. Čeká na běžící zálohu, proto **nikdy během ní**.
- **Hráči musí obnovit přihlášení?** Ne. Token bez `epoch` platí dál účtům, kterým heslo nikdy nikdo neobnovil, ostatním si klient řekne o nový sám.
- **Změny pro hráče:** tlačítka odpovědi prodává Alžběta, kniha dovedností na ni jen ukazuje. Nová postava se nesmí jmenovat jako správa, stávajících jmen se to netýká.
- Zkouška po vydání: vlk zavrčí, Alžběta má u postavy s odpovědí záložku „Odpověď“, „Správa hry“ má „Úkoly“ a správce vidí vedle kamene U Hlásky (817, 776) teplé místo, hráč ne.
- **Návrat na 20261227.1430** je bez práce s databází: tabulku přezek starší server nečte a tlačítka odpovědi zase prodá kniha. Vrátí se ale mezery z druhé části bezpečnostních oprav.

**Před nasazením 20261227.1430** (Příliv I, díly P1 až P5; protokol v11, obsah formátu 13, nastavení klienta 8, migrace **`0022_p1_tide_finds`**, nová nepovinná proměnná `WORLD_CLOCK_OFFSET_S`, kterou produkce nenastavuje):

- Změnil se obsah, mapa i assety: server, klient i boti jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`). Soubory `docker-compose.yml` a `docker-compose.prod.yml` mají nový řádek
  (`WORLD_CLOCK_OFFSET_S`, v produkci pevně 0): **přenes je na server** před `up -d`. `ops/` se nemění.
- **Migrace** jen rozšíří kontrolu tabulky `character_discovery` o druh `find`, žádný řádek nemění. Čeká na běžící zálohu, proto **nikdy během ní**.
- **Strop úrovně je 23.** Kdo stál na 20, začne dostávat zkušenosti za tvory hned.
- **Bezpečnost** ([přehled](docs/security-2026-12-27.md)): vydání zavírá díru, kterou šlo zvenku zaplnit paměť serveru a ukončit hru všem, i bez účtu. Starší verze ji mají, návrat ji proto znovu otevře.
  Hlídač spojení počítá zásahy v `ronnage_connections_cut_total`; po vydání má zůstat na nule nebo skoro na nule.
- **Z hlášení 27. 12.:** peníze do truhly jsou na dotyku vidět i z vlastní truhly, kamera se oddaluje dvěma prsty, tlačítko odpovědi je dál od „Útok“, strážce na Hlásce má 4 500 života.
- **Uložené pozice:** země na jihu se otevřela, starý kraj se nemění.
- Zkouška po vydání: člun na konci západního mola v Kotvíně vede do Brodce, pod minimapou je řádek s vodou a Vavřinec má pro úroveň 20 po „Posledním uhlíku“ úkol „Světlo, které chodí“.
- **Návrat na 20261227.0700 bere úrovně:** starší obsah končí úrovní 20 a postavu z 21 až 23 uloží jako 20 s nulou zkušeností. Jakmile někdo dosáhne 21, oprav to raději novým vydáním. Když návrat musí být, nejdřív si
  se zastaveným serverem vypiš `id, level, xp` z `character` s `level > 20` a před dalším novým vydáním je vrať. Schéma starší server snese, nálezy v síni slávy počítá jako místa.

**Před nasazením 20261227.0700** (R3.2, zkouška „Dva stíny“, hlášky kolemjdoucích, sopka a úspory baterie; protokol v11, obsah formátu 13, nastavení klienta 8, **žádná migrace** ani nová proměnná):

- Změnil se obsah, mapa i assety: server, klient i boti jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`). Soubory `docker-compose*.yml` ani `ops/` se nemění.
- **Změny pro hráče:** kdo dohrál 7. kapitolu na úrovni 20, má u Alžběty v Lipovci úkol „Dva stíny“. Ostatním se nezmění nic než slova pár lidí, stará lampa na vrcholu Hlásky a svíčka u Oldřicha.
- **Uložené pozice:** stará lampa zavřela metr čtvereční. Kdo by na něm stál, vstoupí na místě návratu.
- Hlasy vyrostly na 6,2 MB (limit 10 MB) a stahují se až po vstupu. Mapa změnila jen výšky kolem Popelného kotle, průchodnost zůstala.
- Zkouška po vydání: u staré lampy se otevře karta se dvěma půlkami a „Zkusit“ zavolá stín.
- **Návrat na 20261226.1700:** databáze se nemění. Kdo odpověděl, nechá si odpověď, tlačítka i zaplacené body, jen je nemůže změnit. Rozdělaný úkol zmizí z deníku a svíčka v batohu nic neumí, dokud se nové vydání nevrátí.

**Před nasazením 20261226.1700** (opravy po 20261226.1030 a spící R3.1; protokol v11, obsah formátu 13, nastavení klienta 8, migrace **`0021_r3_answers`**, žádná nová proměnná):

- Změnil se obsah, mapa i assety: server, klient i boti jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`). Soubory `docker-compose*.yml` ani `ops/` se nemění.
- **Migrace** přidá dva sloupce tabulky `character` (`answer`, `answer_rank`) s výchozí hodnotou. Mění řádky postav, proto **nikdy během běžící zálohy** a před ní záloha jako vždy.
- **Boti:** číslo ve „Správě hry“ teď znamená nejvyšší počet postav, lidí i botů dohromady. Uložená hodnota zůstává, botů proto bude o hrající lidi méně.
- **Uložené pozice:** země se jen otevřela. Čtyři metry čtvereční pod novými kmeny jsou zavřené, kdo by na nich stál, vstoupí vedle.
- Zkouška po vydání: „Správa hry“ → „Super režim“ → „Půjčená odpověď“, tlačítka na liště se změní a „Vrátit“ je vrátí. Nic z toho se neukládá.
- **Návrat na 20261226.1030:** databáze se nemění, starší server nové sloupce nečte. Runa a štít devátého hlasu zůstanou v batohu nebo v ruce, ale nic nedávají, a jejich úkol z deníku zmizí.
  Číslo u botů bere zase jako počet botů.

**Před nasazením 20261226.1030** (R2.4, vrchol Hlásky: oblouky, vlastní strážce, konec 7. kapitoly, sada výstroje; protokol v11, obsah formátu 13, nastavení klienta 8, žádná migrace ani nová proměnná):

- Změnil se obsah, mapa i assety: server, klient i boti jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`). Soubory `docker-compose*.yml` ani `ops/` se nemění.
- **Změny pro hráče:** kdo dohrál první tři úkoly 7. kapitoly, dostane od Ignáce další dva a po nich výměnu tyrkysových uhlíků, které už má. Zakázka „Klid v ležení“ z jeho tabule zmizí
  a komu běžela, tomu bez odměny vypadne z deníku; do pěti denních zakázek se nepočítá. Stádo sedmi krunýřů a turů pod Hláskou stojí o 19 metrů dál.
- Zkouška po vydání: kusy sady umí dát „Dát předmět…“ ve „Správě hry“ (`item.keeper_*`), jedna rána v super režimu ukončí strážce v každé fázi. Přesun postavy správcem její souboj ukončí.
- Souboje a průchody počítají `ronnage_encounters_started_total`, `ronnage_encounters_ended_total`, `ronnage_encounter_won_seconds` a `ronnage_portal_trips_total`, zatím bez panelu v Grafaně.
- **Návrat na 20261226.0730:** s databází se nic nedělá. Kdo se uložil na vrcholu, vstoupí v Lipovci. Nové úkoly a zakázka v deníku chybějí a kusy sady starší verze nezná: zůstanou v batohu
  nebo na těle, ale nic nedávají a postava má místo nich prosté oblečení. Obojí v databázi zůstane a po novém povýšení zase platí. Uhlíky zná i starší verze, vyměnit je na ní nejde.

**Před nasazením 20261226.0730** (R2.3, řetěz událostí „Cizí oheň“, a lišta uprostřed pro prsty; protokol v11, obsah formátu 13, nastavení klienta 8, migrace **`0020_r2_3_event_chain`**, žádná nová proměnná):

- **Nikdy nenasazuj, když běží záloha:** migrace mění tabulku `event_run` a na běžící `pg_dump` čeká. Sama trvá zlomek vteřiny, nic nepřepočítává; přidá tabulku `event_chain` a sloupec `event_run.step`.
- Změnil se obsah a mapa (39 buněk pod vozy skladu v Táboře u Hlásky): server, klient i boti jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`). Zkopíruj i nový
  `ops/backup/restore-test.sh`, zkouška obnovy teď počítá také `event_chain`.
- **Řetěz se po vydání spustí sám**, jakmile je v Popelavé pustině dvě minuty hráč od 15. úrovně. Na vyzkoušení slouží cvičný oheň: `events.js start event.fire_drill` a `events.js stop event.fire_drill`.
- **Návrat ke staršímu image:** s databází se nic nedělá. Starší server tabulku `event_chain` nečte a otevřený řádek řetězu v `event_run` při startu zavře jako prošlý, víkendový násobek XP zůstane.
  Rozdělaná zakázka na řetěz v deníku chybí a tyrkysové uhlíky nezná; obojí v databázi zůstane a po novém povýšení zase platí. Řetěz pak pokračuje od uloženého kroku, po víc než půl hodině odpočívá.
- Ruční rollback migrace starší image nepotřebuje. Postup je v hlavičce jejího SQL; kdo ho udělá, smaže i její řádek z `drizzle.__drizzle_migrations`, jinak se příště znovu nespustí.

**Před nasazením 20261226.0230** (R2.2 Popeláři a větší lišta pro prsty; protokol v11, obsah formátu 13, nastavení klienta 8, žádná migrace ani nová proměnná): stejný postup jako u 20261225.1200.

- **Návrat ke staršímu image** nic nepotřebuje, úkoly 7. kapitoly a šátky zůstanou v databázi. Kdo ale na starším serveru změní lištu, přijde na ní o dovednosti 16., 18. a 20. úrovně.
  Před dalším povýšením proto se zastaveným serverem spusť `UPDATE character SET skills_offered = 8 WHERE skills_offered > 8;` ([bar.md](docs/modules/bar.md)).

**Před nasazením 20261225.2330** (R2.1, nové souboje; protokol v11, obsah formátu 13, nastavení klienta 8, migrace **`0019_r2_hotbar_pages`**, žádná nová proměnná):

- **Nikdy nenasazuj, když běží záloha:** migrace mění tabulky `character` a `character_hotbar` a na běžící `pg_dump` čeká. Sama trvá zlomek vteřiny, nic nepřepočítává.
- Postavy od 10. úrovně dostanou při prvním vstupu nové dovednosti na volná místa uložené lišty, každou jednou.
- **Návrat ke staršímu image:** nic se nedělá. Starší server čte jen prvních deset pozic; když na něm hráč lištu změní, přijde o druhou stránku i o nové dovednosti
  na první. Po dalším vydání mu je lišta nabídne znovu ([bar.md](docs/modules/bar.md)). Starší klient nezná nastavení verze 8:
  do dalšího vydání ukazuje výchozí klávesy a kvalitu, kamera, zobrazení a zvuk se vrátí z účtu.

**Před nasazením 20261225.1200** (opravy pro iPad, odlesky v dešti; protokol v11, obsah formátu 13, žádná migrace ani nová proměnná):

- Změnil se jen klient a texty: server, klient i boti přesto jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`).
- **Změna pro hráče:** ikona hry na ploše iPadu si jednou řekne o přihlášení. V Safari zůstane všechno, jak je.
- **Návrat ke staršímu image:** nic se nedělá.

**Před nasazením M6.5** (20261225.1100; truhly, viditelná výbava, lidé na cestách, namluvené pozdravy; protokol v11, obsah formátu 13, nastavení klienta verze 7,
migrace **`0018_m6_5_chests`**, žádná nová proměnná ani tajemství):

1. **Nikdy nenasazuj, když běží záloha.** Migrace mění tabulky předmětů a účetní knihy a na běžící `pg_dump` čeká. Server do té doby nenaslouchá a hra stojí.
   Zálohu si proto udělej sám těsně předem a počkej na její konec (`docker compose --profile backup run --rm -e BACKUP_ONCE=1 backup`), pravidelná běží
   každých `BACKUP_INTERVAL_S` a začátek i konec píše do `docker compose logs backup`.
2. **Před vydáním** ještě na starém image `docker compose exec server node dist/inventory.js verify`: musí skončit nulou, jinak nejdřív najdi příčinu.
3. Ohlas údržbu a nasaď server, klienta i boty z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`): změnil se obsah, mapa (6 buněk) i assety. Boti ze staršího
   image by lidi na cestách neznali. Soubory `docker-compose*.yml` se nemění. Zkopíruj jen nový
   `ops/backup/restore-test.sh`, zkouška obnovy teď počítá i truhly.
4. Migrace je jedna transakce a nic nepřepočítává. Na zkoušku trvala 3 s pro 200 tisíc předmětů a 2 miliony řádků knihy; přerušená nenechá nic a další start ji udělá znovu.
5. **Hned po vydání a znovu za den** `inventory verify`: teď počítá postavy, truhly i přesuny mezi nimi, `inventory show <postava>` ukáže obě truhly.

- **Změny pro hráče:** v každé osadě má někdo truhly (vlastní a společnou pro postavy účtu, ukládat do společné jde od 5. úrovně). Přilbu nebo kápi, se kterou obě povolání
  začínají, je vidět a jde skrýt okem v okně Postava nebo v Nastavení → Rozhraní. Osm lidí stojí jinde: Radim, Božena a Vesna v Lipovci, Dorota v Rákosné, Oldřich v táboře
  U Hlásky, Stela, Markéta a Nela v Kotvíně. Přibylo devět strážných a pět lidí, kteří chodí mezi osadami, ty ukazuje mapa tam, kde právě jsou.
- **Hlasy:** nový posuvník „Hlasy“ v Nastavení → Zvuk (výchozí 85 %). Klipy (4,6 MB) se stahují jen u člověka, ke kterému hráč přijde. Nahrávky i malované obrázky smí
  sloužit jen nekomerčně ([ADR 0086](docs/adr/0086-voices.md)).
- **První vstup do světa:** skupiny `lobby` a `world` se startovní výbavou mají 3,9 MB z povolených 5 MB. S obyvateli Lipovce a prázdnou mezipamětí jde po síti
  12,1 MB (strážce) a 11,9 MB (mág) proti dosavadním 11,3 MB; hudba a zvuky z toho mají 4,6 MB (měření v [M6.5 §3.18](docs/milestones/M6.5.md)).
- `GET /api/characters` čte jedním dotazem navíc nasazené předměty postav; když selže, seznam přijde bez nich a v logu je „equipment of the character list not read“.
- **Kdyby truhly zlobily,** `balance.chest.enabled: false` v obsahu a nové vydání je celé skryje. Co v nich leží, zůstane.
- **Návrat ke staršímu image:** s databází se nic nedělá, starší server s ní běží dál. Věci a zlaťáky v truhlách počkají, dokud se nová verze nevrátí, a nikdo k nim do té doby nemůže.
  Starý `inventory verify` mezitím hlásí **falešné** nesoulady u každého, kdo něco uložil, a starý `inventory economy` počítá peníze v truhlách jako pohyb peněz: neopravuj podle nich nic.
  Volba skryté přilby zůstane v účtu a starší klient si jí nevšímá.

**Před nasazením 20261225.0800** (okno rozhovoru se záložkami; protokol v11, obsah formátu 13, žádná migrace ani nová proměnná):

- Změnil se klient, texty a zacházení serveru se spojením k databázi: server, klient i boti jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`).
- Spojení, jehož transakce neskončila (databáze na chvíli neodpovídala), server zavře a nevrací ho do zásoby. Dřív se tak mohla zapsat půlka změny.
- **Změna pro hráče:** číslice 1–3 v rozhovoru přepínají záložky, řádky se vybírají šipkami a klávesou pro mluvení.
- **Návrat ke staršímu image:** nic se nedělá.

**Před nasazením M4.20** (20261225.0430, přestavba kódu, jména Pocestných; protokol v11, obsah formátu 13, žádná migrace ani nová proměnná):

- Obsah se změnil jen o texty a jména botů: server, klient i boti jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`).
- Server při startu jednou přejmenuje boty, jejichž jméno není v `content/bots.yaml`; v logu je řádek „bots: names from the list“.
- Vypnutí serveru čeká i na zápis batohu, který spustil jeho poslední krok, nejdéle do dosavadního limitu `MAINTENANCE_DRAIN_TIMEOUT_S`.
- **Návrat ke staršímu image:** s databází se nic nedělá, boti si nechají nová jména.

**Před nasazením 20261224.1900** (připomínky z hraní; protokol v11, obsah formátu 13, žádná migrace ani nová proměnná):

- Mapa a kolize beze změny, místa tří silných tvorů v Zelené úžlabině ano: server i klient jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`).
- **Změna pro hráče:** odhlásit se jde jen z úvodní obrazovky a s potvrzením; ze světa vede cesta přes Opustit svět.
- Aplikace pro Mac a Windows mluví o „Zpětné vazbě“ až s dalším sestavením aplikace.
- **Návrat ke staršímu image:** nic se nedělá.

**Před nasazením 20261224.1400** (totemy síně slávy; protokol v11, obsah formátu 13, žádná migrace ani nová proměnná):

- Mapa a kolize se změnily (čtyři buňky na totem, jinde nic): server i klient jen z jednoho commitu (`RONNAGE_TAG`, `check-images.sh`).
- Kdo stál přesně na místě totemu, vstoupí do hry v Lipovci (stávající pravidlo pro neprůchozí místo).
- **Změna pro hráče:** Síň slávy není v herní nabídce, otevírá se u totemu v osadě.
- **Návrat ke staršímu image:** nic se nedělá.

**Před nasazením aplikace ke stažení** (macOS a Windows, [ADR 0054](docs/adr/0054-desktop-shell.md); bez migrace,
protokol i formát obsahu beze změny). Bez kroků 1 a 3 se nestane nic: hra běží jako dřív a tlačítko se neukáže.

1. **Image s balíčky** postav na GitHubu: Actions → **Build Desktop App** → Run workflow na `main` (asi 15 minut,
   asi 0,40 USD; jinou větev než `main` odmítne). Vznikne `ghcr.io/elvisek2020/web-ronnage-elvisek-cz-downloads:<verze aplikace>`; verzi
   ukáže souhrn běhu. Je soukromý jako ostatní, stačí stávající přihlášení stroje do GHCR.
2. **Vydání hry s touto změnou** musí běžet (nginx klienta s `/download/`). Na serveru nejdřív aktualizuj
   `docker-compose.yml` a `docker-compose.prod.yml` (`git pull`, a kde není klon repozitáře, nahraj oba ručně a porovnej
   SHA-256): klient dostane novou síť `ronnage_downloads` a jeho kontejner se vytvoří znovu, což
   odpojí hráče na pár sekund. Udělej to proto spolu s vydáním hry v ohlášené údržbě.
3. V `.env` přidej profil a verzi:

   ```bash
   COMPOSE_PROFILES=backup,downloads      # co tam už je, nech; oddělovač je čárka
   RONNAGE_DOWNLOADS_TAG=1.0.0
   ```

4. `docker compose pull && sh ops/deploy/check-images.sh && docker compose up -d` (když už vydání hry běží, stačí
   `docker compose pull downloads && docker compose up -d downloads`). Image zabere asi 350 MB.
5. **Kontrola:**

   ```bash
   docker compose ps downloads                                             # healthy
   curl -s https://ronnage.elvisek.cz/download/latest.json                 # verze a tři balíčky
   curl -sI https://ronnage.elvisek.cz/download/RonnAge-1.0.0-mac-arm64.dmg  # 200, attachment, immutable
   ```

   Na úvodní obrazovce je pod nabídkou „Stáhnout aplikaci“. Hráčům pošli `https://ronnage.elvisek.cz/download/`
   (na telefonu a Linuxu tam uvidí jen řádek, že aplikace je pro Mac a Windows).
   Jednou soubor opravdu stáhni přes veřejnou adresu a porovnej součet s `/download/SHA256SUMS`.

- **Další verze aplikace:** nový běh workflow, změna `RONNAGE_DOWNLOADS_TAG`, `docker compose pull downloads && docker
compose up -d downloads`. Hry se to nedotkne, jen se přeruší právě běžící stahování.
- **Návrat ke starší verzi aplikace:** starší číslo v `RONNAGE_DOWNLOADS_TAG` a stejný příkaz.
- **Vypnutí:** `docker compose --profile downloads rm -sf downloads` a `downloads` pryč z `COMPOSE_PROFILES`. Tlačítko
  zmizí při dalším zobrazení úvodní obrazovky.
- **Návrat ke staršímu vydání hry** nic zvláštního nechce; starší klient o `/download/` neví a tlačítko nemá.
- Když `docker compose pull` hledá tag `set-RONNAGE_DOWNLOADS_TAG`, chybí v `.env` verze.
- Stahování má limity (`apps/client/nginx/nginx.conf`): 3 najednou z adresy, 12 celkem, 3 MB/s každé.

**Před nasazením M4.13 + M4.14 + M4.15** (jedno společné vydání: boje se zvěří, víc tvorů a širší
rozhraní; okno Postava, dvě obrazovky lobby, náklon kamery 10–90° a mapa na `M`; zvuk v Safari,
načítací obrazovka, dlouhé cesty, super režim a malované ikony; protokol v10, obsah formátu 12,
nastavení klienta verze 6):

- **Žádná migrace, nová proměnná prostředí ani změna nginx.** Návrat ke staršímu image je bez ručních
  kroků (server i klient mají obsah ve svém image, nasazuj a vracej je společně; nic se neukládá jinak).
- **Otevřené záložky se samy neodpojí** (protokol se nemění), starý klient ale nezná názvy nových tvorů
  a nemá nové okno. Po nasazení ohlas hráčům obnovení stránky. Přemapované klávesy `C`, `I` a `M` jim
  zůstanou, stejně jako prozkoumaná místa na mapě.
- **Zátěž:** zóna má 565 tvorů místo 325 (strop 600 hlídá `content:check`). Po nasazení sleduj
  v Grafaně dobu ticku a `ronnage_mobs_dormant{zone}` (bez hráčů spí aspoň 95 % tvorů).
- **Boj:** `balance.regen.mob_hp_pct_per_s` je 0,05 (dřív 0,1) a `balance.ai.chase` je nové povinné
  pole; bez něj server s vlastním bundlem nenastartuje.
- **Dlouhé cesty (M4.15):** klient v záložce otevřené před nasazením s nimi nepočítá (vlaječka cíle,
  navazující úseky), i proto ohlas hráčům obnovení stránky. Po nasazení sleduj
  `ronnage_tick_duration_ms` a `ronnage_path_search_tick_ms`; nouzově jde dlouhé cesty vypnout odebráním
  `balance.movement.route` a novým buildem.
- **Super režim (M4.15)** mají hned všichni s rolí `gm` a `admin`. Zapnutí i vypnutí najdeš v
  `moderation audit` jako `super_mode`; XP a kořist z takových zabití zůstávají.
- **Ikony (M4.15):** `/game/icons/**` je 84 nových souborů (0,5 MB) v image klienta. Jsou vlastní dílo
  projektu s vyhrazenými právy (dnes `LicenseRef-RonnAge-NC`, `content/licenses/ronnage-painted-icons.txt`).

**Před nasazením M4.9 + M4.10 + M4.11 + M4.12 + M6.2** (jedno společné vydání: dávka rozhraní
a lobby, automatické sbírání kořisti, předměty na liště a správcovské menu, HUD v2 a mazání
postav, „Správa hry“ 2 a větší svět; protokol v10, obsah formátu 11, nastavení klienta verze 6):

- **Zálohuj těsně před `docker compose up -d`**:
  `docker compose --profile backup run --rm -e BACKUP_ONCE=1 backup`. Je to jediná rychlá cesta
  zpět (viz „Návrat ke staršímu image“ níže).
- **Migrace** se spustí samy při startu serveru v tomto pořadí a nic nedopočítávají:
  1. `0011_m4_10_hotbar_items`: kontrola `character_hotbar_type_ck` dovolí typ řádku `item`
     (předmět na liště). Uložené lišty postav zůstávají (pozice 6–10 prázdné), postavy bez uložené
     lišty dostanou celou výchozí; tabulka už pozice 0–11 dovoluje.
  2. `0012_m6_2_discovery`: jen přidá tabulku `character_discovery` (objevené cestovní kameny
     a místa, mazaná s postavou).
  3. `0013_m4_11_character_delete`: přidá sloupec `character.deleted_at` (stávající postavy zůstanou
     živé) a unikátní index jména `character_name_key_uq` nahradí částečným
     `character_name_key_live_uq … WHERE deleted_at IS NULL`.
- **Návrat ke staršímu image po migraci se nepodporuje.** Server z doby před M4.11 o sloupci
  `deleted_at` neví: smazané postavy by znovu ukázal a pustil do světa a obsazené jméno by místo
  `409 name_taken` skončilo chybou 500. Bezpečné cesty jsou dvě: nasadit opravu dopředu, nebo
  zastavit server a obnovit zálohu pořízenou před nasazením (postup výše; ztratí se vše, co se od
  té doby nahrálo). Kdo přesto musí vrátit jen image, udělá ručně v tomto pořadí: (1) rollback
  `0013` podle hlavičky SQL a ADR 0042 – jen dokud žádné dva řádky nesdílí `name_key` (jinak
  napřed přejmenovat smazané duplicity), smazat `character_name_key_live_uq`, vytvořit
  `character_name_key_uq`, odebrat `deleted_at` a smazat řádek této migrace
  z `drizzle.__drizzle_migrations`, jinak se při dalším nasazení znovu nespustí; (2) smazat
  z `character_hotbar` řádky typu `item` (starší server by je jen ukázal jako prázdnou pozici).
  Širší kontrolu z `0011` nech být: staršímu serveru nevadí a `0011` by se při dalším nasazení
  znovu nespustila. Tabulku `character_discovery`
  starší image ignoruje. Postava uložená za hranicí staré zóny (x nebo z nad 256 m) se ale objeví
  na spawnu v Lipovci a její pozice se ztratí.
- **Protokol v10:** otevřené záložky s klientem nočního vydání (v9) po nasazení dostanou při
  vstupu 4001 `error.outdated_client` a musí se znovu načíst (obnovení stránky stáhne nový
  klient). Odmítnutý pohyb vsedě (M4.9) jde ve stávajících zprávách (`move_rejected immobile`,
  `combat_rejected` / `loot_rejected out_of_range`) s textem `error.sit_stand_first`.
- **Obsah formátu 11** (server ho čte při startu z bundlu): `character.max_per_account` 3,
  `skills.hotbar_slots` 10, nová povinná pole `balance.loot.auto_pickup_radius_m` 3,5
  (automatické sbírání), `balance.loot.expiry_warning_s` 5 (blikání před zmizením)
  a `balance.ui.loot_label_radius_m` 6; kořist má ochranu `protect_s` 10 s (dříve 30 s) a zmizí
  po `despawn_s` 15 s (dříve 120 s), takže `loot_claim` zůstává malá. Předvolby délek v okně
  „Správa hry“ (`gm.mute_presets_minutes`, `gm.ban_presets_days`, `gm.maintenance_presets_minutes`
  v `content/moderation.yaml`) jsou nepovinné.
- **Žádná nová proměnná prostředí** ani změna nginx nebo CSP. Nový koncový bod `DELETE
/api/characters/:characterId` (Bearer, ověřený e-mail, limit 10 za 600 s na účet násobený
  `HTTP_RATE_LIMIT_SCALE`, v produkci 1) jde stávajícím prefixem `/api/`; správcovské menu ohlašuje
  údržbu přes stejnou databázovou tabulku jako `maintenance.js` (projeví se hned).
- **Role zkontroluj před nasazením (M4.12):** stávající účty s rolí `gm` získají ve hře zákaz hry
  (ban a unban hráčů) a čtení hlášení chyb, admin i nad účty `gm`. Kdo tato práva mít nemá, toho
  sesaď: `docker compose exec server node dist/moderation.js role <Jméno> player`. Správce vypíše
  dotaz
  `SELECT a.role, c.name FROM account a JOIN character c ON c.account_id = a.id WHERE a.role <> 'player'`.
- **Nastavení klienta** se samo převede na verzi 6 ve dvou krocích jedné migrace: klávesy
  `6`–`9` a `0` pro pozice lišty 6–10 (M4.9), pak `autoLoot` zapnuté a `F10` pro okno „Správa
  hry“ (`admin_menu`, M4.10); nová klávesa se přiřadí jen tehdy, když ji nemá jiná akce. Pole
  `interface.showStatus` (stavový box vlevo nahoře, M4.11) se doplní výchozí hodnotou zapnuto.
  Samostatné okno „Ovládání“ zmizelo, klávesy jsou v Nastavení na záložce „Ovládání“.
- **Větší svět (M6.2):** zóna je pořád jedna (`zone.greenhollow`), jen má 1024 × 1024 m místo
  256 × 256 m; stará úžlabina zůstává na souřadnicích 0–256 m, takže uložené pozice postav platí
  dál a nic se nepřepočítává.
- **Paměť serveru:** mapa zóny teď potřebuje víc paměti, při 100 botech rozběhnutých po světě
  (`pnpm loadtest -- --bots 100 --spread`) má proces serveru ve špičce asi 320 MiB RSS (s pobřežím M6.3 asi 360–430 MiB). Limit
  kontejneru `mem_limit` 1 GB stačí, nesnižuj ho.
- **Nové metriky:** `ronnage_stand_first_refusals_total{intent}` (`move`, `steer`, `attack`,
  `pickup`; v Grafaně panel 66 se sezením), `ronnage_loot_pickups_total{mode}` (`auto`, `manual`;
  panel 67 „Sebraná kořist (auto / ručně)“ v řádku „Kořist a inventář“),
  `ronnage_characters_deleted_total{result}` (panel 11 vedle vytvořených postav) a za M6.2 (řádek
  „Svět a cestování (M6.2)“, panely 69–73) `ronnage_discoveries_total{kind}`,
  `ronnage_respawn_points_total{point}`, `ronnage_waystone_travels_total{result}` (`arrived`,
  `interrupted`, `rejected`), `ronnage_waystone_rejects_total{reason}`,
  `ronnage_discovery_write_failures_total` (má být 0: objevy se nepodařilo zapsat do databáze,
  server je drží v paměti a zkouší je uložit při každém autosave, restart by je ztratil),
  `ronnage_mobs_dormant{zone}` (spící moby daleko od hráčů) a `ronnage_path_window_cells{zone}`
  (velikost okna hledání cesty).

**Před nasazením M4.8** (ovládání myší a sezení, vychází v jednom vydání s P1.2, M5 a M7, protokol v9,
obsah formátu 10 společně s M5 a M7):

- Žádná nová proměnná ani migrace. Otevřené záložky se starším klientem (protokol v7) po nasazení
  dostanou při vstupu `error.outdated_client` a načtou se znovu. Uložené nastavení klienta se samo
  převede na verzi 4 (klávesa `V` pro sezení, pokud ji hráč nemá přiřazenou jinde; od M4.8.1
  stejně `H` pro skrytí chatu); ve společném vydání s M5 a M7 rovnou na verzi 5.
- Nové metriky `ronnage_sit_requests_total{result}` a `ronnage_stand_ups_total{reason}`.
- M4.8.1: běh je 9 m/s (`run_factor` 1,8 v obsahu, server ho čte při startu z bundlu), protokol
  se nemění.

**Před nasazením M5** (kořist, inventář a výbava; noční vydání spolu s M4.8, P1.2 a M7, protokol v9,
obsah formátu 10):

- Žádná nová povinná proměnná. Migrace `0007_m5_inventory` se spustí sama při startu serveru:
  sloupce `character.currency`, `inventory_version` a `starter_kit_at` a tabulky `item_instance`,
  `item_ledger` (účetní kniha, trigger zakáže úpravy, mazání i `TRUNCATE`) a `loot_claim`. Nic se
  nedopočítává: každá postava (i stará) dostane startovní výbavu při prvním vstupu po nasazení.
  Volitelně `LOOT_CLAIM_RETENTION_DAYS` (tabulka výše).
- Migrace jen přidává, takže návrat ke staršímu image je možný (starší server nové sloupce
  a tabulky ignoruje, inventář jen neuvidí).
- Otevřené záložky se starším klientem po nasazení dostanou při vstupu `error.outdated_client`
  a načtou se znovu. Uložené nastavení klienta se samo převede na verzi 5 (jedno zvýšení s M7):
  klávesa `G` pro sebrání a `I` pro inventář, pokud je hráč nemá přiřazené jinde (jinak zůstanou
  nepřiřazené a jde je nastavit v Nastavení → Ovládání).
- Po nasazení zkontroluj `docker compose exec server node dist/inventory.js verify` (účetní kniha
  sedí s inventáři, návratový kód 0).

**Před nasazením M7** (dovednosti a lišta akcí; noční vydání spolu s M4.8, P1.2 a M5, protokol v9,
obsah formátu 10):

- Žádná nová proměnná. Migrace `0009_m7_character_hotbar` se spustí sama při startu serveru (po
  `0007_m5_inventory` a `0008_p1_2_maintenance_telemetry`): tabulka `character_hotbar` (lišta
  postavy, mazaná s postavou). Postavy bez řádků mají výchozí lištu, nic se nedopočítává.
  Otevřené záložky se starším klientem (protokol v7) po nasazení dostanou při vstupu
  `error.outdated_client` a načtou se znovu. Uložené nastavení klienta se samo převede na verzi 5
  (jedno zvýšení s M5: klávesy `1`–`5`, `K`, `T`, `G` a `I`, pokud je hráč nemá přiřazené jinde).
- Nové metriky `ronnage_skill_uses_total{skill,result}`, `ronnage_mob_skill_uses_total{skill}`,
  `ronnage_skill_casts_total{result}`, `ronnage_cast_interrupts_total{reason}`,
  `ronnage_effects_applied_total{kind}` a `ronnage_hotbar_sets_total{result}`.

**Před nasazením M4.7** (chat a moderace; vychází společně s M4.6, protokol v7):

- Žádná nová povinná proměnná. Migrace `0006_m4_7_chat_moderation` se spustí sama při startu
  serveru: sloupec `account.role` (všichni dosavadní hráči dostanou `player`) a tabulky
  `account_block`, `account_sanction`, `player_report` a `gm_audit` (audit chrání trigger, který
  zakáže úpravy i mazání). Volitelně `MODERATION_POLL_INTERVAL_S` a
  `PLAYER_REPORT_RETENTION_DAYS` (tabulka výše).
- Otevřené záložky se starším klientem po nasazení dostanou při vstupu `error.outdated_client`
  a načtou se znovu.
- Po startu jmenuj prvního správce:
  `docker compose exec server node dist/moderation.js role <Jméno postavy> gm` (nebo `admin`).
  Role se projeví hned u dalšího příkazu `/gm` (server ji čte z databáze u každého příkazu).

CI (job `backup-restore`) tento postup ověřuje skriptem `restore-drill.sh`: do živé databáze
přidá tabulku s cizím klíčem na `account` a řádek migrace (simulace novějšího schématu), pustí
`restore.sh` a zkontroluje, že počty řádků, migrací, cizích klíčů a indexů odpovídají záloze.

### Hlášení chyb (P1)

Hráč pošle hlášení z herní nabídky (`Esc` → „Zpětná vazba“). Ukládá se účet, postava (jen
vlastní), popis, kategorie, verze klienta i serveru, zóna, pozice, velikost okna, User-Agent
a posledních až 20 chyb z konzole klienta, od M4.16 i měření z „Monitoru výkonu“, když je zapnutý, od migrace `0027_report_view` i úroveň a povolání postavy a pohled v číslech (kamera, denní doba, počasí, moře, kvalita, otevřená okna, vybraný tvor), nikdy obrázek (e-maily a tokeny se v textech nahradí `[email]`
a `[token]`); IP adresa ani e-mail ne ([ADR 0019](docs/adr/0019-bug-reports.md)). Po
`BUG_REPORT_RETENTION_DAYS` (90 dní) je smaže úklid serveru. Od M4.12 je správce (`gm` i `admin`)
čte a třídí přímo ve hře: okno „Správa hry“ (`F10`) → záložka **Hlášení chyb** (filtr stavu
s počty, stránkování, detail, „Označit jako přečtené / vyřešené“, „Vrátit mezi nová“; odznak =
počet nových; každé čtení i změna stavu je v auditu, [ADR 0045](docs/adr/0045-admin-tools-ban-bug-inbox.md)).
Tentýž pohled otevře tlačítko „Otevřít tento pohled“, nebo adresa z řádku `open` příkazu `show`, připsaná za adresu hry (i vývojové).
Čtení přes CLI v kontejneru serveru funguje dál:

```bash
docker compose exec server node dist/reports.js list                 # nová hlášení (výchozí 20)
docker compose exec server node dist/reports.js list --status all --limit 50
docker compose exec server node dist/reports.js show ab12cd34        # celé hlášení podle čísla
docker compose exec server node dist/reports.js mark ab12cd34 resolved   # new | seen | resolved
docker compose exec server node dist/reports.js stats                # počty podle stavu
docker compose exec server node dist/reports.js purge --days 90      # ruční úklid
pnpm --filter @ronnage/server reports list                           # vývoj (DATABASE_URL z .env)
```

`--json` vypíše jeden JSON dokument. Návratové kódy: 0 v pořádku, 1 chyba (nenalezeno,
nejednoznačné číslo, databáze), 2 špatné použití. Řídicí znaky z textů hráčů se z výpisu
odstraní, takže je bezpečný pro terminál. `purge` bez `--days` použije
`BUG_REPORT_RETENTION_DAYS` (jinak 90); `--days` jde ručně i pod 7 dní (např. smazání na žádost).
Totéž v SQL
(`docker compose exec postgres psql -U ronnage -d ronnage`):

```sql
SELECT left(id::text, 8) AS ref, created_at, status, category, client_version, zone_id,
       left(replace(description, E'\n', ' '), 80) AS description
FROM bug_report WHERE status = 'new' ORDER BY created_at DESC LIMIT 20;
UPDATE bug_report SET status = 'resolved', status_changed_at = now(), version = version + 1
WHERE id::text LIKE 'ab12cd34%';
DELETE FROM bug_report WHERE created_at < now() - interval '90 days';   -- ruční úklid
```

### Moderace (M4.7)

Hráči se brání sami: blokováním (kliknutí na jméno v chatu nebo `/block Jméno`, nejvýš 100 účtů,
spravuje se v nastavení chatu) a nahlášením (kategorie spam, obtěžování, nenávist, podvádění,
nevhodné jméno, jiné a nepovinná poznámka). K nahlášení se uloží až 20 posledních řádků
nahlášené postavy z posledních 15 minut (z šepotů jen ty mezi ní a nahlašujícím); jinak se chat
nikam neukládá. Správce s rolí `gm` nebo `admin` píše do chatu:

| Příkaz                          | Co udělá                                                      |
| ------------------------------- | ------------------------------------------------------------- |
| `/gm kick Jméno [důvod]`        | odpojí postavu (kód 4009, hráč se může hned vrátit)           |
| `/gm mute Jméno minuty [důvod]` | umlčí celý účet (1 minuta až 7 dní)                           |
| `/gm unmute Jméno`              | zruší umlčení                                                 |
| `/gm announce text`             | oznámení celé zóně v záložce Systém                           |
| `/gm tp Jméno`                  | přesun správce k postavě                                      |
| `/gm summon Jméno`              | přivolání postavy ke správci (ukončí její souboj se strážcem) |

Od M4.10 má správce totéž i v **okně „Správa hry“** (položka herní nabídky na `Esc`, klávesa
`F10`; hráč ho nevidí): karta Hráči (seznam postav online v zóně přes nový příkaz `who`
s úrovní, oblastí, rolí a umlčením; akce teleport, přivolání, umlčení na 15 min nebo vlastní dobu,
zrušení umlčení, vykopnutí s potvrzením, dar předmětu z katalogu), Oznámení, Události (invaze,
násobek XP) a Údržba (jen `admin`, viz [Údržba](#údržba-p12)). Každá akce je běžný `gm_command`
s kontrolou role v databázi a záznamem v auditu (i dotaz `who`), seznam se nikdy sám neobnovuje
([ADR 0037](docs/adr/0037-admin-menu.md)).

Od M4.12 ([ADR 0045](docs/adr/0045-admin-tools-ban-bug-inbox.md)) dá správce v okně i **zákaz hry
(ban)** na 1–3650 dní nebo natrvalo s povinným důvodem a zase ho zruší (unban), umlčí a odumlčí
i postavu mimo hru a pole „Hráč podle jména“ ukáže stav účtu a posledních 10 sankcí. Když jméno
měla dřív smazaná postava jiného účtu, okno na to upozorní a sankce jde na účet, který je
v kartě hráče a v dialogu vidět. Ban a unban
smějí `gm` i `admin`, vždy jen na účet s nižší rolí a nikdy na vlastní účet; zabanovaný účet se
odpojí hned (4008), ne až pollem. V chatu `/gm ban` není (jen dialog s potvrzením). Záložka
**Hlášení chyb** čte hlášení hráčů (viz [Hlášení chyb](#hlášení-chyb-p1)) a mění jejich stav
(`gm` i `admin`, auditováno).

GM nemůže zasáhnout jiného GM ani admina, admin může GM. Trvalé umlčení a role jsou jen
v operátorském CLI v kontejneru serveru, ban je tam taky (čte jen `DATABASE_URL`, výpisy nikdy
neukazují e-maily):

```bash
docker compose exec server node dist/moderation.js reports list               # nová nahlášení (výchozí 20)
docker compose exec server node dist/moderation.js reports list --status all --limit 50
docker compose exec server node dist/moderation.js reports show ab12cd34      # i kontext chatu
docker compose exec server node dist/moderation.js reports resolve ab12cd34 actioned --note "umlčen"
docker compose exec server node dist/moderation.js mute Jméno --minutes 60 --reason "spam"
docker compose exec server node dist/moderation.js mute Jméno --permanent     # trvalé umlčení (do unmute)
docker compose exec server node dist/moderation.js unmute Jméno
docker compose exec server node dist/moderation.js ban Jméno --days 7 --reason "obtěžování"
docker compose exec server node dist/moderation.js ban email:hrac@example.test --permanent
docker compose exec server node dist/moderation.js unban Jméno
docker compose exec server node dist/moderation.js role Jméno gm              # player | gm | admin
docker compose exec server node dist/moderation.js sanctions Jméno            # historie umlčení a banů
docker compose exec server node dist/moderation.js audit --limit 50           # kdo co udělal (i --target Jméno)
pnpm --filter @ronnage/server moderation reports list                         # vývoj (DATABASE_URL z .env)
```

Cíl je jméno postavy, `email:<adresa>` nebo `account:<uuid>`; `--operator <jméno>` zapíše do
auditu `cli:<jméno>`. `--json` vypíše jeden JSON dokument, návratové kódy 0 v pořádku, 1 chyba,
2 špatné použití. Ban hned zablokuje přihlášení i obnovu relace (403 `account_banned`) a zneplatní
všechna přihlášení účtu; hráče, který je právě ve hře, odpojí kódem 4008 nejpozději do
`MODERATION_POLL_INTERVAL_S` (15 s), stejně tak se do hry dostane umlčení nebo změna role z CLI.
Ban i `/gm kick` platí i pro hráče, kterému zrovna vypadlo spojení: postava hned zmizí a obnovení
spojení server odmítne (obnovení jinak neprochází kontrolou banu při připojení).
Ban roli účtu nemění (po `unban` má správce svou roli zpět; trvale ji odeber přes `role Jméno
player`): zabanovaný `gm`/`admin` přijde o GM příkazy hned při dalším z nich (`forbidden`
a odpojení 4008, i když je poll vypnutý), nejpozději pollem. Povýšení na `gm`/`admin` se do
běžícího spojení dostane pollem (do `MODERATION_POLL_INTERVAL_S`); do té doby server příkazy
hráče odmítá bez dotazu do DB a odmítnutí loguje nejvýš jednou za minutu na účet.
Pro okamžitý zásah ve hře má správce `/gm kick`. Vyřízená nahlášení smaže úklid po
`PLAYER_REPORT_RETENTION_DAYS` (180 dní). Totéž v SQL
(`docker compose exec postgres psql -U ronnage -d ronnage`):

```sql
SELECT left(id::text, 8) AS ref, created_at, status, category, target_name,
       left(coalesce(note, ''), 60) AS note, jsonb_array_length(context) AS lines
FROM player_report WHERE status = 'new' ORDER BY created_at DESC LIMIT 20;
SELECT created_at, source, actor_label, command, target_label, result, applied, params
FROM gm_audit ORDER BY id DESC LIMIT 50;
SELECT a.role, s.kind, s.expires_at, s.revoked_at, s.reason
FROM account_sanction s JOIN account a ON a.id = s.account_id ORDER BY s.created_at DESC LIMIT 20;
DELETE FROM gm_audit;   -- selže: audit je jen pro přidávání (trigger gm_audit_append_only, 42501)
```

Role patří do CLI, ban do CLI nebo do okna „Správa hry“ (od M4.12); obojí zapíše audit a ban
zároveň zruší relace. Ruční `UPDATE` v SQL audit obchází. Audit nejde aplikací změnit ani smazat; jeho retence by vyžadovala novou migraci s ADR
([ADR 0024](docs/adr/0024-roles-moderation.md)).

### Údržba (P1.2)

Ohlášená údržba ([ADR 0026](docs/adr/0026-maintenance-telemetry.md)) dá hráčům odpočet a zaručí,
že se před odpojením všechno uloží. Operátor zapíše okno údržby CLI v kontejneru serveru (čte jen
`DATABASE_URL`), běžící server ho do `MAINTENANCE_POLL_INTERVAL_S` (5 s) převezme:

```bash
docker compose exec server node dist/maintenance.js announce --in 10m --reason update   # odpočet
docker compose exec server node dist/maintenance.js status                              # zbývající čas
docker compose exec server node dist/maintenance.js cancel                              # zrušení
docker compose exec server node dist/maintenance.js history --limit 20                  # dřívější okna
pnpm --filter @ronnage/server maintenance status                                        # vývoj (DATABASE_URL z .env)
```

- Od M4.10 může údržbu ohlásit a zrušit i hráč s rolí `admin` ve hře (okno „Správa hry“ →
  Údržba: minuty 1–1440 a důvod; příkazy `maintenance_announce` / `maintenance_cancel`, `gm`
  dostane `admin_only`). Zapíše se stejné okno se `announced_by`/`cancelled_by` `gm:<jméno
postavy>` a záznam v auditu; server monitor přečte hned, takže odpočet začne do jednoho ticku.
- `--in` přijme `45s`, `10m`, `2h`, `1h30m` nebo počet sekund (10 s až 24 h). `--reason` je
  nepovinný výčet `update` (nová verze), `fix` (oprava chyb), `database` (práce na databázi),
  `hardware` (údržba serveru); hráč vidí jen přeložený text, nikdy nic, co operátor napíše.
  `--operator <jméno>` zapíše do `announced_by`/`cancelled_by` `cli:<jméno>`, `--json` vypíše
  JSON. Návratové kódy: 0 v pořádku (i `status` bez okna), 1 chyba (okno už je otevřené, není co
  zrušit, databáze), 2 špatné použití. Otevřené smí být jen jedno okno; nové ohlášení napřed
  vyžaduje `cancel`.
- Co vidí hráči: pruh nahoře s odpočtem a řádek v kanálu Systém při ohlášení a v T-30, 15, 10, 5
  a 1 minutě, T-30 s a v posledních 10 s každou sekundu; kdo se připojí během odpočtu, dostane ho
  hned. Úvodní obrazovka a seznam postav ukazují čas údržby z `GET /api/meta`.
- V čase údržby (T) zóna přestane přijímat vstupy (kód 4010 `error.maintenance`), všem pošle
  „zavírá se“, uloží každou postavu (i tu v boji nebo s výpadkem spojení; nejvýš
  `MAINTENANCE_DRAIN_TIMEOUT_S`, 20 s) a zavře spojení. Klient ukáže „Probíhá údržba, zkus to za
  chvíli“ a asi každých 15 s se zkusí připojit sám. Proces serveru běží dál se zavřenou zónou.
  Od M5 čeká ve stejném limitu i na rozpracované transakce inventáře (sebrání, nasazení, lektvar,
  zničení), takže se každá zapíše, nebo selže celá, ještě před odpojením. Kořist ležící na zemi se
  neukládá (ADR 0028): zůstane v zavřené zóně a restart serveru ji smaže.
- Údržba končí **novým startem serveru** (první start po T okno uzavře jako dokončené) nebo
  **`cancel`** (zavřenou zónu znovu otevře bez restartu). Restart serveru před T okno neruší.

**Nasazení s odpočtem (ohlásit → počkat → nasadit):**

1. `docker compose exec server node dist/maintenance.js announce --in 10m --reason update`
2. Počkej na T a pár sekund navíc: `status` ukáže `closed since …`, v logu serveru
   (`docker compose logs server`) je záznam o dokončeném drainu (počet postav a doba) a všichni
   jsou uložení a odpojení.
3. Záloha těsně před změnou (zóna je zavřená, data se nemění):
   `docker compose --profile backup run --rm -e BACKUP_ONCE=1 backup`
4. V `.env` nastav `RONNAGE_TAG=sha-<commit>` a spusť
   `docker compose pull && sh ops/deploy/check-images.sh && docker compose up -d`. Kontrola zastaví
   nasazení, když server a klient nemají stejný obsah (nikdo by se nepřihlásil). Nový proces pak okno
   dokončí a hned pustí hráče (klienti se připojí sami; starší klient s jiným protokolem nebo obsahem
   dostane 4001 a obnoví stránku).
5. `docker compose exec server node dist/maintenance.js status` → `no open maintenance window`.

Údržba bez nasazení (práce na databázi, hostiteli): kroky 1–3, práce, pak `maintenance cancel`.
Zapomenuté nebo omylem ohlášené okno vždy ukončí `cancel`. Nasazení bez ohlášení
(`docker compose up -d` s novou image, `docker stop`) je taky bezpečné: server při SIGTERM pošle
hráčům „restartuje se“, uloží všechny (do `MAINTENANCE_DRAIN_TIMEOUT_S`, pod
`stop_grace_period: 30s`) a klient ukáže obrazovku údržby a připojí se sám, jen bez odpočtu.

Totéž v SQL (`docker compose exec postgres psql -U ronnage -d ronnage`):

```sql
SELECT left(id::text, 8) AS id, shutdown_at, reason, announced_by, cancelled_at, completed_at
FROM maintenance_window ORDER BY announced_at DESC LIMIT 10;
UPDATE maintenance_window SET cancelled_at = now(), cancelled_by = 'sql'      -- jako cancel
WHERE cancelled_at IS NULL AND completed_at IS NULL;
```

### Telemetrie (P1.2)

Server sám počítá provozní statistiky z herních událostí, bez id účtů, postav i jmen
([ADR 0026](docs/adr/0026-maintenance-telemetry.md)): Prometheus (`/metrics` na interním
listeneru) a v Grafaně sekce „Údržba a telemetrie“ ukazují stav údržby, trychtýř nováčků (účet →
ověřený e-mail → postava → první úlovek → úroveň 2 → úroveň 5), postupy na úroveň podle pásem,
smrti hráčů podle příčiny (tvor / jiné), délku sezení a počet hráčů podle oblastí zóny.

Teplotní mapa pozic je kvůli počtu buněk mimo Prometheus: každých `TELEMETRY_SAMPLE_INTERVAL_S`
(10 s) se každý živý hráč započítá do buňky 8 × 8 m a hodiny UTC, server agregát každých
`TELEMETRY_HEAT_FLUSH_INTERVAL_S` (5 min) a při vypnutí přičte do tabulky `telemetry_heat`; úklid
maže řádky starší než `TELEMETRY_RETENTION_DAYS` (90 dní). Čtení:

```bash
docker compose exec server node dist/telemetry.js heat                         # posledních 7 dní, mřížka
docker compose exec server node dist/telemetry.js heat --since 24h --zone zone.greenhollow
docker compose exec server node dist/telemetry.js heat --format csv > heat.csv # zone_id,cell_x,cell_z,x_m,z_m,samples
docker compose exec server node dist/telemetry.js heat --top 20 --format json  # 20 nejrušnějších buněk
docker compose exec server node dist/telemetry.js stats                        # řádky, nejstarší a nejnovější hodina
docker compose exec server node dist/telemetry.js purge --days 30              # ruční úklid
pnpm --filter @ronnage/server telemetry heat --since 1h                        # vývoj (DATABASE_URL z .env)
```

`--since`/`--until` berou `7d`, `24h`, `90m` nebo datum a čas ISO (bez zóny UTC). Mřížka má sever
nahoře (menší z) a znak na buňku podle hustoty (` .:-=+*#%@`), řádky začínají souřadnicí z v
metrech; `x_m`/`z_m` v CSV a JSON jsou středy buněk. Návratové kódy 0/1/2 jako u ostatních CLI.
SQL:

```sql
SELECT zone_id, cell_x * 8 AS x_m, cell_z * 8 AS z_m, sum(samples) AS samples
FROM telemetry_heat WHERE bucket_start >= now() - interval '7 days'
GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 20;
DELETE FROM telemetry_heat WHERE bucket_start < now() - interval '90 days';   -- ruční úklid
```

**Před nasazením P1.2** (vychází v jednom vydání s M4.8, M5 a M7, protokol v9; migrace `0007_m5_inventory`
proběhne před `0008`, `0009_m7_character_hotbar` po ní):

- Žádná nová povinná proměnná (tabulka výše, compose předává výchozí hodnoty). Migrace
  `0008_p1_2_maintenance_telemetry` se spustí sama při startu serveru: dvě nové tabulky
  `maintenance_window` a `telemetry_heat`, stávající data se nemění.
- Otevřené záložky se starším klientem dostanou při vstupu `error.outdated_client` a načtou se
  znovu (protokol v9).
- Grafana načte rozšířený dashboard sama (provisioning) po `docker compose --profile observability
up -d`.

### Události (M5.1)

Invaze na město a zvýšené zkušenosti ([ADR 0033](docs/adr/0033-events-lite.md)). Rozvrh
(Popelavý nájezd v sobotu a neděli v 19:00, víkend ×2) je v `content/events.yaml` a vyhodnocuje
ho server sám (`EVENTS_SCHEDULE_ENABLED`). Ručně jde invaze spustit a zastavit **příkazem ve hře**
(role GM nebo admin, každý příkaz jde do `gm_audit`) nebo **operátorským CLI**:

```text
/gm event start gate_drill     cvičný poplach (2 vlčata, 5 s odpočet); event. se doplní samo
/gm event start ashen_raid     plná invaze (3 vlny, 60 s odpočet, limit 10 min)
/gm event start foreign_fire   řetěz „Cizí oheň“ od prvního kroku, bez ohledu na pauzu (R2.3)
/gm event start fire_drill     cvičný oheň: jeden oheň a jedno vlče u Tábora u Hlásky (R2.3)
/gm event stop [id]            ukončí invazi, a když žádná neběží, řetěz, bez odměn (během výsledku jen skryje pruh);
                               s id řetězu i jeho dozvuk
/gm event xp 2                 ruční násobek XP (1–3, i 1,5); 1 potlačí víkend
/gm event xp off               zpět na rozvrh
```

```bash
docker compose exec server node dist/events.js status                    # invaze, řetězy, ruční a plánovaný násobek, další invaze
docker compose exec server node dist/events.js start event.ashen_raid    # spustí invazi nebo řetěz (čeká na odpověď serveru)
docker compose exec server node dist/events.js stop                      # ukončí invazi, jinak řetěz, bez odměn
docker compose exec server node dist/events.js stop event.foreign_fire   # ukončí řetěz i jeho dozvuk (R2.3)
docker compose exec server node dist/events.js xp 2                      # ruční násobek XP (off = zpět na rozvrh)
docker compose exec server node dist/events.js history --limit 20        # dřívější invaze, kroky řetězů a ruční násobky
pnpm --filter @ronnage/server events status                              # vývoj (DATABASE_URL z .env)
```

- CLI se se serverem nebaví přímo: zapíše požadavek do tabulky `event_request` a běžící server ho
  do `EVENTS_POLL_INTERVAL_S` (5 s) provede a zapíše výsledek; CLI na něj čeká `--wait` sekund
  (výchozí 15, `0` = nečekat). Výstup `ok: …` (kód 0), `refused: <důvod>` (kód 1: `unknown_event`,
  `event_running`, `no_event`, `invalid_factor`, `events_disabled`, `server_closed`, `expired`) nebo `queued <id>,
no answer within …` (kód 1, server neběží). Požadavek starší než 120 s server neprovede
  (`expired`), aby po startu nespustil zapomenutou invazi. `--operator <jméno>` zapíše
  `cli:<jméno>`, `--json` vypíše JSON, špatné použití kód 2.
- Ruční násobek XP se ukládá (přežije restart) a sám skončí po 72 h (`manual_max_hours`). Běžící
  invaze restart ani údržbu nepřežije: údržba, SIGTERM i restart ji ukončí jako `aborted` bez
  odměn (invaze, která už vyhrála, jen skryje pruh a odměny se doručí). Když je zóna kvůli údržbě
  zavřená, žádná invaze nezačne: plánovaná se přeskočí, GM i CLI dostanou `server_closed`.
- **Řetěz událostí** (R2.3) v rozvrhu není, začíná přítomností hráčů, a `EVENTS_SCHEDULE_ENABLED` se ho netýká. Kde řetěz je, drží tabulka `event_chain`: údržba i restart
  ukončí jen běžící krok (`aborted`), ten začne znovu, až je na místě zase někdo, nejpozději za půl hodiny. Ukončení správou (`stop`) ukončí celý řetěz a další začne až po pauze (hodina a půl).
  Vypnout ho natrvalo jde jen v obsahu.
- `status` bere `EVENTS_SCHEDULE_ENABLED` a `EVENTS_POLL_INTERVAL_S` ze svého prostředí (v produkci
  z kontejneru serveru): při vypnutém rozvrhu píše `schedule disabled on the server` a plánovaná
  okna ani další invazi nepočítá.
- Co vidí hráči: řádky v kanálu Systém (oznámení s odpočtem, začátek, další vlna, výsledek,
  zapnutí a vypnutí ×2; výsledky a ×2 i v Deníku), pruh pod kompasem (s pruhem údržby se
  skládají pod sebe), odznak `XP ×2` u lišty zkušeností a odměnu jako upozornění. Odměna jde přes
  účetní knihu (důvod `event_reward`) a každý ji za jeden běh dostane nejvýš jednou, i po výpadku
  spojení; kdo v okamžiku vítězství ve hře není, má ji 10 minut (`hold_s`) uschovanou v paměti
  serveru pro další vstup. Po obnovení spojení nebo převzetí postavy hráč hned znovu vidí svůj
  podíl i odměnu, která mezitím přišla.
- Metriky `ronnage_events_started_total`, `ronnage_events_ended_total`,
  `ronnage_event_rewards_total`, `ronnage_event_mobs_alive`, `ronnage_xp_boost_factor`,
  `ronnage_event_requests_total` (Grafana, sekce „Události“); k řetězu `ronnage_event_chain_steps_total`,
  `ronnage_event_chain_saves_total` (`failed` a `timeout` = databáze neodpovídá) a `ronnage_event_aftermath`, zatím bez panelu.

SQL:

```sql
SELECT left(id::text, 8) AS id, kind, event_id, step, started_at, started_by, ended_at, outcome,
       waves_cleared || '/' || waves_total AS waves, contributors, rewarded, xp_factor
FROM event_run ORDER BY started_at DESC LIMIT 20;
SELECT id, action, event_id, xp_factor, requested_by, requested_at, handled_at, result
FROM event_request ORDER BY id DESC LIMIT 20;
SELECT chain_id, step, aftermath, aftermath_until, next_at, updated_at FROM event_chain;  -- kde řetězy jsou (R2.3)
```

**Před nasazením M5.1** (vychází s nočním vydáním, protokol v9, obsah formátu 10):

- Žádná nová povinná proměnná (`EVENTS_POLL_INTERVAL_S`, `EVENTS_SCHEDULE_ENABLED` mají výchozí
  hodnoty, compose je předává do serveru). Migrace `0010_m5_1_events` se spustí sama při startu serveru
  (po `0009`): tabulky `event_run` a `event_request` a důvod `event_reward` v kontrole
  `item_ledger.reason`; jen přidává, starší server obě tabulky ignoruje.
- Rozvrh platí hned po startu: první Popelavý nájezd přijde v nejbližší sobotu nebo neděli v 19:00
  pražského času, víkend ×2 od soboty 0:00. Kdo to nechce, nastaví v `.env` `EVENTS_SCHEDULE_ENABLED=false`
  a znovu vytvoří kontejner serveru (`docker compose up -d server`).
- Po nasazení `docker compose exec server node dist/events.js status` (kód 0) a jednou
  `/gm event start gate_drill` jako kouřový test.

### Reverzní proxy (Nginx Proxy Manager)

- Připoj NPM do sítě aplikace: `docker network connect ronnage_proxy <npm-kontejner>`,
  nebo trvale v compose NPM jako `external: true` síť `ronnage_proxy`.
- Proxy host: `http://client:8080`, zapni **Websockets Support** (jinak se hra nepřipojí)
  a SSL přes Let's Encrypt.
- Stačí jeden proxy host na `/`. Cesty `/ws`, `/api` a `/health` už rozděluje nginx v klientském
  kontejneru.
- Refresh cookie dostane příznak `Secure`, když NPM posílá `X-Forwarded-Proto: https`
  (výchozí `COOKIE_SECURE=auto`). Když hra běží jen přes HTTPS, můžeš nastavit
  `COOKIE_SECURE=true`.
- Skutečnou IP hráče bere klientský nginx z `X-Forwarded-For` od NPM (důvěřuje jen Docker poolu
  `172.16.0.0/12`). Pokud `docker network inspect ronnage_proxy` ukáže jinou podsíť, přidej ji
  do `set_real_ip_from` v `apps/client/nginx/nginx.conf`.

### Logy

Server loguje strukturovaně do stdout (pino JSON), `docker compose logs server`. Loki je
v profilu observability připravený jako datasource Grafany, sběr logů do něj se doplní v M6
(viz [ADR 0003](docs/adr/0003-deployment-topology.md)).

## Úvodní obrazovka, nastavení a zvuk (M4.4)

Když server nabízí aplikaci pro macOS a Windows, je na těchto počítačích pod nabídkou nenápadné „Stáhnout
aplikaci“ a řádek v „O hře“ ([desktop.md](docs/modules/desktop.md)); aplikace tam místo toho hlásí svou novější verzi.

Po načtení stránky se ukáže úvodní obrazovka: ilustrace přes celou plochu, logo, svislá nabídka
vlevo (Hrát nebo Pokračovat, Nastavení, O hře, Odhlásit se; do M4.10 i Ovládání, od M4.11 je to
záložka Nastavení), kulatá přepínací tlačítka
zvuku a kvality grafiky vpravo nahoře, lišta s klávesami dole a od M4.9 „Přihlášený účet: …“
v levém dolním rohu. „Hrát“ vede na „Jak chceš hrát?“ (host, přihlášení, registrace; [client-guest.md](docs/modules/client-guest.md)). Pod formulářem a „Zapomenuté heslo?“ je
tlačítko „Hlavní nabídka“, během odesílání vypnuté. Přihlášeného hráče vede „Pokračovat“ rovnou do lobby
(případně na ověření e-mailu z M4.1). V lobby je vlevo seznam postav (šipky a `Enter`, dvojklik
vstoupí do světa) s počítadlem „Postavy: 2 / 3“, tlačítka Vstoupit do světa, Nová postava (dokud
má účet méně než tři postavy, M4.9; vytvoření jde zrušit zpět na seznam) a Hlavní nabídka (od M4.9
bez „Odhlásit se“, odhlásit jde z úvodní nabídky) a od M4.11 Smazat postavu (potvrzení napsaným
jménem), vpravo se otáčí 3D náhled vybrané postavy
(tažením myší jde otočit, s `prefers-reduced-motion` stojí). Ve světě `Esc` (nebo tlačítko Herní
nabídka, od M4.11 vlevo nahoře) otevře nabídku Pokračovat ve hře, Nastavení a Opustit svět
(odhlásit se jde jen z úvodní obrazovky, s potvrzením); hra mezitím běží dál, jen klik do světa a herní klávesy
nereagují.

Nastavení (hlasitost hlavní, hudby, efektů, rozhraní, okolí a od M6.5 hlasů se ztlumením, kvalita grafiky
nízká/střední/vysoká, od M4.16 celá obrazovka a monitor výkonu, citlivost a obrácení kamery; od M4.11 v záložkách Grafika,
Zvuk, Rozhraní, Ovládání a Kamera) se ukládá do `localStorage`
pod klíčem `ronnage.settings.v1` a projeví se hned; od M4.16 jde ovládání, kamera a zobrazení přihlášeného hráče i do účtu. Jen vyhlazování hran (součást kvality) se
změní až po obnovení stránky; nastavení na to upozorní. Poškozená uložená data hru nerozbijí,
platné hodnoty zůstanou a zbytek dostane výchozí hodnoty. Zvuk začne hrát až po prvním kliknutí
nebo stisku klávesy (pravidla prohlížečů pro automatické přehrávání).

**Dodané soubory a jejich formát** (vše pod `apps/client/public/`, každý jde nahradit, žádný není
povinný; zvuky jsou CC0, hlasy vlastní dílo projektu, autoři od M4.3 v `apps/client/public/CREDITS.md` a `content/assets.yaml`):

| Soubor (kontext v `content/audio.yaml`)                                            | Formát pro náhradu                                                                                              |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `art/title.webp`                                                                   | ilustrace úvodní obrazovky, přihlášení a ověření; WebP 16:9, 2560×1440 (min. 1920×1080), ≤ 600 kB, bez textu    |
| `art/lobby.webp`                                                                   | pozadí lobby; stejný formát, klidnější kompozice, pravá polovina zůstane volná pro 3D náhled                    |
| `art/logo-wordmark.svg`, `art/logo-wordmark-light.svg`, `art/logo-emblem.svg`      | logo „RonnAge“; SVG s průhledným pozadím, text převedený na křivky, bez skriptů a externích odkazů, poměr ≈ 4:1 |
| `audio/music/exploration.m4a` (`title`, `field`), `harvest_season.m4a` (`lobby`)   | hudební smyčky 1–3 min, stereo, AAC ≈ 112–160 kb/s, ≈ −16 LUFS                                                  |
| `audio/music/old_tower_inn.m4a` (`town`), `battle.m4a` (`combat`)                  | stejně jako výše                                                                                                |
| `audio/ambient/river.m4a` (`town`), `birds.m4a` (`field`)                          | smyčky okolí 30–90 s, ≈ −24 LUFS                                                                                |
| `audio/sfx/{hit_1,hit_2,hit_3,crit,death,level_up,miss_1,miss_2,player_death}.m4a` | krátké efekty (< 2 s, level_up < 4 s, player_death ≈ 7 s), mono, špička ≤ −1 dBFS                               |
| `audio/ui/{click,hover,menu_open,menu_close}.m4a`                                  | velmi krátké zvuky rozhraní (< 0,3 s), mono                                                                     |
| `audio/voices/<jméno>_<first\|again\|after\|road>.m4a`                             | namluvené pozdravy, jen přes `pnpm assets:voices` ([docs/assets.md](docs/assets.md#hlasy-obyvatel-m65))         |

Jiné názvy nebo formáty (ogg, mp3, m4a, opus, wav, webm) nastavíš v `content/audio.yaml`; skript
`pnpm e2e -- shell` ověří, že každý soubor z manifestu jde stáhnout. Dodávej AAC v `.m4a`:
Safari Ogg někde nedekóduje a jinde z krátkého zvuku ztratí začátek ([docs/assets.md](docs/assets.md)). Cesty k ilustracím jsou na jednom místě
v `apps/client/src/ui/art.ts`. Podrobnosti v [docs/milestones/M4.4.md](docs/milestones/M4.4.md)
§12 a v [docs/modules/client-shell.md](docs/modules/client-shell.md).

## Grafika a assety (M4.3)

Modely a textury jsou zpracované, vybrané soubory z CC0 balíčků (Quaternius, Kenney, KayKit,
VoxelCoreLab; písma pod OFL). Surové archivy se stahují jen lokálně do `assets/vendor/` (je
v `.gitignore` i `.dockerignore`) a nikdy se necommitují. Pipeline `tools/asset-pipeline`
z nich podle receptů deterministicky vyrobí GLB (kvantizované vrcholy, WebP textury 256–1024 px,
bez Draco/meshopt, aby CSP nemusela povolit WASM) do `apps/client/public/game/`, zapíše strojový
manifest licencí `content/assets.yaml` (balíček, autor, licence `CC0-1.0` nebo `OFL-1.1`, SHA-256
archivu a souboru, velikost, rozpočet, skupina načítání), zkopíruje důkazy licencí do
`content/licenses/` a vygeneruje titulky `apps/client/public/CREDITS.md`:

```bash
pnpm assets:build      # jen lokálně, potřebuje assets/vendor/; druhý běh nic nezmění
pnpm assets:check      # v pnpm check i CI, bez assets/vendor/: shoda souborů s manifestem
pnpm assets:credits    # jen titulky z manifestu
```

Archivy jsou nedůvěryhodná data: pipeline je rozbaluje jen do scratch adresáře mimo repozitář
(`RONNAGE_ASSET_SCRATCH`, výchozí `../.ronnage-asset-scratch`) a nic z nich nespouští. Rozpočet:
všechny doručené soubory dohromady do 40 MB, první vstup do světa (skupiny `lobby` a `world`) do
5 MB, moby se načítají líně, až se první objeví v okolí. Klient soubory načítá
z `/game/…?v=<prvních 8 znaků SHA-256>`, nginx je posílá s `Cache-Control: immutable`, typem
`model/gltf-binary` a gzipem. Každá entita má procedurální náhradu: kreslí se
při chybě načtení a vždy na kvalitě „nízká“ (během načítání na střední a vysoké od M4.15 ne). Co čím kreslit (klipy animací, zbraně, moby, vrstvy terénu,
rekvizity) je v `content/visuals/characters.yaml` a `world.yaml`, možnosti vzhledu postavy
v `content/appearance.yaml`. Nový asset (jen se souhlasem a důkazem licence) popisuje
[docs/assets.md](docs/assets.md).

| Kvalita | Co se kreslí                                                                                                   |
| ------- | -------------------------------------------------------------------------------------------------------------- |
| nízká   | vzhled před M4.3: jednoduché tvary postav a rekvizit, plochý terén, bez stínů; barvy vzhledu postavy zůstávají |
| střední | modely postav, mobů a rekvizit, textury terénu do 512 px, statická voda, stíny, 70 % keřů, 24 animací naplno   |
| vysoká  | vše: textury do 1024 px, animovaná voda, větší stínová mapa, všechny keře, 48 animací naplno                   |

### Inventář (M5)

Inventář, výbava a zlaťáky se mění jen ve hře přes InventoryService serveru: každá změna (sebrání
kořisti, nasazení, sundání, přesun, zničení, použití, `/gm give`, startovní výbava) je jedna
databázová transakce, která zamkne řádek postavy, zkontroluje `inventory_version`, zapíše předměty
a jeden řádek účetní knihy `item_ledger` na každý pohyb se společným `tx_id` (čisté přeskládání
batohu mezi dvěma místy se nezapisuje, nic nemění vlastníka ani množství). Všechny změny batohu
a výbavy jednoho hráče sdílí rozpočet 2 za sekundu (nárazově 6), takže účetní kniha neroste
neomezeně; retence je popsaná v ADR 0027. Součet `qty_delta`
podle předmětu se rovná tomu, co postava drží, součet `currency_delta` jejím zlaťákům. Kořist
nejde sebrat dvakrát: klíč `<instance zóny>:<entita kořisti>` v tabulce `loot_claim` pustí jen
jednu transakci. Provozovatel inventář jen čte (CLI čte `DATABASE_URL` a pro názvy předmětů
`CONTENT_BUNDLE`, nikdy nic nemění):

```bash
docker compose exec server node dist/inventory.js show Jméno                  # výbava, batoh, zlaťáky, revize
docker compose exec server node dist/inventory.js ledger Jméno --limit 20     # nejnovější pohyby (i --json)
docker compose exec server node dist/inventory.js verify                       # účetní kniha = inventáře, 1 = nesoulad
docker compose exec server node dist/inventory.js verify Jméno
docker compose exec server node dist/inventory.js ledger Jméno --chest shared  # řádky společné truhly (own = vlastní, M6.5)
docker compose exec server node dist/inventory.js ledger Jméno --reason shop_sell   # jen jeden důvod (M6)
docker compose exec server node dist/inventory.js economy --since 7d           # peníze podle důvodu, podíl odčerpaných, nejčastější zboží (M6)
pnpm --filter @ronnage/server inventory show Jméno                             # vývoj (DATABASE_URL z .env)
```

Postava jde zadat jménem (bez ohledu na velikost písmen) nebo UUID. Návratové kódy 0 v pořádku,
1 chyba nebo nesoulad, 2 špatné použití. Totéž v SQL
(`docker compose exec postgres psql -U ronnage -d ronnage`):

```sql
SELECT c.name, i.slot, i.item_id, i.qty FROM item_instance i JOIN character c ON c.id = i.character_id
WHERE c.name_key = lower('Jméno') ORDER BY i.slot;
SELECT created_at, reason, op, item_id, qty_delta, currency_delta, from_slot, to_slot, source_ref
FROM item_ledger WHERE character_id = '<uuid>' ORDER BY id DESC LIMIT 50;
DELETE FROM item_ledger;   -- selže: účetní kniha je jen pro přidávání (trigger, 42501)
```

Předmět hráči dá správce ve hře `/gm give Jméno item.<id> [počet]` (zlaťáky `currency.gold`);
příkaz je v GM auditu a v účetní knize s důvodem `gm_grant`. Ruční `UPDATE` inventáře v SQL
účetní knihu obchází a `inventory verify` ho ohlásí jako nesoulad (bez argumentu kontroluje každou
postavu s řádky v účetní knize, s předměty nebo s nenulovými zlaťáky; od M6.5 i truhly a každý přesun mezi nimi a batohem). Vlastní
součet v SQL potřebuje od M6.5 `chest_id IS NULL`, jinak se do postavy započítá i strana truhly.

**Úkoly** (M6.1): `quests` ukáže deník postavy a umí zahodit rozdělaný úkol postavě, která není ve hře (zapíše se do
GM auditu, postup se ztratí, úkol jde vzít znovu). Hotový úkol znovu otevřít nejde, jeho odměna už byla vyplacená.

```bash
docker compose exec server node dist/quests.js show Jméno                      # rozdělané a hotové úkoly, zakázky (i --json)
docker compose exec server node dist/quests.js abandon Jméno quest.black_watch --operator spravce
```

## Milníky

Další pořadí, zdůvodnění a zásobník nápadů jsou v [docs/roadmap.md](docs/roadmap.md).

| Milník | Obsah                                                                                                                                                                                                                                                                                                                       | Akceptace                                                                                                          | Stav                                                                                                                                                       |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0     | monorepo, CI, Docker, CLAUDE.md                                                                                                                                                                                                                                                                                             | `docker compose up` běží, CI zelené                                                                                | hotovo                                                                                                                                                     |
| M1     | auth + join zóny                                                                                                                                                                                                                                                                                                            | 2 prohlížeče se vidí                                                                                               | hotovo                                                                                                                                                     |
| M2     | pohyb A\*, interpolace, AOI, mapa zóny                                                                                                                                                                                                                                                                                      | 50 botů, hráč vidí jen okolí                                                                                       | hotovo                                                                                                                                                     |
| M3     | moby, AI, boj, smrt/respawn                                                                                                                                                                                                                                                                                                 | zabití moba end-to-end                                                                                             | hotovo                                                                                                                                                     |
| M4     | XP, level, staty                                                                                                                                                                                                                                                                                                            | level-up podle `balance.yaml`                                                                                      | hotovo                                                                                                                                                     |
| M4.1   | ověření e-mailu (SMTP)                                                                                                                                                                                                                                                                                                      | neověřený účet nevstoupí do hry                                                                                    | hotovo                                                                                                                                                     |
| M4.2   | hratelnost: začátečnická oblast, brod, ukazatel cesty, predikce pohybu, kamera 360°, neutrální texty                                                                                                                                                                                                                        | nová postava úrovně 1 přežije první boj                                                                            | hotovo                                                                                                                                                     |
| M4.3   | grafika světa a postav, customizace postavy                                                                                                                                                                                                                                                                                 | textury terénu, modely postav, vzhled se uloží a vidí ho ostatní                                                   | hotovo                                                                                                                                                     |
| M4.4   | úvodní obrazovka a lobby s ilustrací a logem, herní menu, nastavení, hudba a zvuky                                                                                                                                                                                                                                          | menu na Esc, hlasitost a kvalita grafiky se pamatují                                                               | hotovo                                                                                                                                                     |
| M4.3.1 | druhý průchod grafikou: světlo, obloha, dlažba, kamenné hradby, voda, porost, modely kance a brouků                                                                                                                                                                                                                         | referenční pohledy výrazně lepší, výkon v rozpočtu M4.3                                                            | hotovo                                                                                                                                                     |
| P1     | provoz: zálohy s testem obnovy, obnova hesla, nahlášení chyby, ohlášená údržba, telemetrie (P1.2)                                                                                                                                                                                                                           | obnova zálohy v CI projde, restart ohlásí odpočet a nic se neztratí                                                | hotovo                                                                                                                                                     |
| M4.5   | kompas, minimapa, mapa se špendlíkem, běh na Shift, přemapování kláves, jmenovky, nápis oblasti                                                                                                                                                                                                                             | minimapa ukáže okolí, běh se v boji vypne                                                                          | hotovo                                                                                                                                                     |
| M4.6   | pohyb WASD s kolizemi, kamera za postavou, průvodce prvními kroky                                                                                                                                                                                                                                                           | 50 botů se `steer`, rozdíl pozic pod 0,5 m                                                                         | hotovo                                                                                                                                                     |
| M4.7   | chat (okolí, zóna, šepot), blokování a nahlášení, minimální GM nástroje s auditem                                                                                                                                                                                                                                           | dva prohlížeče si píšou, GM příkaz je v auditu                                                                     | hotovo (vydání spolu s M4.6)                                                                                                                               |
| M4.8   | ovládání myší (levé tlačítko na tvora útočí, pravé = interakce), sezení s trojnásobnou regenerací; dávka UI M4.8.1 (běh 9 m/s, skrytí chatu, „O hře“, koule a lišta akcí)                                                                                                                                                   | útok levým tlačítkem, vsedě regenerace ×3, v boji si sednout nejde                                                 | hotovo                                                                                                                                                     |
| M5     | drop, pickup, inventář, equip, právo na kořist, porovnání výbavy, vzácné moby                                                                                                                                                                                                                                               | předmět přežije restart                                                                                            | hotovo                                                                                                                                                     |
| M5.1   | události lite: invaze na město, víkend dvojnásobných XP                                                                                                                                                                                                                                                                     | invaze se seedem v `sim:run`, odměna pro všechny, kdo přispěli                                                     | hotovo                                                                                                                                                     |
| M4.10  | ★ automatické sbírání kořisti, 15s kořist výraznější na zemi, předměty na liště akcí, správcovské menu „Správa hry“                                                                                                                                                                                                         | kořist v batohu bez sebrání (E2E), admin ohlásí údržbu ze hry                                                      | hotovo (vydáno 22. 12. 2026)                                                                                                                               |
| M4.12  | ★ „Správa hry“ 2: větší okno, jednotná tlačítka, záložka Hlášení chyb, ban a unban ze hry pro GM i admina (jen nižší role), hledání hráče a umlčení i mimo hru; kolo 2: historie oznámení a údržeb; kolo 3: pevné sloupce akcí, závažnost v barvě, vlastní ovládací prvky                                                   | GM zabanuje hráče ze hry (4008, přihlášení 403), přečte hlášení                                                    | hotovo (vydáno 22. 12. 2026)                                                                                                                               |
| M4.13  | ★ připomínky z hraní: zraněný mob se hned neuzdraví a boj jde dokončit, 565 mobů místo 325 (mírumilovná zvěř kolem Lipovce), ukazatele životů a many přes celou spodní lištu, dvojnásobný chat, širší panel cestovního kamene se jmenovkou nad kamenem, kategorie při předávání předmětu ([spec](docs/milestones/M4.13.md)) | mág úrovně 4 uloví srnku v 50 z 50 běhů, u každé strany městečka je aspoň 5 mobů                                   | vydáno 23. 12. 2026 ve verzi 20261223.0505                                                                                                                 |
| M4.14  | ★ jedno okno Postava (vlastnosti, živá postava s výbavou, batoh; nasazení přetažením na postavu), dvě přehledné obrazovky lobby, náklon kamery 10–90°, `M` mapu i zavře, bez „Zapomenout prozkoumaná místa“ ([spec](docs/milestones/M4.14.md))                                                                              | předmět přetažený na postavu si vezme, `C`/`I`/`M` okno otevřou i zavřou, kamera 10° i 90°                         | vydáno 23. 12. 2026 ve verzi 20261223.0505                                                                                                                 |
| M4.15  | ★ připomínky z hraní v Safari: zvuk v Safari s tlačítkem v HUD, načítací obrazovka až do hotového obrazu, chůze kamkoli v zóně (i z minimapy a atlasu), super režim pro GM a admina, návrat do herní nabídky, větší Nastavení, malované ikony předmětů a dovedností ([spec](docs/milestones/M4.15.md))                      | klik 1 km daleko dojde bez zastávky, zvuk ve WebKitu hraje po přerušení, žádný snímek načítání s náhradní grafikou | vydáno 23. 12. 2026 ve verzi 20261223.0505                                                                                                                 |
| M4.16  | ★ připomínky z hraní: nové výchozí klávesy a běh, nastavení v účtu, dovednost dojde na dosah, `Tab` podle obrazu, přetahování na liště i v Safari, „Monitor výkonu“, celá obrazovka, odměny invaze podle úrovně ([spec](docs/milestones/M4.16.md))                                                                          | dovednost z dálky dojde a zasáhne (E2E `skills`), nastavení z jednoho prohlížeče platí v druhém (E2E `settings`)   | hotovo, vydáno 23. 12. 2026 ve verzi 20261223.1845                                                                                                         |
| M4.19  | ★ boti serveru: oživení světa a zátěžový test ze „Správy hry“ (nejvýš 50, oddělený kontejner), procesor a paměť v „Monitoru výkonu“, okno Síň slávy ([spec](docs/milestones/M4.19.md))                                                                                                                                      | 50 botů 15 minut kolem admina i po světě se změřenou zprávou; zastavení do vteřiny; boti neubírají hráčům          | hotovo, vydáno ve verzi 20261224.0400                                                                                                                      |
| M4.20  | ★ přestavba kódu bez změny pro hráče: funkce se připojují k hostiteli na klientovi i serveru, nahrávky chování hlídají každý další krok ([spec](docs/milestones/M4.20.md))                                                                                                                                                  | nahrávky klienta a serveru beze změny, E2E `all`, tik se 100 boty jako dřív                                        | hotovo, vydáno ve verzi 20261225.0430                                                                                                                      |
| M7     | skilly a třídy (F2), lišta rychlých akcí, buffy, assist, dovednosti mobů; před M6                                                                                                                                                                                                                                           | nová třída jen přes YAML, lišta přežije přihlášení jinde                                                           | hotovo                                                                                                                                                     |
| M4.9   | dávka UI a lobby: nejdřív vstát, runové ukazatele, lišta 10, kniha dovedností, 3 postavy                                                                                                                                                                                                                                    | vsedě pohyb odmítnut, lobby se 3 postavami, lišta 1–9 a 0                                                          | hotovo (vydáno 22. 12. 2026)                                                                                                                               |
| M4.11  | ★ HUD v2 (vodorovné životy a mana, tlačítka oken, nabídka vlevo, minimapa v rohu), vypínatelný stavový panel, záložky nastavení, mazání postav                                                                                                                                                                              | smazání postavy v lobby (E2E `delete`), jméno i místo zase volné                                                   | hotovo (vydáno 22. 12. 2026)                                                                                                                               |
| M6     | lidé v osadách, rozhovory a obchod s nákupem, prodejem a zpětným odkupem, řemeslná výbava ([spec](docs/milestones/M6.md))                                                                                                                                                                                                   | 300 botů, tick p99 pod 30 ms; obchod právě jednou i při výpadku (E2E `shop`)                                       | hotovo, vydáno 23. 12. 2026 ve verzi 20261223.0830                                                                                                         |
| M6.1   | úkoly a denní zakázky: 64 úkolů v šesti kapitolách a vedlejších linkách, 25 zakázek na pěti tabulích, okno Úkoly ([spec](docs/milestones/M6.1.md))                                                                                                                                                                          | nová postava dohraje první kapitolu, odměna i XP právě jednou i po pádu serveru (E2E `quest`)                      | hotovo, vydáno 23. 12. 2026 ve verzi 20261223.1230                                                                                                         |
| M6.2   | větší svět: jedna otevřená zóna 1024 × 1024 m (Lipovské pomezí), regiony úrovní 1–20, cestovní kameny, atlas, denní cyklus a nové vykreslování ([spec](docs/milestones/M6.2.md), [bible](docs/world/greenhollow-world.md))                                                                                                  | z Lipovce do Rákosné, objev kamene, cesta zpět a objev přežije nové přihlášení (E2E `world`)                       | hotovo, sloučeno s M4.9–M4.12, vydáno 22. 12. 2026 (finální přejímka zelená, podrobné [výsledky](docs/milestones/M6.2.md#188-final-acceptance-2026-12-22)) |
| M6.2.1 | vizuální průchod světem: hustší osady, ucelená vegetace, pestřejší zem, zastínění koutů, život v okolí, noc                                                                                                                                                                                                                 | referenční pohledy výrazně lepší než v M6.2, výkon v rozpočtu M6.2                                                 | plán (další krok po vydání M6.2)                                                                                                                           |
| M6.3   | jižní pobřeží s opevněným přístavním městem Kotvín: zóna 1024 × 1536 m, otevřené moře, stavebnice domů ([spec](docs/milestones/M6.3.md)); více zón se přesouvá do M10/M11                                                                                                                                                   | z Lipovce kamenem na náměstí Kotvína, pěšky na konec mola a k majáku (E2E `town`)                                  | hotovo, vydáno 23. 12. 2026 ve verzi 20261223.2200                                                                                                         |
| M4.17  | ★ připomínky z hraní: starý svět průchozí tam, kde tak vypadá, řidší lesy, rovná voda a Kamenná lávka, kámen v Olšinách, mapy jen k prohlížení, přesun GM ke kamenům, skupiny v rozhovoru ([spec](docs/milestones/M4.17.md))                                                                                                | audit chůze klávesami: nejvýš 1 % konců bez viditelné překážky (`north-solid.test.ts`), E2E `game`                 | hotovo, vydáno 23. 12. 2026 ve verzi 20261223.2200                                                                                                         |
| M4.18  | ★ připomínky z hraní: žhavá země pálí, dvojnásobek tvorů, hony na vzácná zvířata s jistým koncem, prodej čehokoli najednou, útok a sednutí vedle lišty, nová výchozí lišta, sledované úkoly nikdy nezmizí, kód polohy pro správce ([spec](docs/milestones/M4.18.md))                                                        | průchod prasklinou, celý hon na jelena a hromadný prodej (E2E `wilds`, `shop`, `skills`)                           | hotovo, vydáno ve verzi 20261224.0130                                                                                                                      |
| M6.4   | ★ pobřeží v celé šířce: Slaniska a Vraní útesy s osadami, kameny, lidmi, úkoly a 288 tvory, Hraniční vrchy místo zdi, mosty a palisády průchozí tak, jak jsou nakreslené ([spec](docs/milestones/M6.4.md))                                                                                                                  | ze starého kraje pěšky třemi cestami do Solniček, Kotvína a Podmajáčí (E2E `town`), audity `join`, `decks`         | hotovo, vydáno ve verzi 20261224.0700                                                                                                                      |
| M6.5   | truhla postavy a společná truhla účtu, viditelná zbroj, stráže, lidé na cestách a namluvené pozdravy všech 56 lidí ([spec](docs/milestones/M6.5.md))                                                                                                                                                                        | dvě postavy jednoho účtu si předají věc přes společnou truhlu (E2E `chest`), `inventory verify` bez nesouladu      | hotovo, vydáno ve verzi 20261225.1100                                                                                                                      |
| M6.7   | ★ ovládání prsty na iPadu: páčka a kulatá tlačítka u palců, podržení, velká místa v oknech, softwarová klávesnice, texty bez kláves ([spec](docs/milestones/M6.7.md), [ADR 0087](docs/adr/0087-touch-tap-hold-carry.md))                                                                                                    | celá hra na iPadu bez klávesnice a myši, na počítači beze změny                                                    | hotové, vydáno 20261225.2030                                                                                                                               |
| R2     | souboje: útoky ohlášené na zemi, přerušení, dvanáct dovedností pro 10.–20. úroveň, druhá stránka lišty; pak lidští nepřátelé, řetěz událostí a vrchol Hlásky ([spec](docs/milestones/R2.md))                                                                                                                                | kdo vidí značku, stihne z ní odejít i se zpožděním 200 ms                                                          | hotovo, vydané celé (R2.1 až R2.4)                                                                                                                         |
| R3     | zkouška na úrovni 20: dvě odpovědi pro každou třídu, proměněná tlačítka a využití dovednostních bodů ([spec](docs/milestones/R3.md))                                                                                                                                                                                        | hotovo: R3.1 vydáno 20261226.1700, R3.2 vydáno 20261227.0700                                                       |
| T1     | Příliv I, první díl P1 „Moře se vrací“: dno moře jižně od Slanisk, příliv každých 25 minut, vesnice Brodec, člun z Kotvína a šestnáct nálezů, bez nepřátel ([spec](docs/milestones/T1.md), [ADR 0095](docs/adr/0095-the-sea-has-a-clock.md))                                                                                | dva celé přílivy na iPadu vlastníka, jízda proudem a nález (E2E `tide`)                                            | vydáno 20261227.1430, migrace `0022_p1_tide_finds`                                                                                                         |
| T2     | Příliv I, díly P2 až P5 „Kam chodí moře“: úrovně 21 až 23, krabi v kbelících a kajutách, Pan domácí, 9. kapitola, řetěz Velká voda a devět světel ([spec](docs/milestones/T2.md))                                                                                                                                           | vydáno 20261227.1430                                                                                               |
| V1     | Dřímající Výheň, první sen: každá rána po sobě nechá bezpečnou kůru, pak stoupne žár; jeden souboj vedle kamene U Hlásky, zatím jen pro správu ([spec](docs/milestones/V1.md), [ADR 0096](docs/adr/0096-the-blow-makes-the-ground-safe.md))                                                                                 | pět soubojů majitele na iPadu: stojí ve čtvrtém na kůře i bez nápovědy?                                            | spí, vydáno 20261227.1930                                                                                                                                  |
| V3     | Sedm přezek: kovář Radim za zlaťáky a žhavá zrnka překalí přezku pro každé místo výstroje, zůstane i pod jinou zbrojí; zatím vypnuté, zrnka přijdou se sny V2 ([spec](docs/milestones/V3.md), [ADR 0097](docs/adr/0097-a-buckle-belongs-to-the-place.md))                                                                   | zaplatí se právě jednou i po výpadku databáze                                                                      | spí, vydáno 20261227.1930, migrace `0023_v3_buckles`                                                                                                       |
| G1     | hra bez přihlášení: „Hrát jako host“, postava v databázi, registrace později z nabídky a se vším, co postava má; host nepíše ([spec](docs/milestones/G1.md), [ADR 0098](docs/adr/0098-a-guest-is-an-account-without-a-password.md))                                                                                         | z titulní obrazovky do světa bez e-mailu, po registraci tatáž postava (E2E `guest`)                                | hotovo, vydáno ve verzi 20261228.0800, migrace `0024_guests`                                                                                               |
| D1     | družina: nejvýš tři postavy bez vůdce, společné zkušenosti, úkoly a kořist, kamarádi na obrazovce a na mapě, „Srovnat krok“ ([spec](docs/milestones/D1.md), [ADR 0099](docs/adr/0099-a-bond-without-a-leader.md))                                                                                                           | postavy na úrovni 20, 14 a 4 hrají spolu tentýž souboj (E2E `party`)                                               | hotovo, vydáno 20261228.1800, čeká na večer se skutečnými lidmi                                                                                            |
| D2     | Toník: člověk z příběhu, který jde s tím, kdo hraje sám; nebije, mluví, varuje, hodí kamínek a přinese kořist, od K1 i léčí ([spec](docs/milestones/D2.md), [ADR 0100](docs/adr/0100-a-companion-is-nobodys-enemy.md))                                                                                                      | nejvýš + 15 % k hodině lovu a majitel ho chce s sebou i druhý večer                                                | hotovo (E2E `companion`), vydáno 20261228.1800                                                                                                             |
| P6     | hodnosti IV až VI odpovědi: na úrovních 21 až 23 naučí Alžběta ke každému tlačítku jedno pravidlo navíc ([spec](docs/milestones/P6.md))                                                                                                                                                                                     | nejlepší hodina lovu nejvýš o desetinu lepší, silné souboje ve starých pásmech                                     | spí (`open_ranks: 3`), vydáno 20261228.1800, migrace `0025_p6_ranks`                                                                                       |
| H1     | hrad Strážov nad Pobořenou branou: projde se celý, nádvoří, místnosti, hradby dokola i vrchol věže, a nikdo v něm neútočí ([spec](docs/milestones/H1.md), [ADR 0102](docs/adr/0102-floors-over-the-land.md))                                                                                                                | kamarád na úrovni 1 dojde pěšky na věž, všechny díly prošlé klávesami, páčkou i ťukáním                            | hotovo, vydáno 20261228.2100, čeká na hodinu na skutečném iPadu; sklep a Nikdo přijdou v H2 a H3                                                           |
| HN+PV1 | dvě zkoušky na Hlásce, jen pro správu: „Nikdo“ (vodit ho pod lustr) a „Naslouchač“ (když ztichne, dát ruce pryč) ([spec](docs/milestones/HN-PV1.md), [ADR 0103](docs/adr/0103-a-skin-that-opens.md))                                                                                                                        | pět soubojů majitele s každým na iPadu                                                                             | hotové, vydáno 20261228.2300, spí; čeká na hru majitele (návod v §13)                                                                                      |
| L1     | ★ první dojem z tvorby postavy: obličeje s vlastní barvou a pohledem, postoj, večerní světlo, kamera na obličej, „Kým se staneš“ a opravené prosté oblečení ([lobby](docs/modules/client-shell.md#lobby-a-náhled-postavy))                                                                                                  | první osoba na obrazovce dřív než dosud, první vstup ≤ 5 MB, ve světě žádné zpomalení                              | hotovo, vydáno 20261228.2300, čeká na pohled na skutečném iPadu                                                                                            |
| K1     | tři kulaté dovednosti pod pravým palcem, popisky s výsledkem a Toník, který léčí buchtou ([dotyk](docs/modules/client-touch.md), [společníci](docs/modules/companions.md), [ADR 0104](docs/adr/0104-one-helper-at-a-time.md))                                                                                               | hodina lovu nejvýš o 15 % lepší, kruhy nezakryjí úkoly                                                             | hotovo, vydáno 20261229.1900, čeká na pár večerů majitele; potom osm tlačítek                                                                              |
| U1     | „Uživatelé“ ve „Správě hry“ jen pro admina: účty s e-mailem a posledním přihlášením, postavy, batohy a truhly, hosté ([spec](docs/milestones/U1.md), [ADR 0106](docs/adr/0106-admin-sees-accounts.md))                                                                                                                      | adresa neopustí server jinudy (test), stránka z 5 000 účtů do 0,3 s                                                | vydáno 31. 12. 2026 (20261231.2100)                                                                                                                        |
| M8     | party, přátelé, enchant (F2)                                                                                                                                                                                                                                                                                                | testy šancí se seedem                                                                                              | plán                                                                                                                                                       |
| M8.1   | světový boss, podíl na boji, sezónní akce                                                                                                                                                                                                                                                                                   | scénář `boss` v `sim:run`, kořist podle podílu                                                                     | plán                                                                                                                                                       |
| M9     | trade, craft, klany (F3), žebříčky, kosmetika                                                                                                                                                                                                                                                                               | trade bez duplikace (test souběhu)                                                                                 | plán                                                                                                                                                       |
| M10    | PvP/karma, instance a první dungeon (F3–F4)                                                                                                                                                                                                                                                                                 | stavový automat karmy pokryt testy                                                                                 | plán                                                                                                                                                       |
| M11    | úrovně 21–40, druhé povolání, více procesů, angličtina                                                                                                                                                                                                                                                                      | 300 botů ve 3 zónách na 2 procesech                                                                                | plán                                                                                                                                                       |

## Známá omezení (M1)

- Heslo nejde obnovit. Registrace prozradí, že e-mail už existuje. (Ověření e-mailu přidává
  M4.1, obnovu hesla P1.)
- Odhlášení zneplatní refresh cookie, ale vydaný access token platí do vypršení (max. 15 min)
  a otevřené herní spojení se neukončí.
- Rate limity, reconnect okna a detekce duplicitního přihlášení platí v rámci jednoho procesu.
- Při pádu serveru bez korektního vypnutí se ztratí změny od posledního autosave (max. 60 s).
- Klient (Colyseus SDK) se po výpadku spojení znovu připojí sám, jen pokud byl v místnosti
  aspoň 5 s. Při dřívějším výpadku skončí spojení chybou a postava zůstane ve světě až do konce
  reconnect okna (20 s).

Podrobně v [docs/milestones/M1.md](docs/milestones/M1.md) §12 a v ADR
[0005](docs/adr/0005-auth-sessions.md) a [0006](docs/adr/0006-zone-presence.md).

## Známá omezení (M2)

- Postavy se navzájem neblokují (kolize entit nebudou nikdy), všichni hráči mají stejnou rychlost.
- Cesta smí být dlouhá nejvýš `movement.route.max_length_m` z `balance.yaml` (4 000 m, tedy celá zóna; od
  M4.15, ADR 0048). „Nedosažitelné“ znamená, že cesta opravdu neexistuje (cíl v jiné průchozí
  oblasti mapy). Hledání cesty má férový rozpočet: každá postava má vlastní kredit uzlů A\*
  a zóna pojistku na tick, takže hráč, který spamuje dlouhá hledání, dostává „Server je vytížený“
  jen sám (ADR [0008](docs/adr/0008-fair-path-search.md), výsledky v M2.md §14).
- Výška terénu je jen kosmetická, klik se promítá do roviny y = 0.
- Klient kreslí mapu zapečenou ve svém buildu; server a klient se proto nasazují ze stejného commitu.
- Ruční úpravy mapy v Tiled přepíše další `pnpm map:generate` (viz [docs/maps.md](docs/maps.md)).
- `HTTP_RATE_LIMIT_SCALE` uvolní limity HTTP API pro celý stack; patří jen do vývoje.

Podrobně v [docs/milestones/M2.md](docs/milestones/M2.md) §13 a v
[ADR 0007](docs/adr/0007-map-movement-aoi.md) a [0008](docs/adr/0008-fair-path-search.md).

## Známá omezení (M3)

- Aggro i útoky měří jen vzdálenost, bez přímé viditelnosti: mob zaútočí i přes zeď domu.
- Auto-útok runového mága je okamžitý na 10 m (bez projektilu), vlky jde utéct jen těžko.
- Mob drží prvního nepřítele (žádná tabulka hrozby, moby si nepomáhají).
- Smrt nemá postih; kořist je v obsahu jen připravená (M5).
- Moby a hráči procházejí jeden druhým (kolize entit nebudou nikdy).

Podrobně v [docs/milestones/M3.md](docs/milestones/M3.md) §13 a v
[ADR 0009](docs/adr/0009-mobs-combat-death.md).

## Známá omezení (M4)

- Bez družiny (D1) dostane zkušenosti jen ten, kdo moba dorazil (jde „ukrást“ zabití).
- Smrt zatím zkušenosti nebere (konstanta `death_xp_penalty_pct` je 0), SP zatím nejdou utratit.
- Magický útok a obrana se jen zobrazují (magické poškození přijde se skilly).
- Vlastnosti mobů nerostou s úrovní (čísla jsou v obsahu u každého moba).
- Změněná tabulka zkušeností jen ořízne uložené XP při načtení, sama postavu nepovýší.

Podrobně v [docs/milestones/M4.md](docs/milestones/M4.md) §13 a v
[ADR 0010](docs/adr/0010-progression-stats.md).

## Známá omezení (M4.1)

- Změna e-mailu zatím není (obnovu hesla přidává P1).
- Limity odesílání e-mailů jsou v paměti procesu: po restartu serveru může přijít odkaz dřív než
  za 60 s.
- Doručení nemá frontu ani opakování: když SMTP selže, e-mail se ztratí (zaloguje se chyba)
  a hráč si nechá poslat nový („Poslat znovu“).
- Už otevřené herní spojení se nekontroluje znovu (ověření se nikdy neodebírá).
- Při vypnutí serveru se nečeká na e-maily, které se právě odesílají; hráč si nechá poslat nový.
- Když se stránka s odkazem znovu načte dřív, než ověření projde (server nedostupný), odkaz
  z adresy už zmizel a je potřeba ho z e-mailu otevřít znovu (token se v prohlížeči nikde
  neukládá).

Podrobně v [docs/milestones/M4.1.md](docs/milestones/M4.1.md) a v
[ADR 0011](docs/adr/0011-email-verification.md).

## Známá omezení (M4.2)

- Částečná cesta nepokračuje sama: po dojití je potřeba kliknout znovu.
- Brod se prochází stejnou rychlostí jako souš, jinde se plavat nedá.
- Ukazatele nemají kolizi (tenký sloup, jen vizuál).
- Medovou louku sdílí všichni: při mnoha nových hráčích naráz může být mobů málo.
- Úroveň 2 → 3 jde na louce pomalu (528 XP, asi 26–33 zabití); dalším krokem jsou vlci v Kotlině.
- Hladina potoka se kreslí i přes svah břehu, takže postava stojící na krajním průchozím políčku
  vypadá, jako by stála na okraji vody (kosmetika z M2, chůze vodou to není).
- Kdo bez oddechu útočí na další moby (třeba opakovaně `Tab` a `F` uprostřed boje), může mít
  proti sobě dva naráz a runový mág pak klesne nízko; jednotlivý souboj je bezpečný.

Podrobně v [docs/milestones/M4.2.md](docs/milestones/M4.2.md) §14 a v
[ADR 0012](docs/adr/0012-partial-paths-client-movement.md).

## Známá omezení (M4.4)

- Kvalita grafiky a celá obrazovka se ukládají jen v prohlížeči (ostatní jde s účtem).
- Vyhlazování hran (kvalita grafiky) se změní až po obnovení stránky.
- Bez souborů ilustrací, loga a zvuků hra ukáže CSS pozadí a textové logo a hraje potichu.
- Panel nastavení neumí kvalitu náhledu v otevřeném lobby změnit za běhu (projeví se při
  dalším otevření lobby).
- Náhled postavy potřebuje WebGL, bez něj lobby ukáže jen text (modely postav od M4.3).
- Město pro výběr hudby je obdélník kolem hradeb a bran z mapy (bez nich kruh kolem spawnu).

Podrobně v [docs/milestones/M4.4.md](docs/milestones/M4.4.md) a v
[ADR 0013](docs/adr/0013-client-shell-settings-audio.md).

## Známá omezení (M4.3)

Body o kanci a broucích, stromech, bráně, holi, střechách a barvě oděvu vyřešil M4.3.1 (viz výše).

- Vzhled se volí jen při založení postavy, potom ho změnit nejde. Postavy z doby před M4.3 mají
  výchozí vzhled svého povolání.
- Bezplatná verze balíčku oděvů nemá brnění ani róbu: strážce nosí tónovaný oděv hraničáře,
  runový mág oděv vesničana. Další oděvy půjdou doplnit receptem a záznamem v obsahu bez změny
  kódu.
- Animované modely mají jen vlk, pavouk a polní ušák (krysa z FBX); kanec, brouci a kamenný krunýř zůstávají
  přebarvenými procedurálními tvary.
- Server a klient se nasazují společně (protokol v5): starší otevřená záložka dostane při vstupu
  4001 a obnoví se.
- Archivy assetů nejsou v repozitáři, `pnpm assets:build` proto jde spustit jen tam, kde jsou
  stažené; CI jen ověřuje shodu doručených souborů s manifestem.
- Stromy mají 2,7–4,2 tisíce trojúhelníků (listy jsou samostatné karty a skoro se nezjednoduší),
  v pohledu na okraj lesa tak na vysoké kvalitě vychází kolem 0,8 milionu trojúhelníků.
- Brána je otevřený oblouk složený z dílů hradby (díl brány ze stavebnice je zavřený); soubor
  `castle_gate.glb` (13 kB) se dál doručuje, ale svět ho nepoužívá.
- Strážce má až 9–11 meshů na postavu (cíl 8), hůl runového mága drží postava v klidu šikmo přes
  tělo a zjednodušená zřícená věž je hrubší; jde o kosmetické ladění receptů a `characters.yaml`.
- Hráč schovaný za domem není vidět (střechy se neprůhlední).
- Barva oděvu je jen jemný nádech přes texturu oblečení (například vínová na zeleném oděvu
  hraničáře vypadá jako tmavší zelená).

Podrobně v [docs/milestones/M4.3.md](docs/milestones/M4.3.md) §15 a v ADR
[0014](docs/adr/0014-asset-pipeline-licensing.md) a [0015](docs/adr/0015-character-appearance.md).

## Známá omezení (M4.3.1)

Druhý průchod grafikou odstranil většinu omezení M4.3: tónově mapované denní světlo s oblohou
a mlhou v barvě horizontu, ostrá dlažba náměstí, kamenné hradby s cimbuřím, brána s věžemi,
mříží a prapory, studna jako model, průhledné střechy nad vlastní postavou, kanec a brouci jako
animované modely, štít na předloktí a hůl svisle v klidu, výrazné barvy oděvu (jen látka), voda
s vlnkami a pěnou u břehu, travní porost a vzdálené stromy jako jednodušší modely. Zbývá:

- Měkké stíny jsou jen širší PCF (three r187 už `PCFSoftShadowMap` nemá), bez ambientní okluze.
- Okraje potoka a skalnatých ploch kopírují mřížku 1 m, takže jsou zubaté; hranu brodu proti
  hluboké vodě nic nezjemňuje.
- Vytažená mříž brány ukazuje pod překladem hlavně hroty; vědro stojí vedle studny, ne na roubení.
- Zprůhledněná střecha odhalí plochý vršek domu (pohled jako v řezu); horní část zdí se
  nezprůhledňuje. Na nízké kvalitě (procedurální domy) se střechy nezprůhledňují vůbec.
- Brouk má dlouhé tenké nohy pavouka, syntetická chůze kance je prosté kývání nohou bez kolen.
- Hůl runového mága stojí v klidu svisle před tělem a hlavice z některých úhlů zakrývá obličej;
  při chůzi a útoku se hůl i štít hýbou s rukou.
- Porost se přestavuje po 4 m, okraj okna proto mírně poskakuje (zmenšování ho většinou skryje);
  vítr ho rozhýbe jen s animovanou vodou.
- Ve městě s 25 hráči na vysoké kvalitě vychází 316–345 volání kreslení z limitu 350; na slabším
  GPU pomůže střední kvalita (kolem 250).
- Keře jsou hodně tmavé, travnaté plochy ve městě dost syté.

Podrobně v [docs/milestones/M4.3.1.md](docs/milestones/M4.3.1.md) §11 a v
[ADR 0017](docs/adr/0017-environment-look-v2.md).

## Známá omezení (M4.5)

- Běh nemá vlastní animaci sprintu: postava při běhu hraje klip běhu rychleji (samostatný klip
  by potřeboval pipeline assetů).
- Minimapa a mapa ukazují jen hráče a moby v okolí postavy (AOI 3 × 3 buňky po 32 m), takže
  okraj minimapy při oddálení na 72 m může být prázdnější než 3D pohled.
- Kompas ukazuje u cíle jen značku a vzdálenost, ne jméno; když se dvě značky
  překryjí na okraji kompasu, vzdálenost se ukáže jen u důležitější z nich.
- Útočný mob rychlejší než 5 m/s teď dožene jdoucího hráče (oprava pronásledování v M4.5);
  běžící hráč mimo boj mu uteče.

Podrobně v [docs/milestones/M4.5.md](docs/milestones/M4.5.md) §15 a v [ADR 0016](docs/adr/0016-running.md).

## Známá omezení (M4.6)

- Na přechodu mezi dvěma směry (zpráva dorazí těsně před tickem serveru nebo těsně po něm) se
  předpověď a server mohou lišit o jeden krok (0,5 m chůze, 0,7 m běh); klient to plynule dorovná,
  skok nastane jen nad 3 m. V `sim:run -- --scenario steer` jde o zhruba 3 % potvrzení, p95
  odchylky je 0 m.
- Kamera nekoliduje se zdmi a domy (může se schovat za hradbu), skákání a ovládání myší oběma
  tlačítky nejsou (mimo rozsah M4.6).
- Pohyb klávesami potřebuje, aby karta prohlížeče byla vidět: skrytá karta zastaví snímky, a tím
  i heartbeat, takže server postavu do 0,6 s zastaví.
- Ostatní hráči vidí řízenou postavu přes běžnou interpolaci stavu (s kvantováním pozice na 1,6 cm),
  ne přes předpověď.
- Přepínač simulované odezvy `?lag=<ms>` existuje jen ve vývojovém serveru Vite a zpožďuje zprávy,
  ne záplaty stavu.
- Průběh průvodce prvními kroky jde od M4.16 s účtem. Uražená vzdálenost rozpracovaného kroku
  pohybu nebo běhu se po obnovení stránky počítá od nuly.

Podrobně v [docs/milestones/M4.6.md](docs/milestones/M4.6.md) §15 a v
[ADR 0022](docs/adr/0022-wasd-steering.md).

## Známá omezení (M4.7)

- Ban, umlčení a změna role z CLI se k hráči ve hře dostanou až s další kontrolou moderace
  (`MODERATION_POLL_INTERVAL_S`, 15 s); přihlášení a obnovu relace ban zablokuje hned.
- Filtr slov stojí na seznamech v `content/moderation.yaml`, obejít se dá (proto blokování,
  nahlášení a umlčení). Vulgarismy (ne urážky) projdou a skryje je až klient podle nastavení.
- Kontext nahlášení je jen v paměti zóny (posledních 500 řádků): po restartu serveru se k dřívějším
  zprávám nahlášení nepřiloží. Chat se jinak neukládá, historie po odchodu zmizí.
- Kontextová nabídka (šeptat, blokovat, nahlásit, akce GM) je zatím jen na jménech v chatu, ne na
  postavách ve 3D světě (napojení na výběr cíle ve světě přijde později). Start
  události ve hře přišel v M5.1, ban ze hry v M4.12 (okno „Správa hry“). Webový panel moderátora a chat skupiny přes
  zóny nejsou.

Podrobně v [docs/milestones/M4.7.md](docs/milestones/M4.7.md) a v ADR
[0023](docs/adr/0023-chat.md) a [0024](docs/adr/0024-roles-moderation.md).

## Známá omezení (M4.8)

- Sedící póza je procedurální (sed na zemi s nataženýma nohama, snížená figura na smyčce stání),
  dodané animační sady klip sezení na zemi nemají; přechod do sedu je krátké prolnutí, ne animace
  usedání. Na svahu se nohy mohou mírně zanořit do terénu, ruce a zbraň zůstávají v pozici stání.
- Pravé tlačítko (interakce) na hráči či tvorovi jen vybere cíl, na kořisti ji sebere (od M5)
  a s NPC začne rozhovor (od M6). Kdo byl zvyklý útočit pravým tlačítkem, má klávesu `1`
  nebo levé tlačítko.
- Sezení se neukládá: po přihlášení postava vždy stojí (převzetí postavy a obnovení spojení ho
  zachovají). V boji (8 s od posledního úderu) si sednout nejde, protože by regenerace stejně
  neběžela.
- Odmítnutý pohyb (klik do vody, mimo zónu) ani heartbeat kláves postavu nezvedne; zvedne ji až
  pohyb, který opravdu začne. Moby si nesedají a jejich AI na sedící postavu nereaguje jinak.
- M4.8.1: sloty 3–5 lišty akcí byly jen prázdné rámečky; od M7 je lišta nastavitelná a výchozí
  sloty 3–5 nesou první dovednosti třídy. Na velmi úzkém
  okně (pod asi 560 px) se chat a koule s lištou mírně překrývají; skrytý chat (`H`) místo uvolní.

Podrobně v [docs/milestones/M4.8.md](docs/milestones/M4.8.md) §15 a v
[ADR 0025](docs/adr/0025-mouse-controls-resting.md).

## Známá omezení (M5)

- Kořist na zemi je jen v paměti zóny: po restartu serveru zmizí (sebrané předměty zůstávají).
- Stohy nejde dělit, předměty nejde zahodit na zem, sklad, dělení kořisti ve skupině
  (M8) ani vylepšování (M8) zatím nejsou. Zbraně jsou jen jednoruční.
- Lobby ukazuje u postavy výchozí zbraň třídy, ne nasazenou (`GET /api/characters` se nemění).
- Zvuk sebrání je zatím obecný zvuk rozhraní (vlastní zvuk kořisti chybí).

Podrobně v [docs/milestones/M5.md](docs/milestones/M5.md) a v ADR
[0027](docs/adr/0027-inventory-ledger.md) a [0028](docs/adr/0028-loot-rights.md).

## Známá omezení (M5.1)

- Odměna uschovaná pro hráče, který v okamžiku vítězství chyběl, je jen v paměti serveru: restart
  ji smaže (a po `hold_s` propadne). Kdo odejde během transakce odměny, dostane peníze a předmět
  hned a XP při dalším vstupu do `hold_s`; vrátí-li se později (nebo po restartu), XP propadne
  a upozornění to řekne (nikdy neukáže XP, které hráč nedostal).
- Odměna nezávisí na podílu, od M4.16 jen na úrovni a povolání postavy. Práh `min_share` (2 %) má v nájezdu strop
  20 bodů, aby desítky silných hráčů nevyřadily začátečníky a léčitele; cvičný poplach platí všem stejně.
- Invaze nepoškozuje město ani NPC a běží jen v zóně serveru. Běžící invaze restart nepřežije
  (`aborted`), zmeškaný plánovaný start se nedohání.
- Časy v rozvrhu jsou pražské; klient ukazuje odpočty, ne místní čas začátku.
- Útočníci táhnou na tržiště, které je zároveň místem oživení: hráče nízké úrovně ve městě
  o víkendu v 19:00 napadnou i tam (smrt nestojí XP). Cvičný poplach (`gate_drill`) zvládne
  postava úrovně 1 jen s oživováním; je určený pro správce a E2E.

Podrobně v [docs/milestones/M5.1.md](docs/milestones/M5.1.md) a v
[ADR 0033](docs/adr/0033-events-lite.md).

## Známá omezení (M7)

- Dovednosti nemají úrovně (ranky) a SP se zatím za nic neutrácí; trenéři dovedností nejsou.
  Plošné poškození, omráčení a umlčení nejsou, zásah sesílání nepřeruší a viditelnost cíle
  (překážky) se nekontroluje. Dovednost na tvora, ke kterému vede cesta delší než 60 m (třeba za hradbou), se odmítne.
- Efekty se neukládají: po odhlášení a novém přihlášení jsou pryč (převzetí postavy a obnovení
  spojení je zachovají). Běžící přebíjení odhlášení přežije (server si ho pamatuje do dalšího
  vstupu), restart serveru ho ale smaže. Lišta má jednu řadu s 10 pozicemi (od M4.9; 12 + 12
  z roadmapy je pozdější rozšíření) na útok, sednutí, dovednosti a od M4.10 i použitelné předměty.
- Ikony efektů jsou jen u vlastní postavy a v rámečku cíle, nad hlavami ostatních ne. Nové
  zvuky dovedností nejsou (hrají existující zvuky zásahu), efekty jsou procedurální.
- Spojenecké dovednosti (Ochranná a Hojivá runa) jdou na sebe nebo na vybraného hráče; skupiny
  (party) přijdou v M8.

Podrobně v [docs/milestones/M7.md](docs/milestones/M7.md) (§1, §17) a v
[ADR 0031](docs/adr/0031-skills-effects.md) a [ADR 0032](docs/adr/0032-hotbar-persistence.md).

## Známá omezení (M6.2)

- Svět je jedna zóna; více zón s přechody, svitek návratu a mlha mapy na serveru jsou navržené
  pro M10/M11. Lidé a obchody jsou od M6, úkoly od M6.1;
  dno Popelného kotle čeká na světového bosse (M8.1).
- Výšky terénu jsou jen vizuální: server počítá pohyb ve 2D, strmá místa jsou neprůchozí a útesy
  se obcházejí po cestách.
- Nabíjení cestovních kamenů se neukládá (odhlášení ho zruší). Cesta je zdarma, poplatek je jen
  připravený háček.
- Prozkoumaná místa atlasu jsou dál jen v prohlížeči (`ronnage.mapfog.v1.*`, převedená z mřížky
  32 × 32 na 128 × 128); jiný prohlížeč začíná s prázdnou mapou. Skrytá místa se v atlasu
  ukážou až po objevení.
- Atlas se maluje v prohlížeči po načtení scény (asi 1–2 s po kouscích); do té doby minimapa
  ukazuje obraz z M4.5.

Podrobně v [docs/milestones/M6.2.md](docs/milestones/M6.2.md) (§19, §20) a v ADR 0038–0041.

## Známá omezení (M4.11)

- Smazanou postavu hráč obnovit nemůže; operátor jen ručně v SQL (`deleted_at = NULL`), pokud
  jméno mezitím nikdo nezabral (ADR 0042). Server kvůli tomu restartovat netřeba, postava
  se vrátí do lobby a pustí do světa hned. Smazané postavy se z databáze nikdy nečistí.
- Kontrola „postava je ve světě“ a zámek proti vstupu během mazání jsou v paměti jednoho procesu
  (`CharacterDeletionGate`, stejně jako bariéra ukládání z M4.2); víc procesů by potřebovalo
  sdílený stav (M11).
- Trychtýř nováčků počítá jen první postavu účtu, i smazanou: když hráč první postavu smaže,
  jeho další postavy kroky ze zóny (`first_kill`, `level_2`, `level_5`) už nepočítají.

## Známá omezení (P1)

- Po obnově hesla platí už vydaný access token do vypršení (nejvýš 15 min) a otevřené herní
  spojení se neukončí; refresh cookie všech zařízení přestanou platit hned (i přihlášení nebo
  obnova relace, která se s obnovou hesla časově překryla, díky `credentials_epoch`). Texty pro
  hráče to tak i říkají.
- Limity e-mailů s obnovou hesla jsou v paměti procesu (po restartu serveru může přijít další
  odkaz dřív než za 60 s). Doručení nemá frontu ani opakování.
- Zálohy se nešifrují a nekopírují mimo stroj; obojí musí zařídit hostitel (ADR 0020 §5–6).
  Ztráta dat je při výchozím intervalu nejvýš 6 h.
- Hlášení chyb nemá webové rozhraní; čte se v okně „Správa hry“ (od M4.12), přes CLI a SQL. Ohlášená údržba a telemetrie přišly v P1.2
  (viz níže).

Podrobně v [docs/milestones/P1.md](docs/milestones/P1.md) a v ADR
[0018](docs/adr/0018-password-reset.md), [0019](docs/adr/0019-bug-reports.md) a
[0020](docs/adr/0020-database-backups.md).

## Známá omezení (P1.2)

- Údržbu jde ohlásit jen s předstihem (`--in`), ne na pevný čas (`--at`), a bez opakování. Zavřená
  zóna nepustí ani GM (žádná výjimka pro správce). Záloha před údržbou se nespouští sama.
- Server okno údržby vidí až pollem (`MAINTENANCE_POLL_INTERVAL_S`, 5 s): odpočet i zrušení se
  k hráčům dostanou s tímto zpožděním. Okno ohlášené kratší dobou než poll může zóna zavřít až
  s ním.
- Zavřená zóna drží proces naživu, dokud ho operátor nerestartuje nebo okno nezruší.
- Zrušení během už běžícího ukládání při zavření ho nezastaví: hráči se odpojí, ale hned se můžou
  vrátit. Řádek o údržbě na úvodní obrazovce a v lobby se obnoví jen při jejich zobrazení.
- Trychtýř nováčků je čítač událostí, ne sledování jednotlivců: od M4.9 (až 3 postavy na účet)
  `character_created`, `first_kill`, `level_2` a `level_5` počítají jen první (nejstarší) postavu
  účtu, další postavy se nezapočítají (do M4.9 se počítala každá založená postava), ověření e-mailu přes odkaz z obnovy hesla se nepočítá
  a pád serveru mezi zabitím a uložením může krok „první úlovek“ započítat dvakrát.
- Teplotní mapa je hrubá (8 m, hodina UTC), v Grafaně není (jen CLI a SQL) a vzorkuje se jen
  u živých hráčů, kteří nejsou v combat-logout lingeru.

Podrobně v [docs/milestones/P1.2.md](docs/milestones/P1.2.md) a v
[ADR 0026](docs/adr/0026-maintenance-telemetry.md).

## Verze

CalVer `RRRRMMDD.HHMM` v [`version.json`](version.json). Server ji vrací v `GET /health`,
klient ji má zapečenou v buildu a zobrazuje ji v rohu obrazovky.

## Právní poznámka

Projekt přebírá jen obecné herní mechaniky. Nepoužívá názvy, texty, grafiku, data ani kód
z Lineage II nebo L2J (viz [ADR 0004](docs/adr/0004-naming-and-legal.md)). Repo je privátní
a bez licence pro třetí strany.
