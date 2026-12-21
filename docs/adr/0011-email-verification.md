# ADR 0011: Ověření e-mailu při registraci (M4.1)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Navazuje na:** ADR [0003](0003-deployment-topology.md), [0005](0005-auth-sessions.md),
  [0006](0006-zone-presence.md)
- **Specifikace:** [docs/milestones/M4.1.md](../milestones/M4.1.md)

## Kontext

Po prvních registracích na produkci chceme, aby účet potvrdil svůj e-mail odkazem a bez toho
nešlo pokračovat. ADR 0005 s ověřením nepočítal (nebylo SMTP). Účet se dnes založí, přihlásí,
vytvoří postavu a vstoupí do zóny bez jakékoli kontroly adresy. Potřebujeme rozhodnout, kde se
ověření vynucuje, jak vypadá token, jak server posílá poštu z kontejneru v interních sítích a jak
zůstanou zelené E2E testy a boti, kteří zakládají desítky účtů.

## Rozhodnutí

1. **Účet vzniká neověřený.** Nový sloupec `account.email_verified_at` (null = neověřeno).
   Migrace `0002_m4_1_email_verification.sql` ho přidá bez výchozí hodnoty, takže i dřívější účty
   jsou neověřené a musí se potvrdit (při dalším přihlášení jim server odkaz pošle sám, viz bod 4).
2. **Co neověřený účet smí:** přihlásit se, obnovit a ukončit session, přečíst `GET /api/auth/me`,
   nechat si poslat nový odkaz a ověřit token. Nesmí nic dalšího: `GET`/`POST /api/characters`
   vrací `403 email_not_verified` a join do zóny `onAuth` odmítne novým kódem
   **`4007 email_not_verified`** (kontrola hned po access tokenu, před načtením postavy).
   Přihlášení neověřeného účtu záměrně funguje, aby klient věděl, komu ukázat obrazovku „Potvrď
   e-mail“. Stav se čte z DB při každém dotazu (`EmailVerificationGate`), ne z JWT: po potvrzení
   platí okamžitě bez nového tokenu a starý token nemůže nést zastaralý stav. Jeden indexovaný
   dotaz na účet navíc u seznamu postav a u joinu je zanedbatelný.
3. **Token:** 32 náhodných bajtů z `node:crypto` (base64url, 43 znaků), v tabulce
   `email_verification_token` jen jeho SHA-256 (stejně jako refresh tokeny). Platnost
   `EMAIL_VERIFICATION_TTL_S` (výchozí 24 h), jednorázový (`used_at`). Vydání nového tokenu smaže
   nepoužité tokeny účtu, takže platí vždy jen nejnovější odkaz. Použití tokenu v jedné transakci
   označí token, potvrdí účet a smaže ostatní nepoužité tokeny. Opakované kliknutí na použitý
   odkaz vrátí `already_verified` (ne chybu).
4. **Odesílání:** registrace pošle první odkaz; `POST /api/auth/resend-verification` (s access
   tokenem) pošle nový, i pro už ověřený účet odpoví `204` bez e-mailu. Přihlášení i obnovení
   relace (`POST /api/auth/refresh`, kterým klient po načtení stránky naváže na cookie) neověřeného
   účtu pošle odkaz samo, jen když účet nemá žádný platný token (dřívější účty, prošlé odkazy).
   Bez toho by hráč s platnou cookie z doby před M4.1 viděl „poslali jsme odkaz“, i když žádný
   neodešel.
   Všechna odeslání jednoho účtu sdílí limity `EMAIL_RESEND_COOLDOWN_S` (1 za 60 s) a
   `EMAIL_RESEND_MAX_PER_DAY` (5 za 24 h). Jsou z konfigurace, platí na účet a nenásobí je
   `HTTP_RATE_LIMIT_SCALE`. Doručení běží na pozadí: selhání SMTP registraci ani přihlášení
   neshodí, zaloguje se (`logger.error` s `err`, bez tokenu a bez celé adresy) a hráč si nechá
   poslat odkaz znovu.
5. **Žádné ověřování přes GET.** Odkaz vede na SPA stránku `/verify-email#token=…`. Token je ve
   fragmentu URL, který prohlížeč serveru nikdy neposílá: nedostane se do access logu nginx
   (`$request`), do logu reverzní proxy před ním ani do hlavičky Referer. (S tokenem v query by
   každé otevření odkazu, i předběžné otevření poštovním skenerem, které token nespotřebuje,
   nechalo platný token v logu.) SPA token přečte z `location.hash`, hned ho odstraní z adresního
   řádku (`history.replaceState`) a pošle ho `POST /api/auth/verify-email`.
   Poštovní skenery, které odkazy předem otevírají, tak účet omylem nepotvrdí a token nezůstane
   v historii prohlížeče. Endpoint je bez přihlášení (odkaz se často otevře na jiném zařízení),
   s rate limitem na IP.
6. **Pošta přes nodemailer** (nová závislost `nodemailer` 10.6.8, čisté JS bez závislostí a bez
   build skriptů, typy přibalené) a `intl-messageformat` na serveru pro české texty e-mailu
   z `content/i18n/cs.yaml` (klíče `email.verify.*`). Konfigurace jen z prostředí: `SMTP_HOST`,
   `SMTP_PORT` (výchozí podle zabezpečení 587/465/25), `SMTP_USER`, `SMTP_PASSWORD` (prázdné =
   bez AUTH), `SMTP_FROM`, `SMTP_FROM_NAME` (výchozí `RonnAge`), `SMTP_USE_TLS` (výchozí true:
   STARTTLS, na portu 465 implicitní TLS; false jen pro vývojový mail sink) a `SMTP_VALIDATE_CERTS`
   (výchozí true). Původní `SMTP_SECURITY` a `SMTP_VERIFY_CERT` nahradily tyto názvy 21. 12. 2026
   po prvním nasazení (sjednocení s konvencí provozovatele); staré názvy server při startu odmítne.
   Odkaz staví z `PUBLIC_BASE_URL`. Pravidla startu:
   - `NODE_ENV=production` + `EMAIL_VERIFICATION_REQUIRED=true` bez `SMTP_HOST` nebo bez
     `PUBLIC_BASE_URL` → server odmítne start s jasnou chybou konfigurace.
   - Mimo produkci bez `SMTP_HOST` se nic neposílá a odkaz se zaloguje na úrovni info (jen pro
     vývoj; v produkci tento režim nejde zapnout, `createMailer` ho tam odmítne).
   - `EMAIL_VERIFICATION_REQUIRED=false` vrací chování před M4.1 (bez e-mailů, bez omezení).
     E-mail je `multipart/alternative` (text + HTML z tabulek s inline styly, `color-scheme: light`),
     česky a genderově neutrálně, s odkazem jako tlačítkem i jako prostou adresou a s uvedenou
     platností. Logger nodemaileru je vypnutý (jinak by vypsal tělo zprávy s tokenem), heslo SMTP se
     nikdy neloguje a chyby doručení se před zalogováním očistí na kód a stav SMTP.
7. **Síť:** všechny sítě stacku jsou interní, SMTP ale potřebuje ven. Přibývá síť
   **`ronnage_egress`** (ne interní) připojená **jen k serveru** (konvence: aplikace, která musí
   ven, dostane vlastní síť `SLUG_egress`). Klient, databáze ani observabilita na ní nejsou.
8. **Protokol zůstává v4.** Join options, zprávy ani stav se nemění. Nový kód 4007 a nová pole
   v HTTP odpovědích (`account.emailVerified`, `meta.emailVerification`) jsou aditivní: starý
   klient neznámý kód zobrazí jako obecnou chybu a nová pole ignoruje.
9. **Vývoj, E2E a boti bez zadních vrátek.** Lokální stack (`docker-compose.override.yml`) a
   `pnpm dev` posílají poštu do vývojového **mail sinku** (`tools/mail-sink`: malý SMTP přijímač
   v čistém Node bez závislostí, kontejner `node:26-alpine` se stejnými bezpečnostními pravidly,
   HTTP s přijatými zprávami jen na `127.0.0.1:8025`, SMTP na `127.0.0.1:2525` pro `pnpm dev`).
   E2E (nový scénář `verify` i stávající m1–m4) a boti si odkaz přečtou ze sinku a ověří účet
   skutečným `POST /api/auth/verify-email`. Ověření je tak zapnuté i lokálně, testuje se celá cesta
   a v produkčním kódu není žádný endpoint ani přepínač, který by ověření obešel. Sink v produkci
   neexistuje (je jen v override souboru).

## Zvážené alternativy

- **Stav ověření v JWT** (claim): bez dotazu do DB, ale po potvrzení by klient musel obnovit token
  a starý token by nesl zastaralý stav. Zamítnuto, dotaz do DB je levný.
- **Ověření přímo GET odkazem:** jednodušší klient, ale poštovní skenery by účty potvrzovaly samy.
- **Odkaz jen v logu serveru i v lokálním Docker stacku:** kontejner serveru běží vždy
  s `NODE_ENV=production` a token v produkčním logu nechceme. Proto sink.
- **Mailpit nebo jiný hotový sink:** další cizí image a víc funkcí, než potřebujeme. Vlastní sink
  má asi 200 řádků, žádné závislosti a běží z oficiálního Node image, který už používáme.
- **Vývojový endpoint „označ účet jako ověřený“ nebo přímý zápis do DB z testů:** zadní vrátka
  v produkčním kódu, nebo test, který obchází to, co má ověřit. Zamítnuto.

## Důsledky

- Před nasazením musí produkční `.env` obsahovat `PUBLIC_BASE_URL` a SMTP údaje (`SMTP_HOST`,
  `SMTP_FROM`, případně `SMTP_USER`/`SMTP_PASSWORD`, `SMTP_USE_TLS`, `SMTP_PORT`, `SMTP_VALIDATE_CERTS`), jinak server
  nenastartuje. Stávající hráči se po nasazení musí potvrdit (odkaz jim přijde při přihlášení
  nebo při obnovení relace z cookie).
- Registrace dál prozrazuje obsazený e-mail (`email_taken`, ADR 0005 §7). Skrýt to by šlo až
  s e-mailem typu „účet už existuje“; zatím ne.
- Změna e-mailu ani obnova hesla zatím nejsou. SMTP a tokenové tabulky jsou ale připravené, obnova
  hesla může použít stejný vzor (vlastní tabulka, hash, jednorázovost).
- Limity odesílání jsou v paměti procesu jako ostatní rate limity (ADR 0005 §8). Po restartu
  serveru může účet dostat odkaz dřív než za 60 s.
- Doručení běží na pozadí bez fronty a opakování: když SMTP selže, e-mail se ztratí a hráč klikne
  na „Poslat znovu“. Fronta s opakováním by byla další součást, kterou zatím nepotřebujeme.
