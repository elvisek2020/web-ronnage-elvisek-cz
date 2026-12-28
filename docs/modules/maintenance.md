# Ohlášená údržba na serveru (`apps/server`, P1.2)

> Nejde o herní modul simulace (`packages/sim`), ale o serverový adaptér kolem zónové room.
> Simulace se nemění a o údržbě neví. Specifikace: [docs/milestones/P1.2.md](../milestones/P1.2.md)
> (§3, §5.1–§5.2), rozhodnutí: [ADR 0026](../adr/0026-maintenance-telemetry.md), kontrakty:
> [docs/CONTRACTS.md](../CONTRACTS.md). Klientská strana (pruh s odpočtem, obrazovka údržby):
> [client-maintenance.md](client-maintenance.md).

## Účel

Operátor ohlásí údržbu (`maintenance announce --in 10m --reason update`) a hráči dostanou
odpočet. V čase T server zónu zavře: nové joiny odmítá kódem **4010**, každou postavu uloží
(i postavu v combat-logout lingeru a postavu, která čeká na obnovení spojení), pošle závěrečné
oznámení a spojení slušně zavře. Stejně se chová SIGTERM (`docker stop`, nasazení bez ohlášení):
hráči uvidí „server se restartuje“ a postavy se uloží dřív, než proces skončí.

## Soubory

| Oblast           | Soubor (`apps/server/src/`)                                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Kontrakty        | `maintenance/types.ts` (repozitář oken, `MaintenanceMonitor`, `MaintenanceWindowView`)                                               |
| Monitor          | `maintenance/monitor.ts` (`createMaintenanceMonitor`, jeden na proces, sestavuje `index.ts`)                                         |
| Rozvrh oznámení  | `maintenance/schedule.ts` (čisté funkce: `reminderTimes`, `scheduledNotice`, `cancelledNotice`, `closingNotice`, `restartingNotice`) |
| Fáze zóny        | `rooms/zone-maintenance.ts` (`ZoneMaintenance`, stavový automat řízený `tick(Date.now())`)                                           |
| Napojení na room | `rooms/ZoneRoom.ts` (odmítnutí joinu, oznámení po `welcome`, drain, SIGTERM)                                                         |
| Úložiště a CLI   | `persistence/maintenance.ts`, `persistence/memory-maintenance.ts`, `cli/maintenance*.ts` (viz README „Údržba“)                       |

## Přenos z CLI do serveru

CLI zapisuje tabulku `maintenance_window` (nejvýš jedno otevřené okno, částečný unikátní index).
`MaintenanceMonitor` ji čte každých `MAINTENANCE_POLL_INTERVAL_S` (výchozí 5 s, 0 = vypnuto):

- `start()` nejdřív zavolá `completeDue(now)`: otevřené okno, jehož čas už minul, se nastartováním
  nového procesu považuje za dokončené (běžný postup „ohlásit → počkat na T → nasadit“). Pak první
  poll a časovač (`unref`, takže nedrží proces naživu).
- Poll porovná okno s posledním známým (id, čas, důvod). Jen při změně zavolá posluchače, každého
  zvlášť v `try/catch`. Neúspěšný poll se zaloguje, započítá do
  `ronnage_maintenance_polls_total{result="error"}` a ponechá poslední známé okno.
- Polly se nikdy nepřekrývají: `pollNow()` během běžícího pollu počká a spustí ještě jeden; tik
  časovače během běžícího pollu se přeskočí.
- `isClosed(now)` = okno existuje a `now ≥ shutdownAt`; `info(now)` plní `GET /api/meta`
  (`maintenance {shutdownAt, remainingMs, reason, closed}`).

Monitor sdílí room (oznámení, odmítání joinů) i HTTP (`GET /api/meta`).

## Ohlášení a zrušení z menu správce (M4.10)

Kromě CLI může okno ohlásit a zrušit **admin** ve hře (panel „Správa hry“ → Údržba,
`gm_command maintenance_announce {inS, reason?}` / `maintenance_cancel`; gm dostane `admin_only`).
Podrobnosti toku a auditu: [gm.md](gm.md) „Menu správce“, [ADR 0037](../adr/0037-admin-menu.md).

- `index.ts` vytvoří jeden Drizzle `MaintenanceRepository` a předá ho monitoru i room
  (`ZoneRoomDeps.maintenanceRepository`); `rooms/zone-admin.ts` (`ZoneAdmin`) ho volá. Bez něj
  (nebo bez monitoru) odpoví příkazy `maintenance_disabled`.
- Stejná validace jako CLI: `inS` v mezích `MAINTENANCE_LIMITS` (10 s – 24 h, Zod schéma
  v `@ronnage/protocol`), důvody `MAINTENANCE_REASONS`; nejvýš jedno otevřené okno (`already_open`
  → `maintenance_open {at}`).
- `announced_by` / `cancelled_by` = `gm:<jméno postavy>` (vedle `cli[:operátor]` z CLI; sloupce jsou
  volný text, žádná migrace). CLI `status`/`history` je ukazuje beze změny přes `terminalSafe`
  (nahrazuje jen řídicí znaky, česká jména projdou).
- Před kontrolou i po úspěchu room zavolá `monitor.pollNow()`, takže oznámení `scheduled`
  / `cancelled` dorazí do jednoho ticku, ne až po `MAINTENANCE_POLL_INTERVAL_S`. Zónu nikdy
  nezavírá sama: drain v čase T dělá `ZoneMaintenance` jako u okna z CLI.
- Každý pokus je v `gm_audit` (audit před účinkem; souběh s CLI nebo chyba DB = druhý řádek).

## Fáze zóny (`ZoneMaintenance`)

Posluchač monitoru si jen zapamatuje poslední okno, všechny přechody dělá `tick(now)` na konci
každého kroku room (10 Hz). Díky tomu jdou přechody testovat s pevnými časy.

| Fáze        | Co se děje                                                                                                                                                                             | `ronnage_maintenance_state` |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `idle`      | žádné okno; nové okno v budoucnu → oznámení `scheduled` a výpočet připomínek                                                                                                           | 0                           |
| `scheduled` | připomínky v T−30/15/10/5/1 min, T−30 s a každou sekundu posledních 10 s; víc najednou splatných = jedno oznámení; změna okna = nové oznámení a nové připomínky; zrušení = `cancelled` | 1                           |
| `draining`  | od T: oznámení `closing`, joiny 4010, běží drain                                                                                                                                       | 2                           |
| `closed`    | drain doběhl; zóna běží (moby, úklid), jen nikoho nepustí                                                                                                                              | 2                           |

Okno ohlášené pozdě (poll přišel až po T) jde rovnou do `draining`. Zrušení po T (`maintenance
cancel`) vrátí zónu do `idle` (oznámení `cancelled` dostane, kdo je připojený) a joiny jsou zase
povolené. Zrušení během běžícího drainu drain nezastaví (hráči se odpojí a mohou se hned vrátit).

Oznámení nesou jen klíče i18n a čísla (`server_notice {kind, i18nKey, params?, shutdownAt?,
remainingMs?, reason?}`): minuty, dokud zbývá aspoň 60 s (`ceil`), pak sekundy (`max(1, ceil)`).
Každé odeslání zvýší `ronnage_maintenance_notices_total{kind}`. Nový join během odpočtu dostane
oznámení hned po `welcome` (`noticeForJoin`). Obnovené spojení dostane totéž, a když se okno zrušilo v poslední minutě, `cancelled`
(`noticeForReturn`): co server poslal během výpadku, se ztratilo.

## Napojení na zónovou room

1. **Join:** `authenticateZoneJoin` hned po kontrole join options (zastaralý klient tedy dostane
   nejdřív 4001) odmítne join kódem 4010, když monitor hlásí zavřeno nebo room běží drain/je
   zavřená (`maintenanceClosed()`); `ronnage_zone_joins_total{result="maintenance"}`. Join, který
   prošel `onAuth` těsně před zavřením, zavře `onJoin` po `welcome` (`error` 4010 + CONSENTED).
2. **Drain** (`drainForMaintenance`, nikdy nehází): každou postavu despawne s důvodem `shutdown`
   (lingerující postavě vynuluje linger, čekající obnovení spojení odmítne stejně jako
   `kickMember`), počká na další krok simulace (ten spustí `presence.player_left` a uložení
   s triggerem `shutdown`) a na všechny rozběhnuté zápisy (`ZoneRoom.writesSettled`: postavy, úkoly,
   inventář, objevy, historie událostí, lišty, audit super režimu; [host.md](host.md)), dohromady
   nejvýš `MAINTENANCE_DRAIN_TIMEOUT_S` (výchozí 20 s, při překročení `warn`). Teprve potom každému klientovi pošle `error` 4010
   a zavře spojení. Během drainu a v zavřené zóně `onDrop` nepovolí obnovení spojení a `onLeave`
   despawnuje hned (žádný linger). Držení bariéry ukládání uvolňuje běžná cesta `onPlayerLeft`.
   Doba drainu jde do `ronnage_maintenance_drain_duration_ms`.
3. **SIGTERM:** `onBeforeShutdown` pošle každému (kromě klientů už zavřených drainem)
   `server_notice {restarting}` a `error` 4010, pak Colyseus zavře spojení. `onDispose` despawne
   zbylé postavy, vyprázdní inventář, provede poslední krok a počká na tytéž zápisy jako drain,
   dohromady nejvýš `MAINTENANCE_DRAIN_TIMEOUT_S`
   (pod `stop_grace_period: 30s` v compose), pak telemetrie zapíše teplotní mapu (před zavřením
   poolu DB v `index.ts`) a room se odhlásí od monitoru. `gracefullyShutdown` se vrátí až po
   uložení; test `shutdown-save.db.test.ts` to ověřuje proti PostgreSQL.

## Testy

`maintenance-schedule.test.ts` (rozvrh, minuty/sekundy, tvary oznámení),
`maintenance-monitor.test.ts` (falešný repozitář: `completeDue`, detekce změn, izolace
posluchačů, chyba pollu, žádné překrývání, `isClosed`/`info`), `zone-maintenance.test.ts`
(falešný monitor a host, každý přechod tabulky), `zone-room-maintenance.test.ts` (Colyseus,
krátká okna v reálném čase: oznámení po `welcome`, připomínky, `closing` → `error` 4010 → zavření,
uložení před zavřením i pro linger a čekající obnovení, join 4010, zrušení po T),
`zone-room-shutdown.test.ts` (SIGTERM s pomalým ukládáním), `shutdown-save.db.test.ts`
(PostgreSQL, `describe.skipIf(!DATABASE_URL)`), `packages/protocol/src/maintenance.test.ts`;
M4.10: `zone-admin.test.ts` a `zone-room-admin.test.ts` (ohlášení a zrušení z menu správce přes
skutečný monitor nad paměťovým repozitářem).

## Známá omezení

- Výjimka pro GM v zavřené zóně není; plánování na konkrétní čas (`--at`) není.
- Zóna zavřená drainem zůstane zavřená, dokud ji operátor nezruší (`cancel`) nebo nenasadí nový
  proces; zapomenuté okno ukončí vždy `maintenance cancel`.
- Oznámení se posílají s přesností kroku room (100 ms) a pollu (výchozí 5 s): oznámení po
  `announce` dorazí do `MAINTENANCE_POLL_INTERVAL_S`.
