# Modul `npc`

Kód: `packages/sim/src/modules/npc/`. Rozhodnutí: ADR 0049 (postavy a dialogy), specifikace:
[M6 §9.1](../milestones/M6.md) (nejdřív „Step 0 result“). Obchod nad rozhovorem řeší modul
[`shop`](shop.md).

## Účel

Rozhovory hráčů s postavami, které stojí v zóně (`zone.npcs`): dojití k postavě, uzly dialogu
s podmínkami, otevření obchodu a všechno, co rozhovor ukončí. NPC **není entita simulace**: je to
statický obsah adresovaný id (`npc.smith_radim`), nemá stav, AOI, životy ani kolizi. Modul neřeší úkoly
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

| Export                                                      | Popis                                                                                                                         |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `npcModule`                                                 | Definice modulu pro `modules/registry.ts`.                                                                                    |
| `NpcSession`, `NpcApproach`                                 | Komponenty (mimo modul jen ke čtení).                                                                                         |
| `npcSessionOf(world, entity)`                               | Běžící rozhovor, jinak `undefined`.                                                                                           |
| `npcAt(zone, npcId)`                                        | Umístění postavy v zóně.                                                                                                      |
| `dialogueViewOf(ctx, entity)`                               | Zobrazený uzel s právě viditelnými volbami (server z něj staví `npc_dialogue`).                                               |
| `tradeStateOf(world, content, entity, npcId)`               | `ok`, `no_session` (bez otevřeného obchodu právě této postavy), `out_of_range` (dál než `leave_range_m`).                     |
| `isTradingWith(…)`                                          | Totéž jako ano/ne.                                                                                                            |
| `registerDialogueFacts(world, provider)`                    | Další zdroj faktů pro podmínky (M6.1 ze svého `subscribe`); běží při každém vyhodnocení po vestavěném, pozdější přebíjí pole. |
| `NPC_COMMANDS`, `NPC_ERRORS`, `SIM_NPC_CLOSE_REASONS`, typy | Kontrakt (zmražený v kroku 0).                                                                                                |

Interní soubory: `helpers.ts` (otevření a zavření rozhovoru, plán cesty), `facts.ts`, `state.ts`
(ve `WeakMap<World, …>`: `met` = id postavy hráče → NPC, se kterými už mluvil; zdroje faktů).

## Komponenty

| Komponenta     | Pole                                   | Popis                                                                                                                                                                                        |
| -------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npc.session`  | `npcId`, `node`, `shop`, `firstVisit?` | Rozhovor, nejvýš jeden. `shop` = hráč zvolil řádek obchodu, smí obchodovat až do konce rozhovoru (i na dalších uzlech). `firstVisit` = první rozhovor s touto postavou, platí do jeho konce. |
| `npc.approach` | `npcId`, `seq`, `retryUntilMs`         | Hráč jde k postavě. `retryUntilMs` není null, dokud hledání cesty nemá kredit (`busy`): plánuje se znovu každý tick, nejdéle 1 s.                                                            |

Nic se neukládá. `met` přežije odchod a návrat do zóny, restart serveru ne.

## Příkazy

| Typ příkazu    | Payload                   | Zdroj (C→S)               | Chyby (`reason`)                       |
| -------------- | ------------------------- | ------------------------- | -------------------------------------- |
| `npc.interact` | `{ npcId, seq? }`         | `npc_interact` (3/s)      | viz níže                               |
| `npc.choose`   | `{ npcId, node, option }` | `npc_choose` (4/s)        | `invalid`                              |
| `npc.close`    | `{}`                      | `npc_close` (2/s)         | jen `invalid` bez hráče, jinak vždy ok |
| `npc.cancel`   | `{ entity }`              | jen server (actor `null`) | `forbidden`, `invalid`                 |

`npc.interact` kontroluje v pořadí: hráč a payload (`invalid`) → postava stojí v zóně hráče
(`not_found`) → `dead` → `travelling` (sesílá cestu kamenem) → `in_combat` → vzdálenost.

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
otevře obchod, `end` rozhovor ukončí.

## Události

| Událost (`SimEvents`) | Payload                           | Kdo ji emituje               | Kdo poslouchá                                                     |
| --------------------- | --------------------------------- | ---------------------------- | ----------------------------------------------------------------- |
| `npc.dialogue`        | `{ entity, npcId, node, first }`  | otevření, `goto`             | server (`npc_dialogue`), `loot` (`first`: konec cesty ke kořisti) |
| `npc.talked`          | `{ entity, npcId }`               | otevření, jednou za rozhovor | M6.1 (úkoly)                                                      |
| `npc.option_chosen`   | `{ entity, npcId, node, option }` | `npc.choose` před účinkem    | M6.1, metriky                                                     |
| `npc.shop_opened`     | `{ entity, npcId, shopId }`       | volba `shop`                 | server (`shop_open`)                                              |
| `npc.closed`          | `{ entity, npcId, reason }`       | konec rozhovoru              | server (`npc_closed`)                                             |
| `npc.approach_failed` | `{ entity, npcId, reason, seq }`  | `npc.approach`               | server (`npc_rejected`)                                           |

**Konec rozhovoru:** `ended` (volba `end`, `npc.close`, rozhovor s jinou postavou), `left` (dál než
`leave_range_m` 6 m, i přesun), `attacked` (zásah, i minutý, nebo nepřátelský efekt; ne v super režimu s nekonečným zdravím), `action` (vlastní
auto-útok, dovednost s `target: enemy`, začátek cesty kamenem), `died`, `cancelled` (server: převzetí,
obnovení spojení, linger, údržba). Smrtelný zásah hlásí `died`. Výbava, lektvar, sezení, dovednost na
sebe ani chat rozhovor neukončí. Odchod ze zóny ho zahodí bez události.

**Konec cesty k postavě** beze zprávy: vlastní jiná cesta, stop, řízení, útok, sesílání, sednutí,
cestování, přesun správcem, smrt. Cesta ke kořisti a k NPC se navzájem nahrazují.

## Systémy

| Systém         | Fáze     | Pořadí | Co dělá                                                                                                                                                                        |
| -------------- | -------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npc.approach` | `update` | 22     | Do `talk_range_m` otevře rozhovor (v boji `in_combat`), při `busy` plánuje znovu, cesta, která skončila dřív, = `npc.approach_failed unreachable`. Po `loot.auto_pickup` (21). |
| `npc.leash`    | `update` | 23     | Dál než `leave_range_m` zavře rozhovor (`left`).                                                                                                                               |

## Data a balanc

- `content/npcs/`, `content/dialogues/`, `content/shops/`, umístění `npcs` v zóně; schémata
  `packages/content-schema/src/npcs.ts`. `balance.npc`: `talk_range_m`, `approach_max_m`,
  `leave_range_m`, `prompt_range_m` (jen klient).
- Podmínky vyhodnocuje čistá funkce `conditionHolds` (`packages/shared/src/dialogue.ts`).
- Doba opakování při `busy` (1 s) je pravidlo protokolu, ne balanc (`APPROACH_RETRY_MS`).

## Testy

- `npc/npc.test.ts` (seed 42, zkušební zóna s obchodníkem a strážkyní): pořadí odmítnutí, každý řádek
  tabulky `planMove` včetně `busy` na 3 ticky a déle než 1 s, příchod, tiché konce cesty, konce rozhovoru,
  opuštění za 6 m, sezení, `first_visit` přes návrat, druhý zdroj faktů, determinismus.
- `npc/npc-contract.test.ts`: dotazy a fakta. Fixture `withTestPeople(content, zoneId)`
  z `@ronnage/sim/testing`, pro testy uvnitř simu `testing/trade-fixture.ts`.
- `pnpm sim:run -- --scenario shop` (invariant `session_in_range`), `pnpm e2e -- shop`.
