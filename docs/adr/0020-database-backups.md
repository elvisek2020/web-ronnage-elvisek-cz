# ADR 0020: Zálohy databáze a test obnovy (P1)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Navazuje na:** ADR [0003](0003-deployment-topology.md)
- **Specifikace:** [docs/milestones/P1.md](../milestones/P1.md) §6

## Kontext

Produkční databáze žije v pojmenovaném volume `ronnage_postgres_data` a nic ji nezálohuje.
Ztráta disku nebo chybná migrace by znamenala ztrátu všech účtů a postav. PRD počítá s denním
`pg_dump` mimo stroj. Záloha bez vyzkoušené obnovy je jen pocit bezpečí, proto potřebujeme
i opakovatelný test obnovy, který projde v CI. Nechceme přidávat nové image ani služby s přístupem
ven.

## Rozhodnutí

1. **Služba `backup` v `docker-compose.yml`** s image `postgres:19-alpine` (stejný jako databáze,
   takže `pg_dump` má stejnou hlavní verzi), v profilu `backup`: bez `--profile backup`
   (nebo `COMPOSE_PROFILES=backup` v `.env`) se nespustí, takže přidání do produkčního compose je
   bezpečné. Zabezpečení jako ostatní: běží jako uživatel `postgres` (uid 70), `read_only`,
   `cap_drop: [ALL]`, `no-new-privileges`, `tmpfs` pro `/tmp`, `mem_limit`, `pids_limit`,
   healthcheck, jen interní síť `ronnage_db`. Skripty jsou v repozitáři (`ops/backup/*.sh`,
   POSIX sh, busybox) a do kontejneru se připojují jen pro čtení (žádný vlastní image).
2. **Plán:** jednoduchá smyčka (`backup.sh`): první záloha `BACKUP_START_DELAY_S` (výchozí 300 s)
   po startu, pak každých `BACKUP_INTERVAL_S` (výchozí 21600 = 6 h). `crond` z busyboxu potřebuje
   root, proto smyčka se `sleep`.
3. **Formát:** `pg_dump -Fc` (vlastní formát, komprimovaný, obnova přes `pg_restore`, i jednotlivých
   tabulek) do `ronnage-<UTC čas>.dump`. Zápis jde do `*.partial` a teprve po úspěšném
   `pg_dump` a kontrole `pg_restore --list` se soubor přejmenuje, takže rotace nikdy nesmaže dobrou
   zálohu kvůli rozbité. Vedle zálohy vzniká `*.dump.sha256` a soubor `last-success` s časem
   (healthcheck kontroluje, že není starší než dvojnásobek intervalu).
4. **Rotace:** ponechá `BACKUP_KEEP` nejnovějších úspěšných záloh (výchozí 28 = 7 dní při 6 h)
   a smaže starší `*.partial`.
5. **Úložiště:** výchozí pojmenovaný volume `ronnage_backup_data`. `BACKUP_DIR` v `.env` může
   místo něj určit adresář na hostiteli (např. `/srv/ronnage/backups`, musí patřit uid 70), odkud
   ho hostitel zkopíruje mimo stroj (NAS, rsync, restic). Kopie mimo stroj zůstává úlohou
   hostitele: vlastní služba s cestou ven by potřebovala další image a síť `_egress`.
6. **Šifrování zatím ne.** Image `postgres:19-alpine` nemá `openssl`, `gpg` ani `age` a nový image
   nechceme. Zálohy obsahují hashe hesel (argon2id) a e-maily, proto: adresář záloh jen pro uid 70
   (`0700`), šifrování na úrovni hostitele nebo nástroje pro kopii mimo stroj (restic, šifrovaný
   NAS). Šifrování přímo ve službě je navazující úkol (vlastní malý image s `age`).
7. **Obnova:** skript `ops/backup/restore.sh --confirm <soubor>` a postup v README (zastavit
   server, obnovit, spustit server). Skript **nikdy** nepouští `pg_restore --clean` do živé
   databáze: první verze postupu to dělala a revize ukázala, že při novějším schématu živé
   databáze (tabulky pozdějších migrací s cizím klíčem na `account`, tedy běžný návrat k záloze
   před nasazením) `--clean` mimo transakci skončí na `account_pkey` a nechá databázi bez většiny
   cizích klíčů a indexů. Místo toho skript obnoví zálohu do nové databáze
   `ronnage_restore_<čas>` (`--single-transaction --exit-on-error`; chyba ji smaže a živé databáze
   se nedotkne) a v jedné transakci ji prohodí s živou, která zůstane jako
   `ronnage_before_restore_<čas>` (smaže ji ručně provozovatel). Obnovená databáze má tabulku
   migrací ze zálohy, takže server starší zálohu při startu domigruje. Skript odmítne pokračovat,
   dokud je k databázi někdo připojený. Skript
   `ops/backup/restore-test.sh` obnoví nejnovější (nebo zadanou) zálohu do **dočasné** databáze
   `ronnage_restore_test_<čas>` ve stejném serveru, porovná počty řádků klíčových tabulek
   (`account`, `character`, `session`, `bug_report`, `drizzle.__drizzle_migrations`) se zdrojem,
   ověří kontrolní součet a dočasnou databázi smaže. Funguje proti produkci
   (`docker compose --profile backup run --rm backup sh /ops/backup/restore-test.sh`) i v CI.
8. **CI job `backup-restore`:** služba `postgres:19-alpine`, migrace (`pnpm db:migrate`),
   vložení vzorových dat, jedna záloha (`BACKUP_ONCE=1`), `restore-test.sh` a `restore-drill.sh`
   (do živé databáze přidá tabulku s cizím klíčem na `account` a řádek migrace, pustí
   `restore.sh` a ověří počty řádků, migrací, cizích klíčů a indexů), vše v kontejneru
   `postgres:19-alpine` (stejná verze klienta jako server).

## Důsledky

- Ztráta dat se omezí na nejvýš 6 h a obnova je vyzkoušená při každém CI běhu.
- Produkce se nemění, dokud nasazení nezapne profil `backup` a nezvolí úložiště (README, sekce
  Produkce).
- Bez šifrování a bez kopie mimo stroj zůstává riziko ztráty celého hostitele na straně provozu;
  README to říká výslovně.
- `pg_dump` krátce zatěžuje databázi (desítky MB, sekundy); při 6 h intervalu je to zanedbatelné.
