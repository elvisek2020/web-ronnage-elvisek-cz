# Terén, voda a vegetace velkého světa (`apps/client`, M6.2)

> Nejde o herní modul simulace (`packages/sim`), ale o část klienta: výškový model, terén
> kilometrového světa, horský prstenec, jezero, řeky a vodopády, rozptýlená vegetace s větrem,
> procedurální náhrady nových rekvizit, landmarky čitelné z dálky, výběr bodu na terénu
> a kompaktní data scény. Specifikace: [docs/milestones/M6.2.md](../milestones/M6.2.md) §3.3–§3.7,
> §10 a §17, rozhodnutí [ADR 0039](../adr/0039-terrain-height-model.md). Atmosféra (světla,
> obloha, mlha, stíny mraků, noční světla) je [client-atmosphere.md](client-atmosphere.md), režim
> fotografie [client-photo-mode.md](client-photo-mode.md). Server ani simulace o výškách nic
> neví: rozhoduje 2D navigační mřížka.

## Účel

Svět M6.2 má 1024 × 1024 m, tedy šestnáctkrát víc plochy než úžlabina M4. Klient z jedné výškové
funkce staví terén s reliéfem, vodu ve skutečných výškách, lesy a hory až k obzoru a přitom drží
rozpočet kreslicích volání (§10.7). Stará úžlabina (okno 0–256 m, pole 0 m) vypadá jako dřív,
nízká kvalita zůstává levná (ploché barvy, procedurální modely).

## Soubory

| Oblast               | Soubor (`apps/client/src/render/`)                                                                                                                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Výškový model        | `world/terrain-heights.ts` – `createTerrainHeights`, `cosmeticHeights`, `waterLevels`, biomy (`decodeBiome`, `biomeAt`); `terrain.ts` exportuje `heightAt(heights, x, z)`                                                       |
| Skalní reliéf        | `world/rock-relief.ts` – `reliefWeights`, `createReliefFieldAt`, `terraced` (kolo 2: římsy a pokřivení strmé země; jen neprůchozí země podle kolizní mřížky, průchozí buňky mají surovou výšku, test `relief-walkable.test.ts`) |
| Kontaktní stíny      | `world/contact-shadow.ts` – `bakeContactShadow`, `contactFactor` (kolo 2: ztmavení terénu u paty rekvizit, zapečené do dlaždic)                                                                                                 |
| Paleta povrchů       | `world/ground-palette.ts` – `GROUND_COLORS` všech 17 povrchů, amplitudy kosmetického šumu, `hash01`, dekódování mřížky (re-export z `terrain.ts`)                                                                               |
| Dlaždice terénu      | `world/terrain-tiles.ts` – `planTerrainChannels`, `buildTileArrays` (64 m, krok 1 nebo 2 m, lemy), `buildFarArrays` (celé pole 257²)                                                                                            |
| Správa terénu        | `world/world-terrain.ts` – `createWorldTerrain`, `wantedTiles`: líné dlaždice, ≤ 1 za snímek, uvolnění za 1,3 × dosahem, maska vzdálené sítě                                                                                    |
| Materiály terénu     | `world/terrain-world-material.ts` – kanálový shader (≤ 8 samplerů), skalní stěny, sníh, žhnoucí pukliny, mokro; vzdálená síť; plochý `low`                                                                                      |
| Šum země             | `world/noise-texture.ts` – `noiseTexture`, `noiseHash`: textura 1024 × 1024 buněk, ze které čtou šum dlaždice, vzdálená síť a horský prstenec, voda a list přílivu jen široké skvrny                                            |
| Sdílené GLSL         | `world/shader-chunks.ts` – šum, `W_CLOUD`, uniformy atmosféry pod jmény `w*`                                                                                                                                                    |
| Horský prstenec      | `world/mountain-ring.ts` – `createMountainRing`, `ringHeight`, `buildRingArrays` (M6.3 osm částí s ořezem pohledem, útes za vodopády za okrajem)                                                                                |
| Voda                 | `world/water-surfaces.ts` (geometrie, hloubka, tok), `world/water-world-material.ts` (shader), `world/water-layer.ts` (vrstva), `world/shore-soft.ts` (čára břehu), `world/ford-slabs.ts` (kameny brodu)                        |
| Vodopády             | `world/waterfalls.ts` – sítě, tříšť, mlha, duha u Bílé stužky; `world/cliff-fall.ts` – vodopády z hor (kudy teče voda, skála pod ní); `world/broken-rock.ts` – rozbitá skála společná se skálou hradu                           |
| Vegetace             | `world/scatter-layer.ts` (sektory 128 m, pásma, blízká sada GLB), `world/scatter-merge.ts` (sloučení sektoru), `world/vegetation-models.ts` (procedurální modely)                                                               |
| Vítr                 | `world/wind.ts` – `windMaterial` (instancované stromy), `mergedVegetationMaterial` (sloučené sektory, skrývání blízkých)                                                                                                        |
| Průhled korunami     | `world/see-through.ts` – stromy mezi kamerou a postavou, jejím cílem nebo útočníkem ustoupí celé (M6.3)                                                                                                                         |
| Výměna podob         | `world/plant-forms.ts` – kolik je z rostliny vidět vzdálené a blízké podoby, prořídnutí v dálce (čisté funkce a jejich dvojčata v GLSL)                                                                                         |
| Impostory stromů     | `world/tree-impostors.ts` – `createImpostorAtlas`, `impostorGeometry`, `impostorFrame` (kolo 4: atlas z blízkých GLB, vzdálené stromy po 2 trojúhelnících)                                                                      |
| Světelné tůně        | `world/light-pools.ts` – `lightPoolGeometry`, `lightPoolMesh` (kolo 4: teplé světlo na zemi pod okny, lucernami a lampami)                                                                                                      |
| Nové rekvizity       | `world/region-props.ts` (procedurální náhrady 18 modelů), `props.ts` (záře částí, `propBaseY`), `world/prop-layer.ts` (GLB vzhledy, líná skupina `region`)                                                                      |
| Noční okna a lucerny | `world/night-glow.ts`, `props.ts` `syncPropAtmosphere`                                                                                                                                                                          |
| Landmarky            | `world/landmarks.ts` – paprsky cestovních kamenů, maják Černé Hlásky, záře Popelného kotle, siluety (kolo 1 bez stropu mlhy)                                                                                                    |
| Nové tvory           | `creatures.ts` – procedurální had, žába, vosa, srna, jelen, liška a býk (náhrady do příchodu GLB `region`)                                                                                                                      |
| Vynořování entit     | `fade-in.ts` – `FadeIns` (háčky v `players.ts`, `mobs.ts`)                                                                                                                                                                      |
| Data scény           | `scene-codec.ts`, `zone-scenes.ts`, `zone-collision.ts`, `vite.config.ts`                                                                                                                                                       |
| Výběr bodu           | `input/pointer.ts` – `groundPointFromRay(origin, direction, heightAt?)`                                                                                                                                                         |
| Scéna                | `world-scene.ts` (skládá vše výše), `world-view.ts` (`heightAt`, `pendingWork`, `setDiscoveredWaystones`, `playWaystoneAwakening`)                                                                                              |
| Testy                | `world/*.test.ts`, `scene-codec.test.ts`, `zone-collision.test.ts`, `fade-in.test.ts`, `input/pointer.test.ts`; syntetický svět `scene-fixture.ts` `hillsScene()`                                                               |

## Načítání světa (M4.15)

Specifikace: [M4.15](../milestones/M4.15.md) §5. Hráč nesmí vidět rozestavěný svět ani procedurální
náhrady, dokud se skutečné modely načítají.

| Část                     | Soubor (`apps/client/src/`)                                                                     |
| ------------------------ | ----------------------------------------------------------------------------------------------- |
| Obrazovka a clona        | `ui/world-loading.ts`, `ui/world-loading-model.ts` (fáze a váhy), `ui/styles/world-loading.css` |
| Co se stahuje kdy        | `render/assets/preload.ts` (`preloadFirstEntry`, `prefetchWorldWhenIdle`, `prefetchQuietly`)    |
| Kdy je svět hotový       | `render/world-readiness.ts` (`WorldReadiness`, `SelfPlace`), `WorldView.cover` / `uncover`      |
| Zakrytý svět             | `render/world-cover.ts` (fáze `none` / `build` / `draw`)                                        |
| Prolnutí pozdních modelů | `render/entity-fx.ts` `fadeIn` (postavy), `render/world/look-fade.ts` (rekvizity)               |
| Zapojení                 | `app.ts` (`openWorld`, `prepareScene`, `coverWorld`, `worldOpened`, `relocated`, `closeVeil`)   |

**Vstup do světa**

1. Lobby v klidu stáhne nejdřív figurku, pak mapu, kolize a skupiny `world` a `detail`.
2. `openWorld` ukáže obrazovku a načítá mapu, kolize, skupiny `lobby`, `world`, `detail` a ikony lišty, od M6.5 i oblečení a zbraně
   vlastní postavy (`trackOwnFigure`, [client-armour.md](client-armour.md)).
   Scénu staví předem kolem města (`CharacterSummary.zoneId`). Připojí se, až je vše hotové, nejpozději
   za `PREJOIN_MAX_MS` 10 s. Chybějící soubor se počítá jako hotový.
3. Po `self` se svět staví kolem vlastní postavy: zakrytý svět nic nekreslí a smí stavět až
   `COVERED_BUILD_BUDGET_MS` 40 ms na snímek (jinak jedna dlaždice a jeden sektor).
4. Hotovo = žádná dlaždice ani sektor k postavení, textury země, druhy rostlin v dosahu, rekvizity do
   60 m a vlastní postava. Pak `RenderView.compile()` (varianty shaderů pro cíl post-processingu, ≤ 4 s)
   a dva vykreslené snímky. Nejpozději 15 s po `self` se svět otevře tak, jak je. Čas běží jen se
   snímky, skrytá karta tedy čeká.
5. Obrazovka zmizí za 350 ms a teprve teď se spustí průvodce, pruh oblasti a vstup hráče
   (`App.inWorld`). Potom klient v klidu po jednom dotahuje modely tvorů (`lazy`) a krajů (`region`);
   s úsporou dat prohlížeče ne.

Po 12 s obrazovka řekne, že to trvá déle, a nabídne návrat na výběr postavy. Když se spojení nepodaří,
ukáže místo fáze důvod a návrat nabídne hned (`setProblem`), klient se dál připojuje sám. Obrazovka
údržby je nad ní, dialog ukončeného spojení ji odstraní. Pruh a číslo mají vždy stejnou hodnotu (bez
přechodu) a mizení začne, až když je pruh chvíli plný.

**Výpadek sítě není chyba souboru** (`render/assets/load-retry.ts`): spadlé stažení (síť, 5xx, 429) se
opakuje po 1, 3, 8, 15 a pak každých 30 s, dřív po události `online`, a slib zůstane nevyřízený. Teprve
404 a soubor, který se třikrát nepodařilo načíst, i když server odpovídá (poškozený, blokovaný rozšířením
prohlížeče), znamená trvale procedurální náhradu. Tiché dotahování
proto během výpadku stojí a pak pokračuje stejným modelem.

**Žádné náhrady během načítání** (`medium`, `high`)

- Zástupná scéna (kamenný kruh, bedny) se ukáže jen po `setZoneScene(null)`: zóna bez mapy nebo mapa,
  která se nenačetla. Do té doby je vidět jen obloha.
- Postavy a tvorové: tělo je skryté, dokud model nepřijde; jmenovka, život, kruh i výběr myší fungují.
  Model se prolne za 250 ms, z mezipaměti a v zakrytém světě je tam hned. Procedurální tělo přijde po
  chybě, a když soubor neodpoví `STAND_IN_AFTER_S` 15 s.
- Rekvizity: totéž po modelech. Sektory vegetace vynechají druhy, jejichž modely se teprve načítají,
  a pak se postaví znovu.
- Přepnutí `low` → `medium` za hry nechá to, co hráč už vidí, dokud není hotová náhrada.

**Skok na jiné místo** (oživení, cestovní kámen, GM přesun): když se vlastní postava posune o víc než
`RELOCATE_M` 48 m, `WorldView` to ohlásí před vykreslením snímku a aplikace zakryje svět tyrkysovou
clonou (HUD zůstává). Clona trvá aspoň 250 ms, dokud okolí není hotové, nejdéle 4 s. Při cestování se
zatáhne už posledních 150 ms sesílání.

**Nové spojení během hry** (restart serveru, delší výpadek, `App.restoreWorld`): obraz stojí a případná
obrazovka údržby zůstává, dokud vlastní postava není zpět v hotové scéně (`WorldView.cover`, nejdéle
4 s). Pak obrazovka jednou zmizí. Postava ani minimapa tedy neproblikne.

Naměřeno (Chrome bez hlavy, 1280 × 720, studená mezipaměť, od kliknutí po začátek mizení): 8 Mbit/s
`high` 6,6 s, `medium` 7,7 s (souběžně s druhým měřením), 50 Mbit/s 2,0 s, podruhé 1,2 s, `low` 1,6 s,
zablokované `/game/` 1,7 s, neodpovídající `/game/` 25,9 s. Clona: oživení 0,4 s, cesta na Hvozd 1,1 s.

## Výškový model (§3.3, ADR 0039)

Jediná výška klienta:

```
ground(x, z)  = heightFieldAt(pole, x, z) + cosmetic(x, z)
surface(x, z) = max(ground, pole − 0,15 m, hladina vody buňky)   ← heightAt
```

- `cosmetic` je kosmetický šum M4.3 na mřížce 1 m (koryto potoka −0,6 m, dno brodu, rovné cesty,
  zrnitost podle povrchu). Bez výškového pole (mapa bez `height`) dává `surface` přesně výšky
  M4.3, test to hlídá.
- Hladina vody: vodní buňka u břehu dostane nejnižší sousední souš − 0,15 m (brod, most a lávka se
  za břeh nepočítají), zbytek vody převezme hladinu nejbližšího břehu (prohledávání do šířky),
  otevřená voda (≥ 6 buněk od břehu, jezero) se srovná na 10. percentil hladin svých břehů
  a zamkne se, buňky s dnem nad touto hladinou (řeka vtékající do jezera) si nechají svou.
  Pak čtyři průchody vyhlazení. Řeky tak tečou se svými břehy z kopce, jezero je rovné.
- `heightAt` používají dlaždice terénu, postavy, moby, kořist, rekvizity, ukazatele, značka cíle,
  popisky (jsou na postavách), kamera (W4 `CameraRig.setGround`) i výběr bodu.

## Terén (§10.2)

- **Vzdálená síť:** celé výškové pole (257 × 385 vrcholů po 4 m, části 256 m s ořezem pohledem), barvy povrchů zprůměrované
  přes okolí vrcholu, o 6 cm níž. Kde stojí blízká dlaždice, fragmenty zahodí (maska
  16 × 24 v `DataTexture`), takže se nic nepřekrývá.
- **Blízké dlaždice:** 64 m, do `quality.terrainDetailM` (350/220/140 m) od středu kamery, krok
  1 m do max(96 m, 0,45 × dosah), dál 2 m. Lem visí 1,5 m × krok pod okrajem proti trhlinám.
  Nejvýš jedna dlaždice za snímek (nejbližší chybějící), dlaždice dál než 1,3 × dosah se uvolní.
  Atributy jsou kompaktní: barva, váhy kanálů a `terrainMisc` (sníh, žár, mokro, cesta) jako
  normalizované bajty.
- **Kanály:** jeden kanál na každou odlišnou texturu z `world.yaml` `terrain.layers` (nejvýš 8
  samplerů pro 17 povrchů). Kanál se kreslí ve své základní barvě; kde se barva vrcholu (skutečný
  povrch buňky) od ní liší, převezme barvu vrchol a textura dodá jen světlou a tmavou zrnitost.
  Tak písek, bahno, vřes, popel a sníh barví sdílené textury oblázků, hlíny, lesa a skály.
- **Textury (kolo 1):** druhý, otočený a posunutý vzorek detailu se střídá v ~11 m skvrnách
  (levné „texture bombing“, opakování se nikdy neseřadí do mřížky) až do ~130 m (`terrainPx`
  0,1–0,17 m/px); vlastní světlá a tmavá kresba textury slábne s vzdáleností (60 % od 40 m)
  a barva se tam opírá o paletu, makro vrstvu (`macro_tile_m` 90, síla 0,45) a ±6% posun
  odstínu na 40–150 m. Hranice povrchů jsou měkčí (`blend_noise_m` 6, `blend_sharpness` 4).
- **Šum země:** dlaždice, vzdálená síť a horský prstenec (`GROUND_NOISE_GLSL`) čtou šum jedním vzorkem z malé textury (`noise-texture.ts`, 1 MB, počítá se
  jednou při startu) místo čtyř hashů. Drží přesně hodnoty `wHash` pro buňky −128 až 895, takže všechno s buňkou od 2 m leží, kde leželo; jemnější zrno se
  opakuje po 1024 buňkách a je jiné, ale stejného druhu. Hash se zaokrouhluje jako na kartách Applu: v pár buňkách rozhoduje o skoku z 1 na 0 poslední bit.
  Voda, solné pánve a drobné věci dál počítají (`WORLD_NOISE_GLSL`): `wHash4` počítá čtyři rohy buňky naráz, protože sdílejí řádky a sloupce. Z téže textury čte voda
  jen skvrny široké metry až desítky metrů (`wNoiseSlow`), ne vlny ani nic, co končí ostrou hranou (fáze příboje): na nich by byly vidět kroky filtru.
- **Co bod země nepočítá:** šum široký desítky metrů (makro vrstva, posun odstínu, suché a svěží louky: `vTerrainBroad`) a stín mraků (`cloudShadowPerVertex`)
  spočítají vrcholy, mezi dvěma (1 až 2 m) je to rovná čára. Kde leží jediný povrch (`terrainWhole`), není hranice, tedy ani její šum. Jemné zrno, trsy,
  posun odstínu, sníh, šum říms a zvednutí stínu skal se počítají jen tam, kde nejsou nulové: podmínka se vždy rovná místu, kde výraz sám skončí na nule,
  proto se obraz nemění. Nový výraz piš stejně a do podmínky nebal nic, co sahá dál (praskliny kotle svítí i za světlem na jeho dně).
  Čtení textur ve větvi má vždy vlastní derivace (`textureGrad` z `terrainWorldDx`, `terrainWorldDy`).
- **Shader podle kraje:** `tileLand` pozná z dat dlaždice, co může potřebovat: `old` (sever bez polí), `coast` (louky a břehy pobřeží), `wild` (navíc Slaniska, Vraní
  útesy, pole, sopka a žhavé praskliny), `town` (jako `wild`, místo ohně dlažba a půda města). Každý má vlastní materiál a menší program: i kus shaderu, který se
  v dlaždici nikdy neprovede, něco stojí. Vynechává se jen to, co by v dlaždici nic neudělalo. Kam sahá oheň, říkají `VOLCANO_RECT` a `cracksRect` (`tileBurns`),
  podle nich má dva programy i `low`. Skrytá smítka `terrain:speck:*` drží všechny podoby přeložené už za načítací obrazovkou, jinak by na hranici kraje chyběla
  zem. Další kraj je další program k překladu, proto jsou jen čtyři. Nový kus shaderu, který kreslí i mimo dosavadní meze, patří i do `tileLand`.
- **Pořadí kreslení** (`LAND_ORDER`, `tileOrder`): země se kreslí až po všem, co na ní stojí, nejbližší dlaždice první, pak vzdálená síť a horský prstenec. Stromy, domy a lidé
  zakrývají až třetinu nakreslené země a její shader je nejdražší; takhle karta zakryté body vynechá. Průhledné věci jdou vždy až po tom všem.
- **Efekty:** strmé stěny (normála y pod 0,86→0,7 se šumem: římsy s trávou a sutí) dostanou
  skutečné triplanární mapování skály (váhy |N|⁴, stěny s malou vahou se nevzorkují, takže
  většina pixelů bere 1–2 vzorky), slabé zvlněné vrstvy (žádné drážky kolem kuželů), svislé
  stružky podél vlastní vodorovné osy stěny (bez švu promítání), teple a chladně zbarvené
  minerály, ztmavené pukliny z `fwidth(N)` (ne na cestách), sníh nad 90 m (výš i na strmějších svazích) a na povrchu `snow`,
  žhnoucí pukliny na `ember` (emisivní, pulzují, chytá je bloom na vysoké kvalitě; viz „Žhavé praskliny“), mokro z deště
  (`uWetness`) a u vody ztmaví. Naplno zrcadlí jen kaluž na dlažbě (`terrainMirror`); v dešti, na bahně a na břehu se lesknou jen malé loužičky (`RAIN_GLINT`, `MUD_SHINE`), nikdy celá plocha:
  pod měsícem by z ní bylo bílé pole a byla by vidět síť terénu. Stíny mraků přidává W4 globálně ve fog
  chunku, terén je znovu nenásobí.
- `low`: ploché barvy vrcholů s plochým stínováním (vzhled před M4.3), vzdálená síť jen barvy.

## Horský prstenec a landmarky (§10.4)

- Prstenec od okraje zóny do 384 m za ním (−384…1408 m), jeden mesh 720 × 25 vrcholů bez dat:
  zvlněné podhůří u okraje, masiv stoupá přes 260 m, ostré hřebeny z ridged šumu (celočíselný hash,
  každé načtení stejné). Vysoké zasněžené štíty na severu a západě za Lipovcem, střední hřbet na
  východě, na jihu moře mezi mysy (M6.3, níže). Začíná 10 m uvnitř zóny pod terénem (nejvýš ve výšce okraje pole), takže okraj světa
  plynule přechází v hory a ani v tenkém lemu (ADR 0094) z něj netrčí police. Za vodopády mimo zónu (Lipový vodopád) zvedne širokou polici s útesem.
- Kolo 1: prstenec nemá strop mlhy (`cappedFogFragment` zmizel), mlha je seřazená podle
  vzdálenosti a výšky pro všechny materiály (opar řídne s výškou, `client-atmosphere.md`).
  Radiální kroky jsou nejvýš 10 m (dřív až 30 m, dlouhé žebrované trojúhelníky kreslily
  „stékající“ pruhy), materiál je triplanární (šum i skála; jakmile má terén načtené textury,
  `WorldTerrain.whenTextured` předá prstenci skálu a trávu, `setRingTextures`), tráva na římsách,
  ostrá skvrnitá sněhová čára.
- **Landmarky** do `quality.landmarkViewM`: paprsky cestovních kamenů (jedno instancované volání,
  objevené tyrkysové, ostatní bledé, v noci jasnější, zblízka se ztiší), maják na nejvyšší věži
  Černé Hlásky (sprity, světlo v nočním fondu W4), sopka kolem Popelného kotle (kouř a záře nad ústím, viz „Sopka“; teplo na dně kreslí
  jen shader terénu, uniforma `TERRAIN_CRATER`, viz „Popelný kotel“) a siluety obří jedle,
  vysokých věží, sochy jelena a Velkého oblouku (od 220 m; kolo 1 bez stropu mlhy).
- `WorldScene.setDiscoveredWaystones(body | null)` a `WorldView.setDiscoveredWaystones` přepínají
  barvu paprsků (null = všechny objevené, výchozí a režim fotografie). `playWaystoneAwakening(id)`
  (volá ho W5 při objevu) najde kámen podle id ve world guide: jeho paprsek zezelená do tyrkysové,
  na 4 s se rozšíří a rozzáří (bloom na vysoké kvalitě) a pak se usadí; zároveň spustí výtrysk
  atmosféry `Atmosphere.playAwakening` (W4) a písmo kolem kamene (`awaken` v [client-effects.md](client-effects.md)). `setDiscoveredWaystoneIds(ids)` je totéž co
  `setDiscoveredWaystones` podle id kamenů (volá ho cestování po každé zprávě `discoveries`).
- Konstruktor `WorldView` předá kameře `CameraRig.setGround(landAt)` a `setFooting(heightAt)` (země bez podlah a to, na čem postava stojí, viz
  [client-camera.md](client-camera.md)) a `main.ts` předá vstupu `groundHeight` (klik trefí svah).
- **Kamera 10–90° (M4.14, ADR 0047, `render/camera-rig.ts`):** `apply` počítá vektor „nahoru“
  z natočení a náklonu, takže pohled přesně shora je stabilní a nahoře na obrazovce je směr
  pohledu. Kopec mezi postavou a kamerou pohled nejdřív zvedne (nejvýš `CAMERA_MAX_LIFT` 15°), zbytek
  kameru přitáhne; jak se to tlumí a jak blízko k zemi smí, je v [client-camera.md](client-camera.md). Vlastní náklon a přiblížení hráče (`currentPitch`, `currentDistance`) se tím
  nemění. Přitažená kamera pod 6 m míří na hruď místo na nohy, aby nezmizela hlava.
- **Budovy v nízkém pohledu (M4.14, `render/world/camera-walls.ts`):** pod náklonem
  `WALL_FREE_PITCH` 25° by kamera stála za domem nebo za hradbou. `cameraWallsOf` udělá z domů,
  hradeb, věží, palisád a sloupků brány kvádry, `WorldScene.wallsOnRay` je najde na vodorovném
  paprsku a `CameraRig.setWalls` se přes nízkou zeď podívá zvednutím, před vyšší budovu kameru
  přitáhne (plynule, 10 1/s). Před zdí drží od postavy aspoň `WALL_VIEW_M` 4,5 m: když je za postavou
  méně místa, zůstane před zdí a vystoupá (těsně u zdi asi 8 m, pohled shora), nikdy nestojí za ní ani
  uvnitř. Od 25° výš platí jen průhledné střechy jako dřív, stromy a skály
  kameru neovlivní, během výhledu (`playVista`) pravidlo neplatí.
- **Stinné svahy v nízkém pohledu (M4.14, `shadeLiftGlsl` ve `shader-chunks.ts`):** strmá skála
  si i ve stínu drží vlastní barvu. Od 45–130 m se modrá obloha v jejím stínu nahradí neutrálním odstínem
  kamene (`SHADE_ROCK_HUE`) a přidá se odražené světlo s kontrastem spár a říms; do 300 m kryje strmou
  stěnu nejvýš 20 % mlhy (`SHADE_FOG_CAP`) v šedohnědém tónu, do 520 m přejde v běžnou mlhu. Jinak měly
  útesy při náklonu 10° barvu oblohy. Používá ho terén i horský prstenec, síla jde podle světla denní
  doby, v noci se odstín vrací k modré (`wNightLights`). Mlhu osvětlených stěn omezuje také.
- **Stinná strana postav (M4.14, `figures/shade-fill.ts`):** materiály hráčských postav dostanou tam,
  kam nesvítí slunce ani měsíc, slabé světlo ve své barvě (`SHADE_FILL` z intenzity směrových světel,
  silnější směrem k pozorovateli). Platí jen ve scéně s mlhou, tedy ve světě; lobby a okno Postava mají
  vlastní světla.
- **Jména v davu (`label-layout.ts`, `nameplate-declutter.ts`):** jméno jiného hráče nebo bota (`crowd`) popojde nahoru nejvýš o `CROWD_CLIMB_PX` (72 px, dva řádky).
  Kde není místo, na chvíli zmizí (`label--no-room`, aspoň 0,4 s) a už ukázaná jména mají přednost, takže neblikají. Vybraný cíl a kdo právě
  mluví, jméno má vždy. Jména botů ustupují i tvorům. Dřív se padesát jmen naskládalo do věže až 240 px nad hlavy (hlášení z 24. 12.).
- **Jmenovky shora (M4.14, `nameplate-declutter.ts`):** od náklonu 65° do 90° se jmenovka hráče
  a tvora odsune po obrazovce nahoru o promítnutý poloměr těla. **Posun obrazu**
  (`RenderView.setViewShift`, `setViewOffset`) uvolní vlastní postavu zpod okna Postava.
- **Tmavé látky (M4.14, `OUTFIT_TOE` v `figures/outfit-tint.ts`):** nejtmavší tóny oděvu se mírně
  zvednou, takže černé kalhoty mají záhyby ve hře, v lobby i v okně.

## Voda (§10.5)

- Jedna plocha nad všemi vodními buňkami (rozšířenými o buňku ke břehu) ve výšce jejich hladiny.
  Atribut `waterDepth` (0 na čáře vody → 1 v hloubce: menší ze skutečné hloubky a vzdálenosti od
  břehu, souš pod okrajem záporná) a `waterFlow` (směr po spádu hladiny × rychlost, rovná voda se
  pomalu sune k jihu, z = peřeje).
- **Brody (M4.17)** leží pod stejnou hladinou jako voda kolem: `floodFords` (`terrain-heights.ts`) dá každé buňce
  brodu hladinu nejbližší vody a dno nejvýš 0,3 m pod ní. Cestu ukazují ploché kameny (`world/ford-slabs.ts`, mřížka
  1,6 m, poloměr 0,58–0,84 m, vršek 5–9 cm nad vodou, jen z buněk `ford`, bez kolize); postavy stojí 10 cm nad hladinou, takže i kroužek
  výběru leží na kamenech. Každý kámen má vlastní obrys, náklon, odstín a někdy mech; brod je jeden mesh na blok 128 m. Vztyčené kameny
  do 6 m od brodu mají červenou stuhu, podle ní se pozná vstup (mluví o ní i úkol Jelen na ostrůvku).
  Platí pro Kamennou lávku, Olšový brod i brod v úžlabině, na všech kvalitách.
- **Břeh (M4.17):** čára vody i dno pod ní berou jednu rozmazanou masku (`world/shore-soft.ts`, `TerrainHeights.soft`),
  dno od ní klesá pozvolna. Dřív padalo po hranách buněk 1 m a u břehu stála tmavá pilovitá stěna.
  Rovnost vody hlídá `water-level.test.ts` nad skutečnou mapou.
- **Voda pod mosty a moly (M4.17, `world/under-decks.ts`):** buňky `bridge` a `boardwalk` pod rekvizitou `bridge` nebo `dock`, které mají
  vodu z obou stran, jsou pro vodu brod (`TerrainHeights.covered`, `waterGround`): jedna hladina bez přerušení a dno pod ní. Kolize, typ
  povrchu i výška postavy (`surfaceAt` = výškové pole) zůstávají mostu. Povalového chodníku a moře se to netýká. Deska mola leží
  přesně tam, kde se po ní chodí (`propBaseY`).
- Ústí řek do jezera se rozšiřuje (map-gen).
- Shader: barva podle hloubky, pěna u břehu a bílá voda na peřejích, vlnky unášené tokem (dvě fáze
  se prolínají, textura se nikdy neroztahuje), odraz oblohy podle Fresnela (barva mlhy atmosféry
  k hlubšímu zenitu, měkké mraky), sluneční třpyt (ostrý odlesk a kulaté jiskry), dešťové kroužky
  při `uWetness`. Bez `waterDetail` průsvitná voda M4.3. Na předvolbách bez `waterAnimated` vlnky
  zamrznou.
- **Bod vody se ptá jen na to, co na něm může být vidět:** každý šum pěny, peřejí, řeky, příboje, čepic i třpytu je v podmínce, která platí jen tam, kde
  by jeho výsledek něco změnil (hloubka, vzdálenost od břehu, velikost bodu, směr ke slunci). Kdo přidá další, dá ho do podmínky také a derivace
  (`dFdx`) spočítá před ní. Sklon vlnky bere tři výšky z rohů jedné buňky (`wNoise3`) a stín mraků se počítá jednou pro světlo i třpyt (`SUN_CODE`).
- Vodopády: viz [Vodopády z hor](#vodopády-z-hor) a vodopád pobřeží níž. Společná je tříšť (jedny body pro všechny, aditivní, slábne s mlhou
  a vzdáleností), mlžné sprity a na vysoké kvalitě duha u Bílé stužky, když slunce svítí do zad kamery.

### Vodopády z hor

Hráč z terasy hradu viděl Bílou stužku jako tenkou plachtu ve vzduchu dvacet metrů před útesem, mezi dvěma balvany, a k její hraně nic neteklo.
Výškové pole má vzorek po čtyřech metrech, takže stěna vysoká 40 m se o deset metrů zaklání, a vodopád nakreslený v místě rekvizity visel před ní.

- **Rekvizita `waterfall` říká jen, kam se dívá, jak je široký a o kolik nad jejím místem je hrana. Skálu za ní si hledá klient** (`planCliffFall`): hrana leží co nejdál
  vzadu, kde voda ještě padá volně před zemí a nedopadne na římsu v půli stěny. Mapa se kvůli tomu neměnila.
- **Voda odněkud teče.** Na hranu přichází potok: u dolního stupně Bílé stužky od paty horního (`above`, vodopád do 90 m za ním, který padá stejným směrem), jinak
  z pramene 15 m za hranou. Koryto nikdy neteče do kopce ani strměji než 1,3. Kde do 1,5 m před patou leží tůň, padá voda
  na její hladinu a dál nic neteče (Bílá stužka, její tůň leží u paty útesu, `RIBBON_POOL` v map-gen). Jinak jde od paty mělký potůček k nejbližší vodě (`brook`, Lipový vodopád): je po kotníky a kolem něj leží
  jen ploché kameny do 45 cm.
- **Skála** (`buildFallCliff`) je jedna síť přes zem: koryto s břehy, zářez v hraně, stěna do 3,5 m za padající vodou a pilíře vedle ní. Stojí jen na zemi, kterou mapa
  zavřela, 0,7 m před první průchozí buňkou končí a do tůně nesahá. Po stranách se v každé výšce vrací dozadu do hory (`crest`, `WRAP_M`), nikdy nestojí jako plášť před ní,
  a k okraji přebírá vzhled útesu: normálu země pod sebou i její kámen (atribut `cragLand`, `merges` v `brokenRockMaterial`), takže nemá čáru, kde končí. Za okrajem zóny leží na trojúhelnících prstence (`landWithMountains`). Tvary bloků a materiál má společné
  se skálou pod hradem (`broken-rock.ts`); na `low` je v zóně bledá jako terén, za okrajem hnědá jako prstenec.
- **Voda** je síť a shader pobřeží (`buildCoastFall`) s `FALL_OF_MOUNTAINS`: z boku splynou prameny v jednu bílou (jinak řada teček), na `low` není černá, a když kamera stojí
  mezi vodou a skálou, je z ní jen závoj, aby bylo vidět vlastní postavu. Potok visí přes hranu jazykem, který se ztratí mezi prameny, a po peřeji zůstává bílý, aby se voda na hraně
  nelámala. Prameny končí až v zemi, na kterou padají.
- **Pěna u paty** (`waterfallPool`, `foamLevel`) leží na zemi nebo na hladině tůně (`landOrWater`) pod všemi prameny, na skálu za nimi vystoupí nejvýš 0,6 m a k břehu řídne.
- **Potůček** leží na zemi tak, jak je nakreslená (`drawnLand`: trojúhelníky po metru jsou nad výškou `landAt` až o dlaň), proto jím neprosvítá žádný kámen; v nejhlubší prohlubni má 46 cm.
  Tráva a kytky v něm ani v pěně nerostou (`Waterfalls.isWet` → `coverContext`).
- **Stromy a balvany, které přidává klient,** v cestě vody ani na její skále nestojí (`fallCorridor` v prstenci i v rozptylu). Strom, který má mapa, zůstává.
- **Cena:** Bílá stužka 8,5 tisíce trojúhelníků skály a 4,2 tisíce vody s pěnou, Lipový vodopád 3,9 a 2,2 tisíce. Blízké vodopády mají společnou síť skály, vody a pěny, takže kreslicích
  volání je o jedno až dvě méně než dřív (white_ribbon 140 → 138, 0,805 → 0,820 M trojúhelníků i se stíny).
- Hlídá `cliff-fall.test.ts` nad skutečnou mapou: skála za vodou po celé výšce, koryto pod každým metrem potoka, nic nad průchozí buňkou ani tůní,
  okraj skály vždy v hoře, pěna pod každým pramenem a potůček nikde pod zemí.

## Vegetace (§10.6)

| Pásmo    | Vzdálenost sektoru od středu kamery | Vzhled                                                        |
| -------- | ----------------------------------- | ------------------------------------------------------------- |
| blízko   | do `treeLodDistanceM`, nejvýš 180   | GLB blízké varianty, jedna instancovaná sada (vrhá stíny)     |
| střední  | do max(110 m, 0,4 × `propViewM`)    | GLB vzdálené varianty, bez nich procedurální detail           |
| daleko   | do `propViewM`                      | procedurální kapky (≤ 30 trojúhelníků), prořídnutí až na 35 % |
| skořápka | do konce mlhy                       | koruny lesa: jeden sloučený mesh na sektor                    |

- Kolo 1: sdílený rozptyl má masku hájů `groveDensity` (mřížkový šum 80 m a 31 m,
  `@ronnage/shared`): v jádrech hájů 60–75 % slotů se stromy (a jen stromy, větší o čtvrtinu),
  mezi nimi skoro prázdné louky; map-gen blokuje kmeny stejně (mapa přegenerovaná). Klient
  navíc kreslí jen ozdobu na buňkách, kam nikdo nevkročí: jehličnany na zablokovaných svazích
  pod 78 m (normála y 0,6–0,95; popel suché stromy, jezero břízy, blata nic), balvany u pat
  útesů a průchozí keře na okrajích hájů (pás jádra 0,06–0,45, mimo starou úžlabinu).
- Rozmístění je sdílený `scatterCell` (`@ronnage/shared`, semínko `SCATTER_SEED`) se stejnými
  dotazy na povrch a biom jako map-gen, takže strom stojí přesně tam, kde map-gen zablokoval kmen.
  Na útesech (normála y < 0,7) se nic nekreslí (jsou neprůchozí, kolize se nemění). Neprůchozí les
  v Šerém hvozdu a Černých olšinách klient vyplní ozdobnými stromy po 6 m (podle kolizní mřížky,
  kterou si scéna načte z build modulu sama, nebo ji předá `WorldView.setCollisionGrid`).
- Ručně umístěné stromy, keře, kameny a rákosí mapy (celá stará úžlabina) kreslí také tato vrstva
  se stejným umístěním jako dřív (`instancedPlacement`, odstín podle indexu); vrstva rekvizit je
  vynechá (`PropLayerOptions.skipModels`). Úžlabina tak místo stovek volání po 32 m kusech zabere
  pár sloučených sektorů.
- Střední a vzdálené pásmo je jeden sloučený mesh na sektor (jedno volání, ořez po sektorech).
  Rostliny, které kreslí blízká sada, shader sloučeného sektoru zhroutí do bodu
  (`plantNear`), druhy bez blízkého vzhledu se nikdy neskryjí. Blízká sada bere jen hotové sektory, proto
  ji přestaví i **každý dostavěný sektor v dosahu** (M6.3): dřív po vstupu do hry nebo cestě kamenem chyběly
  stromy kolem stojící postavy, i když kmeny blokovaly, a objevily se až po několika krocích.
- **Vzdálená podoba se v blízkou mění bod po bodu (`plant-forms.ts`, střední a vysoká kvalita):** posledních 7 m před okrajem blízkého kruhu
  (`CHANGE_M`; strom a kámen do `treeLodDistanceM`, keř a rákosí do 26 m od kamery) kreslí obě podoby opačný vzorek, takže rostlinu pokryjí vždy právě
  jednou. Podíl dává jen okamžitá vzdálenost rostliny, proto stojící postavě nic nebliká a cesta zpět vypadá stejně. Stejnými metry stromu vyroste od paty
  stín a začne se hýbat. Blízká sada se přestaví po 1,5 m (kamera 3 m) a sahá vždy o tolik dál, takže přestavba není vidět; kde je plná
  (`NEAR_MAX`), jde poloměr plynule s ní (`nextReach`).
  - **Obě podoby musí mít stejnou barvu.** Impostor na sebe nevrhá stín, proto mu přímé světlo na odvrácené straně ubírá `OWN_SHADE` podle druhu. Keř a rákosí se
    při pohledu shora zakloní a zvětší jako vejce své velikosti. Tmavé listy keře zezelenají mezi 19 a 33 m od kamery, u modelu i u obrázku stejným
    předpisem (`GREEN_BUSH_M`, `greenLeaves`), proto ve 26 m není výměna vidět.
    Kdo změní modely, světlo nebo `softenFoliage`, změří obě podoby znovu.
  - **Sektor nic nemění naráz:** s impostory kreslí ve středním i vzdáleném pásmu tytéž rostliny, kameny vždy jako vzdálené GLB. V dálce ubývají po jedné podle
    pořadí a vlastní vzdálenosti (`farShare`: na střední od 50 do 110 m na 67 %). Naráz se dál mění jen skořápky korun za `propViewM`.
- **Průhled korunami (M6.3, `see-through.ts`):** strom ustoupí **celý**, když kmen nebo koruna zasahuje do kužele
  od kamery k postavě (u ní široký 9,5 m), k vybranému cíli nebo k mobovi, který na postavu útočí (3,5 m, nejvýš čtyři,
  `MobFigures.collectFoes`), a také když stojí do 12–16 m **před** kamerou (strom za
  ní nic neskrývá, zůstane celý i se stínem, který hází do záběru; `BEHIND_M`). Z koruny zůstane 12 % pixelů, kmen se
  **rovně uřízne**: zbude pařez s kořeny a světlým kotoučem s letokruhy. Keře, rákosí a běžné kameny
  zůstávají celé (`SEE_LOW_M`). Podíl se počítá z paty rostliny (střed nejnižších bodů
  modelu, ne jeho počátek), nic se neřadí a nestojí to volání navíc. Kruh cíle se otevírá plynule (`lookThrough`). Co stojí za
  postavou, zůstává. Jen do 46 m od kamery (záběry krajiny se nemění), v celém světě a na každé kvalitě.
  - **Kotouč pařezu** (`tree-stump.ts`): dodaný kmen je dutá slupka kůry, proto dostane každá síť s materiálem `Bark` víčko přes
    průřez 0,45 m nad nejnižším kořenem (× měřítko stromu = 0,5–0,9 m). V celém stromu ho nikdo nevidí. Nahoře shader kůru zahodí,
    nic se nestlačuje: dřívější „pokles“ složil kořeny do hvězdy jako spadlý stan. Sloučené stromy (nízká kvalita) svou velikost
    v shaderu neznají, jejich kmen klesne na 0,7 m i s plochým vrškem (`sinks`).
  - **Stín ustupujícího stromu se stáhne k pařezu** (`treeShadowMaterial`, vlastní hloubkový materiál), nikdy nezmizí naráz a nikdy se nerozpadne
    na vzorek (ležel na zemi jako síť). Koruna a kmen ustupují při běhu asi 0,4 s (`SEE_CROWN`), stín začíná dřív a končí později (`SEE_SHADOW`), oba rovnoměrně.
    **Dlouhý přechod platí jen za pohybu:** když postava i kamera stojí, stáhne se za 0,9 s na krátký (`SEE_REST`, `wSeeMotion`), jinak by kolem stojící
    postavy zůstávaly stromy jako síť. Kmen se ve stínu stahuje k okraji pařezu (`PlantForm.stem`), ne do středu, jinak by pařez ležel ve vlastním stínu.
    Světlý řez se objeví, až když kmen nad ním mizí (`SEE_PALE`).
    Velikost stínu dává jen `seeShadowSize`; další důvod, proč má být menší, je tam další činitel. Koruna si bere vlastní odstín z téhož staženého
    místa (`seeLightPlace`), proto při tom nezesvětlá. Podíl se počítá z kamery hráče (`SeeThrough.eye`): `cameraPosition` je při kreslení stínů slunce.
  - **Jak moc strom ustoupil, je jedno číslo pro celý strom:** blízkým stromům ho jednou za snímek spočítá procesor (`treeGone`, `giveWay`
    v `scatter-layer.ts`) a shader ho dostane v barvě instance: x = odstín, y = kolik je pryč, z = velikost stínu (`NEAR_SEE_COLOR`). Dřív se na totéž ptal
    každý vrchol, a ve stínech znovu. Barvu instance blízkého stromu proto nikdo nesmí číst jako barvu. Sloučené stromy nízké kvality
    počítají dál ve vrcholech (`seeTreeShare`), obě znění drží stejné vzorce: měň obojí.
  - **Listy, kmen a nízké rostliny mají každý svůj program** (`WindPart`, `SeePart`): co se rostliny netýká (letokruhy listů, kruhy kmene, průhled keře), v něm není.
  - **Blízká sada se kreslí před zemí** (`NEAR_ORDER`): body země jsou drahé a co koruna nebo kmen zakryje, se nepočítá.
  - **Otázka „patří tento bod do kruhu?“ byla nejdražší na celém snímku** (listy leží v mnoha vrstvách): bod listu se ptá, jen když na něj kruh dosáhne
    (`vSeeReach`, rezerva je velikost největšího listu modelu, `leafReach`) a strom není celý pryč. Obraz je bod po bodu stejný, mýtiny na střední kvalitě 13,2 → 10,8 ms a bažina 14,1 → 11,3 ms (Mac, 1080p, celý snímek).
- **`flat` hodnoty bere karta z prvního rohu trojúhelníku** (`render/flat-shading.ts`, `WEBGL_provoking_vertex`): WebGL jinak chce poslední, a prohlížeč
  ve Windows pak každý takový trojúhelník (rostliny, impostory, kameny, domy) prohání geometry shaderem. Hodnota `flat` proto musí být ve všech třech
  rozích stejná.
- Vítr: posun ve světových souřadnicích po matici instance, roste s výškou nad kotvou (`h^1,5`),
  pomalý závan a rychlé chvění listí, směr a síla z `uWind` atmosféry plus stálý vánek. Přepínač
  `quality.vegetationWind` (bez rekompilace). Stíny se nehýbou.
- Nejvýš jeden sektor za snímek (výpočet, nebo stavba meshe). GLB varianty druhu se načtou, až se
  jeho sektor přiblíží na 400 m (líná skupina `region`).
- Entity, které vstoupí do AOI, se 0,4 s vynořují (zvětšení ze 72 % a výstup zpod země, jmenovka
  se rozsvítí).

### Popelný kotel (M4.17)

- Pukliny kreslí jedna čistá funkce `craterCrack` (`@ronnage/shared`): mapa z ní maluje buňky `ember`, klient z ní při startu upeče
  texturu vzdáleností (`world/crater-net.ts`, 384 × 384, `TERRAIN_CRATER_NET`, druhá polovina kanálů patří sopce), takže čáry jsou tenké a nepřerušené z každé dálky.
  `low` je maluje oranžově bez záře. Čára svítí jen tam, kde ji mapa opravdu maluje (`alive` od 0,5).
- Dno ke středu tmavne (`CRATER_CHAR`) a slabě žhne (`CRATER_LIGHT`), nad ním stoupají jiskry (`world/crater-embers.ts`, jedno volání, do
  150 m). Vstup hlídají dva ohořelé kameny a větev puklin, která vybíhá průrvou ven.
- **Skála ve vlastním stínu:** `shadeLiftGlsl` platí ve dne i zblízka (`SHADE_NEAR`, `SHADE_NEAR_BOUNCE`), stěna u Orlí římsy byla v poledne
  černá díra. V noci se nic nemění.

### Sopka

Popelný kotel je spící sopka: rozlomený kužel, do kterého je z tábora U Hlásky i z vrcholu Černé Hlásky vidět vylomenou stranou (Kotelní průrvou). **Dřímá, nevybuchuje:**
všechno, co svítí, se jednou za `breath_s` pomalu nadechne a zase pohasne, a žádný text netvrdí, že oheň je mrtvý nebo že se blíží výbuch.

- **Tvar** je ve výškách mapy (`tools/map-gen/src/volcano.ts`, [maps.md](../maps.md#sopka-kolem-popelného-kotle)), klient ho jen kreslí. Nic se tím nezavřelo ani neotevřelo.
- **Kudy tekla láva a kde prosvítá oheň** říká jedna čistá funkce `volcanoLook` (`@ronnage/shared`, `volcano.ts`) pro terén i pro atlas: deset starých proudů, žíly v osmi
  z nich a **lávové srdce**, jezírko pod krustou ve výklenku zadní stěny. Všechno končí v zavřené skále aspoň 1,2 m od místa, kde se dá stát (`volcano.test.ts` v map-gen):
  co svítí, to pálí, platí dál. Nad jezírkem visí po stěně **jazyk staré lávy** (`heart.fall`, `heartFallGlsl`): nahoře pod kouřem úzký, dole široký, černá krusta s ohněm ve spárách,
  který se dolů sune sotva znatelně. Stěna je skoro svislá, proto jeho tvar počítá shader z výšky; žíla z půdorysu by se na ní roztáhla v rovný pruh.
- **Tmavý čedič, spálená skála pod hřebenem, proudy a žíly** jsou jen barva v shaderech terénu (`volcanoColorGlsl`, `volcanoGlowGlsl` v `world/crater-net.ts`) pro blízké dlaždice, vzdálenou
  síť i `low`. Světlo a tma skály zůstávají, mění se jen odstín, takže tu není žádné volání kreslení ani trojúhelník navíc. Mimo sopku stojí jedno porovnání, v průrvě a na dně nic
  z toho neplatí. Balvany na sopce jsou černé (`bombShade` ve `volcano-wall.ts`). Na popelu pod stěnou, kde se chodí a loví i v noci,
  je to jen odstín (`coneOpen`). Na holé stěně nic neroste ani neleží (`onVolcanoWall`): balvan by pod hřebenem visel ve vzduchu.
- **Z dálky** (z Hlásky, nad 220 m) kreslí horu vzdálená síť. Její hřeben je široký jeden vzorek výšek, proto má čtverec 256 m kolem sopky vždy krok 4 m (`FAR_FINE`, `farStrideAt`),
  i když zbytek kraje má na `medium` a `low` 8 m: jinak se roztrhal na samostatné špičky. Stojí to 6 144 trojúhelníků a žádné volání. Světlo stěny bere z nakreslených trojúhelníků (`CONE_FACETS`).
- **Kouř** (`world/volcano.ts`) je jedno volání kreslení na každé kvalitě: obláčky otočené ke kameře, které stoupají ze srdce v zadní stěně, tedy nikdy mezi kamerou a bojem na dně. Naklání se
  podle větru (`uWind`, za otočením větru se táhne pomalu), v noci ho zespodu osvětluje kráter. První instance je záře nad ústím, jen pro kameru dál než asi 90 m. Žádné světlo, žádná textura.
  Kouř se na `low` neořízne na konci výhledu (320 m), z Hlásky je proto vidět i tam, kde hora sama zmizí v mlze.
  „Nízká“ a „Šetřit baterii“ kreslí jen `puffs_cheap` obláčků. Ze strany průrvy leží kouř před zuby hřebene (`CLING_M`), jinak by ho rozřízly.
- **Popel:** vločky kolem kamery do `ash.radius_m` od středu jsou ve stejném volání jako jiskry (`world/crater-embers.ts`).
- **Čísla vzhledu** jsou v části `volcano` souboru `content/visuals/world.yaml` (nepovinná: bez ní je tu kráter bez barev, kouře a popela).
- **Cena** (střední kvalita, 1373 × 922, Mac, bez omezení na 60 snímků, proti vydání 20261226.1700): v průrvě 3,60 → 3,72 ms, u tábora 3,91 → 4,12 ms, ze západu 3,43 → 3,46 ms,
  v noci v kotli 2,93 → 3,04 ms na snímek, z Hlásky beze změny; nejvýš o 1 volání a 7 500 trojúhelníků víc.
- **Kamera na dně** má stejně místa jako dřív: vnitřní stěna se do 48 m od středu nezměnila.

### Žhavé praskliny (M4.18)

Žhavá zem pálí ([hazards.md](hazards.md)), proto platí **co svítí, to pálí, a co je tmavé, nepálí**:

- V pustině kreslí záři jen buňky `ember` samy (`world/crack-field.ts`). Při stavbě terénu se z nich upeče jedna textura vzdáleností (3 body na
  metr, jen obdélník s prasklinami, asi 1,1 MB): čára vede středem každé buňky k sousedním a je vyrovnaná nejvýš o 0,2 m, aby nelezla po
  schodech. Shader z ní dělá pás 0,5 m na každou stranu, žhavé jádro s roztřepeným okrajem, slabou záři a ohořelý lem. Do M4.17 kreslil
  bloudící čáry v pruhu až 6 m kolem buněk. `low` kreslí tentýž pás barvou. Žádné volání navíc.
- `crackGlow` v TypeScriptu je stejný vzorec jako GLSL (`crackGlowGlsl`), kdo mění jeden, mění oba. Test nad skutečnou mapou: střed každé
  buňky svítí a nic nesvítí dál než 0,8 m od buňky.
- **Popálení** (`combat_events` s `hazard`): `WorldView.showBurn` → podoba `burn` ([client-effects.md](client-effects.md)), jiskry a obláček kouře u nohou
  každé postavy na dohled, na `low` jen pár jisker. Číslo „−35“ je červené u vlastní postavy, jinak malé. V HUD viz
  [client-hud.md](client-hud.md).

### Lesy a svahy po M4.17

- **Skupiny stromů:** v Šerém hvozdu a Černých olšinách stojí stromy ve skupinách mimo oblasti mobů (`standDensity`, `@ronnage/shared`). Klient
  pod nimi ztmaví zem (`STAND_FLOOR` v `terrain-tiles.ts`) a dá tam pětkrát víc kapradí a hub (`standShare` v `ground-cover.ts`). Od M6.4
  se obojí řídí měkkou podobou `standFloor` (`stand-floor.ts`), která u oblastí mobů, u okraje lesa i hustého pruhu doběhne asi na 14 m, jinak
  ležely na trávě tmavé obdélníky. Kmeny (kolize) drží dál tvrdé pravidlo.
- **Žádné hladké koule:** co nekreslí blízká sada, je v celé zóně impostor stejného vzhledu (dřív jen na pobřeží); pod blízkou sadou se složí.
- **Kdo je vidět skrz (`see-through.ts`):** strom ustoupí i tehdy, když má kmen vedle postavy nebo těsně za ní a větve jí visí před hlavou
  (`BOUGHS`, úzký kužel). Balvan, který postavu, cíl nebo útočníka zakrývá, zprůhlední celý a rovnoměrně (`dissolveRock`, zůstane 46 % bodů); díru
  mít nesmí, model je dutá skořápka a bylo by vidět dovnitř. **Nic do 1,5násobku výšky postavy (`SEE_LOW_M` 2,7 m)
  neustupuje nikdy** (rozhodnutí majitele): keře, rákosí a běžné kameny zůstávají celé.

- Výplň „houštin“ je pryč (neprostupný les v mapě už není). Ozdobné stromy svahů a balvany skal platí v celé zóně podle
  pravidel pobřeží: ne na písku a bahně, ne napůl na volné zemi, nic nelepí na stěnu (`LEDGE_NORMAL_Y`). Co se kreslí jako
  pevné, hlídá `solid-props.test.ts` nad skutečnou mapou.
- Balvany stěn a jejich pat nevrhají stín (záporný odstín v datech sektoru): terén žádný nevrhá, takže jejich stín ležel jako
  tmavá skvrna na dně kotle.
- Strom, který ustoupí postavě, nakonec ztratí celý stín kromě stínu pařezu; prořídlý stín ležel na zemi jako síť. Od 30. 12. 2026 se stahuje plynule.
- Květy vřesu jsou drobné, v řídkých skupinách (dřív půlmetrové růžové kaluže).

## Tvorové M6.2

`creatures.ts` má procedurální náhrady sedmi nových modelů mobů: had (stočené články, zvednutá
hlava), žába (široké tělo, velké oči, skákací nohy), vosa (vznáší se metr nad zemí, pruhovaný
zadeček, bzučící křídla), srna, jelen (větší, s parožím), liška (huňatý ocas se světlou špičkou)
a býk (hrb a rohy). Kreslí se, dokud nejsou GLB tvory skupiny `region`, a na nízké kvalitě vždy.

## Tvorové, kteří jsou lidé (R2.2)

Mob s `appearance.model: person` (Popeláři, [R2 §11.2, §14.3](../milestones/R2.md)) je oblečená postava z M6.5 ([client-armour.md](client-armour.md)): tytéž
soubory, jedna síť. Drát o tom neví: klient ho pozná podle `templateId` v `RenderCatalog.people` (`mobPersonOf`).

| Soubor (`render/`)                                        | Co v něm je                                                                                                   |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `figures/mob-person.ts`                                   | `mobPersonLook`: obsah → `CharacterLook` se sazemi na kůži (`skin_color`) a s klipy navíc (`acts`)            |
| `figures/person-mob-figure.ts`                            | `PersonMobFigure`: `CharacterFigure`, šátek, póza sesílání, rána dovednosti, útěk                             |
| `figures/mob-body.ts`                                     | `MobBody`: co po těle chce `mobs.ts`, ať je to `CreatureFigure`, nebo člověk                                  |
| `figures/flight.ts`                                       | kudy a jak rychle uteče (čisté funkce); volnou zemi zná z `figures/free-ground.ts`, kam ji dá funkce `people` |
| `figures/scarf.ts`                                        | šátek přes ústa na kosti `Head`, jeden malý mesh; po porážce odletí a leží                                    |
| `shout-bubbles.ts`, `features/people/`, `voice/shouts.ts` | pokřiky: kdy, čí a co; slova v bublině nad hlavou, hlas přes `audio.speak`                                    |

- **Lehčí hlava** (`body_*_lite`, vlasy `_lite` jen bez kápě: střih pod kápi má jednu podobu). Změřeno napřed, „Střední“, 1373 × 889, Mac mini M4, chodící dav na
  louce u Ležení, čas grafiky navíc proti prázdné louce: 20 brouků 0,14 ms, **20 Popelářů 0,43 ms**, 20 oblečených postav s plnou hlavou 0,73 ms, 50 takových 1,78 ms.
  Trojúhelníků o třetinu méně než u plné hlavy, práce procesoru stejná jako u brouků.
- **Nikdy nevypadá jako hráč:** šedá kůže, šátek, červená značka agresivního tvora a jméno tvora; střely má žhavé (`foe_bolt`), ne tyrkysové.
- **Klipy** `content/visuals/characters.yaml` `people`: `attacks` podle zbraně (kladivo oběma rukama), `cast` = póza po celé sesílání, `skills.<id>.cast|strike`. Jsou ve dvou
  souborech `anim_fight_1|2` (skupina `lazy`, animace se nikdy nestahují dopředu), přijdou s prvním z nich na obrazovce. Chybějící klip = rána třídy. Rána dovednosti je
  ta do 0,7 s po konci sesílání.
- **`defeat: flee` je jen obraz.** Server řekne `dead` jako vždy, tělo i kořist nechá na místě a po `corpse_s` (4 s) je uklidí. Klient: 0,4 s ruka u šátku a šátek letí, otočí se,
  1,35 s běží 6,5 m/s pryč od toho, kdo ho porazil (`beatenBy`: funkce `people` si místo útočníka zapíše z `combat_events`, které přijdou
  dřív než stav; kdo sesílá, neotáčí se, a útočník tak bývá za ním; když ho nikdo neviděl, od toho, komu čelil), a zmizí v kouři (`smoke_out`). Když je za ním zeď, strom nebo voda, vybere
  nejlepší poměr volných metrů a otočky (`worthOf`: 35° až 140°, kolem toho, kdo ho porazil, jen když jinudy skoro nic nevede). Během toho nemá
  jmenovku a nejde na něj kliknout, klik patří kořisti a zemi; `MobFigures.position` drží místo, kde padl (`fled`: kruh výběru kolem prázdného
  místa neleží), poslední slova běží s ním (`runningAt`). Kdo přijde do dohledu už poražený, není vidět vůbec. Nezazní ani zvuk smrti
  (`features/combat`), jen kouř, a rámeček cíle místo „Bez života“ řekne „Na útěku“ (`SkillHudSource.targetFled`).
- **`defeat: fade` (R2.4)** má jen ten, kdo je oheň: praskliny žhnou v těle, vstává od nohou nahoru, poražený poklekne a zhasne. Pak je `out`: žádná jmenovka, kruh ani klik
  ([client-encounters.md](client-encounters.md#strážce)). Jeho slova nemají náhodu, ale okamžik (`callOfFight`).
- **`low`:** procedurální postava v barvách `wardrobe.low` se šátkem, uteče stejně a vybledne.
- **Pokřiky** (`voices.calls`): jeden z `fight`, když si najde nepřítele (`targetId` z 0), s pravděpodobností `chance`, do `radius_m`, a pak je `gap_s` ticho; `flee` po porážce vždycky.
  Hlas nepřeruší jiný pokřik ani člověka, který s hráčem mluví, slova se ukážou i tak. Kdo přišel do dohledu uprostřed boje, nic neříká.
  Věty, když postavu ztratí z očí, porazí, nebo jim uhasí oheň: [client-voice.md](client-voice.md#slova-vedle-boje).
- **Kontrola pohledem:** `?debug=photo&foes=ash_stoker,ash_master` ([client-photo-mode.md](client-photo-mode.md)).
- Testy: `figures/{flight,person-mob-figure}.test.ts`, `voice/shouts.test.ts`, `features/people/feature.test.ts`, scéna `client-popelari`.

## Tvorové s domem (P2)

Krabi v kbelících, Pan domácí a jejich odchod: `figures/tenant-figure.ts` a `figures/roofs.ts`, popis [client-shoals.md](client-shoals.md). Bdělí jsou lidé jako Popeláři, jen se šálou, lucernou, bidlem nebo pytlem a místo do kouře utíkají do mlhy.

## Lidé (M6)

Postavy, se kterými se mluví, jsou statický obsah buildu (`__NPC_GUIDE__`), ne entity ze stavu. Vrstva
`render/npcs.ts` (`NpcFigures`, rozhraní `NpcLayer` z `npc/contracts.ts`) je drží podle zóny
(`WorldView.placeZone`), aplikace s nimi mluví přes `render/npc-world.ts` (`attachNpcWorld`). Okna
rozhovoru a obchodu popisuje [client-npc.md](client-npc.md).

| Soubor                                            | Co dělá                                                                                                                                       |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `npcs.ts`                                         | kdo má postavu (6 / 10 / 12 nejbližších do 40 / 60 / 80 m podle kvality), natočení, úroveň animace, stíny, lucerny, připravenost pro načítání |
| `figures/npc-look.ts`, `npc-figure.ts`            | vzhled z obsahu, model, smyčky a gesta                                                                                                        |
| `figures/character-merge.ts`, `person-cloth.ts`   | sloučení devíti meshů do dvou, barvy látky ve vrcholech                                                                                       |
| `figures/garments.ts`                             | sukně, zástěra, plášť, přehoz, šátek a drdol                                                                                                  |
| `figures/stance.ts`, `head-look.ts`, `lantern.ts` | klidný postoj, pohled za hráčem, lucerna                                                                                                      |
| `npc-kits.ts`, `npc-kit-shapes.ts`                | pracoviště (kovadlina, stůl) a zboží bez modelu (`shape:<jméno>`: lahve, kronika, svitky, ingoty, štít, kůže), jen dekorace                   |
| `figures/stride.ts`                               | krok toho, kdo chodí (M6.5): kolik metrů je cyklus a kolik je v něm běhu                                                                      |
| `walk-companion.ts`                               | kdo jde za ním: druhý člověk nebo osel (M6.5)                                                                                                 |
| `npc-plates.ts`, `ui/styles/npc-plate.css`        | jmenovka s rolí, výzva „G Promluvit“, „Jdeš k: …“                                                                                             |
| `person-hover.ts`                                 | rozsvícená jmenovka a kurzor `pointer`                                                                                                        |

- **Vzhled:** těla, vlasy a oděvy jsou stejné modely jako u hráčů, hlavy a dlouhé vlasy v lehčí variantě
  `*_lite`. Košile má barvu `look.color`, kalhoty `look.legs` (bez ní stálý zemitý tón podle id). Přes
  oděv jdou kusy `look.wear`: `skirt` (na mohutné postavě roucho), `apron`, `cloak`, `shawl`, `scarf`,
  `bun`. Model nemají, `garments.ts` je ušije podle obrysu oblečeného těla, takže sedí na obě postavy.
  Visí na páteři a pánvi, proto kdo chodí, nesmí mít sukni, zástěru, hůl ani oštěp (`content:check`); plášť při chůzi vypadá dobře. Trojúhelníky oděvu pod sukní se vynechají.
- **Postoj:** knihovna klipů má jen bojový postoj, `RelaxedStance` po každém kroku mixeru narovná nohy
  a srovná výšku. Smyčky `npc_*` jsou nepovinné (chybějící = `idle`), každý má jinou fázi a tempo. Nářadí
  a zbraně visí na opasku nebo na zádech, hůl a oštěp stojí na zemi vedle ruky.
- **Rozhovor:** `NpcWorld.conversation(id)` spustí mluvení, postava se otočí k hráči (0,35 s) a zůstane
  k němu natočená, jmenovky zmizí; potom se vrátí. Kdo přijde na 7 m, za tím se člověk otočí hlavou i rameny.
- **Natočení:** doma stojí nejvýš asi 60° od výchozí kamery (`face` v `zones/*.yaml`), takže nikdo není zády. Výjimku mají
  Vendula, Prokop a dvě stráže Horní brány: všichni k nim přicházejí z jedné strany, tak se dívají tam (`FACES_THE_WAY_IN` v `coast.test.ts`).
  K hráči do 7 m se tělo pootočí nejvýš o 35°, zbytek udělá hlava. Hrudník přitom nikdy není
  dál než 52° a obličej 78° od směru ke kameře (`stageHeading`), ani v rozhovoru: s hráčem za zády bylo vidět
  jen vlasy. Kdo doma stojí dál, ten se aspoň neotočí víc.
- **Místo (M6.3, `npc-space.ts`):** lidé nemají kolizi, proto uhne nakreslená postava: 0,75 m od toho, kdo prochází, 1,45 m
  při rozhovoru, na volné místo mimo své pracoviště. Obsah, dosahy ani server se nemění.
- **Kdo chodí (M6.5, [walkers.md](walkers.md)):** kde je, říká `WalkerSource` (`setWalkers`), vrstva čte jen `Person.home`.
  - **Nohy nekloužou:** klipy `walk` a `run` neběží podle času, ale podle ujitých metrů (`stride.ts`), i pozpátku. Samotný `walk` nad 1,4 m/s cupitá, proto se do něj
    podle rychlosti přimíchá až 20 % běhu o 0,82 cyklu napřed. Změřeno ve hře: při 1,5 m/s ujíždí došlápnutá noha v průměru o 0,08 m/s, při 1,7 o 0,12, při 1,9 už o 0,3, takže
    **obsah má chodit 1,4 až 1,7 m/s**. `RelaxedStance` se při chůzi vypne (přechod 0,3 s).
  - **Kolem hráče na cestě jde obloukem** (`roundTheWay`): na té straně, kde už je, jinak vpravo, u zdi na druhé. Stejně obejde vlastního osla a stejným obloukem jde kolem hráče i ten, kdo ho následuje (osel, Tomeš); když chodec stojí, zůstane, kde je. Tělo se za chůze za
    hráčem neotáčí, jen hlava; otočí se, až když stojí.
  - **Lucerna:** na cestě ji má v ruce, dokud noční světla svítí aspoň napůl (`nightLightLevel`), na zastávce ne. Pod lampou
    sklo svítí dál, jen vlastní světlo zhasne. Záře je vždy na skle, světlo na zem svítí kousek před ním (`CarriedLight`, `glow`). Tyč s lucernou vedle něj nikdy nestojí.
  - **Osel** (`asset.creature_donkey`, `creatures.donkey`) je z balíčku zvířat CC0, který v archivu ležel. Krok má klip nerovný (přední nohy kratší než zadní), rychlost klipu
    je proto průměr 1 m/s; když stojí, žere.
  - Na `low` je chodec i osel procedurální, s houpáním jako hráči.
- **Lidé bez jména (M6.3, `townsfolk.ts`):** prodavači, dvojice u kašny, pět lidí na nábřeží (natěrač u lodi, síťařka, nosič, dvojice u laviček) a dva u stánků v Lipovci (M6.5) z `townsfolk` v `content/visuals/world.yaml`. Stejné postavy
  a smyčky, ale jen obrázek: bez jmenovky, výběru i rozhovoru, nikdo nechodí. Z těch do 45 m ukáže vysoká kvalita **šest**,
  střední čtyři, nízká nikoho: **nejdřív prodavači** (`sellersOf`, jejich stánek je otevřený), pak nejbližší (kdo už stojí, má náskok 6 m, `KEEP_M`), takže stejný strop slouží náměstí i nábřeží; dál než 90 m od kamery nikdo. Jeden stojí 2 volání a asi 7 tisíc trojúhelníků.
- **Noc:** lucerna v ruce, jinak na tyči **vedle postavy a kousek za ní** (`LANTERN_PLACES`: 1,35 m do strany dál od kamery, první
  volné místo mimo zdi a pracoviště), je zdroj nočního světla (`registerNightLight`, v ruce `registerCarriedLight`, záře jde za rukou). Nikdy nestojí mezi člověkem a tím, kdo
  k němu jde. Kde do 6 m svítí lampa, výheň nebo štít (`litByLamp`), vlastní světlo ani tyč není: obličeje se přepalovaly do bíla. Fond má jen 4–8 světel, proto má
  materiál lidí v noci ještě slabé teplé doplňkové světlo (`NIGHT_FILL` v `shade-fill.ts`).
- **Jmenovka neuhasíná pod HUD, ale uhne** (`label-slide.ts`, `NameplateRef.slide`): vedle prvku, vedle postavy
  nebo pod nohy, celá aspoň 12 px uvnitř obrazovky a mimo ostatní jmenovky. Zmizí, jen když HUD zakryje
  samotnou postavu; jmenovka s výzvou zůstane vždycky. Uhne i vlastní postavě s kroužkem (`setOwnFigure`).
  Jmenovka schovaná pod HUD nebere klik ani kurzor.
- **Žádné dvě jmenovky neleží přes sebe** (`NameplateDeclutter.hideCovered`): po všech posunech se porovnají konečná místa všech
  jmenovek i popisků a z dvojice zmizí ta méně důležitá (`label--no-room`, aspoň 0,4 s, bez kliku). Pořadí: výzva s klávesou → vlastní jméno →
  vybraný cíl → kdo mluví → ostatní → boti; při shodě zůstane ta, která už je vidět, pak bližší.
- **Pracoviště** (`look`, ne kolize): vysoké kusy stojí na straně dál od výchozí kamery (`kitPieces` podle
  natočení zrcadlí), nic nestojí před postavou. Kusy bez textury se sloučí do jednoho meshe; kus, jehož místo je
  v mapě neprůchozí, se vynechá. Na `low` nejsou, postavy jsou procedurální. Zboží je větší než ve
  skutečnosti, aby šlo poznat z 22 m. Stánek na mapě do 5 m od kováře nebo platnéřky má na bedně ingoty
  nebo kůži místo ovoce (`stallGoods`); mapa ani kolize se nemění.
  Vedle správce truhel drží `freePieces` volné místo pro truhlu (vozu proto chybí pytel), tu kreslí vlastní vrstva ([client-chest.md](client-chest.md)).
- **Načítací obrazovka** (M4.15) čeká na těla i pracoviště lidí do 60 m (`loadingNear`); nic z toho se
  neobjeví až po ní. Po skoku o víc než 20 m se postavy vybírají hned v prvním snímku. Procedurální postava je jen na `low` a po chybě nebo 15 s čekání, jako u ostatních.
- **Výběr:** id `-1000 − index`, stejné pořadí zásahů jako tvorové, hráči a kořist (bližší vyhraje). Klik
  přímo na jmenovku platí také (`WorldView.pick`), když pod kurzorem nic jiného není.
- **Klávesa `F`** (`pickupOrTalk`): vlastní kořist do 6 m (tam, kde je vidět její popisek), jinak nejbližší
  člověk do `prompt_range_m`, jinak kořist dál. Výzva visí jen tehdy, když by `F` opravdu mluvilo. Celé pořadí i s předměty
  úkolů a totemem síně slávy je níž v „Úkoly ve světě“.
- **Rozpočet, naměřeno v Lipovci** (všech pět lidí s pracovišti, lucernami i stíny, 1600 × 900): střední
  kvalita 34 volání a 87 tis. trojúhelníků, vysoká 37 a 94 tis.; aktualizace vrstvy 0,02 ms na snímek.
- **Strop na střední kvalitě je od M6.5 deset** (dřív osm): v nejplnějších místech (Kotvín 11 lidí do 60 m, Lipovec 9 a k nim chodec s oslem) měřeno střídavě v jedné stránce, 1920 × 1080 bez
  omezení snímků na Apple M4: 5,19 a 5,22 ms na snímek v Kotvíně, 4,80 a 4,87 ms v Lipovci, o 6 až 9 volání víc. Vysoká zůstává na 12, víc lidí pohromadě nikde není.
- Prohlížení: režim fotografie `?debug=photo&npc=smith_radim` ([client-photo-mode.md](client-photo-mode.md)).

## Úkoly ve světě (M6.1)

Všechno, co úkoly mění ve 3D světě, drží jedna funkce pro aplikaci: `attachQuestWorld(world, deps)`
v `render/quest-world.ts` (rozhraní `QuestWorld` v `quests/contracts.ts`). Sama sleduje `QuestStore`; když je
seznam úkolů na chvíli zavřený (rychlý návrat), nechá poslední obraz stát. Bez WebGL nedělá nic.

| Soubor                      | Co dělá                                                                                                                                 |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `quest-marks.ts`            | značka nad hlavou (kresba `questMark` z `ui/ledger`), zmenšení 1 → 0,7 do 60 m, od 40 m stojí sama; přes 20 m výš nebo níž (skála) není |
| `quest-objects.ts`          | předměty běžících úkolů: co je vidět, výběr myší, popisek, použití, zmizení                                                             |
| `quest-models.ts`           | vzhled předmětů: jedna geometrie na předmět, jeden materiál pro všechny                                                                 |
| `quest-glow.ts`             | záře, stoupající jiskry a kruh na zemi: dvě vykreslovací volání pro všechny předměty dohromady                                          |
| `input/quest-use-intent.ts` | klik nebo `F`: na dosah hned, jinak dojít a použít po příchodu (jiný vlastní záměr to zapomene)                                         |
| `ui/styles/quest-marks.css` | značky, kosočtverec hledaného tvora, popisek předmětu; pohyb jen mimo `prefers-reduced-motion` a mimo `low`                             |

- **Předměty** jsou dekorace z katalogu bez kolize a bez entity serveru: jen nepoužité body současné etapy, do
  60 m, nejvýš 10 najednou. Nejbližší bod do 12 m říká, co s ním (`quest.<id>.obj.*`), na dosah
  (`rules.use_radius_m`) i s klávesou. Klávesa `F`: vlastní kořist → předmět na dosah → člověk → předmět, jehož popisek
  je vidět (`inSight`, 12 m, postava k němu dojde), nebo totem síně slávy do 5 m, je-li blíž ([client-fame.md](client-fame.md)) → ostatní kořist.
- **Výběr myší** (`preferObjectHit` v `util/targeting.ts`): živý tvor, člověk i vlastní kořist u předmětu mají přednost
  (klik v boji nesmí postavu odvést), mrtvola nikdy, jiný hráč jen když je blíž; předmět vyhraje, když stojí aspoň 5 m před nimi. Vysoká úzká věc má
  dva malé objemy nad sebou místo jednoho širokého. Věc funkce (`WorldLayer`, [client-host.md](client-host.md#vrstva-3d-světa)) se řadí
  k předmětům úkolů, nebo až za všechno (`lastTakesClick`, totem síně slávy).
- **Použitý je bod, ne celý předmět** (`used(předmět, bod, čas)`): po posledním potřebném kusu nadbytečné body jen zmizí, bez
  jisker a bez rozsvícení.
- **Konec kanálu se může ztratit** (výpadek spojení): `QuestWorld.reset()` volá aplikace po každém `self` a v nové místnosti,
  běžící kanál server ohlásí znovu; bez něj kanál zapomene 1,5 s po svém konci.
- Truhla a stojan se hlásí načítací obrazovce (`QuestObjects.loadingNear`), shader předmětů se přeloží s ní.
- **Vzhled:** model z obsahu, jen `patrol_lantern` má vlastní tvar (`OWN_SHAPES`: lucerna ležící v trávě). Truhla
  a čtecí stojan jsou GLB (`asset.kit_chest`, `asset.kit_book_stand`), ostatní jsou procedurální i na `high`.
  Použitý předmět zajiskří a zmizí; `stays` (lucerna, svíce, prapor) zůstane rozsvícený nebo vztyčený, dokud
  postava neodejde, i po změně kvality grafiky. Znaky na kamenech (`RUNE_SIGNS`) jsou vymyšlené, ne skutečné runy.
- **Kresba na skutečné věci** (`ANCHORS` v `quest-models.ts`): `tower_rune` svítí na zdi věže a `stag_statue` na podstavci
  jelena, odsazené od bodu z obsahu, kde postava stojí (tam je jen kruh na zemi). Popisek i klik patří znaku, u ruky vyjede
  zpod HUD (`slide`); když poblíž není volné místo (jelen pod chatem), stojí výzva nad vlastní postavou. Při práci s předmětem se vlastní postava k němu otočí
  (`WorldView.setUsing`, `self-gaze.ts`) a dívá se tam, dokud neodejde nebo ji server neotočí jinam (kouzlo, úder, rozhovor).
- **Nový model:** hodnota v `QUEST_OBJECT_MODELS`, řádek v `QUEST_SHAPE_LOOKS` a funkce s díly v `partsOf`.
  `glow` = vlastní světlo dílu, `spin` a `float` = pohyb v shaderu. Prohlédni ho v režimu fotografie:
  `?debug=photo&quest=<objekt>&point=<n>`.
- **Kamera** (`QUEST_MOMENTS`): po posledním bodu `arch_keystone` pohled obloukem k Hlásce, po posledním
  `cauldron_heart` ven z kráteru, odkud odpoví paprsky všech kamenů (`WorldScene.callStones`). Klávesa, klik nebo
  kolečko pohled plynule vrátí (`CameraRig.endVista`), s omezeným pohybem se nepřehraje.
- **Maják** na Černé Hlásce hoří tyrkysově, jakmile má postava za sebou `quest.black_watch`
  (`Landmarks.setBeacon`), i na `low`.
- **Splnění:** zlaté a tyrkysové písmo u vlastní postavy (`WorldView.celebrate`, [client-effects.md](client-effects.md)); nová
  úroveň ve stejnou chvíli přijde až po něm, ať dorazí dřív, nebo později. Přijetí úkolu a každý krok mají menší znamení.
- **Hledaní tvorové** (`MobFigures.setWanted`): nejvýš 12 nejbližších má vlevo od jména tyrkysový kosočtverec.

## Rekvizity M6.2

- Procedurální náhrady všech 18 nových modelů (cestovní kámen se svítícími runami, obří jedle,
  oblouk, zdi, sloupy, socha jelena, menhiry, molo, věž a hradba pevnosti, palisáda, ohniště
  s plameny, stan; vodopád kreslí `waterfalls.ts`) jsou vzhled `low` i náhrada, než se načtou GLB.
- Části mohou svítit: `always` (runy), `night` (okna věží × noční světla), `flicker` (oheň). Okna
  a lucerny domů v GLB vzhledu svítí v noci teple (`night-glow.ts`), každá lucerna a ohniště je
  zdrojem nočního fondu W4 (`registerNightLight`).
- Mosty leží na vyšším ze svých břehů (`propBaseY`; v rovné úžlabině 0 jako dřív).
- GLB vzhled modelů, jejichž varianty jsou celé ve skupině `region`, se staví až při přiblížení na
  400 m (`isRegionVisual`, `REGION_LOAD_M`).
- Ukazatele se kreslí do 110 m od kamery (`SIGNPOST_VIEW_M`).
- Kolo 1: stan je prověšená plachta A (oba svahy dělené, vnitřek tmavší), zavřený zadní štít,
  dvě přední chlopně vyvázané do stran, hřebenová tyč, kolíky s kotevními lany, podlážka
  a pokrývka. Balíčky assetů stan nemají, zůstává procedurální.

## Výběr bodu na terénu (§10.3)

`groundPointFromRay(origin, direction, heightAt)` pochoduje po paprsku po 1 m, dokud neklesne pod
terén, a zpřesní bod bisekcí (14 kroků). Paprsek, který terén do 1600 m netrefí (nebo kamera stojí
pod ním), spadne zpět na rovinu y = 0. Bez `heightAt` platí rovina y = 0 jako dřív.
`WorldInputTarget.groundHeight` předává výšku terénu (napojení v `main.ts`, viz REQUEST W4).

## Data scény (§10.1)

Virtuální moduly `virtual:ronnage-zone-scenes` a `virtual:ronnage-zone-collision` nesou pole běhů
(povrch, biom, kolize) jako base64 varintů (`scene-codec.ts`), výškové pole už je base64. Klient
scénu rozbalí při prvním použití zpět do `ZoneScene`, takže atlas, režim fotografie i terén pracují
s běžným tvarem. Každý záznam kolize nese id mapy (`loadMapCollision`). Velikost pro 1024 m mapu:
scéna 167 kB a kolize 40 kB po gzip (cíl ≤ 1,5 MB), lobby je nenačítá.

## Výkon (kolo 1)

Měření (`capture.mjs`, 1920 × 1080, headless Chrome přes ANGLE Metal) ukázalo, že úzké hrdlo je
vyplňování pixelů, ne geometrie. Opatření: střední kvalita s poměrem pixelů 1 a bez MSAA (FXAA),
vysoká bez SMAA a s vlastním `SoftBloomPass` (`client-atmosphere.md`), dynamické rozlišení
0,75–1 s cílem 55 fps (`render/dynamic-resolution.ts`; hustotu obrazovky zkouší každý snímek, protože přesun na jiný monitor ani přiblížení stránky sám nikdo neohlásí; pod prsty na „Střední“ až 1,25, [client-touch.md](client-touch.md#rychlost)), svět za atlasem nejvýš 5 fps
(`render/world-occlusion.ts`), druhý vzorek textur terénu jen blízko, střední kvalita s plnými
stromy GLB do 30 m. Vzdálené impostory stromů zatím nejsou (geometrie je v rozpočtu).

## Bez zaseknutí (26. 12. 2026)

Majitel hlásil, že se hra při zobrazení strážce na Hlásce „docela sekala“. Měření: nestála to grafika ani stahování, ale **překlad shaderů**. three se nového
programu poprvé zeptá uprostřed kreslení a ta otázka stojí, dokud ho karta nepřeloží. Strážce potřeboval šest nových programů (tělo a zbraň
s žárem, průhledné i neprůhledné, lem arény, stín), v Safari dvě zastavení asi po vteřině. Totéž, jen kratší, potkávalo každého prvního poraženého tvora,
prvního Popeláře a každý nový kraj. Řeší to tři věci, od obecné ke konkrétní:

1. **Na shader nikdo nečeká** (`render/patient-shaders.ts`). Co potřebuje program, který ještě není hotový, se v tom snímku vynechá a nakreslí se, až hotový je. Co už
   na obraze je a jen mění podobu (tělo začne blednout), kreslí se zatím postaru, takže nic neblikne. Platí jen pro svět a jeho stíny, dokud ho hráč vidí:
   za načítací obrazovkou, v režimu fotografie a u celoobrazovkových průchodů se čeká jako dřív. Plocha na zemi a sloup bezpečného místa mají
   `mustBeSeen`: **co zraní, se nikdy nevynechá.** Po 10 s se čeká také.
   **Když se mění vzhled všeho** (jiná kvalita, prohlížeč vrátil ztracený obraz), čeká se na jeden celý obraz (`drawWhole`): jinak by svět na chvíli zmizel a zbyla jen
   obloha. Shadery se přitom překládají všechny naráz.
   Hotové programy se už nezahazují (three je ruší s posledním materiálem, takže druhý vlk, který přišel po odchodu prvního, čekal znovu).
2. **Co se objeví až v boji, nakreslí se jednou za clonou** (`render/warm-draw.ts`, `drawOnceCovered`): jiskry, znaky a stužky efektů, plochy, sloup, kořist, prameny kolem
   bojujících, kouř a oblouk. Shader sám nestačí, karta dokončuje program až prvním kreslením. Nová věc, která na sebe čeká skrytá, sem patří.
   Stejně blízké rostliny: listí, kmeny a nízké rostliny mají vlastní programy a u místa vstupu nemusí stát ani jedna, proto má každý díl skryté smítko `scatter:speck:*`.
   Seznam věci nedrží (`WeakRef`): každý vstup do světa si vyrobí vlastní a staré smí zmizet.
3. **Kdo za chvíli přijde, je připravený** (`render/expected-bodies.ts`, `WorldView.expectPeople(kdo, šablony)`): funkce řekne, které lidské tvory postava za chvíli uvidí. Každý se
   vyrobí jednou mimo obraz: stáhnou se jeho soubory, spojí se oblečení, přeloží shadery, nahrají textury (jedna na snímek) a dvakrát se nakreslí hluboko pod zemí
   a menší než bod. Dnes ho volá `features/encounters` (strážce do 90 m od ohniště, které ho chce, stíny z R3 stejně, jakmile je chce úkol nebo je volné zkoušet je znovu). **Jen pro to, co postava opravdu uvidí:** stahuje
   se tím skupina `wear`, která do žádné obecné fronty nesmí. Do prvního vstupu nepatří, načítání na to nečeká.

Měřeno ve stejné chvíli (−0,7 až +1,3 s kolem jeho příchodu, „Střední“, 1373 × 922, shadery pokaždé nové):

| Kde                                  | Nejdelší snímek dřív | teď           | Snímků nad 50 ms dřív | teď    |
| ------------------------------------ | -------------------- | ------------- | --------------------- | ------ |
| Chrome, procesor čtyřikrát zpomalený | 400 až 450 ms        | 50 až 67 ms   | 5                     | 0 až 1 |
| Safari, simulátor iPadu              | 1050 a 966 ms        | 100 až 130 ms | 5 a 4                 | 1 až 2 |

Zbylý jeden delší snímek je první rozložení pruhu souboje v HUD. Opírá se to o tři místa uvnitř three r187 (popis v hlavičce `patient-shaders.ts`): **při změně verze three je ověř**
v prohlížeči, test je jen předvádí.

## Baterie (26. 12. 2026)

Kde se bere práce, měřilo se na Macu mini M4, „Střední“, 1373 × 922; podrobnosti a další kroky má majitel v `_docs/design-2026-12-26/hlaseni/baterie.md`.

- **Grafika roste s body obrazu** a tři pětiny z ní je shader terénu. Měřítko 1,25, které dostane rychlý tablet, stojí o 45 % víc než 1.
- **Jmenovky** kreslí `render/label-layer.ts` místo `CSS2DRenderer`: tentýž výsledek na bod (hlídá `label-layer.test.ts` proti původnímu), ale bez čtyř průchodů celou scénou.
  Každá jmenovka světa proto musí být `WorldLabel`, obyčejný `CSS2DObject` by se nenakreslil. Práce procesoru klesla všem asi o desetinu (dvě měření: −9 a −17 %).
- **Atlas** se po vstupu maluje po 4 ms jednou za snímek, dřív bral každou volnou chvíli a na pomalejším stroji půlil plynulost.
- **Matice jen toho, co je vidět** (`render/scene-matrices.ts`): three počítalo při každém obrazu místo všech asi tří tisíc objektů, i skrytých rozcestníků celé zóny, lidí a jmenovek. Teď skrytá
  věc spí a dopočítá se celá v obrazu, ve kterém se ukáže. Kdo čte `matrixWorld` něčeho, co mohlo být dosud skryté, volá předtím `wakeMatrix` (nebo `getWorldPosition`). Co se po postavení nehne, dostane `standStill`
  (rozcestníky). Na Macu M5 střídavě v jedné stránce: instrukce hlavního vlákna o 10 % méně, energie procesoru o 15 %, průchod scénou 0,60 → 0,41 ms v Lipovci a 0,52 → 0,27 ms v Kotvíně.
- **Klid a zakrytý svět** ([client-shell.md](client-shell.md#klid)): 30 snímků místo 60 je o 42 až 49 % méně instrukcí a o 69 až 75 % méně energie procesoru (při menší práci si taktuje níž).
- **„Šetřit baterii“** (nastavení, [client-shell.md](client-shell.md#šetřit-baterii)): grafika o 69 % méně práce proti tabletu s měřítkem 1,25 (o 56 % proti měřítku 1), hlavní vlákno
  o 28 až 57 % (při menší práci si procesor taktuje níž, proto se čísla liší).

## Rozpočty (§10.7)

Měřeno v režimu fotografie (`?debug=photo`, 1920 × 1080, vysoká kvalita, mapa W1 z 22. 12.):
lipovec_noon 174 volání / 0,74 M trojúhelníků, vista_valley 150 / 0,83 M, dusk_forest_morning
123 / 1,08 M, lake_sunset 172 / 0,73 M, ash_waste_camp 190 / 0,76 M, resin_gate_pass 178 /
1,19 M, white_ribbon 102 / 0,66 M, rakosna_night 191 / 0,81 M, road_walk 162 / 0,98 M (limit
vysoké 450 / 1,5 M). Před sloučením vegetace a přesunem stromů úžlabiny bylo vista_valley 590
volání.

## Kolo vzhledu 2

Specifikace [M6.2.md §18.4](../milestones/M6.2.md), výška [dodatek ADR 0039](../adr/0039-terrain-height-model.md).

- **Skalní reliéf:** `fieldAt` výškového modelu přetváří strmou, neprůchozí zemi (váha `rockAt`
  ze sklonu surového pole, vynulovaná u vody, cest, okraje zóny a vodopádů): přesné pokřivení
  domény 12 m + 4 m a římsy po 9 m. `rawFieldAt` je surové bilineární pole. Shader skály
  (`wRockForm` v `shader-chunks.ts`) přidá vrstvy po 4,7 m s vlastním tónem, přerušované tmavé
  spáry, blokové fasety a zaoblené hrany vrstev jako ohyb normály (`normal_fragment_maps`); šum
  se promítá z boku (`wSideNoise`, roviny zy/xy podle normály). Na útesech a pod nimi leží
  napůl zapadlé balvany (rozptyl, 7 m buňky).
- **Prstenec:** římsy po 13 m na svazích 0,55–1,0, stejné vrstvy a fasety, sněhové čepice
  (nad čarou + 25–50 m všechny stěny kromě svislých, níž jen mírné; šum 40 m; dál než 600 m
  tlumené), alpská tráva podle výšky nad okrajem (atribut `ringAbove`), stínovaný les na nízkých
  mírných svazích a jeden sloučený mesh jehličnanů (`buildRingForest`). Za startovním městem
  zóny (guide `town`) masiv ustoupí až o 110 m za zalesněné podhůří 26–70 m.
- **Vegetace:** každý druh stromu i kameny mají GLB vzdálenou variantu (nové recepty), měkké
  normály procedurálních korun (`softNormals`), stromy 1,15–1,75× (v jádrech hájů víc; jen
  vzhled), lesy i na strmějších svazích a na březích staré úžlabiny, keře kolem startovního
  města. Detail vegetace se počítá od bodu ve čtvrtině cesty od kamery k ohnisku
  (`SCATTER_LOD_PULL`), takže popředí vyhlídek má GLB stromy. Keře a rákosí mají GLB vzhled jen do
  26 m (`LOW_PLANT_FLAG`, alfa-testované listy dál černají).
- **Paleta:** olivová tráva, zemité cesty, tlumený vřes s růžovými tečkami, textury si nechají
  40 % vlastní sytosti; tráva má tři tóny podle šumu 85 m a zakřivení (alfa barvy vrcholu).
- **Voda:** hladká čára břehu z rozmazané masky (dnes `softWater`, `softShoreDepth`), hrubé čtverce
  4 × 4 na otevřené vodě, žádná hladina na buňkách útesu, okraj na strmém dně přiléhá k zemi.
  Střední kvalita: `WATER_LITE`.
- **Vodopády:** širší a měkčí duha mizící ke koncům (plachtu s balvany nahradily [vodopády z hor](#vodopády-z-hor)).
- **Landmarky:** paprsky 35 m, mizí mezi 250 a 450 m, neobjevené jen do 150 m nebo v noci; obří
  jedle 42 m.
- **Kontaktní stíny:** rekvizity (domy, hradby, stánky, palisády, stany, věže, zříceniny, kameny)
  ztmaví terén u paty až o 35 % (1 m mřížka, zapečeno do barev vrcholů dlaždic).
- **Výkon:** střední kvalita kreslí vzdálenou síť po 8 m a lehčí shader dlaždic
  (`TERRAIN_LITE`: bez druhého vzorku textury a bez faset skal), nejvýš 80 GLB rostlin; vysoká
  poměr pixelů 1,5, GLB stromy do 45 m.

### Měření kola 2

Produkční build (`vite preview`), 1920 × 1080, headless Chrome přes ANGLE Metal, fps s dynamickým
rozlišením (0,75–1). Vysoká (limit 450 volání / 1,5 M / 40 fps): lipovec_noon 170 / 0,69 M /
44, vista_valley 131 / 0,76 M / 41, dusk_forest_morning 114 / 1,04 M / 40, lake_sunset 200 /
0,98 M / 34, ash_waste_camp 194 / 0,91 M / 40, resin_gate_pass 154 / 1,09 M / 41, white_ribbon
96 / 0,68 M / 41, rakosna_night 180 / 0,69 M / 45, road_walk 166 / 1,22 M / 39. Střední (250 /
0,8 M / 50 fps): 79–161 volání, 0,50–0,78 M trojúhelníků, 45–59 fps (lake_sunset 50, nejpomalejší
dusk_forest_morning 45–54 podle běhu). Úzkým hrdlem zůstává vyplňování pixelů (shader terénu
a vody), ne geometrie.

## Napojení na ostatní části

- **W4 atmosféra:** `world-scene.ts` předává uniformy atmosféry odkazem (`bindAtmosphereUniforms`),
  vzorkovač biomů (`setBiomeSampler`), výšku pod středem kamery (`focus(x, z, y)`) a noční světla
  (`registerNightLight`). Aditivní tříšť vodopádů slábne funkcí W4 výškové mlhy (`ronnageHeightFog`), když jsou
  v shaderu, jinak lineární mlhou.
- **W5:** `WorldView.setDiscoveredWaystones`, `playWaystoneAwakening`; atlas čte stejnou
  `ZoneScene` z `loadZoneScene`.
- **M4.10 (sloučení):** kořist už bere `heightAt` (`loot.ts`), paprsky kořisti M4.10 dostanou
  stejný jednořádkový háček.

## Kolo vzhledu 3 (M6.2 §18.5)

- Stromy: střední pásmo nikdy nekreslí procedurální náhrady, dokud se GLB varianty druhu
  načítají (`looksPending`); kruh plných GLB stromů je kolem cíle kamery (postavy), vysoká
  do 48 m (od 30. 12. 2026, dřív 38; tráva do 46 m), střední do 34 m. Vzdálené GLB varianty mají laloky, šum laloků, tmavší
  spodek a světlejší vršek a tmavě hnědé kmeny (recept `far_tree`: `sub_lobes`, `lobe_noise`,
  `top_light`, `star`); procedurální koruny `lobedCrown` a `firCrown` stejného stylu. Vzdálené
  pásmo ředí každý druh hustotou předvolby.
- Ukotvení: rostliny vzdáleného pásma a skořápky korun stojí na vykreslené vzdálené síti
  (`farTerrainHeightAt`, `farMeshStride`), skořápky se zanoří podle sklonu; kameny se zanoří podle
  poloměru × sklonu.
- Skála: jedna paleta všech krajů (`wRockPalette`, pískovec dole, šedá nahoře), svislé pukliny
  (`wCrevice`), mech na skále v zelených krajích, římsy slabší a s proměnlivou výškou (terén 0,45,
  prstenec 0,3); cesta ani buňka `snow` už nebarví strmé stěny, sníh prstence až od
  `SNOW_LINE_M + 60`.
- Voda odráží oblohu denního cyklu a přebírá tón horizontu. Hranice povrchů jsou rozmazané
  (okno vrcholu aspoň ±2 buňky s posunem ±1 buňka). Domy: odlišné střechy a omítky, výška podle
  polohy (× 1–1,42, jen vzhled), sudy a bedny u zdí (`decor` 5 a 6). Stany mají bedny, sud
  a prapor; pukliny žhnou 3,4 s halem; paprsky cestovních kamenů tenčí, kratší dosah, ve dne
  bledě zlaté.

## Kolo vzhledu 4 (M6.2 §18.6)

- **Impostory stromů:** první načtený GLB vzhled stromového druhu se jednou zapeče do sdíleného
  atlasu (`tree-impostors.ts`: 8 pohledů kolem svislé osy na variantu, buňky 160 px, pevné bloky
  řádků podle druhu, albedo + normály v prostoru kamery), kreslí se rendererem scény mimo snímek
  (`activeRenderer()` v `renderer.ts`). Vzdálené stromy jsou čtverce natočené ke kameře (2
  trojúhelníky), mezi dvěma nejbližšími pohledy se míchá, normály se vrací do světa a svítí model
  Lambert (slunce, obloha, stíny mraků, mlha, přijaté stíny). Kdy který strom je impostor, říká jeho vlastní vzdálenost ([Vegetace](#vegetace-106)). `low` kreslí procedurální modely
  jako dřív, bez rendereru (testy) atlas není.
- **Pásma od kamery:** vzdálenost sektoru = min(k cíli, ke kameře); blízká sada GLB má druhý kruh
  kolem kamery (stejný poloměr, společný strop, `wNearAt`). Stropy: vysoká 190 rostlin (do
  48 m), střední 120 do 34 m.
- **Kůra:** bříza `#a9a292` (dříve `#d9d4c6`), pokroucený strom `#5a4c40` (dříve bledě fialová),
  procedurální `C.birch`/`C.barkGrey` tmavší; každá kůra má albedo 0,15–0,45 lineárně.
- **Skála:** spáry na třetině tmavosti, vrstvy 7,5 m s proměnlivou roztečí a úklonem (bez drobného
  zvlnění, které dělalo „červíky“), svislé pukliny promítané na stěnu a protažené 16× (i na lite
  terénu, `wCreviceQ`), strmá skála se ze 60 % přiklání k ploché normále trojúhelníku (fasety),
  prstenec z 50 %. `wRockPalette(p, n)`: oblasti šedé žuly mezi pískovcem a chladná modrošedá nad
  ~55–120 m. Reliéf: `TERRACE_MIX` 0,3, `CRAG_M` 7; prstenec římsy 0,15, vrstvy 20 m, zubaté
  hřebeny (až 14 m). Suť po 5 m ve shlucích 1–3 kamenů, balvany na římsách napůl zanořené.
- **Noc:** svítí jen sklo oken (maska v prostoru modelu, sklo × 0,22, rám × 0,62, záře
  `(1, 0,42, 0,1)`), teplé světelné tůně (`light-pools.ts`) před okny (3,6 m), lucernami domů
  (5,2 m) a lampami náměstí (6 m) násobí barvu země (prolnutí dst·src + dst), slábnou 140–260 m.
- **Výzdoba města (jen vzhled, assety skupiny `detail`):** dům `decor` 7–9 lavička u dveří,
  vozík u zadní zdi, bedna mrkve u boční zdi; studna `decor` 1–4 tři lavičky, čtyři lampy
  (procedurální sloup a rameno, `asset.lantern_wall` svítí, tůň a noční světlo), sud jablek a bedna
  mrkve. Ručně umístěné stromy úžlabiny 1,6× s rozptylem ±35 %. Vzdálená zelená země má trsy trávy
  stálé velikosti na obrazovce.
  Šum, jehož buňka roste se vzdáleností, míchá jen `zoomNoiseGlsl` (`shader-chunks.ts`): oba sousední stupně mají
  stejný posun, jinak kresba skočí na kruzích kolem kamery (hlášení z 23. 12., test `coast-ground.test.ts`).
- **Voda:** pěna 1,8 m v ~2 m skvrnách, širší mělčina, mokrý pruh břehu (`shoreWetness`
  v `terrain-tiles.ts`, ≤ 3 buňky od vody a ≤ 0,9 m nad hladinou), tok z jezera náběhem podle
  sklonu (0,004–0,07, na druhou). Obří jedle 30 m.
- **Výkon:** dlaždice dál než 130 m kreslí na vysoké kvalitě lite shader (`LITE_TILE_M`), stínový
  box se předklání o 35 % po směru pohledu.

## Jižní pobřeží (M6.3 §3.3, §3.4, §16)

Zóna s přílivem (P1): hladinu moře dává obsah místo středu břehů (`createTerrainHeights({seaLevelM})`), a když jsou oba boční okraje zóny aspoň 256 m vodou
(`seaSidesOf`), moře sahá i na západ a východ, prstenec tam klesá pod vodu a ostrovy s jehlami stojí o 256 a 120 m blíž. Podrobnosti [client-tide.md](client-tide.md).

Zóna sahá do z 1536 m a na jihu se otevírá do moře. Kód čte rozměry i otevřené moře ze scény, nikdy
z konstanty; mapa bez moře se kreslí jako dřív.

### Soubory

| Oblast                 | Soubor (`apps/client/src/render/world/`)                                                                                                     |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Pole moře              | `sea-field.ts` – `zoneOpenings`, `createSeaField` / `seaFieldOf` (váha moře, vzdálenost ke břehu, podíl pláže na vrchol země), `seaLevelOf`  |
| Shader moře            | `sea-shader.ts` – GLSL varianty `sea` materiálu vody, vzhled `SEA_LOOK`                                                                      |
| Moře za okrajem        | `sea.ts` – `createSea`: půlkruh do 2 000 m, prostá hladina nízké kvality                                                                     |
| Skály a ostrovy        | `sea-rocks.ts` – `isSeaRock`, `buildCragArrays` (skály v moři a jehly u mysů), prstence pěny, dvě řady ostrovů                               |
| Pole a plodiny         | `cropAt` v `@ronnage/shared` (`crops.ts`, sdílí ho generátor), `crop-model.ts` – barvy a trs obilí, `crop-rows.ts` – stojící řádky, strašáci |
| Vzhled jihu            | `south-look.ts` – hranice platnosti a GLSL: hory do barvy oblohy (`fadeIntoSky`), koruny stromů (`softenFoliage`)                            |
| Dlažba města           | `town-paving.ts` – `townPavingOf` čte z rekvizit hradby, kašnu, brány, nábřeží a kamenný most                                                |
| Louky a břehy          | `coast-ground.ts` – pole louky `meadowAt` (GLSL i TypeScript), štěrkový pás břehů, mech a mokrá skála u vodopádu                             |
| Trsy a květiny         | `meadow-patches.ts` – vysoká tráva v ostrůvcích, bloky 64 m                                                                                  |
| Koleje a kameny cest   | `road-marks.ts` – `traceRoad` sleduje hlínu od bran a mostu                                                                                  |
| Stříbrný pád           | `coast-fall.ts` – `planCoastFall`, prameny, tůň a mlhy; `fall-rocks.ts` – `fallBlocks`: skála vedle vodopádu                                 |
| Účel dlažby města      | `town-ground.ts` – `bakeTownGround` (maska 0,5 m) a `townGroundGlsl`                                                                         |
| Vlny o skály za deště  | `surf-splash.ts` – `buildSplashes`                                                                                                           |
| Odlesky lamp na nízké  | `low-streaks.ts`                                                                                                                             |
| Dno přístavu           | `harbour-bed.ts` – `dropHarbourBed`: dno hned za zdmi nábřeží a mol                                                                          |
| Slaniska a Vraní útesy | `region-ground.ts` – barvy země podle kraje, slaniska, čediče a spálená zem v GLSL (M6.4)                                                    |
| Testy a testovací svět | `sea-field`, `sea`, `sea-rocks`, `coast-ground`, `coast-render` (`.test.ts`), malé pobřeží `fake-coast.ts`                                   |

### Moře

- **Otevření:** souvislý úsek vody ≥ 64 m v posledním řádku země. Prstenec v něm klesne pod hladinu
  (−8 m), záliv se směrem ven rozšiřuje a hory po stranách končí v moři jako mysy (`seaPull`).
- **Hladina** je jedna rovina: medián břehové čáry přirozených břehů (`BEACH_TYPES`) − 0,15 m
  (`levelSea`; dnes −1,0 m). Nábřeží, mola a paty mysů stojí v hluboké vodě, proto se nepočítají (pravidlo
  jezera, nízký percentil všech břehů, by moře vypustilo). Řeka k ní klesá podle váhy ústí.
- **Uvnitř zóny** kreslí moře bloky vody s atributem `waterSea`, za okrajem `sea.ts` **týmž shaderem**
  a se stejnými hodnotami na hraně, takže šev není vidět. Shader: dlouhé vlnění, vlnky slábnoucí
  s velikostí pixelu, tyrkysová mělčina → modrá hloubka, příboj a krajka pěny jen u pláží, čepice na
  volné vodě, tmavé moře v noci. Dál než 20 m od břehu je moře neprůhledné,
  u nábřeží a mol hned od zdi (`harbourGlsl`, podle podílu pláže, který se rozmazává na 7 m).
- **Obzor:** za jasna si moře drží vlastní barvu i v oparu (bere jen 42 % mlhy a na obzoru 46 % barvy oblohy, postupně od 430 m),
  takže je vidět čistá modrá linka; v dešti a mlze splyne s oblohou jako dřív (`SEA_FOG_GLSL`). Poslední
  metry před dohledem kamery se vždy rozplynou.
- **Ostrovy** jsou výšková pole se 2–3 nestejnými vrcholy a hladkým světlem ve dvou řadách (zadní je bledší).
  Tón jde svisle: tmavší vrchol, k hladině řidší opar, který přechází do moře.
- **Skály v moři** (`rock_*` mapy, jejichž střed leží v moři, a jehly u mysů) kreslí `sea-rocks.ts`, ne vegetace: sloupec
  seříznutý nakloněnými rovinami, **40 % výšky pod hladinou** (vysoké aspoň 6 m), mokrý pás 0,4 m a prstenec pěny
  přesně kolem průřezu v hladině. Ostatní balvany pobřeží sedí na nejnižším rohu své stopy a ve vodě mají pod
  hladinou 36 % výšky (`scatter-layer.ts`).
- **Za deště** běží u pláže široký zpěněný pás, který se rozbíhá a vrací (`wWetness` v `sea-shader.ts`), a o osm
  největších skal se střídavě tříští vlny (`surf-splash.ts`: jedno volání, za sucha se nekreslí).
- **Zdi přístavu** (`masonryVertices`): vrchol moře do 2 buněk od `cobble`/`boardwalk` bez přirozeného břehu má plnou
  hloubku a voda pokračuje pod kámen a okraj mola. Rozmazaná maska břehu je pro pláže; u zdi dělala kulatý roh a mezeru.
  U zdi a skály je místo pěny úzký tmavý mokrý pruh.
- **Příboj** má roztrhané čelo a slábne nad hloubkou, v ústí řeky proto nejsou bílé desky.
- **Vlnění** mezi 90 a 300 m od kamery slábne na 16 % (daleké hřebeny kreslily pravidelné pruhy). Kroužky
  deště jsou řídké a kreslí se jen tam, kde jsou větší než pár pixelů. Skály láme příboj poloviční silou
  (`rock` má podíl pláže 0,48), zdi přístavu ne.
- **Barvy oblohy** v uniformách jsou inverzně tónované (velmi jasné a přesycené). Velká plocha je musí
  stlačit (`seaSoft`), jinak celé ranní moře září a bloom zalije obraz.
- **Dno:** pod mořem neplatí korýtko potoka −0,6 m (`flattenSeaBed`), do ~13 m od pláže je dno písčité.
  Molo (`boardwalk`) nemá vodu přes prkna.
- **Nízká kvalita:** prostá hladina je od 22 m od břehu a u zdí přístavu neprůhledná a do 60 m tmavne (`createPlainWaterMaterial`
  s `sea`). Vnější moře je u hrany stejné a sahá 1,5 m pod vnitřní, takže tam není mezera ani dvojitá vrstva
  (dřív světlá čára za městem). V noci má voda 27 % světla a kreslí se odlesky lamp (`low-streaks.ts`). Ostrovy ne.

### Prstenec

- `ringColumns`: zóna hlubší než širší drží sloupce severního čtverce **bit po bitu** (test), takže se
  obzor starého světa nehne; nové sloupce obcházejí jižní část. Stromy prstence se hashují podle
  stálého čísla sloupce (`columnIds`), ne podle pořadí.
- Prstenec má 8 částí a les 6 (sdílený materiál, ořez pohledem); trojúhelníky pod mořem se nekreslí. Vzhled
  pobřeží (holá skála, mokrý pás, bílá čára) platí jen u jižního okraje (`RING_SEA`).

### Pole a úspory

- Povrch `field`: pruhy 11 m dělené po 47 m na pšenici, zelí, ornici a strniště (`cropAt`), meze, řádky, brázdy
  s vlastním stínováním a vlny větru. Na střední a vysoké kvalitě na nich stojí řádky klasů a hlávky zelí
  (`crop-rows.ts`, asi 25 tis. trojúhelníků na celé pobřeží, dohled 520 m) a strašáci; jen vzhled, bez
  kolizí. Generátor staví stohy na totéž strniště. Podíl pole nese poslední váha kanálů (`splatB.w`), dokud je textur méně než 8 (`hasFieldShare`); osmá textura vzhled
  pole vypne. Trsy obilí bere `ground_cover.layers.field` (hustota, měřítko a odstín z YAML, model je
  procedurální, uvedený asset se nenačítá).
- Dlaždice celá pod hlubokým mořem má krok 8 m (`tileUnderSea`), volná hladina čtverce 16 m. Vodopád dál než
  850 m od kamery se nekreslí. Mimo čáru břehu už voda nezanechává bledý závoj na břehu (platí i pro řeky
  a jezero).

### Vzhled jen pro pobřeží

Vše v `south-look.ts` platí jen pro kameru (z > 1012 m) nebo bod (z > 1014 m) na pobřeží, takže se staré
pohledy nemění ani o pixel nad šum měření.

- **Daleké štíty** (650–1 150 m) přecházejí do barvy oblohy ve směru pohledu, nejvýš z 84 %. Dřív braly jednu
  barvu mlhy: při západu z nich byly papírové výstřižky, v noci díry v obloze.
- **Koruny stromů:** ztlumená limetková, víc světla ve stínu, po setmění bez záře (materiály listí i impostory).
- **Stromy** na střední a vysoké kvalitě jsou listové modely, nebo jejich impostory: hladké vzdálené varianty ani
  skořápky korun se na jihu nekreslí. Impostor má každý strom a ustoupí blízké sadě.
- **Mokrá skála** nemá na strmých stěnách odlesk; řeka za ostrého úhlu nezrcadlí celý obzor (dřív zbělela).
- **Vodopád pobřeží** kreslí `coast-fall.ts`: potok jde zářezem v hřebeni (nejnižší místo
  `heightAt`), ohne se přes hranu a padá volným pádem ve třech pramenech různé šířky a hloubky nad tenkým závojem na mokré
  skále. Vzor žije v sekundách od pramene, takže se pohybuje skutečnou rychlostí a pádem se protahuje. Pod ním vařící
  pěna, prstence běžící ven a tři mlhy. Touž vodu mají i [vodopády z hor](#vodopády-z-hor).
- **Skála vedle něj** (`rock_*` do 21 m, i na nízké kvalitě) jsou štípané bloky: průnik náhodných rovin, 36 % pod
  povrchem ve směru normály svahu, na hraně útesu hlouběji. Barva útesu, mech na vršcích, mokro u vody.
- **Balvany** na pobřeží berou zvětralou šeď útesu místo růžovobéžové textury (vzdálené `softenFoliage`, blízké `coast-rock.ts`):
  šedé boky, mech jen v ostrůvcích na plochách vzhůru, tmavá pata a vlastní stín. Co je vyšší než asi 0,4 m, blokuje
  (`rock_small` má poloměr kolize stejný jako půdorys).
- **Keře v dálce jsou keře (celý svět):** dál než 26 m od kamery (`LOW_NEAR_M`) se místo listového modelu kreslil hladký zelený oblý
  tvar a vypadal jako balvan, kterému se vyhýbá. Teď je to impostor z téhož atlasu (řádky 15 a 16, `IMPOSTOR_KIND_ROWS.bush`, rákosí 17), při
  pohledu shora se zakloní ke kameře a jeho skoro černé listy cestou do dálky dostanou zeleň keře (jinak byly v louce díry). Keře zůstávají průchozí.
- **Hřebeny:** strmé stěny (normála y < 0,64) nenesou balvany, stromy svahů stojí ve skupinách (`ledgeWoods`), skála má
  široké nakloněné lavice a suť u paty (`COAST_BEDS_GLSL`, blízké dlaždice i vzdálená síť) a hřebeny za městem o něco víc oparu.
- **Řeka** má zelenohnědou mělčinu, tmavý střed, tmavou linku u břehu a málo bílé.
- **Zeleň na nízké kvalitě** (koruny, louky) po setmění tmavne (`darkenPlainGreen`); lineární mlha nemá kód
  `softenFoliage`.

### Louky, břehy a cesty

- **Pole louky** `meadowAt` (ostrůvky 17 m, květy 23 m) počítá shader i TypeScript stejně (`shaderNoise` = `wNoise`), takže
  trsy a pokryv stojí tam, kde je zem pro ně namalovaná. Pokryv `ground_cover` má na pobřeží trojnásobek kandidátů
  a `coastShare` je soustředí do ostrůvků; sever se nemění. Vrstva `field` je v pořadí solí vždy poslední: podle abecedy by posunula
  rostliny celého starého světa.
- **Pokryv roste, nedoskakuje** (`ground-cover.ts`, 30. 12. 2026): každá rostlina má podle svého `rank` vlastní vzdálenost, ve které má
  poloviční velikost (`coverGone`, od poloviny okna po jeho okraj), a shader ji zvětšuje podle vzdálenosti od postavy v tomto snímku na úseku
  `COVER_GROW` (35 % poloměru, 8,4 m na střední a 13,3 m na vysoké). Instance se skládají znovu jen na čarách po 2 m a okno sahá o 1,4 m dál, než je co
  vidět, takže přestavba nezmění ani bod. Stojí to asi o polovinu víc instancí na střední a o 40 % na vysoké, volání ani programů nepřibylo. Kde by viditelný
  pokryv přesáhl 200 tisíc trojúhelníků (jen nejhustší louky pobřeží na vysoké), okno se zmenší (nejvýš z 38 na 30 m) a mění se jen pohybem,
  0,25 m na metr. `coverSize` a text shaderu musí říkat totéž.
- **Trsy** (`meadow-patches.ts`, dohled 190 m vysoká, 120 m střední, nízká nic) rostou jen na trávě, mimo hradby
  a stopy rekvizit, hustěji u vody a na okrajích hájů; na konci dohledu zajedou do země.
- **Velikost pixelu** pro vzory louky se bere ze vzdálenosti, ne z derivací: ty skáčou mezi trojúhelníky terénu.
- **Břehy:** do 3 m od vody pás štěrku a bláta podle `vMisc.z`; strmá hrana koryta už není pruh skály. U moře je místo
  něj mokrý písek a skála zůstává skálou.
- **Koleje** jsou průhledné pásky nad zemí s roztrhaným okrajem; mizí před mostem, bránou, rozcestím a na koncích.

Stejná oprava listí, deště a mokrých skal by prospěla i starým krajům; čeká na samostatný průchod vzhledu.

### Dlažba a přístav

- Uvnitř hradeb má dlažba 60 % velikosti a hlavní ulice stružky. **Obrazec náměstí** tvoří čtyři kruhy a osm
  paprsků ze dvou řad tmavých kostek s vlastním směrem, spárami a ostrou hranou; pole mezi nimi mají jeden tón.
  **Nábřeží** (13,5 m od hrany) je z velkých modrošedých desek, tmavších než ulice: řada kostek u ústí ulic, odvodňovací
  žlab 3,4 m od hrany a mokré kameny u vody. Desky mají pole různých odstínů, u průčelí jsou světlejší a pískové a od jeřábu ke
  dveřím skladů do 45 m vedou vyježděné stopy (`tracks`). Hranice povrchů jsou tam ostré (≈ 0,3 m podle spár, s obrubou) místo měkkého přechodu.
  Vše se zapeče do shaderu blízkých dlaždic, mapa bez hradeb a kašny
  ho má beze změny.
- **K čemu dlažba je** (`town-ground.ts`): maska 0,5 m upečená z rekvizit a země rozliší hlavní ulice (tmavé ošlapané
  kostky, světlá stružka), náměstí (teplý pískovec), uličky (kameny v udusané hlíně) a pás 9,5 m podél hradeb
  (hlína s ojedinělými kameny). Zahradní cesty (`sand` uvnitř hradeb) jsou hrabaný štěrk mezi dvěma řadami kamenů, desky
  před chrámem mají řadu kostek kolem, před kamenným mostem se dlažba láme do hlíny s loužemi. Jen střední a vysoká kvalita.
- **Hladší okraj stínů** (`render/soft-shadows.ts`, `smoothShadows`): blízké dlaždice a stavebnice města berou na
  vysoké kvalitě 12 vzorků stínové mapy místo pěti; na světlé dlažbě byl šum three vidět jako jemné tečky.
  Nejdřív se ptají pěti na okraji kruhu, a když se shodnou (střed světla nebo stínu), zbylých sedm už ne. Portrét bere vždy všech šestnáct.
  Text chunku three hlídá test, při neshodě zůstane původní.
- Výškové pole má vzorek po 4 m, proto u zdí vyčníval z vody dlážděný klín. `dropHarbourBed` spustí kreslené dno na
  −4 m; pohne jen vrcholy aspoň 1,6 m od každé průchozí buňky. Kde dno odkrývá příliv (molo v Brodci), spustí i ty blíž, na které
  se nešlape, ale jen na −0,9 m ([client-tide.md](client-tide.md)).
- **Nízká kvalita:** lem dlaždice bere světlo země nad ním (dřív čárkované černé čáry ve švech), na pobřeží (střed
  pohledu nebo dlaždice za z 1012) jsou metrové dlaždice jen do 40 m od středu pohledu a sektory lesa dál než
  48 m mají zjednodušené koruny (`COAST_LITE_MID_M`).

### Rekvizity, podrost a vzdálené skály

- **Dohled rekvizit** (`prop-layer.ts`, `PROP_VIEW_SHARE`): model, jehož nejbližší kus je dál než 0,75 ×
  `landmarkViewM` od kamery, se nekreslí (GLB ani procedurální). Vzhledy jsou sloučené přes celou mapu, takže
  bez toho kreslil Kotvín i domy Lipovce 1,2 km daleko (v `kotvin_lane` 60 volání).
- **Podrost** kolem hájů (`scatter-layer.ts`) vynechává `scatterCleared` stejně jako rozptyl mapy.
- **Vzdálená síť** kreslí na jižní stěně lemu (z > 1000 m) praskliny blízkých skal, jinak je hrana dlaždic
  vidět jako svislá čára. Sever drží starý vzhled.
- Tráva pokryvu běží podle `uTime` atmosféry, proto ji `freeze=1` režimu fotografie zastaví.

### Slaniska a Vraní útesy (M6.4, `region-ground.ts`)

- **Barva země patří kraji.** `regionShare` čte mřížku biomů (přechod 14 m na obě strany) a dlaždice, vzdálená síť i nízká kvalita
  berou barvy z `REGION_COLORS`. Bahno a písek slanisek jsou vybledlé a blízko sebe, jinak byla pláň maskáč; skála útesů je čedič.
- **Slaniska** (`regionGroundGlsl`): stružky a kaluže, které zrcadlí oblohu (`terrainFilm`, barva mlhy), stopy vln v písku, bílé
  výkvěty na okraji bahna, krusta z desek na povrchu `salt`, červenající slanorožec. Voda se kreslí jen na rovině do 5 m nad mořem,
  je to vzhled: stružkou se projde.
- **Vraní útesy:** plochá skála je dlažba z hlav šestibokých sloupů (`wColumns`), svislá má sloupy vedle sebe (`wRegionRock`; bez
  kamery blízko přejde do jedné barvy). Vřes jsou snítky v suché trávě, ne fialová skvrna. Na `STORM_GROUND` (oblast `crow_boss`) je
  spálená zem s roztavenými větvemi po blescích: posune-li se oblast, posuň i konstantu (hlídá `coast-props.test.ts`).
- Shader pozná povrch podle barvy vrcholu (sůl má nejvíc modré, čedič má modré víc než červené). Kdo mění `REGION_COLORS`, ověří
  prahy v GLSL a `region-ground.test.ts`. Podíly krajů nese každý vrchol
  (atribut `terrainRegion`: Slaniska, útesy, celé pobřeží), takže detail sleduje mapu i v jazycích na obou stranách z 1024; `wRegion` zůstal jen pro horský prstenec.
- Vzdálená síť má tutéž kresbu bez jemných věcí (`REGION_FAR_GLSL`), jinak je na světlých pláních vidět rovný okraj blízkých dlaždic, který jde s hráčem.
  Kdo mění `regionGroundGlsl`, upraví i ji a porovná pohledy (60, 1050) a (60, 1120).
- `saltWorksOf` = obdélník solných pánví: hráze jsou bílé, břehový pás řeky v nich neplatí a hladinu mapy v pánvích vynechá
  `water-layer.ts` (`brineAt`), protože tam leží solanka z `town/salt-works.ts`.
- Rákos zdálky je pět stébel (`blobOf`), ne kužel. **Potok nad Stříbrným pádem** pramení mezi třemi bloky (`springRocks`) tam, kde za ním začíná stěna (`STREAM_MAX_SLOPE`).
- Vápenec a čedič má i horský prstenec vedle pobřeží (`RING_SEA`), tráva a les na jeho mysech ustoupily (zdálky zelená šmouha).
- Suché stromy slanisek jsou naplavené dřevo (`south-look.ts`), mokré bahno na jihu olšin se proti slunci neleskne jako krém.

### Mosty (M6.4)

Mostovka jsou jednotlivá prkna napříč (0,5 m), každé z pásu prken textury `wood_trim` (`strip`), na třech trámech a s piloty; zábradlí
má i střední příčku a stojí 0,15 m od okraje. Chodí se přesně po ní: buňky podle ní dělá `tools/map-gen/src/decks.ts` (ADR 0081),
shodu nakresleného a průchozího hlídá `town/coast-props.test.ts` nad skutečnou mapou.

### Hřeben jako clona (`render/world/ridge-screen.ts`)

Od M6.4 místo hřebene stojí jednotlivé vrchy se sedly, clona proto zakryje málo a jen tam, kde vrch opravdu stojí; pravidlo se nemění.
Do M6.3 byl hraniční hřeben vysoký 55–85 m, jen v Kupecké soutěsce klesal na 17 m. `RidgeScreen` řekne, zda kvádr leží celý za ním: všechny
přímky od kamery ke kvádru musí projít pod nejnižším hřebenem v cestě (o 4 m sníženým). Skryté bloky vody a z druhé strany celé město
(`town`) se nekreslí: pohled z náměstí na sever ušetří 85 tisíc trojúhelníků a 9 volání. Obraz se nemění (devět pohledů se clonou i bez ní,
rozdíl na úrovni dvou snímků téže scény).

### Měření (1920 × 1080, `fixedres=1`, 2026-12-23, po třetím výtvarném kole, země i město)

| Pohled                | vysoká: volání / trojúhelníky | střední        | nízká         |
| --------------------- | ----------------------------- | -------------- | ------------- |
| `kotvin_vista`        | 226 / 915 tis.                | 183 / 701 tis. | 97 / 358 tis. |
| `kotvin_aerial`       | 241 / 1 024 tis.              | 178 / 635 tis. | 94 / 381 tis. |
| `kotvin_market`       | 224 / 1 160 tis.              | 153 / 743 tis. | 73 / 351 tis. |
| `kotvin_harbor_night` | 230 / 1 225 tis.              | 158 / 723 tis. | 82 / 327 tis. |
| `silver_falls`        | 248 / 893 tis.                | 171 / 537 tis. | 83 / 370 tis. |
| `sea_horizon`         | 58 / 292 tis.                 | 49 / 245 tis.  | 29 / 115 tis. |

Nad měkkým cílem nízké kvality (350 tis.) zůstávají `silver_falls`, `kotvin_aerial`, `kotvin_vista` a těsně `kotvin_market`, pod tvrdým
limitem 400 tis. jsou všechny posuzované pohledy pobřeží. Volná kamera v husté lužní houštině na jihu dá až 432 tis.,
lesy na severu (Šerý hvozd) až 631 tis. a `dusk_forest_morning` 441 tis.; sever M6.3 neupravuje, zatím neřešeno.

Staré pohledy mají o 1–6 volání víc a o 25–90 tis. trojúhelníků méně než před M6.3. Příprava scény (výšky,
voda, prstenec, vzdálená síť) trvá v Node asi 1,5 × déle než u zóny 1024 × 1024 m.
