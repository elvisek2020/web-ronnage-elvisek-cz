# Režim fotografie (`apps/client`, M6.2, M6.3)

> Nejde o herní modul simulace, ale o ladicí režim klienta pro smyčku ladění vzhledu:
> pevné záběry světa bez přihlášení a serveru. Specifikace:
> [docs/milestones/M6.2.md](../milestones/M6.2.md) §11.10 a §17,
> [ADR 0041](../adr/0041-render-pipeline-atmosphere.md), atmosféra
> [client-atmosphere.md](client-atmosphere.md).

## Účel

`/?debug=photo&view=<jméno>` nastartuje rovnou svět zóny `zone.greenhollow` – bez API, bez
spojení se serverem a bez účtu (mapa je součástí buildu). Kamera je volná, čas dne a počasí
pevné, HUD skrytý. Funguje ve vývojovém i produkčním buildu, takže se dá vyfotit i nasazená
verze. Skript smyčky ladění čte příznak připravenosti a ukládá snímky s měřením výkonu.

## Soubory

| Oblast       | Soubor (`apps/client/src/`)                                                                                                                                      |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vstup        | `entry.ts` (skript `index.html`) – `photoModeRequested` → `render/photo/photo-boot.ts`, jinak hra (`main.ts` beze změny struktury, kvůli souběžným M4.9 a M4.10) |
| Parametry    | `render/photo/photo-params.ts` – `parsePhotoParams`, `PhotoParams`, `PhotoReadiness`, `globalThis.__ronnagePhoto`                                                |
| Záběry       | `render/photo/views.ts` – `PHOTO_VIEWS` (10 posuzovaných záběrů M6.2 §17, 15 záběrů pobřeží M6.3 §12, 12 M6.4 §14)                                               |
| Režim        | `render/photo/photo-mode.ts` – `startPhotoMode` (svět, kamera, postava, atlas, statistiky)                                                                       |
| Oblečení     | `render/photo/photo-crowd.ts` (lidé pro `crowd=`); co kdo nosí, jde stejnou cestou jako ve hře (`PlayerSnapshot.worn`)                                           |
| Připravenost | `render/photo/photo-readiness.ts` – `PhotoReadinessTracker`, `FpsWindow` (čisté)                                                                                 |
| Testy        | `render/photo/photo-params.test.ts`, `photo-crowd.test.ts`, `photo-readiness.test.ts`                                                                            |

## Parametry URL

`/?debug=photo&view=<jméno>[&x=&z=&h=&look=&tilt=&dist=&fov=&time=&weather=&quality=&hud=&ui=&discover=&figure=&hold=&worn=&weapon=&offhand=&buckles=&class=&body=&hair=&crowd=&foes=&fires=&cold=&air=&freeze=]`

- `debug=photo` (i v seznamu, např. `debug=render,photo`) zapne režim.
- `view` – předvolba z `views.ts`; ostatní parametry ji přepíší, bez `view` platí
  `lipovec_noon` a jméno `custom`.
- Kamera: `x`, `z` = bod pohledu (m), jeho výška = terén + `h` (výchozí 1,5 m); `look` = směr
  pohledu ve stupních (0 = +z/jih, 90 = +x/východ, 180 = sever, 270 = západ); `tilt` = sklon
  dolů (2–90°, 90 = přesně shora); `dist` = vzdálenost kamery (1–900 m); `fov` = svislý úhel (20–90°, výchozí
  45). Od 1,5 m nad terénem ji zem odtlačuje, pod 0,6 m neklesne ([client-camera.md](client-camera.md)).
- `time` = čas dne 0–1, `weather` = `clear|cloudy|rain|fog|ashstorm`.
- `quality` = `low|medium|high` (výchozí uložené nastavení), `hud=1` ukáže statistiky (čas,
  počasí, biom, expozice, kreslicí volání, trojúhelníky, fps, řetězec postprocessingu).
- `ui=atlas` otevře atlas světa (`createWorldAtlas` W5, `discover=all|none`). Kolo 2: atlas sedí
  v herním celoobrazovkovém překryvu (`overlay overlay--fullscreen`, styly `shell.css`
  a `nav.css`), takže má záhlaví a boční panel s popsanou legendou jako ve hře.
- `figure=walk|idle|run|sit` postaví postavu hráče (kód postav ze hry, modely podle kvality) na
  (x, z) čelem ve směru `look` (`sit` = odpočívá na zemi, i s lidmi z `crowd`); při chůzi a běhu jde a kamera ji sleduje. S postavou platí
  i pravidlo budov z M4.14 (`CameraRig.setWalls`) jako ve hře, bez ní si záběry drží kompozici.
- `worn=<hlava>,<tělo>,<nohy>,<ruce>,<boty>` (M6.5) oblékne postavu do pěti předmětů, id bez předpony
  (`worn=guild_helm,guild_armor,guild_leggings,guild_gloves,guild_boots`). Prázdné místo = prosté oblečení,
  prázdná hlava = vlasy; bez `worn` má postava oblečení své třídy jako dosud. `weapon=` a `offhand=` = předměty v rukou
  (nové modely M6.5), `class=rune_mage` = třída, `body=`, `hair=`, `beard=`, `skin=`,
  `hair_color=`, `outfit_color=` = vzhled. Kterýkoli z těchto parametrů postaví stojící postavu, i když chybí `figure`.
  `turn=<stupně>` ji otočí proti směru kamery (180 = tváří k ní).
- `buckles=3333333` (V3) = stupně sedmi přezek v pořadí `EQUIP_SLOTS`, trojka svítí ([client-buckles.md](client-buckles.md)).
- `crowd=<n>` (M6.5, nejvýš 200) = tolik lidí kolem postavy, každý v jiné směsi oblečení, vždy stejní. S `figure=walk|run`
  chodí dokola (postavě dej `hold=1`, jinak s kamerou odejde). Animace a stíny se jim přidělují jako ve hře, takže se na nich dá měřit.
- `foes=<mob>,<mob>` (R2.2, id bez předpony) = tvorové, kteří jsou lidé, vedle sebe v bodě (x, z), čelem ke kameře. Ve vývojovém serveru je drží `__ronnagePhotoDebug.foes`.
- `fires=<x>,<z>;<x>,<z>` (R2.3) = ohně události, které hoří už dlouho, prvních `cold=<n>` je uhašených; `air=calm|smoke` = vzduch dozvuku kolem bodu (x, z).
- Vrchol Hlásky (R2.4, `photo-summit.ts`, obojí jen v okolí x 700–760, z 580–620): `portal=asleep|calling|open` = světlo ve všech obloucích, `bowl=low|calling|empty|quiet` = ohniště,
  `guardian=stands|rises|kneels|fades` a `heat=<0–1>` = strážce, `mark=spark|sweep|beam|cinder|breath` = jeho plocha, `arena=1` = lem arény, `shimmer=1` = třpyt kolem
  postavy; `share=<0–1>` podrží, co zrovna probíhá.
- Sen (V1, `photo-dream.ts`): `dream=<věc>,<věc>` kolem bodu (x, z): `crusts`, `melts`, `clod`, `mark`, `struck` (rána na kůru), `cone`, `warns` (žár se blíží), `glows`, `body`, `fades`, `place` (teplá země), `hem`. `share=<0–1>` podrží břeh, tání, pád,
  výplň i zhasínání. Jen `place` a `hem` potřebují obsah se snem. Samotné `body` nebo `fades` stojí přímo v bodě, jinak 5 m za ním.
- Zkoušky (HN, PV1, `photo-trial.ts`): `trial=<věc>,<věc>`: `places` (obě místa), `armour` nebo `stag` (tělo v bodě x, z), k nim `open`, `listens` (naslouchá), `kneels`, `bare` (bez přilbice), `ends`; `lamps` (stožáry, provazy, kruhy), k nim `under`, `falls`, `rises`, `slips`; `halberds`, `struck`, `sweep`, `hem`.
  `share=<0–1>` podrží pád, cestu lustru, výplň i konec. Věci stojí tam, kde je má obsah: vrchol Hlásky, třeba `x=746&z=599&dist=24&tilt=48&look=180`.
- `quest=<objekt>` a `point=<n>` (M6.1): předmět úkolu na všech svých místech, kamera na daném bodě.
- `people=1` (M6) postaví do scény obyvatele zóny s pracovišti; `npc=<jméno>` (např. `smith_radim`)
  udělá totéž a podívá se na něj zepředu (výchozí `dist=9`, `tilt=20`, `h=1`; `look`, `x`, `z` mají
  přednost), `talk=1` ho nechá mluvit. Jmenovky v záběru nejsou. Kdo chodí (M6.5), je tam, kde ho má hodina `time`; jakmile je scéna hotová, vyrazí a kamera jde s ním
  (s vlastním `x` zůstane stát). Bez `freeze=1`, jinak se nehne.
- `hold=1` (M6.3) nechá jdoucí nebo běžící postavu na místě, jen přehrává animaci. Předvolby
  `kotvin_street` a `kotvin_lane` ho mají zapnuté: bez něj postava odešla podle doby načítání až za
  město. `road_walk` zůstává jako dřív.
- `awaken=<s>` (doplněk W4) ukáže probuzení cestovního kamene v bodě (x, z), zastavené daný
  počet sekund po začátku (0–3,6; záběr bible „probuzení cestovního kamene“).
- `freeze=1` zastaví čas animací na 100 s (voda, mraky, vítr, částice, mihotání) a postava se
  hýbe pevným krokem 1/60 s na snímek: opakovatelné snímky.
- `fixedres=1` (kolo 4) drží plné rozlišení od začátku (dynamické rozlišení vypnuté), takže
  změřené fps je poctivé.
- `qset=pole:hodnota,…` (kolo 1, pomůcka ladění jen v režimu fotografie) přepíše jednotlivá pole
  `RenderQuality` předvolby (čísla, `true`/`false`, řetězce), např.
  `qset=postProcessing:fxaa,shadowMapSize:1024`, a změří, co funkce stojí
  (`applyQualityOverrides` v `photo-params.ts`).

**Pohled z hlášení hráče.** Adresu z čísel, která přišla se „Zpětnou vazbou“, skládá `bugReportViewPath` (`@ronnage/protocol`) z týchž parametrů: `x`, `z` postavy, `h=0`
(herní kamera míří na nohy), `look`, `tilt`, `dist`, `time`, `weather`, `tide`, `rising`, `quality`, `people=1`, `figure=idle`, `turn` a `class`. Vypíše ji `reports show <číslo>`
v řádku `open` a otevře tlačítko v okně „Správa hry“. Stačí ji připsat za adresu kteréhokoli běžícího klienta, i vývojového, a velikost okna nastavit podle `viewport`. Co na obrázku není: ostatní
hráči, tvorové (ani vybraný), kořist, předměty úkolů (ty ukáže jen `quest=`), okna, výstroj postavy a to, co na světě mění její úkoly (na hradě celá vrstva `render/castle-life`: zbroje, střílny s runami, stůl a prapory). Stíny mraků plynou, takže jas téhož místa se může lišit.
Vedle otevřeného okna (`windows` v hlášení, např. Postava, rozhovor nebo síň slávy) hra obraz odsouvá stranou a při rozhovoru kameru přiblíží, fotografie drží postavu uprostřed: místo a směr sedí, výřez ne. Shodu parametrů hlídá `diagnostics/report-view.test.ts`.

Záběr `lake_sunset` má čas 0,737 místo 0,755 z návrhu: při dráze slunce z §11.2 (západ v 0,75)
by v 0,755 slunce už zapadlo, v 0,737 stojí 4° nad obzorem za západním hřebenem a jeho třpyt
přetíná jezero.

**Pobřeží (M6.3).** Rozpočtový záběr je `kotvin_aerial`. Proti návrhu §12 se kamery posunuly, protože bod pohledu nesmí ležet
v domě (stavebnice domy mezi kamerou a cílem zprůhlední) a druhé kolo výtvarné kontroly chtělo jiné místo:

| Záběr                  | Kamera                                                             | Proč                                                                 |
| ---------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------- |
| `kotvin_arrival`       | (511; 1303), směr 70, vzdálenost 13, čas 0,62                      | cestovní kámen v levé třetině, kotva volná mezi postavou a hostincem |
| `kotvin_lane`          | (559; 1330), směr 0, vzdálenost 8, čas 0,42                        | Rybí ulice: průčelí po obou stranách, na konci moře                  |
| `kotvin_bridge`        | vzdálenost 42                                                      | ve 45 m stál v kameře strom                                          |
| `kotvin_harbor_sunset` | (545; 1411), směr 255, sklon 6,5, vzdálenost 37, čas 0,728         | proti slunci: broskvová obloha ve vodě, sluneční cesta, první okna   |
| `kotvin_temple`        | (466; 1292), výška 7,4, směr 235, sklon 7, vzdálenost 27, čas 0,35 | celá svatyně i s věží                                                |
| `kotvin_smithy`        | (499,5; 1318,5)                                                    | výheň mezi sloupy                                                    |
| `raven_beacon`         | (704; 1438), směr 26, vzdálenost 66, čas 0,752                     | věž a paprsek proti moři a ostrovům, ne proti černému srázu          |

`atlas_south` se posuzuje až ve 2. etapě.

## Obydlené mělčiny (P2 až P5)

| Záběr                 | Co ukazuje a čím se mění                                                    |
| --------------------- | --------------------------------------------------------------------------- |
| `shoal_tenants`       | krabi v domech                                                              |
| `shoal_landlord`      | Pan domácí, v noci `time=0.93`                                              |
| `shoal_landlord_pier` | jeho lampa ze západního mola Kotvína                                        |
| `shoal_cabin`         | kajuta v písku, `cabin=2` = dvě vteřiny před bojem                          |
| `shoal_word`          | souboj u kamene, `heat=0`, `0.5`, `1` = první až poslední fáze, `word=over` |
| `shoal_pojd`          | „Pojď.“, `word=said`                                                        |
| `shoal_lamps`         | lampy u Dvorku, `lamps=0` až `2`                                            |
| `shoal_lights`        | řada světel z mola, `lights=3`, `8`, `9`                                    |
| `shoal_fog`           | mlha po odvlečeném člunu                                                    |

Bod pohledu obou záběrů z mola je na x 478 místo 471 ze zadání: tam výhled zakrývala plachetnice a sloupy lamp. Tvorové z `foes` stojí po pěti v řadě, větší má víc místa. `load=1` naloží člun, `far=1` ukáže jen vzdálenou lampu.

## Kamera v ruce nástroje

`globalThis.__ronnagePhotoDrive` (`render/photo/photo-drive.ts`, jen v režimu fotografie) dovolí nástroji `tools/trailer` vést kameru snímek po snímku:
`pose({x, y, z, look, tilt, dist, fov, time, tide, focus})` ji postaví přesně a hned (`y` je výška nad mořem, `focus` = kolem čeho se kreslí jemně),
`beacon(lit)` obarví maják na Hlásce, `awake(ids)` řekne, které kameny už jsou vzhůru, `awaken(id)` jeden probudí, `landAt(x, z)` řekne výšku země a `pending()`, kolik práce svět ještě má. Dokud ho nikdo nezavolá, nic se nemění. Viz [trailer-tools.md](../trailer-tools.md).

## Připravenost

`globalThis.__ronnagePhoto = { ready, view, frame, calls, triangles, fps, resolutionScale }` se
zapisuje každý snímek. Kolo 1: fps se měří se zapnutým dynamickým rozlišením (jako ve hře,
`resolutionScale` 0,75–1); `globalThis.__ronnagePhotoFullRes()` ho vypne, takže snímek pro
hodnocení má plné rozlišení (`capture.mjs` ho volá po změření fps). `ready` je true, když je scéna zóny ve světě, žádné načítání assetů neběží
(`DefaultLoadingManager`), statistiky kreslení se 30 snímků nezměnily (dlaždice terénu,
rekvizity a porost kolem kamery jsou postavené), M6.3: svět nemá rozdělanou práci
(`WorldScene.pendingWork()`: terén, porost, město; u postavy, která odchází, se nečeká) a od scény uběhlo aspoň 30 snímků. Po 75 s je
záběr připravený vždy (`<html data-photo-timed-out="1">`), aby rozbitý asset neblokoval smyčku.
Chyba startu se zapíše do `<html data-photo-error>`. `calls` a `triangles` počítají všechny
průchody snímku včetně postprocessingu.

## Smyčka ladění vzhledu

Postup a skript jsou v [M6.2.md §17](../milestones/M6.2.md): build klienta, `vite preview`
(nebo Vite dev), pak skript CDP (mimo repo) projde všech deset záběrů v rozlišení 1920 × 1080
na kvalitě `high`, `medium` a `low`, uloží snímky a řádek statistik na záběr. Rozpočty
kreslení a fps jsou v §10.7.
