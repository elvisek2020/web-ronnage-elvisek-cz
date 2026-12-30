# Hrad Strážov v klientovi (`apps/client/src/render/town/castle-*`, H1)

> Jen kresba. Kde se dá stát, říká mřížka mapy, a jak vysoko, říká `map.floors` ([ADR 0102](../adr/0102-floors-over-the-land.md)). Milník a rozdělení práce: [H1.md](../milestones/H1.md), mapa: [maps.md](../maps.md) „Hrad Strážov“.

## Soubory

| Soubor (`render/town/`)         | Co v něm je                                                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared/src/castle.ts` | **půdorys**: podlahy, místnosti, zdivo, nábytek (`CASTLE_FURNITURE`), příkop, předhradí, cesta. Čte ho generátor mapy i klient        |
| `castle-builder.ts`             | čím se píše: `CastleBuilder` (kusy, které ustoupí, a co na nich visí), zeď s dveřmi a okny, cimbuří, střecha, křivé schody `treadsOf` |
| `castle-masonry.ts`             | hradby s branou, bašty, schody, věž, most, palác, ubikace, co stojí podél zdí nádvoří. `buildCastle` vrací kusy, místnosti a lampy    |
| `castle-ward.ts`                | předhradí: stáje, kovárna, holubník, pramen, chlebový prak                                                                            |
| `castle-garden.ts`              | zahrada v předhradí: záhony, sluneční hodiny, úly, lavička, růže                                                                      |
| `castle-terrace.ts`             | vyhlídka na severní hradbě nad Bílou stužkou                                                                                          |
| `castle-crag.ts`                | skála pod hradem a břeh příkopu: rozbitý povrch přes rovné plochy výškového pole; tvary bloků a materiál `world/broken-rock.ts`       |
| `render/world/moat.ts`          | hladina příkopu                                                                                                                       |
| `castle-pieces.ts`              | nábytek: stoly, židle, postele, knihovny, krby, pochodně, sudy … každý ve vlastní soustavě, čelem k +z                                |
| `castle-rooms.ts`               | co kde v šesti místnostech stojí a visí                                                                                               |
| `castle-light.ts`               | světlo ohňů a oken spočítané do vrcholů                                                                                               |
| `castle-hooks.ts`               | `CASTLE_HOOKS`: body, na které `render/castle-life` věší to, co se mění s úkoly                                                       |
| `castle-sign.ts`                | znak devíti světel a barvy hradu. **Nikdy kotva Kotvína**, brána si znak a barvy bere přes `KitContext.arms`                          |
| `castle-cut.ts`                 | co ustoupí, aby byla vidět postava (`givesWay`, `CastleCut`, `CastleYield`, `cutOf`)                                                  |
| `castle-testing.ts`             | jen pro testy: všechny trojúhelníky hradu, paprsky skrz ně a procházka `WALKS` celým hradem                                           |
| `castle-layer.ts`               | sítě ve scéně: hrad, předhradí, vlajky a šest místností, kouř z kuchyně. Bez `map.floors` nic nepostaví                               |
| `castle.test.ts`                | zdivo, zábradlí a nábytek proti buňkám, podlaha až do rohů, trojúhelníky                                                              |
| `castle-cut.test.ts`            | co ustoupí před kamerou, měřené na procházce celým hradem                                                                             |
| `castle-seams.test.ts`          | díry ve spárách: z žádné kamery není vidět rub zdiva                                                                                  |

Scéna dává vrstvě `TownContext` a výšku země bez podlah (`world-scene.ts`, řádek `createCastle`). Textury kamene si hrad půjčuje od Kotvína přes `TownContext.layers`.

## Dvě výšky

- `WorldScene.heightAt` (a `WorldView.heightAt`): země **s podlahami**. Nohy, kořist, značky, kruhy, světlo slunce, klik.
- `WorldScene.landAt`: země **bez nich**, jen pro kameru (`CameraRig.setGround`). S podlahami by kamera brala hradbu za kopec a přitáhla by se postavě za záda.

Klik na hradbu trefí hradbu, protože paprsek pochoduje po `heightAt`. Kdo přidá něco, co kreslí na zem, nemusí o hradu vědět.

## Co ustoupí

Celé pravidlo je jedna čistá funkce `givesWay` v `castle-cut.ts` (hlášení majitele z 29. 12. 2026: mizelo zábradlí, cimbuří i zeď, před kterou postava stála):

1. **Co končí níž než 1,5 postavy nad jejíma nohama, nezmizí nikdy** (`SEE_LOW_M` 2,7 m, totéž číslo jako u keřů a kamenů): každé zábradlí, cimbuří, zídka i ochoz, po kterém se jde. Že přes merlon někdy
   není vidět na nohy, je v pořádku.
2. **Kus ustoupí, jen když jím vede čára od kamery k hrudi postavy**, a to jeho skutečným tvarem: střecha je přesně ta, kterou kreslí `gableRoof`, i se zvednutým okapem (`roofLine`), bok schodiště rampa (`CastleSlope`), věže brány válce s kuželem
   a otevřenými dveřmi i průjezdem pod branou je vidět skrz (`openings`). Co z kusu vyčnívá víc než o dlaň (komín, vikýř, věžička se zvonem, opěrák hradby, komín krbu), je jeho `parts` a jde s ním. Čára má nulovou tloušťku a končí u postavy, takže zeď, na kterou se postava dívá, o kterou se opírá nebo podél které jde s kamerou za zády, stojí.
3. V místnosti není střecha. Zeď před touto místností ustoupí i tehdy, když nezakrývá postavu, ale podlahu do 5 m před ní směrem ke kameře.
4. Visí-li kamera v domě a postava je venku, ustoupí i zdi toho domu, které zakrývají zem do 3 m vedle ní.
5. Co stojí na kusu, který ustoupil, jde s ním (`on`: zábradlí a cimbuří se svou zdí, věžičky s věží, nábytek s podlahou). Nic nezůstane ve vzduchu.

| `kind`   | Co to je                                                                | Co z něj zůstane, když ustoupí              |
| -------- | ----------------------------------------------------------------------- | ------------------------------------------- |
| `mass`   | hradba, bašta, věž, schody; ta, na které postava stojí, neustoupí nikdy | vše **pod jejíma nohama** (aspoň po kolena) |
| `gate`   | brána s oběma věžemi, prochází se pod ní                                | po kolena                                   |
| `wall`   | zeď místnosti                                                           | po kolena, zdola z nádvoří nic              |
| `roof`   | střecha                                                                 | nic                                         |
| `floor`  | podlaha horní místnosti nad někým dole                                  | nic                                         |
| `things` | nábytek horní místnosti                                                 | nic                                         |
| `rim`    | zábradlí, cimbuří, zídky schodů, věžičky, pilíře a okna průčelí         | nic                                         |

- **Pilíře průčelí, venkovní okna s parapety a trám pod patrem rodiny jsou vlastní kusy** (`rim` na své zdi, okna jedné zdi jeden kus): stojí až 24 cm před zdí, takže kdo jde těsně podél ní s kamerou za zády, je za nimi, ne za zdí. Ustoupí jen ony, zeď stojí. Římsa a krakorce
  pod okapem patří ke střeše (`eaves`).
- **Tvar nesmí být menší než kresba**, jinak pravidlo řekne „volno“ a postavu zakryje kus, který neustoupil: první podoba měla okap o 0,8 m níž, než je, a na severní hradbě zmizela postava i ve výchozím pohledu.
  U střech a brány to hlídá test nad každým trojúhelníkem (`isIn`).
- **Nic nebliká** (`CastleYield`): kus, který ustoupil, zůstane pryč aspoň `HOLD_S` 1 s a vrátí se, až když ho čára míjí o `CLEAR_M` 35 cm. Kdo se ptá na totéž pro svou věc na zdi (`render/castle-life/hiders.ts`), má vlastní paměť
  téže třídy, nikdy jen `givesWay`.
- Hrad má **20 míst** v shaderu (`CASTLE_FADE_SLOTS`), Kotvín dál 6. Počet je součást programu (`town-kit:<n>`), takže Kotvín se nezměnil.
  Kdyby jich bylo potřeba víc, přednost má to, co zakrývá samotnou postavu, a střecha nad ní (`hidesCharacter`).
- `castle-cut.test.ts` projde celý hrad (`WALKS` v `castle-testing.ts`: každou místnost, schody, celý ochoz i věž) a na každém kroku se podívá ze všech stran, z šesti náklonů a tří vzdáleností: nic nízkého nezmizelo, co zmizelo, stálo opravdu
  mezi kamerou a postavou, postavu je vidět a při chůzi ani otáčení nic nebliklo. Zvlášť měří po 2,5° natočení, že se postava neztratí celá na víc než dva kroky (`isLost`): střecha ji zakryje jen v pár stupních, zato podél celé hradby. Nová místnost nebo schody = nový řádek ve `WALKS`.
- Rám střechy musí začínat pod okapem: co je pod ním, zůstane viset.
- Zeď Kotvína je jeden kus i s cimbuřím. Hrad to dělí přes `BuildingFrame.rim`: plochy nad ochozem dostanou druhé id.
- Lucerna na zdi, která ustoupí, dál svítí, ale její záře zmizí s ní (`registerNightLight(…, isGone)`), jinak by nad nádvořím visela koule světla.
- Na laboratoř: `scene.getObjectByName('castle').userData.cut.count` = kolik kusů právě ustupuje.

## Kde se zdivo potkává

- **Zábradlí nevede přes průchod.** Kudy se z ochozu odbočuje dovnitř (hlavy obou schodišť, dveře knihovny, schody k věži), říká `WAYS_IN` v `castle-masonry.ts`; zábradlí tam končí sloupkem. `castle.test.ts` střílí mezi každými dvěma otevřenými
  buňkami paprsky v pěti výškách od 45 cm, takže najde i příčku zábradlí, nejen zeď.
- **Brána a hradba** (`toGate`): zeď končí rovně a věž brány je kulatá, proto zeď pokračuje 1,1 m do věže ve stejném profilu a její předprseň 1,75 m. Na konci ochozu jsou zavřené dubové dveře věže. Koutům mezi věžemi a domkem nad průjezdem dává zdivo
  `gateCheeks`, rohům paláce `palaceCorners`.
- **Most** (`bridge`): boční zdi sahají od brány až ke konci mostovky a pod ní dorovnávají šikmý okraj, na straně předhradí stojí pod mostovkou opěra do hloubky `ABUTMENT_M` 6,5 m pod nádvořím a před ní dvě řady ošlapaných desek (`apron`).
  **Desky leží na zemi, jaká tam je** (`landAt` + 4 cm), protože nohy jdou po zemi: stupně vyšší než země by postavě sahaly po kotníky. Kdo mění břeh příkopu, desek si nevšímá, jen ať u `z` 576 zůstane výš než patka opěry a ne výš než mostovka (30,7).
- Díry hledá `castle-seams.test.ts`: paprsky z kamer kolem celé procházky nesmějí nejdřív potkat rub zdiva.

## Místnosti

| Místnost | Čím je svá                                                                                                                                                              |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| předsíň  | křivé velké schody s během a mosaznými tyčkami (sedmý schod je o prst vyšší, `TRIP_STEP`), halapartny, z nichž jedna chybí, devět věšáků a dva pláště, trepky pro hosty |
| síň      | jeden stůl, devět židlí (devátá v čele pro někoho dvakrát většího), krb **se žhavými uhlíky bez plamenů**, prázdné tyče pro devět praporů a jeden nad krbem, sudy       |
| kuchyně  | hoří v ní vždy: kotlík, pec, měděné pánve, sušené bylinky, chléb na stole. Její komín jediný kouří                                                                      |
| komnata  | holá schválně (zařízená je až H2): postel z prken, prázdné police, svíčka                                                                                               |
| knihovna | knihy po celé západní stěně, žebřík, stůl s mapou; střed zůstává volný pro knihu služby                                                                                 |
| ubikace  | pět ustlaných postelí a šestá rozházená, kamna, dáma proti sobě samému                                                                                                  |

- Na čem se dá chodit, je volné, a co stojí, je zavřené: každý kus nábytku nad kolena leží přesně na svém obdélníku v `CASTLE_FURNITURE`. Hlídá to `castle.test.ts` tady i v map-gen.
- Co visí na zdi, píše se do té zdi (`CastleBuilder.on`), takže se s ní skryje. Vnitřní líc zdi patří do sítě místnosti.
- Obruč se svíčkami visí ze střechy, kterou nikdo nekreslí. Píše se přes `CastleBuilder.hang` do vlastní sítě a vidí ji jen ten, kdo je v té místnosti; z nádvoří by z ní byl černý kůl.
- Místnost se kreslí, jen když je postava do 15 m a přibližně v její výšce, nebo když střecha ustoupila.

## Světlo v místnostech

`bakeRoomLight` spočítá pro každý vrchol, kolik na něj dopadá světla z ohňů a z oken jeho místnosti (`townInside`), a program `town-kit:20:room` ho přičte. Nestojí v obraze nic, hoří i ve dne a je i na nízké kvalitě, která
žádná skutečná světla nemá. Lampa hradu je jeden řádek `b.lamp(místnost, x, y, z, síla)`: z něj je pečené světlo i skutečné světlo pro postavy. Větší plocha potřebuje dost vrcholů (`tiled`, `floorOf`), jinak se světlo nemá kam zapsat.
Stín pod nábytkem a u stěn je v podlaze také napřed.

V noci zvenku svítí okna síně a kuchyně, dvě dvojice luceren u dveří paláce, po jedné u paty obou schodišť na hradby a **jedno okno v západním štítu** (`GABLE_LIGHT`): to je světlo, které vidí Sedlo, každou noc a každý. Brána, komnata, knihovna i ubikace jsou tmavé. Lucernu nad mostem pověsí až první úkol.

## Skála

Výškové pole má vzorek po 4 metrech, takže osm metrů vysoký sráz je v něm jediná šikmá deska, a vedle otevřených buněk hradu je navíc vypnutý reliéf terénu (`rock-relief.ts` nesmí zvednout zem, po které se
chodí). Z desky byl natažený hnědý pruh. `castle-crag.ts` přes ni pokládá vlastní povrch: po hraně skály běží čára (`CRESTS`), každý její krok jde dolů, dokud země není zase rovná, a vystupuje v pilířích a blocích. Skála stojí
v klínu mezi zemí a svislicí nad její patou a bere si z něj vždy jen podíl (`broken().share`), nikdy se nic neořízne: oříznuté místo je zase rovná deska. V zálivech pata ustoupí (`BAY`), mezi sousedy jen pozvolna (`FOOT_TURN`),
jinak se trojúhelníky roztáhnou. Nahoře vede až k patě zdi. Šum kresby se bere vždy v rovině stěny, jinak ze zrna zbudou vodorovné pruhy. Barvu, pukliny i světlo ve stínu bere ze stejných funkcí jako hory kolem (`wRockPalette`, `wCrevice`, `shadeLiftGlsl`), u hladiny je mokrá.

- **Nikdy nesahá na buňku, kde se dá stát** (`castle-crag.test.ts` nad skutečnou mapou, po trojúhelnících), a výšku žádné průchozí buňky nemění. Bez kolizní mřížky se nekreslí.
- Že žádné tři metry srázu nejsou rovné, povrch se nikde netrhá a mezi hranou a zdí není díra, hlídá tentýž test.
- Asi 19 tisíc trojúhelníků, jedno volání, na každé kvalitě stejně. Na `low`, kde není zesvětlení stínu, si severní stěna bere víc oblohy (`LOW_SHADE`), jinak byla modročerná. Kdo posune hranu skály v `castle-rock.ts`, posune i `CRESTS`.

## Příkop

Voda je druh země `water` z mapy, ale hladinu neříká nejnižší břeh jako u řek: mezi srázem a svahem předhradí žádný společný není. Říká ji půdorys (`CASTLE.water`, 6,3 m pod nádvořím) a `world/moat.ts` ji zapíše do všech
mokrých buněk (`levelMoat`). `TerrainHeights.stillAt` pak řekne síti hladiny, že je to stojatá voda: neskloní se podle strmého břehu a čáru vody udělá skutečná výška země. Pod mostem teče dál, protože `coveredWater`
bere za mostovku i podlahu mapy, která má vodu po obou stranách.

## Zahrada

Stojí na slunci v předhradí mezi pramenem a prakem, 25 m od skály (dřív byla na dně příkopu). Dvanáct malých záhonů leží na svahu tak, jak leží země: prkna jsou všude jen 17 cm nad ní, takže se dá projít bez schodu. Zídka je rekvizita mapy
(`castle.ts` v map-gen), všechno pevné má řádek `garden_…` v `CASTLE_WARD_SOLIDS`, přes záhony se chodí.

## Vyhlídka

Čtvrtý díl severní hradby je terasa nad Bílou stužkou (`CASTLE_TERRACE`), ve výšce ochozu a otevřená do něj po celé šířce. Zábradlí má 92 cm, takže nikdy nemusí ustoupit. Zdivo i se vším, co na něm stojí, je jeden kus:
kdo se dívá zdola skrz něj, nevidí viset lavičku ve vzduchu. Terasu nese výběžek skály; zavírá pod ní louku, aby od podlahy k volné zemi zůstalo pět metrů.

## Zdálky a na nízké kvalitě

- Od 420 m se kreslí jen zdivo bez lišt, oken a hřebíků (stejné pořadí indexů jako pro stíny), předhradí a zahrada už od 75 m; místo květin zbude nízké listí v jejich barvě.
- `low` má tutéž geometrii i pečené světlo, jen bez textur.

## Schody na hradby

Z nádvoří se musí poznat na první pohled. Proto jsou k němu otevřené: světlé stupně, dubové zábradlí, slepé oblouky pod vyšším koncem a u paty lucerna na sloupku (`wallStairs`, `STAIR_LANTERNS`). S plnou zídkou z nich byl jen kvádr vedle brány.

## Schody kolem věže

Zkoušené ve skutečném klientovi klávesami, páčkou i ťukáním ([H1.md](../milestones/H1.md) §6): **drží**. Rampy mají 25°, kamera zůstává na své vzdálenosti a věž končí pod schody, po kterých se jde.

## Pravidla

- **Půdorys se nemění kvůli kresbě**, a když se změnit musí, tak v `castle.ts`, pak `pnpm map:generate` a `pnpm content:build`. `castle.test.ts` hlídá obojí směr: co je zavřené, je vidět, a co je otevřené, tím se projde.
- Nábytek nechává mezi kusy aspoň metr a nic nestojí u dveří. Co má blokovat, patří do půdorysu, ne jen do kresby.
- Nová věc na obyčejné desce nesmí být nová síť ani světlo: patří do zapisovače své místnosti. Strop je 15 000 trojúhelníků na místnost a 50 000 na hrad s předhradím.
- Kus, který může někoho zakrýt, musí projít přes `hides`, jinak neustoupí: se svým skutečným tvarem (`slope`, `openings`, `parts` nebo dodatečně `CastleBuilder.part`) a s tím, na čem stojí (`on`).
