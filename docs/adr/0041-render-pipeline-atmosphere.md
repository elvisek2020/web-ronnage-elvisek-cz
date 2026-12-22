# ADR 0041: Vykreslování velkého světa – atmosféra, denní cyklus a postprocessing (M6.2)

- **Stav:** přijato (implementováno v M6.2, paralelní stavba W1–W5; sloučeno s M4.9 a M4.10, čeká na vydání)
- **Datum:** 2026-12-22
- **Navazuje na:** ADR [0013](0013-client-shell-settings-audio.md),
  [0014](0014-asset-pipeline-licensing.md), [0017](0017-environment-look-v2.md),
  [0039](0039-terrain-height-model.md)
- **Specifikace:** [docs/milestones/M6.2.md](../milestones/M6.2.md) §10, §11, §17

## Kontext

Uživatel chce „wow efekt“. Renderer M4.3.1 kreslí jeden 256m terén s lineární mlhou na 150 m,
pevným sluncem a bez postprocessingu. Pro 1 km svět s výhledy potřebujeme dlouhé průhledy,
reliéf, vodu, denní cyklus a atmosféru, ale nízká kvalita nesmí zpomalit a nesmí přibýt balíčky
mimo three r187 (zákaz upgradu bez ADR). Nastavení v6 patří M4.9.

## Rozhodnutí

1. **Atmosféra je samostatný klientský modul** `apps/client/src/render/atmosphere/` (kontrakt
   `Atmosphere`): slunce, měsíc, hemisférické světlo, obloha s hvězdami a mraky, stíny mraků,
   exponenciální výšková mlha (náhrada `fog_*` shader chunků), nálady regionů, deterministické
   počasí a fond nočních světel. Sdílené uniformy čtou shadery terénu, vody a vegetace.
2. **Denní cyklus z hodin světa:** `t = frac((epochMs/1000 + time_offset_s) / day_length_s)`,
   48 minut, klíčové snímky v `content/visuals/atmosphere.yaml` (nepovinná část
   `visuals.atmosphere`). Počasí z `hash(seed, slot 15 min, biom)`, déšť nejvýš ve 20 % slotů.
   Simulace o čase dne neví a server nic neposílá.
3. **Postprocessing jen z `three/examples/jsm`** (EffectComposer, RenderPass, UnrealBloomPass,
   SMAAPass, FXAA ShaderPass, OutputPass, vlastní ShaderPass pro barevnou LUT generovanou v kódu
   a vinětaci). Podle kvality: nízká nic, střední FXAA + LUT + vinětace, vysoká SMAA + bloom
   v poloviční velikosti + LUT + vinětace. GTAO a CSM jsou mimo M6.2.
4. **Kvalita:** nová pole `RenderQuality` (`terrainDetailM`, `propViewM`, `landmarkViewM`,
   `vegetationWind`, `fogMode`, `cloudShadows`, `postProcessing`, `particleBudget`,
   `weatherEffects`, `nightLightPool`); hodnoty předvoleb v `settings/quality.ts`. Nastavení
   klienta (verze 6 z M4.9 a M4.10) se nemění, přepínač „vždy den“ přijde později s vlastní migrací.
5. **Rozpočty:** kreslicí volání / trojúhelníky vysoká ≤ 450 / 1,5 M, střední ≤ 250 / 0,8 M,
   nízká ≤ 150 / 0,4 M; střední ≥ 50 fps v 1080p na notebooku s Apple silicon, nízká ne horší
   než dnes. Assety: první vstup zůstává ≤ 5 MB, nové modely v líné skupině `region`, celkem
   ≤ 40 MB (bez změny rozpočtu ADR 0014).
6. **Režim fotografie** `?debug=photo&view=…` (i v produkčním buildu, bez sítě a přihlášení,
   mapa je součástí buildu) s pevnými záběry a příznakem `globalThis.__ronnagePhoto.ready` pro
   automatické snímky ve smyčce ladění vzhledu.

## Důsledky

- `world-scene.ts` už lights, oblohu ani mlhu nevytváří; deleguje na `createAtmosphere`.
- Shadery terénu a vody musí sdílet uniformy atmosféry (mlha, stíny mraků, vítr), aby denní cyklus
  působil jednotně.
- Výkon se měří statistikami `?debug=render` a v režimu fotografie (`calls`, `triangles`, `fps`).
- Zamítnuto: externí knihovna postprocessingu (nový balíček), CSM a GTAO (výkon na středních
  GPU), denní cyklus řízený serverem (zbytečná zpráva).

## Dodatek: kolo ladění vzhledu 1 (22. 12. 2026)

- **Bez stropů mlhy.** Stropy jednotlivých materiálů (prstenec, vodopády, siluety) obracely
  pořadí hloubky: vzdálené hory byly ostřejší než údolí před nimi a visely jako opony. Mlha je
  jedna pro všechny materiály; vzdálený opar řídne s výškou cíle (`HAZE_ALTITUDE_M`), štíty se
  tak vyjasní fyzikálně. Hustoty nálad jsou asi o třetinu nižší.
- **Bloom bez celoobrazovkových cílů.** `UnrealBloomPass` + SMAA stály na 1080p asi 15 fps.
  Vlastní dual-filter `SoftBloomPass` (čtvrtinové rozlišení) se přičítá v průchodu gradu, AA
  na vysoké kvalitě je FXAA. Stále jen `three/examples/jsm` a vlastní shadery, žádný balíček.
- **Dynamické rozlišení** 0,75–1 (cíl 55 fps) na předvolbách s postprocessingem, plátno bez MSAA,
  kdykoli běží composer, svět za atlasem nejvýš 5 fps.
- Zamítnuto zatím: impostory vzdálených stromů (geometrie je v rozpočtu, hrdlo je vyplňování),
  TAA (rozmazání a ghosting u stylizované grafiky).

## Dodatek: kolo ladění vzhledu 3 (22. 12. 2026)

- **Opar netónuje celý snímek.** Tón kraje se míchá s bílou, dolní meze oparu klesly, mlha
  začíná až ve 30 m a vrcholy si drží třetinu vlastní barvy. Doplňkový kontrast vrací grade
  (`split_tone`: chladné stíny, teplá světla), ne silnější mlha.
- **Jeden styl stromů v každé vzdálenosti.** Procedurální náhrady se ve středním pásmu
  nekreslí, dokud se GLB načítají; vzdálené varianty i procedurální koruny mají laloky a barevnou
  rampu podle normály. Plynulý dithered přechod mezi pásmy je zamítnut (pásma jsou po 128m
  sektorech, potřeboval by dvojí sítě).
- **Voda odráží skutečnou oblohu** (sdílené uniformy oblohy), ne barvu mlhy s modrým posunem.

## Dodatek: kolo vzhledu 4 (M6.2 §18.6)

- **Impostory vzdálených stromů.** Vzdálené pásmo vegetace kreslí stromy jako čtverce natočené ke
  kameře z atlasu, který klient jednou zapeče z blízkých GLB variant (8 pohledů, albedo
  - normály). Důvod: procedurální koruny vedle GLB stromů dávaly dva styly v jednom snímku
    a vzdálené GLB varianty stály většinu trojúhelníků. Zapečení potřebuje WebGL renderer
    (`activeRenderer()`), proto se děje mimo snímek při načtení vzhledu; bez rendereru (testy)
    se kreslí dosavadní procedurální modely. Oktaedrické impostory zamítnuty (hra se dívá převážně
    z boku, 8 pohledů stačí a atlas je menší).
- **Pásma vegetace i od kamery** (min. vzdálenosti k cíli a ke kameře) a druhý kruh plných GLB
  stromů kolem kamery: přehledové záběry a pohled přes rameno nemají nejbližší stromy v hrubší
  podobě než vzdálené.
