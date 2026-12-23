# ADR 0047: Jedno okno Postava, druhý WebGL kontext a náklon kamery 10–90° (M4.14)

- **Stav:** přijato
- **Datum:** 2026-12-22
- **Mění:** ADR [0043](0043-hud-layout-settings-tabs.md) (čtyři tlačítka oken → tři), M4 (panel
  postavy na `C`), M5 §10.2 (inventář jako modální překryv), M4.10 §8.3 (most pro tažení na lištu)
- **Navazuje na:** ADR [0012](0012-partial-paths-client-movement.md) (kamera),
  [0015](0015-character-appearance.md) (vzhled je po založení neměnný),
  [0027](0027-inventory-ledger.md) (o výbavě rozhoduje server)
- **Specifikace:** [docs/milestones/M4.14.md](../milestones/M4.14.md)

## Kontext

Hráč po hraní produkce chce jedno okno s vlastnostmi, postavou a inventářem, přehlednější zakládání
postavy, náklon kamery v rozsahu 10–90° a mapu, kterou `M` i zavře. Panel postavy byl nemodální HUD
panel, inventář modální překryv: s otevřeným batohem se nedalo chodit, lišta byla pod překryvem
`inert` a tlačítko u lišty okno nešlo zavřít.

## Rozhodnutí

1. **Jedno nemodální okno „Postava“** (vlastnosti | postava mezi místy výbavy | batoh). Chová se jako
   kniha dovedností: svět běží, klávesy světa a lišta fungují, `Esc` ho zavře v pořadí za knihou
   dovedností. `C` a `I` otevírají totéž okno, liší se jen částí, na kterou míří; stejná klávesa
   zavře, druhá přejde na svou část. Okno a kniha dovedností se vylučují (obě jsou velké).
2. **Postavu kreslí vlastní malý WebGL kontext** (`createCharacterPreview`, stejný jako v lobby),
   ne render target hlavního rendereru: žádné čtení pixelů, žádná závislost na dynamickém rozlišení
   a post-processingu. Kontext vznikne při prvním otevření, při zavření okna **stojí** (žádná
   smyčka) a zruší se při odchodu ze světa nebo změně kvality. Nezahazuje se při každém zavření:
   hráč okno otevírá mnohokrát za hodinu a každé otevření by znovu zakládalo kontext, kompilovalo
   shadery a nahrávalo textury postavy. Rozpočet: nejvýš 30 snímků/s, poměr pixelů ≤ 1,5, na `low` jen stojící
   procedurální postava kreslená na vyžádání.
3. **Kamera 10–90°.** Vektor „nahoru“ se počítá z natočení a náklonu
   (`cos(pitch) · Y + sin(pitch) · směr pohledu ve vodorovné rovině`), takže pohled přesně shora
   je stabilní a otáčí se podle yaw. Při nízkém pohledu kopec mezi postavou a kamerou kameru
   nejdřív plynule zvedne (nejvýš o 15°), teprve pak ji přitáhne; nikdy není pod terénem. Pod
   náklonem 25° se stejně chová k budovám (zeď přehlédne, před dům přijede), jinak by nízký
   pohled ve městě končil za stěnou. Stojí-li postava těsně u zdi, kamera zůstane před ní a místo
   přiblížení vystoupá až k pohledu shora; od 25° zůstávají jen průhledné střechy. Od náklonu 65° se
   jmenovky odsouvají nad postavy, shora by je zakryly.
4. **Lobby má dvě různé obrazovky** (výběr a založení). Založení ukazuje vše najednou ve třech
   očíslovaných částech kolem postavy, ne jako průvodce s kroky: možností je málo, hráč vidí celek
   a nic se neskrývá.
5. **Okno postavu ve světě nezakrývá, kde to jde.** Od místní velikosti 1600 × 740 px se okno opře
   vpravo pod minimapu a obraz světa se posune vlevo (`setViewOffset`, nejvýš o 10 % šířky), takže
   vlastní postava stojí vedle okna. Posun je součást projekční matice: klikání, jmenovky i popisky
   s ním počítají samy. Kde by posun do strany nestačil (1280 × 720, 1024 × 768), posune se obraz
   nahoru a postava stojí ve volném pruhu nad oknem. Jen při velkém měřítku rozhraní na malé obrazovce
   (1280 × 720 při 1,4) nad oknem místo není a obraz zůstává.
6. **Živá postava je čelem k hráči.** V lobby i v okně se jen pohupuje kolem pohledu zepředu
   (mág ±25°, strážce ±10° kolem pohledu víc z boku, aby štít nezakryl tělo),
   celé otočení je tažením. Dřívější otáčení dokola ukazovalo polovinu času záda.

## Důsledky

- Protokol v10, obsah, DB i nastavení klienta (v6) beze změny. Klávesy `character` a `inventory`
  zůstávají dvě akce registru, takže přemapování hráčů platí dál.
- Ve světě mohou současně běžet dva WebGL kontexty; lobby svůj při odchodu ruší.
- `bar-drag-bridge.ts` (M4.10) zaniká, protože lišta už není pod modálním překryvem.
- Změna vzhledu hotové postavy (vlasy, pleť) tímto nevzniká. Zůstává možným dalším krokem a
  potřebuje server, pravidla a doplnění ADR 0015.

## Zvažované možnosti

- **Render target hlavního rendereru:** `readPixels` zdržuje GPU, výřez pod průhledným místem v okně
  by zase prošel post-processingem světa a mlhou.
- **Modální překryv jako dosud:** jednodušší, ale nešlo by v něm chodit a tlačítko u lišty by okno
  nezavřelo.
- **Průvodce se třemi kroky v lobby:** víc klikání a skrytý stav kvůli osmi volbám.
