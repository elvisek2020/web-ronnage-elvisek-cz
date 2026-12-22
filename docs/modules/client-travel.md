# Cestovní kameny a objevy v klientovi (`apps/client/src/ui/travel`, M6.2)

> Nejde o herní modul simulace, ale o část klienta: panel cestovního kamene, pruh sesílání cesty,
> oznámení objevů, řádky Deníku a napojení na atlas. Pravidla (objev do 8 m, cesta od kamene do
> 5 m, 4 s sesílání, 60 s nabíjení, přistání v kruhu 2–4 m, body oživení) jsou na serveru, viz
> sim moduly [discovery.md](discovery.md) a [travel.md](travel.md), protokol a rozhodnutí
> [ADR 0040](../adr/0040-waystones-discovery.md), specifikace
> [docs/milestones/M6.2.md](../milestones/M6.2.md) §5, §12.2. Atlas: [client-world-map.md](client-world-map.md).

## Zprávy (`net/world-messages.ts`)

Čtyři S→C zprávy vlastníka postavy a C→S záměr; kontrola tvaru (`toDiscoveries`,
`toDiscoveryFound`, `toTravelState`, `toTravelRejected`) nikdy nevěří drátu víc než kontraktu
`packages/protocol/src/travel.ts`: id jen jako id obsahu, čísla konečná a rozumná, neznámý důvod
zamítnutí → `invalid`, text vždy z tabulky protokolu `TRAVEL_REJECT_REASONS`. Odběr
`watchWorldMessages(room, handlers)` je mimo `net/connection.ts` (patří dřívějším milníkům; kvůli
sloučení s M4.9 a M4.10): aplikace ho volá v `onRoom` přes `WorldTravel.setRoom(room)`, při nové
místnosti se starý odběr umlčí.

| Zpráva                | Co klient udělá                                                                                                      |
| --------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `discoveries`         | po každém `self`: nahradí známé kameny a místa, předá je atlasu a minimapě                                           |
| `discovery_found`     | nový kámen nebo místo: oznámení „Objev“, řádek Deníku, u kamene efekt probuzení a zvuk, u vyhlídky pohyb kamery      |
| `travel_state`        | `to` = sesílání (pruh, závoj), konec `arrived` = záblesk + „Jsi u kamene …“, jiný konec za sesílání = „přerušila se“ |
| `travel_rejected`     | upozornění `error.travel_*` (u `cooldown` se sekundami)                                                              |
| C→S `waystone_travel` | `app.ts` `sendWaystoneTravel(to)`: nový `seq` z čítače pohybových záměrů (jako `attack`), převezme řízení klávesami  |

## Stav (`travel-model.ts`, čistý, testovaný)

`TravelModel` drží objevy, sesílání (`to`, konec v lokálním čase, délka), nabíjení, kámen, u kterého
postava stojí (`updatePose` → `nearWaystone` z atlasu, poloměr `balance.world.waystone_use_radius_m`
zapečený do buildu jako `__WORLD_GUIDE__.travel.waystoneUseRadiusM`, žádné číslo v kódu), a překládá zprávy na
prezentaci: `found()` (oznámení a Deník, opakovaný objev po obnovení spojení mlčí),
`applyTravelState()` (`started` / `arrived` / `interrupted`), `rejected()`, `precheck()` (klientská
předkontrola kliknutí: neznámý cíl, ne u kamene, stejný kámen, probíhá cesta, nabíjení; jinak se
pošle, rozhoduje server), `respawnArrival()` (po oživení: poloha u bodu oživení jiného než spawn
zóny → „Probouzíš se u kamene …“).

## Rozhraní (`ui/travel/index.ts`)

`createWorldTravel(options) → WorldTravel`, jeden na návštěvu světa. Volby: `t`, `host` (element
světového HUD, kam se připojí panel, pruh, závoj a oznámení), `guide` (`__WORLD_GUIDE__`),
`send(to)`, `notice(key, params)`, `journal(entry)`, `nav` (orientační HUD: `setDiscoveries`,
`setNearWaystone`, `toggleMap`, `mapOpen`), nepovinné `openMap()` (tlačítko mapy v panelu;
aplikace předá `App.toggleMap`, takže průvodce prvními kroky i tlačítka oken o mapě vědí jako
u klávesy), `selfPose()`, `mapKey()` a nepovinné `effects`:

| Efekt                       | Kdo ho dodá                                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------------ |
| `awaken(id)`                | `WorldView.playWaystoneAwakening(id)` (W3/W4: runový kruh, sloup světla); chybí-li, přeskočí se        |
| `vista(yaw, tilt, dist, 6)` | `CameraRig.playVista(...)` (W4, 6 s oddálení kamery u vyhlídky); chybí-li, přeskočí se                 |
| `chime()`                   | `audio.levelUp()` (zvon u probuzeného kamene)                                                          |
| `discovered(ids)`           | `WorldView.setDiscoveredWaystoneIds(ids)` po každé změně objevů: paprsky známých kamenů jsou tyrkysové |

Aplikace je napojí přímo na `WorldView.playWaystoneAwakening` a `CameraRig.playVista`. Metody `WorldTravel`: `setZone(zone)` (po `welcome`),
`setRoom(room)`, `travelTo(id)` (panel, atlas), `setDead(dead)` (z vlastního `dead`), `setActive`,
`model`, `destroy()`.

## Prvky HUD (`travel-ui.ts`, `travel.css`)

- **Panel cestovního kamene** vpravo pod minimapou, jen když postava stojí u objeveného kamene
  (a nesesílá): seznam všech kamenů zóny (objevené jsou tlačítka s doporučenými úrovněmi kraje,
  neobjevené ztlumené, „Tady stojíš“), řádek nabíjení s odpočtem (tlačítka jsou pak vypnutá)
  a tlačítko „Mapa světa (M)“ (po kliknutí myší si nenechá fokus, jako tlačítka oken). Řádek nabíjení je nad seznamem, aby byl vidět i na nízkém okně.
- **Umístění panelu (jediné pravidlo):** panel patří do sloupce minimapy a nikdy z něj nevyčnívá.
  Začíná pod podstavcem minimapy (`--topright-bottom` v `styles/hud-layout.css`: 250 px, se
  skrytou mapou 44 px), je široký 184 px (8 px od pravého okraje) a končí 10 px nad spodním
  celkem (tokeny `--bar-h`, `--medal`, `--vital-bar-gap`, `--cluster-stacked` z `gauges.css`);
  delší obsah se posouvá uvnitř. Kniha dovedností (vpravo 204 px), inventář (vpravo 200 px),
  nápisy uprostřed (220 px volných po stranách) i panel postavy (vlevo) tak zůstanou vedle něj
  a pro otevřená okna není potřeba žádná výjimka. Výška okna se dělí `--ui-scale`; když na panel
  zbývá méně než 200 px (1280 × 720 při měřítku 1,4), schová se věta s nápovědou, ať je místo pro
  kameny. Popisky světa pod panelem slábnou (`hud-occluders.ts`).
- Spustí-li se cesta z atlasu, atlas se zavře (je vidět postava a pruh).
- **Pruh sesílání** nad ukazateli života a many a dvěma řádky vlastních efektů, ve svislé ose
  lišty akcí (tokeny `gauges.css`, tedy vpravo od chatu, i když se celek skládá pod něj) a vlevo
  od sloupce minimapy, široký 200–440 px: tyrkysová náplň běží kompozitorem (CSS transition přes
  zbývající čas), třpyt, název cíle a nápověda „Pohyb, útok nebo zásah cestu přeruší.“
- **Závoj obrazovky**: během sesílání pulzující tyrkysová vinětace, při příchodu krátký záblesk.
- **Oznámení objevu** nahoře uprostřed: otáčející se runový kruh s kamenem, „OBJEV“, název
  v Cinzelu se zlatým přechodem, věta podle druhu (kámen tyrkysově, místo a vyhlídka zlatě);
  fronta, 4,6 s na jedno. Stojí pod nápisem oblasti (`--area-banner-top` a `--area-banner-h`
  v `nav.css`; vstup na místo ukáže oboje), v nízkém okně nejníž nad spodním celkem a během
  invaze bez kruhu, aby se vešlo.
- Respektuje `prefers-reduced-motion` (žádné animace, záblesk vypnutý).

Žádný prvek dřívějších milníků (koule, lišta akcí, kniha dovedností, lobby, kořist, menu
správce) se nemění.

## Napojení v `app.ts` (řádky `// M6.2`)

Import, pole `travel` v `ActiveWorld`, vytvoření po chatu (blok `// M6.2 ↓ … ↑`), `onTravel` pro
orientační HUD, `travel.setZone` v `onWelcome`, `travel.setRoom` v `onRoom`,
`active.travel.setDead` v `selfChanged`, `active.travel.destroy()` při odchodu ze světa a metoda
`sendWaystoneTravel`.

## Testy

`net/world-messages.test.ts` (tvary, záložní důvody, odběr a jeho umlčení, schéma záměru),
`ui/travel/travel-model.test.ts` (objevy a jejich prezentace, sesílání a příchod, přerušení,
zamítnutí, kámen u postavy, předkontrola, řádek o oživení). E2E `pnpm e2e -- world` ověřuje celý
tok proti serveru (objevy, cestu, nabíjení, objevy po novém přihlášení).
