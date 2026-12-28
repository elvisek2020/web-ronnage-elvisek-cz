# Ohlášená údržba v klientovi (`apps/client`, P1.2)

> Nejde o herní modul simulace (`packages/sim`), ale o část klienta: pruh s odpočtem nahoře,
> řádky do kanálu Systém v chatu, obrazovka „Probíhá údržba“ s automatickými pokusy o připojení
> a řádek o údržbě na úvodní obrazovce a v seznamu postav. Specifikace:
> [docs/milestones/P1.2.md](../milestones/P1.2.md) §9, rozhodnutí:
> [ADR 0026](../adr/0026-maintenance-telemetry.md), drát: `packages/protocol/src/maintenance.ts`
> (`server_notice`, `MaintenanceInfo`) a `ERROR_CODES.maintenance` (4010). Serverová strana
> (monitor, fáze zóny, drain, SIGTERM): [maintenance.md](maintenance.md).

## Účel

Hráč má vědět, že se server chystá na údržbu, kdy to bude a že o postavu nepřijde. Když údržba
začne, klient nemá hlásit chybu spojení, ale klidně vysvětlit, co se děje, a sám se zkoušet
připojit, dokud server zase nepustí dovnitř. Klient o údržbě nic nerozhoduje: čas, připomínky,
zavření i uložení řídí server, klient jen zobrazuje. Hráč nikdy nevidí volný text operátora,
jen klíče i18n a čísla (`notice.maintenance.*`, `ui.maintenance.*`, `error.maintenance`).

## Soubory

| Oblast             | Soubor (`apps/client/src/`)                                                                                                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Model (bez DOM)    | `ui/maintenance-model.ts` – `countdownOf`, `bannerAfterNotice` / `bannerView` (pruh), `chatLinesForNotice` (chat), `retryText` (obrazovka), `maintenanceNoteOf` (úvod, lobby) |
| Pruh s odpočtem    | `ui/maintenance-banner.ts` – `createMaintenanceBanner` (časovač 1 s, atribut `data-maintenance-banner` na obrazovce světa)                                                    |
| Obrazovka údržby   | `ui/maintenance-screen.ts` – `createMaintenanceScreen` („Zkusit hned“, „Zpět na výběr postav“, odpočet dalšího pokusu)                                                        |
| Řádek úvod / lobby | `ui/maintenance-note.ts` – `createMaintenanceNote`                                                                                                                            |
| Styly              | `ui/styles/maintenance.css` (importuje ho `maintenance-banner.ts`)                                                                                                            |
| Spojení            | `net/connection.ts` – `onServerNotice`, stav `maintenance`, `retryNow()`, `MAINTENANCE_RETRY_MS`, `maintenanceRetryDelayMs`                                                   |
| Zapojení           | `app.ts` (`enterWorld`: pruh, obrazovka, řádky chatu; `maintenanceNote`: meta na pozadí), `ui/screens/world-hud.ts` (`mountMaintenance`, text stavu)                          |
| Úvod a lobby       | `ui/screens/title-screen.ts`, `ui/screens/characters-screen.ts` (volba `maintenanceNote`, jen umístí prvek)                                                                   |

Všechna rozhodnutí jsou v čistém modulu `maintenance-model.ts` a testují se ve Vitestu
v prostředí node (`maintenance-model.test.ts`: odpočet, plurály z `cs.yaml`, řádky chatu,
obrazovka, úvodní řádek, klíče proti `tools/content-build/src/maintenance-i18n-keys.ts`). DOM
soubory jsou tenké a ověřují se v prohlížeči. Chování spojení testuje `net/connection.test.ts`.

## Čas

Server posílá `remainingMs` = jeho `shutdownAt` minus jeho hodiny v okamžiku odeslání. Klient
odpočítává od okamžiku přijetí (`Date.now()` při příjmu + `remainingMs`), takže rozjeté hodiny
prohlížeče nevadí; `shutdownAt` se s hodinami klienta nikdy neporovnává. Stejně úvodní obrazovka:
čas „začne dnes v 22:30“ = čas přijetí odpovědi `GET /api/meta` + `maintenance.remainingMs`.

Minuty nebo sekundy jako server: od 60 000 ms celé minuty zaokrouhlené nahoru, jinak celé sekundy
nahoru, nejméně 1 (`countdownOf`).

## Pruh s odpočtem

- Nahoře uprostřed hned pod kompasem, mezi informačním panelem (vlevo) a minimapou (vpravo).
  Dokud je vidět, obrazovka světa má `data-maintenance-banner` a `maintenance.css` posune rámeček
  cíle a hlášky (`.hud__notice`, `.hud__toast`) o výšku pruhu níž, takže pruh nikdy nezakryje
  kompas, minimapu, rámeček cíle ani chat. V úzkém okně (pod 760 px) jde pod minimapu.
- Řádky: `ui.maintenance.banner_minutes {minutes}` / `banner_seconds {seconds}`, pod tím
  `banner_hint` („Postava se před vypnutím sama uloží.“) a důvod `notice.maintenance.reason.<r>`.
  V poslední minutě má pruh výraznější barvu (`--urgent`).
- `scheduled` odpočet (znovu) spustí, `cancelled` pruh skryje, `closing` a `restarting` přepnou
  na `banner_closing` („Začíná údržba, postava se ukládá…“). Když odpočet doběhne a `closing`
  ještě nepřišel (pozdní poll, zpožděný socket), pruh ukáže `banner_closing` sám.
- Pruh zmizí při přechodu na obrazovku údržby a při odchodu ze světa (je součástí návštěvy světa).
- Čtečky obrazovky: `role="status"`, `aria-live="polite"`.
- S bojovým HUD z M4.8.1 (od M4.9 runové krystaly a lišta 10 pozic dole uprostřed, [client-hud.md](client-hud.md)) se
  pruh nepotká. Skrytý chat (`H`) řádky kanálu Systém nezobrazí a hlášky odznak nezvedají, pruh
  ale zůstává vidět, takže ohlášení hráč nepřehlédne.

**Nová místnost začíná bez pruhu** (i bez stavu na kartě Údržba ve „Správě hry“): okno, které ještě platí, server ohlásí hned po `welcome`,
a o okně zrušeném během výpadku by klientovi už nikdo nic neřekl. Důvod okna se po návratu neopakuje (`NoticeChat.roomChanged`).

**Po obnovení spojení** (krátký výpadek, stejná místnost) server pošle, co by pruh měl ukazovat: běžící okno, nebo `cancelled`, když se zrušilo
nejvýš před minutou (`noticeForReturn`, [maintenance.md](maintenance.md)). Pruh by jinak odpočítal zrušené okno až do „Začíná údržba“ a zůstal tak.

## Řádky do kanálu Systém

Jen přes veřejné `ChatUi.controller.notice(key, params)` (chat UI se v P1.2 nemění).
`chatLinesForNotice` posílá:

- ohlášení (první `scheduled` okna, i když hráč vstoupí až během odpočtu) a důvod jednou za okno
  (okno = `shutdownAt`; změněný důvod se pošle znovu);
- připomínky s více než 10 s do konce (minutové a T−30 s), ale ne každou z posledních 10 sekund
  (ty mění jen pruh);
- `cancelled`, `closing` a `restarting` (stejný druh dvakrát po sobě v jedné místnosti jen jednou).

Klíč řádku je vždy z `MAINTENANCE_NOTICE_I18N_KEYS`; neznámý klíč z drátu klient nahradí klíčem
podle druhu oznámení a z parametrů bere jen čísla (`noticeTextOf`).

## Obrazovka „Probíhá údržba“ a pokusy o připojení

M4.15: po úspěšném připojení zmizí (`fadeOut`, 250 ms), až když je svět za ní zase hotový
([client-render-world.md](client-render-world.md)).

Spojení (`ZoneConnection`) přejde do **režimu údržby**, když server odmítne vstup kódem 4010,
když před zavřením spojení pošle `error` 4010 (údržba v čase T i SIGTERM), nebo když po `error`
4010 spadne socket (pak klient ukončí znovupřipojování SDK k místu odchodem z `onDrop`, protože
server už místo nedrží, a rovnou přejde na pokusy). V režimu údržby:

- stav `{kind: 'maintenance', retryInMs}`; další pokus za `MAINTENANCE_RETRY_MS` (15 s) × 0,8–1,2
  (rozptyl, aby se po údržbě všichni nepřipojili naráz), během pokusu `retryInMs: null`;
- každý pokus je automatický vstup s `resume: true` (ADR 0006 §4), takže nepřevezme postavu,
  kterou mezitím hraje jiné spojení;
- každé další selhání (4010, nedostupný server během restartu, 5xx) režim drží se stejnou
  prodlevou; 4001 (nové nasazení s jiným protokolem) končí jako dosud `outdated` (obnovit
  stránku), 4004 obnoví token (a když to zrovna nejde, čeká se dál, nikdo se neodhlásí), 4005/4006/4007/4008 končí jako dosud;
- `onEnd` se nevolá (údržba není konec spojení jako ban nebo kick); úspěšný vstup režim ukončí
  (`connected`), postava stojí na uložené pozici a server pošle `self`, `vitals` atd. znovu.

`retryNow()` („Zkusit hned“) zruší čekání a hned zkusí vstup; mimo čekání (běžící pokus,
připojeno, zastaveno) nedělá nic. Funguje i při běžném přechodném odpojení.

Obrazovka (`maintenance-screen.ts`) překryje pohled na svět (stav `maintenance` místo hlášky
o odpojení): `screen_title`, `screen_text` („Probíhá údržba, zkus to za chvíli…“), odpočet
`screen_retry_in {seconds}` nebo `screen_retrying` a tlačítka `screen_retry_now` (během pokusu
vypnuté) a `screen_back`. „Zpět na výběr postav“ jde běžnou cestou odchodu ze světa:
`connection.stop()` sleduje `LeaveGate` a seznam postav počká na dokončení odchodu (M4.2 §7.2).
Herní nabídka (`Esc`) dál funguje. Stavový řádek HUD ukazuje „Probíhá údržba“.

## Úvodní obrazovka a seznam postav

Po zobrazení obrazovky klient na pozadí zavolá `GET /api/meta` (chyby ignoruje) a řádek
(`maintenance-note.ts`) ukáže `ui.maintenance.title_scheduled {at}` („Plánovaná údržba serveru
začne dnes v 22:30…“, ICU `{at, time, short}`), když okno začíná dnes podle hodin klienta, jinak
`title_scheduled_date {at}` i s datem („začne 22. 12. 26 v 22:00…“, `{at, date, short} v {at,
time, short}`; okno může být až 24 h dopředu, takže samotný čas by vypadal jako dnešní), nebo
`title_closed`, když je zóna zavřená nebo čas už
na klientovi uplynul; bez okna se řádek nezobrazí. Než odpověď dorazí, platí poslední známá meta
(start aplikace). Tlačítko „Vstoupit“ zůstává zapnuté: vstup do zavřené zóny jen ukáže obrazovku
údržby a klient se připojí sám, jakmile server otevře.

## Texty

Klíče jsou pevné (`tools/content-build/src/maintenance-i18n-keys.ts`), znění v
`content/i18n/cs.yaml` (bloky `notice.maintenance:` a `ui.maintenance:` před `ui.credits`,
`error.maintenance`). Rodově neutrální čeština (projde `findGenderedWording`), plurály
`one`/`few`/`other`. `title_scheduled` říká „dnes“, `title_scheduled_date` přidává datum (okno může být až 24 h
dopředu).

## Ověření v prohlížeči

Snímky pruhu s odpočtem a obrazovky údržby z ruční kontroly patří do
`/private/tmp/claude-501/s/854900531972/scratchpad/p1b/` (mimo repozitář), postup v
[P1.2.md](../milestones/P1.2.md) §13.2: čerstvý účet potvrzený přes vlastní mail sink, vstup do
světa, `maintenance announce --in 2m`, snímek pruhu, zavření, snímek obrazovky údržby,
`maintenance cancel` a klient se připojí sám.

## Známá omezení

- Úvodní obrazovka a lobby se obnoví jen při zobrazení, ne průběžně.
