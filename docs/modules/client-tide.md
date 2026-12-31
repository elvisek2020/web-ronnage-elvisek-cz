# Modul `client-tide` – obraz přílivu

P1 (ADR 0095), dráha PICTURE, zadání `docs/milestones/T1.md` §7.4. Kdy a jak vysoko voda stojí, říká jen `TideSource` ([tide.md](tide.md)); obraz nemá vlastní hodiny.
Hotových je všech třináct bodů zadání.

## Kde co je

| Soubor                               | Co dělá                                                                                                                                                       |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `render/tide/layer.ts`               | `TideLayer`: vrstva světa. Nejdřív předá scénu dál (`options.setScene`), pak staví. Bez přílivu nevznikne nic                                                 |
| `render/tide/sheet-geometry.ts`      | síť po 4 m: výška země, podíl zdvihu, tůně, směr proudu. Čisté                                                                                                |
| `render/tide/shore-field.ts`         | země pod hladinou pro každý bod obrazu: výška, sklon, okolí a molo z textury po 4 m, čtené jako kubická křivka                                                |
| `render/tide/sheet-material.ts`      | materiál moře s jinou barvou a vrcholy; na `low` prostá plocha                                                                                                |
| `render/tide/chain.ts`               | články, pruty s hadry, záře                                                                                                                                   |
| `render/tide/chain-light.ts`         | kde světlo je, z času do konce odlivu. Čisté, v shaderu totéž (`LIGHT_GLSL`)                                                                                  |
| `render/tide/low-water.ts`           | hladina moře zóny při odlivu                                                                                                                                  |
| `render/tide/boats.ts`               | lodě a bóje, které příliv zvedá (`tidalBoats`); město je vynechá                                                                                              |
| `render/tide/landmarks.ts`           | stožár se zvonem v Brodci a kámen na jihu, rozměry podle `TIDE_STANDS` v `tools/map-gen/src/tide.ts`                                                          |
| `render/tide/crabs.ts`               | krabi u nohou, život (`CrabLife`) bez obrazu                                                                                                                  |
| `render/tide/carry-ring.ts`          | kruh čtyř sekund se šipkou a větou (`ui/tide/tide.css`)                                                                                                       |
| `render/tide/ride-plank.ts`          | prkno a brázda pod postavou, kterou nese proud; věší ho `render/players.ts`                                                                                   |
| `render/tide/surface.ts`             | `floatAt`: kde teď stojí voda, pro kořist a jezdce mimo vrstvu                                                                                                |
| `features/tide/picture.ts`           | co z funkce přílivu jde na obraz a do zvuku: kruh, první třikrát i slovy (`ronnage.tide-carry.v1.<postava>`), řádek pod minimapou, příboj, zvon, řetěz a lodě |
| `ui/atlas/atlas-tide.ts`             | šipky ve stružkách a tečkovaná cesta lodi ([client-world-map.md](client-world-map.md))                                                                        |
| `audio/sea-tones.ts`                 | zvon, řetěz a vrzání lodi spočítané z tónů. Čisté, pokaždé stejné vzorky                                                                                      |
| `render/photo/photo-tide.ts`         | příliv režimu fotografie z adresy                                                                                                                             |
| `render/world/{sea-field,sea}.ts`, … | moře otevřené i na západ a východ (`seaSidesOf`), hory kolem zóny tam klesají pod vodu                                                                        |

## Co je dobré vědět

- **Příliv je jedno číslo** (`uTideShare`). Hladina = `sea_m[0] + (sea_m[1] − sea_m[0]) × podíl × zdvih`, výšku a zdvih nese vrchol.
- Nad suchou zemí leží síť 11 cm nad mapou (zadání mělo 3,5 cm). Kreslený terén se od ní mezi vrcholy liší o 4 až 5 cm na obě strany a s menší hodnotou jím prosvítal suchý písek.
- **Suchý písek se nekreslí:** kde by síť nebyla vidět (nad filmem i pěnou), bod skončí dřív, než se zeptá na jediný šum (`SHORE` v `sheet-material.ts`). Kdo změní,
  jak daleko šum posouvá čáru vody, pěnu nebo film, změní to ve `FRAY_M`, jinak podmínka okraj uřízne. Na filmu bez vody se nepočítá odraz oblohy ani třpyt.
- **Slunce se třpytí jen na vodě** a slaběji než na otevřeném moři (`LOOK.glitter`), v noci o víc než polovinu. Odraz nebe je na mělčině omezený (`mirrorMost`), jinak má voda z nízkého úhlu barvu písku.
- **Kde voda končí, rozhoduje bod obrazu, ne vrchol sítě** (`tideShoreAt`, `shore-field.ts`). Pata břehu leží mezi vrcholy po 4 m, takže čára vody dřív běžela po čtvercích sítě jako schody a pěna, která se ptala
  na sklon trojúhelníku, končila rovnou čarou. Textura 257 × 160 bodů stojí čtyři čtení na bod a žádný trojúhelník. Křivka patu břehu zvedne nejvýš o 17 cm, voda proto končí až o metr a půl dřív než u serveru; `levelAt` a brodění se jí neptají.
- **Čtverec sítě se dělí po vyšší úhlopříčce.** Ta nižší se prohne pod ohnutou zem a z písku pak vyčníval světlý střep.
- **Kde příliv vyznívá** (pláž u Kotvína, jedna rovná čára mapy), se mokrý písek třepí šumem (`frayedRise`, `frayBy`).
- **Pěna patří na hranu**, kde se země zvedá z vody, a nikdy není dál než 90 cm od ní (`foamWideM`): na mírném břehu by z pěti centimetrů hloubky byl pás přes tři metry. Na rovině stojí pár centimetrů vody na hektarech a pěna by je zabílila celé (`foamSlope`, `foamFlat`).
- **Hřbet není břeh.** Hřbet široký pár metrů je mezi vrcholy po 4 m řada kosočtverců a pěna po obou jeho stranách z nich při zaplavení i opadu udělala svítící mříž. Pozná se podle výšky okolí (`vTideAround − vTide.x`): na hřbetu
  (`LOOK.ridgeM`) se voda zavírá nad vyhlazenou zemí a pěna je jen tam, kde okolí není níž (`foamShoreM`). Hrana přístavu nebo tůně (`edgeM`) hřbet není.
- **U mola síť nestoupá k prknům** (`quayM`, `quayLowM`, `quayEdgeM`): vrchol na molu by ji zvedl nad loď, která leží mezi ním a vodou, a naplnil ji. Proto leží pod každou hladinou, ne ve výši přílivu: jinak byla loď u mola Brodce plná vody od odlivu až skoro do přílivu. U paty mola proto film mokrého písku zmizí dřív, než se síť ponoří (`quayDry`), jinak končil podle pravítka. Loď, která plave, se navíc veze o `DRY_M` výš, než je postavená, jinak by její podlaha byla pod hladinou.
- **Kde se dno láme, je síť jemnější** (`BENT`, díly po 1 m): dva trojúhelníky přes čtverec 4 m, který neleží v rovině, dělají z břehu rovnou hranu s rohem, proto měla zátoka u mola Brodce při odlivu ulomený kraj.
  Platí to jen tam, kde může končit voda (dnes 20 čtverců, asi 1 100 trojúhelníků navíc). Sousední hrubý díl je vějíř se všemi vrcholy společné hrany, jinak by mezi nimi prosvítala škvíra. Na dně strmém jako stěna pěna není (`foamWall`):
  pod molem z ní byla vlasová čára podle pravítka.
- **Tůň** (síť ji kreslí i tam, kde je hluboko) je místo, kam moře při odlivu nedosáhne (`SHEET_WET_M`), dnes Nádech, a zátoka u mola Brodce: moře zóny nesahá až k prknům a při přílivu by podél mola chyběl pruh vody.
  Prohlubeň ve dně otevřeného moře tůň není: severně od Brodce z ní byl na `low` tmavý čtverec.
- Barva vody bere výšku okolí (čtvrtá složka `aTide`) a barva země u hřbetu přechází do písku (`gullyEnds` v `terrain-tiles.ts`), aby stružka nekončila rovným řezem.
- Kdo stojí přes 90 m severně od mělčin, vidí síť po 8 m a žádné pruty: z Kotvína rozdíl není poznat.
- **Loď leží, dokud ji voda neunese**: posledních 20 cm před tím ji jen narovná (`boatPose`). Převrácené lodě patří městu a neplavou. Zrcadlení lodí má jednu výšku, protože u všech je zdvih 1.
  Výšku bere shader `town/boat-mirrors.ts` ze **světa** (`modelMatrix`): přístav ji má zapečenou ve vrcholech, příliv posouvá celou síť. Leží přesně na hladině (`− MIRROR_LIFT_M`), protože podlaha plující lodě
  klesne až 2 cm nad ni a výš by byla v lodi zase voda. V pár centimetrech vody by obraz rozřezal písek, proto přibývá s hloubkou pod lodí (`bed`, `SHALLOW_M`); v přístavu je celý vždy.
- **Stožár se zvonem ustoupí**, když stojí mezi kamerou a postavou nebo těsně před kamerou (`mastInTheWay`), stejným rozplynutím jako domy Kotvína (`town-life.ts`, vlastník 1). Jinak by na návsi u Čeňka nebylo vidět vlastní postavu.
  Kde je kamera, se vrstva dozví při kreslení stožáru.
- Zvon se rozhoupe se začátkem varování podle hodin přílivu, ne podle zprávy. `prefers-reduced-motion` ho nechá viset.
- Krabi nejsou entity a nedá se na ně kliknout. Pod vodou a na `low` nejsou.
- Kruh se kreslí na každé kvalitě stejně, nad vodou i nad plochami soubojů, a s `null` zmizí hned. **Zpráva s kratším časem, než jaký má běžící čekání, je zatáčka stružky:** otočí jen šipku, kruh se plní dál a slova se neptají
  (`CarryRing.show`, `say` se volá jednou za čekání). Celý čas znovu má jen proud, který se obrátil.
- **Po krátkém výpadku kruh smaže `selfReady`:** zpráva, že čekání skončilo, se mohla ztratit a server po návratu mlčí, když postavu nic nenese. Běžící čekání přijde hned po `self` znovu.
- Na břehu u vraku (`wreck_bludice`) je proti dřívějšku pás mokrého písku nad čarou přílivu, nejvýš o 19 z 255 stupňů jasu.
- Materiál mění shader moře podle textu (`swap`). Když se `water-world-material.ts` změní, `swap` vyhodí chybu, místo aby kreslil špatně.
- **Světlo řetězu** zabírá 16 % délky. Záře s dálkou roste (45 až 240 m): z mola Kotvína musí být vidět, zblízka nesmí zakrýt postavu.
- Nakreslený stojící článek je přesně ten, který je na mapě zavřený (`chainLinksOf`, hlídá test).
- `prefers-reduced-motion` vypne škubnutí řetězu, světlo zůstává: je to varování.
- **Pata mola v Brodci:** kreslená země visela přes prkna mola jako ubrus a na strmé stěně se roztáhla kresba. `dropHarbourBed` ji tam, kde příliv odkrývá dno, spustí až k mostovce, jen na `TIDAL_BED_M` (kousek nad odliv):
  moře zóny k patě nesahá a hlouběji by zela díra bez vody. Země, po které se chodí, se nemění. Jinde platí dosavadní pravidlo, Kotvín zůstal, jak byl.
  Hladina se ptá na tutéž spuštěnou zem (`drawnGround`: suchá zem, vedle které je dno pod −2 m, je stěna). Podle výškového pole končila 1,4 m před prkny, lemovala ji tam čára pěny a odraz lodi ležel na stěně mola.
- Lomená hrana ve vodě u mola Kotvína nebyla okraj sítě přílivu, ale strmé dno za zdí (`harbour-bed.ts`), které prosvítalo mořem; řeší to `harbourGlsl` v `sea-shader.ts`.
- **V klidu se kreslí polovina snímků** ([client-shell.md](client-shell.md#klid)). Hladina, pěna, lodě, světlo řetězu i svezení se počítají z času, takže se jen kreslí řidčeji.
  Kruh před svezením se plní, zatímco postava stojí, proto si po celou dobu bere plný počet (`PACE.keep`).
- **Co varuje, se nikdy nevynechá** (`mustBeSeen`): kruh před svezením, řetěz a jeho světlo i samotná hladina, protože zdržuje a nese. Aby na ně nikdo nečekal, nakreslí se jednou za
  clonou (`drawOnceCovered`): hladina jako jeden trojúhelník bez plochy (`tide:sheet_speck`), protože kdo přijde ze severu, ji zpočátku nemá v záběru, dál prkno s brázdou, lampy s čárou a kajuta v písku.
- Koho proud veze, sedí s nohama dopředu (`setSitting(true, 'stretched')`) a rovně na prkně, ne podle svahu dna pod vodou.
- Hladinu moře zóny s přílivem určuje obsah, bez přílivu ji dál hledá `levelSea`.

## Řádek pod minimapou

- `NavHud.setTide({text, hint} | null)`: jeden řádek mezi jménem oblasti a tlačítky podstavce (`.nav-minimap__tide`), `hint` je `title`. Slova `ui.tide.<fáze>` a `ui.tide.warning`, čas `m:ss`
  z `TideNow.leftMs`, funkce ho posílá pětkrát za sekundu.
- Je vidět **jen v biomu `tide_flats`** (`NavModel.biomeAt`, Brodec v něm leží) a ještě 3 s po odchodu, aby na hranici neblikal. Prvek vznikne až s prvním přílivem.
- **Pro prst** patří k řádku i jméno nad ním (34 px na výšku) a místa tlačítek pod ním se posunou o 4 px dolů: ťuknutí na slova by jinak otočilo minimapu. Řádek má vlastní `:active`, bez něj dá Chrome dotyk na slova sousednímu tlačítku.
- Podstavec je s řádkem vyšší, proto má `--topright-bottom` vlastní hodnoty: 267 px, na dotyku 273, bez mapy 61 (`hud-layout.css`). Panel kamene a sledované úkoly se posunou samy.

## Zvuky

Nahrávka velkého zvonu, řetězu ani vrzání lodi v repozitáři není, proto vznikají v kódu.

| Zvuk   | Kdy                                                              | Slyšet do |
| ------ | ---------------------------------------------------------------- | --------- |
| příboj | smyčka `ambient.port`, 0,45 až 1,7násobek podle vody, krát zdvih | –         |
| zvon   | šest úderů od začátku varování, v rytmu jeho kývání              | 620 m     |
| řetěz  | jen když voda teče, nejbližší článek, po 7 až 18 s               | 55 m      |
| loď    | nejbližší, kterou voda nese, po 5 až 12 s                        | 28 m      |

- `GameAudio.setSurf(level | null)` mění jen hlasitost smyčky (`AudioEngine.setLoopLevel`). Dokud smyčka nabíhá, nechá ji být a zeptá se znovu s dalším krokem postavy.
- V Kotvíně je zdvih 0, jeho zvuk se proto nemění. U vraku na břehu je příboj slyšet.
- Kdo přijde uprostřed varování, zvon od začátku nedohání.
- `GameAudio.seaTone(tón, místo)` hraje na sběrnici efektů, údery zvonu se překrývají, aby dozněly.

## Co na moři stojí od P2

`render/tide/surface.ts` ví, kde je právě hladina: `isCovered` (pravidlo serveru `isUnderWater`, podle něj se kreslí ústřice) a `floatAt` (kam patří značka, která by jinak ležela pod vodou).
Kruh cíle, kruh pod vlastní postavou a značka ťuknutí zůstávají na zemi, jen se nad vodou kreslí až po hladině a pořád před plochami soubojů (`markOrderAt`, ptají se každý snímek, protože voda stoupá i pod stojící značkou);
na suchu mají své dosavadní pořadí. Na prkně proudu zůstává vlastní kruh pod hladinou, jinak by byl obručí kolem prkna. `TideWorld.warnSooner` posune začátek varování, dokud trvá dozvuk
„Velké vody“, čas moře nikdy. `loadBoat` dá lodi náklad. Zbytek [client-shoals.md](client-shoals.md).

## Zkouška pohledem

`?debug=photo&view=<pohled>&tide=<0–1>&wave=<0–1>&rising=1`; `wave` = kde je světlo (0 kámen, 1 pláž), `carry=<stupně>` = kruh napůl plný, `ride=1` = postavu nese proud (obojí s `figure=idle`). Pohledy: `tide_over`, `tide_wreck`, `tide_brodec`, `tide_coming`, `tide_chain_night`, `tide_pier_night`,
`tide_pier_day`, `tide_low_angle`, `tide_meadow`, `tide_stone`, `tide_end`, `tide_cliffs`.

Naměřeno na `medium` (strop 800 000 trojúhelníků, vrstva nejvýš +60 000 a +12 volání):

| Pohled                                | Bez vrstvy      | S vrstvou       |
| ------------------------------------- | --------------- | --------------- |
| `tide_over`, 1366 × 1024              | 584 681 / 127   | 623 918 / 136   |
| `tide_coming`, 1366 × 1024            | 346 730 / 67    | 396 306 / 76    |
| `tide_brodec` z (420, 1668), iPad     | 680 804 / 197   | 729 472 / 209   |
| `tide_brodec` z (420, 1668), 1600×900 | 723 098 / 214   | 781 091 / 226   |
| `kotvin_vista`, 1366 × 1024           | 1 047 891 / 264 | 1 053 736 / 269 |

Testy: `render/tide/tide-picture.test.ts`, `render/tide/tide-things.test.ts`, `features/tide/feature.test.ts` (řádek, příboj, údery), `audio/{sea-tones,game-audio}.test.ts`, `ui/atlas/atlas-tide.test.ts`, `ui/nav/nav-model.test.ts` (biom).
