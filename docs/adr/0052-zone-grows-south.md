# ADR 0052: Zóna roste na jih na 1024 × 1536 m (M6.3)

- **Stav:** přijato (M6.3, etapa 1 hotová; čeká na sloučení s M6 a M6.1)
- **Datum:** 2026-12-23
- **Nahrazuje:** bod 1 ADR [0038](0038-world-scale-coordinates.md) (rozměr zóny); ostatní body platí dál
- **Navazuje na:** ADR [0006](0006-zone-presence.md) (§7, zóna je singleton),
  [0039](0039-terrain-height-model.md) (výšky a sdílený rozptyl), [0040](0040-waystones-discovery.md)
- **Specifikace:** [docs/milestones/M6.3.md](../milestones/M6.3.md) §1 a §4, mapa
  [docs/maps.md](../maps.md) („Pobřeží M6.3“)

## Kontext

Za jižním lemem má vzniknout pobřeží s přístavním městem Kotvín. ADR 0038 nechal otevřené, jestli další
země přijde jako druhá zóna s přechody. Druhá zóna by napřed potřebovala evidenci přítomnosti napříč
místnostmi, předávací lístky, bariéry ukládání, chat, GM příkazy, události a údržbu ve více
místnostech a načítání klienta po zónách. Dvě místnosti, které na okamžik vlastní tutéž postavu, jsou
přesně riziko duplikace, kterému se vyhýbá ADR 0006.

V produkci přitom jsou uložené pozice postav a mapa, jejíž kolize sdílí server, klient i testy. Starý
svět se proto nesmí změnit nikde, kde to není nutné.

## Rozhodnutí

1. **Jedna zóna, roste jen hloubka:** 1024 × 1536 m (2048 × 3072 buněk, 257 × 385 výškových vzorků).
   Počet sloupců zůstává, mřížky jsou po řádcích, takže každý starý index buňky, biomu i vzorku platí
   dál a žádná pozice se nemigruje. Strop této cesty je 2048 × 2048 m, další zóny patří do M10/M11.
2. **Zmrazený sever:** starý generátor běží beze změny na vlastním plátně a hotová pole se zkopírují.
   Nové malíře (`south*.ts`) smějí na z < 1024 měnit jen koridor otevřeného průsmyku (28 m od osy
   cesty): povrch cesty, stopy stromů, které cesta odstranila, a od z 972 výšky, a ty jen snižovat.
   **Průchozí buňka se nikdy nezavře.** Test drží SHA-256 všech čtyř polí starého bloku.
3. **Vlastní proudy náhody** (`hashInts(seed, 900 + k)`), nikdy tah ze starého proudu.
4. **Město z dat, ne z náhody:** plán ulic, domů a bodů je typovaná konstanta. Náhodné volby se hašují
   z id domu nebo z polohy, takže další dům nepřebarví ostatní.
5. **Plán má rovné čáry, mapa ne:** pobřeží, paty hor a řeka dostávají přirozený okraj v jednom souboru
   (`south-shape.ts`), který sdílejí výšky i malíři. Uvnitř hradeb je naopak přesná rovina, takže domy
   a ulice nepotřebují žádnou logiku terénu.
6. **Mýtiny sdíleného rozptylu** (`SCATTER_CLEARINGS` v `@ronnage/shared`): město, výhled ze soutěsky
   a osady nesmějí zarůst, ale trávník má zůstat trávníkem. Seznam čte generátor i klient stejnou
   funkcí `scatterCell`; všechny mýtiny leží na z ≥ 1024, staré kraje se nemění.
7. **Zavřené řezy jsou hory.** Neotevřený kraj není prázdná rovina ani neviditelná zeď; jediná stopa po
   nich v generátoru je konstanta `SOUTH_SLICES`.

## Důsledky

- Pozice do 2048 m vyžadují protokol v11 (`STATE_POSITION_MAX_M`), krok kvantizace je 3,1 cm.
- Stará karta prohlížeče má starou kolizní mřížku: tam, kde je teď průsmyk, vidí zeď a predikce by se
  s ním hádala. Nasazení proto musí starý klient odmítnout (`contentHash` z M6, jinak zvýšení protokolu).
- Generování trvá asi 9 s, `greenhollow.tmj` má 1,98 MB, scéna s kolizemi v klientovi asi 316 kB gzip.
- Souřadnice severu jsou dál závazné. Změna starého světa znamená přegenerovat mapu i otisk
  v `north-frozen.test.ts` ve stejném commitu.
- Dno zářezu průsmyku je ±7 m od osy (specifikace měla ±5 m): na mřížce 4 m vycházelo užší než cesta.
- Kdo padne na jihu starého světa a nezná jiný kámen, probudí se v Kotvíně (bible, 17.5).

## Zamítnuto

- **Druhá zóna s přechodem** – viz Kontext; vrátí se s instancemi.
- **Růst i do šířky** – změnil by indexy všech mřížek a tím i zmrazený sever, výšky a rozptyl.
- **Přidat body města do `KEEP_FREE_POINTS`** – ten seznam čte starý malíř úžlabiny před rozptylem
  a změnil by zmrazenou mapu. Body severně od z 1024 se jen kontrolují.
- **Zakázat rozptyl zvláštním povrchem** – trávník města by potřeboval nový typ povrchu a všechny jeho
  tabulky jen proto, aby na něm nic nerostlo.
