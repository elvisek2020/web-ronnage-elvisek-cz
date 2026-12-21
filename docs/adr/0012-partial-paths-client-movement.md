# ADR 0012: Částečné cesty u dlouhých objížděk a pohyb klienta bez předpovědi (M4.2)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Upřesňuje:** ADR [0007](0007-map-movement-aoi.md) (bod předpovědi pohybu klienta) a
  ADR [0008](0008-fair-path-search.md) (hranice hledání a význam `too_far`)

## Kontext

První produkční playtest (čerstvý runový mág úrovně 1) našel dvě související chyby pohybu:

1. **Zavádějící odmítnutí.** Kliknutí blízko vzdušnou čarou, ke kterému vede jen dlouhá objížďka
   (zpoza hradeb městečka, přes potok jinde než u mostu), dostalo hlášku „Cíl je moc daleko,
   klikni blíž“. Důvod `too_far` totiž znamenal dvě různé věci: vzdušná vzdálenost nad
   `max_target_distance_m` (80 m) **i** nejkratší cesta delší než `max_path_length_m` (160 m).
   Hráč klikl „blíž“ a dostal stejnou hlášku. Na mapě Zelené úžlabiny vede z tržiště za západní
   hradbu (40 m vzdušnou čarou) cesta dlouhá asi 174 m kolem celého městečka.
2. **Předpověď přes vodu.** Klient po kliknutí 0,5 s „předpovídal“ chůzi rovně k cíli
   (M2 §7.3). Když autoritativní cesta vedla oklikou přes most, postavička mezitím vkročila do
   potoka a pak čekala nebo skočila zpět. Předpověď po přímce neví nic o překážkách a navigační
   mřížku klient nemá (ADR 0007: klient dostává jen scénu).

## Rozhodnutí

1. **Dvě hranice délky.** `balance.movement.max_path_length_m` (160 m) zůstává nejdelší cestou,
   kterou postava ujde na jedno kliknutí. Nová `max_detour_path_length_m` (200 m,
   `≥ max_path_length_m`, hlídá `content:check`) je hranice A\* pro hráčův `move_to`. Hledání je
   dál omezené délkou (ADR 0008 bod 1), jen s větší elipsou.
2. **Částečná cesta.** Když je nejkratší (vyhlazená) cesta hráčova `move_to` delší než 160 m, ale
   nejvýš 200 m, sim ji zkrátí na prvních 160 m po skutečné trase (bod přesně ve vzdálenosti 160 m
   leží na úsečce mezi dvěma vyhlazenými rohy, tedy na průchozím místě) a postava jde. Událost
   `movement.started` nese `partial: true`, zpráva `path` také (`partial?: boolean`, aditivně).
   Klient nechá značku cíle na kliknutém místě a ukáže nápovědu „Cesta k cíli vede oklikou…“;
   hráč po dojití klikne znovu. Automatické pokračování klient nedělá (každé kliknutí je jedno
   hledání v kreditu hráče, žádná skrytá smyčka).
3. **Nový důvod `detour`.** `too_far` znamená jen vzdušnou vzdálenost nad `max_target_distance_m`.
   Cesta delší než povolená hranice (A\* to dokázal ořezem, narazil na strop `max_search_nodes`,
   vyhlazená cesta je delší než hranice hledání, nebo má po zkrácení víc než `max_waypoints`
   bodů) je `detour` s hláškou `error.move_detour` („K tomu místu vede jen velmi dlouhá
   oklika…“). Platí i pro herní systémy (`planMove` bez `allowPartial`: boj, AI), které částečné
   cesty nikdy nedostávají.
4. **Rozpočty podle ADR 0008 platí beze změny mechanismu.** Hledání dál spotřebovává kredit
   postavy (`search_credit_per_s` 25 000 uzlů/s, kapacita `max_search_nodes`) a pojistku zóny na
   tick. Mění se jen konstanty: `max_search_nodes` 100 000 → 160 000, protože `content:check` dál
   vyžaduje, aby strop pokryl celou plochu hledání (`pathSearchAreaCells(200 m)` ≈ 153 400 buněk).
   Rychlost, jakou jedna postava může spotřebovávat CPU, se nemění (určuje ji
   `search_credit_per_s`); větší je jen jednorázový nárazový strop jednoho hledání. Na skutečné
   mapě stojí nejdelší objížďky (cesta 174–229 m) 24 000–33 000 expanzí a 4–12 ms; strop je
   teoretická horní mez.
5. **Klient nepředpovídá chůzi přes překážky.** Po kliknutí klient hned ukáže značku cíle, ale
   postavičkou nehne: pokud už šla po dřívější cestě, jde po ní dál (server ji také dál vede, dokud
   nenaplánuje novou), jinak stojí. Pohyb začne, až přijde serverová `path` pro toto kliknutí
   (jeden tick 100 ms + RTT), a pak plynule sleduje body cesty včetně dosavadního smiřování se
   serverovou pozicí (vedení před serverem nejvýš `FOLLOW_LEAD_S`, prolnutí, skok nad 3 m).
   Nepřijde-li odpověď do `PENDING_TIMEOUT_S`, klient čekání zruší a schová značku. Stejný režim
   čekání už používal útok (`expect`, M3).

`PROTOCOL_VERSION` zůstává **4**: změny jsou jen S→C a aditivní (nepovinné pole `partial`, nový
důvod odmítnutí). Starší klient (otevřená karta z doby před nasazením) neznámý důvod převede na
`invalid` podle své tabulky a ukáže obecnou hlášku; částečnou cestu odejde jako běžnou.

## Zvažované alternativy

- **Vrátit „nejbližší prozkoumané místo“ z neúspěšného hledání.** Žádné dražší hledání, ale
  nejbližší bod vzdušnou čarou bývá slepá ulička (břeh potoka naproti cíli, vnitřní strana
  hradby), tedy přesně chování, na které si hráči stěžovali.
- **Jen zvýšit `max_path_length_m` na 200 m.** Jednodušší, ale jedno kliknutí by vedlo postavu
  až 40 s a ztratil by se rozdíl mezi „jde kus cesty“ a „došla“. Dvě hranice zachovají dosavadní
  délku jednoho pohybu a hráč vidí, že cíl je za oklikou.
- **Automatické pokračování částečné cesty klientem.** Pohodlnější, ale skrytě opakuje drahá
  hledání a komplikuje rušení pohybu. Může přijít později, kdyby hráči chtěli.
- **Předpověď po navigační mřížce v klientovi.** Klient by musel mřížku dostat (víc dat,
  porušení rozhodnutí ADR 0007, že ji zná jen server) a A\* počítat sám. Čekání na jeden tick
  serveru je v tab-target hře neznatelné.

## Důsledky

- Kliknutí za hradby nebo za potok kus od mostu postavu rozejde po správné trase místo odmítnutí;
  hláška `detour` se objeví jen u opravdu dlouhých objížděk (např. z tržiště za vzdálenější část
  západní hradby, nebo přes potok daleko na jihu, cesta přes 200 m).
- Mezi kliknutím a pohybem je prodleva jednoho ticku + RTT (typicky 100–200 ms); postavička
  nikdy neprojde vodou ani zdí.
- Nové hodnoty v `balance.yaml` (`max_detour_path_length_m`, vyšší `max_search_nodes`), nový
  důvod `detour` v protokolu, metrikách (`ronnage_path_searches_total{result="detour"|"partial"}`)
  a i18n; `too_far` má užší význam (docs/CONTRACTS.md, docs/modules/movement.md).
