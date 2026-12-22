# ADR 0026: Ohlášená údržba a serverová telemetrie (P1.2)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Navazuje na:** ADR [0006](0006-zone-presence.md) (singleton zóny, ukládání při odchodu),
  [0009](0009-mobs-combat-death.md) (combat-logout linger), [0019](0019-bug-reports.md) (úklid,
  operátorské CLI), [0020](0020-database-backups.md), [0024](0024-roles-moderation.md) (poll
  moderace jako vzor přenosu z CLI do běžícího serveru)
- **Specifikace:** [docs/milestones/P1.2.md](../milestones/P1.2.md)

## Kontext

Druhá část milníku P1 Provoz. Restart serveru (nasazení nové verze, `docker compose up -d`)
dnes hráče bez varování odpojí: Colyseus při SIGTERM zavře spojení kódem 4001 a klient se snaží
připojit znovu, aniž by věděl proč. Postavy se sice uloží (`onLeave` → despawn `shutdown` →
`onDispose` počká na uložení), ale nikdo to neověřuje testem proti databázi a hráč nemá jak
poznat, že jde o plánovanou údržbu.

Druhý chybějící kus je telemetrie: provozovatel nevidí, kolik nováčků projde od registrace
k první úrovni, kde hráči umírají, jak dlouho hrají a kde se ve světě zdržují. PRD chce data jen
ze serveru, nízkou kardinalitu, pseudonymně a s retencí 90 dní.

Omezení: žádný nový veřejný HTTP endpoint pro provoz, žádné nové image, simulace zůstává bez I/O,
hráčské texty jen přes i18n, protokol se v noční verzi zvedá jedním společným bumpem na v9 spolu s M4.8 (ten se vyvíjel jako v8, která se samostatně nevydala; M5 a M7 přidají další změny do téže v9).

## Rozhodnutí

### Ohlášená údržba

1. **Přenos z CLI do serveru přes databázi**, stejně jako poll moderace (ADR 0024): tabulka
   `maintenance_window` (migrace `0008_p1_2_maintenance_telemetry`), nejvýš jedno otevřené okno
   (částečný unikátní index). Operátor spouští `node dist/maintenance.js announce --in 10m
[--reason update|fix|database|hardware]`, `cancel`, `status`, `history` (vývoj:
   `pnpm --filter @ronnage/server maintenance …`). Server okno čte každých
   `MAINTENANCE_POLL_INTERVAL_S` (5 s) přes jeden `MaintenanceMonitor` na proces, který sdílí
   zónová room i `GET /api/meta`. Signál (SIGUSR2) jsme zamítli: nenese čas ani důvod, v kontejneru
   se špatně posílá a nepřežije restart. Interní HTTP endpoint jsme zamítli: další port a další
   povrch k zabezpečení.
2. **Hráč nikdy nevidí volný text operátora.** Oznámení nese jen klíče i18n (`notice.maintenance.*`)
   a čísla; důvod je výčet `MAINTENANCE_REASONS`. Nejde nic podstrčit a vše je česky s plurály.
3. **Nová S→C zpráva `server_notice {kind, i18nKey, params?, shutdownAt?, remainingMs?, reason?}`**
   (protokol v9, Zod schéma v `packages/protocol/src/maintenance.ts`). Room ji posílá všem klientům
   (ne přes AOI) při ohlášení, v T-30/15/10/5/1 min, T-30 s a v posledních 10 s každou sekundu,
   při zrušení a při zavření; nový join ji dostane hned po `welcome`. Klient odpočítává sám od
   okamžiku přijetí podle `remainingMs`, takže nevadí rozjeté hodiny prohlížeče.
4. **V čase T server zavře zónu, nespadne.** Od `shutdownAt` odmítá join novým kódem **4010
   `maintenance`** (`error.maintenance`). Room pošle `closing`, despawnuje každou postavu (i ty
   v combat-logout lingeru a ty, které čekají na reconnect) s důvodem `shutdown`, počká na uložení
   (nejvýš `MAINTENANCE_DRAIN_TIMEOUT_S`, 20 s), pak každému klientovi pošle `error` 4010 a zavře
   spojení (CONSENTED, ne protokolový kód). Zavřená zóna běží dál (moby, úklid), jen nikoho
   nepustí. Join, který prošel `onAuth` těsně před T a jehož websocket dorazí až po zavření, odmítne
   `onJoin` vyhozením `ServerError(4010)`: Colyseus ho pošle jako protokolový rámec ERROR ještě
   během joinu, takže klient dostane 4010 stejně jako z `onAuth`. Zpráva `error` by se v tu chvíli
   zařadila do fronty za nedokončený join a zanikla se zavřeným socketem (klient by krátce ukázal
   „odpojeno“). Stejně se nově odmítá i souběh `resume` (4006).
5. **Konec údržby = nový proces nebo `cancel`.** První start serveru po `shutdownAt` okno dokončí
   (`completed_at`), takže běžný postup je „ohlásit → počkat na T → nasadit novou verzi“. Údržba
   bez nasazení (práce na databázi) končí `maintenance cancel`, které zavřenou zónu zase otevře.
   Start serveru před T okno nechá běžet dál (restart z jiného důvodu plánovanou údržbu neruší).
6. **SIGTERM (docker stop, nasazení bez ohlášení) dělá stejný drain:** `onBeforeShutdown` pošle
   všem `server_notice {kind: 'restarting'}` a `error` 4010, teprve pak Colyseus zavře spojení,
   `onDispose` počká na uložení (stejný limit, pod `stop_grace_period: 30s`). Test proti databázi
   ověřuje, že pozice, HP a úroveň jsou zapsané dřív, než proces skončí.
7. **Klient:** pruh s odpočtem nahoře (minuty, posledních 60 s sekundy, ICU plurály), řádek do
   kanálu Systém v chatu přes veřejné `ChatController.notice` (chat UI se nemění), po zavření
   obrazovka „Probíhá údržba, zkus to za chvíli“ s automatickými pokusy o připojení (4010 je
   přechodný stav, ne konec spojení jako ban). Úvodní obrazovka a seznam postav ukazují plánovanou
   nebo probíhající údržbu z `GET /api/meta` (`maintenance {shutdownAt, remainingMs, reason,
closed}`).

### Telemetrie

8. **Jen serverová strana, odběr událostí ze simulace.** Nový `ZoneTelemetry` v serverovém adaptéru
   (`apps/server/src/rooms/zone-telemetry.ts`) dostává události, které už `ZoneRoom` odebírá
   (`presence.*`, `vitals.died`, `progression.*`); simulace se nemění a o telemetrii neví.
9. **Prometheus jen s ohraničenými štítky:** úrovně podle pásma (`2-5` … `16-20`, horní mez
   z `balance.xp_curve.max_level`), smrti hráčů podle příčiny (`mob|other`), trychtýř nováčků jako
   jeden čítač se štítkem `step` (`account_created`, `email_verified`, `character_created`,
   `first_kill`, `level_2`, `level_5`), histogram délky sezení, počet živých hráčů podle oblasti zóny
   (oblasti z obsahu + `none`). Žádné id účtu, postavy ani jména v metrikách.
10. **Teplotní mapa mimo Prometheus:** pozice živých hráčů se každých
    `TELEMETRY_SAMPLE_INTERVAL_S` (10 s) započítají do buněk 8 × 8 m a hodiny UTC, agregát se každých
    `TELEMETRY_HEAT_FLUSH_INTERVAL_S` (5 min) a při vypnutí přičte do tabulky `telemetry_heat`
    (upsert). Buňka jako štítek by v Prometheu znamenala až 16 384 sérií na zónu. Čtení přes CLI
    `node dist/telemetry.js heat` (ASCII mřížka, CSV, JSON) nebo SQL z README. Úklid
    (`housekeeping.ts`) maže řádky starší než `TELEMETRY_RETENTION_DAYS` (90).
11. **Trychtýř bez stavu v DB:** první zabití = první XP postavy, která přišla s úrovní 1 a 0 XP
    (XP v M4 pochází jen ze zabití a ukládá se); úroveň 2 a 5 = level-up, který mez překročí
    (úroveň nikdy neklesá). Kroky registrace, ověření e-mailu a založení postavy počítají HTTP
    routy. Pád serveru mezi zabitím a uložením může krok započítat dvakrát; pro trend to stačí.
12. **Grafana:** nová sekce „Údržba a telemetrie“ v `ops/grafana/dashboards/ronnage-server.json`
    (stav údržby, oznámení, doba drainu, trychtýř, pásma úrovní, smrti, sezení, hráči podle
    oblastí). Teplotní mapa v Grafaně není (Grafana nemá přístup k databázi a nechceme jí ho dávat).

## Důsledky

- Protokol v9 (společný bump nočního vydání s M4.8, později i M5 a M7): klient v7 dostane 4001 a obnoví stránku. HTTP je jen
  rozšířené (`maintenance` v meta). Migrace `0008_p1_2_maintenance_telemetry` přidává dvě tabulky,
  stávající data se nemění; číslo 0007 patří M5 (při slučování musí deník migrací zůstat seřazený
  0007 → 0008 s rostoucím `when`).
- Provozovatel má jasný postup nasazení s odpočtem a jistotou uložení; nasazení bez ohlášení se
  chová slušně (klient ukáže údržbu a sám se připojí).
- Zavřená zóna drží proces naživu, dokud ho operátor nerestartuje nebo okno nezruší; zapomenuté
  okno lze vždy ukončit `maintenance cancel`.
- Telemetrie je pseudonymní konstrukcí, ne dodatečným čištěním. Teplotní mapa je hrubá (8 m,
  hodiny) a po 90 dnech zmizí.
- Neřešíme: výjimku pro GM při zavřené zóně, plánování údržby na konkrétní čas (`--at`), opakované
  okno, zálohu těsně před údržbou (operátor ji spustí ručně, README), teplotní mapu v Grafaně.
