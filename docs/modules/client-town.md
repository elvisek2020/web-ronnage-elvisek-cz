# Stavebnice města (`apps/client/src/render/town`, M6.3)

> Nejde o herní modul simulace, ale o část klienta: budovy, hradby, brány, nábřeží a kamenný most
> Kotvína. Specifikace: [docs/milestones/M6.3.md](../milestones/M6.3.md) §6.1 a §16, rozhodnutí
> [ADR 0053](../adr/0053-town-building-kit.md). Drobné rekvizity, světla, kouř a racky popisuje
> [client-town-life.md](client-town-life.md).

## Účel

Vrstva dostane z mapy jen body s rozměry (`town_house` se stylem a počtem pater, `town_wall`,
`town_gate`…) a postaví z nich město, ve kterém nejsou dva stejné domy vedle sebe. Kolize ani cesty
nemění: ty patří mapě.

## Soubory

| Soubor                 | Obsah                                                                                                                              |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `town-plan.ts`         | `planTownSectors` (sektory 48 m), `planTownBuildings` (id, barvy odlišné od sousedů, zakryté části zdí, role domu)                 |
| `ground-line.ts`       | výška podlahy u ulice, hloubka soklu, hladina u nábřeží, sklon hradby a nábřeží u rampy mola                                       |
| `kit-writer.ts`        | `KitWriter`: zápis mnohoúhelníků, kvádrů, trámů a rotačních těles do vnořených souřadnic, `toGeometry`                             |
| `kit-parts.ts`         | okna, dveře, hrázdění, podsebití, střechy, vikýře, komíny, arkýře, markýzy, pavlače, prapory, oblouky                              |
| `building-kit.ts`      | `buildTownBuilding` a domy: `houseShape` (silueta) a průčelí                                                                       |
| `special-buildings.ts` | radnice s hodinovou věží, svatyně, hostinec, kovárna, sklady (Sklad II s výtahovou věží), kůlny, větrný mlýn, maják                |
| `fortification.ts`     | hradba, okrouhlá věž, brána, nábřežní zeď, kamenný most s lucernami, prkenné molo a jeho hrana na pilotách, cestovní kámen Kotvína |
| `guild-emblems.ts`     | zlacené znaky řemesel na vývěsních štítech (bota, bochník, sud, nůžky, ryba, klíč, džbán)                                          |
| `garden-wall.ts`       | zahradní zídka a břečťan přes ni; `wall-joints.ts` (`wallJoints`): kde se kusy potkávají, stojí jediný pilíř                       |
| `lantern.ts`           | lucerny na konzolách u dveří a na pilířích mostu                                                                                   |
| `ivy.ts`               | břečťan: dvě vrstvy listů, `ivyPieces` vynechá dveře, okna a štíty                                                                 |
| `forge.ts`             | výheň kovárny: jímka s uhlíky, plameny, prosvětlená zadní zeď, dymník                                                              |
| `town-palette.ts`      | všechny barvy města                                                                                                                |
| `town-textures.ts`     | vrstvy pole textur z dodaných textur domu                                                                                          |
| `town-material.ts`     | jediný materiál a jeho shader, `nightProgress` (zhasínání oken)                                                                    |
| `building-fade.ts`     | které domy zakrývají postavu                                                                                                       |
| `cutaway.ts`           | co zbude z rozplynutého domu: místnost s prkny, vnitřní líc zdí a hrana řezu v barvě zdi                                           |
| `stone-dressing.ts`    | truhlíky a obruba kašny psané do stavebnice (kámen a listy domů), id budovy 0                                                      |
| `fountain-water.ts`    | voda kašny: tmavá hladina s odrazem oblohy a lamp, pěna, čtyři proudy z kapek; jedno volání                                        |
| `town-layer.ts`        | `createTownLayer`: stavba po snímcích, podrobná a vzdálená verze, stíny, úklid                                                     |
| `town-animation.ts`    | společný pohyb ve vertex shaderu (prapory, plachty mlýna, vývěsní štíty; používá ho i vrstva drobností)                            |

## Pravidla

- **Souřadnice dílů:** x podél zdi, y nahoru, z ven ze zdi (zeď = rovina 0). Střecha má x podél
  hřebene. Vrcholy mnohoúhelníku se píší proti směru hodin při pohledu zvenku; hlídá to test.
- **Barva patří do `tint`** (sRGB) z `town-palette.ts`. Textura přidává jen kresbu. Sytější odstíny
  se po tónování scény rychle přepálí do neonova, proto jsou v paletě tlumené.
- **`limewash`** je omítnutá zeď (může jí opadat omítka), `paint('plaster', …)` je hladký kámen
  a okrasné díly (neopadává nic).
- **`w.detail(…)`** označí okrasné díly: kreslí se, ale nevrhají stín (stínový průchod kreslí jen
  první část indexů). Listí tam patří vždy, jinak by vrhalo stín celého obdélníku.
- **Náhoda jen z `plan.hash(sůl)`** (poloha domu). Nikdy z pořadí v mapě.
- **Verze `far`** musí mít stejné barvy a siluetu; je to zároveň celé město na nízké kvalitě.
- **Díl nábřežní zdi** čte zem 0,6 m uvnitř svých konců (`ground-line.ts`): rohy čela mola už visí nad
  vybagrovaným dnem a čelo by jinak leželo níž než prkna.
- Oblouk mostu nikdy nesmí vystoupit nad mostovku (vrhal by na ni stín); hlídá to test.

- **Zadní zeď** (`dressBack`) cihlového, kamenného nebo omítnutého domu má nárožní kameny, římsu v každém patře
  a cihlový dům i kované kotvy trámů: v uličce ji vidí každý. Hrázděný dům má vzadu jen hrázdění.
- **Břečťan** se dělí po patrech a vždy dostane otvory zdi i s okenicemi. Tvar listů, stonky a roztřepený obrys
  dělá shader (`vine`, parametr pod 0,5 = břečťan, 1 = květy truhlíku).
- **Mezery mezi prkny mola** se s dálkou zavírají (parametr 0,3 a 0,5 povrchu `beam`); tenčí než bod se
  pod vyhlazením hran měnily v černé zuby.
- **Odemčená boční zeď** (`drawSide`: bez souseda, delší než 5,4 m) se zdobí jako průčelí: okenice,
  truhlíky, dveře nebo lucerna, výkladec s markýzou, vývěsní štít. Zadní zeď zůstává prostá.
- **Dům na náměstí** (`plan.onSquare(side)`: zeď do 8,5 m od náměstí kolem kašny, nic před ní) má na té straně vždy
  dveře se schody, výkladec s markýzou a štít, i když je to jeho zadní zeď. Kůlny tam mapa nestaví.
- **Nárožní kameny** (`quoins`) mají spáru a stín pod hranou a končí před okenicemi, jinak z nich koukaly třísky barvy.
- **Radnice** má zdobené i boky (`hallSide`): opěráky, vysoké okno s prapory, vchod pro písaře s lucernami.
- **Domy u nábřeží** (`plan.early`, do 26 m) rozsvěcejí první a zhasínají později; okno svítí naplno už od 20 %
  nočních světel.
- **Prapor i žerď jsou v pohyblivé síti** (`flag`), mají tedy stejnou podrobnost a látka nikdy nevisí bez
  žerdi. Povrch `pole` se s dálkou rozšiřuje podél normály, žerď je vždy široká aspoň asi 1,5 bodu.
- **Díly pohyblivého zapisovače** (`guildSign`, `wallBanner`) potřebují stejný rám zdi jako pevné: obal je
  do `onSide(moving, …)`.
- **Podsebití střech** kreslí i vzdálená verze, jinak lišta štítu visí ve vzduchu.
- Krytiny mají pevné podíly (`ROOF_FAMILIES`: 30 % břidlice, 15 % šindel, 10 % vybledlá červená, zbytek
  pálená krytina), výška hřebene se u každého domu liší. Tři dominanty panoramatu určuje poloha v
  `town-plan.ts` (`PLACES`): hlásná věž, holubník a výtahová věž Skladu II. Kouř jde jen z domů s rolí
  `house`.
- Volitelné styly ve stavebnici: `bridge` a `hedge` `stone_base` (most, zahradní zídka), `waystone`
  `stone_base` (kámen na stupních s runami, i na nádvoří hradu Strážov), `dock` a `quay_wall` `timber` (prkenné molo a jeho hrana).

## Shader materiálu

Atributy vrcholu: `townTint` (barva a zapečené zastínění), `townData` (druh povrchu × 16 + vrstva,
parametr, id budovy, výška nad zemí v cm). Druhy povrchu: `solid`, `glass`, `ember`, `vine`, `cloth`,
`metal`, `clock`, `rose`, `lamp`, `pole`, `cut` (vnitřek rozplynutého domu). K vrstvě se přičte 8 (`FADES_WHOLE`),
když díl zmizí s domem celý, i pod řezem.

- Okno: parametr je hodina, kdy zhasne. Nad 0,72 zůstane tmavé celou noc, pod 0,06 svítí do rána.
  Postup noci se čte ze směru měsíce (uniform `townNight`), proto funguje i v režimu fotografie.
- Ve dne se v tabulkách zrcadlí obloha podle úhlu pohledu a za částí oken visí záclony. Olověná mřížka má
  tmavé pruty; `townGrid` vrací pro čáry užší než bod jejich skutečný podíl, takže mřížková okna svítí
  i z dálky teple a ne bíle.
- Cihlový arch má jen čtyři řady: jeho vlastní skvrny se dělí rozmazanou kopií (`TOWN_BLUR_LOD`), místo
  nich jdou přes zeď široké přechody tónu a odstín každé cihly zvlášť.
- `ember`: parametr 1 = uhlíky, 0,5 = karta plamenů, pod 0,3 = kameny osvětlené ohněm. `lamp` s parametrem 0 =
  tabulka lucerny (UV 0–1): ve dne matný jantar s tmavým středem.
- Nízké oranžové slunce násobí pálenou hlínu, cihlu a dub do ostré červené, proto při něm ztrácejí část
  vlastní barvy (`townHot`).
- Stinné stěny dostávají slabé odražené světlo (`townBounce` × barva slunce), aby úzké ulice nebyly černé.

| Kvalita | Verze sektorů            | Textury                  | Stíny města     | Shader                                          |
| ------- | ------------------------ | ------------------------ | --------------- | ----------------------------------------------- |
| vysoká  | podrobná do 200 m kamery | 512 px, 8 vrstev (11 MB) | všechny sektory | `TOWN_RICH`: opadaná omítka a plasticita kresby |
| střední | podrobná do 95 m kamery  | 256 px (2,8 MB)          | sektory do 60 m | `TOWN_TEXTURED`                                 |
| nízká   | jen vzdálená             | žádné, ploché barvy      | žádné           | bez definic                                     |

## Viditelnost postavy

`BuildingFade` každý snímek najde nejvýš šest budov na úsečce kamera → hruď postavy (zkouška kvádru
z `world/roof-fade.ts`) a za 0,25 s je rozplyne na 14 % bodů. Celý zůstává jen sokl do 0,75 m (`TOWN_CUT_M`, tabulka níže):
při ploché kameře by postavu zakryla i zeď do výšky hlavy. Dům, do kterého kamera míří (střed
pohledu leží v jeho půdorysu, mimo otevřené přístřeší kovárny a podloubí radnice, kam se dá vejít) nebo na který hledí z větší dálky než herních 40 m, zůstává celý; to
nastává jen v režimu fotografie. Platí na všech kvalitách, i na nízké (střechy starých osad tam neprůhlední).

**Zbytek domu nesmí vypadat jako terasa ani jako díra v obraze (kola 1 a 2 2. etapy, `cutaway.ts`):** uvnitř soklu je podlaha
z ošoupaných prken, vnitřní líc zdí a na řezu hrana 15 cm **v barvě zdi**; hradby, věže a pilíře bran jsou vyplněné až po řez. Místnost
leží ve stínu domu, který se nekreslí, proto k tomu dostává kousek denního světla (`CUT_LIGHT`); téměř černá podlaha vypadala jako
chybějící textura. Kreslí se jen během rozplynutí (jinak vertex shader trojúhelníky zahodí). Vršek soklu je proto jen lem pod zdmi
(`plinthTop`), ne deska přes celý půdorys. Schody a břečťan mizí se zdí celé (`KitWriter.fadesWhole`), světla lamp nad řezem také.

**Výška řezu** (`TownFade.value[i].z`, `cutHeight` v `building-fade.ts`) se mění plynule:

| Kde                                                                          | Zůstane                                                                                    |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| dům, hradba, věž                                                             | sokl 0,75 m                                                                                |
| dům, ve kterém nebo nízko (do 9 m) nad kterým stojí kamera (půdorys + 1,2 m) | nic: holá zem se stínem domu, i přízrak zdí zmizí                                          |
| brána                                                                        | věže a pilíře do 3,2 m s kamennou krytkou; sokl, jen když by postavu zakryl sám pahýl věže |
| cokoli z rozplynuté budovy blíž než 2,6–4,6 m od kamery (`TOWN_FADE_NEAR_M`) | rozplyne se, nic neleží přes objektiv                                                      |

Kdo stojí těsně před zdí (blíž, než kam sahá okap `BEYOND_M`), tomu dům nic nezakrývá: rozplyne se, jen když pohled vede skrz samotné
zdi (`beforeTheWall`, hlášení od mlýna 23. 12.). Mlýn, maják a kulaté věže se měří kruhem, ne obdélníkem rekvizity.

**Brána je celek:** všechny její díly mají jedno id (test) a ustoupí, jen když v cestě pohledu opravdu stojí patro nad průjezdem
nebo věž (`gateParts`), ne celý kvádr. Průjezdem se tedy dívá skrz a brána zůstává celá; ověřeno na všech třech bránách zvenku, zevnitř
i v průjezdu při náklonu 10, 17 a 35°. Díl hradby má uzavřené konce, takže po ústupu brány není vidět do duté zdi.
**Co na domě visí, mizí s ním:** vývěsní štíty jsou drobné rekvizity, ale nesou id domu (`wallOwner`, atribut `townOwner`) a sdílejí
uniform `townFade` přes `TownContext.fade`. Nová rekvizita na zdi patří do `ON_WALLS` v `small-props.ts`; hlídá to `townsfolk.test.ts`.

**Rozplývání má přednost před kamerou (2. etapa):** modely města nejsou v `world/camera-walls.ts`, takže je nízká kamera neobchází.
Zkoušeno obojí: v uličkách širokých 5 m by kamera stála skoro pořád 5 m nad hlavou a dívala se na dlažbu, kdežto rozplynuté domy
ukážou sokl a za ním postavu i průčelí naproti. Hradby, věže a brány se rozplývají stejně.

## Načítání

Geometrie (asi 100 ms práce) a vrstvy textur (asi 30 ms na vrstvu ve vysoké kvalitě) se staví po
dílech, nejvýš 7 ms na snímek (za načítací obrazovkou `COVERED_BUILD_BUDGET_MS`, 40 ms) a vždy aspoň jeden díl. Do té doby je `group.visible` vypnuté
a `pendingWork()` nenulové. Nejdou-li textury načíst, město má ploché barvy.

## Rozpočty

Naměřeno 2026-12-23 po třetím kole vzhledu (1920 × 1080, Chrome, režim fotografie, produkční build). Podíl města (rozdíl
s vypnutou vrstvou včetně stínů) se měřil jen před koly vzhledu: 12–44 volání a 17–131 tisíc trojúhelníků.

| Záběr                 | Kvalita | Volání | Trojúhelníky |
| --------------------- | ------- | ------ | ------------ |
| `kotvin_aerial`       | vysoká  | 240    | 1 015 tis.   |
| `kotvin_market`       | vysoká  | 224    | 1 153 tis.   |
| `kotvin_harbor_night` | vysoká  | 230    | 1 218 tis.   |
| `kotvin_aerial`       | střední | 177    | 625 tis.     |
| `kotvin_market`       | střední | 153    | 737 tis.     |
| `kotvin_harbor_night` | střední | 158    | 716 tis.     |
| `kotvin_aerial`       | nízká   | 94     | 381 tis.     |
| `kotvin_market`       | nízká   | 73     | 344 tis.     |
| `kotvin_harbor_night` | nízká   | 82     | 320 tis.     |

Pevné meze jsou 450 / 250 / 150 volání a 1,5 / 0,8 / 0,4 mil. trojúhelníků. Všechny záběry běžely na 60 fps (strop obrazovky, Mac s Apple silicon). Celá
podrobná verze města má 201 tisíc trojúhelníků (k tomu 17 tisíc pohyblivých), vzdálená 40 tisíc; naráz se nikdy nekreslí celá.

## Testy

- `town-kit.test.ts`: všechny modely a 200 domů (normály, konečná čísla, meze trojúhelníků, stejný
  výsledek pro stejné místo), průjezd bránou, most, barvy sousedů, zakryté zdi, mizení, textury,
  shader chunky, chování vrstvy a úklid.
- `stone-dressing.test.ts`: truhlíky a kašna bez id budovy, rozmanitost, hladina uvnitř obruby.
- `town-dressing.test.ts`: pilíře zídek, břečťan kolem otvorů, výheň volná mezi sloupy, loď na kozách, zboží nábřeží
  z dálky, vodorovný záhon.
- `solid-collision.test.ts`: skutečná geometrie města nad skutečnou mapou: co je mezi kolenem a hlavou plné, blokuje i mřížka
  (audit chůze, M6.3 §17.3). Kdo zvětší model, který blokuje, upraví i `SOLID_FOOTPRINTS` v `tools/map-gen/src/south-solid.ts`.
- `town-plan.test.ts`: sektory, rozdělení modelů a pohyb.
- Vzhled: režim fotografie, záběry `kotvin_*` a `raven_beacon`
  ([client-photo-mode.md](client-photo-mode.md)).
