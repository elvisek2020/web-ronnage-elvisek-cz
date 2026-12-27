# Zálohy databáze (P1)

Skripty služby `backup` z `docker-compose.yml` (profil `backup`). Rozhodnutí v
[ADR 0020](../../docs/adr/0020-database-backups.md), specifikace v
[docs/milestones/P1.md](../../docs/milestones/P1.md) §6. Běží v image `postgres:19-alpine`
(stejná hlavní verze `pg_dump` jako databáze) jako uživatel `postgres` (uid 70) s kořenovým
souborovým systémem jen pro čtení, bez capabilities a jen v interní síti `ronnage_db`. Skripty
jsou POSIX `sh` pro busybox a do kontejneru se připojují jen pro čtení (žádný vlastní image).

| Soubor             | Co dělá                                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------------------------- |
| `backup.sh`        | vstupní bod služby: smyčka záloh, rotace, `BACKUP_ONCE=1` pro jednu zálohu hned                                 |
| `healthcheck.sh`   | healthcheck: poslední úspěšná záloha není starší než 2 × interval (nebo služba čeká na první zálohu)            |
| `restore-test.sh`  | obnoví nejnovější (nebo zadanou) zálohu do dočasné databáze, porovná počty řádků a dočasnou databázi smaže      |
| `restore.sh`       | skutečná obnova: záloha do nové databáze, pak výměna za živou (stará zůstane jako `…_before_restore_<čas>`)     |
| `restore-drill.sh` | jen CI / dočasná DB (`RESTORE_DRILL=1`): simuluje novější schéma v živé DB, pustí `restore.sh` a ověří výsledek |
| `test-seed.sql`    | smyšlená data pro CI (adresy `@ronnage.test`, místo hashe hesla text `not-a-real-hash`)                         |

## Jak záloha probíhá

1. `umask 077`, adresář záloh `chmod 700` (zálohy obsahují hashe hesel a e-maily).
2. Počká na databázi (`pg_isready`, nejvýš 60 s).
3. `pg_dump -Fc -Z 6 --no-owner --no-acl` do `ronnage-<RRRRMMDD>T<HHMMSS>Z.dump.partial` (čas UTC).
4. `pg_restore --list` soubor přečte (odhalí useknutý dump).
5. Zapíše `<jméno>.dump.sha256`, přejmenuje `.partial` na `.dump` a zapíše `last-success`
   (epoch a jméno souboru).
6. Rotace: ponechá `BACKUP_KEEP` nejnovějších `*.dump` (s jejich `.sha256`), smaže starší a
   zbytky přerušených běhů (`*.partial` starší než jeden interval).

Každý krok zapíše jeden řádek do logu (`docker compose logs backup`): jméno souboru, velikost,
dobu. Heslo se nikdy nevypisuje. Neúspěšná záloha smaže svůj `.partial`, staré zálohy nechá být
a smyčka pokračuje dalším intervalem. `docker stop` ukončí službu hned (i uprostřed `pg_dump`
nebo čekání), rozpracovaný soubor smaže.

## Proměnné

| Proměnná                                | Výchozí                | Význam                                                                    |
| --------------------------------------- | ---------------------- | ------------------------------------------------------------------------- |
| `PGHOST` `PGPORT` `PGUSER` `PGDATABASE` | `postgres` … `ronnage` | připojení (libpq); compose je nastaví na kontejner `postgres`             |
| `PGPASSWORD`                            | –                      | heslo databáze (compose: `POSTGRES_PASSWORD`, v produkci povinné)         |
| `BACKUP_ROOT`                           | `/var/lib/postgresql`  | adresář záloh v kontejneru (sem compose připojí volume nebo `BACKUP_DIR`) |
| `BACKUP_INTERVAL_S`                     | `21600`                | rozestup záloh (min. 60 s)                                                |
| `BACKUP_START_DELAY_S`                  | `300`                  | první záloha po startu kontejneru                                         |
| `BACKUP_KEEP`                           | `28`                   | kolik nejnovějších záloh zůstává (28 = 7 dní při 6 h)                     |
| `BACKUP_ONCE`                           | `0`                    | `1` = jedna záloha hned, návratový kód = výsledek (CI, ruční záloha)      |
| `BACKUP_PREFIX`                         | `ronnage`              | začátek jména souborů (`A-Z a-z 0-9 _ -`)                                 |
| `RESTORE_TEST_COMPARE`                  | `present`              | `restore-test.sh`: `present` nebo `exact` (viz níže)                      |

Neplatná čísla skript odmítne hned při startu s kódem 2 a hláškou, která proměnná je špatně.
Na hostiteli (`BACKUP_DIR`) musí adresář patřit uid 70 (`chown 70:70`, `chmod 700`), jinak
skript skončí s radou.

## Test obnovy

`restore-test.sh [soubor]` vezme nejnovější `*.dump` (nebo zadaný soubor), ověří kontrolní
součet (když `.sha256` existuje), vytvoří dočasnou databázi `ronnage_restore_test_<epoch>`
na stejném serveru, obnoví do ní zálohu (`pg_restore --no-owner --no-acl --exit-on-error`)
a zkontroluje tabulky `account`, `character`, `session`, `email_verification_token`,
`password_reset_token`, `bug_report`, od nočního vydání i `item_instance`, `item_ledger`,
`character_hotbar`, `event_run`, od M6.2 `character_discovery`, od M6.5 `item_chest`, od V3 `character_buckle` a další (`TABLES` ve skriptu)
a `drizzle.__drizzle_migrations`:

- `present` (výchozí, proti živé databázi, která se mezitím mění): počet migrací sedí se
  zdrojem a každá tabulka, která má ve zdroji řádky, je má i v obnově;
- `exact` (CI, kde nic nezapisuje): počty řádků všech tabulek se rovnají zdroji.

Vypíše tabulku `table / source / restored / result` a dočasnou databázi vždy smaže (i při chybě
nebo přerušení). Zdrojové databáze se nedotkne. Návratový kód 0 = obnova funguje.

## Použití

```bash
# produkce / compose (profil backup)
docker compose --profile backup up -d backup                                   # spustit službu
docker compose logs backup                                                     # průběh záloh
docker compose --profile backup run --rm backup ls -l /var/lib/postgresql      # seznam záloh
docker compose --profile backup run --rm -e BACKUP_ONCE=1 backup               # jedna záloha hned
docker compose --profile backup run --rm backup sh /ops/backup/restore-test.sh # test obnovy
```

## Obnova (`restore.sh`)

`restore.sh --confirm <soubor>` nikdy nepouští `pg_restore --clean` do živé databáze (s novějším
schématem, tedy tabulkami pozdějších migrací s cizím klíčem na `account`, `--clean` skončí
v půlce a databázi nechá rozebranou). Postup:

1. Ověří `.sha256` (když existuje), že soubor je čitelný archiv (`pg_restore --list`) a že
   k `PGDATABASE` není nikdo připojený (server musí stát), jinak skončí s kódem 1.
2. Vytvoří novou databázi `<PGDATABASE>_restore_<čas>` a obnoví do ní zálohu
   (`pg_restore --no-owner --no-acl --exit-on-error --single-transaction`). Při chybě ji smaže;
   živá databáze zůstane netknutá.
3. V jedné transakci přejmenuje `PGDATABASE` → `<PGDATABASE>_before_restore_<čas>` a novou
   databázi → `PGDATABASE`. Když `PGDATABASE` neexistovala (obnova na čistý server), jen
   přejmenuje novou.

Obnovená databáze má tabulku migrací ze zálohy, takže server při startu domigruje starší zálohu.
Starou databázi smaž ručně (`dropdb --force <PGDATABASE>_before_restore_<čas>`), až server běží.
Na disku musí být místo na druhou kopii. Bez `--confirm` skript nic neudělá (kód 2). Připojuje
se k údržbové databázi `RESTORE_MAINTENANCE_DB` (výchozí `postgres`); role potřebuje `CREATEDB`
a vlastnictví `PGDATABASE` (v compose je to superuživatel `POSTGRES_USER`). Celý postup pro
produkci je v README v kořeni repozitáře (sekce „Obnova ze zálohy“).

`restore-drill.sh` (jen s `RESTORE_DRILL=1`, mění a nahrazuje `PGDATABASE`) zaznamená počty
řádků, migrací, cizích klíčů a indexů, přidá do živé databáze tabulku s cizím klíčem na
`account`, řádek migrace a účet, pustí `restore.sh` s nejnovější (nebo zadanou) zálohou
a ověří, že počty sedí se stavem před simulací, simulovaná tabulka zmizela a záložní databáze
ji má; záložní databázi pak smaže. Pouští ho CI hned po záloze.

Lokálně bez compose proti vlastní dočasné databázi (kontejner `ronnage-test-pg`, volume
`ronnage-test-backups`, obojí potom smaž):

```bash
docker run --rm --network container:ronnage-test-pg --user 70:70 --read-only --tmpfs /tmp \
  -v "$PWD/ops/backup:/ops/backup:ro" -v ronnage-test-backups:/var/lib/postgresql \
  -e PGHOST=127.0.0.1 -e PGUSER=ronnage -e PGPASSWORD=ronnage -e PGDATABASE=ronnage \
  -e BACKUP_ONCE=1 postgres:19-alpine sh /ops/backup/backup.sh
docker run --rm --network container:ronnage-test-pg --user 70:70 --read-only --tmpfs /tmp \
  -v "$PWD/ops/backup:/ops/backup:ro" -v ronnage-test-backups:/var/lib/postgresql \
  -e PGHOST=127.0.0.1 -e PGUSER=ronnage -e PGPASSWORD=ronnage -e PGDATABASE=ronnage \
  postgres:19-alpine sh /ops/backup/restore-test.sh
```

CI job `backup-restore` (`.github/workflows/ci.yml`) dělá totéž: migrace, `test-seed.sql`, jedna
záloha, `restore-test.sh` s `RESTORE_TEST_COMPARE=exact` a `restore-drill.sh` s `RESTORE_DRILL=1`.

## Co skripty nedělají

- **Nešifrují.** `postgres:19-alpine` nemá `openssl`, `gpg` ani `age` a nový image nechceme
  (ADR 0020 §6). Adresář záloh je jen pro uid 70; šifruje až nástroj pro kopii mimo stroj.
- **Nekopírují mimo stroj.** Služba nemá cestu ven. Kopii adresáře záloh (`BACKUP_DIR`) na NAS
  nebo jinam (rsync, restic) zařídí hostitel.
