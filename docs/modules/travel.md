# Modul `travel`

Kód: `packages/sim/src/modules/travel/`. Rozhodnutí: [ADR 0040](../adr/0040-waystones-discovery.md),
specifikace: [M6.2 §6.3–§6.5](../milestones/M6.2.md), bible světa [§5–§6](../world/greenhollow-world.md).

## Účel

Rychlé cestování mezi objevenými cestovními kameny (sesílání, přerušení, cooldown, přistání
v kruhu kolem cílového kamene), přesun správce (M4.17) a volba bodu oživení po smrti. Entitami hýbe jen přes aditivní
veřejné `movement.teleport`, objevy čte přes dotazy modulu `discovery`. Modul `gm` se nemění
(slučování s M4.10). Neřeší placení (`waystone_fee_gold` musí být 0), svitek návratu ani přechody
mezi zónami (M6.3).

## Závislosti

- `dependsOn`: `['spatial', 'presence', 'movement', 'vitals', 'combat', 'rest', 'skills',
'discovery', 'party']` – `Position`, `InZone`, `navGridFor`, `isWalkable`, `isInsideZone` (spatial),
  `Player` (presence), `stopMoving`, `stopSteering`, `teleport` (movement), `Dead`, `Health`,
  `isInCombat` (vitals), `stopAutoAttack` (combat), `isSitting` (rest), `cancelCast` (skills),
  `discoveriesOf`, `hasDiscoveredWaystone` (discovery). Poslouchá i události `effects.applied`
  a `gm.teleported` (bez závislosti: bez modulu prostě nepřijdou).
- Obsah (`contentSchemas`): `zones` (`waystones`, `respawn_points`), `balance.world` (nepovinné,
  bez něj `travel.start` odmítá `disabled`) a `balance.regen` (`isInCombat`).

## Veřejné rozhraní (`index.ts`)

| Export                                                                 | Popis                                                                                                                                                                               |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `travelModule`                                                         | Definice modulu pro `modules/registry.ts`.                                                                                                                                          |
| `TravelChannel`, `TravelCooldown`, `LastDeath`                         | Komponenty (mimo modul jen ke čtení).                                                                                                                                               |
| `travelStateOf(world, entity, nowMs)`                                  | `{ to, castMs, remainingMs, cooldownMs }` (nuly bez sesílání a cooldownu). Server z něj staví `travel_state`.                                                                       |
| `isTravelling(world, entity)`                                          | `true` během sesílání.                                                                                                                                                              |
| `TRAVEL_JUMP_ERRORS`                                                   | (M4.17) kódy `reason` příkazu `travel.jump` v pořadí kontrol.                                                                                                                       |
| `registerPortalGate(world, gate)`, `isPortalOpen(ctx, entity, portal)` | (R2.4) smí postava portálem s `requires`? Odpovídá modul `quests`, který se sám přihlásí; dokud se nikdo nepřihlásí, je takový portál zavřený ([ADR 0091](../adr/0091-portals.md)). |
| `TRAVEL_COMMANDS`, `TRAVEL_ERRORS`, `SIM_TRAVEL_END_REASONS`           | Typy příkazů, kódy `reason` v pořadí kontrol a důvody konce (shodné s protokolem).                                                                                                  |

## Komponenty

| Komponenta (`defineComponent`) | Pole                          | Popis                                                                              |
| ------------------------------ | ----------------------------- | ---------------------------------------------------------------------------------- |
| `travel.channel`               | `from, to, startedMs, endsMs` | Běžící sesílání skoku z kamene `from` na `to`.                                     |
| `travel.cooldown`              | `untilMs`                     | Cooldown po dokončeném skoku. Neukládá se: nové přihlášení ho zruší (ADR 0040 §6). |
| `travel.last_death`            | `x, z`                        | Kde postava naposledy zemřela (z `vitals.died`), pro volbu bodu oživení.           |

## Příkazy

| Typ příkazu     | Payload          | Zdroj (C→S)                               | Chyby (`reason`), v pořadí kontrol |
| --------------- | ---------------- | ----------------------------------------- | ---------------------------------- |
| `travel.start`  | `{ to }`         | `waystone_travel {to, seq?}` (1/s, M6.2)  | viz níže                           |
| `travel.portal` | `{ portalId }`   | `portal_use {portalId, seq?}` (1/s, R2.4) | viz níže                           |
| `travel.meet`   | `{ member }`     | `party_meet {member}` (1/s, D1b)          | viz níže                           |
| `travel.cancel` | `{ entity }`     | jen server (actor `null`)                 | `forbidden`, `invalid_payload`     |
| `travel.jump`   | `{ entity, to }` | jen server (actor `null`), M4.17          | `TRAVEL_JUMP_ERRORS`, viz níže     |

`travel.start` (pořadí = `TRAVEL_ERRORS`): `invalid_actor` (bez actora, ne hráč s `Health`,
`Position`, `InZone` známé zóny) → `invalid_payload` (není přesně `{to: snake_case ≤ 32}`; `seq`
si nechává server) → `disabled` (chybí `balance.world`) → `unknown` (kámen v zóně není) → `dead` →
`sitting` (nejdřív vstaň, soulad s M4.9) → `busy` (už sesílá) → `in_combat` (`isInCombat`) →
`cooldown` → `not_at_waystone` (žádný objevený kámen do `waystone_use_radius_m`; nejbližší vyhrává,
shoda podle pořadí obsahu) → `not_discovered` (cíl postava nezná) → `same` (cíl je kámen, u kterého
stojí). Přijetí: přeruší běžící sesílání dovednosti (`moved`), zastaví auto-útok (`command`),
cestu (`halted`) a řízení klávesami (`superseded`) a teprve potom přidá `TravelChannel {startedMs:
now, endsMs: now + waystone_channel_s × 1000}` (vlastní zastavení tedy sesílání nepřeruší) a vydá
`travel.started`. Sesílání 0 s doběhne v systému téhož ticku.

`travel.portal` (R2.4, [ADR 0091](../adr/0091-portals.md)): totéž sesílání, ale portálem zóny (`zone.portals`). Kontroly: `invalid_actor` → `invalid_payload` → `unknown` →
`dead` → `sitting` → `busy` → `in_combat` → `not_at_portal` (dál než `use_radius_m`) → `locked` (`isPortalOpen`; bot serveru vždy). Trvá `channel_s`, skončí přesně na `arrive`
(`teleport` s důvodem `jump`) a žádné nabíjení nezačne ani nečte. `TravelChannel`, `travel.started`, `travel.ended` i `travelStateOf` nesou `portal: true` a v `to` id portálu.
Funguje i bez `balance.world`.

`travel.meet` (D1b „Sejít se“, `meet.ts`, [D1 §4.5](../milestones/D1.md)): totéž sesílání odkudkoli, trvá `balance.party.meet.channel_s` a skončí na kruhu u **vlastního známého** kamene nejbližšího místu, kde kamarád stojí na začátku (z kamene na skále se počítá i cesta dolů, `metresFromStone`: kdo stojí pod útesem hradu, k tomu je blíž Sedlo). Odmítnutí jdou jen přes
`party.rejected` v pořadí `invalid` → `unavailable` → `no_member` → `away` → `dead` → `sitting` → `busy` → `in_combat` → `near` (do `meet.near_m`) → `cooldown {seconds}` → `no_closer` (žádný známý kámen, nebo by byl od kamaráda dál než postava sama). Přeruší ho totéž co kámen a pak nestojí nic.
Má vlastní hodiny `cooldown_s` podle postavy (nový vstup je nezruší); nabíjení kamenů nečte ani nenastavuje. `TravelChannel`, `travel.started`, `travel.ended` i `travelStateOf` nesou `meet: true`, `from` i `to` je ten kámen.

`travel.cancel` (převzetí postavy, začátek combat-logout lingeru, drain údržby): ukončí běžící
sesílání s důvodem `cancelled`, bez sesílání nic nedělá (ok).

`travel.jump` (M4.17, [ADR 0062](../adr/0062-staff-travel.md), `gm_command travel` správce): `forbidden` (má actora) →
`invalid_payload` → `not_found` (ne hráčská postava ve známé zóně) → `disabled` → `unknown` → `dead` → `blocked` (u kamene není
kam). Nečte objevy, boj ani nabíjení a žádné nenastaví. Ukončí vlastní sesílání cesty (`cancelled`), dovednosti (`moved`),
auto-útok (`command`) a sezení (`standUp`, `action`) a přistane přes `movement.teleport(…, 'jump')` na stejném kruhu jako běžná
cesta (společná `landingAt`). Rozdělaný rozhovor, cestu ke kořisti a práci s předmětem úkolu ukončí událost `movement.teleported`.
Neobjevený kámen pak najde běžný sken modulu `discovery`.

## Události

| Událost (`SimEvents`)  | Payload                                            | Kdo ji emituje                     | Kdo poslouchá                                   |
| ---------------------- | -------------------------------------------------- | ---------------------------------- | ----------------------------------------------- |
| `travel.started`       | `{ entity, from, to, castMs, endsAtMs, portal? }`  | `travel.start`, `travel.portal`    | server (`travel_state`)                         |
| `travel.ended`         | `{ entity, to, reason, cooldownUntilMs, portal? }` | systém `travel.channel`, přerušení | server (`travel_state` s `reason`), metriky     |
| `travel.respawn_point` | `{ entity, pointId, x, z }`                        | handler `vitals.respawned`         | server (metrika `ronnage_respawn_points_total`) |

Přerušení (synchronně ve stejném ticku, jen u entity se `TravelChannel`, bez cooldownu):

- vlastní `movement.started`, `movement.steer_intent`, `movement.stop_requested` → `moved`;
- vlastní `combat.auto_attack_started`, `skills.cast_started`, `skills.used` → `action`;
- `vitals.damaged` na ni, švih na ni (`combat.attack_resolved` s `dst` = ona, i minutí), dovednost
  na ni (`skills.hit` s `dst` = ona, i minutí) a nepřátelský `debuff`/`dot` od jiné entity
  (`effects.applied`) → `attacked` (poslední dva doplňuje M6.2 shodně s modulem `rest`);
- `vitals.died` → `died`; `rest.sit_changed {sitting: true}` → `sat` (sednutí se neodmítá, sesílání
  ukončí); `gm.teleported` a `travel.cancel` → `cancelled`.

## Systémy

| Systém           | Fáze     | Pořadí | Co dělá                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------- | -------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `travel.channel` | `update` | 50     | Každé sesílání s `endsMs <= now` (vzestupně podle entity) doběhne: místo přistání = první bod v kruhu `waystone_arrival_ring_m` kolem cílového kamene, který leží v zóně na průchozí buňce. Prohledávají se poloměry `min → max` po 0,5 m (vnější smyčka) a na každém 16 úhlů od `(entity × 0,618034) mod 1` otáčky (vnitřní smyčka, konvence `heading`: 0 = +z), žádný Rng. Bez volného bodu střed kamene (`teleport` přichytí). Komponenta sesílání zmizí před `movement.teleport(…, 'travel')`, pak `TravelCooldown {untilMs: now + waystone_cooldown_s × 1000}` a `travel.ended {arrived}`. Selže-li i teleport nebo zmizel kámen či `balance.world`, sesílání skončí `cancelled` bez cooldownu. |

## Body oživení

`vitals.died` uloží `LastDeath {x, z}`. `vitals.respawned` (vitals už postavu postavil na spawn
zóny) vybere ze `zone.respawn_points` bod nejbližší k `LastDeath` (eukleidovsky, shoda podle pořadí
obsahu) mezi těmi, jejichž `waystone` postava zná (`hasDiscoveredWaystone`, výchozí kámen vždy),
zavolá `movement.teleport(…, 'respawn')`, smaže `LastDeath` a vydá `travel.respawn_point`. Bez bodů
oživení nebo bez `LastDeath` zůstává spawn zóny (chování M3). Postava uložená mrtvá se po přihlášení
objeví na spawnu zóny (presence, beze změny).

## Data a balanc

- Kameny a body oživení: `content/zones/greenhollow.yaml` (`waystones`, `respawn_points`), schéma
  `packages/content-schema/src/world.ts`.
- Čísla: `balance.world` (`waystone_use_radius_m` 5, `waystone_channel_s` 4, `waystone_cooldown_s`
  60, `waystone_arrival_ring_m {min: 2, max: 4}`, `waystone_fee_gold` 0).
- Texty: `error.travel_*`, `ui.travel.*` v `content/i18n/cs.yaml`.

## Testy

- `travel/travel.test.ts` na světové testovací zóně (`createWorldTestSimulation`, seed 42): pořadí
  všech odmítnutí, sesílání a přistání v kruhu se cooldownem, návrat po cooldownu, sesílání 0 s,
  kruh se zablokovanou polovinou (průchozí buňka, deterministicky pro entitu), všechna přerušení
  (pohyb, řízení, stop, sednutí, cancel, GM teleport, zásah, smrt, vlastní útok), body oživení
  (nejbližší objevený, neobjevený nikdy, bez bodů spawn zóny), `travel.jump` (pořadí odmítnutí, neobjevený kámen z boje,
  bez nabíjení, konec sesílání, chůze a sezení). Server: `zone-room-staff-travel.test.ts`.
- Portály (R2.4): `travel.test.ts` („portals“: pořadí kontrol, tam a zpátky bez nabíjení, přerušení, bot), brána s úkolem v `encounters/encounters.test.ts`, server
  záznam `server-summit`. Metrika `ronnage_portal_trips_total{portal,result}`.
- sim-runner scénář `world`: invariant `travel_consistent` (sesílá jen živá stojící postava,
  přistání na průchozí buňce v kruhu nebo do `snap_radius_m` od kamene).
