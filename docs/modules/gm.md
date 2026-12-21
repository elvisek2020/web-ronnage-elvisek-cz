# Modul `gm`

Kód: `packages/sim/src/modules/gm/`. Rozhodnutí: [ADR 0024](../adr/0024-roles-moderation.md),
specifikace: [M4.7 §7](../milestones/M4.7.md).

## Účel

Světové účinky příkazů správce hry (GM). Role, audit, umlčení a odpojení řeší server
(`apps/server/src/rooms/zone-social.ts`, [chat](chat.md)), protože pracují s daty účtu
v databázi a stav světa nemění. Do simulace jde jen to, co svět mění: přesun hráčské postavy
(`teleport_to` = správce k postavě, `summon` = postava ke správci). Modul nemá komponenty ani
systémy, jen jeden systémový příkaz; `sim:run` ho nijak nezatěžuje.

## Závislosti

- `dependsOn`: `['spatial', 'movement', 'presence']` – `Position`, `InZone`, `isInsideZone`,
  `navGridFor`, `nearestWalkable` (spatial), `stopMoving`, `stopSteering` (movement), komponenta `Player`
  (presence); vše přes jejich `index.ts`. Výsledné pořadí modulů: `spatial, movement, presence,
aoi, gm, vitals, combat, locomotion, spawn, ai, progression`.
- Obsah (`contentSchemas`): `zones` (velikost zóny, mapa) a `balance.movement`
  (`snap_radius_m`).

## Veřejné rozhraní (`index.ts`)

| Export                       | Popis                                      |
| ---------------------------- | ------------------------------------------ |
| `gmModule`                   | Definice modulu pro `modules/registry.ts`. |
| `GM_COMMANDS`, `GM_ERRORS`   | Typ příkazu `gm.teleport` a kódy `reason`. |
| `TeleportPayload`, `GmError` | Typy.                                      |

## Příkazy

| Typ příkazu   | Payload                                       | Zdroj                                                         | Chyby (`reason`), v pořadí kontrol                        |
| ------------- | --------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------- |
| `gm.teleport` | `{ entity: int ≥ 1, x: konečné, z: konečné }` | jen server (actor `null`) po kontrole role a zápisu do auditu | `forbidden` → `invalid_payload` → `not_found` → `blocked` |

- `forbidden`: příkaz má `actor` (klientská zpráva se na `gm.teleport` nikdy nepřevádí; i kdyby,
  simulace ho odmítne).
- `invalid_payload`: payload neprojde přísným Zod schématem (chybějící nebo navíc klíče, NaN,
  nekonečno, necelé nebo nekladné `entity`).
- `not_found`: entita neexistuje, není hráčská postava (`presence.player`; moby se nepřesouvají)
  nebo nemá `Position` / `InZone` se známou zónou.
- `blocked`: cíl leží mimo obdélník zóny nebo v okruhu `balance.movement.snap_radius_m` není
  průchozí buňka.
- Jinak: `stopMoving` (jdoucí postava dostane `movement.stopped` s důvodem `halted`)
  a `stopSteering(…, 'superseded')` (M4.6: řízení klávesami skončí událostí
  `movement.steer_ended`, `Steer` zůstane se stejným `seq` a `active: false`, takže heartbeaty
  starého záměru postavu znovu nerozejdou; vlastník dostane `steer_ack {active: false, ended:
'superseded'}` a klient drženou klávesu ignoruje, dokud se klávesy nezmění). Ne
  `resetSteering`: ten `Steer` odebere a starý `seq` by pak založil nový záměr. Pak
  `Position = {x, z, heading}` v přichyceném bodě (`nearestWalkable`; průchozí cíl zůstává
  přesně), směr pohledu se nemění. Mrtvou postavu lze přesunout (zůstane mrtvá). Cíl boje,
  záměr běhu ani životy se nemění; server před zařazením příkazu sám zruší bojový záměr
  přesouvané postavy (`combat.target {null}`).

## Události

| Událost         | Payload                     | Kdy                                                                                                                       |
| --------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `gm.teleported` | `{ entity, x, z, heading }` | Po úspěšném přesunu, vždy až po `movement.stopped` téhož ticku. AOI a projekce stavu nový bod převezmou ve stejném ticku. |

## Server

`ZoneSocial` (GM příkazy `teleport_to` a `summon`) po auditu zařadí `gm.teleport` s cílem =
aktuální pozice druhé postavy a příkaz si podrží. Po `sim.step()` mu room předá `TickReport`;
podle výsledku příkazu pošle správci `gm_result ok` nebo `teleport_failed` (a do `gm_audit`
připíše druhý řádek `teleport_failed`, `applied: false`). Přivolaná postava dostane
`system_msg system.teleported`. Klient skok vyřeší jako respawn (posun nad hranicí přichycení).

## Testy

`gm.test.ts` (seed 42, testovací zóna 100 × 100 m se zdí 10 × 10 m): přesun se zachovaným
směrem, `forbidden` s aktérem, neplatné payloady, neznámá entita a mob (`not_found`), hráč
v neznámé zóně, cíl mimo zónu a uprostřed zdi (`blocked`), přichycení cíle těsně ve zdi,
zastavení jdoucí postavy (`movement.stopped` před `gm.teleported`), ukončení řízení klávesami
(`superseded`, heartbeaty se starým `seq` postavou nehnou, nový `seq` řídí znovu), AOI v témže ticku,
determinismus.
