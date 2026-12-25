# Modul `events`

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

Stav modulu (WeakMap podle světa, `state.ts`): čítač běhů od 1, nejvýš jeden běh (`run`), účinný
násobek zkušeností, fronta doručení, odměny v úschově (nepřítomní hráči), mutace inventáře na cestě
do DB a množina doručených odměn (`runId:characterId`). Běh drží fázi, termín (`deadlineMs`),
index poslední vlny, frontu mobů vlny čekajících na `max_alive`, živé útočníky (a jejich vlnu),
zbývající moby každé vlny, body podle `characterId`, množinu bojujících postav, poslední známé HP
útočníků (poslední rána bez přebytku) a vlastní generátor míst objevení.

## Příkazy (všechny systémové: `actor` ≠ null → `forbidden`)

| Typ příkazu           | Payload                                              | Chyby (`reason`)                                                                                 |
| --------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `events.start`        | `{ eventId }`                                        | `invalid_payload`, `events_disabled`, `unknown_event`, `event_running`                           |
| `events.stop`         | `{ reason: gm \| cli \| maintenance \| shutdown }`   | `invalid_payload`, `no_event`                                                                    |
| `events.set_xp_boost` | `{ factor ≥ 1, source: schedule \| manual \| null }` | `invalid_payload`, `events_disabled` (bez části a factor ≠ 1), `invalid_factor` (> `max_factor`) |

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
  neztrácí zdraví, tak taky přispívá.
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
