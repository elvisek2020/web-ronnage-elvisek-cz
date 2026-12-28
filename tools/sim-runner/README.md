# @ronnage/sim-runner – headless simulace s invarianty

Spouští simulaci zóny (`@ronnage/sim`, stejné moduly jako server) bez serveru, sítě a databáze:
N ticků se seedovaným RNG, scénář posílá příkazy a po každém ticku se kontrolují invarianty (PRD
§12). Stejný seed, obsah a moduly dávají stejný `digest`, takže běh jde porovnat mezi stroji
i commity.

```bash
alias pnpm='npx --yes pnpm@12.30.1'
pnpm sim:run                                        # content build + scénář walkers, 1000 ticků
pnpm sim:run -- --scenario combat
pnpm sim:run -- --scenario loot                     # boj + kořist a inventář (M5)
pnpm --filter @ronnage/sim-runner run start -- --scenario steer   # bez content buildu
pnpm --filter @ronnage/sim-runner run start -- --scenario skills  # M7: dovednosti
pnpm --filter @ronnage/sim-runner run start -- --scenario invasion  # M5.1: invaze na město
pnpm sim:run -- --scenario world --ticks 3000 --max-tick-p99-ms 30  # M6.2: svět 1 km, 300 chodců
pnpm sim:run -- --scenario walkers --far --walkers 100              # M4.15: dlouhé cesty po celé zóně
pnpm sim:run -- --scenario steer --super-factor 3                   # M4.15: řízení v super režimu
pnpm sim:run -- --scenario shop --ticks 3000        # M6: lov, prodej, nákup a zpětný odkup
pnpm sim:run -- --scenario chest                    # M6.5: truhly, 40 postav 20 účtů
pnpm sim:run -- --scenario chain                    # R2.3: všechny cesty řetězem „Cizí oheň“, asi 40 s
pnpm sim:run -- --scenario quests                   # M6.1: 40 nových postav dohraje první kapitolu příběhu
pnpm --filter @ronnage/sim-runner run start -- --help
```

## Scénáře

| Scénář     | Co dělá                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `idle`     | žádné příkazy, jen moby (`spawn.populate`) a invarianty                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `walkers`  | výchozí; 50 chodců chodí klikem (`movement.move_to`) na náhodné průchozí cíle, každý sudý běží (M4.5), každý desátý (index mod 10 = 5) si v cíli sedne (`rest.sit`, M4.8)                                                                                                                                                                                                                                                                                                                                    |
| `combat`   | jako `walkers`, každý druhý bojuje s nejbližším mobem a po smrti se oživí (M3, M4); sedá si 10 % chodců, kteří nebojují (index mod 10 = 4, M4.8)                                                                                                                                                                                                                                                                                                                                                             |
| `loot`     | M5: jako `combat`, bojovníci začínají se startovní výbavou třídy a starají se o kořist: pod 50 % HP vypijí lektvar, nasadí lepší předmět, při plné tašce zničí nejlevnější materiál; kořist od M4.10 sbírá automatické sbírání (výchozí), jen každý třetí bojovník (index 0, 3, 6, …) ho vypne (`loot.set_auto {on: false}`) a sebere nejbližší drop, který smí vzít, ručně (`loot.pickup_nearest`); změny inventáře potvrzuje falešná InventoryService (`autoCommitInventory`, paměťová DB s účetní knihou) |
| `steer`    | M4.6: chodci se řídí klávesami (`movement.steer`) přes simulovanou síť a model klienta měří odchylku predikce ([docs/milestones/M4.6.md](../../docs/milestones/M4.6.md) §9.1, ADR 0022)                                                                                                                                                                                                                                                                                                                      |
| `skills`   | M7: jako `combat`, bojovníci jsou střídavě třídy s dovednostmi (podle id) a kromě auto-útoku používají své známé dovednosti (`skills.use`), kdykoli je některá připravená ([docs/milestones/M7.md](../../docs/milestones/M7.md) §7.4, ADR 0031)                                                                                                                                                                                                                                                              |
| `invasion` | M5.1: invaze `event.ashen_raid` z obsahu proti malé družině u východní brány (4 strážci, 2 runoví mágové, nečinná postava na náměstí, „odcházející“ strážce); běh skončí, jakmile invaze skončí a odměny jsou rozdané ([docs/milestones/M5.1.md](../../docs/milestones/M5.1.md) §6.6, ADR 0033)                                                                                                                                                                                                              |
| `world`    | M6.2: 300 chodců po cestách celé zóny 1024 m, každý třetí objevuje cestovní kameny a skáče mezi nimi, body oživení a spící moby ([docs/milestones/M6.2.md](../../docs/milestones/M6.2.md) §13.1)                                                                                                                                                                                                                                                                                                             |
| `shop`     | M6: 40 postav u obchodníků loví, prodává, nakupuje vylepšení a lektvary, bere zboží zpět a část jich odejde hned po prodeji ([docs/milestones/M6.md](../../docs/milestones/M6.md) §15)                                                                                                                                                                                                                                                                                                                       |
| `chest`    | M6.5: dvě postavy každého účtu přesouvají věci a zlaťáky mezi batohy a truhlami, i se ztracenými spojeními a odpověďmi databáze                                                                                                                                                                                                                                                                                                                                                                              |
| `chain`    | R2.3: řetěz událostí `event.foreign_fire` od prvního kouře po to, co po něm zůstane: všech pět cest sám strážce, sám mág, tři a pět, oba samotní ještě jednou s pádem serveru v každém kroku i v dozvuku                                                                                                                                                                                                                                                                                                     |
| `quests`   | M6.1: 40 nových postav dohraje první kapitolu příběhu, část z nich ztrácí spojení za odevzdáním                                                                                                                                                                                                                                                                                                                                                                                                              |

Každý scénář na začátku zaplní zónu moby a běží s invarianty pohybu (`positions_walkable`,
`speed_bounded`, AOI), boje, progrese, běhu (`run_lockout`), od M4.6 řízení
(`steer_state_valid`), od M4.8 sezení (`sit_consistent`: sedící entita není mrtvá, nejde po
`MovePath` a aktivně se neřídí; od M4.9 má držení `MoveHold` s `rest` a držení `rest` bez sezení
je chyba) a od M7 dovedností (moby je používají ve všech scénářích):
`mp_non_negative` (mana v 0..maxMp), `cooldown_respected` (žádné `skills.used` téže dovednosti
dřív než po `cooldown_s` a žádný začátek dovednosti, tj. `skills.cast_started` nebo použití
okamžité dovednosti, dřív než `balance.skills.gcd_s` po předchozím začátku), `effects_capped`
(nejvýš `max_effects_per_entity` efektů), `cast_not_moving` (sesílající entita nejde po
`MovePath` a aktivně se neřídí) a od M4.16 `skill_approach_valid` (kdo dochází na dosah dovednosti, je
živý hráč, nesesílá, neútočí, neřídí se ani nesedí, jeho cíl žije ve stejné zóně a cesta nepřekročila
`balance.skills.approach_max_s`). Bojovníci scénáře `skills` používají útočné dovednosti až od 30 m
a dojdou si k cíli; odmítnutá dojití v jeho statistice jsou mobové za hradbou města.

Od M4.15 (ADR 0048) hlídá každý scénář i `route_state_valid`: dlouhá cesta patří jen vlastnímu
`move_to`, její cíl je průchozí, index dalšího uzlu a odhad zbytku dávají smysl a žádná cesta nemá víc
bodů než `max_waypoints`. Volba `--companions <n>` (D2) dá prvním `n` chodcům společníka, i když v obsahu spí. Volba `--far` pošle chodce scénáře `walkers` na cíle po celé zóně, `--super-factor
<1–4>` zapne chodcům scénáře `steer` super režim (`gm.super`) s danou rychlostí.

Scénář `loot` navíc kontroluje invarianty inventáře (M5, ADR 0027 a 0028):
`ledger_matches_inventory` (součet řádků účetní knihy = držení v DB a obraz simulace bez čekající
změny = řádek DB), `loot_committed_once` (žádný drop se nepotvrdí dvakrát) a `no_stale_claim`
(zabraný drop patří čekající změně a na potvrzení čeká nejvýš omezený počet ticků) a od M4.10
`loot_lifetime` (ADR 0035: na konci ticku není žádný nezabraný drop v čase `despawnAtMs` nebo po
něm a každý drop v posledních `balance.loot.expiry_warning_s` má příznak `expiring`). Souhrn
vypíše `loot in <zóna>: drops …, pickups N (auto A, manual M by F manual fighters), pickup
requests … (accepted …), …, equips …, uses …, destroys …, commits …, rare spawns …` vedle souhrnu
chodců (včetně sezení). Běh skončí kódem 1 také tehdy, když kořist padala, ale automatické nebo
ruční sebrání žádný drop nepotvrdilo (`auto pickups A, manual pickups M (both must be > 0)`);
bez dropu (málo ticků) nebo bez ručního bojovníka se kontrola přeskočí s varováním.

Sedící chodec (M4.8) pošle `rest.sit {sit: true}` při každém příchodu do cíle a odpočívá po dobu
pauzy. Od M4.9 (nejdřív vstát, dodatek ADR 0025) pohyb vsedě simulace odmítne (`held`), proto
chodec před dalším `move_to` ve stejném ticku pošle `rest.sit {sit: false}` (vstání `command`).
Souhrn chodců končí `sits N: accepted A, rejected (…), stood up (…), moveHeld H` (odmítnutí
`in_combat` po ráně moba, vstání podle důvodu `rest.sit_changed`, `moveHeld` = pohyby chodců
odmítnuté jako `held`; cokoli nad 0 běh shodí).

## Scénář `quests` (M6.1)

40 nových postav obou tříd hraje první kapitolu od tržiště do konce ([M6.1](../../docs/milestones/M6.1.md) §15); 8 začne
naráz, ostatní po 10 s. Každá třetí bere i vedlejší úkoly a zakázky, každá čtvrtá ztratí spojení hned za každým
odevzdáním a za chvíli se vrátí. Scénář hraje roli místnosti i databáze podle pravidel „právě jednou“ (§7.3).
Invarianty `quest_log_valid`, `quest_use_still`, `quest_turn_in_bounded` a `quest_paid_once`; exit 1, když někdo
uvázne, dokončí méně než 90 % postav nebo odměna nepřijde právě jednou. Běh skončí, jakmile jsou všichni hotoví.

## Scénář `chest` (M6.5)

Dvě postavy každého z 20 účtů stojí u správců truhel ([docs/modules/chest.md](../../docs/modules/chest.md)), každá u jiného. Ukládají, berou, dělí, srovnávají
a přesouvají zlaťáky, často oba totéž ve stejnou chvíli; některá ztratí spojení hned za přesunem a občas se ztratí odpověď databáze. Každý čtvrtý účet
nemá na společnou truhlu úroveň. Truhly jsou zapnuté bez ohledu na `balance.chest.enabled`. Invarianty: `chest_nothing_made_or_lost` (všechny batohy
a truhly dohromady drží přesně to, co postavy přinesly, a nic neleží na dvou místech), `chest_ledger_matches` a `chest_view_matches_db` (obraz není nikdy
napřed ani jiný než databáze a pozadu je jen chvíli). Exit 1 i tehdy, když některý druh přesunu nikdy nenastal.

## Scénář `chain` (R2.3)

Není to jedna simulace, ale 30 krátkých za sebou (`src/chain-scenario.ts`, hráči `src/chain-player.ts`), proto `--ticks`, `--walkers` ani `--max-tick-p99-ms` nic
nedělají. Družina úrovně 17 ve výbavě z obchodu čte zem, přerušuje, co přerušit jde, mezi ohni si sedne a krok, který má prohrát, nechá být. „Pád serveru“ = nová
simulace, která dostane jen to, co drží databáze: řádek řetězu (`events.chain_restore`), postavy a jejich batohy. Exit 1, když cesta skončí jinde, než má, někdo
nedostane zaplaceno právě jednou (`event_reward` v účetní knize), nebo se poruší kterýkoli invariant. Kdo spouští řetěz bez serveru, musí odpovídat na
`events.chain_changed` s `awaited` příkazem `events.chain_saved`, jinak každý krok deset vteřin stojí.

## Scénář `shop` (M6)

Postavy stojí postupně u všech obchodníků zóny (ADR 0049 a 0050), obchody potvrzuje falešná InventoryService
s krátkým zpožděním, takže část prodejů se uloží až po odchodu postavy. Vedle `ledger_matches_inventory` běží
`money_never_negative`, `buyback_once` (žádná položka se nevrátí dvakrát) a `session_in_range` (rozhovor
i obchod jen do `leave_range_m`). Souhrn vypíše otevřené obchody, nákupy, prodeje, odkupy, odmítnutí a důvody
konce rozhovorů. Když nikdo neobchodoval, běh skončí kódem 1.

## Scénář `world` (M6.2)

Větší svět ([docs/milestones/M6.2.md](../../docs/milestones/M6.2.md) §13.1, ADR 0038 a 0040):
výchozích 300 chodců se rozprostře po síti cest zóny 1024 × 1024 m (`src/world-routes.ts`) a běhá
po ní úseky nejvýš 70 m. Každý třetí (index 0, 3, 6, …) je cestovatel: začíná u cestovního kamene
a kdykoli stojí u objeveného kamene a nemá nabíjení, skočí k jinému objevenému kameni
(`travel.start`). Mrtvý chodec se po 30 ticích oživí (`vitals.respawn`, případně u bodu oživení).
Navíc se kontroluje:

- `discovery_monotonic`: postava nikdy neztratí objevený kámen ani místo;
- `travel_consistent`: mrtvá ani sedící postava nesesílá cestu a každý příchod skončí na průchozí
  buňce u cílového kamene (prstenec `balance.world.waystone_arrival_ring_m`, nebo do
  `balance.movement.snap_radius_m`);
- `dormant_mob_idle`: spící mob nemá cíl útoku a nejde.

Souhrn ukazuje cesty, objevy, body oživení a podíl spících mobů. Čas ticku (p50, p99) a paměť
vypisuje CLI u každého scénáře; `--max-tick-p99-ms <ms>` z p99 udělá podmínku (kód 1 nad hranicí,
cíl M6.2 je pod 30 ms). Měří se skutečný čas, takže na vytíženém stroji může selhat i správný kód.

## Scénář `invasion` (M5.1)

Běží na skutečném obsahu: zóna invaze `event.ashen_raid` (`content/events.yaml`), seed jako
ostatní scénáře (výchozí 42). V ticku 1 se zaplní zóna moby a objeví se boti: 4 strážci úrovně 3
a 2 runoví mágové úrovně 5 (znají `skill.mending_rune`) na krátké čáře pár metrů za východní
branou, 1 nečinná postava na tržišti (nic nedělá, takže nemá příspěvek) a 1 „odcházející“ strážce.
V ticku 10 přijde systémový příkaz `events.start {eventId: 'event.ashen_raid'}`. Každé 3 ticky:
mrtvý bot pošle `vitals.respawn`, mág vyléčí nejzraněnějšího bojovníka pod 60 % HP runou
uzdravení (je-li připravená), bot bez živého cíle zaútočí na nejbližšího živého útočníka do 22 m
(`combat.attack`), jinak se vrátí na své místo. Odcházející strážce odejde (`presence.despawn`),
jakmile začne vlna 2 a má aspoň 80 bodů, a vrátí se (se svým inventářem z falešné DB) 3 s po
úspěchu, tedy dávno v `reward.hold_s`. Změny inventáře potvrzuje `autoCommitInventory`.

Výchozí `--ticks` je u tohoto scénáře 12 000 (horní mez); běh skončí dřív, jakmile invaze skončí
(`ended`), všechny naplánované odměny jsou doručené nebo propadlé a odcházející strážce je zpět.
Na konci se kontroluje přijetí: výsledek `success`, odměnění = oprávnění přispěvatelé podle
`contributionsOf` v okamžiku úspěchu (včetně odcházejícího), nikdo dvakrát, nic nepropadlo,
nečinná postava nic nedostala a nemá řádky `event_reward` v účetní knize, každý odměněný má
právě jednu skupinu řádků `event_reward` s penězi `reward.currency`. Souhrn:
`invasion: success waves 3/3 contributors 7 rewarded 7 held 1 forfeited 0 duration 115.3s`.

Invarianty událostí běží ve všech scénářích (bez invaze nic nekontrolují): `event_mobs_bounded`
(živých útočníků je nejvýš `max_alive` běhu, patří aktuálnímu běhu, nemají spawn slot) a
`event_rewards_once` (každé `events.reward_delivered` / `reward_forfeited` má plán z
`events.rewards_planned` a skončí nejvýš jednou). `mob_count_bounded` od M5.1 počítá jen moby
spawn slotů (útočníci invaze mají `Mob.slot` -1).

## Scénář `skills` (M7)

Stejné jako `combat` (každý druhý chodec bojuje s nejbližším mobem), ale bojovníci dostávají
střídavě třídy, které mají dovednosti (seřazené podle id: runový mág, strážce). Každých 300 ms
bojovník, který žije a nesesílá, vezme první známou dovednost v pořadí třídy, která je mimo
cooldown i GCD (`isSkillReady`), na kterou má manu a kterou jde použít: na sebe (`self`/`ally`),
nebo na cíl auto-útoku či nejbližšího živého moba v dosahu `range_m + range_tolerance_m`. Během
sesílání bojovník neútočí ani nejde k mobovi (to by sesílání přerušilo). Souhrn vypíše počty podle
tříd, použití (přijatá, odmítnutá podle důvodu), provedení podle dovednosti (hráči a moby),
sesílání (dokončená, přerušená podle důvodu), zásahy, léčení, provokace, efekty a nově naučené
dovednosti. Běh skončí kódem 1, když bojovníci poslali nějaké `skills.use`, ale simulace nepřijala
ani jedno.

## Scénář `steer` (M4.6)

Chodci se objeví jako ve `walkers` (chodec 0 na spawnu zóny, ostatní na náhodných místech spojených
se spawnem) a řídí se jen příkazem simulace `movement.steer`:

- náhodný úhel drží 5–30 kroků klienta, potom s pravděpodobností 0,3 stojí (`angle: null`) 0–10
  kroků, jinak hned nový úhel;
- dokud drží směr, posílají heartbeat každých 200 ms; každý dvacátý záměr heartbeaty 8 kroků
  vynechá, takže ho server po `balance.movement.steer_timeout_s` (0,6 s) ukončí (`expired`) a klient
  pošle nový záměr jako aplikace;
- každý sudý chodec běží (první záměr nese `run`, server zařadí `locomotion.set_run`);
- zabitý chodec (agresivní moby) pustí klávesy, po pauze pošle `vitals.respawn` a pokračuje.

**Měření odchylky (desync).** Každý chodec má deterministický model klienta v čase událostí:
snímky po 16 ms od vlastní fáze, rozhodování na vlastní mřížce kroků, `SteerPredictor` ze
`@ronnage/shared` (stejný kód jako prohlížeč) a stejná kolizní mřížka, jakou dostává klient
z build modulu. Zprávy jedou každým směrem 75 ms + 0–20 ms (vlastní PRNG, pořadí se zachová);
zpráva, která dorazí v intervalu ((n−1)·tick, n·tick], se zpracuje v ticku n. Po každém ticku model
serveru pošle `steer_ack` podle pravidel M4.6 §8.2 (přepsaných zde ze `steerStateOf`) a při změně
`run_state`. Klient každé potvrzení smíří (`reconcile`) a sbírá `error` (vzdálenost serverové
pozice od své předpovědi po stejném kroku). Souhrn vypíše počet, p50, p95, p99, maximum a podíl
nenulových odchylek; běh skončí kódem 1, když nic nešlo porovnat nebo p95 dosáhne
`--max-desync-m` (výchozí 0,5 m).

Nenulové odchylky vznikají jen na přechodu mezi záměry (zpráva dorazí těsně před tickem nebo po
něm, takže server použije předchozí záměr o krok déle či kratší dobu než klient) a při změně
bojové prodlevy běhu; jsou velké přesně jeden krok (0,5 m chůze, 0,7 m běh) a klient je plynule
dorovná. Viz ADR 0022 bod 5.

## Volby

| Volba                    | Význam                                                                                                                              |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `--ticks <n>`            | počet ticků (výchozí 1000)                                                                                                          |
| `--seed <n>`             | seed (výchozí 42)                                                                                                                   |
| `--tick-ms <n>`          | délka ticku v ms (výchozí 100)                                                                                                      |
| `--hz <n>`               | frekvence ticků jako `TICK_RATE_HZ` serveru (místo `--tick-ms`)                                                                     |
| `--bundle <cesta>`       | content bundle (výchozí `content/dist/content.bundle.json`)                                                                         |
| `--scenario <s>`         | `idle`, `walkers`, `combat`, `steer`, `loot`, `skills`, `invasion`, `world`, `shop`, `quests`, `chest`, `chain` (výchozí `walkers`) |
| `--walkers <n>`          | počet chodců 0–10 000 (výchozí 50, `world` 300)                                                                                     |
| `--max-desync-m <m>`     | scénář `steer`: hranice p95 odchylky predikce v metrech (výchozí 0,5)                                                               |
| `--max-tick-p99-ms <ms>` | kterýkoli scénář: kód 1, když je p99 času ticku nad hranicí (výchozí: jen vypíše)                                                   |

Kód 0 = bez porušení, 1 = porušený invariant, chyba simulace, neúspěšný spawn, `spawn.populate`,
méně než polovina přijatých pohybů (u `steer` nových záměrů), (u `steer`) odchylka nad hranicí
nebo (u `skills`) žádné přijaté použití dovednosti nebo p99 ticku nad `--max-tick-p99-ms`,
2 = chybný vstup.

Test `src/new-class.test.ts` (M7 §7.3) ověřuje přijetí „nová třída jen přes YAML“: zkopíruje
`content/` do dočasné složky, přidá třídu a dvě dovednosti z `fixtures/new-class/`, projde
content-build, katalog dovedností klienta a skutečnou simulaci (`skills.use` → `skills.hit`
a `effects.applied`).
