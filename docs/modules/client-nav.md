# Orientační HUD klienta (`apps/client/src/ui/nav`, M4.5)

> Nejde o herní modul simulace (`packages/sim`), ale o část klienta: kompas, minimapa, mapa zóny
> (klávesa `M`) se špendlíkem a prozkoumanými místy a cedule při vstupu do pojmenované oblasti.
> Specifikace: [docs/milestones/M4.5.md](../milestones/M4.5.md) §7.2–7.5, napojení do aplikace
> popisuje [client-shell.md](client-shell.md), kontrakty [docs/CONTRACTS.md](../CONTRACTS.md).
>
> **M6.2:** po načtení scény zóny otevírá `M` malovaný atlas světa místo mapy zóny a minimapa
> ořezává jeho obraz (mapa zóny níže zůstává pro zónu bez scény); minimapa ukazuje cestovní kameny,
> cedule neopakuje stejný kraj a mlha se převádí z 32 × 32 na 128 × 128. Popis:
> [client-world-map.md](client-world-map.md), cestování [client-travel.md](client-travel.md).

## Účel

Hráč má vědět, kde je, kam se dívá a kam jít. Všechno se kreslí jen z dat, která klient už má:
scéna zóny zapečená do buildu (`virtual:ronnage-zone-scenes`: povrch, rekvizity), průvodce světem
`__WORLD_GUIDE__` (pojmenované oblasti s doporučenými úrovněmi, pásma obtížnosti) a entity ze
stavu `state.players` / `state.mobs`. Tečky na minimapě a mapě jsou proto jen to, co hráč vidí
i ve 3D (AOI), nic neprozradí. Server o orientačním HUD neví, protokol ani databáze se ho
netýkají; jediný záměr, který odchází na server, je kliknutí do minimapy (`move_to` stejnou cestou
jako kliknutí na zem).

## Rozhraní (fasáda)

`ui/nav/index.ts` (kontrakt návrháře, neměnit bez integrátora): `createNavHud(options) → NavHud`.
Aplikace (`app.ts`, W4) vytvoří jeden HUD na návštěvu světa a dodá:

| Vstup         | Význam                                                                                                                                  |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `source`      | `NavSource`: vlastní poloha a natočení, úroveň, směr kamery (`cameraBearing`, po směru hodin od severu), viditelné entity, vybraný cíl  |
| `settings`    | úložiště nastavení: `interface.showCompass`, `showMinimap`, `minimapRotate`, `minimapZoom` (HUD zapisuje přiblížení a otáčení minimapy) |
| `overlays`    | hostitel překryvů: mapa zóny je překryv `fullscreen` (Esc, fokus a `inert` řeší hostitel)                                               |
| `guide`       | `bakedWorldGuide()`, bez průvodce není cedule, značka městečka ani popisky oblastí                                                      |
| `moveTo`      | kliknutí do minimapy: aplikace pošle `move_to` (s `run`) jako při kliknutí na zem                                                       |
| `storage`     | `localStorage` (nebo null = jen paměť) pro špendlík a prozkoumaná místa                                                                 |
| `characterId` | klíč úložiště (špendlík a mlha jsou pro každou postavu a zónu zvlášť)                                                                   |

Metody: `setZone(zone, scene)` (po `welcome` a znovu po načtení scény; stejná zóna podruhé nic
neresetuje, takže se cedule neopakuje), `toggleMap()`, `mapOpen`, `zoomMinimap(±1)`,
`setActive(false)` (pozastaví překreslování, schová ceduli, uloží mlhu; otevřená mapa se kreslí
dál), `destroy()` (zavře mapu, zastaví smyčku, odhlásí odběr nastavení, uloží mlhu).

## Soubory

| Soubor                                                                                                                  | Obsah                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`                                                                                                              | rozhraní fasády (finální) a `createNavHud`: smyčka `requestAnimationFrame`, propojení modelů a pohledů, nastavení, překryv mapy (čisté moduly tento soubor nikdy neimportují, žádný cyklus) |
| `nav-model.ts`                                                                                                          | bez DOM: zóna a její průvodce, sledování oblasti, mlha (načtení, odkrývání, ukládání nejvýš po 5 s), špendlík                                                                               |
| `geometry.ts`                                                                                                           | úhly, směr k bodu, projekce mapy s otočením a její inverze, kruhový výřez, přichycení k okraji                                                                                              |
| `compass-model.ts`                                                                                                      | pás kompasu: okno 180°, dílky po 15°, 8 světových stran, značky (cíl, městečko, špendlík) s přichycením k okraji a vzdáleností                                                              |
| `raster-spec.ts`                                                                                                        | popis obrázku celé zóny (2 px na metr) jako seznam kreslicích operací: povrch po řádcích, stromy a velké kameny, stavby                                                                     |
| `marks.ts`                                                                                                              | tečky entit (tvar a barva podle obtížnosti), značky v kruhové minimapě, kroky přiblížení                                                                                                    |
| `fog.ts`                                                                                                                | mlha v1: bitová mapa buněk 8 m, odkrytí v okruhu 40 m, uložení `{"c","r","b"}` (base64)                                                                                                     |
| `nav-storage.ts`                                                                                                        | klíče úložiště, čtení a zápis špendlíku, přístup k úložišti, který nikdy nevyhodí výjimku                                                                                                   |
| `area-tracker.ts`                                                                                                       | `AreaTracker` (potvrzení změny oblasti po 600 ms, první poloha hned), druhý řádek cedule (úrovně / bezpečné místo)                                                                          |
| `palette.ts`                                                                                                            | barvy mapy (jen vzhled)                                                                                                                                                                     |
| `compass-view.ts`, `minimap-view.ts`, `zone-map-view.ts`, `area-banner-view.ts`, `draw.ts`, `raster.ts`, `nav-icons.ts` | tenké DOM a canvas lepidlo bez logiky (netestuje se, Vitest běží v Node)                                                                                                                    |
| `../styles/nav.css`                                                                                                     | styly všech částí včetně varianty překryvu `fullscreen`                                                                                                                                     |

Čisté moduly mají testy vedle sebe (`*.test.ts`): kompas, projekce a inverze, popis rastru,
mlha (kódování, odkrývání, nesouhlas velikosti), špendlík, sledování oblasti (zpoždění, první
poloha, město / žádná oblast), tečky a přiblížení, model HUD s falešným úložištěm.

## Chování

- **Časování:** jedna smyčka `requestAnimationFrame`, běží jen při `active` nebo otevřené mapě.
  Takt HUD je 100 ms (10 Hz): sledování oblasti a cedule, odkrytí mlhy, popisek oblasti, značky
  kompasu, překreslení minimapy i mapy. Mezi takty se při otáčení kamery (změna o víc než 0,5°)
  posune jen pás kompasu a v režimu otáčení minimapa (nejvýš ~30 Hz), aby otáčení nesekalo.
- **Kompas:** pás nahoře uprostřed, okno 180° kolem směru kamery, popisky `ui.nav.dir_*`
  (sever zvýrazněný). Značky: cíl (jen když je ve stavu a žije), městečko (střed první oblasti
  `town`, uvnitř městečka se neukazuje) a špendlík; mimo okno se přichytí k okraji se šipkou.
  Vzdálenost pod značkou (od 3 m); když se dvě značky překrývají, vzdálenost má jen důležitější
  (cíl > špendlík > městečko).
- **Minimapa:** kulatá, 180 px, ostrá i na HiDPI (DPR max. 2). Od M4.11 (ADR 0043) sedí přímo
  v pravém horním rohu (`styles/nav.css` `top: 8px; right: 8px`, bronzový lem); tlačítko nabídky
  se přesunulo vlevo nahoru. Jméno oblasti a tlačítka přiblížení a otáčení jsou na bronzovém
  podstavci `.nav-minimap__plinth` zasunutém 22 px pod kruh (prvek vytváří `minimap-view.ts`,
  vzhled `styles/nav.css`).
  Obrázek zóny se vytvoří jednou na scénu (bez scény jednobarevná plocha velikosti zóny). Poloměr
  24/40/60/72 m podle `interface.minimapZoom`. Nejširší poloměr je schválně menší než serverové
  `max_target_distance_m` (80 m): kliknutí se měří od vykreslené postavy, server od své pozice
  (náskok při běhu až 7 × 0,35 m a odchylka do 3 m), takže ani kliknutí na okraj kruhu za běhu
  není `too_far` (hlídá test v `marks.test.ts`, který čte `content/balance.yaml`). Otáčení s kamerou (nahoře je směr pohledu, na okraji „S“)
  nebo sever nahoře. Tečky: hráči modré kosočtverce, tvorové kruhy v barvě obtížnosti
  (`conBand`), útočící bez varování trojúhelníky, mrtví průhlední, cíl s kroužkem; městečko
  a špendlík se mimo kruh přichytí k okraji; vlastní šipka ve středu. Pod mapou název oblasti
  (nebo zóny) a tlačítka −, otáčení, +. Levé kliknutí do kruhu = dojít tam (inverzní projekce
  z `getBoundingClientRect` a `clientX/Y`, funguje i se zvětšeným rozhraním), pravé nic.
- **Mapa zóny (`M`):** překryv přes celou obrazovku s obrázkem zóny, mlhou neprozkoumaných míst
  (měkké okraje), popisky oblastí (divoké oblasti s doporučenou úrovní, památky menší pod svým
  obdélníkem, úzké pásy svisle), městečkem, špendlíkem, tečkami a šipkou, legendou (včetně pěti
  barev obtížnosti) a tlačítky Odebrat špendlík / Zapomenout prozkoumaná místa / Zavřít mapu.
  Levé kliknutí položí špendlík, pravé ho odebere.
- **Špendlík:** jeden na postavu a zónu, `ronnage.mappin.v1.<characterId>.<zoneId>` =
  `{"x":…,"z":…}`; neplatná nebo mimo zónu uložená hodnota = žádný špendlík.
- **Mlha v1:** jen pohodlí v prohlížeči (celá mapa je v buildu, nic neskrývá), buňky 8 m, odkrytí
  40 m kolem postavy každý takt, `ronnage.mapfog.v1.<characterId>.<zoneId>`, ukládá se nejvýš
  po 5 s, při změně zóny, pozastavení a odchodu. Jiná velikost mřížky nebo poškozená data =
  prázdná mlha. Selže-li zápis, HUD dál pokračuje jen v paměti (hráč nic nevidí). Minimapa mlhu
  nepoužívá. Serverová mlha je až M6.2.
- **Cedule oblasti:** při potvrzeném vstupu do oblasti (ne do „žádné oblasti“) název písmem
  titulků a pod ním „Doporučená úroveň 1–2“, „Doporučená úroveň 5“ nebo „Bezpečné místo“
  (městečko), 3,5 s a 300 ms prolnutí (s `prefers-reduced-motion` bez animace), `role=status`
  a `aria-live=polite`. První poloha po vstupu do světa se ohlásí hned.

## Texty (i18n)

Blok `ui.nav` v `content/i18n/cs.yaml` (kompas, minimapa, mapa, cedule). Legenda mapy si půjčuje
`ui.target.con.*` a `ui.target.aggressive` (blok W4). `ui.nav.marker_target` zatím nevyužívá
nic: `NavEntity` nenese jméno cíle (titulek značky by byl bez jména).

## Omezení a další kroky

- Tečky jsou jen entity v AOI (3 × 3 buňky po 32 m), minimapa s poloměrem 72 m proto na okraji
  nemusí ukázat všechno, co by se do kruhu vešlo.
- Mlha je jen v prohlížeči (v1); jiný prohlížeč nebo smazání dat začíná znovu.
- Nápověda mapy zmiňuje klávesu `M` napevno; po přenastavení klávesy může nesouhlasit.
- Bez zvuku cedule (zvuk mimo rozsah M4.5).
