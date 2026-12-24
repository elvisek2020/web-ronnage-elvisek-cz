# ADR 0060: Starý kraj je průchozí tam, kde tak vypadá

- Stav: přijato (M4.17, 23. 12. 2026)
- Souvisí: [ADR 0039](0039-visual-height-field.md), [ADR 0052](0052-zone-grows-south.md),
  [M4.17 §2](../milestones/M4.17.md), [docs/maps.md](../maps.md)

## Kontext

Vlastník hrál s klávesami a narážel do ničeho: v lese, u Orlí římsy, na dně kotle, v olšinách. Měření to potvrdilo: ze
40 000 pokusů jít rovně skončila skoro čtvrtina těch, co o něco zavadily, o nic viditelného (19 %) nebo o puklinu v popelu
(5 %); první hrubší měření návrhu říkalo 31 %. Příčiny byly čtyři: pravidlo sklonu zavíralo celé zelené čtverce 4 × 4 m, „houštiny“ zavíraly les, který vypadal jako
každý jiný, pukliny v popelu byly půl metru široké zdi a ve zbytku lesa stál kmen každých pět metrů. K tomu voda: osady a
cesty táhly břehy až o 2,6 m od sebe, takže hladina jezera i řek visela a stoupala.

## Rozhodnutí

1. **Co zavírá zemi, je vidět.** Zavřít smí jen voda, strmá skála nebo věc, která tam stojí. Platí pro celou zónu a hlídá to
   audit v testech (`north-solid.test.ts`, `south-solid.test.ts`), ne oko.
2. **Sklon rozhoduje po buňkách** (0,5 m): volná země do 0,4, strmější se zavře a je z ní skála. Pata hory se otevře, dokud je
   plošší než 0,3. Žádný hřbet, masiv, stolová hora ani lem tím nedostal novou cestu skrz (testy v `north-solid.test.ts`).
3. **Houštiny se ruší.** Lesy jsou řídké všude (kmen asi po 8 m), kde žijí mobové, ještě řidší. Hloubku drží dva tmavé lesy
   (Šerý hvozd, Černé olšiny) skupinami stromů mimo moby a hustý západní okraj olšin, obojí průchozí.
4. **Pukliny (`ember`) jsou průchozí**, oheň zůstává vzhledem. V kotli tvoří souvislou síť z jedné funkce pro mapu i klienta (`craterCrack`). Zraňovat nemají: nikdo by nevěděl proč (od M4.18 zraňují, viz [ADR 0070](0070-ground-that-hurts.md)).
5. **Voda se srovná naposledy.** Poslední krok výšek (`waters.ts`) dá každé vodě jednu úroveň břehu a ohne k ní jen úzký pruh
   okolí. Hladinu dál počítá klient z břehu, žádná nová data v mapě nejsou.

## Důsledky

- Otevřelo se asi 72 000 m² (počítáno s řidšími stromy), o nic viditelného skončí 0,4 % pokusů. Otisk severu (`NORTH_SHA256`) se změnil záměrně; okno staré
  úžlabiny 0–256 m zůstalo beze změny.
- Uložené postavy: nic volného se nezavřelo kromě tábora v olšinách, kamenů u lávky, tří stromů v kotli a kmenů v hustém
  okraji olšin; koho by to zastihlo, toho při vstupu posune `presence`.
- Stromy řídne sdílená funkce `scatterCell`, takže server i klient musí být ze stejného vydání (jako dosud).
- Průchozí zbytek bažin je menší: tůň na svahu nebo u řeky nemůže ležet rovně, proto zmizela (asi 4 000 m² tůní zůstalo).

## Zamítnuto

- **Neviditelné zdi označit** (plůtky, keře podél hranice): tisíce rekvizit, které jen přiznají chybu.
- **Hladiny uložit do mapy:** další vrstva dat a dvě pravdy; rovný břeh stačí.
- **Větší kolize kmenů podle kresby:** les by zhoustl, místo aby se otevřel.
