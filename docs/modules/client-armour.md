# Viditelná výbava (`apps/client`, M6.5)

> Nejde o herní modul simulace, ale o kreslení: postava má na sobě to, co má v batohu nasazené. Soubory staví
> [docs/assets.md](../assets.md#viditelná-výbava-m65), postavu skládá `CharacterFigure`
> ([client-render-world.md](client-render-world.md)). Rozhodnutí: [ADR 0084](../adr/0084-visible-armour.md). Hotové je všechno: kreslení, obsah (`look`, `visual`,
> `wardrobe.yaml`), stav na drátě, okno Postava, lobby a skrytí přilby.

## Od předmětu k modelu

```text
nasazené předměty + třída ─► pieces.ts ─► piece-store.ts ─► worn-parts.ts ─► dress.ts ─► dressed-character.ts
      (id, rodina)          pět kusů     hotová geometrie   vlasy, vousy,    jedna        kostra, materiál,
                                         pro jedno tělo     nohy pod róbou   geometrie    věci v rukou, klipy
```

| Soubor (`render/figures/wardrobe/`) | Co dělá                                                                                                    |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `pieces.ts`                         | čistá funkce `piecesOf(wardrobe, třída, předměty)`: který soubor kreslí který slot                         |
| `piece-store.ts`                    | převede sadu jednou na hotové geometrie, drží je pro všechny; `pieceStoreOf(registry)`                     |
| `piece.ts`                          | typ hotového kusu a jeho pravidel pro sousedy                                                              |
| `both-bodies.ts`                    | tvar těla z cíle morfování, světlo štíhlého těla, vynechání trojúhelníků druhého těla (`omit`)             |
| `mirror.ts`                         | pravá půlka z levé                                                                                         |
| `cover.ts`                          | nohavice a boty pod dlouhou róbou                                                                          |
| `worn-parts.ts`                     | načte kusy a uplatní pravidla `extras` na sousedy                                                          |
| `dress-space.ts`                    | jak se ukládá poloha bodu v klidové póze (`DRESS_BIND`)                                                    |
| `body-rig.ts`                       | kostra těla bez sítí, klidová póza a jedny inverzní matice pro všechny části                               |
| `head-atlas.ts`                     | obličeje, oči a vlasy obou těl na jedné textuře (canvas 2048 × 1024 px), jejich reliéf na druhé, poloviční |
| `head-surface.ts`                   | jak hlava odpovídá na světlo: reliéf, pleť, matný lesk vlasů, oči; mimo svět i tkanina látky               |
| `eyes.ts`, `eye-joints.ts`          | oči na kloubech a víčka; hýbe jimi jen lobby a okno Postava                                                |
| `head-fade.ts`                      | kde vlas přechází v kůži (alfa barvy vlasů ze souboru)                                                     |
| `dress.ts`                          | `joinDress`: všechny části jedné postavy v jedné geometrii, 28 bajtů na vrchol                             |
| `dress-cache.ts`                    | hotové geometrie sdílené a počítané, fronta spojování; `dressCacheOf(registry)`                            |
| `person-material.ts`                | jeden Lambert se dvěma texturami, barva kůže, vlasů a látky v uniformách                                   |
| `dressed-body.ts`                   | kostra a síť oblečené postavy, klíč tvaru `dressKey`                                                       |
| `dressed-character.ts`              | celá postava: síť, věci v rukou, stíny, klipy                                                              |
| `armour-material.ts`                | lesk, odraz oblohy a záře z alfy atlasu (zbroje i zbraně)                                                  |
| `breath.ts`                         | dýchání linek na postavě s celou sadou (R2.4), čistý výpočet jasu                                          |
| `gear-skin.ts`                      | model zbraně s atlasem ze svého úchytu a lineárními barvami                                                |
| `frame-queue.ts`                    | jedna úloha za snímek, pod načítací obrazovkou všechny naráz                                               |
| `shipped-fixture.ts`                | jen pro testy: skutečné soubory z `public/` a obsah z `content/dist`                                       |

Obsah: předmět nese rodinu (`look` u 68 kusů pěti slotů) nebo vlastní model (`visual` u 43 věcí do rukou),
`content/visuals/wardrobe.yaml` (`visuals.wardrobe`, nepovinná část, schéma `packages/content-schema/src/wardrobe.ts`) říká, který soubor a atlas
rodinu kreslí na které třídě, a barvy pro `low`. Nový kus staré rodiny = jen `look`; nová rodina = sada z `tools/wardrobe`, záznam ve `wardrobe.yaml`.

O patro výš leží společné díly s postavou bez kusů (`assembleCharacter`): `character-gear.ts` (úchyty, atlas, závěs), `character-clips.ts`
a `assembled-character.ts` (typy).

## Co postava nosí a kdo to říká

`PlayerSnapshot.worn` je text o pěti jménech předmětů (`guild_helm,guild_armor,,,`, `encodeWorn` a `decodeWorn` v `packages/protocol/src/worn.ts`).
`PlayerFigures.upsert` ho porovnává jako zbraň a předá ho `piecesOfWorn`:

- **`undefined` = nikdo neřekl, co má na sobě:** oblečení své třídy (`outfits`) jako před M6.5, se skutečnými zbraněmi v rukou. Vypadá celá a o zbroji
  netvrdí nic. Prosté oblečení by tvrdilo, že nic nenosí, proto se tu nepoužije.
- **`''` = nemá nic:** rodina `plain` a celý účes.
- Předmět, který build nezná, se kreslí jako `plain` (i na hlavě); předmět v cizím slotu neplatí.

**Kdo to říká.** Na serveru jediná funkce `worn` (`apps/server/src/features/worn/zone-worn.ts`): při vstupu a po každé změně výbavy přepíše text z inventáře
simulace, ještě před prvním odesláním stavu. Nikdo tedy postavu neuvidí svlečenou, než si klient přečte batoh. Seznam postav nese totéž v `gear`
(`GET /api/characters`); postava, která ve světě ještě nebyla, v něm má startovní výbavu, jakou při vstupu dostane.

**První snímek:** `preloadFirstEntry(settings, character)` a `prefetchWorldWhenIdle(settings, character)` načtou i vlastní postavu (`trackOwnFigure`) týmž
kódem, kterým ji pak staví svět, takže po `self` už nic nestahuje. Obojí i lobby bere postavu z `ownCharacterOf` (`render/figures/own-character.ts`), bez `gear` se načte oblečení třídy.
Přednačtení v lobby patří postavě, která právě stojí na plošině (`onShown`), ne první v seznamu.
Skupina `wear` nesmí do žádné fronty na pozadí (`prefetchQuietly`), stáhla by oblečení všech (8,1 MB).

**`low`:** žádné modely ani zbraně. Procedurální postava má trup z 85 % v barvě látky rodiny na hrudi (`low.cloth`, zbytek barva třídy, míchá se
v sRGB; s menším podílem modrá zbroj oranžového strážce zfialoví), ramena `low.trim`, a kdo má něco na hlavě, čepičku `low.head`.
Prosté oblečení `cloth` a `trim` nemá: drží barvu třídy a barvu vybranou při tvorbě.

**`content:check`** (`tools/content-build/src/wardrobe.ts`): každý kus má rodinu a každá třída, která ho smí nosit, soubor s tím slotem pro obě těla (`pieces`
v `content/assets.yaml`, píše ho pipeline a hlídá `assets:check`); každá věc do ruky vlastní model; první vstup i se startovním oblečením a zbraněmi
nejdražší třídy do rozpočtu. Třída bez šatníku (nová, jen z YAML) nosí `outfits` a její vlastní věci nic z toho nepotřebují.

## Skrytá přilba, okno Postava a lobby

- **`interface.hideHead`** („Skrýt přilbu nebo kápi“) přepíná oko u místa hlavy v okně Postava a Nastavení → Rozhraní. Funkce klienta `look`
  ho pošle po každém `self` a při změně (`set_look`, nejvýš 1,5/s, platí poslední); server si ho pamatuje jen s entitou. Vlastní postava poslechne
  hned (`WorldView.setOwnHeadHidden`), ostatní po zprávě serveru. Obrana se nemění. Server vlastní `worn` posílá už bez hlavy, proto se po odkrytí přilba vrátí až s jeho odpovědí.
  Stav zóny může přijít dřív než `self`. Dokud klient neví, která postava je vlastní, a má přilbu skrývat, nekreslí ji nikomu (`lookOf` v `players.ts`): vlastní by
  se jinak mihla a stáhla.
- **Okno Postava** (`inventory/figure-subject.ts`) skládá všech sedm míst z batohu, nikdy z třídy. Kus z batohu, který je vybraný, si postava v okně
  **zkouší** (řádek „Zkoušíš: …“): i kus vyšší úrovně a přilbu i při skrytých přilbách, nikdy kus jiného povolání (na téhle třídě obrázek nemá). Nic se neposílá a s výběrem to končí.
  Co hráč právě sundal, je vybrané dál, ale postava to nezkouší, jinak by sundaná přilba na hlavě zůstala; zkusí ho až po novém kliknutí v batohu.
- **Postoj** (`figures/stances.ts`, řeší ho `presence.ts` pro kyčle, nohy, ruce, prsty, hlavu a oči): kdo stojí před hráčem v lobby a v okně Postava, má váhu na jedné noze, štít nízko, zbraň vedle ramene
  a dost daleko od obličeje, mág má hůl opřenou o zem a drží ji. Chodidla se nikdy nehnou, hlava a oči najdou hráče i při otáčení. V úzkém okně drží dlouhou zbraň blíž (`slim`), při pohledu
  na obličej ruce klesnou (`near`) a hůl v ruce sjede (`slips`), aby její hlava nestála za nadpisem ani před obličejem. Nahradil `rules.ready_pose`, které z formátu obsahu nezmizelo, ale nikdo ho nečte.
  Ve světě se nepoužívá. Že se do okna vejde každá zbraň, štít a hůl na obou tělech, měří `character-preview-reach.test.ts` na skutečných modelech.
- **Lobby:** vybraná postava má na sobě své věci (`characterSubjectOf`), i se skrytou přilbou, i když nastavení z účtu dorazí až po otevření lobby (obrazovka sleduje `settings`). **Nová postava** (`newCharacterSubject`) má prosté oblečení a zbraň třídy, ale nikdy
  čepici ani kápi: zakryly by účes, který se právě vybírá. Že jinak ukazuje přesně to, s čím třída začíná, hlídá `lobby-model.test.ts` nad skutečným obsahem.

## Výstroj posledního strážce (R2.4, rodina `keeper`)

Podle návrhu „Hlídač majáku“, který vybral majitel: hranatá břidlicová ocel ve vrstvách, tyrkysová linka na každé hlavní hraně, plamen majáku na prsou a plášť přes levé rameno.
Strážce nese maják i na přilbě, mág má kápi, lamely na pravém rameni a čepele oceli od pasu. Důvody drží [ADR 0092](../adr/0092-gear-sets.md).

- **Žádná nová buňka atlasu.** Plechy a látka jsou `steel`, `cloth`, `silk` a `mail` v barvách rodiny. Linky, plamen, kosočtverec i okna majáku jsou tvar s jedním bodem buňky `ember`:
  hrana plátu má k tomu volbu `edge.cell` (`tools/wardrobe/lib/plate.js`), linka přes hotový plát je `emblem` s obrysem `band` (`clothes/lines.js`).
  Kdo přidá linku, ať drží `max` do 0,06 m a `gap` aspoň 4 mm, jinak se v lomu plátu ztratí. Znak doprostřed látky patří o vlásek vedle (`at` 0,07°): bod přesně na švu dvou
  trojúhelníků nenajde ani jeden a propadne se pod látku.
- **Vrstvy se musí krýt i v pohybu a ve směsi.** Plášť mága je nad levým rukávem o 6 cm dál než jinde, pláty na stehnech strážce jsou tenké, aby je zakryl krátký kabát jiné rodiny. Hlídají
  `keeper-lines.test.ts` (linky a plášť) a `short-skirt.test.ts` (pět kabátů v úderu).
- **Znak s plamenem je plochý kotouč** (`clothes/boss.js`): `restOn` ho položí těsně před nejvyšší místo pod ním, takže jím na žádném těle nic neproleze.
- **Přilba je otevřená** (`hair: 'none'`, vousy zůstávají), obličej nezakrývá nic. Maják sahá asi 20 cm nad hlavu; že se vejde do okna i lobby, měří `character-preview-reach.test.ts`.
- **Dýchání:** `breath { period_s, low, high }` u rodiny ve `wardrobe.yaml`. Když je všech pět kusů z jedné takové rodiny (`WornPieces.breath`), mění se `uGlow` v materiálu postavy
  při každém `steady()`, i u cizích lidí, protože stačí `worn`. S `prefers-reduced-motion` svítí stejnoměrně uprostřed, na `low` linky nejsou. Kdo má skrytou přilbu, má
  pro ostatní i pro sebe čtyři kusy a nedýchá; bonus mu platí dál.
- Atlas mága narostl o 8,7 kB (mág poprvé potřebuje i zbytek buňky oceli), atlas strážce a všech dvacet starších sad jsou bajt po bajtu stejné.

## Barva věci (P2, `item.dye`)

Stejný tvar v jiné barvě: malovaná textura krát barva, kov si nechá lesk. Barvu nese kus oblečení (`WornPiece.dye`) i věc v ruce (`EquippedGear.dyes`) a je v klíči těla (`wornKey`, `lookModelKey`), takže obarvená a obyčejná zbroj jsou dvě těla.
Vrcholové barvy se násobí v lineárním světle (`dyedChannel`), na `low` se z ní počítá `cloth` a `trim`, vektorová ikona se obarví také. Protože se násobí, tmavá předloha zůstane tmavá: měděná na zeleném jezerním plátně dá tmavou zeleň s mědí.

## Pravidla

- **Prázdný slot** = rodina `plain` třídy, i na rukou; holá hlava = celý účes. Neznámý předmět nebo soubor, který nejde
  načíst, se kreslí jako `plain`; když nejde ani ta, zůstane procedurální postava. Bez šatníku třídy platí oblečení třídy (`outfits`).
- **Kus druhé třídy:** `drawn_by` (kožená čepice = strážce, lněná kápě a rukavice z tkalcova hedvábí = mág) má přednost, pak třída
  nositele, pak kterákoli třída, která rodinu má. Takový kus má atlas své třídy.
- **Kusy říkají samy, co mění na sousedech** (`extras`): `hair` (`none`, `hood`, `cap`), `beard: false`, `cover` (výška v metrech). Střih
  vlasů je hotový soubor bez textury, dostane materiál účesu, ze kterého vznikl. Tabulka směsí proto neexistuje a nepřidávej ji.
- **Jedna kápě stačí:** kdo má na hlavě kápi (`hair: 'hood'`), nemá na zádech druhou. Trojúhelníky složené kápě vyjmenovává `extras.laid`, kus bez nich je `Piece.unhooded` a volí ho `worn-parts.ts`. Pod čepicí a s holou
  hlavou kápě na zádech zůstává.
- **Lidé z krajiny nejsou hrdinové** (`person.simple` v `content/mobs`): první oblečení hráče by z Popeláře nebo Bdělého udělalo hrdinu z balady. Rodina `workday` proto u nich zastupuje `plain` od krku dolů, v prázdném slotu i jako předmět
  (čtvrtý parametr `piecesOf`). Hlídá `person-mob-figure.test.ts` nad skutečným obsahem: nový člověk mezi tvory potřebuje `simple`, nebo celou vlastní zbroj. Výjimky: stín (`mirror`) vypadá jako hráč schválně, kalhoty pod dlouhou
  róbou nejsou vidět. Obyvatelé (`content/npcs`), Toník ani strážní mají své oděvy (`outfits`) a téhle změny se netýkali; boti jsou postavy a nosí totéž co hráči.
- **Pořadí převodu:** tvar těla a stavba ([client-figure.md](client-figure.md)) → označit `dye` → `omit` → `mirror`. Rozsahy v `extras` platí pro index tak, jak je v souboru.
- **Šablona z registru, hotový kus ani spojená geometrie se s postavou nikdy nemění ani neruší.** Postavě patří jen materiály a textura kostí;
  geometrii vrací přes `release()` a `DressCache` drží nejvýš `UNUSED_DRESSES` (24) geometrií, které nikdo nenosí.
- **Barva z tvorby postavy** (`outfit_color`) barví jen označenou látku rodiny `plain` (vzorec `outfit-tint.ts` bez zesvětlení tmavé látky),
  `natural` = barvy z malby. Zbroje mají barvy vlastní.
- **Povrch se čte jen z textury** (`sampledDiffuseColor.a`), nikdy z `diffuseColor.a`: ta nese i průhlednost, takže by se postava při
  roztmívání rozzářila.
- **Atlas** (`AssetRegistry.atlas`) má dvojnásobek obecného limitu textur: 2048 px na `high`, 1024 px na `medium`.

## Jedna síť na postavu

- **Volání kreslení:** postava 1, s věcmi v rukou nejvýš 3, kus druhé třídy přidá jednu síť s jejím atlasem na téže kostře. Ve stínu se počítají znovu.
- **Klíč geometrie** (`dressKey`) = tělo, soubory vlasů a vousů a pět kusů (výška róby plyne z kusu na těle). **Barvy v něm nejsou:** kůže, vlasy a látka jsou uniformy, takže
  dva lidé ve stejném oblečení sdílejí geometrii. Nová barevná volba patří do uniformy, ne do klíče.
- **Tón** (čtvrtý bajt atributu `aDress`): 0 látka a zbroj, 1 látka v barvě hráče, od 2 části hlavy podle tabulky `Dress.tones`. Tón vybírá texturu, barvu a to,
  jestli platí povrch z alfy: obličej má alfu 1, což by na zbroji znamenalo leštěný kov.
- **Obě textury se čtou pro každý pixel** a vybírá se až potom. Čtení uvnitř větve by nemělo určenou mipmapu.
- **Hlavy se kreslí z obou stran, oblečení jen zvenku:** materiál je oboustranný a shader zadní strany látky zahodí. Stín se bere ze zadních stran
  (`shadowSide`), jinak by měl jiný tvar než schválený.
- **Roztmívání v jednom průchodu** (`forceSinglePass`): průhledný oboustranný materiál kreslí three.js nadvakrát a při prvním průchodu vydává zadní strany
  za přední. Shader by je nezahodil a zády by prosvítal vnitřek zbroje.
- **Pořadí úprav shaderu** je barvení → výplň stinné strany → povrch zbroje, stejné jako u jednotlivých sítí. `personShader` po změně three.js raději spadne.
- **Klidová póza:** každá část musí být svázaná v póze těla, na které se obléká (`restMatrix` jinou odmítne). Proto stačí jedna sada inverzních matic.
- Poloha je šestnáctibitová v krychli o hraně 2,6 m (`DRESS_BIND`, krok 0,04 mm). Co by z ní vyčnívalo, `joinDress` odmítne.
- **Svlečený model se uvolní až po snímku s novým** (`CharacterFigure.outgoing`): s posledním materiálem zmizí i shader a jediná postava v dohledu by ho při každém
  převléknutí překládala znovu.
- **Jeden převod rodiny a jedno spojení za snímek**, pod načítací obrazovkou bez omezení. Kdo mezitím odešel, snímek nestojí. Tvar, který už někdo nosí,
  se objeví hned. Do té doby zůstává staré oblečení.
- **Atlas hlav** pozná obrázek podle jména textury (soubory účesů nesou kopie týchž dvou) a drží kolem každého 32 px okraje. Nový účes se stejným jménem textury musí
  mít i stejný obrázek; když se nová hlava nevejde, otevře se druhá stránka.

## Věci v rukou

`gear` v `content/visuals/characters.yaml` má pro modely M6.5 tři nepovinná pole:

- `texture`: atlas, protože soubor vlastní obrázek nemá. Takový model dostane povrch zbroje (`patchSurface`); starší modely beze změny. Bez atlasu zůstane ruka prázdná.
- `by_body`: poloha, otočení a závěs pro jiné tělo (pěst štíhlého těla je o 29 mm blíž k zápěstí). Slučuje `mountFor`.
- `hang { yaw_deg, out_deg }`: věc na šňůrce visí svisle, ať dělá ruka cokoli. `HangingGear.steady()` se volá po všem, co hýbe kostmi (klip, sezení).

Čísla patří k těmto modelům (ohyb holí je v souboru), jeden bez druhého neměň.

- **Vsedě** si zápěstí natočí věc samo (`held` v `rules.sitting`, `userData.held` na uzlu věci): dlouhá osa věci je její Y. Nový druh věci do ruky ji musí mít také tak. Popis póz
  v [client-mouse.md](client-mouse.md).

## Naměřeno (M4, Chrome bez omezení snímků, 1280 × 720, 50 lidí ve směsi zbrojí se zbraněmi, režim fotografie)

Střídavě tři běhy dneška (oblečení třídy, staré zbraně) a tři běhy zbrojí. Na stroji běžely i jiné programy (zátěž 4–6), proto platí hlavně poměr:

|                                                     | dnes, `high`    | zbroje, `high`  | dnes, `medium`  | zbroje, `medium` |
| --------------------------------------------------- | --------------- | --------------- | --------------- | ---------------- |
| volání kreslení, stojí / běží                       | 600 / 611       | 311 / 314       | 543 / 554       | 282 / 285        |
| snímek, průměr, stojí (ms)                          | 7,3 / 6,3 / 7,2 | 5,2 / 5,0 / 4,9 | 5,4 / 7,2 / 6,1 | 4,3 / 4,2 / 4,1  |
| snímek, p99, stojí (ms)                             | 8,1 / 8,1 / 7,9 | 6,2 / 5,9 / 6,3 | 6,1 / 8,2 / 7,5 | 6,0 / 5,5 / 5,5  |
| snímek, průměr, běží (ms)                           | 7,6 / 7,5 / 6,1 | 5,3 / 5,4 / 5,5 | 5,6 / 6,3 / 7,9 | 4,5 / 5,2 / 4,1  |
| nejdelší snímek, 50 cizích poprvé (ms)              | 217 / 220 / 214 | 191 / 185 / 175 | 196 / 207 / 199 | 24 / 23 / 22     |
| nejdelší snímek, 50 cizích, soubory už načtené (ms) | 213–221         | 19–20           | 193–204         | 17–19            |

Těch 175–190 ms na `high` je jediný snímek, ve kterém se do karty poprvé nahraje atlas druhé třídy (2048 px).
Dekódování předem (`image.decode()`) nepomohlo. Vlastní třída se nahraje pod načítací obrazovkou.

- Trojúhelníky postavy bez zbraní: ve směsi 60 lidí průměr 12 900, nejvíc 16 500. **Strop je průměr 14 000 a 17 000 na postavu ve směsi**, hlídá ho
  `worn-figure.test.ts`. Schválně poskládané maximum je 17 800 (štíhlý mág v majákovém rouchu, plnovous a drdoly pod koženou čepicí); test ho drží pod 18 000.
  Vrcholů asi 11 500.
- Geometrie 50 různých lidí: 20 MB, 0,4 MB na postavu. Převedené kusy všech rodin obou tříd pro obě těla drží v paměti nejvýš dalších asi 11 MB, na kartu nejdou.
- Spojení jedné postavy: v Node medián 2,3 ms včetně prvních běhů, v prohlížeči asi 1 ms.
- Textury na kartě s mipmapami (počítáno z rozměrů): atlas třídy 22 MB na `high`, 5,6 MB na `medium`, atlas zbraní nebo holí 5,6 MB, atlas hlav 5,6 MB. Okno s vlastním kontextem má kopie.
- Úklid: po 200 lidech zůstane 179 geometrií a 81 textur, po dalších 200 stejně. Je v tom nejvýš 24 nenošených postav a šablony zbraní.

- Stažené soubory při prvním vstupu do Lipovce s prázdnou mezipamětí (`high`, velikosti z manifestu, režim fotografie s obyvateli a `preloadFirstEntry`):

|                                             | nový strážce | nový mág  | vydání 20261224.1900 |
| ------------------------------------------- | ------------ | --------- | -------------------- |
| skupiny `lobby` + `world`                   | 2 792 624    | 2 792 624 | 4 257 612            |
| vlastní oblečení, zbraně a sestřih          | 1 028 458    | 730 742   | –                    |
| porost (`detail`)                           | 364 872      | 364 872   | 364 872              |
| okolí Lipovce (`region`) i s oděvy obyvatel | 2 754 452    | 2 754 452 | 1 306 256            |
| dohromady                                   | 6 940 406    | 6 642 690 | 5 928 740            |

Tvorba postavy začíná na první třídě v seznamu, teď na mágovi. Kdo si v ní vybere strážce, stáhne navíc prosté oblečení a hůl mága (693 kB, v tabulce není).

Obyvatelé dál nosí staré oděvy (4 soubory, 1 370 340 B), proto je vstup o 0,7–1,0 MB větší, ne menší. Poslední sloupec je dopočet: starých sedm souborů
bylo v `lobby`, jinak se okolí nezměnilo.

## Ověření

- Od vstupu po obraz: `preload.test.ts` (nová postava obou tříd a těl, se skrytou přilbou i bez, bere skutečné soubory: po `self` ani jeden požadavek navíc),
  `worn-figure.test.ts` (změněný kus, neznámé a nesmyslné texty, vlastní přilba), `figure-subject.test.ts`, `features/look/feature.test.ts`; na serveru `zone-room-worn.test.ts`,
  `character-gear.test.ts` a scéna `clothes` v záznamu.
- Testy: `render/figures/wardrobe/*.test.ts` a `character-gear.test.ts`. Všech 68 kusů × 2 třídy × 2 těla, každá směs hlavy a trupu; spojená síť stojí v ohnuté póze do 0,1 mm
  tam, kde by stály jednotlivé kusy; podržení starého oblečení; 200 lidí, kteří přijdou, převléknou se a odejdou, po sobě nic nenechá.
- Pohledem: režim fotografie s `worn=`, `weapon=`, `offhand=` a `crowd=` ([client-photo-mode.md](client-photo-mode.md)). Ve vývojovém serveru drží
  `__ronnagePhotoDebug` i `figures` pro měření příchodů a paměti (`upsert` se změněným `worn` postavu převlékne).

## Známé vady zblízka

Tvary schválil majitel. Vada se opravuje jen tehdy, když je vidět ze 17 m nebo v okně postavy. V kroku Z5 opravené (`Soup.stay` v `tools/wardrobe`: látku, kterou zakrývá
jen klidová póza nebo vlastní boty, generátor nesmí vyhodit):

- díra v lýtku prostých kalhot mága s botami `lakeside` a skulinka vedle ní (`shell(…, whole)`: rohy na jednom místě se posouvají stejně),
- průhled tělem mezi hrudním a zádovým plátem u `guild` (i v klidu z boku), `ridge` a u kroužkové košile,
- tmavá skvrna na sukni uprostřed úderu u `plain`, `ringmail`, `guild`, `glade` a `highland`: bok nohy, která zůstala vzadu, procházel sukní půl švihu a na světlé
  látce byl vidět i ze 17 m. Sukně teď jde se stehny už těsně pod opaskem (`SHORT_SKIRT`), tvar v klidu se nemění. Hlídá `short-skirt.test.ts`.

Prosté oblečení (`warden/plain.js`, `mage/plain.js`) vidí nováček v lobby zblízka a ze všech stran, od 29. 12. 2026 proto platí:

- Trup, ramena i začátek rukávů jsou jedna vrstva z povrchu těla (`fitted`): vpředu vyhlazená (`loose`), u krku a na paži s rovným okrajem. Přes ni leží jen to, co ji nikde neprotíná;
  pod pláštěm a pláštíkem je o 14 mm hlouběji (`tuck` s `whole`). Vrstva se od těla odsazuje **celá** (`skinTight` s `whole: true`): jinak má v podpaží vlasové trhliny, které se s pohybem paže otevřou.
  **U krku končí jen uvnitř límce** (`outside`): ramena obou těl stoupají nad kloub krku daleko za límcem a rovný řez v jedné výšce v nich nechal díru, kterou bylo shora vidět na zem. Dál od krku je táž výška jen
  poklička, která svah ramene zmírní, trojúhelník tam nikdy nechybí. Límec strážce
  jde po stranách a vzadu celý dovnitř ramen: napůl venku měl zubatou patu. Hlídá `whole-shoulders.test.ts` (pohled shora na obě ramena vestoje, v běhu a v úderu).
  Co konec rukávu stáhne zpátky po paži, patří už jen nadloktí: s vahou předloktí by v ohnutém lokti trčelo ven.
  Kolem ramene má vyhlazené váhy (`softFold`) a paže v rukávu je o kousek štíhlejší než tělo (`slimArm`). Konec rukávu je vždy celý prstenec, nikdy půlměsíc.
- Opasek i šerpa sedí v nejužším místě těla (`waistOf`), ne na bocích.
- Sukně tuniky mága jsou čtyři šosy (`tail`). Přední dva končí u kolen, leží na stehnech (`lapChart`) a jdou celé se svým stehnem (`onThigh`): široký díl přes obě nohy v běhu trčel jako prkno. Zadní dva
  drží přes sedací část kyčle (`behindLeg`), padají rovně z nejširšího místa (`backFall`) a uprostřed drží spolu až pod kolena: v širokém bojovém postoji by se jinak rozevřely do obráceného V. Širší nebo delší spojení už v běhu
  prorazí zadní noha. Konce šerpy nesou kyčle. Rub (`facing`) má barvu hráče, nikdy černou.
  Běh hlídá `short-skirt.test.ts`. Sukně kabátu strážce je vpředu otevřená.
- Kalhoty jsou obepnuté a u boků o kousek užší než tělo oblečení (`booted`): v úderu je nesmí prorazit žádná krátká sukně (`short-skirt.test.ts`). V botě mají barvu kůže, nikdy barvu hráče.
- Látka pod opaskem a šerpou je o 7 mm blíž k tělu (`girded`), plátno košile pod širokým rukávem mága také (`inSleeve`): v ohbí lokte by jinak prolezlo.
- Rukáv a podpaží mají nejmenší jas (`ao.least`, `brightSleeve`): stín spočítaný v klidové póze by na spuštěné paži ležel jako tmavý klín a kapky nad lemem.
- Předloktí strážce i prsty obou jsou kůže hráče (zóna `bare`). Pod manžetou je paže tenčí než plátno (`inSleeve`) a prsty rukavic z balíčku, které na konci žádnou plochu nemají, zavírá `fingertip`.
- Věc položená na látku (`emblem` s `on`) potřebuje **obě půlky** (`kit.expand`): `fitted` je jen levá a nad pravou by konec olivky visel ve vzduchu.
- Vsedě se přední šosy lámou v kyčli: mají tam řádky blízko u sebe (`LAP_ROWS`) a kryté kusy pod nimi drží u těla, jinak se vrstvy v lomu prostřídají. Zadní šosy se uprostřed o prst překrývají.

Zůstávají:

- Proužek tuniky u ramene pod kápí `ridge` mohutného mága zezadu, 2–3 body v okně.
- V nápřahu, když je trup v předklonu, je mezi ramenem a zádovým dílem vidět skrz (`ringmail`, `guild`, `lakeside`, `ridge`), jen zblízka.
- Nohavice a rukavice mága jsou prosté: `guild`, `ridge`, `highland`, `ashen` a `beacon` mají místo plátů z ikony hladkou látku, `highland` rukavice hnědou manžetu
  s kožešinou. Pod dlouhou róbou nohavice vidět nejsou, s lemovaným kabátem (`quilted_vest`, u mága tunika) ano.
- Tmavé tečky v kožešině `highland`: mezi chomáči je vidět rukáv a stín pod límcem, v okně 2–4 body.
- Strážce s mohutným tělem: při ohnutém zápěstí prosvítá obarvený rukáv manžetou rukavic (`hide`, tkalcovo hedvábí), jen zblízka.
