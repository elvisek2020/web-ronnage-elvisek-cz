# ADR 0005: Účty, přihlášení a session (M1)

- **Stav:** přijato
- **Datum:** 2026-12-20

## Kontext

M1 přidává registraci, přihlášení a vstup do zóny. Hráč se připojuje z prohlížeče přes jediný
veřejný vstup (nginx v kontejneru `client`), server je autoritativní a join do Colyseus room musí
ověřit, že postava patří přihlášenému účtu. Nemáme SMTP, takže e-mail nejde ověřit. Cílová
komunita je malá (100–300 CCU) a běží jeden proces serveru.

## Rozhodnutí

1. **Vlastní HTTP API pod `/api`** na herním portu (Express router v Colyseus serveru). nginx
   i Vite proxy předávají `/api/*` beze změny cesty (na rozdíl od `/ws`, kde se prefix odřízne).
   `/ws/api/*` nginx blokuje (404), aby API nebylo dostupné dvěma cestami. `@colyseus/auth`
   nepoužíváme: potřebujeme vlastní rotaci refresh tokenů a detekci opakovaného použití.
2. **Hesla:** argon2id přes `@node-rs/argon2` (předkompilované napi binárky, žádný build skript,
   funguje i na Alpine/musl). Parametry podle OWASP: `m = 19 MiB (19456 KiB), t = 2, p = 1`
   (výchozí hodnoty knihovny, v kódu explicitně). Heslo 10–128 znaků (Unicode code pointy),
   neořezává se ani nenormalizuje. Limity jsou v `AUTH_LIMITS` v `@ronnage/protocol`, aby je
   klient kontroloval stejně jako server.
3. **E-mail** se normalizuje (NFC, trim, malá písmena) v `normalizeEmail` a tak se i ukládá.
4. **Access token:** JWT HS256 (`jose`), `sub` = id účtu, `iss = ronnage`, `aud = ronnage-game`,
   platnost `ACCESS_TOKEN_TTL_S` (výchozí 15 min). Klíč `JWT_SECRET` (min. 32 znaků) je
   v produkci povinný, jinak server odmítne start. Vývojový výchozí klíč platí jen mimo
   `NODE_ENV=production`; dev compose (override) předává vlastní dev hodnotu. Klient drží token
   jen v paměti a posílá ho v `Authorization: Bearer` a v join options zóny.
5. **Refresh token:** 32 náhodných bajtů (base64url) v cookie `ronnage_rt`
   (`HttpOnly; SameSite=Strict; Path=/api/auth; Max-Age = REFRESH_TOKEN_TTL_S`, výchozí 30 dní,
   `Secure` podle `COOKIE_SECURE`, výchozí `auto` = podle `X-Forwarded-Proto`). V tabulce
   `session` je jen SHA-256 hash. **Rotace:** každý refresh označí řádek `rotated_at` a vloží
   nástupce se stejným `family_id` (jedna rodina = jedno přihlášení). **Detekce reuse:**
   předložený už rotovaný token zneplatní celou rodinu (`revoked_at`). Výjimka je okno
   `REFRESH_REUSE_GRACE_S` (výchozí 10 s): souběžný refresh z jiné záložky dostane
   `409 refresh_conflict` bez revokace a klient to po chvíli zkusí znovu (už s novou cookie).
6. **CSRF:** cookie endpointy (refresh, logout) vyžadují kromě `SameSite=Strict` i hlavičku
   `x-ronnage-csrf: 1`. Cizí stránka ji bez CORS preflightu neodešle a server CORS nepovoluje. Colyseus 0.18 přitom
   ve výchozím stavu CORS povoluje komukoli (zrcadlí `Origin` s `Allow-Credentials: true`), proto
   ho `createGameServer` vypíná (`disableColyseusCors()`); klient, `/ws` i `/api` jsou vždy na
   stejném originu (nginx, Vite proxy).
7. **Enumerace účtů:** login vrací pro neexistující e-mail i špatné heslo stejnou chybu
   `invalid_credentials` a u neexistujícího účtu ověřuje heslo proti fiktivnímu hashi (stejné
   časování). Registrace obsazený e-mail prozradí (`email_taken`): bez ověřování e-mailem to
   rozumně skrýt nejde (hráč by nevěděl, proč se nemůže přihlásit). Riziko snižuje rate limit.
8. **Rate limiting** v paměti procesu (fixed window, klíč IP / e-mail / účet), výchozí hodnoty
   v `docs/milestones/M1.md` §3.9. IP klienta je hlavička `X-Real-IP` od nginx (stejně jako
   `client.ip` v Colyseus), jinak adresa socketu. Herní port proto nesmí být nikdy publikovaný
   přímo, jen přes klientský nginx.
   - **Klíč IP:** IPv4 beze změny, IPv4 mapovaná v IPv6 (`::ffff:a.b.c.d`) jako IPv4, ostatní
     IPv6 jako prefix /64 (`2001:db8:a:b::/64`). Koncový uživatel má obvykle celou /64 a jinak by
     si mohl rotací adres brát pořád nové kbelíky (`ipRateLimitKey` v `http/client-ip.ts`). Do logů
     jde dál plná adresa.
   - **Neúspěšné loginy na e-mail se počítají předem:** pokus se započte (`hit`) **před**
     ověřením hesla, neúspěch ho ponechá, úspěch okno e-mailu smaže (`reset`), výjimka serveru
     pokus vrátí (`release`). Kontrola `peek` až po pomalém argon2 by dovolila souběžným
     požadavkům projít všem najednou a obejít limit 5 pokusů / 15 min.
   - **Strop klíčů:** každý limiter drží nejvýš 100 000 klíčů; po dosažení stropu se hned vymažou
     prošlá okna a když to nestačí, nejstarší okna. Paměť tak nenaroste s počtem různých adres
     nebo e-mailů, které útočník pošle (za cenu, že při zahlcení může zapomenout starší okna).
   - **Matchmaking Colyseus** (`/ws/matchmake/*`, každý join spouští `onAuth` s JWT a dotazem do
     DB) omezuje nginx: `limit_req` 2/s na adresu, burst 20.
9. **Join do zóny:** join options `{ protocolVersion, accessToken, characterId }`, `onAuth`
   ověří token a vlastnictví postavy (chyby `4004 unauthorized`, `4005 character_not_found`).
   Access token se po joinu už nekontroluje (spojení žije dál i po jeho expiraci).

## Důsledky

- Odhlášení zneplatní refresh rodinu, ale už vydaný access token platí do expirace (max. 15 min)
  a otevřené herní spojení se neukončí. Revokační seznam access tokenů zatím nemáme.
- Bez ověření e-mailu a bez obnovy hesla (není SMTP). Doplní se s SMTP (známá mezera M1).
- Rate limity a reconnect okna jsou per proces. Při více instancích serveru (mimo MVP) je
  potřeba sdílené úložiště (Redis).
- Nová závislost s nativní binárkou (`@node-rs/argon2`): v Docker image se instaluje varianta
  pro musl. Při potížích je čistá WASM alternativa `hash-wasm` (pomalejší).
- Dodatek 25. 12. 2026: Safari na iPadu zkopíruje do ikony na ploše i cookie `ronnage_rt`, takže by dvě místa měla jeden token a detekce
  reuse by odhlásila obě. Pravidla výše zůstávají, kopii nepoužije klient: ikona se jednou přihlásí sama
  (`session/icon-sign-in.ts`, [client-shell.md](../modules/client-shell.md) „Ikona na ploše“).
- Dodatek 27. 12. 2026 (nález ucty-3): limit neúspěšných přihlášení jen podle e-mailu dovoloval komukoli, kdo adresu znal, nepustit majitele k účtu. Přísný limit
  5 za 15 min je proto na dvojici e-mail a adresa (`loginFailuresPerEmailAndIp`), na samotný e-mail zůstává 100 za 15 min proti hádání z mnoha adres
  (`loginFailuresPerEmail`, `http/login-attempts.ts`). Jedna adresa z něj vyčerpá nejvýš svých pět. Úspěch smaže okno své adresy a e-mailu, cizí adrese její pokusy
  nechá; obnova hesla smaže všechny. Existenci účtu z toho poznat nejde, počítá se stejně pro adresu bez účtu. Pravidlo „započítat předem“ platí dál pro obě okna.
  Adresa IPv6 se tu bere jako **/48** (`clientLoginKey`), ne /64 jako u ostatních limitů: domácí linka má stovky sítí /64 a po pěti pokusech z každé by celých 100
  vyčerpala sama. Kdo má aspoň dvacet adres IPv4 nebo dvacet sítí /48, majitele na 15 minut zamkne pořád; bez takového stropu by zase nic nebránilo hádání z mnoha adres.
- Dodatek 27. 12. 2026 (nálezy ucty-7, prava-2): zabanovaný účet s ještě platným access tokenem dostane na postavách, nastavení a síni slávy `403 account_banned`
  (`requireBearer` s `now`). `GET /api/auth/me`, nový ověřovací odkaz a hlášení chyb zůstávají záměrně otevřené. O banu mluví ověření tokenu, ne brána
  ověření e-mailu: té se ptá i `onAuth` a novou odpověď by nepoznal.
