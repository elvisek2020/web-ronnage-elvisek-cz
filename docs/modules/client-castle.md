# Hrad Strážov v klientovi (`apps/client/src/render/town/castle-*`, H1)

> Jen kresba. Kde se dá stát, říká mřížka mapy, a jak vysoko, říká `map.floors` ([ADR 0102](../adr/0102-floors-over-the-land.md)). Milník a rozdělení práce: [H1.md](../milestones/H1.md), mapa: [maps.md](../maps.md) „Hrad Strážov“.

## Soubory

| Soubor (`render/town/`)         | Co v něm je                                                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared/src/castle.ts` | **půdorys**: podlahy, místnosti, zdivo, nábytek (`CASTLE_FURNITURE`), příkop, předhradí, cesta. Čte ho generátor mapy i klient        |
| `castle-builder.ts`             | čím se píše: `CastleBuilder` (kusy, které ustoupí, a co na nich visí), zeď s dveřmi a okny, cimbuří, střecha, křivé schody `treadsOf` |
| `castle-masonry.ts`             | hradby s branou, bašty, schody, věž, most, palác, ubikace, co stojí podél zdí nádvoří. `buildCastle` vrací kusy, místnosti a lampy    |
| `castle-ward.ts`                | předhradí (stáje, kovárna, holubník, pramen, chlebový prak) a zahrada v příkopu                                                       |
| `castle-pieces.ts`              | nábytek: stoly, židle, postele, knihovny, krby, pochodně, sudy … každý ve vlastní soustavě, čelem k +z                                |
| `castle-rooms.ts`               | co kde v šesti místnostech stojí a visí                                                                                               |
| `castle-light.ts`               | světlo ohňů a oken spočítané do vrcholů                                                                                               |
| `castle-hooks.ts`               | `CASTLE_HOOKS`: body, na které `render/castle-life` věší to, co se mění s úkoly                                                       |
| `castle-sign.ts`                | znak devíti světel a barvy hradu. **Nikdy kotva Kotvína**, brána si znak a barvy bere přes `KitContext.arms`                          |
| `castle-cut.ts`                 | co ustoupí, aby byla vidět postava (`CastleCut`, `givesWay`, `hidesCharacter`, `cutOf`)                                               |
| `castle-layer.ts`               | sítě ve scéně: hrad, předhradí, vlajky a šest místností, kouř z kuchyně. Bez `map.floors` nic nepostaví                               |
| `castle.test.ts`                | zdivo a nábytek proti buňkám, podlaha až do rohů, výhled na postavu z 90 stran na 32 místech a ze tří vzdáleností, trojúhelníky       |

Scéna dává vrstvě `TownContext` a výšku země bez podlah (`world-scene.ts`, řádek `createCastle`). Textury kamene si hrad půjčuje od Kotvína přes `TownContext.layers`.

## Dvě výšky

- `WorldScene.heightAt` (a `WorldView.heightAt`): země **s podlahami**. Nohy, kořist, značky, kruhy, světlo slunce, klik.
- `WorldScene.landAt`: země **bez nich**, jen pro kameru (`CameraRig.setGround`). S podlahami by kamera brala hradbu za kopec a přitáhla by se postavě za záda.

Klik na hradbu trefí hradbu, protože paprsek pochoduje po `heightAt`. Kdo přidá něco, co kreslí na zem, nemusí o hradu vědět.

## Co ustoupí

Každý kus zdiva má vlastní id a hranol, který zakrývá. Druhy:

| `kind`   | Kdy ustoupí                                                                                                              | Co z něj zůstane                            |
| -------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| `mass`   | stojí mezi kamerou a postavou, a postava na něm nestojí                                                                  | vše **pod jejíma nohama** (aspoň po kolena) |
| `gate`   | totéž, i když pod ní postava prochází                                                                                    | po kolena                                   |
| `wall`   | totéž, a v místnosti navíc, když zakrývá její podlahu                                                                    | po kolena, zdola z nádvoří nic              |
| `roof`   | totéž, a vždy, když je postava uvnitř                                                                                    | nic                                         |
| `floor`  | podlaha horní místnosti nad někým v přízemí                                                                              | nic                                         |
| `things` | nábytek horní místnosti, za kterým někdo stojí jinde                                                                     | nic                                         |
| `rim`    | zábradlí, cimbuří, zídky schodů a věžičky; pod vlastníma nohama jen tehdy, když pohled opravdu vede skrz ně, ne nad nimi | nic                                         |

- Hrad má **14 míst** v shaderu (`CASTLE_FADE_SLOTS`), Kotvín dál 6. Počet je součást programu (`town-kit:<n>`), takže Kotvín se nezměnil.
- Když je kamera daleko a nízko, chtělo by ustoupit víc kusů, než je míst. Přednost má to, co zakrývá samotnou postavu, a střecha nad ní (`hidesCharacter`); kus, který jen otevíral podlahu místnosti, jí své místo pustí.
- Stojí-li postava na nádvoří a kamera visí v paláci, ustoupí i zdi hned vedle objektivu.
- Rám střechy musí začínat pod okapem: co je pod ním, zůstane viset.
- Zeď Kotvína je jeden kus i s cimbuřím. Hrad to dělí přes `BuildingFrame.rim`: plochy nad ochozem dostanou druhé id.
- Lucerna na zdi, která ustoupí, dál svítí, ale její záře zmizí s ní (`registerNightLight(…, isGone)`), jinak by nad nádvořím visela koule světla.
- Na laboratoř: `scene.getObjectByName('castle').userData.cut.count` = kolik kusů právě ustupuje.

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

`bakeRoomLight` spočítá pro každý vrchol, kolik na něj dopadá světla z ohňů a z oken jeho místnosti (`townInside`), a program `town-kit:14:room` ho přičte. Nestojí v obraze nic, hoří i ve dne a je i na nízké kvalitě, která
žádná skutečná světla nemá. Lampa hradu je jeden řádek `b.lamp(místnost, x, y, z, síla)`: z něj je pečené světlo i skutečné světlo pro postavy. Větší plocha potřebuje dost vrcholů (`tiled`, `floorOf`), jinak se světlo nemá kam zapsat.
Stín pod nábytkem a u stěn je v podlaze také napřed.

V noci zvenku svítí okna síně a kuchyně, dvě dvojice luceren u dveří paláce, po jedné u paty obou schodišť na hradby a **jedno okno v západním štítu** (`GABLE_LIGHT`): to je světlo, které vidí Sedlo, každou noc a každý. Brána, komnata, knihovna i ubikace jsou tmavé. Lucernu nad mostem pověsí až první úkol.

## Zdálky a na nízké kvalitě

- Od 420 m se kreslí jen zdivo bez lišt, oken a hřebíků (stejné pořadí indexů jako pro stíny), předhradí a zahrada už od 75 m; místo květin zbude jeden barevný list na záhon.
- `low` má tutéž geometrii i pečené světlo, jen bez textur.

## Schody na hradby

Z nádvoří se musí poznat na první pohled. Proto jsou k němu otevřené: světlé stupně, dubové zábradlí, slepé oblouky pod vyšším koncem a u paty lucerna na sloupku (`wallStairs`, `STAIR_LANTERNS`). S plnou zídkou z nich byl jen kvádr vedle brány.

## Schody kolem věže

Zkoušené ve skutečném klientovi klávesami, páčkou i ťukáním ([H1.md](../milestones/H1.md) §6): **drží**. Rampy mají 25°, kamera zůstává na své vzdálenosti a věž končí pod schody, po kterých se jde.

## Pravidla

- **Půdorys se nemění kvůli kresbě**, a když se změnit musí, tak v `castle.ts`, pak `pnpm map:generate` a `pnpm content:build`. `castle.test.ts` hlídá obojí směr: co je zavřené, je vidět, a co je otevřené, tím se projde.
- Nábytek nechává mezi kusy aspoň metr a nic nestojí u dveří. Co má blokovat, patří do půdorysu, ne jen do kresby.
- Nová věc na obyčejné desce nesmí být nová síť ani světlo: patří do zapisovače své místnosti. Strop je 15 000 trojúhelníků na místnost a 50 000 na hrad s předhradím.
- Kus, který může někoho zakrýt, musí projít přes `hides`, jinak neustoupí.
