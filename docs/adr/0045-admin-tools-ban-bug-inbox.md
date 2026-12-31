# ADR 0045: Správa hry 2 – zákaz hry ze hry, hlášení chyb a hledání hráče (M4.12)

- **Stav:** přijato
- **Datum:** 2026-12-22
- **Mění:** ADR [0024](0024-roles-moderation.md) §3 a §7 (ban jen z CLI) a ADR
  [0037](0037-admin-menu.md) §5 (ban zůstává jen v CLI)
- **Navazuje na:** ADR [0019](0019-bug-reports.md) (hlášení chyb), [0037](0037-admin-menu.md)
  (okno „Správa hry“)
- **Specifikace:** [docs/milestones/M4.12.md](../milestones/M4.12.md)

## Kontext

Uživatel si okno „Správa hry“ (M4.10) vyzkoušel a chce: větší a čitelnější okno, sjednocená
tlačítka a formuláře, místo, kde si správce přečte hlášení chyb (dosud jen CLI `reports`), a na
záložce Hráči všechny GM příkazy včetně zákazu hry (ban). Rozhodnutí uživatele: **ban smějí dávat
i GM**, ne jen administrátor. ADR 0024 a 0037 ban drží jen v operátorském CLI.

## Rozhodnutí

1. **Ban a unban ze hry pro `gm` i `admin`.** Nové varianty `gm_command` `ban {target, days,
reason}` (1–3650 dní, `null` = natrvalo, důvod povinný) a `unban {target}`. Platí stejná pravidla
   jako u ostatních sankcí: role odesílatele i cíle se čte z DB u každého příkazu, **jen na účet
   s nižší rolí** (GM jen hráče, admin hráče a GM, admina nikdo) a nikdy na vlastní účet (ani na
   jeho jinou postavu). Zápis je stejná transakce jako v CLI (`account_sanction`,
   `account.banned_until` se jen prodlužuje, zneplatnění všech relací, řádek `gm_audit` v téže
   transakci, tedy před účinkem); pak dostanou všechna živá spojení účtu v zóně `error 4008`
   a zavřou se. CLI `moderation ban|unban` zůstává beze změny. Ban v chatu (`/gm ban`) není:
   zákaz hry jde jen přes dialog s potvrzením, aby ho nespustil překlep v řádku chatu.
2. **Sankce cílí na účet a postava nemusí být online.** `ban`, `unban`, `mute`, `unmute`
   a nové `player_lookup` (stav účtu podle jména postavy → `gm_player`: role, zákaz, umlčení,
   posledních 10 sankcí, bez e-mailu a bez celého id účtu) hledají jméno v DB, když postava není
   v zóně. `kick`, `teleport_to`, `summon` a `give` dál jen na postavu online.
3. **Hlášení chyb ve hře.** Záložka „Hlášení chyb“ čte tabulku `bug_report` přes nové GM příkazy
   `bug_reports_list` (stránkování podle klíče, filtr stavu), `bug_report_show` a
   `bug_report_mark`; odpovědi `gm_bug_reports` a `gm_bug_report` nesou i počty podle stavu
   (odznak nových). Číst i měnit stav smí `gm` i `admin` (třídění hlášení je běžná práce
   správce, nic nemaže a jde vrátit). Otevření detailu stav samo nemění. Hlášení neobsahují
   e-mail ani IP (ADR 0019), panel ukazuje jen prvních 8 znaků id účtu a jméno postavy.
4. **Čtecí příkazy panelu se auditují** jako `who` (ADR 0037 §4), ale chat jejich výsledek
   nevypisuje do kanálu Systém (`ADMIN_QUIET_GM_COMMANDS`); panel ho ukazuje u akce.
5. **Bez nové migrace a bez zvýšení verzí.** Vše jsou nové varianty a zprávy na konci seznamů
   protokolu v10 (dosud nevydaného), dvě nepovinná pole obsahu (`moderation.gm.mute_presets_minutes`,
   `ban_presets_days`) a existující tabulky.

## Důsledky

- Zákaz hry jde dát okamžitě ze hry a je dohledatelný v `gm_audit` i v sankcích
  (`created_by_label` = `gm:<jméno>`); zneužití GM účtu má omezený dopad (jen hráči) a admin ho
  zruší `unban` nebo CLI.
- Rychlé rozhodnutí podporuje historie sankcí v kartě hráče; kratší ban už platný delší nezkrátí
  (nejdřív `unban`).
- Postava v bojovém setrvání (linger) není člen zóny: po zákazu zmizí až po setrvání a znovu se
  nepřihlásí (stejně jako ban z CLI převzatý pollem).
- Hlášení hráčů (`player_report`) zatím zůstávají v CLI; stejný vzor (GM příkazy + záložka) je
  připravený pro pozdější milník.

## Dodatek: kolo 1 úprav okna (2026-12-22)

- **Sankce za jedním tlačítkem.** Řádek hráče má akce vždy na jednom řádku: „Sankce…“ | přesun,
  přivolání, „Dát předmět…“ (vždy poslední vpravo). Umlčení, odpojení a zákaz hry jsou ve výběru,
  který je **překryv (dialog), ne rozbalovací nabídka**: klient má jediný posluchač `Esc` v capture
  fázi, který zavírá horní překryv, takže nabídka uvnitř okna by `Esc` nezachytila a zavřelo by se
  celé okno. Pravidla rolí se nemění (výběr jen ukazuje, co server dovolí).
- **Silnější potvrzení zákazu.** Závěrečné tlačítko „Zakázat hru“ (i „Odpojit“) je plné červené,
  nad ním shrnutí „bude mít zákaz hry do …“ a „Natrvalo“ vyžaduje zaškrtnutí „Rozumím, že zákaz
  hry natrvalo skončí jen ručním zrušením.“ (druhý krok jen v klientovi, server se nemění).
- **Bez surových id.** Místo hlášení se ukazuje názvem oblasti a zóny (světový průvodce v buildu),
  zdroj sankce jako „GM Jméno“ / „konzole (CLI)“; id zóny zůstává jen v „Technických údajích“.
- Protokol, server, databáze ani obsah se nemění.

## Dodatek: kolo 2 úprav okna (2026-12-22)

- **„Zpět“ místo „Zrušit“.** Tlačítko, kterým se dialog opouští, je ve všech dialozích „Zpět“.
  Vedle „Zrušit zákaz“ nebo „Zrušit umlčení“ by „Zrušit“ znamenalo dvě různé věci.
- **Barvy podle účinku.** Potvrzení každé sankce (umlčení, odpojení, zákaz hry) je plné červené.
  Zrušení sankce, dar předmětu a neutrální akce (Nastavit, Ohlásit, Odeslat, Vyhledat) zůstávají
  zlaté.
- **Výsledek patří k záložce.** Řádek výsledku v hlavičce zmizí po 6 s (odmítnutí po 12 s)
  a při přepnutí záložky, takže stará odpověď nikdy nestojí pod jinou záložkou.
- **Historie místo prázdna.** Na záložce Oznámení je seznam posledních oznámení, na záložce Údržba
  seznam posledních oken údržby. Server je posílá přes dva nové tiché GM příkazy `announce_history`
  a `maintenance_history` (gm i admin, role z DB, audit napřed). Oznámení se čtou z `gm_audit`
  (použité řádky `announce`, text je v `params`), proto není potřeba nová tabulka ani migrace.
  Okna údržby se čtou z tabulky P1.2 `maintenance_window`. Klient historii načte jednou při
  prvním zobrazení záložky v daném otevření okna a znovu po úspěšném oznámení nebo změně údržby
  (žádné dotazování v intervalu).
- Protokol zůstává v10 (jen rozšířený), databáze beze změny, obsah formátu 11 dostal jen
  nepovinné `gm.maintenance_presets_minutes`.

## Dodatek: kolo 3 úprav okna (2026-12-22)

- **Pevné sloupce akcí.** Akce řádku v kartě Hráči jsou čtyři sloupce tabulky (Sankce… |
  Přesunout se | Přivolat | Dát předmět…). Každý řádek má všechny, nedostupná akce je vypnuté
  tlačítko s vysvětlením v tooltipu, ve sloupci Sankce je u chráněného účtu „Chráněno rolí“ a u
  vlastní postavy „Tvoje postava“. Oko tak čte každý sloupec shora dolů a tlačítko je ve všech
  řádcích na stejném místě.
- **Sankce zůstávají za „Sankce…“.** Uživatel chtěl v řádku „GM příkazy (ban, kick, …)“. Kolo 3
  je nechává ve výběru za jedním tlačítkem řádku: sedm tlačítek na řádek by se na 1280 × 720
  nevešlo bez zalamování a každá sankce má mít potvrzení. U umlčeného účtu je „Zrušit umlčení“
  ve výběru první a navíc přímo ve sloupci Stav jako akce „zrušit“. Rozhodnutí je potřeba
  potvrdit s uživatelem; přidat přímá tlačítka by šlo bez zásahu do serveru.
- **Závažnost v barvě.** Vratné sankce (umlčení, odpojení) a vstup do výběru „Sankce…“ jsou
  jantarové (`caution`), červený je jen zákaz hry a jen jeho potvrzení je plné červené. Kolo 2
  mělo plné červené potvrzení u všech sankcí. To nerozlišovalo, co je nejtěžší.
- **Potvrzení až po vyplnění.** Potvrzovací tlačítko dialogu je vypnuté, dokud dialog není
  kompletní (délka, povinný důvod zákazu, zaškrtnutí trvalého zákazu, vybraný předmět). Vedle
  tlačítek je stále vidět, co chybí. Pod nadpisem dialogu je pruh cíle (role, ve hře, platný zákaz
  a umlčení), aby správce nemusel hledat stav v kartě za dialogem.
- **Tlačítka podle stavu.** „Ohlásit údržbu“ je při ohlášené údržbě vypnuté, „Spustit“ při běžící
  invazi, „Vypnout ruční násobek“ bez ručního násobku. Server tyto stavy dál kontroluje sám
  (`maintenance_open`, `event_running`), klient jen nenabízí příkaz, který by skončil odmítnutím.
- **Kdo změnil stav hlášení se zatím neukazuje.** Tabulka `bug_report` autora změny nemá.
  `gm_audit` ho má jen u změn ze hry, CLI `reports mark` audit nepíše. Přesná odpověď by potřebovala
  sloupec `bug_report.status_changed_by` a migraci (po sloučení další volné číslo, 0012 a 0013 už mají M6.2 a M4.11, tedy např.
  `0014_m4_12_*`), což kolo úprav vzhledu nedělá.
- Protokol, server, databáze, obsah ani nastavení klienta se v kole 3 nemění.

## Dodatek U1 (2026-12-31)

„Nikdy e-mail“ má jednu výjimku: záložku „Uživatelé“ jen pro `admin` ([ADR 0106](0106-admin-sees-accounts.md)).
