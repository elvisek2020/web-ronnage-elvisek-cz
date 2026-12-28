# Hostitel funkcí na serveru

> Jak přidat celou funkci na obou stranách, je v části [Celá funkce](#celá-funkce-na-obou-stranách). Zbytek dokumentu popisuje server,
> klienta popisuje [client-host.md](client-host.md).

Kód: `apps/server/src/rooms/host/` a `apps/server/src/features/`. Rozhodnutí: [ADR 0082](../adr/0082-feature-hosts.md),
zadání a postup: [M4.20](../milestones/M4.20.md). Hostitel klienta: [client-host.md](client-host.md).

## Účel

Nová funkce serveru (úkoly, obchod, truhly…) se dřív vepisovala na desítky míst do `ZoneRoom.ts`. Teď je to složka
`apps/server/src/features/<id>/` a místnost ji nezná: volá **háčky** hostitele (`RoomHost`) a ten projde všechny funkce ve známém
pořadí.

| Soubor                     | Co v něm je                                                                                                                         |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `host/room-host.ts`        | `RoomHost`, rozhraní háčků (`RoomFeature`), co funkce dostane (`RoomContext`), `defineServerFeature`                                |
| `host/tokens.ts`           | tokeny služeb a úložišť; `TokenMap` a pořadí funkcí `resolveFeatures` jsou v `@ronnage/shared` (`features.ts`), společné s klientem |
| `host/join-loads.ts`       | `loadJoin`: co funkce načtou pro vstupující postavu                                                                                 |
| `host/rehearsal.ts`        | zkouška nanečisto před startem (`rehearse`), povinná úložiště (`requireStores`)                                                     |
| `zone-features.ts`         | co místnost dává funkcím: jejich pořadí (`FEATURES`), úložiště, služby, `checkedStart`                                              |
| `features/index.ts`        | seznam funkcí; jen on smí importovat `feature.ts`                                                                                   |
| `features/<id>/feature.ts` | připojení jedné funkce: vytvoří adaptér a řekne, který háček co volá                                                                |
| `features/<id>/public.ts`  | jediné, co smí z funkce vidět jiná funkce (dnes žádná nepotřebuje, sdílené tokeny jsou v `host/tokens.ts`)                          |

Dnešní funkce: `inventory` → `bar` (lišta akcí, [bar.md](bar.md)) → `events` → `world` → `npc` → `quests` → `hazards` → `chest` (truhly, [chest.md](chest.md)) → `fights` (plochy na zemi, [marks.md](marks.md)) → `walkers` (lidé na cestách, [walkers.md](walkers.md)) → `worn`
(co je na postavě vidět, [client-armour.md](client-armour.md)). R2.4 přidala `encounters` ([encounters.md](encounters.md)), R3 za ně `answers` (odpověď zkoušky, [branches.md](branches.md)), P1 úplně na konec `tide` (příliv, [tide.md](tide.md), jen v zóně, která ho má), V3 za `answers` funkci `buckles` (přezky, [buckles.md](buckles.md), mlčí, dokud v obsahu spí), D2 a D1 úplně na konec `companions` (společník, [companions.md](companions.md)) a `party` (družina, [party.md](party.md)); obě mlčí, když v obsahu spí. Pravidla a zprávy každé z nich drží dál její
adaptér `rooms/zone-<id>.ts`, u `bar` a čtyř posledních rovnou v její složce (`features/bar/zone-bar.ts`, `features/chest/zone-chest.ts`, `features/fights/zone-marks.ts`, `features/walkers/zone-walkers.ts`, `features/worn/zone-worn.ts`).

**V místnosti záměrně zůstává** vstup a jeho kontroly, přítomnost, převzetí, bojové setrvání, `RecentLeave`, ukládání postavy a
značky XP, projekce, pohyb, boj, dovednosti, chat, super režim, boti, hosté u dveří (`ZoneSocial.refusalSince`), telemetrie a údržba.

### Projekce hráčů a tvorů (`rooms/zone-projection.ts`)

`ZoneProjection` zakládá a ruší záznamy ve `state.players` a `state.mobs`, po každém kroku do nich píše, co se změnilo, a záznam k entitě
najde (`entryOf`). Běží desetkrát za vteřinu pro každého tvora zóny, proto platí:

- **Porovnává objekty komponent, ne jejich pole.** `Position`, `Health` a `Casting`, které jsou tentýž objekt jako minule, znamenají beze
  změny. Modul simulace proto komponentu nikdy nemění na místě, vždy vloží nový objekt (`world.add`, [ADR 0101](../adr/0101-the-same-object-means-no-change.md)).
- Hodnotu porovnává s tím, co simulace řekla minule, nikdy s polem ve Schema: kvantovaná poloha se čte zaokrouhlená. Proto smí funkce
  pole přepsat (`features/fights/zone-aims.ts` píše `targetId` tvora, který sesílá) a projekce jí ho nevrátí.
- Pořadí přiřazení je pořadí bajtů v opravě stavu, nepřehazovat. `zone-projection.test.ts` porovnává náhodný boj bajt po bajtu
  s projekcí, která se ptá na všechno.
- Ostatní pole záznamu patří funkcím (`worn`, `answer`, `ride`, `buckles`, `weapon`, `offhand`, `eventMob`).
- Vlastní práce místnosti (krok bez simulace) stojí na serveru s Linuxem 2,1 ms procesoru na tick s 50 klienty (dřív 3,6) a 2,5 ms se 100 (dřív 4,6). Skoro celá úspora je z projekce.

## Pořadí

- `after` (id funkcí, které jdou dřív), při shodě id. Pořadí v `features/index.ts` nic neznamená. Neznámé, kruhové nebo dvojité id
  ukončí proces hned při načtení.
- Platí pro **všechny** háčky. Jen `release` smí mít navíc `order` (výchozí 0, menší dřív): `hazards` má −1, protože ochrana před
  žhavou zemí se při bojovém setrvání řadí před zrušení cesty.
- Výsledek drží `apps/server/test/__golden__/hook-order.txt`. Změněný řádek je změněné pořadí ve hře a potřebuje důvod.
- **Nová funkce má v `after` aspoň `inventory`**, aby její zpráva šla až po `inventory_delta`, a `hazards`: dosavadní funkce jsou jeden řetěz a nové
  stojí až za ním (`room-host.test.ts`). Výjimka je `bar`: není nová, z místnosti odešla v R2.1 a drží své staré místo.
- **Pořadí funkcí neseřadí události modulu.** Modul simulace slyší `inventory.committed` dřív než místnost. Co z něj vydá za vlastní událost, dojde funkci
  ještě **před** `inventory_delta`. Taková zpráva se proto jen odloží a odešle z `report` (seznam zpětného odkupu, truhly).

## Co funkce říká o sobě

Vedle `id`, `after` a `room(ctx)` má `ServerFeature` tři nepovinné části. Platí ještě před vznikem místnosti:

| Část                | Co znamená                                                                               | Kdo ji má dnes                               |
| ------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------- |
| `stores`            | tokeny úložišť, o která si říká (`STORES`), i nepovinná přes `find`                      | inventory, bar, events, world, quests, chest |
| `commands`          | zprávy klienta, které jsou přesně jedním příkazem simulace: ověřená zpráva je jeho obsah | inventory, npc, quests, chest, buckles       |
| `load(deps, vstup)` | co načíst při vstupu (`onAuth`) pro háček `stageJoin`; `null` = nepovedlo se             | bar, world, quests                           |

**Načítání při vstupu** běží jedno po druhém v pořadí funkcí, až po všem, co smí vstup odmítnout, a po inventáři. Před `load` funkce se počká na
její háček `idle` v běžící místnosti (rychlý návrat nesmí číst dřív, než se uloží poslední změna). Chyba
vstup nikdy neodmítne: zapíše se a `stageJoin` dostane `null`. Při převzetí postavy se načtená data zahodí.

**Zpráva klienta má právě jednoho vlastníka**: funkci (`commands`, nebo `messages`, když si odpovídá sama), nebo místnost
(`ROOM_MESSAGES` v `rooms/commands.ts`: pohyb, boj, dovednosti, sezení, chat a správa). `toCommands` skládá příkazy místnosti
a funkcí do jedné tabulky. Dva vlastníci by zařadili příkaz dvakrát, zpráva bez vlastníka by se tiše ztratila; obojí ukončí start.

## Háčky

Všechny jsou nepovinné. Funkce si vezme jen ty, které potřebuje.

| Háček                                 | Kdy                                                                                                                                                       | Kdo ho má dnes                                                                  |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `messages`                            | Zpráva klienta, na kterou funkce odpovídá sama. Prošla limitem a Zodem a její postava stojí ve světě.                                                     | bar, world, worn, party                                                         |
| `subscribe()`                         | Jednou při vzniku místnosti, po jejích vlastních odběrech: záznam hráče i moba ve Schema už existuje.                                                     | všichni                                                                         |
| `idle(postava)`                       | Při vstupu, před `load` téže funkce: skončí, až nic pro tu postavu nezapisuje. Místnost ještě nemusí existovat, pak se nečeká.                            | bar                                                                             |
| `stageJoin(postava, data, přečteno)`  | Před zařazením spawnu, vždy až po odchodu předchozí entity postavy. `data` = co se načetlo při vstupu, `null` = načtení selhalo (nic nepadá).             | world, quests                                                                   |
| `spawned(postava, entita, returning)` | Entita vznikla, `self` ještě neodešlo. `returning` = před chvílí z místnosti odešla (`RecentLeave`).                                                      | world, quests                                                                   |
| `joinState(člen, příčina)`            | Hned po každém `self`: `spawn`, `takeover`, `reconnect`.                                                                                                  | inventory, bar, events, world, quests, hazards, fights, buckles, walkers, party |
| `release {on, order?, run}`           | Má skončit, co pro postavu běží (cesta kamenem, rozhovor). Jen pro příčiny v `on`, viz níže.                                                              | world, npc, quests, hazards, party                                              |
| `left(postava, entita)`               | `presence.player_left`: entita ještě existuje, poslední snímek postavy ještě nevznikl.                                                                    | quests, worn, party                                                             |
| `report(report)`                      | Po `sim.step()`, před projekcí a stavem vlastníka. Tady se odpovídá na odmítnuté příkazy.                                                                 | inventory, events, world, npc, quests, chest, buckles, walkers, party           |
| `ownerState(člen)`                    | Po projekci každého kroku pro každou postavu, u které někdo sedí, mezi zprávami vlastníka (za `sit_state`, před `skills`): pošli, co dlužíš, obvykle nic. | bar                                                                             |
| `afterStep()`                         | Konec kroku, po projekci.                                                                                                                                 | inventory, events, world, quests, fights, answers, party                        |
| `autosave()`                          | Pravidelné ukládání, před ukládáním postav. Místo na opakování toho, co selhalo.                                                                          | inventory, bar, world, quests                                                   |
| `closing(důvod)`                      | Zóna se zavírá (`maintenance`, `shutdown`), postavy v ní ještě jsou.                                                                                      | events                                                                          |
| `settleBeforeSaves()`                 | Zápisy, které musí skončit dřív, než se počká na poslední uložení postav.                                                                                 | quests                                                                          |
| `settle()`                            | Ostatní zápisy, na které zavření čeká. Volá se až po kroku, ve kterém postavy odešly.                                                                     | inventory, events, world                                                        |
| `dispose()`                           | Úplný konec: časovače, ukazatele zóny.                                                                                                                    | inventory, events, world, quests, walkers, party                                |

**Údržba i vypnutí čekají na jeden seznam zápisů** (`ZoneRoom.writesSettled`): `settleBeforeSaves` a po nich uložení postav, `settle`
všech funkcí a audit super režimu, společně nejvýš `MAINTENANCE_DRAIN_TIMEOUT_S`. Vypnutí navíc vyprázdní inventář ještě
**před** posledním krokem (`ZoneRoom.onDispose`), protože potvrzené transakce použije až krok.

### Příčiny `release`

| Příčina     | Co se stalo                                             | hazards | world | npc | quests | encounters |
| ----------- | ------------------------------------------------------- | ------- | ----- | --- | ------ | ---------- |
| `drop`      | spadlo spojení, 20 s se čeká na návrat                  | ano     | –     | –   | –      | ano (čeká) |
| `takeover`  | postavu převzalo jiné okno                              | –       | ano   | ano | ano    | –          |
| `reconnect` | tatáž stránka se vrátila včas (zavřela okna při `self`) | –       | –     | ano | –      | –          |
| `linger`    | hráč odešel v boji, postava ve světě zůstává            | ano     | ano   | ano | ano    | ano        |
| `drain`     | údržba zavírá zónu                                      | –       | ano   | ano | ano    | ano        |

`party` poslouchá všech pět příčin, ale nic neruší: jen si podle nich pamatuje, co má kamarádům ukázat (vypadlé spojení, útěk z boje).

**Vždy vyjmenuj příčiny.** „Na všechno kromě“ by při dvouvteřinovém výpadku sítě zrušilo cestování. Při převzetí a návratu běží
`release` před `joinState`. Kdo ještě nemá entitu, nemá co rušit: hostitel volání vynechá. Obyčejný odchod `release` nevolá,
entita zmizí a zbytek patří do `left`.

## Co funkce dostane (`RoomContext`)

`zoneId`, `content`, `sim`, `state`, `metrics`, `log`, `tickMs`, `now()` (skutečný čas) a volné funkce:

- `sendToEntity(entita, typ, zpráva)` → `false`, když teď nikdo neposlouchá (i při čekání na obnovení spojení). Důležitou zprávu si
  pak nech na další `joinState`.
- `broadcast` všem v místnosti, `pushCombatEvent` do `combat_events` tohoto kroku.
- Člen (`Member`) nese `social {blocks, mute}`: koho účet zablokoval a jestli smí psát. Ptej se pokaždé znovu (`played()`), blokace i umlčení přijdou kdykoli.
- `characterIdOf(entita)` i pro postavu v bojovém setrvání, `played()` jen postavy, u kterých někdo sedí, `isBotCharacter`.
- `ownerOf(entita)` **jen pro inventář**: vrátí i klienta, který vypadl. Ostatní používají `sendToEntity`.
- `setInterval` na hodinách místnosti, `isClosed()` = zóna nepřijímá nebo končí.
- `provide(token, služba)` a `use(token)`, obojí při vzniku funkce. Kdo službu používá, má jejího vlastníka v `after`.

| Token                 | Poskytuje | K čemu                                                                                                                                                                         |
| --------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GUEST_DOOR`          | místnost  | v `STORES`: hraje účet jako host? (`isGuest`, [guests.md](guests.md)); ptá se `inventory` a `party`                                                                            |
| `INVENTORY`           | inventory | řada transakcí postavy (`runExclusive`, `isBusy`, `idle`, `drain`), předměty z `/gm give`                                                                                      |
| `EVENTS_RUNNER`       | events    | invaze, řetězy událostí a násobek XP z chatu a panelu správy                                                                                                                   |
| `PROGRESS_SAVES`      | místnost  | značky XP a uložení postavy po odevzdání (ADR 0051); jiná cesta zaplatí XP podruhé. R3: značka je i odpověď s hodností (`setAnswer`), jde do téhož zápisu jako body dovedností |
| `STORES`              | místnost  | úložiště: `get(QUEST_STORE)` atd. (chybějící = chyba), `find(…)` vrátí `null`; patří do `stores`                                                                               |
| `CONNECTION_SETTINGS` | místnost  | `RECONNECT_WINDOW_S` v milisekundách: jak dlouho se vypadlé spojení smí vrátit (`party`)                                                                                       |
| `EVENTS_SETTINGS`     | místnost  | `EVENTS_POLL_INTERVAL_S`, `EVENTS_SCHEDULE_ENABLED`                                                                                                                            |

## Chyby

- **Při startu:** server nikdy neběží bez některé funkce. Colyseus ale místnost vytvoří až s prvním hráčem, chyba by tedy odmítala
  vstup všem a `/health` by hlásil „ok“. Proto `defineZoneRoom` (před `listen`) všechny funkce jednou vytvoří a přihlásí **nanečisto**
  (`rehearse`): k simulaci, kterou nikdo nekrokuje, a k úložištím, metrikám a logu, které nic neudělají. Chyba v `room()` nebo
  `subscribe()`, chybějící token, neohlášené úložiště i zpráva bez jediného vlastníka tak ukončí proces a zůstane starý image. Se
  skutečným obsahem to trvá asi 55 ms.
- **Úložiště:** s `requireStores` (`index.ts` v produkci) ukončí start i chybějící úložiště z `stores` některé funkce. Jinde `defineZoneRoom` drží objevy, úkoly a lišty v paměti a běhy událostí se nezapisují. **Funkce si paměťovou náhradu
  nikdy nevybírá sama.**
- **Za běhu** se chyba zapíše a ostatní pokračují, ve všech háčcích, zprávách i odběrech událostí simulace stejně:
  `<id> <háček> failed`, `<id> event handler failed`. Proto funkce odebírá události přes `ctx.sim.bus`: je to tatáž simulace, jen
  s hlídaným `on`. Adaptéry s vlastní ochranou si nechávají své texty.

## Jak přidat funkci

1. Pravidla patří do modulu simulace ([`_template.md`](_template.md)), zprávy do `packages/protocol/src/<id>.ts`. Zpráva, která je
   jedním příkazem simulace, má řádek v `commands` funkce, jiná v `messages`.
2. Napiš `apps/server/src/features/<id>/feature.ts`:

   ```ts
   export const chestFeature = defineServerFeature({
     id: 'chest',
     after: ['inventory', 'npc', 'hazards'],
     stores: [INVENTORY_STORE],
     commands: { chest_put: CHEST_COMMANDS.put },
     room(ctx) {
       const inventory = ctx.use(INVENTORY); // řada transakcí postavy
       const store = ctx.use(STORES).get(INVENTORY_STORE); // čtení mimo ni
       return {
         subscribe: () =>
           void ctx.sim.bus.on('chest.opened', ({ entity }) => {
             /* … */
           }),
         joinState: ({ entity }, cause) => {
           /* co má nová stránka vědět */
         },
         release: { on: ['takeover', 'reconnect', 'linger', 'drain'], run: ({ entity }) => {} },
       };
     },
   });
   ```

3. Přidej řádek do `features/index.ts`. `ZoneRoom.ts` se neotevírá; když to nejde bez něj, chybí háček. Vlastní úložiště: token do
   `host/tokens.ts`, `stores` funkce a jeden řádek `.set(…)` v `src/index.ts`.
4. Projdi si otázky: co má slyšet hráč po převzetí a po návratu spojení? Co se má zrušit a při kterých příčinách? Co se stane,
   když hráč odejde ve stejném kroku? Na který zápis musí počkat vypnutí?
   Hodiny pro simulaci: `ctx.now()` je skutečný čas; příkaz zařazený v `subscribe` platí od prvního kroku, další posílá `ctx.setInterval`.
5. Napiš scénu do záznamu serveru a uprav `hook-order.txt`
   ([M4.20, „The trace of the server“](../milestones/M4.20.md#the-trace-of-the-server-how-to-read-and-update-it)). Řádky jiných
   oblastí se nesmějí změnit.

**Nové pole ve Schema hráče** je poslední a má `t.string().default('')`: `new PlayerState({…})` v `ZoneRoom.ts` se pak nemění a hodnotu zapíše funkce v `spawned`
nebo v odběru, ještě před prvním odesláním stavu.

**Nový háček** vzniká, až ho potřebují dvě funkce, jedné stačí token. Hostitel nesmí importovat žádnou funkci
(`pnpm lint:boundaries`) a `ZoneRoom.ts` nesmí narůst (`LINE_RATCHET`).

## Celá funkce na obou stranách

Hostitelé jsou dva a navzájem o sobě nevědí, spojují je jen zprávy. Pořadí práce, příklad je funkce `chest`:

1. **Zprávy:** `packages/protocol/src/chest.ts` a po jednom spreadu na konec seznamů schémat, limitů a zpráv serveru, vždy **spolu s vlastníkem** na obou
   stranách (jinak server nenastartuje a záznam klienta zčervená). Zlaté seznamy `client-messages.txt` a `server-messages.txt` dostanou nové
   řádky, seznam v `tools/loadtest/src/bot.ts` také. Zprávy M6.5 jsou zapsané od kroku R7.
2. **Pravidla:** modul simulace ([`_template.md`](_template.md)).
3. **Server:** `apps/server/src/features/chest/feature.ts` a řádek v `features/index.ts` (postup výš).
4. **Klient, čtení zpráv:** `apps/client/src/net/chest-messages.ts`, čisté `toChestOpen(value)` → zpráva nebo `null`.
5. **Klient, zapojení:** `apps/client/src/features/chest/feature.ts` a řádek v `features/index.ts`
   ([postup](client-host.md#jak-přidat-funkci)). Okno patří do `ui/chest/`, kresba do `render/`, `feature.ts` je jen spojí.
6. **Věc ve světě:** řádek v `render/pick-ids.ts` (−100 … −299 čeká na truhly), vrstva přes `world.addLayer`, odchod v `dispose`.
7. **Texty** `content/i18n/cs.chest.yaml` s povinnými klíči, metriky `ronnage_…` ve vlastním souboru.
8. **Důkaz:** scéna v záznamu serveru i klienta, `hook-order.txt`, `features/index.test.ts`, pak
   `node tools/coupling/count.mjs <základ> '**/chest/**' '**/*chest*'`. V `app.ts` i `ZoneRoom.ts` musí být 0 míst.

Co se stane na jedné straně a co na druhé:

| Událost                         | Server                                                       | Klient                                                                      |
| ------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------- |
| vstup do světa                  | `load`, `stageJoin`, `spawned`, `joinState('spawn')`         | `create`, `roomChanged(true)`, `zoneChanged`, `selfReady`                   |
| vypadlé spojení, návrat do 20 s | `release('drop')`, pak `release` a `joinState('reconnect')`  | nic, potom `selfReady`: místnost zůstala táž                                |
| převzetí jinou kartou           | `release('takeover')`, `joinState('takeover')`               | stará karta `roomChanged(false)`, nová jako vstup                           |
| nová místnost (restart, údržba) | `release('drain')`, `closing`, `settle`; nový server od nuly | `roomChanged(false)`, `roomChanged(true)`, `selfReady`; `create` znovu není |
| smrt                            | událost simulace                                             | `died` (jednou), `selfChanged` ze stavu                                     |
| hráč udělá něco jiného          | rozhodne simulace                                            | `otherIntent(druh)`                                                         |
| odchod ze světa                 | `left`, nebo `release('linger')` v boji                      | `dispose`                                                                   |
| chyba při vzniku                | server nenastartuje                                          | ohlásí se a svět běží bez funkce                                            |

**Server po každém `self` pošle všechno znovu** (`joinState`), klient proto na `selfReady` a `roomChanged` zahodí, co bylo otevřené nebo rozdělané,
a nic si nedomýšlí.

## Hlídač spojení

`rooms/connection-guard.ts` není funkce ani háček, místnost ho jednou zapne v `onCreate` (bezpečnostní oprava z 27. 12. 2026, [přehled](../security-2026-12-27.md)).
Colyseus drží bez omezení všechno, co si klient nevezme; jedno spojení by tak zaplnilo paměť serveru. Jednou za sekundu proto hlídač projde
spojení místnosti, i ta, která teprve potvrzují vstup, a ukončí:

- `held_bytes`: na odeslání čeká víc než `MAX_HELD_BYTES` (4 MB). Počítá se paměť, ne jen bajty: každý čekající zápis stojí dalších 256 B (jeden rámec jsou dva
  zápisy, naměřeno asi 430 B), jinak by odpovědi na ping zaplnily paměť dávno před limitem. Poctivý klient je hluboko pod tím: se skutečným obsahem a 100 postavami na jednom místě
  má celý vstup asi 57 kB, hráč dostává 12 kB/s, správce s otevřenou mapou 35 kB/s a za 15 s, kdy nic nečetl, na něj čekalo 0,53 MB;
- `unconfirmed`: do `CONFIRM_DEADLINE_MS` (10 s) nepotvrdil vstup, což SDK dělá samo. Když stál celý server, nejvýš 2 s z té doby se počítají: potvrzení může
  ležet nepřečtené;
- `unused_frame`: poslal rámec, který hra nepoužívá (`ROOM_REQUEST`, `ROOM_DATA_BYTES`). Ty limity na druh zprávy obcházejí.

Rámce spojení, které už server zavírá, se zahazují: Colyseus je čte ještě až 30 s a každá poškozená zpráva by byla výpis v logu.

**Co se do místnosti nedostalo,** hlídá `src/transport.ts` (`GameTransport`): adresu bez místnosti nebo bez `sessionId` odmítne odpovědí 400 ještě před navázáním
(Colyseus na ní bez účtu a bez omezení odpovídá na každou zprávu, měří tím odezvu a hra to nepoužívá) a spojení, které místnost do `JOIN_DEADLINE_MS` (30 s)
nepřevzala, ukončí jako `not_joined`, bez řádku v logu. Počet spojení z jedné adresy neomezuje.

Spojení končí `terminate()`, ne `leave()`: zavírací rámec by čekal za plnou frontou. Pro místnost je to obyčejný výpadek, postava čeká na návrat nebo
setrvá v boji jako vždy; kdo vstup nepotvrdil, odejde hned. V logu je jeden řádek bez údajů o hráči, v metrikách `ronnage_connections_cut_total{reason}`. Hlídač sahá na dvě
soukromé věci Colysea (`_enqueuedMessages`, `_onMessage`) a na počet čekajících zápisů v Node (`_writableState.pendingcb`), proto má `connection-guard.test.ts` holé websockety a po změně verze musí projít.

Odmítnutý slib, na který nikdo nečekal, proces nikdy neukončí, jen se zapíše (`src/unhandled-rejections.ts`). Dál ho ukončí nezdařený start (i obsazený port, o kterém Colyseus sám
neřekne: `listen` v `app.ts`), výjimka mimo slib a signály.

## Testy

- `connection-guard.test.ts`, `transport.test.ts`, `unhandled-rejections.test.ts`: hlídač spojení a adres nad skutečným Colyseem, obsazený port a co ukončí proces.
- `room-host.test.ts`: pořadí, vlastníci zpráv, úložiště, zkouška nanečisto, načítání při vstupu, příčiny a pořadí `release`, čekání
  `settle`, ochrana háčků a událostí.
- `zone-start.test.ts`: totéž se skutečnými funkcemi: co ukončí start serveru a že zkouška po sobě nic nenechá.
- `golden-hook-order.test.ts`: skutečný hostitel se skutečnými funkcemi proti `hook-order.txt`.
- `zone-trace*.test.ts`: co celá místnost pošle, zařadí a zapíše.
