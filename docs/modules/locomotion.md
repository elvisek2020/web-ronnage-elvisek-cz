# Modul `locomotion`

Kód: `packages/sim/src/modules/locomotion/`. Rozhodnutí: [ADR 0016](../adr/0016-running.md),
specifikace: [M4.5 §6.3](../milestones/M4.5.md).

## Účel

Běh hráčské postavy. Modul drží záměr běhu každého hráče (`set_run`) a bojovou prodlevu a
převádí je na násobič rychlosti modulu `movement` (`setSpeedFactor`): `balance.movement.run_factor`
při běhu, jinak 1. Změna za chůze přečasuje rozběhnutou cestu (bez nového A\*). Neřeší staminu
(záměrně žádná, ADR 0016 §3), běh mobů ani animace (klient pozná běh z rychlosti cesty).

## Závislosti

- `dependsOn`: `['movement', 'presence', 'vitals', 'combat', 'skills']` (M7 přidal `skills`) –
  `setSpeedFactor` (movement), události `presence.player_entered`, `vitals.damaged`,
  `vitals.respawned`, `combat.attack_resolved` a (M7) `skills.hit`; vše jen přes `index.ts` a `EventBus`. Pravidla běhu nejsou přímo
  v `movement`, protože ten nesmí záviset na `vitals` a `combat` (ty závisí na něm).
- Obsah (`contentSchemas`): `balance.movement` (`run_factor`, `run_combat_lockout_s`).

## Veřejné rozhraní (`index.ts`)

| Export                                         | Popis                                                                                                            |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `locomotionModule`                             | Definice modulu pro `modules/registry.ts`.                                                                       |
| `Run`                                          | Komponenta `locomotion.run` (mimo modul jen ke čtení).                                                           |
| `setWadeStep(ctx, entity, mps)`                | P1: voda pod postavou dovolí krok nejvýš `mps` (`null` = nezdržuje). Volá jen `tide`.                            |
| `runStateOf(world, nowMs, entity)`             | `{ run, locked, active }` nebo `null` (entita bez `Run`: moby, neznámá entita). Server z něj posílá `run_state`. |
| `LOCOMOTION_COMMANDS`, `LOCOMOTION_ERRORS`     | Typ příkazu `locomotion.set_run` a kódy `reason`.                                                                |
| `SetRunPayload`, `RunState`, `LocomotionError` | Typy.                                                                                                            |

## Komponenty

| Komponenta (`defineComponent`) | Pole                                                          | Popis                                                                                                                                                                                                                                                                                 |
| ------------------------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `locomotion.run`               | `intent: boolean`, `lockedUntilMs: number`, `active: boolean` | Přidá se při `presence.player_entered` (`{false, 0, false}`). `intent` = záměr hráče (neukládá se do DB, klient ho po `self` pošle znovu). `lockedUntilMs` = simulovaný čas konce bojové prodlevy, 0 = nezamčeno. `active` = naposledy použité `intent && !locked && run_factor > 1`. |

## Příkazy

| Typ příkazu          | Payload            | Zdroj (C→S)                                                            | Chyby (`reason`), v pořadí kontrol  |
| -------------------- | ------------------ | ---------------------------------------------------------------------- | ----------------------------------- |
| `locomotion.set_run` | `{ run: boolean }` | `set_run {run}` (4/s) a `move_to.run` (server ho pošle před `move_to`) | `invalid_actor` → `invalid_payload` |

- `invalid_actor`: `actor` je `null`, entita neexistuje nebo nemá `Run` (mob).
- `invalid_payload`: payload není `{ run: boolean }` (Zod uvnitř modulu).
- Jinak `intent = run` a `apply` (níže). Idempotentní: stejná hodnota vrátí `ok` bez události.
  Povoleno i mrtvému hráči (žádná cesta k přečasování, záměr platí pro příští cestu).

## Pravidlo `apply` (interní, `apply.ts`)

`applyRun(ctx, entity, before, next)`:

1. Prošlá prodleva se ukládá jako 0: `lockedUntilMs = next.lockedUntilMs > now ? … : 0`,
   `locked = lockedUntilMs > 0`. Díky tomu `lockedUntilMs > 0` vždy znamená „naposledy hlášeno
   jako zamčené“ a odemčení se ohlásí právě jednou, ať si ho všimne systém `locomotion.unlock`,
   respawn nebo `set_run` ve stejném ticku.
2. `active = intent && !locked && run_factor > 1`; liší-li se od `before.active`,
   `setSpeedFactor(ctx, entity, active ? run_factor : 1)` (jdoucí cestu bez `fixedSpeed`
   přečasuje a emituje `movement.retimed`).
   P1: násobič počítá `runFactorOf` z `@ronnage/shared` a bere i `Run.wadeStep` (volitelné pole, jen ve vodě): běh dá ve vodě krok podle úrovně, nikdy míň než chůzi. Vodu smí zavolat jen `setWadeStep`, události kvůli ní nejsou (klient ji zná sám) a
   `active` dál znamená „chce a smí běžet“.
3. Změněný stav se zapíše jako nový objekt `Run`.
4. Změnil-li se `intent` nebo `locked` proti `before`, emituje `locomotion.run_changed
{ entity, run: intent, locked, lockStarted }` (`lockStarted` je true jen při přechodu
   odemčeno → zamčeno; změna záměru během zámku má `locked: true`, ale `lockStarted: false`).

**Zámek** (`lockRun`): jen entity s `Run`; `lockout = run_combat_lockout_s × 1000`; je-li 0,
nic. Jinak `lockedUntilMs = max(lockedUntilMs, now + lockout)` a `apply` (při začátku zámku
násobič klesne na 1 a jde událost s `locked: true`; další údery prodlevu jen prodlužují, bez
události). `locomotion.unlock` zámek zruší dřív, když boj postavy skončil (`isFightOver` z `vitals`,
`regen.fight_over_s` 1,5 s): po zabití posledního soupeře se hned zase běží.

## Odběry (`subscribe`)

| Událost                   | Akce                                                                    |
| ------------------------- | ----------------------------------------------------------------------- |
| `presence.player_entered` | `Run { intent: false, lockedUntilMs: 0, active: false }` (bez události) |
| `combat.attack_resolved`  | zámek `src` i `dst` (každý úder, i minutí; moby bez `Run` se přeskočí)  |
| `vitals.damaged`          | zámek `entity` a `source` (není-li `null`); pokrývá poškození bez úderu |
| `vitals.respawned`        | `lockedUntilMs = 0`, `apply` (záměr zůstává, po respawnu se hned běží)  |

## Události

| Událost (`SimEvents`)    | Payload                                | Kdo ji emituje                                                             | Kdo poslouchá                    |
| ------------------------ | -------------------------------------- | -------------------------------------------------------------------------- | -------------------------------- |
| `locomotion.run_changed` | `{ entity, run, locked, lockStarted }` | `set_run`, zámek, odemčení (systém), respawn – při změně záměru nebo zámku | server (`run_state` vlastníkovi) |

Při vstupu hráče se událost neemituje (server pošle počáteční `run_state` sám).

## Systémy

| Systém              | Fáze         | Pořadí | Co dělá                                                                                                                                                                  |
| ------------------- | ------------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `locomotion.unlock` | `pre_update` | 20     | Každý `Run` s `0 < lockedUntilMs <= now` odemkne (`apply`). Běží po `ai.think` a před `movement.advance`, takže přečasovaná cesta jde novou rychlostí už v tomtéž ticku. |

Zámek z úderu vzniká v `combat.update` (fáze `update`, po `movement.advance`): postava tento tick
ještě doběhne a od dalšího jde.

**Řízení klávesami (M4.6, [ADR 0022](../adr/0022-wasd-steering.md)):** modul se nemění. Záměr
běhu platí i pro WASD: server ze zprávy `steer {…, run}` zařadí nejdřív `locomotion.set_run`
a pak `movement.steer` ve stejném ticku. Systém `movement.steer` čte násobič `SpeedFactor` při
každém kroku (5 m/s → 512 jednotek po 1/1024 m, běh 9 m/s → 922, s testovací balancí 7 m/s → 717),
takže přepnutí běhu, bojový zámek
i odemčení platí od dalšího kroku řízení; `movement.retimed` se u řízení neemituje (žádná cesta).
Testy v `locomotion.test.ts` (`keyboard steering`, testovací `run_factor` 1,4): `set_run` + řízení
dává kroky 717 jednotek,
vypnutí běhu 512 bez `retimed`, zámek po zásahu 512 a po vypršení prodlevy znovu 717.

## Data a balanc

`content/balance.yaml`, sekce `movement`:

| Klíč                   | Hodnota | Význam                                                                                                         |
| ---------------------- | ------- | -------------------------------------------------------------------------------------------------------------- |
| `run_factor`           | 1,8     | rychlost běhu = `player_speed_mps × run_factor` (5 × 1,8 = 9 m/s od M4.8.1, dřív 1,4 = 7 m/s); 1 = běh vypnutý |
| `run_combat_lockout_s` | 4       | po každém úderu nebo zásahu (rozdaném i přijatém) se 4 s nedá běžet; 0 = běh i v boji                          |

Hráčské texty (indikátor „V boji jen chůze“, přepínač běhu) jsou v `content/i18n/cs.yaml`
(blok `ui.run`, klient).

Krok řízení při 9 m/s a 10 Hz je 922/1024 m a kolize ho dělí na 4 podkroky po nejvýš půl buňky,
takže zdi platí přesně (`packages/shared/src/steering.test.ts`). Klient zrychlí klip běhu až na
1,8× (`RUN_CLIP_SCALE_MAX`), aby nohy neklouzaly.

## Testy

`locomotion/locomotion.test.ts` (seed 42, `ManualClock`, skutečné moduly spatial, presence,
movement, vitals, combat, spawn, ai a locomotion, ručně sestavený mob bez mozku). Testovací
balance (`packages/sim/src/testing`) drží `run_factor` 1,4 záměrně, čísla níže (7 m/s, 717) jsou
proto testovací:

- `Run` po vstupu bez události, `runStateOf` `null` u moba a neznámé entity;
- `set_run` zapnutý → `move_to` jde 7 m/s, událost `run_changed`, idempotentní opakování bez
  události a bez přečasování;
- přepnutí za chůze → `movement.retimed` se 7 a pak 5 m/s, stejné `seq`, žádný `movement.started`
  a žádné nové hledání cesty (sekce profileru);
- odmítnutí: mob, neznámá entita, `null` → `invalid_actor`; `{run: 'yes'}`, `{}`, `null` →
  `invalid_payload`;
- `run_factor` 1 rychlost nikdy nemění (záměr se uloží a ohlásí);
- vlastní úder zamkne v ticku úderu (`run_changed {locked: true}`, `lockedUntilMs` = úder + 4 s,
  násobič 1), odchod `move_to` jde 5 m/s, odemčení přesně v ticku `now = lockedUntilMs` s
  `movement.retimed` na 7 m/s a událostí `locked: false`, předtím žádná událost;
- zásah od moba zamkne a přečasuje běžící cestu na chůzi;
- minutí zamyká také (bez `vitals.damaged`);
- `vitals.damaged` se zdrojem zamkne oba, bez zdroje jen oběť;
- opakované údery prodlužují prodlevu od posledního úderu (jedna událost);
- prodleva 0 nikdy nezamkne;
- respawn zruší zámek, `set_run` je povolený i mrtvému, po respawnu se hned běží;
- přepnutí na běh během přiblížení v boji cestu přečasuje (`by: 'combat'` zůstává) a auto-útok
  neruší.

Křížové scénáře v `ai/ai.test.ts`: odemčený běžící hráč uteče rychlému vlkovi, zamčený hráč
jde a mob ho dožene. Invariant `run_lockout` v `tools/sim-runner`: zamčená entita nikdy nejde po
cestě bez `fixedSpeed` rychleji než `player_speed_mps` (+1e-9). Scénář `walkers` nechá běhat
každého druhého chodce (sudé indexy), scénář `combat` i bojovníky.

## M7 (ADR 0031)

- Každé `skills.hit` (i minutí) zamkne běh útočníkovi i cíli stejně jako úder auto-útoku. Tik
  dot zamyká přes `vitals.damaged`, samotné oslabení bez poškození běh nezamyká (zpomalení už
  rychlost snižuje).
- `setSpeedFactor` má od M7 zdroje: `locomotion` volá výchozí zdroj `locomotion` (běh), modul
  `effects` zdroj `effects` (zpomalení, zrychlení). `SpeedFactor` je jejich součin: běh 1,8 ×
  zpomalení 0,5 = 0,9. Konec běhu nebo konec zpomalení přečasuje běžící cestu jen o svou část.
- Pořadí rozlišení: `… progression, skills, ai, locomotion, rest`. Test zámku po zásahu
  dovedností: `skills/skills.test.ts`, skládání se zpomalením: `effects/effects.test.ts`.

## M4.15 (dlouhé cesty, ADR 0048)

`lockRun` (každý zásah i minutí, útočník i cíl) volá před zámkem běhu `movement.endRoute(ctx, entity,
'combat')`: zbytek dlouhé cesty končí, rozdělaný úsek postava dojde. Platí i s `run_combat_lockout_s` 0. Testy: `gm/super.test.ts` (zásah i minutí, nové kliknutí pokračuje).
