# Světlo a život města (`apps/client`, M6.3)

> Drobné rekvizity Kotvína, lampy a odlesky na vodě, maják, kouř a racci. Specifikace:
> [M6.3.md](../milestones/M6.3.md) §2.5, §6.3, §6.4 a §16, stavebnice domů `client-town.md` (W3),
> atmosféra [client-atmosphere.md](client-atmosphere.md), záběry
> [client-photo-mode.md](client-photo-mode.md). Jen vzhled: nic z toho nemění kolize ani cesty.

## Účel

`createTownLife(context)` (`render/town/town-life.ts`) je jediný vstup, který volá `world-scene.ts`.
Dostane `TownContext` (sektory 48 m, výšky, hladinu, uniformy atmosféry) a vrátí `TownPart`.
Vše je procedurální a barevné po vrcholech: žádný soubor se nestahuje, nic nedoskakuje
(`pendingWork()` je vždy 0) a oblast funguje i bez assetů.

## Soubory (`apps/client/src/render/town/`)

| Soubor               | Obsah                                                                                                                                                                                        |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `town-life.ts`       | skládá části, materiál drobných rekvizit, výběr podrobnosti sektoru, kvalita, úklid                                                                                                          |
| `prop-sink.ts`       | `PropSink`: sbírá primitiva jedné sady rekvizit do jedné geometrie (barva, pohyb `town-animation.ts`, záře `townGlow`)                                                                       |
| `small-props.ts`     | stavitelé modelů `TOWN_SMALL_MODELS` (lampa, kašna s kotvou, stánky, záhony, ploty, šňůry s prádlem, jeřáb, lodě, pacholata, sítě, stohy, vozy, lavičky, sudy a bedny, vývěsní štíty, sesuv) |
| `boat-mirrors.ts`    | tmavý okraj a zrcadlení lodí na vodě: jedna plochá síť; shader posune každý bod tam, kde oko vidí jeho obraz (h / (H + h) cesty ke kameře). Na všech kvalitách, asi 50 trojúhelníků na loď   |
| `harbour-props.ts`   | sudy s rybami, humří koše, hromady sítí, smotky lan, koryto, převrácená loď, praporky přes ulici                                                                                             |
| `quay-goods.ts`      | velké zboží: náklad pod plachtou (`cargo`), dříví (`firewood`), bóje (`buoys`), tesařské místo (`ship_timber`), kotevní bóje na vodě (`boat_buoys`)                                          |
| `laundry.ts`         | prádlo na šňůrách: košile, kalhoty, prostěradla a halenky s vlastním obrysem, každý kus se vlní zvlášť                                                                                       |
| `small-animals.ts`   | holubi (`clutter` `pigeons`), racci na pacholatech, kočky na zídkách (`clutter` `cat`); bez kreslicího volání navíc                                                                          |
| `town-lights.ts`     | seznam světel (`townLightSources`), kaluže světla (`townLightPools`), odlesky na vodě (`planReflections`, `createReflections`), lucerny svatyně                                              |
| `town-emitters.ts`   | body na domech W3: ústí komínů, výheň, lucerna majáku                                                                                                                                        |
| `lighthouse-beam.ts` | dva otáčivé kužely a záblesk majáku, jedno kreslicí volání                                                                                                                                   |
| `smoke.ts`           | kouř z komínů a jiskry výhně, jeden `Points`, nejvýš 220 částic                                                                                                                              |
| `shipwreck.ts`       | M6.4: vrak Bludice (jeden na mapě, asi 4 600 trojúhelníků zblízka, 1 000 zdálky)                                                                                                             |
| `salt-works.ts`      | M6.4: solná pánev (prkna, kužely soli, hrablo, stavidlo) a solanka všech pánví jako jedna síť                                                                                                |
| `basalt.ts`          | M6.4: menhiry pobřeží jako snopy čedičových sloupů, na některých sedí krkavec                                                                                                                |
| `gulls.ts`           | nejvýš 14 racků, jedna instancovaná síť                                                                                                                                                      |

Testy: `small-props.test.ts`, `coast-props.test.ts` (nakreslené = zavřené, i nad skutečnou mapou), `town-life.test.ts` (syntetická scéna, ne počty ze skutečné mapy).

## Jak to kreslí

- **Drobné rekvizity celého města jsou jeden `BatchedMesh`**: jedno volání a jedno ve stínech. Každý
  sektor má podobu `near` a `far`; `sectorLook` vybírá podle vzdálenosti kamery od středu sektoru
  (`NEAR_M` 88 m vysoká, 44 m střední; `FAR_M` 640 a 420 m) s hysterezí 6 m. `low` má vlastní levnou
  geometrii do 200 m: zůstane všechno, co stojí v cestě, zmizí prádlo, sudy, pacholata a lavičky.
- Drobnosti ulic (`NEAR_ONLY`) vzdálená podoba vynechává, **zboží na nábřeží** (z ≥ 1388) ne: z hradeb a ze zátoky je
  podle něj poznat přístav. `cargo` a `ship_timber` zůstávají i na nízké kvalitě.
- **Velké věci** (`yard-goods.ts`: `inn_table` stůl pod loubím hostince, `notice_board` vývěska, `barrel_stack` pyramida
  sudů, `timber_stack` hranice trámů) stojí v cestě (`tools/map-gen/src/south-goods.ts`), proto je kreslí každá kvalita.
- **Vzdálený záhon** je hrbolatý porost s rozházenými květy v barvách blízkého, nikdy pruhy.
- **Šňůra nižší než 3 m** (`height`) stojí na vlastních sloupcích, vyšší visí mezi domy.
- **Záhon leží vodorovně** na nejvyšším bodě země pod svým okrajem (nejvýš +0,2 m), prkna sahají do země. **Převrácená
  loď** má bok zapuštěný v kozách i ve vzdálené a nízké podobě a dno v jedné barvě.
- Model se staví v místním prostoru rekvizity (+z = líc), rozmanitost jen z `townHash(prop, salt)`, nikdy
  z pořadí. Stánky na nábřeží (z ≥ 1385) prodávají ryby, ostatní ovoce, látky, keramiku, pečivo
  a zeleninu. **Otevřený je jen stánek, u kterého do 3,8 m někdo stojí** (`stallAttended`: lidé z obsahu a `townsfolk`,
  `TownContext.people`; nízká kvalita lidi bez jména nekreslí, proto počítá jen `residents`), ostatní mají svinutou markýzu a zboží pod plachtou (`coveredStall`).
- Pohyb (lodě, prádlo, volány stánků, štíty, náklad jeřábu) dělá `registerTownAnimation`; celá loď má
  jeden pohyb `bob`, takže se nikdy nerozpadne. Lodě plavou na `waterLevelAt`.
- **Světla:** lampy, lampičky štítů (u alchymistky zelená), zádní lucerny plachetnic, výheň, hostinec
  a 16 kamenných luceren kolem svatyně se registrují přes `registerNightLight`; nejbližší dostanou
  skutečné světlo z fondu, ostatní záři. Kaluže světla na dlažbě jsou jedna síť (`light-pools.ts`), svítí
  i před dveřmi 60 % domů.
- **Odlesky:** světlo do 24 m od vody hodí na hladinu přerušovaný pruh. Zrcadlový bod se počítá ve
  vertex shaderu z výšky lampy a kamery, takže pruh putuje s pohledem; začíná až u vody
  (`nearestWater`). Okna první řady domů (`window`) by zrcadlila až dlažba, proto jejich pruh začíná u hrany nábřeží. Jedno instancované volání, jen střední a vysoká kvalita.
- **Maják Vraní oko:** otočka 24 s, kužel 210 m, na dosah `landmarkViewM`, svítí na všech
  předvolbách, ale jen od soumraku do úsvitu (`beamStrength`: od 30 % nočních světel, naplno od 60 %; na
  `low` jinak zářil i za bílého dne). Kužel je čtverec natočený ke kameře kolem své osy (žádná hrana kužele), pohled proti
  paprsku ho nahradí zábleskem. V dešti je hustší (`uWetness`).
- **Kouř:** 11 domů, hostinec a kovárna. Ústí komína se hledá v nejvyšším shluku vrcholů vzdálené
  geometrie domu (`chimneyTop`), takže přežije změny stavebnice; dům bez komína se přeskočí. Počet
  částic = 10 % `particleBudget`, nejvýš 220 (na nízké 0). Všechny částice jednoho kouře mají stejnou
  periodu, jinak se shluknou.
- **Kousky života u očí** jsou součást jediné sítě rekvizit: klování holubů a ocasy koček dělá sdílený
  pohyb `swing`. Racek sedí asi na každém třetím pacholeti.
- **Praporky** (`clothes_line` se stylem `pennants`) se kreslí i na nízké kvalitě, prádlo ne. `wagon` má
  styly `flowers` (květinářka) a `handcart`.
- Lucerny na pilířích mostu a dvě u portálu svatyně jsou v `lightOf` jako budovy stavebnice.
- **Lodě:** zadní deska převrácené i plovoucí lodi má přesně obrys posledního řezu trupu, po hraně běží lišta a u převrácené
  přes ni jde kýl.
- **Kašna:** kotva, řetěz z článků, které se drží, a dvě lucerny na skále jsou tady; obruba a voda viz
  [client-town.md](client-town.md). Truhlíky kreslí celé stavebnice, `addSmallProp` pro ně nic nedělá.
- **Racci** krouží nad loděmi, jeřábem a sítěmi, v noci a za silného deště nelétají.

## Slaniska a Vraní útesy (M6.4)

- Vesnice, solné pánve, vrak i kamenný kruh jdou stejnou cestou jako Kotvín: sektory 48 m, jeden `BatchedMesh`.
- **Vrak** leží na boku, záď (+z) ke břehu, příď k moři. Co je nad kolenem, drží v půdorysu, který mapa zavírá
  (`WRECK_HULL` v `tools/map-gen/src/west-layout.ts` je změřený na `wreckHull`): změna trupu = změřit znovu.
  Prkna, sudy a kotva (`wreckLitter`) leží na skutečném terénu (`HarbourFrame.floor`), naváté dno dělá generátor (`westBed`).
- **Pánve:** stáří solanky je z polohy (`brineAge`): čirá, mléčná, růžová, bílá krusta. Zralé (od `RIPE`) mají kužely a nářadí, vše
  nad zavřenou vodou. `createBrine` zrcadlí oblohu denní doby ve shaderu, bez druhého průchodu; `low` má jednu barvu na pánev.
  Hladina je 5 cm pod hrází (`dykeLevel`).
- **Menhir** se kreslí jako čedič jen na pobřeží (`isBasaltStone`, z ≥ 1024), mohyly ve vnitrozemí se nemění. Nad kruhem krouží až
  8 krkavců: `createGulls(…, true)`.
- Mimo hradby (x < 340 a x > 750) světlá země přisvětluje odvrácené strany drobných rekvizit (`vTownOpen`), jinak byl trup i sloup
  ve dne černá silueta. Kotvín se nezměnil.

## Rozpočet

Celá část stojí nejvýš 8 volání (rekvizity, jejich stín, kaluže, odlesky, maják, kouř, racci, voda kašny do 90 m). Mapa
z 23. 12. 2026: blízká podoba všech sektorů dohromady asi 180 tisíc trojúhelníků (kreslí se jen
sektory v dosahu a v záběru), vzdálená 28 tisíc; stavba asi 0,1 s při načtení zóny, 19 MB vrcholů.
Měření záběrů je v [M6.3.md](../milestones/M6.3.md).

## Zvuk města

Hudbu a ambient místa určuje `audio/town-bounds.ts` (`townSpots`): výchozí město = zdi a brány jako dřív,
k tomu obdélník každé další oblasti `kind: town` z průvodce světem. Osada s nábřežím (`quay_wall`) má
kontext `port` (`content/audio.yaml`, nepovinný; bez něj hraje `town`). `MusicDirector.setTowns` drží
hysterezi pro každou osadu zvlášť. Zdi Kotvína (`town_wall`) do obdélníku Lipovce nepatří.

## Jak přidat rekvizitu

1. Model patří do `PROP_MODELS` a `TOWN_SMALL_MODELS` (`town-models.ts`, velikost v `render/props.ts`).
2. Stavitel v `small-props.ts` (`BUILDERS`), nejvýš asi 1 700 trojúhelníků zblízka a 460 zdálky; co je
   průchozí a malé, dej do `NEAR_ONLY`.
3. Svítí-li, přidej ji do `lightOf` v `town-lights.ts`. Test projde všechny modely sám.

Lodě a bóje, které zvedá příliv (P1), město nestaví: `world-scene.ts` je vynechá a kreslí je `render/tide/boats.ts` ([client-tide.md](client-tide.md)).
