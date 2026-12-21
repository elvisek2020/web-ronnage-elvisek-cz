# ADR 0018: Obnova hesla e-mailem (P1)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Navazuje na:** ADR [0005](0005-auth-sessions.md), [0011](0011-email-verification.md)
- **Specifikace:** [docs/milestones/P1.md](../milestones/P1.md) §3

> Čísla ADR 0016–0019 zůstala volná pro souběžné větve (M4.5 orientace a ovládání, grafika),
> aby se při slučování nepotkala dvě různá rozhodnutí pod stejným číslem.

## Kontext

Produkce běží a zapomenuté heslo dnes znamená ztracený účet i postavy: obnova hesla neexistuje
a registrační obrazovka to hráčům výslovně říká. Od M4.1 umí server posílat e-maily (nodemailer,
SMTP z prostředí, dev mail sink) a má ověřený vzor jednorázových tokenů v odkazu. Potřebujeme
rozhodnout, jak obnova vypadá, aby neprozradila existenci účtu, nešla zneužít k zahlcení cizí
schránky a aby po ní útočník s ukradenou relací ztratil přístup.

## Rozhodnutí

1. **Dva endpointy bez přihlášení:** `POST /api/auth/password-reset/request {email}` a
   `POST /api/auth/password-reset/confirm {token, password}`. Oba bez CSRF hlavičky (nepracují
   s cookie; tajemstvím je token, resp. nic).
2. **Žádné prozrazení účtu.** `request` odpoví vždy `204` – pro existující účet, neznámou adresu,
   adresu ve špatném formátu, zablokovaný účet i účet nad limitem. Odpověď odchází **před** prací
   (dohledání účtu, vydání tokenu a odeslání běží na pozadí), takže ani doba odpovědi nic
   neprozradí. Jediná jiná odpověď je `429` z limitu na IP (ten se o účtu nic nedozví)
   a `400 invalid_request` pro tělo špatného tvaru. Registrace dál vrací `email_taken`
   (ADR 0005 §7); sjednocení s ní je mimo rozsah.
3. **Token jako u ověření e-mailu:** 32 náhodných bajtů (base64url, 43 znaků), v nové tabulce
   `password_reset_token` jen SHA-256. Platnost `PASSWORD_RESET_TTL_S` (výchozí **1 h**, rozsah
   10 min – 24 h), jednorázový, nový odkaz smaže nepoužité starší (platí jen nejnovější). Vlastní
   tabulka místo sloupce „účel“ v `email_verification_token`: sémantika M4.1 zůstává netknutá
   a obě tabulky se dají čistit nezávisle. Použitý odkaz je prostě neplatný
   (`400 reset_token_invalid`, na rozdíl od `already_verified` u ověření). Prošlý odkaz vrací
   `410 reset_token_expired`.
4. **Odkaz s tokenem ve fragmentu:** `${PUBLIC_BASE_URL}/reset-password#token=…`. Stejně jako
   u ověření (ADR 0011 §5) se token nedostane do access logu nginx ani proxy a do Referer, SPA ho
   hned odstraní z adresního řádku a pošle ho POSTem spolu s novým heslem. Otevření odkazu nic
   nemění (poštovní skenery).
5. **Limity:** na IP `passwordResetRequestPerIp` 10 za 10 min a `passwordResetConfirmPerIp`
   20 za 10 min (součást `HttpRateLimits`, násobí je `HTTP_RATE_LIMIT_SCALE`). Na účet vlastní
   `PASSWORD_RESET_COOLDOWN_S` (60 s) a `PASSWORD_RESET_MAX_PER_DAY` (5 za 24 h), nenásobené
   a oddělené od limitů ověřovacích e-mailů. Odmítnutí limitem na účet je tiché (pořád `204`),
   takže schránku oběti nejde zahltit a limit nic neprozradí.
6. **Potvrzení v jedné transakci:** formát tokenu a pravidla hesla (stejná jako při registraci,
   `checkPassword` v `@ronnage/protocol`: 10–128 znaků, bez ořezu a normalizace) se kontrolují
   před přístupem k DB. Pak `peek` tokenu bez zámku (neplatný token nestojí výpočet argon2id),
   výpočet hashe (argon2id, stejné parametry jako registrace) a transakce: zámek řádku tokenu,
   nová kontrola, `used_at`, nové `password_hash` (+ `version`), smazání ostatních nepoužitých
   tokenů obnovy, **zneplatnění všech refresh tokenů účtu** (`session.revoked_at`) a smazání
   nepoužitých ověřovacích tokenů. Úspěch vrací `204`; klient pošle hráče na přihlášení novým
   heslem (žádné automatické přihlášení: nic se nerozhoduje podle toho, kdo odkaz otevřel).
   Úspěch také vynuluje počítadlo neúspěšných přihlášení té adresy, aby nové heslo fungovalo hned.
7. **Obnova hesla potvrzuje e-mail.** Kliknutí na odkaz z e-mailu dokazuje vládu nad schránkou
   stejně jako ověřovací odkaz, proto confirm nastaví `email_verified_at`, pokud ještě nebyl.
   Hráč, který si heslo obnoví dřív, než potvrdil registraci, tak nemusí čekat na druhý e-mail.
8. **Zablokovaný účet** (`banned_until` v budoucnu) odkaz nedostane (tiše, `204`); obnova blokaci
   neobchází, přihlášení ji kontroluje dál.
9. **Bez pošty bez obnovy.** Když server nemá transport (`mailer.transport === 'disabled'`,
   tj. produkce s vypnutým ověřením a bez SMTP), `GET /api/meta` řekne
   `passwordReset.enabled: false` a klient odkaz „Zapomenuté heslo?“ nezobrazí. Endpoint
   `request` přesto odpoví `204`.
10. **E-mail** má stejnou podobu jako ověřovací (text + HTML, tlačítko i čitelný odkaz, platnost,
    rodově neutrální čeština z `email.reset.*`, `kind: reset_password`). Token, odkaz ani celá
    adresa se nelogují; log režim (vývoj bez SMTP) vypíše odkaz jen mimo produkci.
11. **Úklid:** použité a prošlé tokeny obnovy smaže úklidová úloha serveru (`HOUSEKEEPING_INTERVAL_S`,
    po 24 h od použití nebo vypršení).
12. **Protokol:** jen HTTP a aditivně (nové cesty, chyby `reset_token_invalid` a
    `reset_token_expired`, pole `MetaResponse.passwordReset` s výchozí hodnotou). WebSocket zprávy,
    join ani stav se nemění, `PROTOCOL_VERSION` zůstává. Migrace `0004_p1_password_reset_bug_report`.
13. **Epocha přihlašovacích údajů (doplněno po revizi).** Samotné `UPDATE session SET revoked_at`
    nestačí: přihlášení, které ověřuje _staré_ heslo právě ve chvíli, kdy obnova commitne, vloží
    relaci až po zneplatnění, a rotace refresh tokenu, která drží zámek starého řádku, vloží
    nástupce, kterého zneplatňující `UPDATE` (READ COMMITTED) neuvidí. Obě relace by se daly
    obnovovat donekonečna. Proto `account.credentials_epoch` (obnova hesla ho zvýší, ověření
    e-mailu ne) a `session.credentials_epoch`: přihlášení uloží epochu účtu přečtenou _před_
    ověřením hesla, rotace ji zkopíruje z předchůdce a `refresh` rodinu zneplatní (`401
session_expired`), když epocha relace nesedí s účtem. Obnova zamyká účet `FOR NO KEY UPDATE`
    (ne `FOR UPDATE`), aby kontrola cizího klíče souběžného vložení relace nečekala na obnovu
    a nevznikl deadlock. Migrace `0005_p1_credentials_epoch` (výchozí 0, stávající relace platí dál).

## Důsledky

- Zapomenuté heslo už neznamená ztracený účet. Útočník, který ovládl relaci (ukradená cookie)
  nebo zná staré heslo, o ni po obnově hesla přijde, i když se jeho přihlášení nebo rotace s obnovou
  časově překryje (bod 13).
- **Známé omezení:** access token (JWT, 15 min) zůstává platný do vypršení a otevřené spojení se
  zónou se po obnově hesla neukončí. Texty pro hráče to říkají přesně (`email.reset.intro`,
  `ui.reset.text`: přihlášení na ostatních zařízeních přestanou platit nejpozději do několika
  minut, už běžící hra ve světě se sama neukončí), nesmí slibovat okamžité odhlášení všude. Okamžité odpojení všech spojení účtu by vyžadovalo seznam
  zneplatněných tokenů nebo zprávu do zónové room; přidá se s GM nástroji (M4.7), pokud bude
  potřeba.
- Limity jsou v paměti procesu jako ostatní (ADR 0005); více procesů bude potřebovat sdílené
  úložiště (M11).
- Druhý druh e-mailu zvyšuje závislost na SMTP relayi; jeho výpadek obnovu zablokuje (metrika
  `ronnage_mails_sent_total{kind="reset_password",result="error"}`).
