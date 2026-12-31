# Atmosféra, denní cyklus a postprocessing (`apps/client`, M6.2)

> Nejde o herní modul simulace (`packages/sim`), ale o část klienta: slunce, měsíc, obloha
> s hvězdami a mraky, stíny mraků, exponenciální výšková mlha, nálady regionů, deterministické
> počasí, částice, noční světla a řetězec postprocessingu. Specifikace:
> [docs/milestones/M6.2.md](../milestones/M6.2.md) §11 a §17, rozhodnutí
> [ADR 0041](../adr/0041-render-pipeline-atmosphere.md), režim fotografie
> [client-photo-mode.md](client-photo-mode.md). Server ani simulace o čase dne nic neví.

## Účel

Velký svět M6.2 potřebuje dlouhé průhledy a náladu: ráno s mlhou v údolích, polední slunce,
zlatou hodinku, západ nad jezerem a čitelnou měsíční noc s okny a lucernami. Všechno se počítá
jen v klientovi z hodin světa, takže všichni hráči vidí stejnou oblohu bez jediné zprávy.
Nízká kvalita zůstává levná (lineární mlha, jednoduchá obloha, bez postprocessingu).

## Soubory

| Oblast                 | Soubor (`apps/client/src/render/`)                                                                                                                                                 |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kontrakt               | `atmosphere/types.ts` – `Atmosphere`, `AtmosphereUniforms`, `AtmosphereState` (W4 přidal `post`, `dynamic`, `setAnimationTime`, `setPixelScale`)                                   |
| Továrna                | `atmosphere/atmosphere.ts` – `createAtmosphere(scene, environment, visuals?)`, `atmosphereOf(scene)`, `REFERENCE_FOG_FAR_M`                                                        |
| Výchozí vzhled         | `atmosphere/baseline.ts` – vzhled M4.3.1 (pevné slunce, lineární mlha), když build nemá `visuals.atmosphere` (testy, starší balíčky)                                               |
| Denní cyklus           | `atmosphere/day-cycle.ts` – dráha slunce a měsíce, interpolace klíčových snímků (čisté)                                                                                            |
| Čas a počasí           | `atmosphere/world-time.ts` – `timeOfDayAt`, `weatherAt`, `dayPhaseOf` (čisté)                                                                                                      |
| Nálady a počasí        | `atmosphere/moods.ts` – `biomeSamplerOf`, `moodWeights`, `blendMoods`, `WEATHER_LOOKS`, `blendWeather` (čisté)                                                                     |
| Den a noc kraje (M6.3) | `atmosphere/region-day.ts` – `createRegionDay`, `regionDayShare`, `regionNightShare`, `regionSunsetShare`: nepovinné `moods.<kraj>.day`, `.night` a `.sunset`                      |
| Mlha a stíny mraků     | `atmosphere/height-fog.ts` – globální úprava shader chunků `fog_*` a `lights_fragment_begin`, sdílené uniformy, `CLOUD_SHADOW_GLSL`, CPU dvojčata `heightFogAmount`, `scatterLobe` |
| Obloha                 | `atmosphere/sky-dome.ts` – kopule: přechod, slunce, měsíc, hvězdy, mraky (jedno kreslicí volání)                                                                                   |
| Částice                | `atmosphere/particles.ts` – okolní částice (Points) a pruhy deště a světelné paprsky (instancované čtverce), celkem dvě volání                                                     |
| Noční světla           | `atmosphere/night-lights.ts` – `registerNightLight`, fond skutečných bodových světel, záře spritů                                                                                  |
| Tónování a LUT         | `atmosphere/tone.ts` (CPU dvojčata tone mapperů a jejich inverze), `atmosphere/grade-lut.ts` (LUT generovaná v kódu)                                                               |
| Postprocessing         | `atmosphere/post.ts` – `createPostPipeline` (EffectComposer, UnrealBloom, SMAA, FXAA, vlastní GradeOutput), napojený v `renderer.ts`                                               |
| Kamera                 | `camera-rig.ts` – `setGround` (cíl na terénu, kamera aspoň 1,5 m nad zemí), `playVista`, `advance`                                                                                 |
| Obsah                  | `content/visuals/atmosphere.yaml` (`AtmosphereSchema`, `packages/content-schema/src/atmosphere.ts`), kvalita v `settings/quality.ts`                                               |
| Testy                  | `atmosphere/*.test.ts`, `camera-rig.test.ts`, `settings/quality.test.ts`; testovací dvojník obsahu `atmosphere/fake-atmosphere.ts`                                                 |

## Denní cyklus

- `t = timeOfDayAt(čas světa, day_length_s, time_offset_s)`, den trvá 48 minut (2880 s).
  0 = půlnoc, 0,25 = východ slunce, 0,5 = poledne, 0,75 = západ. Čas světa jsou hodiny serveru, jakmile je řekne (M6.5, `ctx.clock`,
  [client-host.md](client-host.md)), do té doby hodiny počítače.
- Slunce vychází na východě (+x), v poledne stojí 60° vysoko na jihu (+z), zapadá na západě (−x);
  měsíc je přesně naproti. Klíčové snímky v YAML (noc, předúsvit, úsvit, ráno, poledne, zlatá
  hodinka, západ, soumrak) se interpolují s vyhlazením (smoothstep), barvy lineárně v lineárním
  RGB.
- **Vlastní noc kraje (M6.3):** nepovinné `night` nálady (`harbor_vale`, od M4.17 `dusk_forest` a `alder_wood`: silnější výplň, aby tmavý tvor nesplynul se zemí) nahradí barvu měsíce, polokoule
  a oblohy a ztlumí je (`moon_gain`, `hemisphere_gain`), naplno od 0,795 do 0,2. Přístav je tmavší a modrozelený
  místo levandulového, takže obraz nesou lampy a okna.
- **Vlastní západ kraje (M6.3):** nepovinné `sunset` nálady (dnes jen `harbor_vale`) dá mezi zlatou hodinkou
  a soumrakem broskvový obzor (zrcadlí ho i moře), teplejší a silnější výplň stinných stran a slabší vinětu
  (`regionSunsetShare`: nástup 0,68–0,718, konec 0,738–0,756). `exposure` a `*_gain` násobí, barvy nahrazují.
- **Světlušky (M6.3):** na pobřeží svítí jen nad zelenou zemí (`world/firefly-ground.ts` → `setFireflyMask`,
  textura 4 m na bod), nikdy nad mořem, dlažbou a pláží; v dešti zhasnou všude. Starý svět severně od z 1024 masku nemá.
- **Vlastní den kraje (M6.3):** nálada smí mít nepovinné `day` (`harbor_vale`, od M4.17 oba lesy: slabší slunce, silnější světlo ve stínu): bělejší slunce,
  modřejší obloha, silnější výplň polokoule, řidší mlha, slabší viněta a chladnější tónování. Prolíná
  se po východu (0,265–0,34) a mizí před zlatou hodinou (0,655–0,71), takže svítání, západ a noc zůstávají
  společné; přes hranici kraje plyne jako nálada. `exposure`, `sun_gain`, `fog` a `saturation` násobí,
  ostatní hodnoty nahrazují.
- **Opar z výšky (M6.3, `overlook.ts`):** kamera nad pobřežím ve výšce 60–130 m ubírá hustotu mlhy a vzdušnou
  perspektivu, na vysoké kvalitě na 80 %, na předvolbách s kratší mlhou na 50 %. Letecký pohled na Kotvín byl celý v oparu.
- **Čistý vzduch na nízké kvalitě (M6.3):** lineární mlha se podle hustoty kraje oddaluje (`linearFogReach`).
  Pod násobkem 0,45 roste rychleji, až na trojnásobek (660 m), aby byl z průsmyku vidět záliv i maják;
  `renderer.ts` kvůli tomu posune i dohled kamery. Kraje s 0,45 a víc mají dohled jako dřív.
- Záře lamp (`glowStrength` v `night-lights.ts`) se kreslí až od 10 % nočních světel; dřív byla na nízké
  kvalitě vidět i odpoledne.
- Expozice = `environment.lighting.exposure` × max(`night_exposure_floor`, expozice snímku ×
  expozice nálady × počasí). Noc má vlastní vyšší expozici, takže zůstává čitelná.
- Stínové (směrové) světlo sleduje slunce, nikdy ale neklesne pod 7° (stíny se nenatáhnou do
  nekonečna). Pod 5° slunce zhasíná a přebírá měsíc (druhé směrové světlo bez stínů). Uniforma
  `uSunDirection`/`uSunColor` je „klíčové světlo“: ve dne slunce, v noci měsíc (třpyt vody).
- Stínový frustum: velikost z `environment.lighting.shadow.extent_m`, při vzdálené kameře se
  zvětší po 10 m až na 120 m (výhledy), střed se přichytává k texelům (žádné mihotání).

## Mlha

- `fogMode: 'height'` (střední a vysoká kvalita): `scene.fog` je `FogExp2` a globálně
  upravené chunky počítají exponenciální výškovou mlhu v uzavřeném tvaru podél paprsku:
  hustota × exp(−(y − základna) / `height_falloff_m`), plus slabý opar (7 % hustoty), aby
  vzdálené hřebeny měly vzdušnou perspektivu. Kolo 1: opar řídne s výškou cíle
  (exp(−výška / `HAZE_ALTITUDE_M` 160 m)), takže štíty se vyjasní samy a mlha je pro **každý**
  materiál (terén, prstenec, vodopády, siluety) seřazená podle vzdálenosti a výšky. Stropy mlhy
  jednotlivých materiálů (dřív prstenec 70/38 %, vodopády 60 %, siluety 58 %) zmizely: dělaly
  z hor zavěšené opony a z vodopádu bílý sloup. `height_falloff_m` je 50 m (dřív 32 m), paty hor
  se tak do oparu rozplývají měkce, bez vodorovné čáry. Mlha začíná až za `fogNear` / násobek hustoty (blízká
  scéna zůstává ostrá, hustá mlha počasí nebo blat se ale přiblíží) a před zadní rovinou kamery plynule přejde do barvy mlhy.
- Kolo 2 (vzdušná perspektiva): opar řídne až po `HAZE_ALTITUDE_M` 450 m (dřív 160 m), jeho
  podíl je `fog.haze_floor` (0,11) z `atmosphere.yaml` a od 140 m platí podlaha mlhy
  `fog.aerial_floor` × smoothstep(140, 1000, vzdálenost) (0,42: hřeben 1 km daleko je vždy aspoň
  z 42 % v oparu). Vzdálená mlha se mezi 400 a 1200 m přiklání (až 65 %) k barvě horizontu oblohy
  (sdílená uniforma `ronnageFogHorizon`: rgb horizontu, w = podlaha), takže vzdálené štíty berou
  barvu nebe, ne šedý pruh, a sníh nevisí nad oparem. Údolí má hustotu nálady 0,45, zlatá hodina
  teplejší a silnější odraz země (`#7a5e40` × 0,9). Stíny mraků na zemi kroutí doménu jedním
  šumem (obloha dál plným).
- Základna mlhy sleduje výšku terénu pod kamerou (4 m pod ní, vyhlazeně), takže údolí pod
  vyhlídkou jsou mlžnější než hřebeny nad ní.
- Hustota z YAML platí pro vysokou kvalitu (konec mlhy 700 m); střední a nízká ji násobí
  700 / `fogFar`. Rozptyl ke slunci (`sun_scatter`) zesvětlí mlhu směrem ke slunci barvou
  `sun_glow` snímku (široký teplý lalok + úzká záře, stejný v mlze i na obloze).
- `fogMode: 'linear'` (nízká kvalita): levná lineární mlha three.js mezi `fogNear` a `fogFar`;
  nálada a počasí ji jen přiblíží (hustší mlha = kratší dohled).
- Doplňkové parametry jsou `Float32Array` uniformy přidané do `UniformsLib.fog` a do všech
  položek `ShaderLib` s mlhou: `cloneUniforms` kopíruje typed arrays odkazem, takže je sdílí
  každý materiál bez rekompilace. Materiál bez nich čte nuly = obyčejná exp mlha.

## Barvy oblohy a mlhy napříč kvalitami

YAML barvy oblohy a mlhy jsou barvy, které má hráč VIDĚT. Bez postprocessingu (nízká) se
mlha míchá až po tone mappingu a kopule se netónuje, takže se ukazují doslova. S composerem
(střední, vysoká) se scéna kreslí v lineárním HDR a OutputPass tónuje vše, oblohu i mlhu;
atmosféra proto posílá `inverseToneMap(barva, expozice)` (`tone.ts`, diagonální Newtonova
iterace nad CPU dvojčaty ACES/Neutral). Stejná paleta tak platí pro všechny předvolby a obzor
kopule navazuje na plně zamlžený terén bez švu.

**Oprava M6.3:** `inverseToneMap` má pro ACES uzavřený vzorec (`inverseAces` v `tone.ts`). Dřívější Newtonova
iterace se u sytě modrých odstínů blízko stropu 0,93 někdy rozběhla: obzor v luzích v sedm ráno skočil
z modré 1,5 na 50 a obarvil moře, opar a bloom do fialova. Kde iterace dřív došla do cíle, vychází totéž.

## Obloha

Jedna kopule (koule s `BackSide`, bez hloubky, vykreslená první): přechod zenit → obzor →
barva mlhy u obzoru (stejný rozptyl ke slunci jako mlha), záře slunce, sluneční kotouč (s
composerem v HDR, takže kvete), měsíc s halo, hvězdy (hash v shaderu, třpyt) a mraky fbm na
téže vrstvě mraků (620 m nad kamerou), jejíž stíny se posouvají po zemi. Pokrytí mraků
`clouds.coverage` + počasí. `fogMode: 'linear'` kreslí jen přechod, záři a kotouče
(`SKY_SIMPLE`) a širší pás barvy mlhy u obzoru, aby plně zamlžené hřebeny nevystupovaly jako
ploché siluety.

## Stíny mraků

Globální chunk `lights_fragment_begin` násobí směrové světlo 0 (slunce, stínové světlo, proto
se přidává do scény první) funkcí `ronnageCloudShadowAt(p)` – stín mraku nad bodem ve směru
slunce. Kolo 1: paprsek ke mrakům začíná ve výšce bodu (strmé stěny dostanou šikmé stíny místo
svislých pruhů, dřív měl celý sloupec pixelů jedno xz) a při nízkém slunci stíny slábnou
(smoothstep 0,05–0,3 výšky slunce). `ronnageCloudShadow(xz)` (y = 0) zůstává pro `W_CLOUD`. Platí pro každý osvětlený materiál s výškovou mlhou (terén, rekvizity, postavy).
Blízké dlaždice země mají vrcholy po 1 až 2 m, proto stín mraku počítají ony (`cloudShadowPerVertex`) a bod ho jen přečte; mrak je široký stovky metrů.
Vlastní shadery W3 berou stejný vzor přes `CLOUD_SHADOW_GLSL` (strážený `#ifndef`, bez
dvojí definice). Při zatažené obloze stíny mizí (všude stín).

## Nálady regionů a počasí

- `setBiomeSampler` (volá `world-scene.ts` z mřížky biomů zóny) dává biom v bodě. Váhy nálad se
  berou ze středu (dvojnásobná váha) a z osmi bodů na kružnici `mood_blend_m / 2` kolem cíle
  kamery, každých 150 ms, a nálada se navíc časově vyhlazuje (rychlost 0,8/s). Přechod přes
  hranici regionu je tak plynulý na 40 m.
- Nálada: odstín a hustota mlhy, odstín barevné LUT, expozice a podíly částic.
- M6.4: vlastní den, noc a západ mají vedle `harbor_vale` i `salt_flats` (bílá zem potřebuje méně světla, jinak je krusta prázdný list;
  mlhy málo, na soli byla šedou šmouhou), `tide_flats` (P1: širší a mokřejší, mlhy ještě méně, aby byl řetěz vidět z mola v Kotvíně, a světlejší noc) a `crow_cliffs` (čistý chladný vzduch, daleký výhled na moře).
- Počasí: `weatherAt(epochMs, weather, biomeIndex, nálada.weather)` dominantního biomu, slot
  15 min, posledních `blend_s` před koncem slotu se prolíná s dalším, při změně biomu se váhy
  vyhlazují (0,35/s). Déšť nejvýš 20 % slotů. Vzhled počasí (`WEATHER_LOOKS` v `moods.ts`):
  světlo, hemisféra, hustota mlhy, mraky, odstín a odbarvení, mokrá zem (`uWetness`), déšť,
  popel, expozice.

## Částice

Rozpočet `particleBudget`; při `weatherEffects` jde polovina (nejvýš 2200) na kapky deště.
Okolní částice (Points v boxu 70 × 26 × 70 m, který se obtáčí kolem cíle kamery, viditelné jen
do 38–62 m od kamery, takže ze vzdálené vyhlídky netvoří plovoucí shluk): světlušky
(jen v noci), pyl (jen ve dne), listí, mlha (velké měkké obláčky u země), popel, jiskry, sníh.
Druh každé částice vybírá její náhodné číslo podle kumulativních podílů nálady, takže změna
nálady mění jen uniformy. Neosvětlené druhy (listí, popel, sníh, pyl) berou světlo scény (v noci
ztmavnou), mlha barvu mlhy, světlušky a jiskry svítí samy. Druhé volání: pruhy deště kolem kamery a světelné paprsky (dlouhé
aditivní čtverce ve směru slunce) v lese s listím při nízkém slunci a v mlze. Částice se
nezapisují do hloubky a mizí se vzdáleností samy (bez mlhy). Kolo 1: padající vločky (listí,
popel, sníh) mizí už 3–8 m před kamerou a nikdy nejsou větší než 24 px (dřív obří kotouče těsně
před objektivem).

## Noční světla

`registerNightLight(x, y, z, barva, intenzita)` (export `render/atmosphere`) volá W3 pro
ohně, lucerny a okna; vrací funkci pro odregistrování. Každých 250 ms se fond
`nightLightPool` skutečných bodových světel přesune k nejbližším zdrojům (počet je pevný podle
kvality, shadery se nepřekompilují); intenzita × `uNightLights` × jemné mihotání. Všechny zdroje
mají navíc záři spritu (jedno volání Points, s composerem v HDR, takže kvete). Kolo 1: každý
cestovní kámen je chladný zdroj (runy osvětlí v noci náměstí, `landmarks.ts`), noční snímky
mají modrý měsíc `#7088c8`, silnější výplň polokoule a `night_exposure_floor` 1,0, takže stinné
strany drží ~15 % albeda.

H1: lampa pod střechou je `registerRoomLight`: platí jen pro toho, kdo je v místnosti, hoří i ve dne a záři nemá; venkovní lampy mezitím odpočívají ([client-indoors.md](client-indoors.md)).

M6.3: záře spritu končí na okraji nulou (kolem blízké lampy byl vidět kroužek). Lampy Kotvína, odlesky na
vodě a maják popisuje [client-town-life.md](client-town-life.md).

## Vzduch dozvuku (R2.3)

`Atmosphere.setAir(airs, now)` (`air.ts`) položí přes počasí vzduch, který po události zůstal nad jejími místy: `calm` (tichá noc: čistý vzduch, popelavá bouře se utiší, ohně
táborů hoří nízko) a `smoke` (dusno: hustá hnědá mlha, míň světla, kouř při zemi). Jsou to jen čísla nad tím, co se kreslí stejně: **žádné světlo, síť ani volání kreslení navíc**, proto
funguje i na `low`; kouř při zemi (částice `mist`) potřebuje předvolbu s částicemi. Uvnitř místa platí celý, do 70 m za okrajem slábne, přichází a odchází během několika vteřin;
`now` = je tak hned (kdo teprve přišel); hned je i po skoku pohledu nad `RELOCATE_M` (první pohled do světa, cestovní kámen). Nízké ohně: uniforma `uFires` pro plameny rekvizit a `quietenLights` pro noční světla uvnitř míst. Volá ho vrstva `render/event-fires`.

Další tři vzduchy (R2.4) drží vrstva `render/encounters`: `summit` teplé světlo nad arénou od soumraku do úsvitu, ve dne nic; `guardian` nebe, které se nad vlastním soubojem zavírá (`Air.strength` 0–1 podle fáze); `released` čistý vzduch, když je po něm. Každý volající má vlastní jméno (`owner`), takže se vzduchy různých
funkcí nepřepisují, a okraj smí být vlastní (`edgeM`, tady 8 m místo 70, aby světlo neleželo na kraji pod horou).

## Probuzení cestovního kamene

`Atmosphere.playAwakening(x, y, z, holdAtS?)` přehraje 3,6 s dlouhý tyrkysový záblesk: sloup
světla (po stranách měkký, ne trubka) vystřelí vzhůru a vybledne, po zemi se rozběhne vlna a vzhůru se točí jiskry; písmo kolem
kamene přidá `render/fx` ([client-effects.md](client-effects.md)). Aditivní,
s composerem v HDR (na vysoké kvalitě kvete), tři kreslicí volání jen během efektu. Volá ho
`WorldView.playWaystoneAwakening` (W3) při objevu kamene; režim fotografie ho ukáže parametrem
`awaken=<s>` (zastavený v daném čase). Výchozí atmosféra bez YAML ho nemá (no-op).

## Postprocessing

`renderer.ts` vytvoří `createPostPipeline` a každý snímek nastaví expozici z
`atmosphere.state()`, měřítko spritů (`setPixelScale`) a vzhled z `atmosphere.post`.

| Kvalita (`postProcessing`) | Řetězec                                                                         |
| -------------------------- | ------------------------------------------------------------------------------- |
| nízká (`none`)             | žádný, `renderer.render` přímo na obrazovku                                     |
| střední (`fxaa`)           | RenderPass → GradeOutput (tone mapping + sRGB + LUT + vinětace + dither) → FXAA |
| vysoká (`full`)            | RenderPass → SoftBloom (čtvrtinové rozlišení) → GradeOutput (+ bloom) → FXAA    |

Kolo 1: three `UnrealBloomPass` (aditivní kopie v plném rozlišení) a SMAA (tři průchody) stály
na 1080p asi 15 fps. Vlastní `soft-bloom.ts` (dual filter: předfiltr s měkkým prahem do 1/4,
dolů do 1/8, 1/16, 1/32 a zpět stanovým upsamplem aditivně) nikdy nepíše cíl v plném
rozlišení, výsledek čte GradeOutput a přičte ho před tone mappingem; FXAA běží po gradu.
Barevná LUT je ve stejném celoobrazovkovém průchodu jako tone mapping (o průchod méně).
Plátno nemá MSAA, kdykoli běží composer (`antialias` profilu platí jen bez postprocessingu). LUT 32³ se generuje v kódu
(`grade-lut.ts`: zdvih stínů, S-křivka kontrastu, sytost, teplota s rozděleným tónováním,
odstín nálady normalizovaný na jas) a přestavuje se nejvýš každých 200 ms při změně. V noci se
sytost sníží a LUT se ochladí. Práh bloomu je lineární HDR jas před tone mappingem: kvete jen
sluneční kotouč, jiskry, záře světel a nejjasnější obloha u slunce. Bez `visuals.atmosphere`
se postprocessing nespouští. Statistiky `renderer.info` se nulují jednou za snímek (počítají
všechny průchody).

## Kamera

- `CameraRig.setGround(heightAt)`: cíl kamery nikdy pod terénem; kopec mezi cílem a kamerou ji
  přitáhne podél paprsku pohledu (12 vzorků; požadovaná výška nad terénem roste podél paprsku
  od 0 u cíle po 1,5 m u kamery, jinak by kamera skončila u nohou postavy), a kamera vždy aspoň
  1,5 m nad zemí. Bez `setGround` se chová jako dřív (rovný svět). Ve hře ho volá konstruktor
  `WorldView`, v režimu fotografie `photo-mode.ts`.
- `CameraRig.setView(lookDeg, tiltDeg, distanceM)` (M6.3): pohled po příchodu ke kameni, rovnou a natrvalo
  jako vlastní pohled hráče ([client-travel.md](client-travel.md)).
- `CameraRig.playVista(yawDeg, tiltDeg, distanceM, seconds)`: vyhlídka při objevu oblasti
  `vista` (volá W5); 1,4 s náběh, výdrž, 1,6 s návrat. Natočení a přiblížení hráče běží pod ním
  dál a po skončení platí. `advance(dtS)` volá renderer každý snímek. `cancelVista()` volá
  `WorldView.clearPlayers` (odchod ze světa, nová místnost), aby zbytek vyhlídky neběžel příště.
- `CameraRig.followTarget(focus, dtS, rate)`: plynulé sledování postavy; nad `CAMERA_SNAP_M` (30 m:
  cestování ke kameni, vzdálené oživení, přesun správcem, vstup daleko od Lipovce) kamera skočí.

## Kvalita

`settings/quality.ts`: vysoká – mlha `height`, konec 700 m, zadní rovina 1500 m, stíny mraků,
`full`, 4000 částic, počasí, 8 světel; střední – `height`, 420 m / 1500 m (kolo 1, dřív
1000 m), poměr pixelů 1 (dřív 1,5), `fxaa`, 1500 částic, 4 světla; nízká – lineární mlha 60–220 m, zadní rovina 320 m, jednoduchá obloha, bez
postprocessingu, částic, počasí a bodových světel. Nastavení klienta (verze 6) se nemění.

**Dynamické rozlišení (kolo 1, `render/dynamic-resolution.ts`):** na předvolbách
s postprocessingem renderer drží 55 fps změnou poměru pixelů mezi 0,75 a 1 předvolby (okno 1 s,
dolů po 0,08 pod 92 % cíle, nahoru po 0,04 nad 58 fps, okna se zásekem nad 0,2 s se přeskočí).
`RenderView.resolutionScale`, `setDynamicResolution(false)` (režim fotografie před snímkem). V dotykovém režimu smí „Střední“ vyrůst až na 1,25
a menší obraz, který nepomohl, se vrátí ([client-touch.md](client-touch.md#rychlost)).
**Svět za neprůhledným překryvem (`render/world-occlusion.ts`):** otevřený atlas volá
`occludeWorld()`; renderer svět mezitím jen aktualizuje a kreslí nejvýš 5× za sekundu.
**Stínová kamera:** nejvýš ±75 m kolem ohniska (dřív 120 m), 0,6 × vzdálenost kamery,
domy vrhají ostré stíny i na 1024 px mapě.

## Ladění

Režim fotografie (`/?debug=photo&view=…&time=…&weather=…`, viz
[client-photo-mode.md](client-photo-mode.md)) ukazuje každou chvíli dne a počasí bez serveru;
`hud=1` vypíše čas, počasí, biom, expozici a statistiky kreslení. Změny YAML se projeví po
`pnpm content:build` a novém buildu (Vite dev po restartu).

## Kolo vzhledu 3 (M6.2 §18.5)

- Opar: `fog.haze_floor` 0,05 a `fog.aerial_floor` 0,25; tón mlhy kraje se před násobením
  barvou mlhy klíčového snímku přitáhne z 50 % k bílé (`FOG_TINT_SOFTEN`), takže nálady opar jen
  tónují; výšková mlha začíná nejdřív ve 30 m (`FOG_START_MIN_M`), vrcholy si drží aspoň 35 %
  vlastní barvy (`SUMMIT_FOG_CAP` nad 120–190 m nad základnou mlhy). Počasí `fog` násobí hustotu 4
  (dřív 6,5).
- Grade: nepovinné `post.grade.split_tone` (0,5) přidá do LUT doplňkové tónování (stíny do
  modrofialové, světla do teplé), při nízkém slunci silnější, v noci slabší (`GradeParams.splitTone`).
- Nové sdílené uniformy `uSkyZenith`, `uSkyHorizon`, `uSkyGlow` (barvy oblohy denního cyklu ve
  stejném prostoru jako `uFogColor`): voda odráží skutečnou oblohu.
- Paprsky světla jen na vysoké kvalitě, strmé (osa y ≤ −0,65), končí 18 m nad zemí, mizí z boku
  a těsně u kamery, krémové `#ffe6b0`. Střední kvalita v mlze kreslí 60 % ambientních částic
  (`setActiveShare`). Poledne: slunce 4,2, polokoule 0,8.

## Kolo vzhledu 4 (M6.2 §18.6)

- Mlha: hustota 0,0015, `height_falloff_m` 80, `aerial_floor` 0,15, `sun_scatter` 0,8 s užším
  lalokem (`0,35 m^5 + 0,65 m^18`); od slunce odvrácená mlha se ze 45 % přiklání k chladnější barvě
  horizontu (`FOG_COOL_AWAY`), takže teplý tón kvete jen ke slunci. Strop mlhy vrcholů náběhem
  50–210 m (0,72). Prvních ~150 m drží o 10 % sytější barvy (`NEAR_CHROMA_BOOST`, v kousku mlhy:
  průchod gradace nemá hloubku). Nálady: šerý hvozd 0,55, jezero 0,5, popelavá pustina 0,72
  s tmavší nenasycenou gradací.
- Noc: měsíc 2,4 (barva `#7c94d4`) nad oblohou 0,8: čitelné stíny a chladný lem.
- Částice: všechny slábnou do ~5 m od kamery (světlušky nejvýš 40 px), světelné paprsky slábnou
  4–12 m nad zemí cíle (nikdy na podlaze).
- Stínový box se předklání o 35 % své poloviny po vodorovném směru pohledu (`SHADOW_LEAN`).
