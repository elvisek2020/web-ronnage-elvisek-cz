# Orientační HUD klienta (`apps/client/src/ui/nav`, M4.5)

> Nejde o herní modul simulace (`packages/sim`), ale o část klienta: kompas, minimapa, mapa zóny
> (klávesa `M`) s prozkoumanými místy a cedule při vstupu do pojmenované oblasti.
> Specifikace: [docs/milestones/M4.5.md](../milestones/M4.5.md) §7.2–7.5, napojení do aplikace
> popisuje [client-shell.md](client-shell.md), kontrakty [docs/CONTRACTS.md](../CONTRACTS.md).
>
> **M6.2:** po načtení scény zóny otevírá `M` malovaný atlas světa místo mapy zóny a minimapa
> ořezává jeho obraz (mapa zóny níže zůstává pro zónu bez scény); minimapa ukazuje cestovní kameny,
> cedule neopakuje stejný kraj a mlha se převádí z 32 × 32 na 128 × 128. Popis:
> [client-world-map.md](client-world-map.md), cestování [client-travel.md](client-travel.md).
>
> **M4.15:** dlouhé cesty ([ADR 0048](../adr/0048-long-walks.md)): cíl cesty na minimapě, mapě, atlasu
> a kompasu. Špendlík (M4.5) zrušil M4.18.
>
> **M4.17** ([ADR 0061](../adr/0061-maps-for-looking.md)): mapa je na dívání. Kliknutí na minimapu otevře atlas, do mapy chodí jen
> super režim a známý kámen odkryje celý svůj kraj.

## Účel

Hráč má vědět, kde je, kam se dívá a kam jít. Všechno se kreslí jen z dat, která klient už má:
scéna zóny zapečená do buildu (`virtual:ronnage-zone-scenes`: povrch, rekvizity), průvodce světem
`__WORLD_GUIDE__` (pojmenované oblasti s doporučenými úrovněmi, pásma obtížnosti) a entity ze
stavu `state.players` / `state.mobs`. Tečky na minimapě a mapě jsou proto jen to, co hráč vidí
i ve 3D (AOI), nic neprozradí. Server o orientačním HUD neví, protokol ani databáze se ho
netýkají. Na server odchází jen cesta kamenem a u správců přesun ke kameni a v super režimu `move_to` z mapy (stejnou
cestou jako kliknutí na zem).

## Rozhraní (fasáda)

`ui/nav/index.ts` (kontrakt návrháře, neměnit bez integrátora): `createNavHud(options) → NavHud`.
Aplikace (`app.ts`, W4) vytvoří jeden HUD na návštěvu světa a dodá:

| Vstup         | Význam                                                                                                                                  |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `source`      | `NavSource`: vlastní poloha a natočení, úroveň, směr kamery (`cameraBearing`, po směru hodin od severu), viditelné entity, vybraný cíl  |
| `settings`    | úložiště nastavení: `interface.showCompass`, `showMinimap`, `minimapRotate`, `minimapZoom` (HUD zapisuje přiblížení a otáčení minimapy) |
| `overlays`    | hostitel překryvů: mapa zóny je překryv `fullscreen` (Esc, fokus a `inert` řeší hostitel)                                               |
| `guide`       | `bakedWorldGuide()`, bez průvodce není cedule, značka městečka ani popisky oblastí                                                      |
| `moveTo`      | kliknutí na zem v atlasu a mapě zóny, jen s právem `walk` (M4.17): aplikace pošle `move_to` jako při kliknutí na zem                    |
| `openMap`     | (M4.17) kliknutí na minimapu: aplikace otevře mapu stejně jako klávesou `M` (všimne si toho i průvodce)                                 |
| `onJump`      | (M4.17) kliknutí na kámen v atlasu s právem `jump` (gm, admin)                                                                          |
| `storage`     | `localStorage` (nebo null = jen paměť) pro prozkoumaná místa                                                                            |
| `characterId` | klíč úložiště (mlha je pro každou postavu a zónu zvlášť)                                                                                |

Metody: `setZone(zone, scene)` (po `welcome` a znovu po načtení scény; stejná zóna podruhé nic
neresetuje, takže se cedule neopakuje), `toggleMap()`, `mapOpen`, `zoomMinimap(±1)`,
`setActive(false)` (pozastaví překreslování, schová ceduli, uloží mlhu; otevřená mapa se kreslí
dál), `destroy()` (zavře mapu, zastaví smyčku, odhlásí odběr nastavení, uloží mlhu), `setMapRights(práva)` (M4.17, platí hned
i v otevřené mapě; výchozí `NO_MAP_RIGHTS`), `setDiscoveries(kameny, místa, fresh?)` (`fresh` = právě objevený kámen, kraj se
v mapě odkryje plynule).

## Soubory

| Soubor                                                                                                                  | Obsah                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`                                                                                                              | rozhraní fasády (finální) a `createNavHud`: smyčka `requestAnimationFrame`, propojení modelů a pohledů, nastavení, překryv mapy (čisté moduly tento soubor nikdy neimportují, žádný cyklus) |
| `nav-model.ts`                                                                                                          | bez DOM: zóna a její průvodce, sledování oblasti, mlha (načtení, odkrývání, ukládání nejvýš po 5 s)                                                                                         |
| `geometry.ts`                                                                                                           | úhly, směr k bodu, projekce mapy s otočením a její inverze, kruhový výřez, přichycení k okraji                                                                                              |
| `compass-model.ts`                                                                                                      | pás kompasu: okno 180°, dílky po 15°, 8 světových stran, značky (cíl, městečko, úkol) s přichycením k okraji a vzdáleností                                                                  |
| `raster-spec.ts`                                                                                                        | popis obrázku celé zóny (2 px na metr) jako seznam kreslicích operací: povrch po řádcích, stromy a velké kameny, stavby                                                                     |
| `marks.ts`                                                                                                              | tečky entit (tvar a barva podle obtížnosti), značky v kruhové minimapě, kroky přiblížení; malá tečka vlastního společníka (`setCompanion`, D2)                                              |
| `fog.ts`                                                                                                                | mlha v1: bitová mapa buněk 8 m, odkrytí v okruhu 40 m, uložení `{"c","r","b"}` (base64)                                                                                                     |
| `nav-storage.ts`                                                                                                        | klíče úložiště, úklid starých špendlíků (`dropMapPins`), přístup k úložišti, který nikdy nevyhodí výjimku                                                                                   |
| `area-tracker.ts`                                                                                                       | `AreaTracker` (potvrzení změny oblasti po 600 ms, první poloha hned), druhý řádek cedule (úrovně / bezpečné místo)                                                                          |
| `palette.ts`                                                                                                            | barvy mapy (jen vzhled)                                                                                                                                                                     |
| `compass-view.ts`, `minimap-view.ts`, `zone-map-view.ts`, `area-banner-view.ts`, `draw.ts`, `raster.ts`, `nav-icons.ts` | tenké DOM a canvas lepidlo bez logiky (netestuje se, Vitest běží v Node)                                                                                                                    |
| `../styles/nav.css`                                                                                                     | styly všech částí včetně varianty překryvu `fullscreen`                                                                                                                                     |

Čisté moduly mají testy vedle sebe (`*.test.ts`): kompas, projekce a inverze, popis rastru,
mlha (kódování, odkrývání, nesouhlas velikosti), sledování oblasti (zpoždění, první
poloha, město / žádná oblast), tečky a přiblížení, model HUD s falešným úložištěm.

## Chování

- **Časování:** jedna smyčka `requestAnimationFrame`, běží jen při `active` nebo otevřené mapě.
  Takt HUD je 100 ms (10 Hz): sledování oblasti a cedule, odkrytí mlhy, popisek oblasti, značky
  kompasu, překreslení minimapy i mapy. Mezi takty se při otáčení kamery (změna o víc než 0,5°)
  posune jen pás kompasu a v režimu otáčení minimapa (nejvýš ~30 Hz), aby otáčení nesekalo.
- **Kompas:** pás nahoře uprostřed, okno 180° kolem směru kamery, popisky `ui.nav.dir_*`
  (sever zvýrazněný). Značky: cíl (jen když je ve stavu a žije), městečko (střed první oblasti
  `town`, uvnitř městečka se neukazuje); mimo okno se přichytí k okraji se šipkou.
  Vzdálenost pod značkou (od 3 m); když se dvě značky překrývají, vzdálenost má jen důležitější
  (cíl > cíl cesty > úkol > kámen > městečko). Cíl cesty (M4.15, žlutý praporek, titulek
  `ui.route.marker`) se ukazuje jen dál než 40 m (`COMPASS_ROUTE_MIN_M`), blíž je vidět na zemi.
- **Minimapa:** kulatá, 180 px, ostrá i na HiDPI (DPR max. 2). Od M4.11 (ADR 0043) sedí přímo
  v pravém horním rohu (`styles/nav.css` `top: 8px; right: 8px`, bronzový lem); tlačítko nabídky
  se přesunulo vlevo nahoru. Jméno oblasti a tlačítka přiblížení a otáčení jsou na bronzovém
  podstavci `.nav-minimap__plinth` zasunutém 22 px pod kruh (prvek vytváří `minimap-view.ts`,
  vzhled `styles/nav.css`).
  Obrázek zóny se vytvoří jednou na scénu (bez scény jednobarevná plocha velikosti zóny). Poloměr
  24/40/60/72 m podle `interface.minimapZoom` (víc by AOI stejně nenaplnila). Otáčení s kamerou (nahoře je směr pohledu, na okraji „S“)
  nebo sever nahoře. Tečky: hráči modré kosočtverce, boti serveru (M4.19) menší šedozelené pod nimi, tvorové kruhy v barvě obtížnosti
  (`conBand`), útočící bez varování trojúhelníky, mrtví průhlední, cíl s kroužkem; městečko
  se mimo kruh přichytí k okraji, cíl cesty (M4.15, zlatý praporek) také a s ním
  vzdálenost (`ui.route.distance`); vlastní šipka ve středu. Pod mapou název oblasti
  (nebo zóny) a tlačítka −, otáčení, +. Lidé (M6) mají v kruhu tmavý kotouč s kresbou své role
  (`role-icons.ts`: jiný tvar pro každou roli), mimo kruh se nekreslí; kotouče uhnou šipce, kameni a sobě
  navzájem (`spreadPeople`). Kdo chodí (M6.5), je tam, kde právě je (`setWalkers`). Levé kliknutí do kruhu otevře mapu světa s postavou
  uprostřed (M4.17, dřív tam postava došla), pravé nic.
- **Mapa zóny (`M`):** překryv přes celou obrazovku s obrázkem zóny, mlhou neprozkoumaných míst
  (měkké okraje), popisky oblastí (divoké oblasti s doporučenou úrovní, památky menší pod svým
  obdélníkem, úzké pásy svisle), městečkem, tečkami a šipkou, legendou (včetně pěti
  barev obtížnosti) a tlačítkem Zavřít mapu (tlačítko na zapomenutí
  prozkoumaných míst zrušilo M4.14, uložená mlha zůstává). Jako atlas: levé kliknutí
  něco dělá jen v super režimu (`setWalk`, M4.17), pravé nic, ani nabídku prohlížeče (M4.18).
- **Klávesa mapy zavírá i otevírá (M4.14):** otevřená mapa je překryv, takže `App.inWorld` je
  `false` a `WorldKeys` dřív stisk zahodily. Stav směrování má proto vlastní `mapOpen`
  (`App.mapOpen`), který se testuje před `enabled`: s otevřenou mapou projde jen akce `map`, i když
  má fokus výřez mapy, tlačítko nebo vypadlo spojení. Klávesy výřezu (`+ = - Home`, šipky) mají
  přednost jen tehdy, když nejsou přiřazené mapě (`WorldAtlasOptions.isMapKey`). Tlačítko
  „Zavřít mapu (M)“ jmenuje aktuální klávesu (`ui.nav.map_close_key`, `setMapKey` při každém otevření;
  bez klávesy jen „Zavřít mapu“).
- **Špendlík zrušil M4.18:** pravé tlačítko na mapách nic nedělá a záznamy `ronnage.mappin.v1.*` maže klient při startu (`dropMapPins`).
- **Mlha v1:** jen pohodlí v prohlížeči (celá mapa je v buildu, nic neskrývá), buňky 8 m, odkrytí
  40 m kolem postavy každý takt, `ronnage.mapfog.v1.<characterId>.<zoneId>`, ukládá se nejvýš
  po 5 s, při změně zóny, pozastavení a odchodu. Jiná velikost mřížky nebo poškozená data =
  prázdná mlha. Selže-li zápis, HUD dál pokračuje jen v paměti (hráč nic nevidí). Minimapa mlhu
  nepoužívá.
- **Kraje známých kamenů (M4.17, `known-regions.ts`):** mapy nekreslí uloženou mlhu (`NavModel.fog`, jen vlastní kroky), ale
  `NavModel.shownFog` = vlastní kroky + všechny buňky krajů (biomů ze scény), ve kterých stojí známý kámen. Od začátku je to jen kraj, kde se začíná (první kámen s `known_by_default`);
  kraj kamene, který postavu jen někdo naučil (`taught`, dnes Kotvín), se namaluje, až tam postava byla. Je to vždy nová
  mřížka a **nikdy se neukládá**: server si pamatuje kameny, takže odkryté kraje jsou stejné na každém zařízení. Čte ji atlas, mapa zóny,
  názvy, lidé i podíl „prozkoumáno“ (co vidí každý od začátku a nikdo tam nešel, `ShownFog.given`, se do něj nepočítá: nová postava má 0 %). `shownVersion` roste s kroky i s objevem. Tři krajní řady buněk kraje jsou odkryté
  z 35, 70 a 100 % (`paper`), ne však u okraje mapy, u dalšího známého kraje a tam, kudy postava prošla.
- **Cedule oblasti:** při potvrzeném vstupu do oblasti (ne do „žádné oblasti“) název písmem
  titulků a pod ním „Doporučená úroveň 1–2“, „Doporučená úroveň 5“ nebo „Bezpečné místo“
  (městečko), 3,5 s a 300 ms prolnutí (s `prefers-reduced-motion` bez animace), `role=status`
  a `aria-live=polite`. První poloha po vstupu do světa se ohlásí hned.

## Cíl cesty (M4.15)

- `route-target.ts` (`RouteTarget`, čisté, testované) drží v aplikaci jediný stav „kam postava jde“. Čtou
  ho značka na zemi, minimapa, mapa, atlas a kompas (`NavSource.destination()`).
- Cíl nastaví `path` odpovídající poslednímu `move_to`: `route` (dlouhá cesta), jinak poslední bod.
  Do odpovědi platí cíl předchozí cesty a odmítnuté kliknutí ho nechá být. `retimed` a `extended`
  téže cesty ho drží, `route_ended` ho přesune na konec rozdělaného úseku a ukáže oznámení
  (`notice.route.*`).
- Zmizí příchodem (server stojí a předtím šel, nebo stojí do 0,6 m od cíle), zastavením, klávesami,
  sesíláním, smrtí a novým roomem. **Útok, sebrání kořisti a cesta přes kámen** ho samy nemažou: server je
  může odmítnout nebo kořist sebere za chůze a postava jde dál. Cíl zmizí, až když cestu ukončí server,
  tedy když postava stojí nebo přijde cesta s jiným `seq` (přiblížení k mobovi nebo kořisti, která sama
  cílem není). Totéž platí pro značku na zemi.
- `NavHud.setVeiled(true|false)`: skok na jiné místo pod clonou ([client-render-world.md](client-render-world.md)).
  Pruh staré oblasti hned zmizí, minimapa hned ukáže nové místo i jeho název a pruh nové oblasti přijde,
  až když clona zmizí. Bez známé polohy (obnova spojení) si minimapa nechá poslední obrázek.
- `NavHud.showMapNotice(text)`: odpověď na kliknutí do otevřené mapy (odmítnutí, konec cesty, „Nejdřív
  vstaň“). Otevřená mapa totiž zakrývá oznámení HUD.
- Smrt vlastní postavy otevřenou mapu zavře (`App.closeMapOnDeath`), jinak by zakryla panel oživení. Hráč
  si ji může hned zase otevřít.

## Úkoly na mapách (M6.1)

`NavHudOptions.quests` (`QuestStore`) stačí předat, zbytek si navigace vezme sama po změně úložiště a při každém
překreslení (10 Hz, stejně jako tracker, takže obojí ukazuje stejné metry). Čisté pohledy jsou v `quest-map.ts`, kreslení na plátno v `quest-draw.ts`.

- **Kam mapy ukazují** (`questGoals`): berou řádky trackeru ve stejném pořadí (`QuestStore.leads()`: sledované úkoly, bez nich další
  krok příběhu, i teprve nabízený) a ukazují na **první, u kterého postava ještě nestojí** (`isHere`, do 3 m nebo uvnitř
  oblasti). Stojí-li u všech, značka zmizí. Vzdálenost úkolu zaokrouhluje jen `shownMetres` a slovy ji říká jen
  `distanceText` (tracker, okna, atlas, kompas i minimapa).
- **Minimapa:** značka úkolu nahradí u člověka kresbu role, jen „později“ (`soon`) ne: tam zůstane řemeslo. Cíl sedí na okraji
  s metry (s vlajkou cesty jen bez nich), jeho oblast je zlatá plocha s čárkovaným okrajem. Značky úkolů leží nad tečkami tvorů.
  Do 22 px se kreslí štíhlý list se stopkou (`SMALL_MARK_PX`), lipový by vypadal jako srdce.
- **Kompas:** značka `quest`, priorita cíl > cíl cesty > **úkol** > kámen > městečko. Metry jsou
  k okraji oblasti.
- **Vzácný lov (M4.18):** revír každého běžícího lovu je na minimapě i v atlasu, i když ho hráč nesleduje (`huntPlaces`, `minimapAreas`; bez
  čísla). Jakmile server ohlásí tvora (`rare_sighting`), je na minimapě, v atlasu i na kompasu **hvězda v tmavém kotouči** (tvar značky `rare`,
  `RARE_COLOR`), mimo kruh minimapy na okraji s metry, a míří na ni tracker i kompas (`QuestTarget.rare`). Tvor na dohled má hvězdu tam,
  kde ho klient kreslí (`QuestLogStoreOptions.creatureAt`), jinak na posledním hlášeném místě (nejvýš 5 s staré).
- **Název místa** pod minimapou se vejde celý: od 21 znaků o stupeň menší (`nav-minimap__area--long`), štítek je široký jako kruh.
- **Atlas:** viz [client-world-map.md](client-world-map.md). `NavHud.showOnMap(target)` ho otevře na daném místě,
  `NavHud.atlasThumbnail()` vrátí malý obrázek mapy pro okno „Úkoly“ (JPEG, nejvýš 1024 px, URL `blob:`).
- **Cedule oblasti:** s volbou `announceArea` ji navigace jen předá frontě okamžiků HUD.

## Krok události (R2.3)

`NavHud.setEvents(místa)` dostává funkce `event-chains` z `eventPlacesOf` (`event-places.ts`): místo kroku a ohně, které ještě hoří. Nic, když krok skončil nebo postava nemá úroveň řetězu.

- **Minimapa:** žhavá plocha místa, znak plamene v tmavém kruhu (za okrajem na obrubě s metry), ohně jen uvnitř kruhu. **Kompas:** plamen (`event`) s metry k okraji plochy.
  **Atlas:** plocha a znak, od 1,2 px na metr místo něj jednotlivé ohně, název pod ukazatelem a položka legendy, která je vidět, jen když se něco děje.
- Leží-li na obrubě hned vedle cíle úkolu, metry má jen cíl. Je-li plamen uvnitř kruhu a cíl na obrubě hned za ním, číslo cíle se nekreslí: stálo by pod plamenem a četlo by se jako
  cesta k ohni (řekne ho kompas i sledovaný úkol).
- Kdo stojí uvnitř, znak ani kompas nevidí. Když tam vede cíl sledované zakázky, ukazuje jen ona (`leadsToEvent`).
- **Cíl `event` v zakázce** ukazuje na krok, který právě běží, jinak na první: `withEvents` (`quests/quest-target.ts`) dá nápovědám živé souřadnice jako lidem na cestách, takže se to
  týká sledovaných úkolů, kompasu i map naráz. Cíl s vlastním `step` svoje místo nemění.

## Příliv (P1)

- `NavHud.setTide({text, hint} | null)`: řádek pod jménem oblasti v podstavci minimapy, slova a čas dodává funkce `tide`. Je vidět jen v biomu `tide_flats` (`NavModel.biomeAt`) a ještě 3 s po odchodu. Podrobnosti
  a výšky [client-tide.md](client-tide.md#řádek-pod-minimapou).
- `NavHud.setFind(místo | null)`: mušle nad dnešním nálezem ([client-finds.md](client-finds.md)). Atlas ji ukazuje vždy, kompas (`find`) a minimapa jen do 520 m.
- `setPortals`: loď je oblouk s `boatTo`. Atlas ji kreslí jako loď a tečkovanou cestu s vlastní položkou legendy, minimapa ani kompas ne. Atlas i minimapa malují zemi **při odlivu**
  ([client-world-map.md](client-world-map.md#příliv-a-loď-p1)).

## Pan domácí (P3)

`setEvents(místa, zdroj)` slučuje víc zdrojů: krok řetězu má přednost, pak místa funkce `lights`. Pan domácí má značku jen s běžící zakázkou a dokud je podle hodin moře doma ([client-shoals.md](client-shoals.md)).

## Texty (i18n)

Blok `ui.nav` v `content/i18n/cs.yaml` (kompas, minimapa, mapa, cedule), cíl cesty `ui.route`,
nápověda mapy `ui.atlas.hint` a v super režimu `ui.atlas.walk.hint` (společné s atlasem). Legenda mapy si půjčuje
`ui.target.con.*` a `ui.target.aggressive` (blok W4). `ui.nav.marker_target` zatím nevyužívá
nic: `NavEntity` nenese jméno cíle (titulek značky by byl bez jména).

## Omezení a další kroky

- Jen atlas gm a admina ukazuje všechny postavy zóny ([client-world-map.md](client-world-map.md), „Všechny postavy“), minimapa nikdy.
- Tečky jsou jen entity v AOI (3 × 3 buňky po 32 m), minimapa s poloměrem 72 m proto na okraji
  nemusí ukázat všechno, co by se do kruhu vešlo.
- Vlastní kroky jsou jen v prohlížeči (v1); jiný prohlížeč ukáže jen kraje známých kamenů.
- Bez zvuku cedule (zvuk mimo rozsah M4.5).
