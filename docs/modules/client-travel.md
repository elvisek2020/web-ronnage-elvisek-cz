# Cestovní kameny a objevy v klientovi (`apps/client/src/ui/travel`, M6.2, M4.13)

> Nejde o herní modul simulace, ale o část klienta: panel cestovního kamene, pruh sesílání cesty,
> oznámení objevů, řádky Deníku, napojení na atlas a od M4.13 popisek nad každým kamenem. Pravidla (objev do 8 m, cesta od kamene do
> 5 m, 4 s sesílání, 60 s nabíjení, přistání v kruhu 2–4 m, body oživení) jsou na serveru, viz
> sim moduly [discovery.md](discovery.md) a [travel.md](travel.md), protokol a rozhodnutí
> [ADR 0040](../adr/0040-waystones-discovery.md), specifikace
> [docs/milestones/M6.2.md](../milestones/M6.2.md) §5, §12.2 a
> [docs/milestones/M4.13.md](../milestones/M4.13.md) §5.1, §5.2. Atlas: [client-world-map.md](client-world-map.md).

## Zprávy (`net/world-messages.ts`)

Čtyři S→C zprávy vlastníka postavy a C→S záměr; kontrola tvaru (`toDiscoveries`,
`toDiscoveryFound`, `toTravelState`, `toTravelRejected`) nikdy nevěří drátu víc než kontraktu
`packages/protocol/src/travel.ts`: id jen jako id obsahu, čísla konečná a rozumná, neznámý důvod
zamítnutí → `invalid`, text vždy z tabulky protokolu `TRAVEL_REJECT_REASONS`. Odebírá je
`features/travel/feature.ts` přes hostitele ([client-host.md](client-host.md), M4.20), i `gm_result` na cestu správce.

| Zpráva                | Co klient udělá                                                                                                      |
| --------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `discoveries`         | po každém `self`: nahradí známé kameny a místa, předá je atlasu a minimapě                                           |
| `discovery_found`     | nový kámen nebo místo: oznámení „Objev“, řádek Deníku, u kamene efekt probuzení a zvuk, u vyhlídky pohyb kamery      |
| `travel_state`        | `to` = sesílání (pruh, závoj), konec `arrived` = záblesk + „Jsi u kamene …“, jiný konec za sesílání = „přerušila se“ |
| `travel_rejected`     | upozornění `error.travel_*` (u `cooldown` se sekundami)                                                              |
| C→S `waystone_travel` | záměr `travel` ([client-host.md](client-host.md)): nový `seq` jako `attack`, převezme řízení klávesami               |

**Přesun správce (M4.17, [ADR 0062](../adr/0062-staff-travel.md)):** `jumpTo(id)` pošle `gm_command travel` se zónou z `welcome`
(volba `sendStaff`). `gm_result` na `travel`: úspěch zavře mapu, zableskne a ukončí vlastní záměry jako běžná cesta (chůze
k osobě či předmětu, odložený útok; `onStaffJump`), odmítnutí se ukáže v otevřené mapě. Klient
nic nekontroluje předem, o roli i kameni rozhoduje server.

## Stav (`travel-model.ts`, čistý, testovaný)

`TravelModel` drží objevy, sesílání (`to`, konec v lokálním čase, délka), nabíjení, kámen, u kterého
postava stojí (`updatePose` → `nearWaystone` z atlasu, poloměr `balance.world.waystone_use_radius_m`
zapečený do buildu jako `__WORLD_GUIDE__.travel.waystoneUseRadiusM`, žádné číslo v kódu), a překládá zprávy na
prezentaci: `found()` (oznámení a Deník, opakovaný objev po obnovení spojení mlčí),
`applyTravelState()` (`started` / `arrived` / `interrupted`), `rejected()`, `precheck()` (klientská
předkontrola kliknutí: neznámý cíl, ne u kamene, stejný kámen, probíhá cesta, nabíjení; jinak se
pošle, rozhoduje server), `respawnArrival()` (po oživení: poloha u bodu oživení jiného než spawn
zóny → „Probouzíš se u kamene …“), `recharged()` (jak daleko je nabíjení, 0–1).

**Příchod se řekne jednou (M6.3, `ui/nav/arrival-line.ts`):** `nav.withBanner(podtitul, jinak)` počká 0,7 s po závoji na ceduli
oblasti. Přijde-li, příchod cestou kamene se nehlásí zvlášť a „Probouzíš se u kamene …“ je její druhý řádek; bez cedule se ukáže
oznámení jako dřív. Do Deníku jde řádek o oživení vždy.

**Cedule místa (M6.3):** tmavý pás je stejně silný pod oběma řádky (58 %). V okně nižším než 800 px je hned pod kompasem a menší
(`--area-banner-top`, `--area-banner-h` v `nav.css`), aby hlava postavy zůstala volná. Do 24 px kolem ní zmizí každá jmenovka i vlastní
(`OccluderRect.clears`).

**Pohled po příchodu (M6.3, `render/arrival-view.ts`):** kámen může mít v `content/visuals/world.yaml` `arrivals` směr, náklon
a vzdálenost kamery. `WorldView` ji nastaví jednou v okamžiku, kdy se postava objeví do `radius_m` od kamene (cesta, oživení, vstup do
hry), tedy za závojem; ne když hráč kameru zrovna otáčí nebo postavu řídí. Dnes ho má jen Kotvín.

## Rozhraní (`ui/travel/index.ts`)

`createWorldTravel(options) → WorldTravel`, jeden na návštěvu světa. Volby: `t`, `host` (element
světového HUD, kam se připojí panel, pruh, závoj a oznámení), `guide` (`__WORLD_GUIDE__`),
`send(to)`, `notice(key, params)`, `journal(entry)`, `nav` (orientační HUD: `setDiscoveries`,
`setNearWaystone`, `toggleMap`, `mapOpen`), nepovinné `openMap()` (tlačítko mapy v panelu;
aplikace předá `App.toggleMap`, takže průvodce prvními kroky i tlačítka oken o mapě vědí jako
u klávesy), `selfPose()`, `mapKey()` a nepovinné `effects`:

| Efekt                       | Kdo ho dodá                                                                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `awaken(id)`                | `WorldView.playWaystoneAwakening(id)` (W3/W4: runový kruh, sloup světla); chybí-li, přeskočí se                                            |
| `vista(yaw, tilt, dist, 6)` | `CameraRig.playVista(...)` (W4, 6 s oddálení kamery u vyhlídky); chybí-li, přeskočí se                                                     |
| `chime()`                   | `audio.levelUp()` (zvon u probuzeného kamene)                                                                                              |
| `discovered(ids)`           | `WorldView.setDiscoveredWaystoneIds(ids)` po každé změně objevů: paprsky známých kamenů jsou tyrkysové a (M4.13) popisek kamene změní stav |

Aplikace je napojí přímo na `WorldView.playWaystoneAwakening` a `CameraRig.playVista`. Metody `WorldTravel`: `setZone(zone)` (po `welcome`),
`roomChanged()`, jedna metoda na každou zprávu, `travelTo(id)` (panel, atlas), `jumpTo(id)` (správci), `setDead(dead)`, `setActive`,
`model`, `destroy()`.

## Prvky HUD (`travel-ui.ts`, `travel.css`)

- **Panel cestovního kamene** vpravo pod minimapou (od M6.1 první v pravém sloupci `.hud__right`, pod ním
  řádek prvního sledovaného úkolu), jen když postava stojí u objeveného kamene
  (a nesesílá): objevené kameny jako tlačítka s doporučenými úrovněmi kraje, jeden řádek „8 kamenů zbývá objevit“,
  který se kliknutím rozbalí na jména (M6.3), a tlačítko „Mapa světa (M)“ (po kliknutí myší si nenechá fokus, jako tlačítka oken).
  Během nabíjení je místo nápovědy jediný řádek s odpočtem a tenký ukazatel; cíl zůstává v plném kontrastu, jen vypnutý, a na
  řádku má zbývající čas. Řádky se při odpočtu nepřekreslují, mění se jen texty.
  Objevený kámen, od kterého je nejblíž k cíli sledovaného úkolu (`WorldTravelOptions.questGoal`, `nearestTo`), nese jeho
  značku. Z kamene na hradě se počítá i cesta dolů (`metresFromStone`, `areas[].way_in`), jinak by ho nesl i pro cíl pod jeho útesem. V nízkém sloupci (místo 300–341 px, např. 1280 × 720) dá tlačítko mapy místo řádku úkolu, klávesa a tlačítko mapy
  jsou vidět hned pod ním.
- **Šířka panelu (M4.13):** 23,5 % místní šířky HUD (`--hud-width`), nejméně 184 a nejvýš 300 px,
  takže od okna 1280 px při měřítku 1 je každý kámen i nadpis na jednom řádku; v užším HUD se stav
  zalomí pod název. **Jediné pravidlo pro otevřená okna:** s otevřenou knihou dovedností (vpravo
  204 px) nebo oknem postavy (vpravo 200 px, M4.14) je panel zpátky ve sloupci minimapy (184 px, `:has()`
  v `travel.css`), takže obě okna zůstávají na svém místě (pod místní šířkou 1100 px okno postavy
  panel zakryje). Na nízkém okně (`--travel-roomy` 0) má pak
  nadpis jen název kamene; část „Cestovní kámen ·“ (`.travel-panel__kind`) zůstává pro čtečky.
- **Rozhovor a obchod (M6):** obchodníci stojí u kamenů, proto je panel skrytý, dokud je otevřené okno
  rozhovoru nebo obchodu (`.rl-frame`), a po zavření se vrátí.
- **Jeden odpočet (M6.3):** `TravelModel.rest(now)` (`{seconds, share}` nebo null) čte panel, atlas (`nav.setTravelRest`) i kontrola
  před odesláním. Nové místo, které cestu nabízí, čte totéž, nikdy si čas nepočítá samo.
- **Deset kamenů (M6.3):** seznam nemá kámen, u kterého postava stojí (je v nadpisu), a jmenuje jen ty, kam se dá cestovat
  (`TravelModel.destinations`); poslední tichý řádek řekne, kolik kamenů zbývá objevit (`undiscoveredCount`), bez jmen. Panel leží v obalu `.travel-slot`, který má výšku
  volného místa a je kontejner (`container: travel / size`): pod 220 px (1280 × 720 při měřítku 1,4) zmizí tlačítko „Mapa světa“, protože
  klávesa i tlačítko oken jsou hned pod panelem, a zbylé místo dostanou kameny. Obal nebere myš.
- **Umístění panelu:** 8 px od pravého okraje, začíná pod podstavcem minimapy (`--topright-bottom`
  v `styles/hud-layout.css`: 250 px, se skrytou mapou 44 px) a končí 10 px nad spodním celkem
  (tokeny `--bar-h`, `--medal`, `--vital-bar-gap`, `--cluster-stacked` z `gauges.css`). Když na panel
  zbývá méně než 400 px (`--travel-roomy`, schod 0/1 px), schová se věta s nápovědou a řádky se sníží z 28 na 24 px.
  Dlouhý seznam se posouvá, nadpis a vycentrované tlačítko „Mapa světa“ zůstávají vidět. Oba druhy řádků mají
  stejné rozměry, takže názvy lícují. Výška okna se dělí `--ui-scale`.
  Popisky světa pod panelem mizí (`hud-occluders.ts`).
- Spustí-li se cesta z atlasu, atlas se zavře (je vidět postava a pruh).
- **Pruh sesílání** nad ukazateli života a many a dvěma řádky vlastních efektů, ve svislé ose
  spodního celku, tedy medailonu úrovně (M4.13: střed lišty akcí plus polovina bloku tlačítek oken;
  tokeny `gauges.css`, tedy vpravo od chatu, i když se celek skládá pod něj) a vlevo od sloupce
  minimapy, široký 200–440 px: tyrkysová náplň běží kompozitorem (CSS transition přes
  zbývající čas), třpyt, název cíle a nápověda „Pohyb, útok nebo zásah cestu přeruší.“
- **Závoj obrazovky**: během sesílání pulzující tyrkysová vinětace, při příchodu krátký záblesk.
- **Oznámení objevu** nahoře uprostřed: otáčející se runový kruh s kamenem, „OBJEV“, název
  v Cinzelu se zlatým přechodem, věta podle druhu (kámen tyrkysově, místo a vyhlídka zlatě);
  4,6 s na jedno. Od M6.1 čeká na řadu ve společné frontě s cedulí oblasti a splněnými úkoly
  (`announceDiscovery`, [client-quests.md](client-quests.md)) a stojí nahoře nad postavou, v nízkém okně nejníž nad spodním celkem a během
  invaze bez kruhu, aby se vešlo.
- Respektuje `prefers-reduced-motion` (žádné animace, záblesk vypnutý).

Žádný prvek dřívějších milníků (koule, lišta akcí, kniha dovedností, lobby, kořist, menu
správce) se nemění.

## Průchod obloukem (R2.4)

`travel_state` s `portal: true` vede k portálu, ne ke kameni: jméno dá `portalNameKey`, slova jsou `ui.portal.*`, nabíjení kamenů se neukáže. Pruh, clona a zrušení jsou stejné.
Posílá ho a kreslí funkce `portals` ([client-portals.md](client-portals.md)), začátek a konec průchodu jí řekne `PORTALS.channel`.

## Popisek nad kamenem (M4.13, `render/waystone-labels.ts`)

`WaystoneLabels` drží jeden `CSS2DObject` na každý kámen zóny ze světového průvodce
(`__WORLD_GUIDE__`, `zones[zóna].waystones`), vytvořený jednou na zónu (`WorldView.placeZone`,
`ZoneLayout.id`). Kotva je 0,3 m nad vrcholem kamene (výška terénu a 3,2 m
z `DEFAULT_PROP_SIZE.waystone`), stejná mezera jako u jmenovky postavy.

- **Text:** název kamene a pod ním „Cestovní kámen“ (`ui.waystone_label.known`), nebo „Neobjevený
  kámen“ (`ui.waystone_label.unknown`). Známý je kámen z `discoveries` nebo `knownByDefault`
  (Lipovec); stav chodí stávající cestou `WorldView.setDiscoveredWaystoneIds`, takže se po objevu
  přepne hned.
- **Vzhled:** `.nameplate.nameplate--waystone` v `ui/travel/travel.css`: tyrkysový rámeček a plný
  kosočtverec, neobjevený (`nameplate--waystone-unknown`) šedý s dutým kosočtvercem, takže barva
  není jediný rozdíl. Popisek nikdy nebere myš (`pointer-events: none`).
- **Kdy je vidět:** do `NAMEPLATE_MAX_DISTANCE_M` (40 m) od vlastní postavy, na každé kvalitě
  grafiky. Bez vlastní postavy (odchod ze světa, ztráta spojení) zmizí hned (`hide()`). Režim
  fotografie ho nemá (nepoužívá `WorldView`).
- **Rozestup:** účastní se `NameplateDeclutter` se zápornými id (−1 − pořadí kamene, id entit jsou
  kladná) a prioritou `other`; pod prvky HUD zmizí jako ostatní popisky.

## Napojení (`features/travel/feature.ts`, M4.20)

Funkce `travel`: vytvoří `createWorldTravel`, předá mu zprávy, `welcome` (`zoneChanged`), novou místnost a stav vlastní
postavy (`selfChanged`). Smrt a oživení bere jen z něj: zpráva `died` může přijít o chvíli dřív a ve skryté záložce se žádný snímek nekreslí. Posledních `AREA_FADE_MS` sesílání zavře závoj (token `VEIL`). Token `TRAVEL`
(`public.ts`) používá atlas (klik na kámen) a fronta oznámení (na řadě je objev).

## Testy

`net/world-messages.test.ts` (tvary, záložní důvody, schéma záměru), `net/connection.test.ts` (odběr funkce a jeho umlčení),
`ui/travel/travel-model.test.ts` (objevy a jejich prezentace, sesílání a příchod, přerušení,
zamítnutí, kámen u postavy, předkontrola, řádek o oživení). E2E `pnpm e2e -- world` ověřuje celý
tok proti serveru (objevy, cestu, nabíjení, objevy po novém přihlášení). M4.13:
`render/waystone-labels.test.ts` (vzdálenost 40 m, stav a jeho přepnutí, záporná id, výměna zóny,
`hide()`) a `ui/travel/travel-css.test.ts` (šířka panelu, čitelný cíl během nabíjení a pravidlo pro otevřená okna, osa pruhu,
popisek bez myši).
