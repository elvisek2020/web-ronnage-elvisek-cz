# Roadmapa RonnAge po M4.4

Návrh pořadí dalších milníků (prosinec 2026). Hotové jsou M0–M4 a M4.1–M4.4. M4.3 (grafika
a vzhled postavy) je hotová, v produkci běží jedna zóna Zelená úžlabina. Pořadí určuje
**hodnota pro hráčstvo ÷ úsilí a riziko**. Nejdřív jdou levné výhry v orientaci a ovládání, potom
sociální základ (chat), MVP podle PRD (M5, M7, M6) a nakonec obsah, který na nich stojí (úkoly,
události, větší svět). Bumpy protokolu se sdružují, **nejvýš jeden na milník**, protože každý
bump odpojí přihlášené klienty (4001).

Nápady uživatele jsou označené ★. Odhady: S = dny, M = do 2 týdnů, L = 2–4 týdny, XL = víc.

## 1. Tabulka milníků

| Milník | Obsah                                                                                                                                               | Přijetí                                                                      | Odhad | Závislosti |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ----- | ---------- |
| M4.3 ★ | **lepší grafika**: terén, modely postav, vzhled postavy (hotovo)                                                                                    | textury terénu, modely postav, vzhled vidí ostatní                           | L     | M4.2       |
| P1     | provoz (souběžně): zálohy DB s testem obnovy, ohlášená údržba, obnova hesla, serverová telemetrie, „Nahlásit chybu“, ADR bez placených výhod        | obnova zálohy v CI projde, restart ohlásí odpočet a nic se neztratí          | M     | –          |
| M4.5 ★ | orientace a ovládání: **kompas**, **minimapa**, mapa na `M` se špendlíkem, **běh na Shift**, registr kláves, jmenovky a barvy úrovní, nápis oblasti | na minimapě je vidět okolí, běh je o 40 % rychlejší a v boji se vypne        | L     | M4.3       |
| M4.6 ★ | **pohyb WASD** (`steer`, kolize, skluz po stěně), kamera za postavou, průvodce prvními kroky                                                        | WASD bez cukání při 150 ms pingu, 50 botů se `steer`, desync pod 0,5 m       | L     | M4.5       |
| M4.7   | chat (okolí, zóna, šepot, systém), bubliny, blokování a nahlášení, minimální GM nástroje s auditem                                                  | dva prohlížeče si píšou, blokovaná postava je skrytá, GM příkaz je v auditu  | L     | P1         |
| M5     | drop, pickup, inventář, equip + štítky kořisti, popisky a porovnání výbavy, vzácné pojmenované moby, pravidla práva na kořist                       | předmět přežije restart, cizí kořist nejde sebrat v ochranné době            | XL    | M4.7       |
| M5.1 ★ | **události lite**: invaze na město a víkend dvojnásobných XP (rozvrh nebo GM)                                                                       | invaze proběhne se seedem v `sim:run`, odměnu dostanou všichni, kdo přispěli | M     | M5, M4.7   |
| M7     | skilly a třídy (F2) + lišta rychlých akcí, lišta sesílání a buffů, sednout a odpočívat, cíl cíle a assist, první dovednosti mobů                    | nová třída jen přes YAML, lišta přežije přihlášení na jiném počítači         | XL    | M5         |
| M6     | NPC obchod, perzistence, ledger, load test + rozhovory s NPC jako vstup do služeb, volitelně sklad                                                  | 300 botů, tick p99 pod 30 ms, nákup jen přes ledger                          | L     | M7         |
| M6.1 ★ | **úkoly**: quest systém a deník, úvodní linka úžlabiny, interaktivní objekty, denní zakázky, hostinec, úspěchy, centrum oznámení                    | nová postava dojde linkou do úrovně 8 (E2E `quest`)                          | XL    | M6         |
| M6.2 ★ | **větší svět**: zvětšená úžlabina, více zón s přechody, zóna 10–20, cestovní kameny, přehled světa                                                  | postava přejde do 2. zóny a zpět bez duplikace a bez ztráty stavu            | XL    | M6.1       |
| M8     | party (sdílené XP, rámečky členů), přátelé a seznam online, enchant (F2)                                                                            | testy šancí se seedem, XP se dělí podle `balance.yaml`                       | L     | M6.2       |
| M8.1 ★ | **velké události**: světový boss s fázemi a varováním na zemi, podíl na boji, sezónní akce                                                          | boss se seedem v `sim:run` (scénář `boss`), kořist podle podílu              | L     | M8, M5.1   |
| M9     | trade, craft, klany (F3) + sběr surovin, žebříčky, kosmetika z úspěchů, heuristiky proti botům                                                      | trade bez duplikace (test souběhu)                                           | XL    | M8         |
| M10    | PvP a karma, instance (F3–F4) + první dungeon pro skupinu                                                                                           | stavový automat karmy pokryt testy, instance se po odchodu zruší             | XL    | M9         |
| M11    | dlouhodobý růst: úrovně 21–40, druhé povolání, škálování na více procesů (Redis), anglická verze                                                    | 300 botů ve 3 zónách na 2 procesech, p99 pod 30 ms                           | XL    | M10        |

Kde skončily nápady uživatele:

| ★ Nápad                 | Milník     | Poznámka                                                                 |
| ----------------------- | ---------- | ------------------------------------------------------------------------ |
| kompas a minimapa       | M4.5       | čistě klient, bez nových dat ze serveru (AOI zůstává)                    |
| běh na Shift            | M4.5       | příznak `run` v `move_to`, přepínač „vždy běžet“, vypnutí v boji         |
| pohyb WASD              | M4.6       | největší technické riziko sady, vlastní milník a ADR                     |
| lepší grafika           | M4.3       | hotovo; denní cyklus, počasí a art nových zón v M6.2 a v zásobníku       |
| větší svět a další zóny | M6.2       | nejdřív zvětšit úžlabinu, potom více zón                                 |
| eventy                  | M5.1, M8.1 | lite verze hned po kořisti, boss a sezónní akce po party                 |
| questy                  | M6.1       | po NPC; když se M7 protáhne, jde M6.1 hned po M5 (ledger existuje od M5) |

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

### M6.1 Úkoly ★

- **Proč:** úkoly dávají lovu směr a vedou nováčky světem. Úvodní linka je největší páka na
  udržení hráčstva.
- **Co:** typy zabij, sesbírej, promluv, doruč, použij objekt a doprovoď. Deník na `J`, značky
  nad NPC. Úvodní linka 8–12 úkolů od tržiště přes Medovou louku a brod ke Kotlině
  a Prastarému kamenokrunýři, převezme průvodce z M4.6. Denní zakázky na tabuli vyhlášek.
  Hostinec s odpočinkem (bonus XP po offline době). Úspěchy a tituly. Centrum oznámení.
- **Technika:** sim modul `quests` jen na EventBus (`spawn.mob_killed`, `inventory.item_added`,
  `npc.talked`), cíle jako discriminated union v content-schema, `content/quests/*.yaml`.
  Migrace `character_quest`, `character_achievement`, `rested_since`. Den pro denní úkoly
  posílá server systémovým příkazem `quests.day_changed`. Vzorec odpočinku ve `formulas.ts`.
  Interaktivní objekty jako vrstva `interactables` v Tiled a C→S `interact {entityId}`.
  Bump protokolu, E2E scénář `quest`.
- **Rizika:** obsah je dražší než technika (texty, vlastní lore podle ADR 0004, playtest).
  Odměny XP nesmí nahradit lov.

### M6.2 Větší svět ★

- **Proč:** 256 m zóna se rychle okouká a pro 300 lidí nestačí. Nápad uživatele.
- **Co:** krok 1 zvětšit úžlabinu v rámci kvantizace 0–1024 m (bez nové techniky). Krok 2 více
  zón (les pro úrovně 10–20, horský průsmyk) s přechodem branou a obrazovkou načítání. Cestovní
  kameny a svitek návratu. Přehled světa na mapě.
- **Technika:** jedna ZoneRoom na zone id (`filterBy(['zoneId'])`), nová ADR nahrazuje ADR 0006
  §7. Portály v Tiled (`zone_exit {target_zone, target_spawn}`) s kontrolou referencí
  v content-build. Přechod: uložení v DB transakci, jednorázový podepsaný transfer ticket,
  S→C `zone_transfer`, join s `transferTicket` (bump protokolu). Duplicitní přihlášení (4006)
  musí platit napříč zónami. Sloupec `zone_id` už existuje. `content/world.yaml`, migrace
  `character_waypoint`. Mlha mapy se přesune na server. Klient načítá scény po zónách.
- **Rizika:** duplikace postav a předmětů při přechodu, výkon více zón v jednom procesu
  (měřit `tick_duration_ms` po zónách). Každá zóna potřebuje art a playtest.

### M8.1 Velké události ★

- **Proč:** vrcholný společný cíl pro komunitu, důvod tvořit družiny.
- **Co:** světový boss v časovém okně s fázemi a plošnými útoky s varováním na zemi, kořist
  podle podílu (družina jako celek). Sezónní akce (zimní slavnost, dožínky) s vlastními úkoly
  a kosmetickými odměnami.
- **Technika:** staví na `world_events` (M5.1), skillech (M7) a party (M8). S→C `telegraph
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
- **M7:** lišta 12 + 12 slotů uložená na serveru (`character_hotbar`, C→S `hotbar_set`),
  S→C `cooldowns`, lišta sesílání a buffů, sednout pro rychlejší regeneraci, `/assist`
  a „zaměř toho, kdo mě bije“, první dovednosti mobů (volání smečky, síť, útěk).
- **M6:** rámec rozhovorů s NPC (`content/dialogues/*.yaml`, `npc_interact`,
  `dialogue_choice`), obchod jako akce rozhovoru, volitelně sklad účtu.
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
17. Emoce a gesta (`/mávat`, `/sednout`, `/tančit`) (3, S): levná sociální interakce.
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
a usnadňuje boty), dotykové ovládání (mobil je non-goal PRD), postih XP za smrt (až s daty
z telemetrie), serverová mlha mapy před více zónami.

## 4. Řádky pro tabulku milníků v README

Sloupce podle README (`Milník | Obsah | Akceptace | Stav`). Řádky M5–M10 nahrazují stávající,
nové se vloží v tomto pořadí.

```markdown
| P1 | provoz: zálohy s testem obnovy, ohlášená údržba, obnova hesla, serverová telemetrie, nahlášení chyby | obnova zálohy v CI projde, restart ohlásí odpočet | plán |
| M4.5 | kompas, minimapa, mapa se špendlíkem, běh na Shift, přemapování kláves, jmenovky, nápis oblasti | minimapa ukáže okolí, běh se v boji vypne | plán |
| M4.6 | pohyb WASD s kolizemi, kamera za postavou, průvodce prvními kroky | 50 botů se `steer`, rozdíl pozic pod 0,5 m | plán |
| M4.7 | chat (okolí, zóna, šepot), blokování a nahlášení, minimální GM nástroje s auditem | dva prohlížeče si píšou, GM příkaz je v auditu | plán |
| M5 | drop, pickup, inventář, equip, právo na kořist, porovnání výbavy, vzácné moby | předmět přežije restart | plán |
| M5.1 | události lite: invaze na město, víkend dvojnásobných XP | invaze se seedem v `sim:run`, odměna pro všechny, kdo přispěli | plán |
| M7 | skilly a třídy (F2), lišta rychlých akcí, buffy, sednout, assist, dovednosti mobů; před M6 | nová třída jen přes YAML | plán |
| M6 | NPC rozhovory a obchod, perzistence, ledger, load test | 300 botů, tick p99 pod 30 ms | plán |
| M6.1 | úkoly a deník, úvodní linka, denní zakázky, hostinec, úspěchy | nová postava dojde linkou do úrovně 8 (E2E) | plán |
| M6.2 | větší svět: zvětšená úžlabina, více zón s přechody, cestovní kameny | přechod do 2. zóny a zpět bez duplikace | plán |
| M8 | party, přátelé, enchant (F2) | testy šancí se seedem | plán |
| M8.1 | světový boss, podíl na boji, sezónní akce | scénář `boss` v `sim:run`, kořist podle podílu | plán |
| M9 | trade, craft, klany (F3), žebříčky, kosmetika | trade bez duplikace (test souběhu) | plán |
| M10 | PvP/karma, instance a první dungeon (F3–F4) | stavový automat karmy pokryt testy | plán |
| M11 | úrovně 21–40, druhé povolání, více procesů, angličtina | 300 botů ve 3 zónách na 2 procesech | plán |
```
