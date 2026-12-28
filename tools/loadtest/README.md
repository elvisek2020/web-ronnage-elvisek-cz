# @ronnage/loadtest – boti v zóně

Bot runner milníků M2 ([docs/milestones/M2.md](../../docs/milestones/M2.md) §8.2), M3
([docs/milestones/M3.md](../../docs/milestones/M3.md) §8), M4.5 (běh,
[docs/milestones/M4.5.md](../../docs/milestones/M4.5.md) §12.3), M4.6 (pohyb klávesami,
[docs/milestones/M4.6.md](../../docs/milestones/M4.6.md) §9.2), M4.7 (chat,
[docs/milestones/M4.7.md](../../docs/milestones/M4.7.md) §11.2) a M7 (dovednosti,
[docs/milestones/M7.md](../../docs/milestones/M7.md) §12.2) a M6.2 (rozprostření po světě 1 km,
[docs/milestones/M6.2.md](../../docs/milestones/M6.2.md) §13.3). Ověřuje
akceptaci „50 botů chodí po zóně a hráč vidí jen okolí“: každý bot jde stejnou cestou jako
prohlížeč přes veřejný vstup, tedy HTTP API pod `/api` a Colyseus pod `/ws`
(`@colyseus/sdk` v Node).

Co bot dělá:

1. Přihlásí se účtem `<prefix>-NNN@loadtest.ronnage.test` (NNN = 001, 002, …). Když účet
   neexistuje, zaregistruje ho a přihlásí se znovu. Když server vyžaduje ověření e-mailu (M4.1)
   a účet ověřený není, přečte si odkaz z vývojového mail sinku a potvrdí ho (níže).
2. Když účet nemá postavu, založí ji. Jméno je z čísla bota, deterministické, jen z písmen a česky
   znějící (např. „Brodyslav“). Třídy se střídají. Při kolizi jména se připojí písmena. Od M4.3
   dostane nová postava náhodný platný vzhled z katalogu `/api/meta` (v každém slotu jedna
   nabízená možnost povolená pro třídu, seedované číslem bota), takže zátěž prověří i validaci
   vzhledu a jeho projekci do stavu zóny. Postavy z dřívějších běhů si nechají svůj (výchozí)
   vzhled.
3. Vstoupí do zóny. Boti startují postupně po `--ramp-ms`, protože nginx pustí z jedné adresy jen
   2 matchmakingy za sekundu.
4. Dokud běh neskončí, chodí. Když stojí a uběhla pauza 1–4 s, vybere náhodné průchozí místo do
   `--wander-radius` (z navigační mřížky v content bundlu, jen místa spojená se spawnem) a pošle
   `move_to`. Počítá zprávy `path` (z nich zvlášť částečné cesty s `partial: true`, M4.2),
   `move_rejected` podle důvodu (včetně `detour`, M4.2), `error`, výpadky spojení a požadavky bez
   odpovědi. Řádek `moves:` v souhrnu ukazuje `N paths (P partial)` a zvlášť `detour D`.
5. Boj (M3): když bota zabije mob (zpráva `died`), za 1–3 s pošle `respawn` (dokud je mrtvý,
   zkouší to znovu každých 5 s). Mrtvý ani útočící bot nechodí. S `--attack` bot každých 8–20 s
   zaútočí (`attack`) na nejbližšího živého moba do 30 m ze svého `state.mobs`. Počítá útoky,
   zabití, smrti, oživení a `combat_rejected` podle důvodu.
6. Běh (M4.5, ADR 0016): podíl botů daný `--run` (výchozí 0,5 = každý druhý) běhá. Po každé
   zprávě `self` (vstup, převzetí, obnovení spojení) pošle `set_run {run: true}` a v každém
   `move_to` posílá `run: true`. Všichni boti počítají přijaté cesty (`path`, včetně přiblížení
   k mobovi a přečasovaných cest s `retimed: true`) podle rychlosti: chůze
   (`welcome.playerSpeedMps`), běh (chůze × `welcome.runFactor`, od M4.8.1 5 × 1,8 = 9 m/s; stejný
   zdroj jako strop rychlosti řízení) a jiná.
   Řádek `path speeds:` v souhrnu ukazuje počty a kolik botů běhá. Běžící bot v boji chodí
   (bojová prodleva), jeho cesty jsou tedy chůze i běh.
7. Pohyb klávesami (M4.6, ADR 0022): podíl botů daný `--steer` (výchozí 0) neklikají, ale řídí
   zprávou `steer`: drží náhodný úhel 1–4 s, pak stojí (`angle: null`) 0,5–2 s a dokud drží
   směr, opakují zprávu každých 200 ms (heartbeat). Běžící boti (`--run`) posílají u nového
   záměru `run: true`. Mrtvý nebo bojující bot směr pustí. Počítají `steer_ack`, ukončené záměry
   podle důvodu (`released` = vlastní pauza, `expired` = server neslyšel heartbeat,
   `superseded`, `immobile`) a `move_rejected`. **Kontrola zdí:** každých 100 ms ověří svou pozici
   ze stavu (do 0,05 m od průchozí buňky kolizní mřížky z bundlu, tolerance pokryje 16bitovou
   kvantizaci stavu) a každé `steer_ack` přesně (pozice musí ležet v průchozí buňce). Jediná
   pozice ve zdi = selhání běhu. S `--assert-aoi` navíc selže, když je průměrná rychlost mezi
   dvěma potvrzeními vyšší než rychlost bota (chůze, u běžících běh) + 2/1024 m na tick.
   Řídící boti se vybírají po dvojicích (podíl 0,5 = boti 2, 3, 6, 7, …), takže s `--run 0.5`
   běhá polovina řídících i polovina klikajících. Řádek `steering:` v souhrnu (jen s řídícími
   boty) ukazuje počty, `expired`, porušení zdí, počet zpomalených intervalů (opření o zeď nebo
   skluz podél ní, tedy důkaz, že kontrola na zeď narazila) a nejvyšší rychlost; JSON má objekt
   `steer` (`acks`, `expired`, `wallViolations`, `slowed`, …).
   **Odchylka předpovědi (integrátor M4.6):** každý řídící bot zároveň předpovídá svůj pohyb
   stejnou třídou jako prohlížeč (`SteerPredictor` z `@ronnage/shared` nad kolizní mřížkou
   z bundlu, rychlost podle `run_state` včetně bojové prodlevy, na mělčinách i podle vody a hodin serveru) a u každého `steer_ack` zapíše
   vzdálenost předpovědi od potvrzené pozice (`reconcile().error`). Po spawnu, respawnu, útoku
   nebo serverem ukončeném záměru začne předpověď znovu z pozice ve stavu. Řádek
   `steering prediction:` ukazuje p50/p95/p99/max, podíl nenulových odchylek a počet skoků
   (> 3 m); JSON má `steer.desync`. Běh selže, když p95 dosáhne `--max-desync-m` (výchozí 0,5 m,
   akceptace README „rozdíl pozic pod 0,5 m“). `--lag <ms>` zpozdí provoz řízení (odeslání
   `steer` a zpracování `steer_ack`, `run_state`, `move_rejected`) o polovinu zadaného round tripu
   každým směrem, stejně jako `?lag=` v klientovi; stav ani ostatní zprávy nezpožďuje.
8. Chat (M4.7): s `--chat <za minutu>` (výchozí 0 = boti mlčí) každý bot píše do Okolí
   (`chat {channel: 'say'}`) zhruba tolikrát za minutu, rozestup je `60 / za minutu` s ± 30 %.
   Text je krátká neutrální česká věta s počítadlem slovy („Krásné počasí (jedna dva)“), takže
   se bot nikdy neopakuje (filtr opakovaných zpráv číslice zahazuje, slova ne) a nenarazí na
   filtr slov ani odkazů. Bot počítá odeslané řádky, vlastní ozvěny, řádky ostatních a každé
   `chat_rejected` podle důvodu; řádek `chat:` v souhrnu je jen při zapnutém chatu. Nová
   postava smí psát jednou za 4 s (burst 2), tj. asi 15× za minutu, nejkratší rozestup při
   `--chat 6` je 7 s: **do 6 zpráv za minutu běh selže při jakémkoli `chat_rejected`**, nad tím se
   odmítnutí jen počítají.
9. Kořist (M5): s `--loot` (jen spolu s `--attack`) bot po každém svém zabití sebere kořist
   (`loot_pickup_nearest`, první za 0,6 s, pak nejvýš 1× za sekundu, nejvýš 4× za zabití,
   skončí po `nothing_nearby`, `inventory_full` nebo smrti). Dokud čeká na odpověď, nechodí
   (nový `move_to` by zrušil cestu ke kořisti). Sleduje revizi inventáře z `inventory`
   a `inventory_delta`; řádek `loot:` v souhrnu ukazuje odeslaná sebrání, sebrané kusy a zlaťáky,
   odmítnutí podle důvodu a počty zpráv inventáře. **Mezera v revizích je chyba vždy**, s `--loot`
   navíc každé sebrání `failed`/`busy` a každé `inventory_rejected` (boti inventářem nehýbou).
   **Automatické sbírání (M4.10, ADR 0035):** server sám sebere kořist, kterou postava smí vzít,
   do `balance.loot.auto_pickup_radius_m` (3,5 m), pokud postava neposlala `set_auto_loot {on:
false}`. `--auto-loot <podíl>` (výchozí 1) určuje podíl botů, kterým zůstane zapnuté (rozložení
   jako `--run`); ostatní pošlou `set_auto_loot {on: false}` po každém `self`. Každé
   `inventory_delta` s důvodem `loot` se počítá jako zisk: „ručně“, když na odpověď čekalo vlastní
   `loot_pickup_nearest`, jinak „automaticky“. `nothing_nearby` je normální (automat byl rychlejší),
   `busy` u bota se zapnutým automatem taky (automatické sebrání se ještě ukládá; počítá se zvlášť
   a zkusí se znovu), u bota bez automatu zůstává selháním. Tiché odmítnutí automatu
   (`loot_rejected` s `auto: true`, plný batoh) se jen počítá. Souhrn má navíc řádek
   `loot paths:` (automaticky vs. ručně: sebrání, kusy, zlaťáky; odmítnutí automatu, `busy` při
   automatu, počet botů s automatem).
10. Dovednosti (M7): s `--attack --skills <podíl>` (výchozí 0) ten podíl botů (rovnoměrně po
    celých kolech tříd, které se střídají podle indexu, takže stejný podíl z každé třídy) použije první známou dovednost své třídy s poškozením na nepřítele (strážce
    `skill.heavy_blow`, runový mág `skill.spark_rune`) na cíl svého auto-útoku, kdykoli podle
    vlastních `cooldowns` (globální přebíjení i přebíjení dovednosti) smí. Od M4.16 i z dálky: server
    postavu dovede na dosah (`skill_approach`) a bot do konce cesty nic neposílá, protože jakýkoli jiný
    záměr by ji zrušil. Během sesílání dovednost nepoužije, nezodpovězené použití vzdá po 2 s a po odmítnutí čeká 1 s.
    Během vlastního sesílání (a než přijde odpověď na `skill_use`) bot nechodí, neřídí ani nejde
    pro kořist, takže si sesílání sám nepřeruší (`moved`).
    Souhrn má řádek `skills:` (použití, dojití na dosah, zásahy, minutí, dokončená a přerušená sesílání,
    `skill_rejected` podle důvodu); do verdiktu nevstupuje. Bez `--attack` je `--skills` chyba
    argumentů. Ostatní zprávy M7 (`effects`, `hotbar`, `hotbar_rejected`) boti ignorují.
11. Rozprostření po světě (M6.2): s `--spread` jsou klikající boti po řadě přiřazeni dvanácti
    krajům zóny (`src/world-routes.ts`: Jelení paseky, Vřesové návrší, Lesklé jezero, Mlžná
    blata, Šerý hvozd, Černé olšiny, Hřbetní skály, Údolí mohyl, Popelavá pustina, Kotvínské luhy, od M6.4 Slaniska a Vraní útesy). Nejdřív běží
    po cestách (body leží na osách cest generátoru mapy, `ROADS` v
    `tools/map-gen/src/world-layout.ts`, takže jsou na průchozích buňkách; úseky nejvýš 60 m, bod je
    splněný do 4 m, po 5 neúspěšných požadavcích se přeskočí) a v cíli bloudí jako obvykle. Když
    se mapa změní, ověř body proti navigační mřížce bundlu (neprůchozí bod se přeskočí a další body
    pak bývají `too_far`). Po smrti a oživení pokračuje od
    nejbližšího bodu trasy (osady jsou body oživení). Řádek `spread:` v souhrnu ukazuje, kolik botů
    v každém kraji došlo do cíle, splněné a přeskočené body a restarty; JSON má objekt `spread`.
    Řídící boti (`--steer`) trasy nemají. S `--metrics-url` runner navíc každých 10 s čte
    `ronnage_process_resident_memory_bytes` a v souhrnu ukáže nejvyšší RSS serveru
    (`server RSS peak`, JSON `rssPeakBytes`); akceptace M6.2 je `--bots 100 --duration 300 --spread
--attack --run 0.5` s tick p99 pod 30 ms.
12. Dlouhé cesty (M4.15, ADR 0048): s `--far` si klikající boti vybírají cíle po celé zóně (cestovní
    kameny a středy oblastí aspoň 120 m daleko). Řádek `long walks:` ukazuje začaté trasy, navázané úseky,
    příchody, zastavení před cílem (`stuck`; smrt a znehybnění pavučinou se nepočítají) a trasy, které server vzdal (`combat`, `interrupted`).
    Běh selže při odmítnutí `busy`, `too_far`, `detour` nebo `unreachable`, při `interrupted`
    a `stuck`. S `--metrics-url` přibude p95 ticku a p95 času hledání cest za tick
    (`ronnage_path_search_tick_ms`). Bez `--attack`, vlastní útok trasu ruší.
    Shromáždění (M6.3): s `--gather <kámen>` (třeba `kotvin`) klikající boti dojdou k nejbližšímu kameni, který znají (na kámen, který nikdo nezná od začátku, tedy i do Kotvína, jdou celou cestu pěšky)
    od začátku, přenesou se k zadanému a bloudí do 45 m od něj, takže se skoro všichni vidí navzájem. Řádek
    `gather:` ukazuje, kolik jich dorazilo (kdo nedorazí, běh selže), a odmítnuté cesty; nejde s `--spread` ani `--far`.
    Každý běh delší než rampa navíc vypíše `traffic to one client` (KiB/s po rampě, JSON `bytesPerClientS`).
13. Obchod (M6, ADR 0050): s `--shop <podíl>` (výchozí 0) ten podíl klikajících botů jde asi jednou
    za minutu (± 30 %, první cesta náhodně během první minuty) nakoupit: dojde k nejbližšímu obchodníkovi
    do 150 m, promluví s ním, otevře obchod, prodá haraburdí a nenošenou výbavu (jinak jeden kus
    toho, co jde prodat), koupí nejlevnější lektvar, a když na něj nemá, vezme si svůj prodej zpět.
    Pak se rozloučí. Obchod nikdy nezačne v boji; během něj bot nechodí, neútočí ani nesbírá.
    Každý obchod čeká na odpověď (`inventory_delta` nebo `shop_rejected`). Běh selže, když nikdo nic
    neprodal ani nekoupil, když některý obchod zůstal bez odpovědi 5 s nebo přišlo odmítnutí, které
    vysvětluje jen chyba serveru nebo jiný bundle (`failed`, `invalid`, `not_found`, `price_changed`,
    `not_in_stock`, `not_sellable`, `equipped`, `buyback_gone`, `too_fast`). `busy`, `not_enough_gold`, `bag_full`,
    konec rozhovoru kvůli zásahu a odmítnutí `npc_interact` v boji jsou běžné. Souhrn má řádek
    `shop:`, JSON objekt `shop`.
14. Úkoly (M6.1, ADR 0051): s `--quests <podíl>` (výchozí 0) ten podíl klikajících botů jde asi jednou za
    minutu za zadavatelem do 150 m: nejdřív tam, kde má co odevzdat, pak tam, kde na něj něco čeká. Odevzdá
    hotové, vezme úkol nebo zakázku a při šesti rozdělaných nejstarší zahodí, nejvýš tři zprávy na
    návštěvu. S `--attack` se jim počítají zabití. Co jde vzít, počítá bot stejnými funkcemi jako klient,
    takže odmítnutí znamená, že se server a bundle neshodnou. Běh selže při takovém odmítnutí, při zprávě
    bez odpovědi 8 s a když si nikdo nic nevzal. Běžné jsou `no_session` (rozhovor ukončil zásah), `dead`,
    `busy`, `bag_full` a `missing_items`. Souhrn má řádek `quests:`, JSON objekt `quests`.
15. Každých 5 s zapíše, kolik hráčů bot vidí (`players.size`) a kolik jich je v zóně
    (`playerCount`). Souhrn bere jen vzorky po doběhnutí rampy.
16. Na konci odejde (consented leave) a runner vypíše souhrn.

Bot má obsluhu pro každou zprávu serveru (`BOT_SERVER_MESSAGES` v `src/bot.ts`, nová zpráva
protokolu je chyba typové kontroly, dokud se tam nezapíše). Zprávy, které nepotřebuje (životy,
zkušenosti, stav chatu, sezení, oznámení údržby `server_notice` z P1.2, efekty a akční lišta z M7,
odpověď správcovského menu `gm_who` z M4.10 a další), přijme naprázdno, takže SDK nevypisuje „onMessage() not registered“. Hlídá to
`src/bot.test.ts`.

## Spuštění

```bash
alias pnpm='npx --yes pnpm@12.30.1'

# celý stack v Dockeru (dev override nastaví HTTP_RATE_LIMIT_SCALE=20)
docker compose up -d --build
pnpm content:build                       # bundle s mapou zóny pro výběr cílů (stejný commit jako server)
pnpm loadtest -- --bots 50 --duration 180 --assert-aoi
pnpm loadtest -- --bots 50 --duration 180 --assert-aoi --attack   # boti navíc bojují s moby
pnpm loadtest -- --bots 50 --duration 180 --assert-aoi --run 0.5  # akceptace M4.5: půlka botů běhá
pnpm loadtest -- --bots 50 --duration 120 --attack --run 1        # všichni běhají a bojují (prodleva)
pnpm loadtest -- --bots 50 --duration 180 --steer 1 --assert-aoi  # akceptace M4.6: všichni řídí klávesami, kontrola zdí
pnpm loadtest -- --bots 50 --duration 180 --steer 1 --lag 150 --assert-aoi  # totéž při 150 ms odezvě (předpověď p95 < 0,5 m)
pnpm loadtest -- --bots 20 --duration 90 --chat 4                 # akceptace M4.7: boti si píšou bez odmítnutí
pnpm loadtest -- --bots 20 --duration 90 --attack --loot          # akceptace M5: boti sbírají kořist svých zabití
pnpm loadtest -- --bots 20 --duration 60 --attack --skills 0.5    # M7: půlka botů používá dovednosti v boji
pnpm loadtest -- --bots 20 --duration 120 --attack --loot --auto-loot 0.5  # akceptace M4.10: půlka sbírá automaticky, půlka ručně
pnpm loadtest -- --bots 100 --duration 300 --spread --attack --run 0.5 \
  --metrics-url http://127.0.0.1:9464/metrics --max-tick-p99-ms 30  # akceptace M6.2: boti po celém světě 1 km
pnpm loadtest -- --bots 300 --duration 420 --spread --attack --loot --shop 0.2 \
  --metrics-url http://127.0.0.1:9464/metrics --max-tick-p99-ms 30  # akceptace M6: pětina obchoduje
pnpm loadtest -- --bots 300 --duration 420 --attack --loot --skills 0.5 --quests 0.5 \
  --metrics-url http://127.0.0.1:9464/metrics --max-tick-p99-ms 30  # akceptace M6.1: půlka plní úkoly
pnpm loadtest -- --bots 80 --duration 180 --gather kotvin \
  --metrics-url http://127.0.0.1:9464/metrics --max-tick-p99-ms 20  # akceptace M6.3: dav na jednom náměstí

# proti pnpm dev (v .env nastav HTTP_RATE_LIMIT_SCALE=20, metriky jsou na 127.0.0.1:9464)
pnpm loadtest -- --base-url http://127.0.0.1:5173 \
  --metrics-url http://127.0.0.1:9464/metrics --max-tick-p99-ms 30 --assert-aoi
```

V compose stacku jsou metriky jen ve vnitřní síti `ronnage_obs`, z hostitele se na ně
`--metrics-url` nedostane. Tick p99 se tam čte uvnitř kontejneru serveru (příkaz v M2.md §11.2)
nebo v Grafaně (`--profile observability`, řádek „Movement & AOI“).

## Přepínače

| Přepínač                | Výchozí                            | Význam                                                                                                                                                                                                                  |
| ----------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--bots <n>`            | `50`                               | počet botů (1–999)                                                                                                                                                                                                      |
| `--duration <s>`        | `120`                              | délka běhu v sekundách včetně rampy (musí skončit až po startu posledního bota)                                                                                                                                         |
| `--base-url <url>`      | `http://127.0.0.1:8080`            | veřejný vstup: nginx compose stacku, nebo `http://127.0.0.1:5173` pro `pnpm dev`                                                                                                                                        |
| `--ramp-ms <ms>`        | `600`                              | rozestup startů botů (nginx: 2 matchmakingy/s z jedné adresy, burst 20)                                                                                                                                                 |
| `--wander-radius <m>`   | `60`                               | nejdelší vzdálenost náhodného cíle chůze                                                                                                                                                                                |
| `--bundle <cesta>`      | `content/dist/content.bundle.json` | content bundle s navigační mřížkou (výchozí cesta je od kořene repa, jiná od místa spuštění)                                                                                                                            |
| `--prefix <jméno>`      | `bot`                              | prefix účtů (malá písmena, číslice, pomlčky); jiný prefix = jiná sada účtů a postav                                                                                                                                     |
| `--metrics-url <url>`   | –                                  | `/metrics` serveru: z rozdílu histogramu `ronnage_tick_duration_ms` spočítá tick p99                                                                                                                                    |
| `--max-tick-p99-ms <n>` | –                                  | selže, když je tick p99 vyšší (vyžaduje `--metrics-url`)                                                                                                                                                                |
| `--assert-aoi`          | vypnuto                            | selže, když medián viditelných hráčů není menší než medián všech hráčů v zóně, když přišla cesta jinou rychlostí než chůze či běh (M4.5), nebo když řídící bot mezi dvěma `steer_ack` jel rychleji než chůze/běh (M4.6) |
| `--attack`              | vypnuto                            | boti občas zaútočí na nejbližšího viditelného moba (M3)                                                                                                                                                                 |
| `--loot`                | vypnuto                            | po každém zabití bot sebere kořist (`loot_pickup_nearest`, nejvýš 1/s; M5, jen s `--attack`); mezera v revizi inventáře, `failed`/`busy` = selhání                                                                      |
| `--auto-loot <podíl>`   | `1`                                | podíl botů 0–1 se zapnutým automatickým sbíráním kořisti (M4.10); ostatní pošlou `set_auto_loot {on: false}` po každém `self`                                                                                           |
| `--run <podíl>`         | `0.5`                              | podíl běhajících botů 0–1 (M4.5); rozložený rovnoměrně podle čísla bota                                                                                                                                                 |
| `--steer <podíl>`       | `0`                                | podíl botů, které řídí zprávou `steer` místo klikání (M4.6), rozložený po dvojicích botů (nezávisle na `--run`); zapíná kontrolu zdí                                                                                    |
| `--lag <ms>`            | `0`                                | simulovaný round trip provozu řízení u řídících botů, 0–1000 ms (M4.6); polovina každým směrem                                                                                                                          |
| `--max-desync-m <m>`    | `0.5`                              | limit p95 odchylky předpovědi řídících botů od `steer_ack` (M4.6); dosažení = selhání                                                                                                                                   |
| `--chat <za minutu>`    | `0`                                | řádky do Okolí na bota a minutu, 0–60 (M4.7); do 6 selže běh při jakémkoli `chat_rejected`                                                                                                                              |
| `--skills <podíl>`      | `0`                                | podíl botů 0–1, které v boji používají první dovednost s poškozením, kdykoli je připravená (M7); potřebuje `--attack`                                                                                                   |
| `--far`                 | vypnuto                            | klikající boti chodí na náhodné kameny a oblasti celé zóny (dlouhé cesty, M4.15)                                                                                                                                        |
| `--shop <podíl>`        | `0`                                | podíl klikajících botů 0–1, kteří asi jednou za minutu obchodují s nejbližším NPC (M6); selhaný nebo nezodpovězený obchod = selhání                                                                                     |
| `--quests <podíl>`      | `0`                                | podíl klikajících botů 0–1, kteří asi jednou za minutu berou a odevzdávají úkoly (M6.1); neshoda se serverem nebo zpráva bez odpovědi = selhání                                                                         |
| `--spread`              | vypnuto                            | klikající boti nejdřív doběhnou po cestách do jednoho z dvanácti krajů (po řadě), pak bloudí tam (M6.2)                                                                                                                 |
| `--gather <kámen>`      | vypnuto                            | klikající boti se přenesou k cestovnímu kameni (id, např. `kotvin`) a bloudí do 45 m od něj (M6.3); kdo nedorazí = selhání                                                                                              |
| `--mail-sink-url <url>` | `http://127.0.0.1:8025`            | vývojový mail sink s ověřovacími e-maily (M4.1); výchozí i z `RONNAGE_LOADTEST_MAIL_SINK_URL`                                                                                                                           |
| `--json`                | vypnuto                            | souhrn jako JSON (průběh jde dál na stderr)                                                                                                                                                                             |

Návratové kódy skriptu: `0` všichni boti se připojili, žádné chyby a platí zapnuté kontroly,
`1` selhání (důvody vypíše poslední řádek), `2` špatné argumenty nebo nečitelný bundle. pnpm
může kód `2` ohlásit jako obecné selhání (1), skutečný důvod je ve výpisu.

Odmítnuté pohyby (`too_far`, `detour`, `unreachable`, `busy`, u mrtvého bota `immobile`…) ani odmítnuté
útoky (`combat_rejected`) nejsou chyba, jen se počítají, stejně jako vypršené záměry řízení
(`expired`, M4.6). Odmítnuté řádky chatu jsou chyba jen s `--chat` do 6 (viz výše). Chybou jsou
zprávy `error` od serveru, výpadky spojení, odpojení, o které bot nežádal, a pozice řídícího bota
ve zdi.

## Limity HTTP API a `HTTP_RATE_LIMIT_SCALE`

Server omezuje registrace (10 za 10 min na IP), přihlášení (20 za minutu na IP) a zakládání
postav. Všichni boti jdou z jedné adresy, a proto `docker-compose.override.yml` nastavuje
`HTTP_RATE_LIMIT_SCALE=20` (násobí všechny limity). Pro `pnpm dev` ho dej do `.env`. Při
prvním běhu bot pošle čtyři až pět HTTP požadavků, při dalších jen přihlášení a seznam postav.
Hlášení `429 rate_limited` v souhrnu znamená příliš nízký `HTTP_RATE_LIMIT_SCALE` nebo restart
s plnými limity. V produkci proměnnou nikdy nezvyšuj a boty proti produkci nespouštěj.

## Ověření e-mailu (M4.1)

Server od M4.1 pustí k postavám a do zóny jen účty s potvrzeným e-mailem (ADR 0011). Když
`GET /api/meta` hlásí `emailVerification.required` a přihlášení vrátí `emailVerified: false`, bot:

1. vezme nejnovější e-mail pro svou adresu z mail sinku (`--mail-sink-url`, chvíli počká, protože
   server posílá registrační i přihlašovací e-mail na pozadí),
2. když žádný není, požádá o nový (`POST /api/auth/resend-verification`, při `429` jednou počká
   `retryAfterS`, nejvýš 120 s),
3. token pošle na `POST /api/auth/verify-email`; nahrazený nebo prošlý odkaz zkusí jednou znovu
   s novějším e-mailem.

Účty botů se tak ověří jen jednou (při prvním běhu po M4.1), další běhy už nic neověřují. Mail
sink běží jen v dev stacku (`docker compose up -d --build` i `pnpm dev`); proti serveru bez něj
bot skončí chybou `verify: mail sink … unreachable`. Chyby ověření jsou v souhrnu jako
`verify: …` (např. `verify: no e-mail in the mail sink within 15 s`, `verify: resend daily limit
reached`). Limity odesílání (1 za 60 s a 5 za den na účet) `HTTP_RATE_LIMIT_SCALE` nenásobí;
`verify-email` má limit na IP (30 za 10 min), který násobí.

## Heslo a testovací účty

Heslo všech botů je v `RONNAGE_LOADTEST_PASSWORD`. Výchozí testovací hodnotu má
[`.env.example`](.env.example) i skript, volitelně `cp tools/loadtest/.env.example tools/loadtest/.env`.
Proměnné ze shellu mají přednost. Účty jsou na rezervované doméně `.test`, žádná skutečná osobní
data. Skript heslo, tokeny ani e-maily nevypisuje, v logu jsou jen štítky `bot-001` apod. Když
účet existuje s jiným heslem, bot skončí s radou nastavit `RONNAGE_LOADTEST_PASSWORD` nebo použít
jiný `--prefix`.

Postavy botů zůstávají v databázi i se svou poslední pozicí. Další běh je jen použije.

## Tipy

- Bot runner sám dekóduje stav všech botů. Pro desítky botů stačí stejný stroj, pro stovky (M6)
  pouštěj test z jiného stroje než server.
- Kontrola AOI dává smysl, až se boti rozejdou. Noví boti začínají na spawn pointu, takže pro
  `--assert-aoi` nech běh aspoň 2–3 minuty.
- Logika je v testovatelných modulech (`src/args.ts`, `identity.ts`, `nav.ts`, `walk.ts`,
  `run.ts`, `steer.ts`, `chat.ts`, `loot.ts`, `skills.ts`, `shop.ts`, `quests.ts`, `metrics.ts`, `summary.ts`,
  `verify.ts`), unit testy:
  `pnpm vitest run --project loadtest`.

## Sdílené chování (`src/kit.ts`, M4.19)

Boti serveru (`apps/bots`, [docs/modules/bots.md](../../docs/modules/bots.md)) používají stejné chování přes jediný vstup
`@ronnage/loadtest/kit`: `Bot`, řadiče boje, dovedností, obchodu a úkolů a mřížku zóny. Není v něm nic o účtech, heslech ani poště
(`src/account-login.ts` je jen pro tento nástroj). Změna chování tak platí pro oba; po ní spusť i `pnpm vitest run --project bots`.
