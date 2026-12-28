# Modul `npc`

Kód: `packages/sim/src/modules/npc/`. Rozhodnutí: ADR 0049 (postavy a dialogy), specifikace:
[M6 §9.1](../milestones/M6.md) (nejdřív „Step 0 result“). Obchod nad rozhovorem řeší modul
[`shop`](shop.md).

## Účel

Rozhovory hráčů s postavami, které stojí v zóně (`zone.npcs`): dojití k postavě, uzly dialogu
s podmínkami, otevření obchodu a všechno, co rozhovor ukončí. NPC **není entita simulace**: je to
statický obsah adresovaný id (`npc.smith_radim`), nemá stav, AOI, životy ani kolizi. Platí to i o lidech, kteří
chodí (M6.5): co je u nich jinak, popisuje [walkers.md](walkers.md). Modul neřeší úkoly
(M6.1 na něm závisí a dodá mu fakta), vzhled postav (klient) ani to, co vidí ostatní hráči (o rozhovoru
se nic nevysílá).

## Závislosti

- `dependsOn`: `['spatial', 'presence', 'movement', 'vitals', 'combat', 'rest', 'progression',
'skills', 'travel']` – `Position`, `InZone` (spatial), `Player` (presence), `planMove`, `stopMoving`,
  `stopSteering`, `isMoving`, `MovePath` (movement), `Dead`, `isInCombat` (vitals), `stopAutoAttack`
  (combat), `Level` (progression), `cancelCast` (skills), `isTravelling` (travel). Události
  `effects.applied` a `gm.teleported` poslouchá bez závislosti (bez modulu prostě nepřijdou).
  **Nikdy neimportuje `quests`.**
- Obsah (`contentSchemas`): `zones` (`npcs`), `npcs`, `dialogues`, `shops`, `balance.npc`,
  `balance.regen` (`isInCombat`).

## Veřejné rozhraní (`index.ts`)

| Export                                                      | Popis                                                                                                                                |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `npcModule`                                                 | Definice modulu pro `modules/registry.ts`.                                                                                           |
| `NpcSession`, `NpcApproach`                                 | Komponenty (mimo modul jen ke čtení).                                                                                                |
| `npcSessionOf(world, entity)`                               | Běžící rozhovor, jinak `undefined`.                                                                                                  |
| `npcAt(zone, npcId)`                                        | Řádek postavy v obsahu.                                                                                                              |
| `placeOf(world, zone, npcId)`                               | M6.5: tentýž řádek s místem, kde postava je teď ([walkers.md](walkers.md)). Na vzdálenost se ptej vždy jím.                          |
| `walkerPoseOf`, `walkersOf`, `worldMsOf`                    | M6.5: póza chodce, stav všech chodců a čas světa.                                                                                    |
| `dialogueViewOf(ctx, entity)`                               | Zobrazený uzel s právě viditelnými volbami (server z něj staví `npc_dialogue`).                                                      |
| `tradeStateOf(world, content, entity, npcId)`               | `ok`, `no_session` (bez otevřeného obchodu právě této postavy), `out_of_range` (dál než `leave_range_m`).                            |
| `isTradingWith(…)`                                          | Totéž jako ano/ne.                                                                                                                   |
| `chestStateOf(world, content, entity, npcId)`               | M6.5: totéž o otevřených truhlách správce.                                                                                           |
| `keepsChestsFor(ctx, entity, npcId)`                        | M6.5: otevře tahle postava truhly tomuhle hráči? `npc.chest`, zapnuté `balance.chest.enabled` a ne bot.                              |
| `smithStateOf(world, content, entity)`                      | V3: `ok`, když mluví s někým, kdo kalí přezky (`npc.buckles`), a je dost blízko; nic se předem neotevírá ([buckles.md](buckles.md)). |
| `teacherStateOf(world, content, entity)`                    | R3: totéž o někom, kdo učí tlačítka odpovědi (`npc.answers`, [branches.md](branches.md)).                                            |
| `registerDialogueFacts(world, provider)`                    | Další zdroj faktů pro podmínky (M6.1 ze svého `subscribe`); běží při každém vyhodnocení po vestavěném, pozdější přebíjí pole.        |
| `NPC_COMMANDS`, `NPC_ERRORS`, `SIM_NPC_CLOSE_REASONS`, typy | Kontrakt (zmražený v kroku 0).                                                                                                       |

Interní soubory: `walkers.ts` a `walk-system.ts` (kdo chodí), `helpers.ts` (otevření a zavření rozhovoru, plán cesty), `facts.ts`, `state.ts`
(ve `WeakMap<World, …>`: `met` = id postavy hráče → NPC, se kterými už mluvil; zdroje faktů).

## Komponenty

| Komponenta     | Pole                                             | Popis                                                                                                                                                                                        |
| -------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npc.session`  | `npcId`, `node`, `shop`, `firstVisit?`, `chest?` | Rozhovor, nejvýš jeden. `shop` = hráč zvolil řádek obchodu, smí obchodovat až do konce rozhovoru (i na dalších uzlech). `firstVisit` = první rozhovor s touto postavou, platí do jeho konce. |
| `npc.approach` | `npcId`, `seq`, `retryUntilMs`, `open?`          | Hráč jde k postavě. `retryUntilMs` není null, dokud hledání cesty nemá kredit (`busy`): plánuje se znovu každý tick, nejdéle 1 s.                                                            |

Nic se neukládá. `met` přežije odchod a návrat do zóny, restart serveru ne.

## Příkazy

| Typ příkazu       | Payload                   | Zdroj (C→S)               | Chyby (`reason`)                                  |
| ----------------- | ------------------------- | ------------------------- | ------------------------------------------------- |
| `npc.interact`    | `{ npcId, seq?, open? }`  | `npc_interact` (3/s)      | viz níže                                          |
| `npc.choose`      | `{ npcId, node, option }` | `npc_choose` (4/s)        | `invalid`                                         |
| `npc.close`       | `{}`                      | `npc_close` (2/s)         | jen `invalid` bez hráče, jinak vždy ok            |
| `npc.cancel`      | `{ entity }`              | jen server (actor `null`) | `forbidden`, `invalid`                            |
| `npc.world_clock` | `{ epochMs }`             | jen server (actor `null`) | `forbidden`, `invalid` ([walkers.md](walkers.md)) |

`npc.interact` kontroluje v pořadí: hráč a payload (`invalid`) → postava stojí v zóně hráče
(`not_found`) → `dead` → `travelling` (sesílá cestu kamenem) → `in_combat` → vzdálenost (`too_far`) → `walking_on` (M6.5: chodec na
cestě, kterého teď zastavit nejde).

- Do `talk_range_m` (2,5 m) se rozhovor hned otevře. Vsedě hráč zůstane sedět.
- Do `approach_max_m` (40 m vzdušnou čarou) hráč nejdřív dojde (`planMove` s `by: 'npc'` a `seq`
  záměru), dál = `too_far`.
- Odmítnutí nic nezmění: běžící cesta ani rozhovor neskončí.

Odmítnutí `planMove`: `held` → `sitting`, `immobile` → `immobile`, `busy` → přijato a zkouší se dál (po
1 s `npc.approach_failed unreachable`), `detour`, `too_far`, `out_of_bounds` → `too_far`, `blocked`,
`unreachable` → `unreachable`, ostatní → `invalid`.

**Otevření rozhovoru** zastaví cestu (i celou dlouhou trasu, ADR 0048), řízení klávesami, auto-útok i sesílání (jako cestování kamenem),
otočí hráče k postavě a zvolí první položku `start`, jejíž podmínka platí. Rozhovor s jinou postavou
přitom skončí (`ended`), s toutéž začne znovu od `start` (obchod je zase zavřený) a `npc.talked` podruhé
nepřijde.

`npc.choose` přijme jen volbu zobrazeného uzlu, která je právě vidět: `goto` ukáže další uzel, `shop`
otevře obchod, `chest` truhly, `end` rozhovor ukončí.

**Truhly (M6.5, ADR 0083).** Truhly otevírá člověk s `chest: true`, dokud je zapnuté `balance.chest.enabled` a hráč není bot (`keepsChestsFor`). Jinak nikdo o ničem neví:
řádek `chest` v uzlu není a `open: 'chest'` je obyčejný rozhovor. Otevřít je jde dvěma způsoby, obojí nastaví `session.chest` a vydá `npc.chest_opened`:

- řádkem rozhovoru (`first: false`),
- klikem na truhlu, tedy `npc.interact` s `open: 'chest'` (`first: true`): cesta i zastavení všeho rozdělaného je stejné jako u rozhovoru, ale **nepřijde `npc.dialogue` a `met` se
  nezapíše**, takže první pozdrav na hráče teprve čeká. **Nepřijde ani `npc.talked`** a rozhovor nese `silent`: úkol, který chce
  s tím člověkem mluvit (Johana v „Dopisu bez adresy“), se klikem na její truhlu nesplní. Přijde až s prvním slovem, i když hráč přejde z truhly rovnou do rozhovoru.

`chest` platí do konce rozhovoru jako `shop`, nový začátek téhož rozhovoru je zavře. **Kdo něco končí při `npc.dialogue` s `first`, musí totéž udělat při `npc.chest_opened`
s `first`** (dnes `loot` a `skills`), jinak by postava od truhly odešla za kořistí nebo za tvorem. Co se s truhlami děje dál, řeší modul `chest` ([chest.md](chest.md)).

## Události

| Událost (`SimEvents`) | Payload                           | Kdo ji emituje                           | Kdo poslouchá                                                     |
| --------------------- | --------------------------------- | ---------------------------------------- | ----------------------------------------------------------------- |
| `npc.dialogue`        | `{ entity, npcId, node, first }`  | otevření, `goto`                         | server (`npc_dialogue`), `loot` (`first`: konec cesty ke kořisti) |
| `npc.talked`          | `{ entity, npcId }`               | první slovo, jednou za rozhovor          | M6.1 (úkoly)                                                      |
| `npc.option_chosen`   | `{ entity, npcId, node, option }` | `npc.choose` před účinkem                | M6.1, metriky                                                     |
| `npc.shop_opened`     | `{ entity, npcId, shopId }`       | volba `shop`                             | server (`shop_open`)                                              |
| `npc.chest_opened`    | `{ entity, npcId, first }`        | volba `chest`, příchod s `open: 'chest'` | `loot`, `skills` (`first`), modul `chest` (M6.5)                  |
| `npc.closed`          | `{ entity, npcId, reason }`       | konec rozhovoru                          | server (`npc_closed`)                                             |
| `npc.approach_failed` | `{ entity, npcId, reason, seq }`  | `npc.approach`, `npc.walk`               | server (`npc_rejected`)                                           |
| `npc.walker_changed`  | `{ npcId }`                       | `npc.walk`                               | server (`walker_state`)                                           |

**Konec rozhovoru:** `ended` (volba `end`, `npc.close`, rozhovor s jinou postavou), `left` (dál než
`leave_range_m` 6 m, i přesun), `attacked` (zásah, i minutý, nebo nepřátelský efekt; ne v super režimu s nekonečným zdravím), `action` (vlastní
auto-útok, dovednost s `target: enemy`, začátek cesty kamenem), `died`, `cancelled` (server: převzetí,
obnovení spojení, linger, údržba), `walked_on` (M6.5: chodce někdo držel moc dlouho). Smrtelný zásah hlásí `died`. Výbava, lektvar, sezení, dovednost na
sebe ani chat rozhovor neukončí. Odchod ze zóny ho zahodí bez události.

**Konec cesty k postavě** beze zprávy: vlastní jiná cesta, stop, řízení, útok, sesílání, sednutí,
cestování, přesun správcem, smrt. Cesta ke kořisti a k NPC se navzájem nahrazují.

## Systémy

| Systém         | Fáze     | Pořadí | Co dělá                                                                                                                                                                        |
| -------------- | -------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npc.approach` | `update` | 22     | Do `talk_range_m` otevře rozhovor (v boji `in_combat`), při `busy` plánuje znovu, cesta, která skončila dřív, = `npc.approach_failed unreachable`. Po `loot.auto_pickup` (21). |
| `npc.leash`    | `update` | 23     | Dál než `leave_range_m` zavře rozhovor (`left`).                                                                                                                               |
| `npc.walk`     | `update` | 24     | Kdo chodí: zastaví ho rozhovor z tohoto ticku, pustí ho dál, dožene zpoždění.                                                                                                  |

## Data a balanc

- `content/npcs/`, `content/dialogues/`, `content/shops/`, umístění `npcs` v zóně; schémata
  `packages/content-schema/src/npcs.ts`. `balance.npc`: `talk_range_m`, `approach_max_m`,
  `leave_range_m`, `prompt_range_m` (jen klient).
- Podmínky vyhodnocuje čistá funkce `conditionHolds` (`packages/shared/src/dialogue.ts`).
- **Událost v okolí** (R2.3): podmínka `event: {id, step? | aftermath?}`. Co se děje, si modul pamatuje z událostí `events.phase_changed` a `events.aftermath_changed` (`chain-facts.ts`),
  podle jména a bez závislosti na modulu `events`. Platí pro každého, i kdo se neúčastnil.
- **Uvítání podle příběhu:** podmínky jednoho řádku `start` platí najednou. Ignác tak pozná světlo hráče (`quest_done: quest.black_watch` a `first_visit`), kdo ho ještě
  nerozsvítil, slyší uzel `stranger` (bez nahrávky, jako `beginner` u Báry). Uzel `quest` je pozdrav z kapitoly 7: Blanka ho říká, dokud běží `quest.what_they_burn`, Ignác po jeho odevzdání.
- **Po kapitole 7 (R2.4):** `quest_done: quest.last_ember` dá sedmi lidem nový pozdrav (Ignác a Blanka `after`, Drahomíra, Hynek, Alžběta, Běla a Oldřich `ember`). Událost v okolí
  má před ním přednost jako dřív. Ignác má od přijetí úkolu vlastní sadu řádků (`open`): oblouk už nespí a uhlíky po dokončení k něčemu jsou. Dva řádky se stejnou otázkou
  a opačnou podmínkou (`quest_active` a `quest_done`) nahrazují „jinak“, které podmínky neumějí.
- **`quest_open` (H1):** postava úkol ještě nemá hotový (smí běžet), totéž slovo jako v `zone.npcs[].when`. Dokud není známý deník, neplatí. Kunhuta podle něj pošle toho, kdo přišel sám, za Rostislavem, a komu chybí Prapor od brány, za Drahomírou.
- **Po odpovědi (R3):** podmínka `answer: stay | go` platí tomu, kdo tak sám odpověděl ([branches.md](branches.md)); půjčená odpověď se nepočítá. Hynek, Vesna, Drahomíra a Ignác mají pro
  každou odpověď vlastní uzel (`stays`, `goes`), který má přednost před pozdravem po kapitolách 6 a 7, ne před tím, co zrovna hoří. Květa má jednu větu pro každého, kdo úkol dokončil (`shadows`).
  Nic z toho není namluvené a žádný nahraný pozdrav se nezměnil.
- Doba opakování při `busy` (1 s) je pravidlo protokolu, ne balanc (`APPROACH_RETRY_MS`).

## Kdo po příběhu stojí jinde (P4)

`zone.npcs[].when { quest_done } | { quest_open }`: řádek platí jen tomu, kdo úkol má, nebo nemá hotový (`isPlacedFor`). Dva řádky smějí mít jednu osobu; nikdy neplatí oba naráz a může neplatit žádný (Kašpar je pak nikde). Řádek smí mít vlastní `role_key`: co stojí pod jménem právě tady (vedle bratra už Kašpar nepočítá vlny).

- **`placeFor(ctx, entity, npcId)`** je `placeOf` pro jednu postavu. **Kdo postavu zná, ptá se jím**: rozhovor, cesta k němu, obchod, truhla i vodítko. `undefined` = pro tuhle postavu tam nikdo není, `npc_interact` odpoví `not_found`. `placeOf` zůstává těm, kdo o nikom nevědí (první řádek).
- Hotové úkoly říká `quests` přes `registerQuestsDone(world, (entity, questId) => boolean)`. Nepřečtený nebo zavřený deník nemá hotové nic, platí tedy řádek s `quest_open`; klient dělá totéž.
- **Kdo je právě s postavou na cestě** (D2), nesedí pro ni doma: `registerElsewhere(world, (entity, npcId) => boolean)`, `placeFor` pak vrátí `undefined`. Volá ho jen [`companions`](companions.md), a kdo ho zavolá, zavře nejdřív rozhovor s ním (`endTalkWithNobody`).
- Když odevzdání osobu odnese, `quests` nejdřív zavře rozhovor (`endTalkWithNobody`, důvod `left`), teprve pak ohlásí `quests.completed`.
- **V klientovi** (`npc/presence.ts`) se všichni ptají `isHere(řádek)`: postavy, jmenovky, klik, klávesa, mapy, klik do mapy, cíle úkolů. Id výběru je pořadí řádku, nikdy id osoby. Kdo v klientovi bere lidi z průvodce, bere je přes `peopleNow` nebo `placed`,
  `npcsOfZone` vrací i ty, kdo tam teď nejsou.

Testy `quests/placement.test.ts`, v klientovi `render/npcs.test.ts` a `npc/map-walk.test.ts`.

## Testy

- `npc/npc.test.ts` (seed 42, zkušební zóna s obchodníkem a strážkyní): pořadí odmítnutí, každý řádek
  tabulky `planMove` včetně `busy` na 3 ticky a déle než 1 s, příchod, tiché konce cesty, konce rozhovoru,
  opuštění za 6 m, sezení, `first_visit` přes návrat, druhý zdroj faktů, determinismus.
- `npc/walkers.test.ts`: lidé, kteří chodí ([walkers.md](walkers.md)).
- `npc/npc-contract.test.ts`: dotazy a fakta. Fixture `withTestPeople(content, zoneId)`
  z `@ronnage/sim/testing`, pro testy uvnitř simu `testing/trade-fixture.ts`.
- `pnpm sim:run -- --scenario shop` (invariant `session_in_range`), `pnpm e2e -- shop`.

## Lidé bez portrétu a bez hlasu (P1)

Čeněk, Háta, Kašpar, Kunhuta a Lampert nemají nahraný pozdrav, v rozhovoru je ticho (portréty mají od 20261228.2100). Smí to jen ti, kdo jsou jmenovitě v `PEOPLE_WITHOUT_VOICE` (`tools/content-build/src/people-without-art.ts`). Seznam čtou testy
`m65.test.ts` (hlasy) a `m6.test.ts` v `asset-pipeline` (portréty) a chtějí **přesně** ty tři: kdo dostane obojí, ze seznamu odejde, a nový člověk bez obrazu testem neprojde.
