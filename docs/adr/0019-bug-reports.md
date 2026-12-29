# ADR 0019: Hlášení chyb ze hry (P1)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Navazuje na:** ADR [0005](0005-auth-sessions.md), [0013](0013-client-shell-settings-audio.md)
- **Specifikace:** [docs/milestones/P1.md](../milestones/P1.md) §4–5

## Kontext

Chyby z produkce dnes známe jen z ústního popisu hráčů. Vývoj přes AI zrychlí, když hlášení
přinese technický kontext (verze, zóna, pozice, poslední chyby konzole) a dá se snadno přečíst.
Hlášení ale nesmí sbírat osobní údaje nad nezbytnou míru a nesmí jít zneužít k zahlcení databáze.

## Rozhodnutí

1. **Vstup:** položka „Nahlásit chybu“ (po verzi 20261224.1400 „Zpětná vazba“, zve i k nápadům) v herní nabídce (Esc) otevře malý dialog: popis (10–2000
   znaků), volitelná kategorie (`gameplay`, `graphics`, `controls`, `connection`, `performance`,
   `text`, `other`) a věta o tom, co se odešle. Jen ve hře (v nabídce Esc); obrazovky mimo svět
   hlášení nemají.
2. **Endpoint `POST /api/bug-report`** s access tokenem (Bearer), tělo validované Zodem
   (`BugReportRequestSchema` v `@ronnage/protocol`, striktní), vlastní limit těla 32 kB (výchozích
   16 kB routeru nestačí na 20 chyb v češtině), limit `bugReportPerAccount` 5 za hodinu na účet
   (součást `HttpRateLimits`; dodatek 23. 12. 2026: role `gm` a `admin` limit nemají, čte se z DB, zabanovaný účet ho má). Odpověď `201 {id}`, klient ukáže prvních 8 znaků jako číslo hlášení.
   Ověření e-mailu se nekontroluje: do hry se bez něj stejně nedostane a hlášení z pozdějších
   obrazovek nesmí spadnout na gate.
3. **Co se ukládá** (tabulka `bug_report`): id účtu (jediný osobní údaj), id postavy (jen když
   patří účtu, jinak null), kategorie, popis, verze klienta a serveru, zóna, pozice x/z, hlavička
   `User-Agent` (zkrácená na 512 znaků), velikost okna, nejvýš 20 posledních chyb klienta (čas,
   druh, zpráva do 300 znaků, zdroj do 200 znaků), stav (`new`, `seen`, `resolved`), čas
   vytvoření a změny stavu. **Neukládá se** IP adresa, e-mail, jméno postavy, nastavení ani jiný
   stav klienta.
4. **Redakce:** klient i server prohánějí texty funkcí `redactDiagnosticText` (sdílená, čistá):
   e-mailové adresy → `[email]`, `Bearer …`, parametry `token=` a běhy 32+ znaků tokenového tvaru
   → `[token]`. Server ji používá i na popis, takže omylem vložená adresa se neuloží. Součástí je
   `sanitizeDiagnosticText` (doplněno po revizi): odstraní řídicí znaky C0 kromě tabulátoru
   a konců řádků a osamocené surrogaty nahradí U+FFFD. PostgreSQL znak U+0000 v `text` ani
   `jsonb` nepřijme, takže hlášení s ním dřív skončilo chybou 500 a v logu byly parametry dotazu
   včetně popisu. Server sanitizuje i verzi klienta, zónu a `User-Agent`; chybu uložení loguje
   bez parametrů dotazu (`loggableError`). Délky se počítají v kódových bodech, takže hlášení
   se 4bajtovými znaky může přesáhnout limit těla 32 kB: klient proto zahazuje nejstarší chyby,
   dokud JSON nevejde do 31 kB. Čas chyby (`atMs`) je omezený rokem 2100.
5. **Sběr chyb v klientovi:** malý kruhový buffer (20 položek) zachytává `window.onerror`,
   `unhandledrejection` a `console.error`, zprávy krátí a rediguje hned při zachycení, ze zdrojů
   odstraňuje query a fragment. Nic se neodesílá samo, jen s hlášením.
6. **Retence 90 dní:** `BUG_REPORT_RETENTION_DAYS` (výchozí 90, 7–3650). Úklidová úloha v procesu
   serveru (`HOUSEKEEPING_INTERVAL_S`, výchozí 6 h, první běh minutu po startu) maže starší
   hlášení bez ohledu na stav a zároveň staré tokeny obnovy hesla. Ruční alternativa je
   zdokumentované SQL v README; smazání účtu smaže i jeho hlášení (`ON DELETE CASCADE`).
7. **Čtení pro provozovatele bez webového rozhraní:** CLI `reports` (`list`, `show`, `mark`,
   `stats`, `purge`), v dev `pnpm --filter @ronnage/server reports …`, v produkci
   `docker compose exec server node dist/reports.js …` (samostatný vstup buildu tsup, čte jen
   `DATABASE_URL`). Pro jednorázové dotazy je v README i SQL přes `psql` v kontejneru postgres.
   Admin web je mimo rozsah (přijde s GM nástroji v M4.7, pokud bude potřeba).
8. **Metriky:** `ronnage_bug_reports_total{result}`, `ronnage_housekeeping_deleted_total{kind}`,
   `ronnage_housekeeping_runs_total{result}`, rate limit `route="bug_report"`.

## Důsledky

- Hlášení přinesou kontext, se kterým jde chybu rovnou reprodukovat, a nedají se zneužít
  k zahlcení (limit na účet, limit těla, pevná schémata).
- Pozice a zóna jsou údaje od klienta (diagnostika, ne herní pravda); server je jen ohraničí
  schématem.
- Popis může obsahovat cokoli, co hráč napíše; redakce odstraní jen zjevné vzorce. Retence 90 dní
  a smazání s účtem drží objem osobních údajů nízko.
- Úklid běží v herním procesu; při více procesech (M11) se musí přesunout do jediné instance nebo
  do vlastní úlohy.

## Dodatek M4.12: schránka hlášení ve hře (2026-12-22)

Rozhodnutí: ADR [0045](0045-admin-tools-ban-bug-inbox.md) §3, specifikace
[M4.12 §6.3](../milestones/M4.12.md). Bod 7 (čtení jen přes CLI) je doplněný: správci (`gm`
i `admin`) čtou a třídí hlášení i v panelu „Správa hry“ na záložce „Hlášení chyb“ přes GM příkazy
`bug_reports_list` (nejnovější první `created_at DESC, id DESC`, klíčové stránkování, filtr stavu,
počty podle stavu), `bug_report_show` a `bug_report_mark` (stav libovolně tam i zpět, hlídaný
`version`, jeden opakovaný pokus při souběhu s CLI). Každý příkaz jde do `gm_audit` před účinkem,
otevření detailu stav nemění. `BugReportRepository` má nové `inbox` a `findById` (LEFT JOIN
`character` kvůli jménu postavy; smazaná postava → bez jména). Panel ukazuje jen prvních 8 znaků
id účtu, nikdy e-mail ani IP (tabulka je neukládá). CLI `reports` a jeho řazení (`id ASC` při
shodě času) se nemění; retence 90 dní platí dál.

## Dodatek: co bylo vidět, v číslech (2026-12-29)

Majitel se ptal, jestli by k hlášení pomohl snímek obrazovky. **Obrázek neukládáme:** byl by na něm chat, jména a postavy ostatních, tedy osobní
údaje, které hlášení mít nemá, a místo čísel by v databázi ležely stovky kilobajtů na zprávu. Hlášení proto nese to, z čeho se tentýž pohled
dá otevřít znovu:

- nepovinné `context.view`: natočení, sklon a vzdálenost kamery, kam postava stojí čelem, výška podlahy pod ní, denní doba, počasí a stav moře, kvalita grafiky, dotyk nebo myš,
  id otevřených oken a šablona vybraného tvora (jiný hráč se nikdy neuvádí). Schéma pustí jen čísla v mezích a id, takže se do pole nedá nic napsat ani podstrčit do adresy;
- úroveň a povolání postavy doplní server z její poslední uložené podoby, klient je neposílá;
- `bugReportViewPath` z toho složí adresu režimu fotografie (`/?debug=photo&x=…`). Vypíše ji `reports show` (řádek `open`) a v okně „Správa hry“ ji otevře tlačítko „Otevřít tento pohled“.
  Režim fotografie nepotřebuje účet ani server, takže se pohled dá otevřít i ve vývojové větvi před opravou a po ní.

Hráč to v dialogu vidí napsané. Neplatný pohled klient z hlášení vynechá, zpráva odejde i bez něj. Bod 3 (co se ukládá) platí dál, jen je delší o tato pole: bez jmen, IP a e-mailu.
