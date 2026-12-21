# ADR 0007: Mapa zóny, pohyb s A\* a oblast zájmu (M2)

- **Stav:** přijato
- **Datum:** 2026-12-21

## Kontext

V M2 se postavy začnou pohybovat klikem do mapy. Server musí cestu naplánovat sám (klient posílá
jen cíl), hráč má dostávat jen entity ve svém okolí (AOI) a pohyb má v prohlížeči působit plynule.
Zóna `zone.greenhollow` („Zelená úžlabina“) potřebuje skutečnou mapu s překážkami, kterou půjde
později upravovat v editoru Tiled. Akceptace z PRD: 50 botů chodí po zóně, hráč vidí jen okolí.

## Rozhodnutí

1. **Mapa je Tiled JSON (`content/maps/<jméno>.tmj`, id `map.<jméno>`)** s pevnými vrstvami
   `ground`, `collision`, `spawns`, `areas`, `props`. Jedna dlaždice = jedna navigační buňka
   **0,5 m** (vlastnost mapy `cell_size_m`, konstanta `MAP_CELL_SIZE_M`). Zóna 256 × 256 m má tedy
   mřížku 512 × 512. Dlaždicové vrstvy jsou base64 + zlib, takže soubor zůstává malý a Tiled ho
   otevře i uloží. Typ povrchu nese vlastnost dlaždice `ground` (ne pořadí dlaždic), kolize je
   „jakákoli dlaždice ve vrstvě `collision`“. Props (stromy, domy, zdi…) jsou jen vizuální, kolizi
   určuje výhradně vrstva `collision`.
2. **Mapu vyrábí deterministický generátor** `tools/map-gen` (`pnpm map:generate`, seedované PRNG,
   žádné stahování assetů; obrázky tilesetu jsou barevné čtverce generované kódem). Výstup se
   commituje a dá se dál ručně upravovat v Tiled; opětovné spuštění generátoru ruční úpravy přepíše.
3. **Import do content bundlu.** `tools/content-build` mapu zvaliduje (Zod), zkompiluje do
   `ContentBundle.maps[mapId]` (formát bundlu v2): navigační mřížka jako RLE běhy, povrch
   převzorkovaný na 1 m pro klienta, spawny, oblasti a props. Zóna mapu odkazuje polem `map`.
   `content:check` hlídá rozměry, průchodnost spawn pointu, NPC a středů spawnů mobů, dosažitelnost
   oblastí ze spawn pointu a to, že voda mimo most je neprůchozí.
4. **Klient dostane scénu při buildu**, stejně jako i18n katalog: Vite plugin z content bundlu
   vystaví virtuální modul se scénami zón (bez navigační mřížky) a klient ho načte dynamickým
   importem jako samostatný hashovaný chunk. Server a klient vznikají ze stejného commitu, takže se
   mapa nemůže rozejít. Žádný nový HTTP endpoint.
5. **Navigační mřížka patří modulu `spatial`** (`navGridFor`, `isWalkable`, `nearestWalkable`), protože
   ji potřebuje `presence` (spawn jen na průchozí buňku), `movement` i budoucí moby. Zóna bez mapy je
   celá průchozí (testovací zóny). Entita nese komponentu `spatial.in_zone`.
6. **Modul `movement`** plánuje cestu synchronně v obsluze příkazu `movement.move_to`: kontrola
   cíle (hranice, vzdálenost, přichycení na nejbližší průchozí buňku do `snap_radius_m`), A\* s
   8 sousedy bez řezání rohů, celočíselnými cenami 1000/1414, oktilovou heuristikou a pevným
   rozhodováním shod (f, h, index buňky), pak vyhlazení string pullingem s line-of-sight po buňkách.
   Práce je omezená délkou cesty (hledání nikdy neotevře uzel dražší než povolená délka),
   kreditem uzlů každé postavy a pojistným rozpočtem zóny na tick; podrobnosti a důvody v ADR
   [0008](0008-fair-path-search.md), které původní sdílený rozpočet „kdo dřív přijde“ nahradilo. Systém `movement.advance` posouvá entitu po bodech
   rychlostí z `balance.yaml`. Odmítnutý příkaz nemění rozběhnutý pohyb.
7. **Modul `aoi`**: čtvercové buňky 32 m, pozorovatel (hráč) vidí buňky do Čebyševovy vzdálenosti 1
   (3 × 3), přechod do jiné buňky až po překročení hranice o `hysteresis_m` (proti blikání na hraně).
   Systém v `post_update` (po pohybu) emituje `aoi.entered` / `aoi.left` v deterministickém pořadí.
   Pozorovatel vidí vždy i sám sebe. Zničená entita z AOI zmizí potichu.
8. **Server zrcadlí AOI do Colyseus StateView**: mapa `players` je označená `.view()`, každý klient
   má vlastní `StateView` a adaptér na `aoi.entered`/`aoi.left` volá `client.view.add/remove`. Smazání
   hráče z mapy ho odstraní ze všech pohledů (ověřeno se Schema 5.0.53). Při převzetí postavy nebo
   reconnectu se pohled postaví znovu z `visibleTo`.
9. **Šetrný stav:** `x`, `z` jsou 16bitové kvantované floaty v rozsahu 0–1024 m (krok ~1,6 cm),
   `heading` 16bitový úhel, přibylo `moving`. Zóny proto smějí mít nejvýš 1024 m na stranu. Patch
   rate zůstává 10/s. **Protokol v3.**
10. **Predikce jen lehká.** Klient po kliknutí hned vyrazí rovně k cíli rychlostí z `welcome`,
    server vlastníkovi pošle zprávu `path` (body cesty, rychlost, tick, `seq` kliknutí) a klient pak
    jde po serverové cestě a jen dorovnává odchylku proti autoritativní pozici (nad práh snap).
    Cizí entity se vykreslují s interpolačním bufferem ~100 ms.
11. **Měření bez porušení determinismu:** simulace dostala volitelný `SimProfiler`
    (`ctx.profiler.measure(sekce, fn)`), který injektuje server. Simulace změřený čas nikdy nečte,
    výsledky jsou s profilerem i bez něj stejné. Server tak plní histogram
    `ronnage_path_search_duration_ms`.
12. **Zátěžové boty jdou přes veřejné API.** Kvůli limitům registrací a přihlášení z jedné adresy
    přibyla proměnná `HTTP_RATE_LIMIT_SCALE` (násobí limity HTTP API, výchozí 1). Zvyšuje ji jen
    vývojový compose override, produkce zůstává na 1.
13. **DB beze změny.** Pozice se už ukládá od M1 (odchod, autosave, vypnutí).

## Důsledky

- Změna mapy = úprava `.tmj` (nebo generátoru) + `pnpm content:build`; klient i server ji převezmou
  při dalším buildu. Ručně přidaný dům v Tiled je potřeba i „domalovat“ do vrstvy `collision`.
- Velikost bundlu vzroste o desítky kB (RLE mřížka + props), klientský chunk se scénou podobně.
- A\* nad 512 × 512 je drahé jen u dlouhých objížděk; limity v `balance.yaml` drží práci na tick
  shora omezenou, delší cesty hráč naklikává po kouscích (`too_far`).
- StateView na klienta stojí další krok serializace na patch; pro desítky až stovky hráčů v zóně
  stačí, při růstu se dají sdílet pohledy hráčů ve stejné buňce (PRD §4).
- Kvantování znamená, že klient vidí pozici s chybou do ~1 cm; testy porovnávají s tolerancí.
