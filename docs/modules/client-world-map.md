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
(jen objevené, září a pulzují), body oživení, prozkoumaná místa (neprozkoumané
je čistý papír), tečky z AOI a vlastní postava. Všechno je jen prezentace dat, která
klient už má (scéna zóny v buildu, `__WORLD_GUIDE__`, stav AOI, objevy ze serveru). Mapa je na dívání
([ADR 0061](../adr/0061-maps-for-looking.md)): hráč z ní pošle jen cestu ke kameni (`waystone_travel`). Správce se z ní přesune
ke kterémukoli kameni (`gm_command travel`, [ADR 0062](../adr/0062-staff-travel.md)) a v super režimu tam i dojde (`move_to`).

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
| `onWalk(x, z)`                      | (M4.15) levé kliknutí na zem, od M4.17 jen s právem `walk`                                                         |
| `onJump(id)`                        | (M4.17) kliknutí na kámen nebo jeho řádek s právem `jump`                                                          |
| `botsSwitch`                        | přepínač „Pocestní“ v legendě správce (`interface.showMapBots`)                                                    |
| `onClose`                           | tlačítko Zavřít                                                                                                    |
| `isMapKey(code)`, `setMapKey(text)` | (M4.14) klávesa přiřazená mapě projde výřezem a mapu zavře; text klávesy na tlačítku se obnoví při každém otevření |
| `paintSync`                         | (přidáno) namalovat celý atlas hned; výchozí po řádcích přes snímky, s `fog: null` hned                            |

Metody `WorldAtlas`: `open/close/isOpen`, `setSelf(x, z, heading)`, `setDiscoveries(kameny,
místa)`, `setNearWaystone(id|null)`, `refreshFog()`, `baseCanvas()`, `dispose()`; přidané
`ready` (promise po dokreslení), `painted`, `baseVersion`, `setFog`, `setDots`, `setPin`,
`setSelfLevel(úroveň, pásma?)`, `focusSelf()`; M4.15 `setDestination(bod|null)` a `showNotice(text)`
(zpráva uvnitř mapy, která zakrývá oznámení HUD); M4.17 `setRights(práva)` a `setFog(mlha, plynule?)`; `setCharacters(postavy)` pro správce; M6.5 `setPeople(lidé)`.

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
   ×2,4, v celé zóně stejně měkké: `RELIEF_SHARE`, `DARKEST_SHADE`), vrstevnice po 5 m (zesílené po 25 m, ne na útesech);
4. akvarelové ztmavení na hranicích povrchů, sopka kolem Popelného kotle (`volcano-paint.ts`: tmavá skála s žebry a tvrdším světlem, staré proudy, žíly a srdce
   z `volcanoLook`, malý kouř k východu vedle názvu místa; minimapa bere tentýž obraz), žhavé žíly na `ember`, prkna na mostech a lávkách;
5. koruny stromů s vrženým stínem: les hustě (řídké luhy pobřeží podle `grove` svého presetu, mýtiny
   vůbec), ostatní povrchy podle podílu stromů v presetu rozptylu daného kraje (`presetFor` z `@ronnage/shared`; přesné pozice stromů atlas nepotřebuje);
6. akvarelové skvrny, zrno papíru a papírová glazura.

Rekvizity mapy (budovy, hradby, palisády, stany, mola, zříceniny, menhiry, vodopády, stromy
staré úžlabiny) kreslí `atlas-props.ts` jako vektorové operace přes obraz (stín, střecha
s hřebenem). Kameny, popisky, mlha a značky jsou živé vrstvy.

**Město za hradbami (M6.3, `atlas-town.ts`):** každý dům je střecha ve své skutečné barvě ze stavebnice
(`planTownBuildings`) s tmavým okrajem a stínovanou polovinou, chrám a radnice o 28 % větší se zlatým bodem, hradby silná
linka s kulatými věžemi a branami, maják a mlýn jako značky. Operace jsou čisté (`atlasTownOps`, test), na plátno se kreslí
jednou po dokončení obrazu. Mapa bez `town_wall` nic z toho nemá.

**Hrad Strážov (H1, `castle-paint.ts`):** půdorys se zdmi, místnostmi a schody, až po objevení, popis v [client-castle-life.md](client-castle-life.md#mapy).

**Jména míst, která ukazuje sama malba (M6.3, 2. etapa):** `atlasDrawings(scene, areas)` najde hradby města s moly, větrný
mlýn, maják a předměstí (oblast `landmark` s aspoň čtyřmi domy, dnes `zareci`). Jejich jména jsou vidět v každém přiblížení, bez ikony
a nikdy neleží na vlastní kresbě: `atlas-label-layout.ts` (čisté, test) zkouší strany po řadě (město nad hradbami, jinak v zálivu;
ostatní vpravo, vlevo, nad, pod) a bere první, kde nevadí jiné jméno, kresba ani cestovní kámen; jinak tu, kde zakryje nejméně. Velikosti
jmen se měří jednou na velikost písma. Název osady se objeví, jakmile je prozkoumaný její střed **nebo její cestovní kámen**
(`AtlasLabel.seenAt`): do Kotvína se přichází kamenem 60 m od středu oblasti.

## Zobrazení (`atlas.ts`, `atlas-model.ts`)

- Postranní sloupec: sledované úkoly, kameny a legenda se posouvají, nápověda (jedna věta) stojí pod nimi a je vidět vždy. Se dvěma sledovanými
  úkoly se od 1280 × 720 vejde vše bez posouvání; kde ne, seznam se dole rozplyne místo uříznutých písmen.
- **Legenda (M4.18)** má tři skupiny `ui.atlas.group.*`: **Místa** (osada, pamětihodnost, vyhlídka, skryté místo, totem síně slávy, neprozkoumáno), **Cestování**
  (cestovní kámen, neobjevený jen u správců, bod oživení, tvoje postava, „Cíl cesty“ jen v super režimu) a **Lidé a úkoly** (lidé a obchody, lidé s úkolem,
  místo úkolu, vzácná kořist, na vlastním řádku přepínač „I snadné úkoly“; bez deníku jen první z nich). Každá dva stejné sloupce, žádný název se
  neláme: nový název musí mít nejvýš 16 písmen. Kameny v seznamu stojí po dvou, jen „Jsi tady“ má celý řádek; název kamene je zároveň tlačítko cesty.
- **Barvy úrovní (M4.18)** jsou jeden pruh od „velmi snadná“ po „smrtelně nebezpečná“; každý díl má i znak jmenovek (▼ ▼ ● ▲ ▲▲) a název
  v `title`, barva nikdy není jediný rozdíl.

- Kolo vzhledu 2: na pergamenu kolem listu mapy kreslí `drawRingGlyphs` horský prstenec jako
  šrafované inkoustové vrcholy (vysoké se sněhovou čepicí, vyšší na severu a západě jako ve 3D),
  jen mimo list a s odstupem 14 m od okraje zóny.

- Pohled `AtlasView {cx, cz, zoom}`: zoom 1 = celá zóna ve výřezu; nejvýš 8× a nejvýš 3,2násobné
  zvětšení obrazu (`maxZoomFor`, malá zóna se zastaví dřív). Tažení posouvá, kolečko a tlačítka
  `+`/`−` přibližují ke kurzoru, šipky posouvají, `Home` a „Najít postavu“ přiblíží na postavu.
- **Hory kolem listu (M4.15):** kreslí se v každém přiblížení stejně velké (46 px), ukotvené k okrajům
  listu a s odstupem bledší. Mapa se totiž otevírá zblízka i u okraje zóny, kde dřív narostly. Pod listem se tam,
  kde je za ním moře (jižně od `coastAt`), žádné nekreslí. Vrchol se nakreslí jen celý (`peakFits`): nikdy zpola pod listem
  ani v proužku, do kterého se nevejde.
- **Okraj listu (M6.3, `fadeSheet`):** list nemá rámeček ani stín, posledních 56 px přejde do pergamenu (jižní břeh 26 px).
  Kreslí se na vlastní plátno a hrany se z něj vymažou. Vrcholy okolních hor mají 32 % síly, k rámu řídnou a liší se velikostí.
- **Jih v celé šířce (M6.4):** uzavřené pláty vedle Kotvína zmizely (`closedLandOf` na této mapě vrací null), vrchy mají měkké stíny (od ADR 0094 celá zóna), pánve barvu své solanky (`brineAge`), vrak a kruh se dokreslí až po objevení jako jiná skrytá místa.
- **Jméno zůstává na souši (M6.3, `insideSheet`):** kraj ani osada nepřesahuje přes hranu listu, jméno se posune dovnitř.
- **Nabíjení kamenů (M6.3, `setTravelRest`):** řádek „Cestovat: …“ i klik do mapy čekají stejně jako panel kamene: sekundy, tenký
  proužek a důvod. Jediný zdroj odpočtu je `TravelModel.rest` ([client-travel.md](client-travel.md)).
- **Moře kolem listu (`atlas-sea.ts` čisté, `atlas-sea-draw.ts` plátno):** kde moře opouští list, jde dál až k rámu, na jihu i po obou stranách a u zóny jakékoli hloubky.
  Dřív se protahoval poslední řádek malby, který nikde není celý stejný, a dělal svislé pruhy. Teď každý bod za hranou maluje **tentýž malíř**
  (`waterPigment`, `paperWash`): hloubka podle vzdálenosti od břehu, čáry podél něj, inkoust, skvrny papíru.
  - Břeh venku navazuje na výšku, ve které list opouští ten skutečný (`seaShoreOf`, `outerCoast`), do 300 m stoupne a dál se opakuje po 448 m. Je to jen kresba.
  - Maluje se jednou, po listu, stejnými kousky na snímek: pás 96 m kolem listu (skvrny listu v něm přejdou do opakujících se), pobřeží
    po obou stranách a jedna dlaždice volného moře 448 × 448 m. Kusy se překrývají o 4 m a v překryvu jsou shodné, proto není vidět šev (`atlas-sea.test.ts`).
  - List se do pergamenu rozplývá jen nad břehem, u moře ne. Pod hotovou malbou nesmí být vyplněný papír a mlha se na list
    skládá (`source-atop`), ne ořezává: obojí dělalo na hraně zóny tenkou čáru.
  - **Vlnky** jsou nad celým mořem, v zóně i za ní, aspoň 26 m od břehu, pevné ve světě a na obrazovce pořád stejně velké a husté. Na jezerech nejsou.
  - **Neviděné moře** (`outerFog`): voda je vidět tam, odkud by bylo vidět víc známé hrany zóny než neznámé (podle úhlu). Před známým
    kusem je proto oblá zátoka tak široká jako on, nejvýš asi 150 m daleko, nikdy rovný pruh. Za koncem hrany pokračuje břeh jako
    její zrcadlo. Před neznámým břehem je papír. Kdo zná celý břeh, vidí moře až k rámu.
  - Minimapa bere totéž přes `WorldAtlas.drawBeyond`; za hranou s pevninou zůstává tmavá.
- **Otevření (M4.15, H1):** každé otevření (klávesa, tlačítko, panel kamene) ukáže vlastní postavu
  uprostřed, s posledním přiblížením, nejméně 3× (`openingView`, `ATLAS_OPEN_ZOOM`). HUD volá `setSelf`
  před `open()`, takže už první snímek je správně. Od přiblížení 3× smí být uprostřed kterýkoli bod zóny
  (`clampView`), takže to platí i v Lipovci 60 m od okraje; kolem listu je vidět horský prstenec. Povolený
  okraj roste s přiblížením plynule, celá zóna (1×) zůstává na středu. Posun nebo přiblížení hráče platí
  do zavření.
- **Kliknutí (`atlasClickAction(klik, zóna, MapRights)`, M4.17):**

  | Klik                     | Hráč                                | Super režim (kterýkoli přepínač) | gm, admin             |
  | ------------------------ | ----------------------------------- | -------------------------------- | --------------------- |
  | levý na zem, lidi, tvory | nic, jen popisek                    | postava tam dojde                | nic                   |
  | levý na kámen            | nabízená cesta, jinak výběr kamene  | přesun                           | přesun hned ke kameni |
  | pravý                    | nic (M4.18, ani nabídka prohlížeče) | totéž                            | totéž                 |

  Vybraný kámen si nechá bublinu a zlatý řádek v seznamu, dokud hráč neklikne jinam nebo mapu nezavře. Práva počítá
  `admin/map-rights.ts` z role a `super_state`, `setRights` platí i v otevřené mapě: kurzor `crosshair` a nápověda
  `ui.atlas.walk.hint` jen s právem chodit, jinak ruka a `ui.atlas.hint`. Ctrl + klik na Macu je pravé kliknutí.

- **Bublina člověka** má jméno, povolání a značku úkolu pod sebou, nejvýš 300 px, a u pravého a dolního okraje se překlopí (`placeTooltip`),
  takže ji rám mapy nikdy neuřízne.

- **Správci (M4.17):** každý kámen, i neobjevený, je v seznamu tlačítko a v mapě ukáže jméno a „Přesunout se sem“. Úspěch mapu zavře,
  odmítnutí (`gm_result`) se ukáže uvnitř ní (`ui/travel`, `jumpTo`). Běžnou cestu dál nabízí panel u kamene.
- **Neobjevené kameny mapa neukazuje** (rozhodnutí majitele, 30. 12. 2026): co smí mapa a seznamy ukázat, říká jen `shownWaystones`, tedy kameny, které postava zná.
  Zbylé jen spočítá řádek „# kamenů zbývá objevit“ pod seznamem (stejný je v panelu kamene), kde stojí a jak se jmenují, neřekne. Ke kameni, který chce úkol, vede značka úkolu
  a ve světě má kámen jmenovku „Neobjevený kámen“ ([client-travel.md](client-travel.md)). Správci vidí v atlasu všechny (šedé, i s řádkem v legendě), protože se k nim přesouvají;
  minimapu mají stejnou jako hráč.
- **Kraj známého kamene (M4.17):** odkrytý je celý, s měkkým okrajem ([client-nav.md](client-nav.md), `shownFog`). Nově objevený
  se při otevřené mapě, nebo při jejím nejbližším otevření, odkryje od postavy ven za 1,2 s (`UNFOLD_MS`; s omezeným pohybem hned).
- **Skrytá místa (M4.17):** co stojí na ještě nenalezeném místě (`discover`, 6 m kolem), se do obrazu nenamaluje, takže ho neprozradí
  atlas ani minimapa. Dokreslí se po nálezu (`drawSecrets`), i do malé mapy v okně Úkoly.
- **Názvy (M4.17):** kraj má jméno vždy. Umístí se první a uhne kamenům, vlastní šipce i číslům úkolů nahoru, dolů i do stran
  (`clearLabelPlace`), jména osad a míst uhýbají jemu. Kraje a osady mají pevný světlý lem.
- **Názvy na malém listu (M6.4, `atlas-label-layout.ts`):** na celé mapě jsou názvy krajů a osad tak velké, jak je list široký (`atlasNameScale`, plné od 690 px,
  nejmíň 0,66), vedle názvu kraje zůstává 14 px volno. Jméno drobné kresby (mlýn, maják, předměstí) bez volného místa se nenapíše a počká na přiblížení (`clearBox`), jméno města ano.
- **Lesy (M4.17):** hustota korun odpovídá světu (`crownDensityFactor`): u mobů řídko, v tmavých lesích skupiny. Platí i pro minimapu.
- **Cíl cesty (M4.15):** zlatý praporek se vzdáleností a čárkovaná přímka od postavy; mimo výřez stojí
  praporek u okraje (`clampToViewport`). Stav drží `route-target.ts` ([client-nav.md](client-nav.md)).
- Měřítko rozhraní: atlas leží uvnitř `.hud` (`zoom: var(--ui-scale)`), pohled a kameny počítají
  v pixelech výřezu. Myš se proto převádí přes `localPointOf` (klik, tažení, kolečko i popisek)
  a jednotky `vw`/`vh` v `atlas.css` se dělí `--ui-scale`.
- Popisky jsou DOM (ostré písmo): kraje vždy, osady, pamětihodnosti, vyhlídky a objevená skrytá
  místa jen v prozkoumané části a od určitého přiblížení, malé oblasti staré úžlabiny až zblízka.
  Úrovně kraje mají barvu obtížnosti nejnižší úrovně kraje vůči vlastní úrovni (`rangeBand`).
- Živé plátno: plamínky odemčených bodů oživení, kameny (objevené s pulzující září a otáčejícím
  se runovým kruhem, neobjevené šedé a jen správcům), tečky z AOI, hvězda vzácné kořisti (M4.18), vlastní šipka se svatozáří;
  kompasová růžice a měřítko; po dobu otevření běží `requestAnimationFrame`.
- Lidé (M6, `WorldAtlasOptions.people`): od přiblížení 2× (`PERSON_MIN_ZOOM`) v prozkoumaných místech
  kotouč s kresbou role, popisek jméno a role; v legendě „Lidé a obchody“ s nejčastější kresbou. Popisek objeveného kamene
  vypíše, koho tam najdeš (do 40 m, `peopleAt`). Kotouče uhnou šipce, kamenům a sobě (`spreadPeople`); jméno
  osady přitom stojí nad ní, bez domku a plamínku, a plamínek oživení pod vlastní šipkou se nekreslí. Kdo chodí (M6.5), je na mapě tam, kde právě je (`setPeople` dvakrát za vteřinu), jen
  v prozkoumaných místech, a v bublině má „na cestě do: …“; místo z „Ukázat na mapě“ jde s ním. V super režimu se postava poslaná na člověka, kámen nebo ruinu zastaví vedle (`npc/map-walk.ts`, M6.1).
- Totemy síně slávy (z mapy, `fame/totems.ts`): kotouč se sloupkem a třemi puntíky (`ui/nav/totem-mark.ts`) od stejného přiblížení jako lidé, uhýbají si navzájem, v bublině
  „Síň slávy“. Člověk vedle má v bublině přednost. Na minimapě jen uvnitř kruhu.
- Mlha: buňky 8 m jako nevymalovaný papír s měkkými okraji.
- Cestování: stojí-li postava do 5 m od objeveného kamene, ostatní objevené kameny jsou na mapě
  i v bočním seznamu tlačítka „Cestovat: …“ (klik → `onTravel`). Nápověda a stav jsou v boční
  liště „Cestovní kameny“.

### Všechny postavy (jen gm a admin)

[ADR 0062](../adr/0062-staff-travel.md) (dodatek), server [gm.md](gm.md). Hráč má atlas beze změny: `MapRights.characters` je false, nic se neptá a nic nechodí.

- **Dotaz (`admin/staff-map.ts`, `StaffMap`):** `map_watch` při otevření atlasu a při zavření, tempem ostatních příkazů správy (550 ms; platí poslední
  přání). Po `self` a následném `chat_status` se otevřený atlas ptá znovu, po 6 s bez `gm_map` také (ztracený dotaz). Odmítnutí se ukáže uvnitř
  mapy a další dotaz přijde až s novým otevřením.
- **Poloha:** mezi dvěma zprávami značka klouže (přesun nad 80 m skočí). Kdo je v AOI, kreslí se tam, kde ho má svět, a jen jednou: jeho id je v
  `taken` a mezi tečky už nejde.
- **Kresba (`atlas-characters.ts`):** v každém přiblížení a i mimo prozkoumanou zemi. Hráč modře (`PLAYER_COLOR`) se jménem vedle značky, na horním
  plátně nad názvy krajů; bot menší, šedozelený (`BOT_COLOR`), beze jména, pod kameny a lidmi. Jméno si drží stranu, neleží na jiné značce ani jménu,
  bez místa se vynechá (`placeNames`).
- **Bublina:** jméno, „úr. N“, u bota „Pocestný“, pak kód polohy; nejvýš čtyři postavy, hráči napřed. Mění se i pod stojící myší. Kámen a člověk mají
  přednost. Klik na značku nic nedělá, ani v super režimu.
- **Legenda:** ve skupině „Lidé a úkoly“ „Hráč“, „Pocestný“ a přepínač „Pocestní“, který boty skryje (i ty v AOI). Pamatuje se v zařízení.
- Texty `cs.staffmap.yaml`, testy `admin/staff-map.test.ts` a `atlas-characters.test.ts`.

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
- **Boční lišta** roste s písmem (`18.6em`), neobjevené kameny (jen u správců) jsou v ní se šedým kamenem
  (slovo „Neobjeveno“ zůstává čtečkám). Co se nevejde, se posouvá pod měkkým okrajem, řádek nikdy nekončí na hraně.
- Názvy památek a vyhlídek jsou stojatým Alegreya Sans 14 px s tenkou září: v Cinzelu zmizely háčky nad Ř a Š.
- Rozmalovaná mapa přechází do mlhy bez hrany. Malování běží z časovače a navíc každý snímek otevřeného atlasu
  (prohlížeč časovače okna, které má za skryté, brzdí).
- `atlas-thumbnail.ts`: malý obrázek celé mapy; Safari neumí zakódovat WebP, proto JPEG.

### Otevřený oblouk (R2.4)

`setPortals(místa)`: znak oblouku (`ui/nav/portal-draw.ts`) a řádek legendy, jen u portálu, kterým postava smí projít kdykoli. Na minimapě a kompasu není.

### Příliv a loď (P1)

- Atlas i minimapa malují mělčiny **při odlivu**. Stružky mají po 30 m šipku ve směru, kam voda nese (`atlas-tide.ts`, volba `gullies`), namalovanou rovnou do podkladu.
- Portál s `boatTo` má znak lodi a tečkovanou cestu na druhý břeh, tam a zpátky jen jednou (`boatWays`), a vlastní řádek legendy `ui.portal.boat.legend`.
- Jižně od pobřeží pokračuje moře po obou stranách zóny a začíná už pod jejím vybledlým okrajem (`SHEET_FADE_PX`), jinak by tam zůstaly dva světlé pruhy papíru.

### Krok události (R2.3)

`setEvents(místa)`: plocha a znak kroku, zblízka jednotlivé ohně ([client-nav.md](client-nav.md#krok-události-r23)).

## Napojení v orientačním HUD (`ui/nav/index.ts`)

- `setZone(zone, scene)`: se scénou vznikne atlas zóny (jiná zóna starý zahodí); po `ready`
  minimapa ořezává `atlas.baseCanvas()` (do té doby obraz M4.5 z `raster-spec.ts`).
- Klávesa `M` otevře atlas jako překryv `fullscreen`; mapa zóny M4.5 zůstává jen pro zónu bez scény.
- Minimapa ukazuje i kameny (`circleMarks` s volbou `waystones`, tvar `waystone`).
- Kompas má značku nejbližšího objeveného kamene (`nearestCompassWaystone`: ne ten, u kterého
  postava stojí, ne vedle značky městečka; priorita cíl > cíl cesty > úkol > kámen > městečko).
- Nové metody `NavHud`: `setDiscoveries`, `setNearWaystone`, `atlas`, M4.17 `setMapRights`; volby `onTravel`, `onJump`.
- Cedule oblasti: kraj (oblast `wild`, jejíž id je biom) se ohlásí jen tehdy, když se liší od
  naposledy ohlášeného kraje (`AreaAnnouncer`), takže chůze městečko → úžlabina → louka → úžlabina
  neopakuje „Zelená úžlabina“; malé oblasti se ohlašují vždy.
- Mlha uložená pro zónu 256 m (32 × 32) se při prvním načtení zóny 1024 m převede na 128 × 128
  pod stejným klíčem (`migrateFogGrid`, stará buňka (c, r) = nová (c, r)) a uloží.

## Testy

`atlas-paint.test.ts` (měřítko, chamfer, tabulky, determinismus po kouscích i najednou, barvy vody,
sněhu a lesa, scéna bez výšek, rozbitá mřížka), `atlas-model.test.ts` (popisky a jejich pořadí,
skrytá místa, pohled při otevření, význam kliknutí, barvy úrovní, stavy kamenů, nejbližší kámen, body oživení, podíl prozkoumaného,
matematika pohledu, myš při měřítku rozhraní 0,8–1,4, max. přiblížení), `ui/nav/fog.test.ts` a `nav-model.test.ts` (migrace mlhy, kraje
se nikdy neukládají), `known-regions.test.ts` (tvar kraje, měkký okraj), `admin/map-rights.test.ts`,
`marks.test.ts` (kameny na minimapě), `area-tracker.test.ts` (`AreaAnnouncer`). Testovací scéna:
`atlas-fixture.ts`. DOM a plátno ověřuje prohlížeč (snímky v `docs/milestones/M6.2.md` §18).
