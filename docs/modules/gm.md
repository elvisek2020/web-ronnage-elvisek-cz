# Modul `gm`

Kód: `packages/sim/src/modules/gm/`. Rozhodnutí: [ADR 0024](../adr/0024-roles-moderation.md),
specifikace: [M4.7 §7](../milestones/M4.7.md).

## Účel

Světové účinky příkazů správce hry (GM). Role, audit, umlčení a odpojení řeší server
(`apps/server/src/rooms/zone-social.ts`, [chat](chat.md)), protože pracují s daty účtu
v databázi a stav světa nemění. Do simulace jde jen to, co svět mění: přesun hráčské postavy
(`teleport_to` = správce k postavě, `summon` = postava ke správci) a od M4.15 super režim vlastní
postavy správce. Modul nemá systémy, jen dva systémové příkazy a komponentu `gm.super`.

## Závislosti

- `dependsOn`: `['spatial', 'movement', 'presence', 'vitals']` (M4.15: `vitals`) – `Position`, `InZone`, `isInsideZone`,
  `navGridFor`, `nearestWalkable` (spatial), `stopMoving`, `stopSteering` (movement), komponenta `Player`
  (presence); vše přes jejich `index.ts`. Výsledné pořadí modulů: `spatial, movement, presence,
aoi, vitals, combat, effects, gm, spawn, progression, …`.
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

### `gm.super` (M4.15)

Payload `{ entity, speedFactor: 0,1–6, health, oneHit }` = **celý** stav super režimu (`speedFactor` 1 =
vypnuto), actor vždy `null`; chyby `forbidden` → `invalid_payload` → `not_found` (jen hráčská postava).
Rychlost je zdroj `gm` v `movement.setSpeedFactor` (rozběhnutá cesta se přečasuje), zdraví
`vitals.setEndless`, jedna rána `vitals.setOneHit`. Stav drží komponenta `gm.super` (dotaz
`superModeOf`, vše vypnuté = `SUPER_MODE_OFF` bez komponenty); při změně `gm.super_changed`, beze změny
`ok` bez události. Mrtvou postavu neoživí, po oživení režim platí dál. Zmizí s entitou.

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

## Menu správce (M4.10, jen server)

Specifikace: [M4.10 §7.4](../milestones/M4.10.md), rozhodnutí:
[ADR 0037](../adr/0037-admin-menu.md). Panel „Správa hry“ v klientovi (Esc menu a `F10`, jen pro
role `gm`/`admin` podle `chat_status`) posílá výhradně existující nebo nové varianty
`gm_command`; simulace se nemění (žádný nový příkaz `gm.*`). Nové příkazy (`admin.ts`
v `@ronnage/protocol`, na konci seznamů):

| `cmd`                                  | Kdo       | Odpověď                                                                                        |
| -------------------------------------- | --------- | ---------------------------------------------------------------------------------------------- |
| `who`                                  | gm, admin | `gm_who {zoneId, total, truncated, players}` těsně před `gm_result ok {count}`                 |
| `maintenance_announce {inS, reason?}`  | jen admin | `ok {minutes}` (`ceil(inS/60)`, ≥ 1), `maintenance_open {at}`, `maintenance_disabled`, `error` |
| `maintenance_cancel`                   | jen admin | `ok`, `no_maintenance`, `maintenance_disabled`, `error`                                        |
| `guests {open?}` (G1)                  | gm, admin | `gm_guests {open, present, max, today, perDay, kept}` před `ok {open}`, [guests.md](guests.md) |
| ostatní (kick, mute, give, event_*, …) | gm, admin | beze změny (M4.7, M5, M5.1)                                                                    |

Tok v serveru (`rooms/zone-social.ts` → `rooms/zone-admin.ts`):

1. `ZoneSocial.onGmCommand` jako u každého GM příkazu znovu přečte roli a ban z DB
   (`staffStatusOf`); hráč dostane `forbidden` **bez řádku auditu**.
2. `who`: audit `ok` (`applied: true`, panel se ptá jen při otevření a „Obnovit“, nikdy
   periodicky), pak `ZoneAdmin.who()`: živé, spawnuté, nelingerující postavy zóny
   (`ZoneSocialHost.members()`), seřazené podle jména (`localeCompare('cs')`, bez ohledu na
   velikost písmen, pak id entity), nejvýš `ADMIN_LIMITS.maxWhoEntries` (200, `truncated`).
   Řádek: `entityId`, `name`, `level` (progrese simulace), `classId`, `areaKey` (`areaAt` nad
   oblastmi zóny → `name_key`, jinak null), `role` a `mutedUntil` (stav spojení jako
   `chat_status`: null, 0 = trvale, jinak epoch ms), `dead` (sim `Dead`).
3. `maintenance_*` s rolí `gm` → audit `admin_only` (`applied: false`) a odpověď. Bez ZoneAdmin,
   repozitáře nebo monitoru → audit + `maintenance_disabled`.
4. Kontrola napřed (`ZoneAdmin.precheck`): nejdřív `monitor.pollNow()` (jedno čtení DB, aby
   okno ohlášené z CLI před chvílí nezůstalo neviděné), pak `monitor.current()`: ohlášení při
   otevřeném okně → `maintenance_open {at}`, zrušení bez okna → `no_maintenance`. Výsledek kontroly
   jde do auditu (**audit před účinkem**); selže-li zápis auditu, nestane se nic (`error`).
5. Účinek přes P1.2 `MaintenanceRepository` (stejná instance, kterou čte monitor;
   `ZoneRoomDeps.maintenanceRepository`, `index.ts`): `announce({shutdownAt: now + inS·1000,
reason, announcedBy: 'gm:<jméno>'})`, resp. `cancel('gm:<jméno>')`. Souběh s CLI
   (`already_open`, resp. `cancel` vrátí null) nebo chyba DB = **druhý řádek auditu** s důvodem
   (`maintenance_open`, `no_maintenance`, `error`) a odpovídající `gm_result`. Úspěch zavolá
   `monitor.pollNow()`, takže `ZoneMaintenance` pošle `server_notice scheduled`/`cancelled` všem
   v zóně do jednoho ticku. Admin příkazy zónu nikdy samy nezavírají (drain v čase T zůstává P1.2).

Mez `inS` je stejná jako u CLI `--in` (`MAINTENANCE_LIMITS` 10 s – 24 h), důvody
`update|fix|database|hardware`. Ban z panelu přibyl v M4.12 (níže). Metriky:
`ronnage_gm_commands_total{cmd, result}` (i `who`, `maintenance_*`).

## Správa hry 2: ban, hledání hráče, hlášení chyb (M4.12, jen server)

Specifikace: [M4.12 §6](../milestones/M4.12.md), rozhodnutí:
[ADR 0045](../adr/0045-admin-tools-ban-bug-inbox.md) (mění „ban jen z CLI“ v ADR 0024 a 0037).
Simulace se ani tady nemění. Nové varianty `gm_command` (`admin-tools.ts` v `@ronnage/protocol`,
na konci seznamů, protokol v10 jen rozšířený), limit `gm_command` 2/s beze změny:

| `cmd`                                            | Kdo       | Odpověď                                                                                                                    |
| ------------------------------------------------ | --------- | -------------------------------------------------------------------------------------------------------------------------- |
| `ban {target, days 1–3650 \| null, reason}`      | gm, admin | `ok {name, days}`, natrvalo `ui.gm.result.banned_permanent {name}`; `not_found`, `self`, `protected`, `error`              |
| `unban {target}`                                 | gm, admin | `ok {name}`; `not_found`, `self`, `protected`, `not_banned {name}`, `error`                                                |
| `player_lookup {target}`                         | gm, admin | `gm_player` těsně před `ok {name}`; `not_found`, `error`                                                                   |
| `bug_reports_list {status, before?, limit 1–50}` | gm, admin | `gm_bug_reports` těsně před `ok {count}` (řádky stránky); `bug_reports_disabled`, `error`                                  |
| `bug_report_show {id}`                           | gm, admin | `gm_bug_report` těsně před `ok {ref}`; `bug_report_not_found`, `bug_reports_disabled`, `error`                             |
| `bug_report_mark {id, status}`                   | gm, admin | `gm_bug_report` (nový stav + počty) těsně před `ok {ref, status}`; `bug_report_not_found`, `bug_reports_disabled`, `error` |

**Cíl sankce** (`ban`, `unban`, `player_lookup` a offline `mute`/`unmute`):
`ModerationRepository.findCharacterAccount(characterNameKey(target), now)` (postava podle klíče
jména + role, ban a umlčení jejího účtu, čteno teď). Přednost má **živá** postava, jinak
naposledy smazaná (M4.11; popisek auditu `Jméno (deleted)`), stejně jako v CLI, takže smazáním
postavy se sankci nikdo nevyhne. Smazané jméno mohl mezitím dostat jiný účet: `gm_player` má pak
`deleted: true`, resp. `otherAccounts` (nejvýš 5 odkazů na další účty s tímto jménem) a nepovinné
pole `account` (prvních 8 znaků id účtu) u `ban`, `unban`, `mute`, `unmute` a `player_lookup`
vybere přesně jeden z nich; postava jiného účtu, která je se stejným jménem ve hře, pak zůstane
nedotčená. Neexistující dvojice jméno + účet = `not_found`. Žádná postava → audit `not_found` (popisek
= napsané jméno) → `not_found {name}`; chyba DB → `error` bez auditu (jako selhané čtení role).
`mute`/`unmute` nejdřív hledají postavu online (dosavadní cesta), teprve pak v DB; `kick`,
`teleport_to`, `summon` a `give` zůstávají jen online.

**Pravidla:** vlastní **účet** (i jeho druhá postava) → `self` pro `ban`, `unban`, `mute`,
`unmute`; role cíle z DB stejná nebo vyšší než role odesílatele → `protected {name}` (gm jen na
hráče, admin na hráče a gm, na admina nikdo). Role odesílatele se čte z DB u každého příkazu
(`staffStatusOf`, zabanovaný správce → `forbidden` + 4008, neaudituje se). Výsledek každé kontroly
jde do `gm_audit` (`applied: false`).

**Ban:** `expiresAt = days === null ? null : now + days · 86 400 000`; jedna transakce
`ModerationRepository.ban` (řádek auditu `ok`, sankce `ban` s `created_by_label gm:<jméno>`,
`account.banned_until` se jen prodlužuje, `PERMANENT_BAN_UNTIL` pro trvalý, zneplatnění všech
relací → refresh `401`). Selže-li, nestane se nic (`error`, ani odpojení). Pak každé živé spojení
účtu v zóně (`membersOfAccount`, i spojení čekající na obnovení) dostane `error 4008` a zavře se
(`ronnage_moderation_kicks_total{reason="ban"}`); obnovení spojení odmítne `onReconnect`.
Spojení, které v tu chvíli teprve vstupuje a svůj moderační profil četlo ještě před banem, odmítne
`onJoin` (nebo dokončení vstupu postavy) taky kódem 4008 (`ZoneSocial.bannedSince`).
Postava v bojovém setrvání (linger) není člen zóny: zmizí po setrvání a znovu se nepřihlásí
(onAuth 4008). Kratší ban delší nezkrátí. **Unban:** bez platného banu → audit `not_banned`, jinak
`ModerationRepository.unban` (audit v transakci).

**Hledání hráče:** audit `ok` (cíl = účet, popisek = jméno) → `listSanctions(účet, 10)` →
`gm_player {name, level, classId, accountRef (8 znaků id), role, online (postava je živý člen
zóny), own (vlastní účet), bannedUntil (null, 0 = natrvalo, jinak epoch ms), mutedUntil,
sanctions (nejvýš 10, nejnovější první, `by`=`gm:<jméno>`|`cli[:<op>]`)}`. Selhání čtení
sankcí po auditu = druhý řádek auditu `error`. Nikdy e-mail, IP ani celé id účtu.

**Schránka hlášení chyb** (`ZoneAdmin` s `reports` = `ZoneRoomDeps.bugReports`, v `index.ts`
stejný Drizzle repozitář jako pro HTTP API a úklid): ZoneSocial drží roli, audit a `gm_result`,
ZoneAdmin čte a převádí. Bez repozitáře → audit `bug_reports_disabled`. `bug_reports_list`:
audit `ok` (params `{status, before?, limit}`) → `BugReportRepository.inbox` (nejnovější první
`created_at DESC, id DESC`, klíčové stránkování za řádkem `before`, neznámý kurzor = prázdná
stránka, LEFT JOIN `character` pro jméno) + `countByStatus` → `gm_bug_reports`. `bug_report_show`:
`findById` (chyba před auditem → `error` bez auditu), neznámé id → audit `bug_report_not_found`
(popisek `bug:<ref>`), jinak audit `ok` (cíl = účet hlášení) → `gm_bug_report`. Otevření stav
nemění. `bug_report_mark`: audit `ok` (params `{id, status}`) → `setStatus` s verzí řádku;
prohraný souběh = nové čtení (zmizelo → druhý audit `bug_report_not_found`, jinak jeden další
pokus, znovu prohraný → druhý audit `error`). Číst i měnit stav smí gm i admin. Převod
(`bugReportSummaryOf`, `bugReportDetailOf`, čisté funkce): `ref` = 8 znaků id, `accountRef`
= 8 znaků id účtu, `preview` = 140 kódových bodů popisu + `…`, pozice a viewport jen celé,
časy v epoch ms, kategorie mimo `BUG_REPORT_CATEGORIES` → null, úroveň, povolání a pohled hráče jen když se vědí.

Žádná nová metrika: `ronnage_gm_commands_total{cmd, result}` dostane nové hodnoty `cmd`.
Bez migrace. Měkké mazání postav z M4.11 řeší `findCharacterAccount` (viz „Cíl sankce“ výše)
a schránka: hlášení smazané postavy si nechá její jméno a nese `characterDeleted: true`.

## Super režim (M4.15)

Zkoušení hry pro gm i admin ([M4.15 §6](../milestones/M4.15.md)): tři nezávislé přepínače **vlastní**
postavy – rychlejší pohyb (`moderation.gm.super_speed_factor` 3, s během 27 m/s, strop násobiče 6),
nekonečné zdraví a mana, zabití moba jednou ranou. Příkaz `gm_command super_mode {speed?, health?,
oneHit?}` (chybějící pole = beze změny), stav `super_state` jen vlastníkovi. Adaptér
`apps/server/src/rooms/zone-super.ts` (`ZoneSuper`):

1. `ZoneSocial` znovu přečte roli a ban z DB (hráč `forbidden` bez auditu); žádný přepínač
   `super_nothing`, postava mimo zónu `super_unavailable`.
2. **Audit napřed:** řádek `super_mode` s výsledným stavem v `params`. Selže-li, `error` a nic se nestane.
   Změny jedné postavy jdou po sobě, dva rychlé příkazy si stav nepřepíšou. Po zápisu se role
   a přítomnost ověří ještě jednou.
3. `gm.super`, po kroku simulace `super_state` (před `steer_ack`) a `gm_result ok` se stavem.

**Vypne se sám** při odchodu (i na začátku bojového setrvání), vyhození, banu, údržbě a při ztrátě role
(příkaz, poll moderace, převzetí spojením účtu bez role). Vypnutí zapíše vlastní řádek auditu
`{…, by: 'left' | 'role_lost'}` (když se nezapíše, jen log). Obnovení spojení včas a převzetí stejným
správcem stav zachovají; `super_state` přijde správci po každém `self`.

**Kořist, XP a statistiky.** Zabití jednou ranou je obyčejné zabití: XP, SP, kořist i příspěvek
v invazi zůstávají, aby šlo zkoušet celou hru. Dohledat je jde podle intervalů v auditu a metriky
`ronnage_super_kills_total`; zapnuté přepínače ukazuje `ronnage_super_mode_active{switch}`. Telemetrii
postavy popisuje [telemetry](telemetry.md).

## Půjčená odpověď (R3)

`gm_command answer {answer: stay | go | null, rank 1–6}` (gm i admin, jen vlastní postava): správce si půjčí odpověď zkoušky i s jejími tlačítky, `null` ji vrátí. Hodnosti 4 až 6 jsou pravidla ([P6](../milestones/P6.md)) a půjčit si je jde, i když jsou hráčům zavřená. Funguje na každé
úrovni, počítá se úroveň starého tlačítka. Adaptér `rooms/zone-lent-answer.ts` patří `ZoneSuper` a drží se stejných pravidel jako super režim: role z DB, **audit napřed**
(řádek `answer`), pak `branches.lend`, `branch_state` a `gm_result`. Postava mimo zónu nebo třída bez odpovědí = `answer_unavailable`. Neukládá se, sama se vrátí
(s auditem `by: left | role_lost`) ve stejných chvílích jako super režim. Co odpověď dělá, je v [branches.md](branches.md).

## Přesun ke kameni (M4.17)

`gm_command travel {zoneId, waystone}` (gm i admin, jen vlastní postava, [ADR 0062](../adr/0062-staff-travel.md)) z atlasu
([client-world-map.md](client-world-map.md)); v chatu ani panelu „Správa hry“ příkaz není. `ZoneSocial.travelCommand`:

1. role a ban z DB jako u každého příkazu (hráč `forbidden` bez auditu);
2. neznámý kámen nebo zóna, kterou room neběží, `travel_unknown`; postava mimo zónu `travel_unavailable`; mrtvá `travel_dead`
   (každé s řádkem auditu, `applied: false`);
3. **audit napřed** (`travel`, `params {zoneId, waystone}`), pak ještě jednou kontrola, že postava žije a je ve hře;
4. `travel.jump` modulu [travel](travel.md) (ne `gm.teleport`), po kroku simulace `gm_result ok {name}` (`name` = klíč jména
   kamene). Odmítne-li ho simulace, přibude druhý řádek s důvodem.

Boj, vzdálenost, nabíjení ani objevení nerozhodují. Metrika `ronnage_gm_commands_total{cmd="travel"}`.

## Všechny postavy na atlasu správce

`gm_command map_watch {on}` (gm i admin, [ADR 0062](../adr/0062-staff-travel.md), dodatek) posílá atlas při otevření a zavření; simulace o něm neví.
`ZoneSocial.mapWatchCommand` a `apps/server/src/rooms/zone-staff-map.ts` (`ZoneStaffMap`):

- role a ban z DB, **jeden řádek auditu za otevření**, teprve pak první `gm_map`. Bez zápisu auditu se nepošle nic. `on: false` řádek nemá
  a platí hned, takže zavření předběhne i otevření, které ještě čeká na databázi;
- dál `gm_map` každé 2 s (`STAFF_MAP_INTERVAL_MS`) jen tomu, kdo se dívá; když se nedívá nikdo, nic se nepočítá;
- před každým odesláním se ověří, že je správce ve hře, na témže spojení a pořád má roli. Kdo ne, vypadne a po obnovení spojení se ptá znovu;
- obsah je z `state.players`: všichni ve světě kromě příjemce, i kdo dobíhá po boji nebo čeká na obnovení spojení, nejvýš 250 (hráči napřed).
  Funguje i bez botů serveru.

Test `zone-staff-map.test.ts`, E2E scénář `admin` (krok 2).

## Uživatelé (U1)

Jen `admin`, `gm` dostane `admin_only` s auditem. Rozhodnutí [ADR 0106](../adr/0106-admin-sees-accounts.md) (proč adresa smí ven právě tady), význam čísel [U1 §4](../milestones/U1.md), protokol `accounts.ts`, záložka [client-admin.md](client-admin.md).

| `cmd`                                                | Odpověď těsně před `gm_result ok`                                                            | Audit (`params`)                        |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------- |
| `accounts_list {kind, order, query?, offset, limit}` | `gm_accounts`: stránka, `total` a počty všech; `ok {count}` = řádky stránky                  | `{kind, order, offset, search: ano/ne}` |
| `account_show {account}`                             | `gm_account`: účet, postavy (i smazané, nejvýš 30), společná truhla                          | cíl = účet, popisek = 8 znaků id        |
| `account_items {account, character?, place}`         | `gm_account_items`: batoh s výbavou, truhla postavy nebo společná (nikdy otevřená = prázdná) | cíl = účet, `{place, character?}`       |

Tok v `ZoneSocial.accountsCommand`: role a ban z DB → `admin_only` → **řádek auditu** → čtení (`AccountsDesk`) → odpověď jen tazateli. Neznámý účet, bot nebo cizí postava = druhý řádek a `account_not_found`, chyba čtení = druhý řádek a `error`.
Čtení může chvíli trvat, proto se role těsně před odesláním porovná ještě jednou s tím, co ví místnost: kdo mezitím přestal být adminem, dostane druhý řádek a `admin_only` nebo `forbidden`, nikdy odpověď.

- **Adresa ani hledaný text nesmí do auditu, logu, metrik ani `gm_result`.** Parametry auditu dělá `accountsAuditParams`, nikdy celý příkaz; chyba databáze jde do logu jen přes `loggableError`. Hlídá to `zone-room-accounts.test.ts`.
- Kdo je ve hře a na jaké je úrovni, říká místnost, všechno ostatní databáze (`ModerationRepository.people`; bez ní, tedy v CLI, `error`).
- Nic se nezamyká a nic nemění. Nová změna účtu patří mezi sankce, ne sem.

## Testy

Server (U1): `zone-room-accounts.test.ts` (role, pořadí auditu a čtení, kdo odpověď dostane, co nikam neunikne, pomalá databáze, role ztracená během čtení), společné případy `accounts-admin-cases.ts` nad pamětí (`accounts-admin.test.ts`) i PostgreSQL
(`accounts-admin.db.test.ts`, navíc shoda `leavesAt` s úklidem a zámky hry), protokol `accounts.test.ts`.

Server (M4.17): `zone-room-staff-travel.test.ts` (gm i admin k neobjevenému kameni a hned zpět, hráč a sesazený správce
`forbidden`, neznámý kámen a cizí zóna, selhání auditu, přerušení běžné cesty, mrtvá postava); E2E scénář `admin`.

Server (M4.12): `zone-room-admin-tools.test.ts` (Colyseus: ban online i offline, 4008 všem
spojením účtu i čekajícímu obnovení, trvalý ban, pravidla rolí a vlastního účtu, `not_banned`,
schéma bez důvodu, selhání transakce, zabanovaný správce, offline umlčení s `chat_status` druhé
postavy, `kick` offline `not_found`, `player_lookup` online/offline/vlastní bez e-mailu,
schránka: stránky, filtry, počty, detail, změny stavu, neznámé id, smazaná postava, chyby čtení),
`zone-admin-inbox.test.ts` (převody, souběh verzí), `zone-room-gm.test.ts`
(`bug_reports_disabled`), sdílené případy repozitářů `moderation-repository-cases.ts`
(`findCharacterAccount`, `ban`, `unban`, `listSanctions`) a `bug-report-cases.ts` (`inbox`,
`findById`) nad pamětí i PostgreSQL, `zone-room-admin-tools.db.test.ts` (ban ze hry zneplatní
relace, refresh odmítnut), protokol `packages/protocol/src/admin-tools.test.ts`.

Server (M4.10): `apps/server/test/zone-admin.test.ts` (řazení a česká kolace, ořez na 200,
minuty, projekce člena, údržba nad paměťovým repozitářem), `zone-room-admin.test.ts` (Colyseus
se skutečným monitorem: `who`, hráč bez auditu, gm `admin_only`, ohlášení a zrušení s oznámeními
a audity, `maintenance_open`, `no_maintenance`, souběh a chyba DB s druhým řádkem auditu, selhání
auditu), `zone-room-gm.test.ts` (`maintenance_disabled` bez repozitáře), protokol
`packages/protocol/src/admin.test.ts`.

Simulace: `gm.test.ts` (seed 42, testovací zóna 100 × 100 m se zdí 10 × 10 m): přesun se zachovaným
směrem, `forbidden` s aktérem, neplatné payloady, neznámá entita a mob (`not_found`), hráč
v neznámé zóně, cíl mimo zónu a uprostřed zdi (`blocked`), přichycení cíle těsně ve zdi,
zastavení jdoucí postavy (`movement.stopped` před `gm.teleported`), ukončení řízení klávesami
(`superseded`, heartbeaty se starým `seq` postavou nehnou, nový `seq` řídí znovu), AOI v témže ticku,
determinismus.

M4.15: `super.test.ts` (příkaz a chyby, shoda rychlosti s `composeSpeedMps` u cest i řízení,
přečasování, plné HP a MP pod útokem, mrtvá postava, zabití úderem i dovedností, hráčů se
netýká, stejná náhodná čísla), server `zone-room-super.test.ts` (role z DB, audit před účinkem i jeho
selhání, pořadí zpráv, rychlé příkazy za sebou, všechny přepínače, odchod, ztráta role příkazem
i pollem, převzetí, obnovení spojení) a `zone-room-admin-tools.db.test.ts` (řádky auditu v PostgreSQL).
