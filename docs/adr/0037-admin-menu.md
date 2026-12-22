# ADR 0037: Herní nabídka správy hry (M4.10)

- **Stav:** přijato
- **Datum:** 2026-12-22
- **Upřesňuje:** ADR [0024](0024-roles-moderation.md) (role, GM příkazy, audit),
  [0026](0026-maintenance-telemetry.md) (ohlášená údržba), [0033](0033-events-lite.md) (události)
- **Specifikace:** [docs/milestones/M4.10.md](../milestones/M4.10.md) §3.3, §7.4, §8.5

## Kontext

Nápad uživatele: menu pro správce. GM nástroje z M4.7, M5 a M5.1 se dnes ovládají jen příkazy
`/gm …` v chatu a ohlášení údržby jen operátorským CLI. Správce potřebuje přehled, kdo je online,
a akce na jedno kliknutí. Bezpečnostní pravidla z ADR 0024 platí dál: role se čte z DB u každého
příkazu, audit se zapisuje před účinkem, sankce jen na nižší roli, ban jen z CLI.

## Rozhodnutí

1. **Panel „Správa hry“ je jen klient nad `gm_command`.** Žádné nové HTTP API ani druhý kanál
   oprávnění: každá akce panelu je existující nebo nová varianta `gm_command` se stejnou kontrolou
   role (`staffStatusOf`), auditem a limitem 2/s. Panel vidí jen role `gm`/`admin` podle
   `chat_status.role`; hráč ho nikdy neuvidí a i podvržený příkaz server odmítne `forbidden`.
   Otevírá se z herní nabídky (`Esc` → „Správa hry“, jen pro správce) a klávesou `F10` (akce
   `admin_menu` v registru kláves).
2. **Záložky:** Hráči (seznam online postav, akce přesunout se k, přivolat, umlčet 15 min nebo na
   zadanou dobu, zrušit umlčení, odpojit s potvrzením, dát předmět s výběrem z katalogu a počtem),
   Oznámení (`announce`), Události (start invaze ze seznamu obsahu, stop, násobek XP nebo vypnutí,
   aktuální stav z `event_state`), Údržba (jen `admin`: ohlásit za N minut s důvodem, zrušit,
   stav ze `server_notice`).
3. **Nové GM příkazy:** `who` (seznam online postav → S→C `gm_who`, staff), `maintenance_announce
{inS, reason?}` a `maintenance_cancel` (jen `admin`, jinak `admin_only`). Údržbu zapisují přes
   repozitář P1.2 (`MaintenanceRepository`) se stejnými mezemi jako CLI (10 s – 24 h, důvody
   z `MAINTENANCE_REASONS`), `announced_by`/`cancelled_by` = `gm:<jméno postavy>`, a hned zavolají
   `monitor.pollNow()`, aby odpočet dorazil během okamžiku. Všechno ostatní (oznámení, odpočty,
   uzavření zóny) jede beze změny z P1.2.
4. **`who` se audituje** jako každý GM příkaz (výsledek `ok`), i když jen čte. Panel se proto
   nedotazuje sám v intervalu: seznam načte při otevření záložky a na tlačítko „Obnovit“.
5. **Ban zůstává jen v CLI** (`moderation ban`, ADR 0024): panel to říká v nápovědě. Důvod se
   nemění: ban je nevratný zásah do účtu, patří k operátorovi s přístupem na server.

## Důsledky

- Každé kliknutí v panelu má řádek v `gm_audit` (dohledatelnost stejná jako u `/gm`).
- Výsledky akcí chodí jako dosud v `gm_result` (panel je ukáže u akce, chat dál v kanálu Systém).
- Mezery: panel zná jen postavy v této zóně (jedna zóna v MVP); seznam není živý; stav umlčení
  ukazuje, co room ví (poll moderace 15 s).

## Dodatek M4.12: Správa hry 2 (2026-12-22)

Rozhodnutí: ADR [0045](0045-admin-tools-ban-bug-inbox.md), specifikace
[M4.12](../milestones/M4.12.md).

- **Bod 5 je nahrazený:** ban a unban jdou i z panelu (záložka Hráči, dialog s potvrzením, dny
  nebo natrvalo, povinný důvod), pro `gm` i `admin`, jen na účet s nižší rolí a nikdy na vlastní
  účet. CLI zůstává. Nápověda o banu jen v CLI z patičky okna zmizela.
- **Nová záložka „Hlášení chyb“** (gm i admin): seznam z tabulky `bug_report` (nejnovější první,
  filtr stavu, stránkování podle klíče), detail a změna stavu (`bug_reports_list`,
  `bug_report_show`, `bug_report_mark` → `gm_bug_reports`, `gm_bug_report`), odznak s počtem nových.
- **Hledání hráče** podle jména i offline (`player_lookup` → `gm_player`: role, ban, umlčení,
  posledních 10 sankcí, 8 znaků id účtu, bez e-mailu); `mute`/`unmute` fungují i offline.
- **Bod 4 doplněný:** nové čtecí příkazy (`player_lookup`, `bug_reports_list`,
  `bug_report_show`) se auditují jako `who`; chat jejich výsledek (i `who`) už nevypisuje do
  kanálu Systém (`ADMIN_QUIET_GM_COMMANDS`), panel ho ukazuje u akce.
- Bez repozitáře hlášení v roomu (`ZoneRoomDeps.bugReports`, jen testovací fixtury) odpoví
  příkazy schránky `bug_reports_disabled` (auditováno).
