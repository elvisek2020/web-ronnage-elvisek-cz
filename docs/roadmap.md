# Roadmapa RonnAge po M4.4

Návrh pořadí dalších milníků (prosinec 2026). Hotové jsou M0–M4, M4.1–M4.8, M4.3.1, P1
včetně druhé části P1.2 a M5. M4.6 a M4.7 vyšly společně s protokolem v7. M4.8 (ovládání myší
a sezení) s klientskou dávkou M4.8.1 (běh 9 m/s, skrytí chatu, panel „O hře“, koule životů
a many s lištou akcí), P1.2 (ohlášená údržba a telemetrie), M5 (kořist, inventář, výstroj
a účetní kniha), M7 (dovednosti, efekty a nastavitelná lišta akcí) a M5.1 (události lite) vyšly 22. 12. 2026 ve společném nočním vydání 20261222.0536 s protokolem v9 (jedno zvýšení z produkční v7, vývojová v8 z M4.8 se nevydala). M4.3 (grafika a vzhled postavy) je hotová, v produkci běží jedna zóna Zelená úžlabina. Pořadí určuje
**hodnota pro hráčstvo ÷ úsilí a riziko**. Nejdřív jdou levné výhry v orientaci a ovládání, potom
sociální základ (chat), MVP podle PRD (M5, M7, M6) a nakonec obsah, který na nich stojí (úkoly,
události, větší svět). Bumpy protokolu se sdružují, **nejvýš jeden na milník**, protože každý
bump odpojí přihlášené klienty (4001).

Nápady uživatele jsou označené ★. Odhady: S = dny, M = do 2 týdnů, L = 2–4 týdny, XL = víc.

## 1. Tabulka milníků

| Milník   | Obsah                                                                                                                                                                                                                                                                     | Přijetí                                                                      | Odhad | Závislosti |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ----- | ---------- |
| M4.3 ★   | **lepší grafika**: terén, modely postav, vzhled postavy (hotovo)                                                                                                                                                                                                          | textury terénu, modely postav, vzhled vidí ostatní                           | L     | M4.2       |
| M4.3.1 ★ | druhý průchod grafikou: světlo a obloha, dlažba, kamenné hradby, voda, travní porost, modely kance a brouků (hotovo)                                                                                                                                                      | referenční pohledy výrazně lepší, výkon v rozpočtu M4.3                      | M     | M4.3       |
| P1       | provoz (souběžně): zálohy DB s testem obnovy, ohlášená údržba, obnova hesla, serverová telemetrie, „Nahlásit chybu“, ADR bez placených výhod (hotovo: zálohy, obnova hesla, hlášení chyb a ADR v P1, ohlášená údržba a telemetrie v P1.2)                                 | obnova zálohy v CI projde, restart ohlásí odpočet a nic se neztratí          | M     | –          |
| M4.5 ★   | orientace a ovládání: **kompas**, **minimapa**, mapa na `M` se špendlíkem, **běh na Shift**, registr kláves, jmenovky a barvy úrovní, nápis oblasti (hotovo)                                                                                                              | na minimapě je vidět okolí, běh je o 40 % rychlejší a v boji se vypne        | L     | M4.3       |
| M4.6 ★   | **pohyb WASD** (`steer`, kolize, skluz po stěně), kamera za postavou, průvodce prvními kroky (hotovo)                                                                                                                                                                     | WASD bez cukání při 150 ms pingu, 50 botů se `steer`, desync pod 0,5 m       | L     | M4.5       |
| M4.7     | chat (okolí, zóna, šepot, systém), bubliny, blokování a nahlášení, minimální GM nástroje s auditem (hotovo, protokol v7 společně s M4.6)                                                                                                                                  | dva prohlížeče si píšou, blokovaná postava je skrytá, GM příkaz je v auditu  | L     | P1         |
| M4.8 ★   | **ovládání myší** (levé tlačítko na tvora útočí, pravé = interakce, vstup pro NPC z M6) a **sezení** s trojnásobnou regenerací (hotovo, vydáno 22. 12. 2026 s protokolem v9 spolu s P1.2, M5 a M7); dávka UI M4.8.1: běh 9 m/s, skrytí chatu, „O hře“, koule a lišta akcí | útok levým tlačítkem, vsedě regenerace ×3, v boji si sednout nejde           | M     | M4.7       |
| M5       | drop, pickup, inventář, equip + štítky kořisti, popisky a porovnání výbavy, vzácné pojmenované moby, pravidla práva na kořist (hotovo, vydáno 22. 12. 2026 s protokolem v9 spolu s M4.8, P1.2 a M7)                                                                       | předmět přežije restart, cizí kořist nejde sebrat v ochranné době            | XL    | M4.7       |
| M5.1 ★   | **události lite**: invaze na město a víkend dvojnásobných XP (rozvrh nebo GM; hotovo, vydáno 22. 12. 2026 v nočním vydání)                                                                                                                                                | invaze proběhne se seedem v `sim:run`, odměnu dostanou všichni, kdo přispěli | M     | M5, M4.7   |
| M7       | skilly a třídy (F2) + lišta rychlých akcí, lišta sesílání a buffů, cíl cíle a assist, první dovednosti mobů (sezení přešlo do M4.8; hotovo, vydáno 22. 12. 2026 s protokolem v9 spolu s M4.8, M5 a P1.2)                                                                  | nová třída jen přes YAML, lišta přežije přihlášení na jiném počítači         | XL    | M5         |
| M6       | NPC obchod, perzistence, ledger, load test + rozhovory s NPC jako vstup do služeb (pravé tlačítko, `interact` z M4.8), volitelně sklad                                                                                                                                    | 300 botů, tick p99 pod 30 ms, nákup jen přes ledger                          | L     | M7         |
| M6.1 ★   | **úkoly**: quest systém a deník, úvodní linka úžlabiny, interaktivní objekty, denní zakázky, hostinec, úspěchy, centrum oznámení                                                                                                                                          | nová postava dojde linkou do úrovně 8 (E2E `quest`)                          | XL    | M6         |
| M6.2 ★   | **větší svět**: zvětšená úžlabina, více zón s přechody, zóna 10–20, cestovní kameny, přehled světa                                                                                                                                                                        | postava přejde do 2. zóny a zpět bez duplikace a bez ztráty stavu            | XL    | M6.1       |
| M8       | party (sdílené XP, rámečky členů), přátelé a seznam online, enchant (F2)                                                                                                                                                                                                  | testy šancí se seedem, XP se dělí podle `balance.yaml`                       | L     | M6.2       |
| M8.1 ★   | **velké události**: světový boss s fázemi a varováním na zemi, podíl na boji, sezónní akce                                                                                                                                                                                | boss se seedem v `sim:run` (scénář `boss`), kořist podle podílu              | L     | M8, M5.1   |
| M9       | trade, craft, klany (F3) + sběr surovin, žebříčky, kosmetika z úspěchů, heuristiky proti botům                                                                                                                                                                            | trade bez duplikace (test souběhu)                                           | XL    | M8         |
| M10      | PvP a karma, instance (F3–F4) + první dungeon pro skupinu                                                                                                                                                                                                                 | stavový automat karmy pokryt testy, instance se po odchodu zruší             | XL    | M9         |
| M11      | dlouhodobý růst: úrovně 21–40, druhé povolání, škálování na více procesů (Redis), anglická verze                                                                                                                                                                          | 300 botů ve 3 zónách na 2 procesech, p99 pod 30 ms                           | XL    | M10        |

Kde skončily nápady uživatele:

| ★ Nápad                 | Milník     | Poznámka                                                                 |
| ----------------------- | ---------- | ------------------------------------------------------------------------ |
| kompas a minimapa       | M4.5       | hotovo; čistě klient, bez nových dat ze serveru (AOI zůstává)            |
| běh na Shift            | M4.5       | hotovo; `run` v `move_to`, `set_run`, „vždy běžet“, zámek v boji         |
| pohyb WASD              | M4.6       | největší technické riziko sady, vlastní milník a ADR                     |
| lepší grafika           | M4.3       | hotovo (M4.3 + M4.3.1); denní cyklus, počasí a nové zóny v M6.2          |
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
  `chat`, boti `--chat`. Odloženo: start eventu (čeká na M5.1), ban ze hry (jen CLI), kontextová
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
- **M6:** rámec rozhovorů s NPC (`content/dialogues/*.yaml`, `npc_interact`,
  `dialogue_choice`), obchod jako akce rozhovoru, volitelně sklad účtu. Vstupem v klientovi je
  pravé tlačítko bez tažení, `App.interact(entityId)` z M4.8 (dnes jen vybere cíl): M6 tam pošle
  `npc_interact`, když je cíl NPC.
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
a usnadňuje boty), dotykové ovládání (mobil je non-goal PRD), postih XP za smrt (až s daty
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
| M7 | skilly a třídy (F2), lišta rychlých akcí, buffy, assist, dovednosti mobů; před M6 | nová třída jen přes YAML, lišta přežije přihlášení jinde | hotovo |
| M6 | NPC rozhovory a obchod, perzistence, ledger, load test | 300 botů, tick p99 pod 30 ms | plán |
| M6.1 | úkoly a deník, úvodní linka, denní zakázky, hostinec, úspěchy | nová postava dojde linkou do úrovně 8 (E2E) | plán |
| M6.2 | větší svět: zvětšená úžlabina, více zón s přechody, cestovní kameny | přechod do 2. zóny a zpět bez duplikace | plán |
| M8 | party, přátelé, enchant (F2) | testy šancí se seedem | plán |
| M8.1 | světový boss, podíl na boji, sezónní akce | scénář `boss` v `sim:run`, kořist podle podílu | plán |
| M9 | trade, craft, klany (F3), žebříčky, kosmetika | trade bez duplikace (test souběhu) | plán |
| M10 | PvP/karma, instance a první dungeon (F3–F4) | stavový automat karmy pokryt testy | plán |
| M11 | úrovně 21–40, druhé povolání, více procesů, angličtina | 300 botů ve 3 zónách na 2 procesech | plán |
```
