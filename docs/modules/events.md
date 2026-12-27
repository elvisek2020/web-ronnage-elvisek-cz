# Modul `events`

> Nájezd a násobek zkušeností popisují části do „Testy“, řetězy událostí (R2.3) část [Řetěz](#řetěz-r23).

Události lite (M5.1, [ADR 0033](../adr/0033-events-lite.md),
[docs/milestones/M5.1.md](../milestones/M5.1.md) §6): invaze na město a násobek zkušeností.

## Účel

Invaze: vlny zvláštních mobů se objeví v kruhu u brány, pochodují na tržiště a cestou bojují
s hráči. Fáze `announced` → `running` → `success` | `failure` → `ended`. Příspěvek hráče =
účinné poškození útočníkům + `heal_weight` × léčení HP, která hráči ztratili s útočníky, od M4.16 i první
zásahy a pomoc bojujícím; každý oprávněný přispěvatel dostane při úspěchu odměnu podle **své úrovně** (XP, SP,
peníze, předmět) **přesně jednou**. Dál modul
drží účinný násobek zkušeností (o rozvrhu i ručním nastavení rozhoduje server, simulace jen
používá číslo). Modul nezná kalendář (žádný `Date`): časy jsou `clock.nowMs`, náhoda jen
z vlastních generátorů běhu (`eventStreamSeed`: se serverovými klíčovanými semínky
`keyedSeeds.seed('event_spawn' | 'event_reward', runId, sůl)`, v testech a sim-runneru
`eventSeed(seed, runId, sůl)`). Mimo rozsah: poškozování města, světový boss
a sezónní akce (M8.1), odměna podle podílu, události ve více zónách.
Od R2.3 umí modul i **řetězy událostí** ([níže](#řetěz-r23)); nájezd o nich neví.

## Závislosti

- `dependsOn`: `spatial`, `movement`, `presence`, `vitals`, `combat`, `spawn`, `ai`,
  `progression`, `inventory` (v registru se řadí hned za `ai`).
- Obsah: `mobs`, `zones` (deklarované) a **nepovinná** část `events` (`content/events.yaml`,
  `EventsContentSchema`), kterou modul čte sám: bez ní `events.start` → `events_disabled` a
  násobek zkušeností je 1. Peníze odměny = `balance.currency.id`.
- Veřejná API jiných modulů: `spawn.spawnMobAt` / `removeMob`, `ai.setMarchGoal`,
  `progression.grantXp` / `setXpFactor`, `inventory.planGrant` / `requestMutation`,
  `presence.findPlayerEntity` a komponenta `Player`, `vitals.Health`.

## Komponenty

| Komponenta   | Pole            | Popis                                                                 |
| ------------ | --------------- | --------------------------------------------------------------------- |
| `events.mob` | `runId`, `wave` | Útočník invaze (přidá ho `events` hned po `spawnMobAt`); `isEventMob` |

Stav modulu (WeakMap podle světa, `state.ts`): čítač běhů od 1, nejvýš jeden běh na **místo** (`runs.invasion`, `runs.chain`), účinný
násobek zkušeností, fronta doručení, odměny v úschově (nepřítomní hráči), mutace inventáře na cestě
do DB a množina doručených odměn (`runId:characterId`). Běh drží fázi, termín (`deadlineMs`),
index poslední vlny, frontu mobů vlny čekajících na `max_alive`, živé útočníky (a jejich vlnu),
zbývající moby každé vlny, body podle `characterId`, množinu bojujících postav, poslední známé HP
útočníků (poslední rána bez přebytku) a vlastní generátor míst objevení.

## Příkazy (všechny systémové: `actor` ≠ null → `forbidden`)

| Typ příkazu           | Payload                                                      | Chyby (`reason`)                                                                                 |
| --------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `events.start`        | `{ eventId }`                                                | `invalid_payload`, `events_disabled`, `unknown_event`, `event_running`                           |
| `events.stop`         | `{ reason: gm \| cli \| maintenance \| shutdown, eventId? }` | `invalid_payload`, `no_event`                                                                    |
| `events.set_xp_boost` | `{ factor ≥ 1, source: schedule \| manual \| null }`         | `invalid_payload`, `events_disabled` (bez části a factor ≠ 1), `invalid_factor` (> `max_factor`) |

- `start`: vytvoří běh ve fázi `announced` s termínem `announce_s`; při `announce_s` 0 začne první
  vlna hned v témže příkazu (`announced` a pak `running`). Další start při jakémkoli běhu (i během
  zobrazení výsledku) → `event_running`.
- `stop`: v `announced`/`running` zmizí živí útočníci (`spawn.removeMob`), výsledek `stopped`
  (gm, cli) nebo `aborted` (údržba, vypnutí), žádné odměny, `events.ended` a pak fáze `ended`.
  Během `success`/`failure` jen ukončí zobrazení výsledku (`ended`, výsledek zůstává); naplánované
  odměny se doručují dál.
- `set_xp_boost`: `clampXpFactor(factor, max_factor)` → `progression.setXpFactor`; zdroj je null
  při násobku 1; `events.xp_boost_changed` jen při změně násobku nebo zdroje.

## Události

| Událost                   | Payload                                                                                                        | Kdy                                                                                                                                                                 |
| ------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `events.phase_changed`    | `{runId, eventId, phase, wave, waves, deadlineMs?, outcome?}`                                                  | každá změna fáze (`running` až po mobech první vlny)                                                                                                                |
| `events.wave_started`     | `{runId, eventId, wave, waves, count}`                                                                         | nová vlna (count = všechny moby vlny, i čekající)                                                                                                                   |
| `events.mob_spawned`      | `{entity, runId, wave}`                                                                                        | útočník vznikl (po `spawn.mob_spawned`)                                                                                                                             |
| `events.mob_gone`         | `{entity, runId, reason: killed \| removed, mobsLeft}`                                                         | útočník zemřel nebo zmizel                                                                                                                                          |
| `events.ended`            | `{runId, eventId, outcome, waves, wavesCleared, contributors, eligible}`                                       | jednou za běh, když je výsledek jasný                                                                                                                               |
| `events.rewards_planned`  | `{runId, eventId, rewards: EventRewardPlan[]}`                                                                 | při úspěchu (characterId vzestupně)                                                                                                                                 |
| `events.reward_delivered` | `{runId, eventId, characterId, entity, xp, sp, currency, items, itemsForfeited, inventoryFailed, xpForfeited}` | odměna doručena (jednou za postavu a běh); `xp`/`sp` = skutečně udělené, `xpForfeited` (`entity` 0, `xp`/`sp` 0) = postava se po zápisu peněz nevrátila do `hold_s` |
| `events.reward_forfeited` | `{runId, eventId, characterId}`                                                                                | úschova vypršela dřív, než se postava vrátila                                                                                                                       |
| `events.xp_boost_changed` | `{factor, previous, source}`                                                                                   | změna účinného násobku                                                                                                                                              |

Server z nich dělá `event_state`, systémové zprávy, `event_reward` a zápisy do `event_run`
(`apps/server/src/rooms/zone-events.ts`, k místnosti ho připojuje `src/features/events`, [host.md](host.md)).

## Systémy

| Systém       | Fáze         | Pořadí | Co dělá                                                                                         |
| ------------ | ------------ | ------ | ----------------------------------------------------------------------------------------------- |
| `events.run` | `pre_update` | 15     | fáze a vlny běhu, doplňování mobů do `max_alive`, úspěch / vypršení, doručování a úschova odměn |

Po `ai.think` (10) a před `locomotion.unlock`. Pořadí kroku: (1) `announced` a termín → `running`

- vlna 1; (2) `running`: doplnit frontu do `max_alive`; další vlna, když je fronta prázdná a buď
  jsou všichni mrtví a od poražení vlny uplynulo `wave_gap_s`, nebo od objevení vlny uplynulo
  `wave_interval_s`; (3) úspěch: poslední vlna venku, fronta prázdná, nikdo nežije; (4) vypršení
  `duration_s` → `failure` (útočníci zmizí); (5) po `result_s` → `ended`; (6) doručování a úschova.
  Místo objevení i-tého moba: `r = radius·√rng.next()`, `a = rng.float(0, 2π)` kolem středu kruhu,
  `spawnMobAt` s přichycením na průchozí buňku; když žádná není, mob zůstane ve frontě do dalšího
  ticku. Každý útočník dostane `EventMob` a cíl pochodu `ai.setMarchGoal(target)`.

## Příspěvek

- `vitals.damaged` útočníka od hráče: body += účinné poškození (`min(amount, HP před ranou)`,
  poslední rána bez přebytku). Jiné zdroje (prostředí, moby) se nepočítají.
- Rána útočníka do hráče přičte ztracená HP do `eventDamage` postavy (kolik HP ztratila
  s útočníky tohoto běhu a ještě jí je nikdo nevyléčil); smrt postavy `eventDamage` vynuluje.
- `vitals.healed` hráče hráčem (i sebe sama, i tiky léčení v čase): body léčitele +=
  `heal_weight` × `min(vyléčeno, eventDamage léčeného)` a `eventDamage` se o tolik sníží. Každé HP
  ztracené s útočníky se tak započítá nejvýš jednou a léčení zranění od běžných mobů nebo
  z prostředí nic nepřináší – jeden zásah od útočníka už neotevře body za léčení kdekoli v zóně
  (oprava z revize M5.1, security-1).
- M4.16 `contribution.first_hit_points` (nepovinné, u nájezdu 6): navíc za první účinný zásah postavy do
  každého útočníka. Silné postavy porazí vlče jednou ranou a začátečník by se jinak k podílu nedostal.
- M4.16 `contribution.support_points` (nepovinné, 8): navíc za první dovednost `ally` na **jiného** hráče,
  který už body má, jednou za pomocníka, příjemce a vlnu (`skills.used`). Léčitel silné skupiny, která
  neztrácí zdraví, tak taky přispívá. R3: totéž dá štít, runa nebo světlo větve každému, koho kolem sebe dosáhne (`skills.helped`), se stejným klíčem, takže
  víc pulzů ani dvě různé dovednosti jednoho přítele nezaplatí dvakrát. Slib hlídky (není z větve) body nedává jako dosud.
- Body se počítají jen ve fázi `running`; po odchodu hráče zůstávají (podle `characterId`).
- `contributionOf` / `contributionsOf`: body zaokrouhlené dolů, podíl = body / součet všech,
  `eligible` = body ≥ min(`reward.threshold_cap`, max(1, součet × `reward.min_share`)). `threshold_cap`
  (M4.16, u nájezdu 20) = víc bodů nikdo nepotřebuje. Dokud běh s tímto stropem trvá, je `eligible` až od
  něj, tedy jisté: samotný podíl by „máš nárok“ řekl po první ráně a pak ho vzal zpět.

## Odměny a doručení přesně jednou

Plán při úspěchu: oprávnění (práh výše) vzestupně podle `characterId`. Částky počítá čistá funkce
`eventRewardFor` (`@ronnage/shared`): s `reward.by_level` (M4.16) XP = `max(min_xp, xp_share × XP do další
úrovně)`, na stropu úrovně 0, SP = `sp_per_xp ×` to samé, peníze = `gold[úroveň]`; bez něj pevné `reward.xp`, `sp`,
`currency`. Rozhoduje úroveň a třída přítomné postavy, u nepřítomné ty z jejích posledních bodů (`Run.who`).
K tomu jeden hod na předmět ze seznamu, který postava smí dostat (`items[].levels`, úroveň a třída předmětu),
z vlastního generátoru (`REWARD_SALT`; `chance` se losuje pro každého oprávněného, i když seznam předmětů je
prázdný, aby proudy zůstaly stabilní). Generátor hodů i generátor míst objevení vln
(`SPAWN_SALT`) seje `eventStreamSeed`: když hostitel vloží `SimContext.keyedSeeds` (server:
HMAC-SHA256 s tajným klíčem roomu, stejně jako kořist v `loot`), semínko je
`keyedSeeds.seed('event_reward' | 'event_spawn', runId, sůl)`, takže z míst objevení vln, která
klient vidí, nejde zpětně dopočítat logované 31bitové semínko simulace a předpovědět hody odměn
(a altem posunout pořadí oprávněných). Bez klíče (testy, sim-runner) zůstává
`eventSeed(ctx.rng.seed, runId, sůl)` a otisky běhů se nemění. Přítomný hráč jde do fronty, nepřítomný do úschovy na
`hold_s` (0 → propadne hned).

Fronta (v `events.run`): už doručená odměna se zahodí; chybí-li entita, jde do úschovy; bez peněz
a předmětu jen `grantXp`; jinak `planGrant(peníze + předmět)` (plný batoh → předmět propadne,
`itemsForfeited`) a **jedna** mutace inventáře `requestMutation({reason: 'event_reward', ops,
gained, sourceRef: 'event:<eventId>#<runId>', eventReward: {runId, eventId}})`. `busy` → zkusí se
v dalším ticku. `inventory.committed` (zapsané nebo nezapsané do obrazu, DB ho má) → `grantXp` na
aktuální entitu postavy a `reward_delivered`. `inventory.mutation_failed`: `already_claimed` = DB
ji už má → doručeno; `conflict` / `db_error` / `not_found` → nový pokus, po
`REWARD_MAX_ATTEMPTS` (3) jen XP (`inventoryFailed`); `invalid_state` se neopakuje (stejné operace
by DB odmítla znovu), jen XP hned. Nový pokus má závoru (`Delivery.retry`):
nikdy ve stejném kroku, který selhání nahlásil, nikdy, dokud postava čeká na jinou mutaci, a až
když se obraz inventáře změnil (jiná entita po návratu, jiná revize po serverovém
`inventory.reload`), nejpozději po `REWARD_RETRY_WAIT_MS` (2 s); po `conflict` čeká na serverové
znovunačtení i pomalé a záložní čekání je `REWARD_CONFLICT_WAIT_MS` (30 s), jen kdyby žádné nepřišlo. Dřívější okamžitý pokus proti
staré revizi držel postavu `busy`, takže server po `conflict` nemohl obraz znovu načíst a všechny
pokusy skončily `inventoryFailed`. Ztracená odpověď zapsané odměny (`db_error`, DB ji má) skončí
přesně jednou: pokus po čekání narazí na starou revizi (`conflict`), po znovunačtení další pokus
skončí `already_claimed` → doručeno. Server z `eventReward` odvodí klíč
`event:<instance roomu>:<runId>:<characterId>` v `loot_claim`, takže stejná odměna se v DB zapíše
nejvýš jednou i přes obnovení spojení.

Úschova: `presence.player_left` přesune čekající (ne odeslané) odměny postavy do úschovy na
`hold_s`, `presence.player_entered` je vrátí do fronty; po vypršení `reward_forfeited`. Úschova je
jen v paměti simulace (restart ji ztratí, ADR 0033 §8). Odejde-li postava, zatímco transakce běží
(odchod, léčitel bez combat-logout lingeru, údržba), DB peníze a předmět zapíše a XP/SP počká
v `awaitingXp` na další vstup postavy (do `hold_s` od zápisu): pak se udělí a `reward_delivered`
přijde s novou entitou. Nevrátí-li se včas, `reward_delivered` nahlásí `xp`/`sp` 0
a `xpForfeited: true`, takže hráč nikdy neuvidí zkušenosti, které nedostal. `pendingEventRewards`
zahrnuje i čekající XP.

Útočníci nemají tabulku kořisti (content-build to vynucuje), takže z invaze nic nepadá; XP za
zabití je běžné (i zvýšené násobkem).

## Dotazy (`api.ts`)

`eventRunOf(world)` (pohled na běh: fáze, vlna od 1, `mobsLeft`, `deadlineMs`, výsledek),
`contributionOf(world, characterId)`, `contributionsOf(world)`, `xpBoostOf(world)`,
`isEventMob(world, entity)`, `pendingEventRewards(world)` (ve frontě, na cestě, v úschově i s XP čekajícím na postavu).

## Data a balanc

- `content/events.yaml` (schéma `packages/content-schema/src/events.ts`): invaze (`zone`, `area`
  typu `town`, `target`, `spawn {center, radius}`, `announce_s`, `duration_s`, `wave_gap_s`,
  `wave_interval_s`, `result_s`, `max_alive`, `waves`, `contribution`, `reward`; tvar odměny je společný i pro pozdější druhy událostí),
  `xp_boost {max_factor, manual_max_hours, windows}` a `schedule` (čte jen server).
- Kontroly content-buildu: `tools/content-build/src/events.ts` (M5.1 §5.3; navíc dosažitelnost cíle
  ze středu kruhu a vzdálenost nejvýš `balance.movement.max_target_distance_m`, jinak by pochod
  `planMove` odmítl jako `too_far`).
- Vzorce `clampXpFactor`, `killReward(…, xpFactor)` v `packages/shared/src/formulas.ts`.
- Technické konstanty v kódu: `REWARD_MAX_ATTEMPTS`, `REWARD_RETRY_WAIT_MS`, `SPAWN_SALT`,
  `REWARD_SALT`, `EVENT_SPAWN_SEED_STREAM`, `EVENT_REWARD_SEED_STREAM`, `MARCH_ARRIVED_M`
  (modul `ai`).
- `mob.ashen_packleader` nemá `ai.pack_call`: svolání smečky z M7 burcuje jen moby stejné šablony
  a každá vlna má jediného vůdce, takže by vlčata nikdy nesvolal (svolání napříč šablonami je
  známá mezera).

Ladění M5.1 (`event.ashen_raid`, nezměněná čísla návrhu): headless běhy (`sim:run`, scénář
`invasion`, obě semínka 42 a 7) – osamělý strážce úrovně 1 prohraje (čas vyprší ve 3. vlně, 41
smrtí), 3 strážci úrovně 2 vyhrají (2–4 smrti), 3 strážci + mág úrovně 3 vyhrají (1 smrt), 4
strážci úrovně 4 vyhrají (1 smrt), výchozí družina scénáře (4 strážci 3, 2 mágové 5) bez smrti
za asi 115 s včetně 60 s ohlášení.

**Odměny podle úrovně (M4.16):** dřív dostal každý 300 XP a 120 zlatých, tedy 57 % úrovně 2 a 0,5 % úrovně 15.
Teď 4 % úrovně (denní zakázka 4,5 %), nejméně 30 XP, peníze asi 5 % výdělku úrovně a vždy dva lektvary
správné síly (na úrovních 3–7 místo nich někdy kapuce). Pásma hlídá
`tools/sim-runner/src/event-economy.test.ts`: XP 3,5–4,5 % a peníze 3–7 % od úrovně 3, předmět nejvýš 20 %
výdělku od úrovně 8, dva nájezdy týdně pod třemi zakázkami jednoho dne, a hraje i skupinu deseti strážců
úrovně 15 se dvěma začátečníky (dva zásahy) a léčitelem: odměnu dostanou všichni, přihlížející ne.

**Super režim (M4.15):** zásahy mobů události do postavy s nekonečným zdravím (`isEndless`) nezakládají
léčitelné HP, protože o žádné nepřišla. Poškození a zabití jednou ranou se do příspěvku počítají dál.

## Testy

- `packages/sim/src/modules/events/events.test.ts` (fixture `src/testing/events-fixture.ts`:
  testovací invaze `TEST_EVENTS`, moby `mob.test_raider` a `mob.test_brute`, falešná
  InventoryService `autoCommitInventory`, která od M5.1 drží i klíč `event:<runId>:<postava>`):
  příkazy a chyby, fáze, vlny (mezera vs. interval, fronta `max_alive`), úspěch, vypršení, stop
  (i během ohlášení a výsledku), determinismus míst a hodů, příspěvek, práh, doručení (busy, plný
  batoh, `already_claimed`, 3× `db_error`, úschova a návrat, vypršení úschovy, odchod s odměnou
  ve frontě), násobek zkušeností.
- `reward-level.test.ts` (M4.16): odměny podle úrovně a pro nepřítomného, první zásahy, pomoc, strop prahu.
- `spawn.test.ts`, `ai.test.ts`, `progression.test.ts`, `packages/shared/src/formulas.test.ts`.
- `tools/sim-runner`: scénář `invasion` a invarianty `event_mobs_bounded`, `event_rewards_once`
  (README sim-runneru).

## Řetěz (R2.3)

Událost o více krocích ([ADR 0089](../adr/0089-event-chains.md), [R2.md](../milestones/R2.md) část R2.3). Obsah `events.chains[]`
(`packages/content-schema/src/event-chains.ts`), kód `chain.ts` (čistá pravidla), `chain-run.ts` (jeden krok jako běh, předání databázi, věci kroku), `chains.ts`
(začátek přítomností, přechody, dozvuky, obnova, příkazy). Příspěvek, odměny, vlny a tvorové jsou tentýž kód jako u nájezdu.

### Průběh

```
pauza ─(někdo je na místě stay_s)─► ohlášení ─► krok ─► výsledek (result_s a zápis do DB) ─► další krok
                                                                                      └────► dozvuk a pauza (pause_s od konce kroku)
```

| Druh     | Vyhraje se                        | Prohraje se navíc                                                      | Tvorové                                                                       |
| -------- | --------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `douse`  | všechny body věci jsou použité    | –                                                                      | `guards` u každého bodu, `relief` jednou u prvního hořícího po `after` bodech |
| `hunt`   | padne `target` (vždy právě jeden) | –                                                                      | `target` a `companions`                                                       |
| `defend` | padnou všechny vlny               | `breach.mobs` tvorů stojí do `radius_m` od cíle `hold_s` bez přestávky | vlny jako u nájezdu, pochodují na `target`                                    |

Každý krok se prohraje i vypršením `duration_s`. Na konci kroku jeho tvorové zmizí (utečou), ať dopadl jakkoli.

- **Velikost:** `ceil(počet × (1 + per_fighter × (n − 1)))`, `n` = hráči od `min_level` do `scale.radius_m` od středu místa, nejméně 1, nejvýš
  `max_fighters`. Počítá se na začátku kroku a každé vlny. Živých je nejvýš `max_alive` (≤ 12), zbytek čeká; ohně se obsazují dokola, takže žádný nečeká bez stráže.
- **Kdo se počítá:** hráč od `min_level`. Boti serveru řetěz nezačnou, nezvětší, nic neuhasí a nemají body; slabší hráč také ne.
- **Věc kroku** se používá příkazem `quests.use` (zpráva `quest_use`): stejné sesílání a stejná přerušení jako u předmětu úkolu, deník k tomu otevřený být
  nemusí. `eventObjectFor`, `useEventObject`, `isEventPointOpen` volá jen modul `quests`. Kdo hasil tentýž oheň s někým, má stejný podíl. Důvody odmítnutí navíc:
  `not_needed` (krok neběží, bot), `level_too_low`, `too_far` (v dosahu nic nehoří).
- **Podíl:** jako u nájezdu, navíc `contribution.object_points` za uhašený bod (≥ `reward.threshold_cap`, takže jeden oheň je celý nárok).
- **Odměna:** po výhře celá, po prohře `failure_share` (i šance na předmět), `partial: true`. `events.rewards_planned` má u řetězu `step` a `outcome`.
- **Dozvuk** (`aftermaths`): `respawn {band, keep_every}` pustí zpátky jen každého n-tého z tlupy (`holdRespawns` v modulu `spawn`, ostatní přijdou, až skončí),
  `patrols` přidá tvory bez návratu a na konci je odvede. Nový začátek řetězu dozvuk ukončí.

### Příkazy a události navíc

`events.start {eventId}` spustí i řetěz (od prvního kroku, bez ohledu na pauzu). `events.stop` bez `eventId` ukončí nájezd, a když neběží, řetěz; s id řetězu
i jeho dozvuk. Správa ukončí celý řetěz (pauza, žádný dozvuk). Údržba a vypnutí ukončí jen běh a krok zůstane. Během zobrazení výsledku odměna přijde vždy.

| Příkaz (systémový)     | Payload                                                        | Co dělá                                                                                       |
| ---------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `events.chain_saved`   | `{chainId, saveId}`                                            | Stav je v databázi: teď odměna, po `result_s` další krok. Pozdní nebo cizí číslo nic neudělá. |
| `events.chain_restore` | `{chainId, step, aftermath, aftermathLeftMs, nextInMs, ageMs}` | Co zbylo po restartu; za běhu řetězu `event_running`.                                         |
| `events.chain_hold`    | `{hold}`                                                       | Dokud platí, řetěz sám nezačne, nepokračuje ani se nevrátí (start místnosti, zavřená zóna).   |

| Událost                    | Kdy                                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------------------ |
| `events.object_used`       | bod je použitý (`point`, `entities`, `left`), body už jsou připsané                                    |
| `events.chain_step_ended`  | krok je rozhodnutý (`success`, `failure`, `stopped`, `aborted`)                                        |
| `events.chain_changed`     | změnilo se, co má přežít restart; s `awaited` krok čeká na odpověď nejdéle `CHAIN_SAVE_WAIT_MS` (10 s) |
| `events.chain_unsaved`     | nikdo neodpověděl, jde se dál v paměti                                                                 |
| `events.aftermath_changed` | dozvuk začal nebo skončil (`aftermath: null`)                                                          |

`events.phase_changed` a `events.ended` mají u řetězu `step`. Dotazy: `chainRunOf` (běžící krok: `need`, `done`, `out`, `threat`, `cause`), `chainStateOf`,
`contributionOf(world, characterId, 'chain')`, `hastenChain`.

### Zakázky, úkoly a řeč

- Cíl `{kind: event, event, step?, outcome: any | success}` (zakázky a vedlejší úkoly, v hlavním příběhu ho `content:check` odmítne) splní každý oprávněný na konci
  kroku, když je ve hře. Přijetí zkrátí zbytek pauzy na `contract_pause_s`, postavě jednou za den zakázek; kdo ho přijme, když už řetěz běží a nic mu nepřinese,
  má krátkou až příští pauzu.
- Podmínka rozhovoru `event: {id, step? | aftermath?}`: krok je ohlášený nebo běží, nebo trvá dozvuk. Lidé, kteří chodí, se od místa běžícího kroku nevydají
  na cestu jako od nájezdu.

### Řetěz na serveru

`apps/server/src/rooms/zone-event-chains.ts`, součást `ZoneEvents`. Vzniká, jen když má zóna řetěz; jinak se nic nečte, neukládá ani neposílá.

- **Start:** `chain_hold` ještě před prvním krokem, přečtení `event_chain`, `chain_restore` s časy přepočtenými na „kolik zbývá“, uvolnění. Nejde-li tabulka přečíst,
  řetězy čekají a zkusí to každý poll.
- **Zápis** každé změny, odpověď jen po úspěchu. Neúspěšný zápis zopakuje poll (`EVENTS_POLL_INTERVAL_S`), vždy jen poslední stav řetězu, a když projde
  do deseti vteřin, krok odpověď dostane a zaplatí hned. Zápis, který ještě běží, se neopakuje. Krok, který po restartu začne znovu, řádek zapíše také: jeho
  stáří pak měří výpadek a druhý pád řetěz neukončí.
  Krok čeká na hráče od `min_level` v oblasti `presence`, nebo na místě samotného kroku (kruh `place`), i kdyby leželo mimo ni.
- **Obnovené časy** nejsou nikdy delší než `duration_s` a `pause_s` z obsahu: hodiny, které šly chvíli špatně, řetěz neuspí.
- **Zavření zóny:** nejdřív `chain_hold`, pak `stop`; řádek se zapíše znovu, aby jeho stáří běželo od zavření. Zrušená údržba řetěz pustí.
- **Zprávy:** `event_state` druhu `chain` (`step`, `need`, `done`, `out`, `threat`, u `defend` i vlny) všem při každé změně, `mobsLeft` nejvýš jednou za vteřinu;
  `event_progress` (i po prohraném kroku), `event_reward` (`partial`), `event_aftermath` při změně a po `self`; `system_msg` s `notice_key` kroku a dozvuku.
  Kdo se vrátí na své místo (vypadlé spojení do 20 s, místnost zůstala táž), dostane i konce: `event_state` `ended` posledního kroku, když žádný neběží,
  a `event_aftermath` s `null` za řetěz bez dozvuku. Odměny doručené bez spojení přijdou po dalším `self` všechny.
- **Databáze** (migrace `0020`): `event_chain` = kde řetěz je, `event_run` má řádek za každý krok (`kind chain`, `step`, `started_by` navíc `presence`, `chain`, `restart`).
- **Metriky:** `ronnage_event_chain_steps_total{chain,step,outcome}`, `ronnage_event_chain_saves_total{result saved|failed|timeout}`,
  `ronnage_event_aftermath{chain,aftermath}`; `ronnage_events_started_total` má zdroje `presence|chain|restart`.

### Řetěz, který začíná a končí mořem (P5)

- **`start_tide`:** sám začne jen v okně téže části přílivu (`mayStartNow`). Kdo tam byl dřív, čeká; `stay_s` i pauza platí dál. Příkaz okno nezajímá. **Po restartu** začne první krok znovu v témže odlivu, dokud se do něj celý vejde (`mayBeginAgain`: ohlášení po restartu, `duration_s` a `result_s`), jinak čeká na okno; další kroky nečekají na nic (krok, který mezitím ukončilo moře, skončí, jakmile se rozběhne: `tideOfMomentSince`); kdo se okna nedočká do `resume.max_age_s`, odpočívá.
  Velká voda má okno 4:00 až 6:00 a Lucerny potřebují 290 s, takže po pádu serveru jdou znovu do 7:40 odlivu. Později už ne: příští okno přijde za necelých 25 minut, řetěz čeká 20 a lampy by svítil za jiného moře, proto skončí.
- **`step.until`** (`defend`, `hunt`): krok končí v tom okamžiku toho přílivu, který byl nejblíž, když se krok ohlásil (`StepRun.seaTide`). `defend` je tím **vyhraný** (jinak ho prohraje jen `breach`), `hunt` prohraný.
  Porazit všechny vlny nestačí: poslední chodí pořád dokola (`Run.repeats`), stejně rychle jako mezi vlnami (`wave_gap_s`, nejpozději `wave_interval_s`), znovu přepočtená podle počtu lidí a nejvýš `max_alive`.
- **`duration_s` je strop.** Vyprší-li dřív než přijde moře (hodiny skočily zpátky, příkaz v jinou hodinu, návrat po restartu), `defend` je vyhraný a `hunt` prohraný. Skok hodin přes okamžik ukončí krok hned.
- **`remainingMs`** počítá k moři. Čas světa klouže, proto se `deadlineMs` posune, až když se liší o 1,5 s; hráči o tom hned uslyší.
- `need` a `done` u `defend` s `until` jsou vlny, které jsou v obsahu; poražené navíc se nepočítají.
- **`events status`** ukáže u řetězu s oknem, za jak dlouho se otevře nebo jak dlouho ještě trvá, i když ještě nikdy neběžel (`--json`: `tideWindows`). Čte `WORLD_CLOCK_OFFSET_S` jako server.

Testy `chain-tide.test.ts` (vymyšlený řetěz a moře v ruce), skutečná Velká voda v `tools/sim-runner/src/chain.test.ts` a `sim:run --scenario chain`: všechny čtyři cesty, i s pádem v každém kroku.

### Kontroly obsahu

`tools/content-build/src/event-chains.ts`: jedinečná id událostí i věcí, místa dosažitelná pěšky, tvorové bez tabulky kořisti, skupina do `max_alive`, délka pochodu,
`threshold_cap` u každé odměny a `object_points` aspoň takové, dozvuk kratší než pauza, tlupa, která existuje. Schéma samo hlídá graf (žádný kruh, každý krok
dosažitelný).

### Testy řetězu

`events/chain.test.ts` (pravidla), `events/chains.test.ts` (scénáře), fixture `withTestChain` z `@ronnage/sim/testing` (krok každého druhu, oba dozvuky, drill jen na
příkaz); server `zone-event-chains.test.ts`, `zone-event-chains-storm.test.ts` (náhodný sled poruch, vždy stejný; větší `CHAIN_STORMS=500`),
`zone-room-event-chains.test.ts` (skutečná místnost, transakce a ledger), záznam `zone-trace-chain.test.ts`, úložiště v `event-repository-cases.ts` (paměť i Drizzle), migrace v `events.db.test.ts`.

### Známá omezení

- Úschova odměn a zkrácení pauzy zakázkou jsou jen v paměti; restart je ztratí. Platí i pro restart mezi rozhodnutím kroku a odpovědí databáze (běžně
  milisekundy, nejvýš 10 s): krok se nezopakuje a odměna nepřijde. Zrušená údržba odměnu doručí.
- Když databáze deset vteřin neodpoví, krok zaplatí bez zápisu. Jen kdyby pak proces spadl dřív, než zápis projde, krok se zopakuje a zaplatí znovu.
- Cíl `event` se nezapočítá tomu, kdo na konci kroku není ve hře.
- Najednou běží nejvýš jeden řetěz v simulaci. Dva dozvuky různých řetězů trvat mohou.
