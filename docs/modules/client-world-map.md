# Atlas světa klienta (`apps/client/src/ui/atlas`, M6.2)

> Nejde o herní modul simulace (`packages/sim`), ale o část klienta: malovaná mapa celé zóny
> (klávesa `M`), ze které od M6.2 ořezává i minimapa. Specifikace:
> [docs/milestones/M6.2.md](../milestones/M6.2.md) §12.1, bible světa
> [docs/world/greenhollow-world.md](../world/greenhollow-world.md) §11.12, rozhodnutí
> [ADR 0040](../adr/0040-waystones-discovery.md). Orientační HUD, který atlas otevírá:
> [client-nav.md](client-nav.md); cestování: [client-travel.md](client-travel.md).

## Účel

Ve světě 1 × 1 km nestačí mapa zóny z M4.5 (čtverečky povrchu). Atlas vypadá jako ručně
malovaná mapa ve zlatém rámu: akvarelové barvy podle povrchu a kraje, stínovaný reliéf
z výškového pole, vrstevnice, stromy a les jako malované koruny se stínem, voda od mělčiny po
hlubinu s čarami podél břehu, cesty, budovy, názvy krajů v Cinzelu s doporučenými úrovněmi
v barvě obtížnosti, osady, pamětihodnosti, vyhlídky, objevená skrytá místa, cestovní kameny
(objevené září a pulzují, neobjevené jsou šedé), body oživení, prozkoumaná místa (neprozkoumané
je čistý papír), špendlík, tečky z AOI a vlastní postava. Všechno je jen prezentace dat, která
klient už má (scéna zóny v buildu, `__WORLD_GUIDE__`, stav AOI, objevy ze serveru). Z atlasu odcházejí
dva záměry, o obou rozhoduje server: kliknutí na objevený kámen (`waystone_travel`) a od M4.15
kliknutí kamkoli jinam (`move_to`, [ADR 0048](../adr/0048-long-walks.md)).

## Rozhraní

Kontrakt `ui/atlas/types.ts` (návrhář; přidávají se jen členy), vstup `createWorldAtlas(options)`
z `ui/atlas/index.ts`. Volají ho orientační HUD (`ui/nav/index.ts`, po načtení scény zóny) a režim
fotografie (W4, `render/photo/photo-mode.ts`, pohled `atlas`).

| Volba (`WorldAtlasOptions`)         | Význam                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `scene`, `guide`, `zoneId`, `t`     | zapečená scéna zóny, průvodce zóny (oblasti, kameny, body oživení), překladač                                      |
| `fog`                               | prozkoumaná místa (`ronnage.mapfog.v1.*`); `null` = vše odhalené (režim fotografie, pak se maluje hned celý atlas) |
| `onTravel(id)`                      | klik na objevený kámen, když postava stojí u objeveného kamene (`setNearWaystone`)                                 |
| `zoneNameKey`, `conBands`, `mapKey` | (přidáno) název zóny v hlavičce, pásma obtížnosti pro barvy úrovní krajů, text klávesy mapy na tlačítku            |
| `onWalk(x, z)`                      | (M4.15) levé kliknutí na místo nebo na kámen, který teď cestu nenabízí: postava tam dojde                          |
| `onSetPin`, `onClearPin`, `onClose` | špendlík (od M4.15 pravé tlačítko; na špendlík = odebrat), tlačítko Zavřít                                         |
| `isMapKey(code)`, `setMapKey(text)` | (M4.14) klávesa přiřazená mapě projde výřezem a mapu zavře; text klávesy na tlačítku se obnoví při každém otevření |
| `paintSync`                         | (přidáno) namalovat celý atlas hned; výchozí po řádcích přes snímky, s `fog: null` hned                            |

Metody `WorldAtlas`: `open/close/isOpen`, `setSelf(x, z, heading)`, `setDiscoveries(kameny,
místa)`, `setNearWaystone(id|null)`, `refreshFog()`, `baseCanvas()`, `dispose()`; přidané
`ready` (promise po dokreslení), `painted`, `baseVersion`, `setFog`, `setDots`, `setPin`,
`setSelfLevel(úroveň, pásma?)`, `focusSelf()`; M4.15 `setDestination(bod|null)` a `showNotice(text)`
(zpráva uvnitř mapy, která zakrývá oznámení HUD).

## Malování (`atlas-paint.ts`, čisté, testované)

Obraz má 2 px na metr, nejvýš 2048 px na stranu (zóna 1024 m = 2048², stará zóna 256 m = 512²).
Malíř je čistá funkce nad `Uint8ClampedArray` (bez DOM): `createAtlasPainter(scene).step(řádky)`,
`atlas.ts` ho volá po kouscích s rozpočtem 7 ms na snímek, takže hra při načtení scény
nezamrzne a obraz se „vpije“ řádek po řádku (v Node trvá celý 2048² obraz asi 0,8 s). Vrstvy
na pixel:

1. pigment povrchu podle kraje (`atlas-palette.ts`: 15 povrchů × 10 krajů); hranice krajů se
   prolínají po vlnité čáře (dva posunuté vzorky přes šum), hranice povrchů se vlní šumem
   (±0,7 m), takže nejsou vidět metrové schody;
2. voda: barva podle vzdálenosti od břehu (chamfer, mělčina → hlubina do 18 m), tři čáry podél
   břehu, inkoustový břeh; v pásu 3,5 m kolem břehu rozhoduje o vodě a souši rozmazaná znaménková
   vzdálenost, břeh je proto hladká křivka;
3. výška: zesvětlení vysoko položené země, stínování reliéfu (světlo od severozápadu, převýšení
   ×2,4), vrstevnice po 5 m (zesílené po 25 m, ne na útesech);
4. akvarelové ztmavení na hranicích povrchů, žhavé žíly na `ember`, prkna na mostech a lávkách;
5. koruny stromů s vrženým stínem: les hustě, ostatní povrchy podle podílu stromů v presetu
   rozptylu daného kraje (`presetFor` z `@ronnage/shared`; přesné pozice stromů atlas nepotřebuje);
6. akvarelové skvrny, zrno papíru a papírová glazura.

Rekvizity mapy (budovy, hradby, palisády, stany, mola, zříceniny, menhiry, vodopády, stromy
staré úžlabiny) kreslí `atlas-props.ts` jako vektorové operace přes obraz (stín, střecha
s hřebenem). Kameny, popisky, mlha a značky jsou živé vrstvy.

## Zobrazení (`atlas.ts`, `atlas-model.ts`)

- Postranní sloupec (M4.14): kameny a legenda se posouvají, tlačítko „Odebrat špendlík“ a nápověda stojí
  pod nimi a jsou vidět vždy; při nízkém okně má legenda dva sloupce, takže se na 1280 × 720 vejde vše.

- Kolo vzhledu 2: na pergamenu kolem listu mapy kreslí `drawRingGlyphs` horský prstenec jako
  šrafované inkoustové vrcholy (vysoké se sněhovou čepicí, vyšší na severu a západě jako ve 3D),
  jen mimo list a s odstupem 14 m od okraje zóny.

- Pohled `AtlasView {cx, cz, zoom}`: zoom 1 = celá zóna ve výřezu; nejvýš 8× a nejvýš 3,2násobné
  zvětšení obrazu (`maxZoomFor`, malá zóna se zastaví dřív). Tažení posouvá, kolečko a tlačítka
  `+`/`−` přibližují ke kurzoru, šipky posouvají, `Home` a „Najít postavu“ přiblíží na postavu.
- **Hory kolem listu (M4.15):** kreslí se v každém přiblížení stejně velké (46 px), ukotvené k okrajům
  listu a s odstupem bledší. Mapa se totiž otevírá zblízka i u okraje zóny, kde dřív narostly.
- **Otevření (M4.15, H1):** každé otevření (klávesa, tlačítko, panel kamene) ukáže vlastní postavu
  uprostřed, s posledním přiblížením, nejméně 3× (`openingView`, `ATLAS_OPEN_ZOOM`). HUD volá `setSelf`
  před `open()`, takže už první snímek je správně. Od přiblížení 3× smí být uprostřed kterýkoli bod zóny
  (`clampView`), takže to platí i v Lipovci 60 m od okraje; kolem listu je vidět horský prstenec. Povolený
  okraj roste s přiblížením plynule, celá zóna (1×) zůstává na středu. Posun nebo přiblížení hráče platí
  do zavření.
- **Kliknutí (M4.15, `atlasClickAction`):** levé = cestovat (kámen, který to nabízí), jinak dojít na
  místo nebo ke kameni; atlas zůstane otevřený. Pravé = položit špendlík, na špendlíku ho odebrat
  (`hitsPin`). Ctrl + klik na Macu je pravé kliknutí. Kurzor `crosshair`, nápověda `ui.atlas.walk.hint`,
  u kamene bez cestování popisek „… · Jít sem“.
- **Cíl cesty (M4.15):** zlatý praporek se vzdáleností a čárkovaná přímka od postavy; mimo výřez stojí
  praporek u okraje (`clampToViewport`). Stav drží `route-target.ts` ([client-nav.md](client-nav.md)).
- Měřítko rozhraní: atlas leží uvnitř `.hud` (`zoom: var(--ui-scale)`), pohled a kameny počítají
  v pixelech výřezu. Myš se proto převádí přes `localPointOf` (klik, tažení, kolečko i popisek)
  a jednotky `vw`/`vh` v `atlas.css` se dělí `--ui-scale`.
- Popisky jsou DOM (ostré písmo): kraje vždy, osady, pamětihodnosti, vyhlídky a objevená skrytá
  místa jen v prozkoumané části a od určitého přiblížení, malé oblasti staré úžlabiny až zblízka.
  Úrovně kraje mají barvu obtížnosti nejnižší úrovně kraje vůči vlastní úrovni (`rangeBand`).
- Živé plátno: plamínky odemčených bodů oživení, kameny (objevené s pulzující září a otáčejícím
  se runovým kruhem, neobjevené šedé), tečky z AOI, špendlík, vlastní šipka se svatozáří;
  kompasová růžice a měřítko; po dobu otevření běží `requestAnimationFrame`.
- Lidé (M6, `WorldAtlasOptions.people`): od přiblížení 2× (`PERSON_MIN_ZOOM`) v prozkoumaných místech
  kotouč s kresbou role, popisek jméno a role; v legendě „Obchodníci a lidé“ se čtyřmi nejčastějšími kresbami. Popisek objeveného kamene
  vypíše, koho tam najdeš (do 40 m, `peopleAt`). Kotouče uhnou šipce, kamenům a sobě (`spreadPeople`); jméno
  osady přitom stojí nad ní, bez domku a plamínku, a plamínek oživení pod vlastní šipkou se nekreslí. Klik na člověka, kámen nebo ruinu je běžné „dojít sem“, postava se ale zastaví vedle (`npc/map-walk.ts`, M6.1).
- Mlha: buňky 8 m (128 × 128 v zóně 1024 m) jako nevymalovaný papír s měkkými okraji.
- Cestování: stojí-li postava do 5 m od objeveného kamene, ostatní objevené kameny jsou na mapě
  i v bočním seznamu tlačítka „Cestovat: …“ (klik → `onTravel`). Nápověda a stav jsou v boční
  liště „Cestovní kameny“.

### Úkoly (M6.1)

- Lidé mají místo role značku úkolu, stejnou jako nad hlavou (ne „později“, tam zůstane řemeslo); `ready` a `main` jsou vidět i v celém pohledu
  (`personShown`). Snadné úkoly jen se zaškrtnutým „I snadné úkoly“ v legendě.
- Všechna otevřená místa sledovaných úkolů (`trackedPlaces`): kruh, obdélník nebo bod s číslem podle pořadí
  v seznamu, název v bublině, i mimo prozkoumané území. Úkol k odevzdání má číslo u člověka. Z více bodů jednoho úkolu má
  číslo ten, na který ukazuje i tracker, kompas a „Ukázat na mapě“ (`leadingPlaces`), ostatní jsou malé tečky. Číslo oblasti
  uhne číslům bodů.
- **„Sledované úkoly“** nahoře v boční liště (`trackedQuests`): číslo z mapy, značka, název a vzdálenost, pod nimi cíl. Najetí ztlumí
  ostatní oblasti, klik ukáže místo.
- „Ukázat na mapě“ (`focusPlace`): výřez na místo s celou oblastí (`placeView`), silný zlatý pulzující kruh (s omezeným
  pohybem stojí) a popisek s cílem na straně, kde není vlastní šipka; ostatní oblasti jsou do zavření tlumené.
- **Vrstvy:** mapa → oblasti, tečky tvorů (v oblasti slabší), body, kameny a lidé → názvy (DOM) → horní plátno s čísly,
  kruhem a vlastní šipkou. Názvy uhnou šipce, číslům, značkám a sobě navzájem (`clearLabelShift`), bez místa zmizí.
- **Boční lišta** roste s písmem (`18.6em`), legenda má vždy dva sloupce a neobjevené kameny stojí po dvou jen se šedým kamenem
  (slovo „Neobjeveno“ zůstává čtečkám). Co se nevejde, se posouvá pod měkkým okrajem, řádek nikdy nekončí na hraně.
- Názvy památek a vyhlídek jsou stojatým Alegreya Sans 14 px s tenkou září: v Cinzelu zmizely háčky nad Ř a Š.
- Rozmalovaná mapa přechází do mlhy bez hrany. Malování běží z časovače a navíc každý snímek otevřeného atlasu
  (prohlížeč časovače okna, které má za skryté, brzdí).
- `atlas-thumbnail.ts`: malý obrázek celé mapy; Safari neumí zakódovat WebP, proto JPEG.

## Napojení v orientačním HUD (`ui/nav/index.ts`)

- `setZone(zone, scene)`: se scénou vznikne atlas zóny (jiná zóna starý zahodí); po `ready`
  minimapa ořezává `atlas.baseCanvas()` (do té doby obraz M4.5 z `raster-spec.ts`).
- Klávesa `M` otevře atlas jako překryv `fullscreen`; mapa zóny M4.5 zůstává jen pro zónu bez scény.
- Minimapa ukazuje i kameny (`circleMarks` s volbou `waystones`, tvar `waystone`).
- Kompas má značku nejbližšího objeveného kamene (`nearestCompassWaystone`: ne ten, u kterého
  postava stojí, ne vedle značky městečka; priorita cíl > cíl cesty > špendlík > kámen > městečko).
- Nové metody `NavHud`: `setDiscoveries`, `setNearWaystone`, `atlas`; volba `onTravel`.
- Cedule oblasti: kraj (oblast `wild`, jejíž id je biom) se ohlásí jen tehdy, když se liší od
  naposledy ohlášeného kraje (`AreaAnnouncer`), takže chůze městečko → úžlabina → louka → úžlabina
  neopakuje „Zelená úžlabina“; malé oblasti se ohlašují vždy.
- Mlha uložená pro zónu 256 m (32 × 32) se při prvním načtení zóny 1024 m převede na 128 × 128
  pod stejným klíčem (`migrateFogGrid`, stará buňka (c, r) = nová (c, r)) a uloží.

## Testy

`atlas-paint.test.ts` (měřítko, chamfer, tabulky, determinismus po kouscích i najednou, barvy vody,
sněhu a lesa, scéna bez výšek, rozbitá mřížka), `atlas-model.test.ts` (popisky a jejich pořadí,
skrytá místa, pohled při otevření, význam kliknutí, barvy úrovní, stavy kamenů, nejbližší kámen, body oživení, podíl prozkoumaného,
matematika pohledu, myš při měřítku rozhraní 0,8–1,4, max. přiblížení), `ui/nav/fog.test.ts` a `nav-model.test.ts` (migrace mlhy),
`marks.test.ts` (kameny na minimapě), `area-tracker.test.ts` (`AreaAnnouncer`). Testovací scéna:
`atlas-fixture.ts`. DOM a plátno ověřuje prohlížeč (snímky v `docs/milestones/M6.2.md` §18).
