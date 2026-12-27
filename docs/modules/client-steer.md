# Pohyb klávesami v klientovi (`apps/client`, M4.6)

> Nejde o herní modul simulace (`packages/sim`), ale o část klienta: klávesy WASD vzhledem ke
> kameře, odesílání záměru `steer`, predikce a smiřování s `steer_ack`, dotáčení kamery za postavu,
> nastavení v3 a vývojářská simulace odezvy. Specifikace:
> [docs/milestones/M4.6.md](../milestones/M4.6.md) §7, rozhodnutí
> [ADR 0022](../adr/0022-wasd-steering.md), serverová strana v [movement.md](movement.md),
> kontrakty v [docs/CONTRACTS.md](../CONTRACTS.md). Průvodce prvními kroky má vlastní dokument
> [client-tutorial.md](client-tutorial.md).

## Účel

Postava na klávesu reaguje hned, i při 150 ms pingu, a server přitom zůstává autoritativní: klient
posílá jen směr (záměr), nikdy pozici. Pozici si klient předpovídá stejným deterministickým krokem
(`stepWithCollision` z `@ronnage/shared`) proti stejné kolizní mřížce jako server a podle
potvrzení `steer_ack` ji opravuje. Pohyb klikem zůstává beze změny (ADR 0012); klávesa ho zruší,
klik naopak zruší klávesy.

## Ovládání

| Klávesa (výchozí)                    | Akce v registru (`input/keymap.ts`) | Co dělá                                                          |
| ------------------------------------ | ----------------------------------- | ---------------------------------------------------------------- |
| `W` / `S`                            | `move_forward` / `move_back`        | dopředu ve směru pohledu kamery / dozadu (ke kameře)             |
| `A` / `D`                            | `move_left` / `move_right`          | úkrok doleva / doprava; kombinace dávají úhlopříčky              |
| `X` (dříve `S`)                      | `stop`                              | zastavit (klik i klávesy)                                        |
| `R`                                  | `run_toggle`                        | běh a chůze, platí i pro klávesy (`run_factor`, bojová prodleva) |
| `←`/`→` (do 20261223.1845 i `Q`/`E`) | `camera_left` / `camera_right`      | otáčení kamery                                                   |

Prst má místo kláves páčku ([client-touch.md](client-touch.md#páčka)), viz „Páčka“ níž.

Všechny klávesy jdou přenastavit (nastavení → Ovládání). Protilehlé klávesy se ruší (`W`+`S` =
stát). Puštění všech kláves postavu zastaví. Klávesy nefungují v textovém poli, s otevřeným
překryvem, herní nabídkou, mrtvou postavou ani bez spojení. Od M4.16 postava běží sama a držení běhu
(`run_hold`) nemá výchozí klávesu ([ADR 0055](../adr/0055-default-keys-running.md)).

## Soubory

| Soubor                                    | Obsah                                                                                                                                                           |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `input/steer-keys.ts`                     | čistá geometrie: `MoveAxes` z držených akcí, `localSteerAngle` (atan2(vpravo, vpřed)), `steerHeading(yaw, local) = yaw + π − local`                             |
| `input/world-keys.ts`, `input/pointer.ts` | `moveChanged` v rozhodnutí klávesy, `keyUp`/`clear` vrací `{runHoldChanged, moveChanged}`; `WorldInput.moveAxes()`, `cameraRotating()`, cíl `moveKeysChanged()` |
| `input/steer-controller.ts`               | `SteerController`: co a kdy poslat (zamykání směru kamery, slučování, heartbeat, potlačení po kliku, restart, reset)                                            |
| `render/zone-collision.ts`                | líné načtení `virtual:ronnage-zone-collision` (vlastní chunk) a dekódování RLE (`collisionGridFromRuns`); zóna bez mapy = celá průchozí (`openCollisionGrid`)   |
| `render/self-motion.ts`                   | režim `steer` vlastní postavy: `SteerPredictor`, vizuální odchylka, skok nad 3 m, pojistka proti stavu                                                          |
| `render/camera-follow.ts`                 | čistá pravidla dotáčení kamery (`CameraFollow`); `CameraRig.followYaw` plynule otáčí po kratším oblouku                                                         |
| `render/world-view.ts`                    | `setFrameHook`, `setTickRate`, `setCollisionGrid`, `steerIntent`, `steerSpeed`, `steerAck`, `setCameraFollow`, `setCameraFollowEnabled`, `setUserRotating`      |
| `net/steer-messages.ts`                   | kontrola tvaru `steer_ack` (`toSteerAck`)                                                                                                                       |
| `net/lag.ts`                              | vývojářská simulace odezvy: `simulatedLagFromSearch`, `LagQueue`, `withSimulatedLag`                                                                            |
| `settings/settings-store.ts`              | migrace nastavení v2 → v3 (`migrateBindingsToV3`, `SettingsStore.migration`)                                                                                    |
| `ui/settings/settings-panel.ts`           | zaškrtávátko „Kamera se při pohybu klávesami natáčí za postavu“ a tlačítko „Spustit průvodce znovu“ (přes `ui/settings/tutorial-restart.ts`)                    |
| `ui/screens/world-hud.ts`, `ui/hud.css`   | slot průvodce (`mountTutorial`, levý sloupec `.hud__left` nad chatem) a odznak simulované odezvy (`setLagBadge`)                                                |
| `app.ts`, `main.ts`                       | zapojení: snímkový háček, `seq`, rychlost, potvrzení, odmítnutí, převzetí klikem, reset, průvodce, `?lag`                                                       |

## Směr a kamera

- Konvence: `CameraRig.currentYaw` = úhel kamery kolem postavy (kamera stojí v `cíl + (sin yaw,
cos yaw) · d`), světový směr jako `PlayerState.heading` (0 = +Z, π/2 = +X). `W` = yaw + π, `D` =
  yaw + π/2, `A` = yaw − π/2, `S` = yaw.
- Úhel kamery se **zamkne** při změně držených směrů a po dobu, kdy hráč otáčí kamerou (tažení
  pravým tlačítkem, které se pohnulo, nebo `Q`/`E`/`←`/`→`). Vlastní dotáčení kamery směr nemění,
  jinak by úkrok s dotáčením chodil do kruhu.
- Dotáčení (`camera-follow.ts`): jen se zapnutým nastavením `camera.autoFollow` (výchozí ano), při
  řízení se složkou dopředu (`W`, `W`+`A`, `W`+`D`), když hráč neotáčí kamerou a neotáčel ji
  poslední 1 s (`CAMERA_FOLLOW_GRACE_S`). Cílový úhel = směr + π, rychlost 2,5 1/s, mrtvá zóna 2°.
  Hráčovo otáčení má vždy přednost.

### Páčka (M6.7)

`MoveAxes` nese kromě směru nepovinné `run`. Vyplňuje ho jen páčka: podle vychýlení řekne, jestli postava jde, nebo běží, a do puštění má přednost
před volbou hráče. **Podle `run` řadič pozná páčku** (`axes.run !== undefined`) a chová se u ní jinak než u kláves ve třech věcech:

- **Směr kamery se nezamyká.** Úhel se počítá od kamery, jak právě stojí, v každém snímku.
- **Kamera se za postavou nedotáčí** (`forward` je vždy `false`). Měnila by směr a směr zase ji.
- **Potlačení ruší otočení o 30°** (`STICK_TURN`). Ťuknutí, útok nebo sesílání u kláves platí do změny držené sady. Páčka je jediný „klíč“, který se
  chvěje pořád, proto se počítá úhel od chvíle, kdy ji něco přebilo; zruší ho i návrat do středu a puštění.

Slučování, heartbeat, `null` na konci i predikce jsou společné. Druhý záměr s jiným `run` je nový `seq`, jako při přepnutí běhu.

## Odesílání (`SteerController`)

- Snímkový háček (`WorldView.setFrameHook`) volá každý snímek `App.pollSteer`; změna držených kláves
  (`moveKeysChanged`) ho zavolá hned v obsluze klávesy (žádný snímek zpoždění).
- Změna (jiný úhel, `null` = puštěno, jiný příznak běhu při řízení) odchází nejvýš 15× za sekundu
  (`STEER_CHANGES_PER_SECOND`, server dovolí 20 `steer`/s), vyhrává poslední. Dokud poslední
  záměr má úhel, každých 200 ms (`STEER_HEARTBEAT_MS`) se opakuje se stejným `seq` (heartbeat).
- Každá změna dostane nový `seq` ze společného čítače s `move_to`/`stop`/`attack`
  (`OwnIntents`, [client-host.md](client-host.md)), takže odpovědi na starší kliky klient zahodí. Heartbeat posílá stejný
  `seq` a stejná data.
- `enabled` = ve světě, spojeno, bez nabídky a překryvu, živá postava se známým `self`. Jinak se
  chová jako puštěné klávesy: jednou `null`, pak nic.
- M4.9 (nejdřív vstaň, [M4.9.md](../milestones/M4.9.md) §5.3): `enabled` je false i vsedě
  (`seatedForMovement(sitState, standPending)`), takže sedící postava žádný `steer` neposílá
  a nepředpovídá; první stisk WASD vsedě ukáže nápovědu „Nejdřív vstaň (V).“ (`StandFirstHintGate`,
  znovu až po puštění kláves). Po odeslání vstání (`standPending`) se řízení hned zapne a držené
  klávesy začnou nový záměr (server vstane dřív, než záměr zpracuje). Server záměr vsedě odmítne
  i sám (`move_rejected immobile` s `error.sit_stand_first`, heartbeat odmítnutého `seq` nic).
- Klik do terénu, klik do atlasu v super režimu ([ADR 0061](../adr/0061-maps-for-looking.md); klik do minimapy jen otevře
  atlas), útok a `stop`: když klávesy právě řídí, klient nejdřív pošle
  `steer {angle: null}` (nový `seq`), pak teprve svůj záměr; server obojí zpracuje ve stejném ticku
  v pořadí. Klávesy se pak ignorují, dokud se sada držených kláves nezmění
  (`suppressUntilKeysChange`), takže držené `W` při kliku nevyhraje nad klikem.
- Běh: přepnutí běhu (`R`, případně držená klávesa `run_hold`) za řízení nevyšle `set_run`, ale nový záměr `steer` s `run`;
  server běh nastaví ve stejném ticku jako první krok nového záměru a predikce mění rychlost na
  stejném místě.
- `steer_ack` s `active: false` pro aktuální záměr: `expired` (heartbeat nedorazil, např. skrytá
  karta) a klávesy stále drží → `restart()` = nový záměr; `superseded` nebo `immobile` → potlačit
  klávesy do jejich změny (žádné heartbeaty mrtvého záměru); `released` → nic. `move_rejected` pro
  `seq` záměru řízení → upozornění a potlačení kláves.
- `self` (spawn, převzetí, obnovení), nový room a odchod ze světa: `reset()`; držené klávesy se pak
  berou jako nový stisk.

## Predikce a smiřování (`SelfMotion` režim `steer`)

- Kolizní mřížka se načte po `welcome` (`loadZoneCollision`), délka kroku = `1000 / tickRateHz`.
  Dokud mřížka není, záměry se posílají, ale nepředpovídají (postava se jen dotahuje ke stavu).
- Rychlost záměru = `playerSpeedMps` nebo `playerSpeedMps * runFactor` (z `welcome`, přesně
  serverový double), běh jen bez bojové prodlevy podle posledního `run_state`; změna prodlevy za
  řízení → `steerSpeed`. Součin počítá `predictedSpeedMps` přes sdílené `composeSpeedMps`
  (`packages/shared/src/speed.ts`): `((1 × efekty) × super režim) × běh`, meze 0,1–6. Činitel super režimu
  (M4.15) je `super_state.speedFactor`; změna za řízení → `steerSpeed`, stejně jako `run_state`.
- Vstup do režimu: prediktor začne na poslední serverové pozici (stav), rozdíl vůči vykreslené
  postavě se stane vizuální odchylkou, která doznívá (`RECONCILE_RATE` 8 1/s; nad 3 m skok). Nový
  záměr s úhlem po stání udělá první krok hned (server ho použije v ticku, kdy dorazí).
- Každé potvrzení: prediktor najde svůj krok se stejným `seq` a pořadím, vezme serverovou pozici
  a přehraje pozdější kroky; posun hlavy predikce jde s opačným znaménkem do vizuální odchylky (nic
  neskočí), odchylka nad mez skočí.
- **Meze rostou s rychlostí (M4.15, `errorLimitM`):** skok nad max(3 m, 0,35 s × rychlost), pojistka
  nad max(6 m, 0,35 s × rychlost). Při 27 m/s super režimu je serverová pozice trvale několik metrů
  pozadu a pevné 3 m by postavu škubaly. Zpomalení za chůze náskok plynule stáhne.
- Stavové vzorky se při řízení ignorují kromě pojistky: když 1,5 s (`STEER_GUARD_ACK_S`) nepřišlo
  žádné potvrzení a vykreslená postava je od stavu dál než 6 m (`STEER_GUARD_M`, viz výš), skočí na stav
  a stojí. (Při tekoucích potvrzeních stav může predikci zaostávat o rychlost × (RTT + interval
  patche), při vysokém pingu i několik metrů.)
- Po `null` záměru postava v režimu `steer` stojí, dokud nepřijde jeho potvrzení (pak `idle`),
  nejdéle 1 s. Potvrzení, které aktuální záměr ukončí (`expired`, `superseded`, `immobile`),
  postavu postaví na serverovou pozici a přepne do `idle`. Klik (`intend`), `stop` a odmítnutí
  záměru řízení režim opustí; serverová `path` nového kliku ho nahradí.
- Animace chůze = poslední lokální krok změnil pozici (natlačení do zdi neanimuje).

## Voda a proud (P1)

- **Krok ve vodě:** `SelfMotion.setStepSpeed` dá prediktoru `speedAt(x, z, rychlost na souši)`. Ptá se při každém lokálním kroku a **znovu při každém přehrání**, vždy na místo, kde krok začíná: historie proto drží rychlost na souši, ne délku kroku.
  Oprava, která posune krok přes čáru vody, tak změní i jeho rychlost. Aplikace dál říká jen rychlost na souši.
- **Jízda** (`ride`, `carried`): režim `follow` po bodech `path.ride`, ať má jakékoli `seq`; záměr, který čeká na odpověď, čeká dál. Tatáž zpráva přijde i od aplikace (`follow`), pozná se podle pole bodů a nic nezmění.
- **Páčka během jízdy:** záměr do `along_deg` od směru proudu tam, kde je postava **vykreslená**, a puštění kláves se spolknou. Dál od proudu postava sestoupí hned, z místa, kde je vykreslená (server ji do té doby vezl dál, stav by byl pozadu).
- **Klient a server se na páčku dívají v jinou chvíli,** v zatáčce se proto smějí neshodnout. Rozhodne další `steer_ack`: aktivní krok ukončí vykreslenou jízdu, konec `superseded` s nulou kroků vrátí postavu na proud.
- Po konci jízdy, kterou hráč neukončil, volá `features/tide/motion.ts` `STEERING.resume()`.

## Dlouhé cesty (`SelfMotion.extend`, M4.15)

`path {extended: true}` přidá k rozdělané cestě další úsek pod stejným `seq`
([ADR 0048](../adr/0048-long-walks.md)). Postava pokračuje z místa, kde je vykreslená: průmět na nové
body se hledá do náskoku **podél cesty** (rychlost × `FOLLOW_LEAD_S` + 1 m), protože za rohem je náskok
delší než vzdálenost vzdušnou čarou a postava by se vrátila. Totéž platí pro přečasování (`retime`).
Novější kliknutí, které čeká na odpověď, úsek nezruší; úsek cesty, kterou hráč ukončil, se ignoruje.
Ztratí-li postava cestu skokem, další úsek ji zase rozejde. `WorldView.extendPath` vrátí i značku na zemi.

## Nastavení v3 (`ronnage.settings.v1`, `version` 3)

- Nové pole `camera.autoFollow` (výchozí `true`).
- Migrace uloženého záznamu verze < 3, který měl klávesy: `stop` na výchozím `S` z v2 → `X` (když
  `X` nepoužívá jiná akce, jinak zůstane prázdný); vlastní `stop` zůstává. Nové akce `move_*`
  dostanou výchozí klávesu, jen když ji nepoužívá jiný uložený slot (jinak prázdný slot, žádný
  konflikt nevznikne). `camera_left/right` na výchozím `Q`/`E` z v2 bez druhé klávesy dostanou
  `←`/`→`, pokud jsou volné. Ostatní akce zůstávají. Záznam bez `version` se bere jako v1.
- Když se `stop` přesunul, úložiště migrovaný záznam hned zapíše a `SettingsStore.migration.stopMoved`
  je `true`: aplikace při prvním vstupu do světa jednou ukáže `ui.steer.stop_moved`.
- Panel nastavení: v části Kamera zaškrtávátko `ui.steer.auto_follow` s nápovědou, v části
  Ovládání blok `ui.tutorial.section` s tlačítkem `ui.tutorial.restart` (ve světě restartuje
  průvodce aktuální postavy, jinak smaže uložený postup všech postav) a potvrzením
  `ui.tutorial.restart_done`. Panel otevírá skořápka bez vazby na svět, proto tlačítko volá
  aplikaci přes jediný registrovaný handler (`setTutorialRestartHandler`).

## Vývojářská simulace odezvy (`?lag=<ms>`)

Jen ve Vite dev serveru (`import.meta.env.DEV`): `http://127.0.0.1:5296/?lag=150` zpozdí každé
odchozí `send` a každou příchozí zprávu roomu o polovinu (75 ms tam, 75 ms zpět), v pořadí
(`LagQueue` s jedním časovačem). HUD ukazuje odznak `ui.steer.lag_active`. Omezení: Schema patche
stavu se nezpožďují (ostatní postavy a vlastní stav vidíme dřív, než by odpovídalo), odchod, výpadek
a obnovení spojení také ne, zpráva `error` se nezpožďuje (důvod zavření musí přijít před odchodem).
Ping z Colyseus se o simulovanou odezvu prodlouží. Rozsah 0–1000 ms, jiné hodnoty = vypnuto;
v produkčním buildu se parametr ignoruje.

## Texty (i18n)

Blok `ui.steer` v `content/i18n/cs.yaml` (povinné klíče v
`tools/content-build/src/steer-i18n-keys.ts`): názvy akcí `ui.steer.action.*`, `auto_follow`,
`auto_follow_hint`, `stop_moved {key}`, `lag_active {ms}`. Spodní řádek nápovědy ovládání
(`ui.steer.hint`, dříve `ui.hud.hint`, `App.controlsHint`, `.hud__hint`) M4.9 odebral úplně;
přehled ovládání zůstává v Nastavení → Ovládání.

## Testy

`input/steer-keys.test.ts` (8 směrů × 4 úhly kamery), `input/steer-controller.test.ts` (zamykání,
slučování, heartbeat, potlačení, restart, reset, páčka), `input/world-keys.test.ts` (`moveChanged`),
`settings/settings-store.test.ts` (migrace v2 → v3), `render/self-motion-steer.test.ts` (vstup,
doznívání odchylky, skok, `null` záměr, ukončující potvrzení, pojistka, zeď),
`render/self-motion-ride.test.ts` a `features/tide/motion.test.ts` (P1), `render/camera-follow.test.ts` (pravidla a `followYaw`), `render/zone-collision.test.ts`,
`net/steer-messages.test.ts`, `net/lag.test.ts` (pořadí a zpoždění), `render/self-motion.test.ts` (dlouhá cesta přes úseky při 5, 9
a 27 m/s: nikdy pod 90 % rychlosti, žádný skok), `net/route-super-messages.test.ts`, `net/connection.test.ts`
(`steer`, `steer_ack`, zpoždění a jeho výjimky), `ui/settings/*` (přepínač, handler restartu).

## Omezení

- Kolize kamery se zdmi a skákání nejsou (mimo rozsah M4.6). Schéma myši (levé tlačítko útočí,
  pravé interaguje) přidal M4.8, viz [client-mouse.md](client-mouse.md).
- M4.8: sezení zastaví řízení klávesami na serveru; klient před odesláním `sit {sit: true}`
  uvolní držené klávesy (`releaseKeys`), nová klávesa postavu zvedne a rozejde.
- Na přechodu mezi záměry může server udělat o krok víc nebo méně než klient (zpráva dorazí těsně
  před tickem nebo po něm); projeví se jako krátká plynulá korekce (ADR 0022 §5).
- Ostatní hráči vidí řízenou postavu přes běžnou interpolaci `PlayerState` (asi 120 ms zpět).
- Migrace nastavení nepřidá klávesu pohybu, kterou hráč už měl přiřazenou jiné akci; slot zůstane
  prázdný a hráč si ho nastaví sám.
