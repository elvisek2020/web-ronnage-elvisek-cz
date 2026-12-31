# Nabídka „Správa hry“ v klientovi (`apps/client`, M4.10, M4.12, M4.13, M4.15)

> Nejde o herní modul simulace (`packages/sim`), ale o část klienta: panel pro správce hry (role
> `gm` a `admin`) přímo ve hře. Specifikace: [docs/milestones/M4.10.md](../milestones/M4.10.md) §3.3
> a §8.5, [docs/milestones/M4.12.md](../milestones/M4.12.md) §7; rozhodnutí:
> [ADR 0037](../adr/0037-admin-menu.md), [ADR 0045](../adr/0045-admin-tools-ban-bug-inbox.md) (zákaz
> hry ze hry, schránka hlášení chyb) a [ADR 0024](../adr/0024-roles-moderation.md) (role a sankce);
> drát: `packages/protocol/src/admin.ts`, `admin-tools.ts` a `chat.ts` (`gm_command`, `gm_result`);
> server: [gm.md](gm.md), [maintenance.md](maintenance.md), [chat.md](chat.md). Navazuje na
> skořápku ([client-shell.md](client-shell.md): překryvy, pořadí `Esc`, herní nabídka), chat
> ([client-chat.md](client-chat.md): `chat_status`, kanál Systém, `/gm`), události
> ([client-events.md](client-events.md)) a údržbu ([client-maintenance.md](client-maintenance.md)).

## Účel

Správce nemusí psát příkazy `/gm …` do chatu: panel nabízí stejné příkazy klikáním a od M4.12
i to, co chat nemá: zákaz hry (ban) a jeho zrušení, vyhledání hráče podle jména i mimo hru
a schránku hlášení chyb. Klient nic nerozhoduje. Každá akce je `gm_command`, server u každého
příkazu znovu přečte roli z DB (`staffStatusOf`), zapíše audit (`gm_audit`) **před** účinkem
a odpoví `gm_result`. Hráč s rolí `player` panel nevidí a jeho příkaz by server stejně odmítl
(`forbidden`, bez auditu).

## Soubory

| Oblast                 | Soubor (`apps/client/src/`)                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pravidla               | `admin/admin-model.ts` – čisté: `isStaffRole`, `maintenanceAllowed`, `ROLE_RANK`, `isLowerRole`, `ADMIN_TABS`, `toGmWho`, `whoStatus`, `rowActions`, `rowSlots` (kolo 3), `sortWhoRows`, `parseMuteMinutes`, `maintenanceLeadS`, `parseXpFactor`, `announceText`, `searchKey`, `isQuietCommand`, `toAdminGmResult`, `AdminCommandQueue`, `AdminPendingResults`                                                                                                                    |
| Sankce (M4.12)         | `admin/admin-sanctions.ts` – čisté: `toGmPlayer`, `lookupActions`, `lookupBanText`, `lookupMuteText`, `sanctionRow`, `sanctionState`, `actorText`, `lookupName`, `banMissing`, `muteMissing`, `kickMissing` (kolo 3), `durationLabel`, `banDaysLabel`, `mutePresetsOf`, `banPresetsOf`, `muteDialogResult`, `muteSummary`, `banDialogResult`, `optionalReason`                                                                                                                    |
| Historie (kolo 2)      | `admin/admin-history.ts` – čisté: `toGmAnnouncements`, `toGmMaintenanceHistory`, `maintenanceEntryState`, `maintenanceStateText`, `maintenancePresetsOf`                                                                                                                                                                                                                                                                                                                          |
| Hlášení (M4.12)        | `admin/admin-bugs.ts` – čisté: `toGmBugReports`, `toGmBugReport`, `nextNewAfterMark` (kolo 3), stav schránky `BugInbox` a jeho reducer (`inboxAfterPage`, `inboxAfterReport`, `inboxWithFilter`, `inboxWithoutReport`, `inboxDisabled`), `firstPageRequest`, `nextPageRequest`, `isRowDimmed`, `bugBadgeCount`, `bugFilterLabel`, `bugDetailActions`, `ADMIN_BUG_PAGE` (25)                                                                                                       |
| Výběr předmětu (M4.13) | `admin/item-picker-model.ts` – čisté: `PICKER_CATEGORIES`, `pickerCategoryOf`, `pickerItems`, `matchesQuery`, `pickerView`, `parseItemQty`, `pickerIndexAfterKey`                                                                                                                                                                                                                                                                                                                 |
| Katalog                | `admin/admin-catalog.ts` – `bakedAdminCatalog()` z `__ADMIN_CATALOG__` (`adminCatalogOf(bundle)` ve `vite.config.ts`: invaze `{id, nameKey, zone}`, `xpBoostMaxFactor`, od M4.12 `mutePresetsMinutes` a `banPresetsDays`, od kola 2 `maintenancePresetsMinutes` z `content/moderation.yaml` `gm`), `TEST_ADMIN_CATALOG`                                                                                                                                                           |
| Panel                  | `ui/admin/admin-menu.ts` – `createAdminMenu` (překryv, karty, fronta příkazů, výsledky, karta hráče, schránka), `ui/admin/admin-dialogs.ts` (umlčet, zakázat hru, zrušit zákaz, odpojit, dát předmět), `ui/admin/admin-dom.ts` (tlačítka `.admin-btn`, pole, řádky formulářů, volby), `ui/admin/item-picker.ts` a `item-picker.css` (M4.13, výběr předmětu), `ui/admin/admin.css`; jen pro testy `ui/admin/test-dom.ts` (malý falešný DOM, klientské testy běží v node bez jsdom) |
| Přehled úkolů          | `admin/quest-overview.ts` – čisté: `overviewOf` (skupiny a oddíly), `filterOverview`, `levelBands`, `rowAfterKey`, `overviewState` (stav vlastní postavy a proč ne), `overviewGoals`; `ui/admin/quests-panel.ts` (místo karty, první pohled ji stáhne), `ui/admin/quests-tab.ts` a `quests-tab.css` (karta, vlastní chunk), `quests/own-log.ts` (vlastní deník pro toho, komu ho `app.ts` nedává)                                                                                 |
| Uživatelé (U1)         | `admin/accounts.ts`, `ui/admin/accounts-panel.ts`, `ui/admin/accounts-tab.ts` a `accounts-tab.css`, viz [Uživatelé](#uživatelé-u1-jen-admin)                                                                                                                                                                                                                                                                                                                                      |
| Klávesa                | `input/admin-keys.ts` – `adminKeyAction`, `bindAdminKeys` (akce `admin_menu`, výchozí `F10`)                                                                                                                                                                                                                                                                                                                                                                                      |
| Napojení               | `app.ts` (`createAdminMenu` při vstupu do světa, `chat.controller.onStatus` → `setRole`, `onRoom` → `setRoom`, `onServerNotice` → `notice`, `toggleAdminMenu`, `staff`, `adminOpen`), `ui/game-menu.ts` (`admin`), `main.ts` (`bindAdminKeys`)                                                                                                                                                                                                                                    |

## Kdo panel vidí

- Role přichází se zprávou `chat_status` (po `self` a při změně, moderační poll). Panel, položka
  „Správa hry“ v herní nabídce (nad „Zpětná vazba“) i klávesa `F10` fungují jen pro `gm`
  a `admin`. Stisk `F10` hráče se tiše ignoruje.
- Sesazení (nový `chat_status` s rolí `player`) panel hned zavře a zahodí čekající příkazy.
- Karta **Uživatelé** (U1) pro `gm` vůbec neexistuje (`tabsOf`), ani v DOM; s rolí admina přijde a zmizí i v otevřeném okně.
- Karta **Údržba** je jen pro `admin`; `gm` v ní vidí větu `ui.admin.maintenance_admin_only`
  (server by mu stejně odpověděl `admin_only`, auditováno) a pod ní jen pro čtení seznam
  posledních údržeb (kolo 2). Všechno ostatní (včetně zákazu hry
  a schránky hlášení) smí `gm` i `admin`.

## Okno (M4.12 §7.1, §7.2)

- Větší okno s větším písmem: `font-size` = `--shell-font × 1,1`, šířka `min(92vw, 80em)`, pevná
  výška `min(90vh, 50em)`, `vw`/`vh` dělené `--ui-scale` (jinak by při měřítku 1,4 bylo „Zavřít“
  mimo obrazovku); široká tabulka hráčů se posouvá uvnitř karty (kolo 2: 1920 × 1080 ≈ 1502 × 939 px, 1280 × 720 ≈ 1178 × 648 px). Karty
  nepřeskakují; posouvá se jen tělo karty (`scrollbar-gutter: stable` a tenký posuvník v barvách
  okna, takže se obsah při objevení posuvníku neposune), hlavička a karty zůstávají. Pod 900 px šířky okna
  (container query) se schránka, sloupcové formuláře a dvousloupcová pole detailu skládají pod sebe.
- Hlavička: nadpis vlevo, „Zavřít“ vpravo. Řádek výsledku posledního příkazu (jeden řádek, celý
  text v tooltipu) sedí od kola 3 na pravém konci lišty karet, tedy u karty, ke které patří, a na
  720p už netlačí na nadpis (kolo 1 ho přesunulo z vlastního řádku do hlavičky). Kolo 2: výsledek zmizí po `ADMIN_RESULT_OK_MS` (6 s), odmítnutí po
  `ADMIN_RESULT_ERROR_MS` (12 s) a při každém přepnutí karty, takže stará odpověď nestojí pod jinou
  kartou. Po otevření má fokus první karta, ne „Zavřít“ (Enter ani mezerník okno omylem
  nezavřou); šipky ←/→ přepínají karty, Home/End skočí na první/poslední (kolo 4,
  `tabAfterKey`). Karta a její panel jsou provázané (`aria-controls`, `aria-labelledby`). Fokus po otevření nekreslí rámeček (`data-quiet-focus`),
  dokud správce nestiskne klávesu nebo neklikne; rámeček klávesnice je čárkovaný uvnitř karty,
  takže se neplete s aktivní kartou. Karty: **Hráči · Uživatelé (jen admin, U1) · Super režim (M4.15) · Zpětná vazba (odznak) ·
  Oznámení · Události · Úkoly · Boti (M4.19) · Údržba**. `open(karta)` otevře okno rovnou na kartě (fokus dostane její záložka). Patička s větami o banu a auditu zmizela (klíče `help_ban`, `help_audit`
  smazány).
- Jeden vlastní systém tlačítek `.admin-btn` (výchozí sekundární, `--primary` = hlavní odeslání
  formuláře, `--caution` (kolo 3, jantarová) = vratné sankce: Sankce…, Umlčet…, Odpojit…,
  `--danger` (červená) = zákaz hry, Ukončit událost, Zrušit ohlášenou údržbu, `--compact` = akce
  řádků), jedna výška 2,25em pro tlačítka i pole (`.admin-input`, `.admin-select`), karty 2,4em,
  mezera 0,6em mezi prvky a 0,9em mezi skupinami (`.admin__group`); tlačítka řádku formuláře
  mají společnou minimální šířku 9em. Volby délky jsou sekundární tlačítka s `aria-pressed`.
  Vypnuté tlačítko vypadá ve všech variantách stejně (neutrální, bez výplně, šedý text, kurzor
  `not-allowed`). Kolo 3: závažnost je odstupňovaná – potvrzení umlčení a odpojení je jantarové,
  **plné červené je jen potvrzení zákazu hry**; zrušení sankce, dar předmětu a neutrální akce jsou
  zlaté. Uvnitř okna ani dialogů se nepoužívají třídy `.button*` skořápky, takže úpravy skořápky
  (M4.11) okno nezmění.
- Kolo 3: v okně nezůstal žádný ovládací prvek prohlížeče. Výběr (`selectBox`) má vlastní šipku,
  číselná pole nemají šipky prohlížeče, zaškrtávací pole (`adminCheck`) je vlastní rámeček se
  značkou, „Technické údaje“ mají vlastní šipku a výběr předmětu je vlastní seznam (viz Dát
  předmět).
- Řádek formuláře `.admin-form`: popisek nahoře, pod ním jeden řádek `[pole][tlačítka]`, nápověda
  a chyba pod ním; vícesloupcový `.admin-form--cols` (mřížka, tlačítka v posledním sloupci
  zarovnaná doprava a ke spodní hraně polí).
- Dialogy (`.admin-dialog`) jsou další překryvy nad panelem se stejnými třídami, šířka
  `min(92vw, 32em)`, tlačítka vpravo `[Zpět] [Potvrzení]` (kolo 2: „Zpět“, `ui.admin.dialog.back`,
  `data-cancel`, nikdy „Zrušit“ vedle „Zrušit zákaz“). Kolo 3: pod nadpisem dialogu sankce je
  pruh cíle (jméno, role, ve hře / mimo hru, platný zákaz a umlčení s koncem; z řádku nebo z karty
  hráče). Potvrzení je vypnuté, dokud dialog není kompletní, a vlevo od tlačítek je pořád vidět,
  co chybí (`banMissing`, `muteMissing`, `kickMissing`: „Vyber délku zákazu.“, „Napiš důvod
  zákazu.“, „Zaškrtni, že rozumíš zákazu hry natrvalo.“, „Vyber předmět ze seznamu.“); chyba po
  kliknutí už není.

## Ovládání panelu

- Panel je modální překryv (`variant: center`): zavře ho `Esc` (jako horní překryv), tlačítko
  „Zavřít“, klik mimo panel nebo znovu `F10` (M4.14: i z textového pole panelu, protože funkční
  klávesa nic nepíše; s otevřeným dialogem nad panelem `F10` nedělá nic, aby se neztratil text).
  M4.15: panel otevřený z herní nabídky leží nad ní a zavřením se do ní vrátí, otevřený přímo `F10` se
  zavře do hry.
- Příkazy z panelu jdou přes stejnou cestu jako `/gm` v chatu (`ChatController.gm`). Panel je řadí
  do fronty a posílá nejvýš jeden za `ADMIN_SEND_GAP_MS` (550 ms), takže limit serveru 2/s nikdy
  nepřekročí. Dva stejné čekající dotazy jen pro čtení (`who`, stejné vyhledání, stejná stránka
  hlášení) se sloučí.
- Kolo 4: každá odpověď (`gm_who`, `gm_bug_reports`, `gm_bug_report`, `gm_player`) seznam
  překreslí, ale fokus klávesnice zůstane (`keepFocus` v `admin-dom.ts`): fokusovaný prvek uvnitř
  překreslovaného místa najde svého nástupce podle klíčů (řádek hlášení `data-report`, tlačítko
  stavu `data-mark`, akce řádku hráče `data-name` + `data-action`, akce karty `data-action`).
  Když nástupce není (hlášení zmizelo, hráč odešel nebo dostal ban), dostane fokus vybraný nebo
  první řádek, první tlačítko stavu, „Obnovit seznam“, resp. pole jména. Fokus mimo překreslované
  místo se nikdy nebere.
- Kolo 4: nový room (návrat po výpadku, obnovené spojení) při otevřeném panelu se znovu zeptá na
  `who`, první stránku hlášení podle filtru a historii karty na obrazovce. Data, která se teprve
  načítají (historie, detail hlášení), ukazují „Načítám…“ (`ui.loading`), ne „Odesílám…“.
- Řádek výsledku na pravém konci lišty karet (od kola 3; prázdný je neviditelný a místo nezabírá). Ukazuje
  „Odesílám…“, jen když čeká příkaz, který něco mění, a pak přeložený výsledek (zeleně/červeně).
  Úspěch příkazů jen pro čtení (`ADMIN_QUIET_GM_COMMANDS`: `who`, `player_lookup`,
  `bug_reports_list`, `bug_report_show`) řádek nepřepíše (odpovědí jsou data), jejich odmítnutí
  ano. Tyto čtecí příkazy chat do Systému nepíše vůbec ([client-chat.md](client-chat.md)), ostatní
  výsledky v Systému zůstávají jako záznam správce. Párování je podle názvu příkazu v pořadí
  odeslání; nezodpovězený příkaz po 10 s propadne. Odpověď nese i odeslaný příkaz (`take`), takže
  `bug_report_not_found` ví, které hlášení zmizelo.
- Trvalý zákaz odpovídá klíčem `ui.gm.result.banned_permanent {name}` místo `banned {name, days}`
  (`toGmResult` v `chat/chat-net.ts`, panel ho volá přes `toAdminGmResult`).

## Karty

### Hráči

- **Karta „Hosté“** nahoře (G1, `ui/admin/guests-card.ts`, kontrola `admin/admin-guests.ts`): kolik jich je ve hře, kolik nových za 24 hodin a kolik je uložených, a přepínač „Pouštět hosty do hry“.
  Objeví se s první odpovědí `gm_guests`. Přepínač se sám nepřeklopí, ukazuje, co řekl server; druhý stisk před odpovědí žádá totéž. Server bez hostů (`max` 0) má místo přepínače větu. `guests`
  se posílá při otevření panelu až jako poslední a s tlačítkem „Obnovit seznam“, do chatu ani do řádku výsledku nejde (`GUESTS_QUIET_GM_COMMANDS`), odmítnutí v řádku výsledku je.
- Při otevření panelu a tlačítkem „Obnovit“ se pošle `who`; panel se nikdy sám neobnovuje
  (ADR 0037 §4). Odpověď `gm_who` projde kontrolou `toGmWho` a vykreslí tabulku: **Jméno** (se
  štítkem „GM“/„Admin“ u správců a „ty“ u vlastní postavy; samostatný sloupec Role zmizel),
  **Úroveň**, **Oblast**, **Stav** (kolo 2: vždy štítek `.admin__chip` – v pořádku zeleně, umlčeno
  do (celý rok) / natrvalo zlatě, mrtvá postava šedým podkladem; kolo 3: u umlčeného účtu, kterému
  správce smí sankci dát, je hned za štítkem textová akce „zrušit“ = `unmute`), **Akce**. Datové
  sloupce se nezalamují, sloupec Stav dostane zbytek šířky.
- Kolo 3: akce řádku jsou **čtyři pevné sloupce** (`rowSlots`, záhlaví „Akce“ přes `colspan=4`):
  „**Sankce…**“ (`caution`) | Přesunout se (`teleport_to`) | Přivolat (`summon`) | **Dát předmět…**
  (vždy poslední vpravo). Každý řádek má všechny sloupce, takže každá akce je ve všech řádcích na
  stejném místě (změřeno: stejné x ve všech řádcích, `slotColumnsAligned`). Nedostupná akce je
  vypnuté tlačítko s tooltipem proč (`ui.admin.slots.own_hint`, `summon_protected_hint`). Ve
  sloupci Sankce je u stejné nebo vyšší role kurzívou „Chráněno rolí“ (tooltip proč), u vlastní
  postavy „Tvoje postava“. Vlastní řádek: Přesunout se a Přivolat vypnuté, Dát předmět. Stejná nebo
  vyšší role: Přesunout se, Přivolat vypnuté, Dát předmět. Nižší role: všechno. „Sankce…“ má
  tooltip s nabídkou („Nabídne: umlčet, odpojit, zakázat hru“). Přivolat jde od M4.12 jen u nižší
  role (server by jinak odpověděl `protected`).
- **Sankce…** otevře výběr (`openSanctionsDialog`, překryv `menu`, Esc zavře jen jeho): pruh cíle
  (kolo 3) a po řádcích Zrušit umlčení (u umlčeného účtu vždy první, sekundární), Umlčet… a
  Odpojit… (jantarově), Zakázat hru… (červeně), u každé věta, co akce udělá (umlčení platí pro
  celý účet).
  Volba výběr zavře a otevře příslušný dialog (Zrušit umlčení se pošle rovnou). Výběr je překryv,
  ne rozbalovací nabídka, aby Esc zavřel jen jeho a ne celé okno (Esc má jediný posluchač
  v capture fázi, `input/escape-key.ts`).
- **Umlčet…** otevře dialog: volby délky z `AdminCatalog.mutePresetsMinutes` (obsah
  `gm.mute_presets_minutes`, výchozí 15 min, 1 h, 1 den, 7 dní; bez nich rychlé umlčení
  `__GM_CONTEXT_MUTE_MINUTES__`) + „Vlastní“ (1–10 080 min), první volba je předvybraná, důvod
  nepovinný; nad tlačítky shrnutí „Účet postavy X (a všechny jeho postavy) nebude moct psát do
  chatu do <datum čas>“ (`muteSummary`, kolo 2). Samostatné tlačítko rychlého umlčení zmizelo
  (klíč `action_mute_quick` smazán).
- **Zakázat hru…** (dialog = potvrzení): text o odpojení všech postav účtu, volby z
  `AdminCatalog.banPresetsDays` (1, 3, 7, 30 dní) + „Natrvalo“ + „Vlastní“ (1–3 650 dní), **nic
  není předvybrané** (potvrzení je vypnuté, dokud se délka nezvolí), důvod je **povinný**
  (1–120 znaků běžného textu, `ui.admin.ban.reason_required` / `reason_invalid`), tlačítko
  „Zakázat hru“ je plné červené. Nad tlačítky je shrnutí (`banSummary`): „Účet postavy X (a všechny
  jeho postavy) bude mít zákaz hry do <datum čas>.“ / „… natrvalo.“ „Natrvalo“ má **druhý krok**:
  zaškrtávací pole „Rozumím, že zákaz hry natrvalo skončí jen ručním zrušením.“ – bez něj je
  potvrzení vypnuté (`banConfirmEnabled(choice, acknowledged)`). Odešle
  `ban {target, days | null, reason}`.
- **Zrušit zákaz** (v kartě hráče): malé potvrzení → `unban {target}`.
- **Dát předmět…** (M4.13, `ui/admin/item-picker.ts`, `item-picker.css`; pravidla
  `admin/item-picker-model.ts`): hledání, kategorie, seznam a počet. Dialog je široký nejvýš 46em
  a jako celek se nikdy neposouvá, ustupuje jen seznam (1280 × 720: 9 řádků, při měřítku 1,4 pět).
  - **Kategorie** jsou volby v jedné skupině (`role=radiogroup`): Vše, Zbraně, Štíty a runy,
    Hlava, Tělo, Nohy, Ruce, Boty, Spotřební, Suroviny, Ostatní. Odvozují se z katalogu předmětů
    (`type`, `slot`), obsah se kvůli nim nemění; neznámý druh a peníze jsou Ostatní, prázdná
    kategorie se neukáže. Každá volba ukazuje počet shod hledání (místo pro dvě číslice, takže se
    volby při psaní neposouvají; místo pro posuvník má seznam pořád).
  - **Hledání** nerozlišuje velikost písmen ani diakritiku, bere název i id a musí sedět každé slovo.
    Filtruje uvnitř zvolené kategorie; když tam nic není, ale jinde ano, nabídne tlačítko „Hledat ve
    všech kategoriích“.
  - **Řádek:** ikona (malovaná jako v inventáři, M4.15 `itemArt`, i u peněz), název v barvě vzácnosti, povolání
    (jen když předmět není pro všechna), „Od úrovně N“ (od úrovně 2) a vzácnost. Pořadí: kategorie,
    úroveň, vzácnost, název. Kliknutí na řádek nechá fokus v hledání, takže Enter a šipky fungují
    dál. Seznam už nemá strop 60 řádků (dřív poslední předměty chyběly).
  - **Počet:** nejvýš velikost stohu (`maxStack`, nejvýš `GM_GIVE_MAX_QTY`); výbava má pole vypnuté
    s hodnotou 1 a větou „Výbava se dává po jednom kusu.“ Meze serveru se nemění.
  - **Klávesnice:** fokus začíná v hledání; ↑/↓, PageUp/PageDown a při prázdném hledání Home/End
    posouvají výběr, Enter předmět dá (i z pole počtu), Tab přejde na kategorie a tam ←/→ (↑/↓,
    Home/End). Dvojklik na řádek předmět dá také.
  - Kategorie a hledaný text si panel pamatuje, dokud je otevřený (`DialogContext.picker`).
- **Hráč podle jména** (`ui.admin.lookup.*`): pole vpravo v liště bez popisku nad sebou (zástupný
  text „Hráč podle jména (i mimo hru)“ a `aria-label`, takže obě skupiny lišty sedí na jedné
  lince; jméno ověřené jako `CharacterNameRefSchema`, jinak `name_invalid`; nápověda jako tooltip
  a pro čtečky). `player_lookup` → `gm_player` → karta: nadpis „Hráč mimo hru: Jméno“ / „Hráč ve
  hře: Jméno“ se štítky role a „ty“, řádek „Úroveň · třída · účet <8 znaků> kopírovat“ (kolo 2:
  textová akce `.admin__link` zkopíruje odkaz na účet, jen s Clipboard API), štítky stavu (zákaz
  červeně, umlčení zlatě, jinak šedě, celý rok), nejvýš 10 posledních sankcí jako **tabulka**
  (kolo 2, `sanctionRow`): Druh (štítek Zákaz hry červeně / Umlčení zlatě), Období (od – do s celým
  rokem, nebo „– bez konce“), Stav (platí / vypršelo / zrušeno <datum>), Kdo (`actorText`:
  „Jméno (ve hře)“, „konzole (CLI)“, „konzole (CLI, operátor)“), Důvod. Akce podle stejného
  pravidla rolí (`lookupActions`): Umlčet… nebo Zrušit umlčení, Odpojit… (jen ve hře), Zakázat
  hru… nebo Zrušit zákaz. Vlastní účet ani stejná nebo vyšší role akce nemají a karta místo nich
  řekne proč (`ui.admin.lookup.own_note` / `protected_note`). Smazaná postava má u jména štítek
  „smazaná postava“ (`gm_player.deleted`). Když totéž jméno má nebo měl i jiný účet
  (`otherAccounts`), karta na to upozorní (`admin-lookup-reused`) a tlačítky otevře kartu druhého
  účtu; dialogy sankcí pak upozornění opakují (`admin-dialog-reused`) a příkaz nese `account`,
  takže sankce nikdy nejde na jiný účet, než který správce vidí. Karta funguje i pro postavu mimo hru. „Skrýt“ (ne druhé
  „Zavřít“ vedle tlačítka okna) kartu zapomene; neúspěšné vyhledání ji zavře a ukáže důvod.
- Po úspěšném `ban`, `unban`, `mute`, `unmute` nebo `kick` se znovu zeptá `who` a při otevřené
  kartě i `player_lookup` téhož jména (ve frontě, ≥ 550 ms od sebe). Zabanované řádky zmizí při
  příštím `who` (server je odpojil).

### Uživatelé (U1, jen admin)

Lidé za postavami: účty hráčů a hosté, jejich postavy a co mají v batohu a truhlách ([U1](../milestones/U1.md), drát `packages/protocol/src/accounts.ts`). **Je to jediné místo
hry, kde je vidět e-mail.** Karta jen čte: `accounts_list` → `gm_accounts`, `account_show` → `gm_account`, `account_items` → `gm_account_items`, každý dotaz je řádek auditu.

- **Soubory:** `admin/accounts.ts` (čisté: kontrola tří zpráv `toGm…`, dotazy, stránky, věty o poslední návštěvě, co s kým jde udělat, rozložení věcí), `ui/admin/accounts-panel.ts`
  (místo karty, první pohled ji stáhne jako „Úkoly“), `ui/admin/accounts-tab.ts` a `accounts-tab.css` (vlastní chunk). Texty `cs.staff-users.yaml`, klíče `staff-users-i18n-keys.ts`.
- **Nic se nepamatuje.** Všechno drží jen otevřená karta: zavřením okna, ztrátou role, novou místností i odchodem ze světa zmizí i s dotazy ve frontě a s tím, co hledaly
  (`AdminPendingResults.forget`). Do úložiště prohlížeče, chatu, konzole ani zpětné vazby nejde nic. Odmítnutí proto stojí přímo v kartě, ne v řádku výsledku.
- **Seznam:** „Hráči | Hosté“, hledání, pořadí (poslední návštěva, nejnovější účty, nejvyšší úroveň) a stránky po 25. Hledání se posílá Enterem nebo 0,7 s po posledním znaku, nikdy po písmenech; přepnutí hráčů a hostů, pořadí i stránka vezmou s sebou to, co už v poli stojí.
  Řádek: e-mail (host: jméno postavy), role, „ty“, postavy s úrovní, poslední přihlášení, štítky ve hře, zákaz, umlčení, neověřený e-mail; našla-li ho jen smazaná postava, řádek ji jmenuje (`deletedMatch`). Zmizela-li mezitím poslední stránka, karta se zeptá na tu, která je poslední teď (`lastPageOf`). U hostů je nahoře karta „Hosté“ s dveřmi
  (`guests-card.ts`) a v řádku den, kdy host sám zmizí (co už minulo = při nejbližším úklidu). V nízkém okně (pod 800 px) jsou dveře jeden řádek a co dělají, říká `title` přepínače.
- **Poslední přihlášení** server zapomíná s klíčem relace (`REFRESH_TOKEN_TTL_S`, proto text žádné číslo neříká). Karta pak řekne „není známé“ a ukáže poslední hru, nikdy si nic nedomýšlí.
- **Účet:** údaje, umlčení a zákaz (podle pravidla rolí jako karta hráče, `lookupActions`), postavy a společná truhla, smazané postavy dole. Sankce nese jméno postavy a `account`, takže platí
  pro tenhle účet, i když jméno dnes má někdo jiný; účet bez jediné postavy sankci odsud dostat nemůže a karta to řekne. Přesunout se, Přivolat, Dát předmět a Odpojit má jen postava ve hře.
  Po sankci a daru se karta zeptá znovu (skrytá až při návratu).
- **Batoh a truhla** se rozbalí pod postavou, vždy jen jedna. Věci jsou malované ikony v rámečku vzácnosti, název, vzácnost a počet říká `title` (pro prsty podržení) a `aria-label`; na sobě i s místem.
- **Co už není na obrazovce, to se nekreslí.** Účet a věci se poznají podle id. Odpověď `gm_accounts` hledaný text schválně nenese, proto je na cestě vždy nejvýš jeden dotaz na seznam a jeho
  odpověď se pozná podle odeslaného příkazu (`AdminPendingResults.oldest`); změní-li se mezitím přání, odpověď se zahodí a karta se zeptá znovu. Rychlé klikání nechá ve frontě jen poslední účet.
  Bez odpovědi do 13 s to karta řekne a nabídne „Zkusit znovu“.
- Klávesy: ↑/↓, PageUp/PageDown, Home/End v seznamu, ←/→ mezi hráči a hosty. Pod 900 px stojí detail pod seznamem a posouvá se celá karta (nízké okno je nechá vedle sebe), prsty mají aspoň `--tap`.
- Obrázky: scény `accounts-…` v `tools/touch-check` nad vymyšlenými lidmi ([touch-tools.md](../touch-tools.md)).

**Na telefonu** (konec `accounts-tab.css`) má seznam přednost: hledání a volby stojí v jednom řádku, souhrnná čísla chybí a stránkování je na konci seznamu, který posouvá prst.

### Super režim (M4.15)

Zkušební režim **vlastní postavy** pro `gm` i `admin` ([M4.15.md](../milestones/M4.15.md) §6): rychlejší
pohyb (násobek z `AdminCatalog.superSpeedFactor`), nekonečné zdraví a mana, moby zabije jedna rána.

- Soubory: `admin/super-mode.ts` (čistá pravidla: přepínače, příkaz, přepnutí všeho),
  `ui/admin/super-tab.ts` (karta), `ui/admin/super-switches.ts` a `super-switches.css` (přepínače v HUD),
  `net/super-messages.ts` (kontrola `super_state`), `adminSwitch` v `admin-dom.ts`.
- Přepínač (`role="switch"`) ukazuje jen to, co naposledy řekl server (`super_state`, aplikace ho předá
  přes `AdminMenu.setSuper`); sám se nepřepne. Od kliknutí do odpovědi `gm_result` (nejdéle 10 s) je
  zamčený přes `aria-disabled`, aby neztratil fokus. „Vypnout vše“ je aktivní, jen když něco běží.
- Výsledek v hlavičce řekne jen změněný přepínač („Jedna rána: zapnuto“, `superResultText`), do chatu se
  nepíše nic. Celý stav vypíše chat jen po `/gm super`.
- **Tři přepínače v HUD** (`AdminMenu.superSwitches`, `data-testid="hud-super"`) stojí v řádku herní nabídky za tlačítkem zvuku: rychlost, zdraví
  a mana, jedna rána. Správce je vidí **pořád**, i když je všechno vypnuté; hráč nemá ani mezeru a se ztrátou role zmizí. Jedno ťuknutí přepne jednu schopnost
  toutéž frontou příkazů jako karta, zapnuté je jen to, co řekl server (`super_state`). Do odpovědi čeká jen ten přepínač, na který se ťuklo, ostatní dva jdou
  stisknout hned. Zapnutý má plnou ikonu a pod ní svítící čárku, vypnutý jen obrys (nejde tedy jen o barvu), k tomu `aria-pressed`. Popisek (`title`, pro prsty podržení) řekne nejdřív, co přepínač dělá, a pak jak na tom je. Zvýraznění pod
  myší pro prsty neplatí: Safari ho nechá na posledním ťuknutém a vypnutý by vypadal skoro jako zapnutý. Odmítnutí při zavřeném okně řekne
  oznámení. Na kartu „Super režim“ se chodí přes „Správu hry“.
- **Místo vedle kompasu:** řádek je s přepínači delší než 204 px, které kompas nechává volné. Ustupuje se v tomhle pořadí: slova „Herní nabídka“ (zůstane ikona), šířka
  kompasu (`--compass-w`, nejmíň 160 px) a nakonec dostanou přepínače vlastní řádek (`--switches-under`, stavový panel se posune). Všechno je pod `:has(.super-switches:not([hidden]))`,
  u hráče se proto nezmění ani bod.
- **„Půjčená odpověď“ (R3, `ui/admin/answer-card.ts`)** pod přepínači: obě větve povolání vlastní postavy a u každé I až VI, „Vrátit“ vedle stavu. I až III = kolik tlačítek, za tenkou čarou IV až VI = kolik pravidel za nimi (P6), i když se je hráči ještě učit nemohou; co číslo přidá, říká popisek. Jedno ťuknutí = jeden
  `gm_command answer`; svítí to, co server řekl naposled (`ANSWERS.state()`), nic optimistického. Povolání bez větví kartu nemá. Prsty: cíle 44 px, i záložky panelu a „Zavřít“. V chatu žádný příkaz není.
  Kartu přidává funkce `answers` přes `addSuperCard` (`ui/admin/super-cards.ts`): panel staví `app.ts` a funkce nezná.
- Totéž v chatu: `/gm super …` ([client-chat.md](client-chat.md)). Rychlost vstupuje do predikce
  ([client-steer.md](client-steer.md)).

### Zpětná vazba (M4.12 §7.4)

Do verze 20261224.1400 „Hlášení chyb“. Hráči tudy posílají chyby i nápady; příkazy, trasa, tabulka a CLI `reports` si názvy nechaly.

- Kolo 3: v řádku seznamu „bez zachycených chyb“ / „2 zachycené chyby“ (`ui.admin.bugs.captured_errors`)
  místo „0 chyb“; vyřešená hlášení jsou v „Všechna“ jen ztlumená (bez přeškrtnutí). Po „Označit
  jako přečtené / vyřešené“ se samo otevře další nové hlášení (pod ním, jinak nad ním,
  `nextNewAfterMark`) a dostane fokus. „Zobrazeno N z M“ počítá jen řádky, které filtru ještě
  odpovídají. „Technické údaje“ mají vlastní šipku.
- Při otevření panelu se kromě `who` pošle `bug_reports_list {status: 'new', limit: 25}` (odznak
  a výchozí filtr). Odznak na kartě = `counts.new` posledního `gm_bug_reports` / `gm_bug_report`
  (skrytý při 0 nebo neznámém, `aria-label` `ui.admin.bugs.tab_badge {count}`).
- Lišta: „Zobrazit“ s volbami Nová (n) · Přečtená (n) · Vyřešená (n) · Všechna (součet, kolo 2) a „Obnovit“.
  Změna filtru nebo „Obnovit“ = první stránka. Pod seznamem „Zobrazeno N z M“ (`bugFilterTotal`,
  Všechna = součet) a „Načíst starší“ = `before` = id posledního řádku (přidá řádky bez duplicit,
  skryté bez `hasMore`). Pozdní stránka jiného filtru změní jen počty. Šipky ↑/↓ (Home/End)
  v seznamu otevřou předchozí/další hlášení a přesunou na něj fokus (`bugNeighbour`); fokus
  přežije i následné překreslení odpovědí (kolo 4, viz níže).
- Seznam vlevo (≈ 40 %), řádek je tlačítko (klávesnicí dosažitelné): ref (8 znaků), čas, štítek
  stavu (nové = zlatá, přečtené = šedá, vyřešené = zelená), kategorie · postava (`mimo svět`; u smazané postavy její jméno s poznámkou `ui.admin.bugs.character_deleted`) ·
  počet chyb, náhled popisu. Klik → `bug_report_show {id}` → detail vpravo (≈ 60 %); otevření stav
  nemění (ADR 0045 §3). Vybraný řádek má silný zlatý okraj a podklad, vyřešená hlášení jsou
  v „Všechna“ jen ztlumená (bez přeškrtnutí, kolo 3).
- Detail: nadpis „Hlášení ref“ a stav vlevo, tlačítka podle stavu vpravo na stejném řádku (kolo 2;
  nové → přečtené, vyřešené; přečtené → vyřešené, vrátit mezi nová; vyřešené → vrátit mezi nová)
  → `bug_report_mark {id, status}`; hned pod nimi **popis hráče** (zachované zalomení; kolo 1: je nad ohybem i na 1280 × 720), pak
  pole ve dvou sloupcích (odesláno, kategorie, postava, účet (8 znaků, „kopírovat“), místo přes celý řádek,
  verze klienta, stav změněn), sbalené „Technické údaje“ (verze serveru, okno prohlížeče,
  User-Agent, id zóny; od 29. 12. 2026 i co bylo vidět: kamera, postoj a výška podlahy, denní doba, počasí a moře, kvalita, otevřená okna, vybraný tvor, `bugViewRows`) a „Zachycené chyby (n)“. Místo je čitelné (`bugPlace` + světový průvodce
  `__WORLD_GUIDE__`): „Medová louka (Zelená úžlabina), x 102, z 88“; název zóny je text
  `<zóna>.name`, surové id jen jako záložní hodnota a v technických údajích.
  U postavy je úroveň a povolání v době hlášení. **„Otevřít tento pohled“** (jen když hlášení pohled má) otevře v nové kartě režim fotografie na tomtéž místě,
  se stejnou kamerou, světlem a počasím ([client-photo-mode.md](client-photo-mode.md)).
  Odpověď `gm_bug_report` nahradí detail, opraví řádek v seznamu (řádek, který už filtru
  neodpovídá, zůstane ztlumený do příštího obnovení) a počty i odznak.
- Všechny texty z hlášení (popis, User-Agent, zprávy chyb) jdou jen přes `textContent`. E-maily
  ani IP adresy schránka nikdy nedostane (tabulka je neukládá), jen prvních 8 znaků účtu.
- `bug_report_not_found` (hlášení mezitím smazal úklid) řádek i detail odstraní;
  `bug_reports_disabled` ukáže v kartě místo seznamu text výsledku a skryje odznak.

### Oznámení

Popisek „Oznámení pro celou zónu“, pod ním na jednom řádku pole (nejvýš 200 znaků) a „Odeslat
oznámení“ (primární) → `announce {text}`, pod tím nápověda a chyba. Text se před odesláním
zkontroluje stejným `ChatTextSchema` jako na serveru (`ui.admin.announce_invalid {max}`); Enter
odešle. Kolo 2: pod formulářem skupina „Poslední oznámení“ (tabulka Kdy · Kdo · Text, nejvýš 8,
nejnovější první) z `announce_history` → `gm_announcements`; dotaz jde jednou při prvním zobrazení
karty v daném otevření okna a znovu po úspěšném `announce`. Text oznámení jen přes `textContent`.

### Události

- Kolo 3: na širokém okně (container ≥ 1000 px, tedy 720p i 1080p) stojí skupiny Invaze
  a Násobek zkušeností vedle sebe; tlačítka sledují stav: „Ukončit událost“ je zapnuté (červené)
  jen při běžící invazi, „Spustit“ jsou při běžící invazi vypnutá (tooltip proč), „Vypnout ruční
  násobek“ je zapnuté jen při ručně nastaveném násobku (`xpSource: manual`; násobek z rozvrhu tu
  vypnout nejde a stav to řekne).
- Skupina **Invaze** (od R2.3 i řádek za každý řetěz událostí, `chainsOf`; „Ukončit událost“ ukončí nejdřív invazi, pak řetěz): nadpis a vpravo na stejném řádku „Ukončit událost“ (`event_stop`, `danger`,
  vypnuté, když žádná neběží); stav z klientského úložiště událostí (`event_state`); invaze
  z `__ADMIN_CATALOG__` (v pořadí obsahu) s tlačítkem „Spustit“ (`event_start {eventId}`).
- Seznam invazí má řádky s oddělovači, tlačítko „Spustit“ sedí vpravo na řádku své invaze.
- Skupina **Násobek zkušeností**: aktuální stav, popisek pole „Násobek (1–3)“ a zástupný text
  „např. 1,5“, pod ním na jednom řádku pole (1–`xpBoostMaxFactor`, jedno desetinné místo, čárka i tečka,
  `parseXpFactor`), „Nastavit“ (primární, `event_xp {factor}`, i Enter) a „Vypnout ruční násobek“
  (`event_xp {factor: null}`). Bez části `events` v obsahu se skupina nezobrazí.

### Úkoly

Přehled všech úkolů hry pro `gm` i `admin` (poznámka majitele 5fb5b4d0). **Jen čte:** žádný příkaz, žádná zpráva, server o ní neví. Prozrazuje celý příběh, proto nikam
jinam než do tohohle panelu nepatří.

- **Odkud:** katalog klienta `virtual:ronnage-quests` (tentýž chunk jako okno Úkoly) a vlastní deník `QuestLogStore`. Panel staví `app.ts`, které mu o úkolech nic nedává,
  proto deník drží `quests/own-log.ts` (zapisuje `ui/quests/quests-ui.ts`, jeden na stránku, jako `npc/presence.ts`). Karta je vlastní chunk i se stylem a stáhne se až
  s prvním pohledem na ni; když to nejde, řekne to a nabídne „Zkusit znovu“.
- **Skupiny**, každý úkol právě v jedné: **Hlavní linie** (oddíl = kapitola, v pořadí příběhu), **Vedlejší** (otevře je jen úroveň; oddíl = kraj zadavatele podle
  `regionOf`, kdo chodí, je „Na cestách“), **S podmínkou** (vedlejší úkol, který čeká na jiný úkol nebo patří jednomu povolání; oddíl = nejbližší úkol hlavní linie, po kterém se
  otevře) a **Zakázky** (oddíl = tabule, s počtem na den a stropem úrovně). Mimo hlavní linii jdou oddíly i řádky podle úrovně.
- **Řádek:** název, úroveň, zadavatel s místem, stav a pod ním důvod, proč to nejde. **Stránka** vpravo navíc shrnutí, co ho otevře, kroky a cíle (u rozdělaného s postupem),
  odměna (zkušenosti, body dovedností, zlaťáky, věci; výběr ukazuje kusy **všech** povolání), co navazuje, a id úkolu pro CLI. Jméno jiného úkolu na stránce vede na jeho řádek,
  i když ho filtr právě skrývá (filtr se pak zruší).
- **Stav vlastní postavy** (`overviewState`): hotovo, k odevzdání, rozdělané, jde vzít, zatím ne, už ne (zakázka pod úrovní postavy), jiné povolání (nikdy), nezjištěno (deník je zavřený). Rozhodují
  tytéž funkce jako na serveru (`questAvailability`, `contractAvailability`, `contractsOfDay`, `isReady`), důvody jen říkají nahlas, co v nich neprošlo. Test nad skutečným obsahem hlídá, že
  „zatím ne“, „už ne“ i „jiné povolání“ má vždycky důvod.
- **Hledání** bez diakritiky, sedět musí každé slovo, v názvu, id, jménech a místech lidí, cílech i odměnách. Výběr úrovně je po pěti. Čísla u skupin ukazují, co ve které
  nechalo hledání a úroveň, ať je zvolená kterákoli.
- **Plynulost:** všechny řádky se postaví jednou, filtr je jen skrývá a změna deníku jen přepíše stavy. Posun ani fokus se proto za běhu nehnou.
- Otevře se na dalším kroku vlastního příběhu. Klávesy: ↑/↓, PageUp/PageDown, Home/End v seznamu, ↑/↓ i z hledání (fokus v něm zůstane), ←/→ mezi skupinami. Prsty mají všude
  aspoň `--tap`. Fokus se po otevření do hledání nedává, na tabletu by vyskočila klávesnice.
- Texty `content/i18n/cs.staff-quests.yaml`, povinné klíče `staff-quests-i18n-keys.ts`.

### Boti (M4.19)

Boti serveru ([bots.md](bots.md), [M4.19.md](../milestones/M4.19.md) §4): `gm` se dívá (ovládání je vypnuté), mění jen `admin`.
Soubory: `admin/admin-bots.ts` (čistá pravidla), `ui/admin/bots-tab.ts` a `bots-tab.css` (karta), `net/bots-messages.ts` (kontrola
`gm_bots` a `gm_bots_reports`).

- **Živá čísla** posílá server sám každé 2 s, dokud o ně panel stojí: `bots_watch {on: true}` při zobrazení karty, `false` při
  jejím opuštění nebo zavření okna. Je to jediná výjimka z pravidla, že se panel sám neobnovuje: jeden řádek auditu za otevření.
- **Běžící zátěžový test se sleduje až do konce, i se zavřeným oknem** (správce při něm hraje): konec oznámí hláška ve světě
  (`ui.admin.bots.load_ended`, 9 s), v otevřeném okně řádek výsledku, a vždy zůstane i řádek v chatu na kartě Systém. Když zpráva o testu nepřijde do pěti stavů, sledování skončí.
- Server bez `BOTS_SERVICE_TOKEN` (`enabled: false`): jen věta, jak boty zapnout.
- **Nahoře to, co se děje teď:** věta „Ve hře 3 lidé a 27 botů“, pod ní za každou postavu jeden dílek (člověk zlatý a vyšší, bot, kdo teprve přijde jen obrysem, volné místo tečkou) a
  proč je to tak (`storyOf`: přicházejí, odcházejí, je plno, místo se drží pro člověka, který odešel, mimo dobu, test, začínají znovu). Když služba botů
  neodpovídá, je to jako první výrazně nad tím.
- **Jediné číslo: „Nejvíc postav ve hře“** (lidé a boti dohromady, 1–50; `bots_life.count`, [bots.md](bots.md#lidé-mají-přednost)): − a +, pole a volby 10 až 50 na jedno ťuknutí. „Kdy a kde“ (denní doba,
  automatický konec, kraje; nic vybraného = podle úrovně bota) je složené a na jednom řádku říká, co platí. Přání se posílá vždy celé
  tlačítkem „Pustit boty do hry“, za běhu „Uložit změny“. Co správce rozepsal (`LifeDraft`), nové stavy nepřepíšou; po uložení se formulář řídí
  serverem. Konec, který už běží, se při uložení jiné změny posílá jako zbývající čas (`keep`). „Poslat boty domů“ je nechá odejít po jednom.
- **Jednou za čas:** „Začít znovu…“ (`bots_reset`, vždy s otázkou, co se stane a kdy se boti vrátí, `backOf`; [bots.md](bots.md#začít-znovu)) a „Odvolat hned“ (`bots_stop all`).
- **Zátěžový test je složený dole.** Počet (2–50) a délka (5–60 minut, předvolených 15); „Spustit test“ a „Zastavit test“ stojí na stejném místě. Bez služby je
  spuštění vypnuté. Hrají-li i jiní (`players`, podle `state.playerCount` bez botů), panel se nejdřív zeptá. Když test začne, karta se sama rozbalí a ukazuje kroky a zbývající čas;
  krok je i v jejím složeném řádku. `bots_stop` předbíhá frontu příkazů.
- **Z hotových testů jen poslední:** věta, jestli server stíhal a s jakou rezervou (`reportVerdict`: podle p99 nejtěžšího kroku; do 50 %
  velká rezerva, do 80 % stíhal, do 100 % jen tak tak), pod ní složená „Čísla po krocích“ (tabulka, tick od 80 % svého času jantarový, přes něj červený) s vysvětlivkami a „Zkopírovat jako
  text“: hlavička a řádky s tabulátory (vloží se do tabulkového procesoru), beze jmen. Server posílá také jen ten poslední.
- **Dole stav služby**, její verze, kolik botů má být, kolik právě vstupuje a chyby za 10 minut.
- Kde boti a hráči právě jsou, ukazuje správci atlas ([client-world-map.md](client-world-map.md), „Všechny postavy“), ne panel.
- V kartě **Hráči** stojí boti až za hráči se štítkem „bot“ a počítají se zvlášť; jde se k nim přesunout a přivolat je,
  sankce ani dárky nemají.

### Údržba (jen admin)

Stav okna nahoře, pod ním `.admin-form--cols`: „Za kolik minut“ (pole s jednotkou „min“,
1–1440 → `inS = minuty · 60`)
a „Důvod“ (bez důvodu, nová verze hry, oprava chyby, údržba databáze, údržba serveru) ve dvou
sloupcích v poměru 1 : 2 a vpravo „Ohlásit údržbu“ (primární, `maintenance_announce {inS, reason?}`) a „Zrušit
ohlášenou údržbu“ (`danger`, `maintenance_cancel`, vypnuté, když nic ohlášeno není). Stav okna
(`maintenance_scheduled {at}`, `maintenance_none`) panel odvozuje ze zpráv `server_notice`
(`bannerAfterNotice`). Odpovědi `maintenance_open {at}`, `no_maintenance`, `maintenance_disabled`
a `admin_only` mají vlastní texty. Kolo 2: pod formulářem „Rychlá volba“ (5 minut, 10 minut,
30 minut, 1 hodina z `gm.maintenance_presets_minutes`, `aria-pressed` podle hodnoty pole)
a nápověda „nejméně 1, nejvýš 1 440 (24 hodin)“; pod skupinou „Poslední údržby“ (tabulka Začátek
údržby · Důvod · Stav (naplánovaná, probíhá, zrušená <datum>, proběhla) · Ohlášeno (kdy, kdo),
nejvýš 6) z `maintenance_history` → `gm_maintenance_history`, jednou při prvním zobrazení karty
a znovu po úspěšném `maintenance_announce` / `maintenance_cancel`; vidí ji i `gm`. Kolo 3: stav
okna má stejný formát data jako tabulky („22. 12. 2026 18:56“, `ui.admin.state_hints.maintenance_scheduled`),
„Ohlásit údržbu“ je při ohlášené údržbě vypnuté (tooltip: nejdřív zrušit), štítek „naplánovaná“
je zlatý (informace), červený jen „probíhá“; „Rychlá volba“ má popisek nad volbami a výběr důvodu
vlastní šipku.

## Texty

U1: `content/i18n/cs.staff-users.yaml`, povinné klíče `staff-users-i18n-keys.ts`. M4.19: `content/i18n/cs.bots.yaml`, povinné klíče `tools/content-build/src/bots-i18n-keys.ts`.

Bloky `ui.admin.*` (M4.10) a `ui.admin.bugs|lookup|ban|duration.*` (M4.12),
`ui.keybind.action.admin_menu` a `ui.gm.result.*` těsně před `ui.credits` v
`content/i18n/cs.yaml`, genderově neutrálně; povinné klíče hlídají
`tools/content-build/src/loot-admin-i18n-keys.ts` a `admin-tools-i18n-keys.ts`. M4.12 smazalo
`ui.admin.help_ban`, `help_audit`, `action_mute_quick`, `col_role`, `mute_minutes` a přidalo
`ui.admin.own_tag`, `mute_confirm`, `kick_confirm`, `give_confirm`, `ui.admin.ban.reason_invalid`
a `ui.admin.ban.duration_required`; „Přesunout se k postavě“ je v řádku „Přesunout se“. Kolo 1
přidalo bloky `ui.admin.sanctions.*` (výběr Sankce…) a `ui.admin.form.*` (popisek a zástupný text
násobku) a klíče `ui.admin.bugs.shown|list_label|value_place_area|field_zone_id|field_errors_count|
tech_details`, `ui.admin.lookup.by_gm|by_cli|by_cli_operator|placeholder|card_online|card_offline|
details|hide|hide_label`, `ui.admin.ban.summary_until|summary_permanent|permanent_ack`; „Načíst
další“ je „Načíst starší“. `ui.admin.lookup.summary` a `ui.admin.lookup.name` zůstaly v katalogu
(povinné klíče), panel je už nepoužívá. Kolo 2 přidalo bloky `ui.admin.dialog|mute|tools|
maintenance_form|history.*`, klíče `ui.admin.sanctions.tooltip|short_*|rank_protected*`,
`ui.admin.lookup.details_short|account_label|own_note|protected_note|muted|muted_permanent`
a `ui.gm.result.announce_history|maintenance_history`, smazalo mrtvé
`ui.admin.lookup.summary|details|history_from|history_until|history_forever|history_revoked|
history_by|history_reason|by_gm|by_cli|by_cli_operator` a datum ve vlastních klíčích M4.12 je
s celým rokem (`{at, date, medium}`). Kolo 3 přidalo bloky `ui.admin.slots.*` (pevné sloupce
akcí), `ui.admin.confirm_needs.*` (co chybí k potvrzení), `ui.admin.state_hints.*` (proč je
tlačítko vypnuté, stav údržby a násobku), `ui.admin.pick.*` (seznam předmětů) a klíč
`ui.admin.bugs.captured_errors`; věty výběru sankcí o umlčení mluví o účtu. M4.13 přidalo blok
`ui.admin.picker.*` (`play-comfort-i18n-keys.ts`) a smazalo `ui.admin.give_qty`;
`ui.admin.give_no_match` zůstává pro hledání bez shody v celém katalogu.

## Testy

- `admin/admin-model.test.ts` (viditelnost, `toGmWho`, řazení, stav, akce řádku podle role
  a vlastního řádku včetně „přivolat jen nižší“ a banu, „Dát předmět“ vždy poslední, karty, převod
  minut na `inS`, minuty umlčení, násobek, text oznámení, klíč hledání, invaze, fronta
  s odstupem 550 ms a slučováním čtecích dotazů, párování výsledků s předáním příkazu, „čeká“ jen
  u měnících příkazů, pravidlo rolí, tiché příkazy, klíč trvalého zákazu).
- `admin/accounts.test.ts` (kontrola zpráv, host bez adresy, dotazy podle schématu, stránky, sankce a akce, věci), `ui/admin/accounts-tab.test.ts` (hledání, co stojí v poli při přepnutí, zmizelá poslední stránka, smazaná postava, jeden dotaz naráz, prázdno,
  odmítnutí a ticho, hosté, klávesy a fokus, cizí odpověď, batoh, truhly, zapomenutí); „Uživatelé“ v `ui/admin/admin-menu.test.ts` (jen admin, ztráta role, zavření, sankce, nová místnost).
- `admin/quest-overview.test.ts` (skupiny, co na co čeká, filtr, úrovně, klávesy, stavy a důvody; nad skutečným obsahem je každý úkol právě jednou),
  `ui/admin/quests-tab.test.ts` (řádky, filtr, klávesy, odkaz na jiný úkol, změna deníku), `ui/admin/quests-panel.test.ts` (stažení s prvním pohledem, neúspěch a nový pokus).
- `admin/item-picker-model.test.ts` (M4.13: kategorie, pořadí, hledání bez diakritiky, počty
  u kategorií, počet podle stohu, klávesy; nad skutečným katalogem z `content/dist` je každý předmět
  právě v jedné kategorii a „hul“ najde hole).
- `admin/admin-sanctions.test.ts` (kontrola `gm_player`, akce karty podle role, vlastního účtu
  a stavu ve hře, texty zákazu a umlčení, řádek tabulky historie, jméno, popisky délek 15 → minuty,
  60 → hodiny, 1440 → dny, 90 → minuty, předvolby z katalogu a mezí, ověření dialogů umlčení
  a zákazu: vlastní meze, povinný důvod, žádná výchozí délka zákazu; kolo 1: `banSummary`, druhý
  krok trvalého zákazu; kolo 2: `sanctionRow`, `sanctionState`, `actorText` místo dřívějšího
  `sanctionLine` / `sanctionSource`).
- `admin/admin-bugs.test.ts` (kontroly obou zpráv, reducer: stránka 1 nahradí, další přidá bez
  duplicit, zastaralá stránka a jiný filtr, `gm_bug_report` opraví řádek a počty, ztlumení,
  zmizelé hlášení, vypnutá schránka, odznak, popisky filtrů, tlačítka detailu, místo `bugPlace`
  s oblastí ze světového průvodce, `bugFilterTotal`, `bugNeighbour`, náhled).
- `ui/admin/admin-menu.test.ts` (DOM na malém falešném DOM: pořadí karet, žádná patička, každé
  tlačítko je `.admin-btn` / karta / řádek hlášení a žádné `.button*`, oznámení na jednom řádku,
  násobek s oběma tlačítky, „Ukončit událost“ v řádku nadpisu, údržba `.admin-form--cols`, první
  dotazy po otevření, odznak, akce řádků na jednom řádku se „Sankce…“ a výběrem, fokus na první
  kartě a řádek výsledku v hlavičce, dialog zákazu bez výchozí délky, s povinným důvodem
  a shrnutím, trvalý zákaz s potvrzením, dialog umlčení s předvolbou, karta hráče mimo hru
  („Skrýt“, nadpis, zdroj sankce) a dotazy po sankci, schránka: seznam, detail s popisem před
  poli, označení, ztlumení, odznak, „Zobrazeno N z M“, další stránka, vypnutá schránka; kolo 2:
  „Zpět“ a červené potvrzení všech sankcí, shrnutí umlčení, „Chráněno rolí“ a štítky stavu,
  mizení výsledku a vyčištění při přepnutí karty, „Všechna (součet)“, historie oznámení a údržeb
  jednou za otevření a po změně, rychlá volba údržby, karta vyšší role s vysvětlením; kolo 3: pevné
  sloupce akcí s vypnutými tlačítky a důvodem, výběr sankcí podle závažnosti a s pruhem cíle,
  „zrušit“ u umlčeného řádku a „Zrušit umlčení“ první ve výběru, řádek výsledku v liště karet,
  zákaz s viditelným „co chybí“, jantarové potvrzení umlčení a odpojení, další nové hlášení po
  označení, M4.15: super režim podle serveru, zámek do odpovědi, „Vypnout vše“, otevření na kartě;
  „Ohlásit údržbu“ vypnuté při ohlášené údržbě,
  „Vypnout ruční násobek“ vypnuté bez ručního násobku; M4.13: výběr předmětu – řádek, ↑/↓ a Enter,
  výbava jen po jednom kusu, kategorie šipkami, „Hledat ve všech kategoriích“, zapamatování).
- Kolo 3 v čistých modulech: `rowSlots` (admin-model), `banMissing` / `muteMissing` /
  `kickMissing` (admin-sanctions), `nextNewAfterMark` (admin-bugs).
- M4.19: `admin/admin-bots.test.ts` (přání, časy, buňky a text zprávy), `net/bots-messages.test.ts`, „Boti“
  v `ui/admin/admin-menu.test.ts` (sledování, rozepsaný formulář, dotaz před testem, pořadí zastavení, konec testu se zavřeným
  oknem, řádky botů); ukázkové zprávy `admin/bots-fixture.ts`.
- `admin/admin-history.test.ts` (kolo 2: kontroly obou zpráv historie, stavy okna údržby,
  předvolby z katalogu a mezí).
- `chat/chat-controller.test.ts` (tiché výsledky se do Systému nepíšou, sankce ano, trvalý zákaz
  s vlastním klíčem), `input/admin-keys.test.ts`, `ui/escape.test.ts`,
  `settings/settings-store.test.ts` (beze změny). Vzhled se ověřuje v prohlížeči (snímky v M4.12.md
  §11).

## Omezení

- Akce jen v aktuální zóně (zóna je jedna); `online` v kartě hráče = člen této zóny.
- Seznam hráčů je snímek z okamžiku dotazu (`who` je auditovaný jako každý příkaz, proto se panel
  sám neobnovuje); totéž schránka hlášení (obnoví se při otevření a tlačítkem „Obnovit“).
- `/gm who` ani `/gm ban` v chatu klient nemá: seznam je jen v panelu a zákaz hry jen přes dialog
  s potvrzením (překlep v řádku chatu nesmí zabanovat, ADR 0045 §4).
- Nahlášení hráčů (`player_report`, M4.7) v panelu zatím nejsou (CLI `moderation reports`).
