# @ronnage/e2e – end-to-end test přes veřejný vstup

Skript projde scénáře milníků M1 ([docs/milestones/M1.md](../../docs/milestones/M1.md) §10.3),
M2 ([docs/milestones/M2.md](../../docs/milestones/M2.md) §8.3), M3
([docs/milestones/M3.md](../../docs/milestones/M3.md) §8), M4
([docs/milestones/M4.md](../../docs/milestones/M4.md) §9), M4.1
([docs/milestones/M4.1.md](../../docs/milestones/M4.1.md) §10.2), M4.2
([docs/milestones/M4.2.md](../../docs/milestones/M4.2.md) §10) a M4.3
([docs/milestones/M4.3.md](../../docs/milestones/M4.3.md) §12) stejnou cestou jako prohlížeč: HTTP API pod `/api` a Colyseus pod `/ws` přes nginx
v kontejneru `client` (nebo přes Vite proxy v `pnpm dev`). Používá Node `fetch`
a `@colyseus/sdk`, cookies řeší ručně. Na první chybě skončí s popisem kroku a nenulovým kódem.

## Spuštění

```bash
alias pnpm='npx --yes pnpm@12.30.1'

docker compose up -d --build     # celý stack, klient na http://127.0.0.1:8080
pnpm e2e                         # scénář m1, výchozí adresa http://127.0.0.1:8080
pnpm e2e -- m2                   # pohyb, AOI a uložení pozice
pnpm e2e -- m3                   # moby, boj, smrt a oživení (asi 3–4 minuty)
pnpm e2e -- m4                   # zkušenosti, level-up a jejich uložení (nejvýš 3 minuty)
pnpm e2e -- verify               # ověření e-mailu přes vývojový mail sink (M4.1)
pnpm e2e -- play                 # začátečnická louka, brod, částečná cesta, čerstvá úroveň (M4.2, do 6 minut)
pnpm e2e -- look                 # vzhled postavy: validace, uložení, vidí ho ostatní (M4.3, pár sekund)
pnpm e2e -- game --base-url http://127.0.0.1:5173   # verify + m1 až m4 + play + look proti pnpm dev (Vite proxy)
pnpm e2e -- shell                # klientská skořápka M4.4 (sestavený klient: compose nebo vite preview)
pnpm e2e -- all                  # entrypoint + assety M4.3 + shell + game (jen compose stack)
```

Návratové kódy: `0` vše prošlo, `1` selhala kontrola (zpráva říká který krok a co přišlo),
`2` špatné argumenty.

## Nastavení

Volitelně `cp tools/e2e/.env.example tools/e2e/.env`. Proměnné nastavené v shellu mají přednost.

| Proměnná                    | Výchozí hodnota                    | Význam                                                  |
| --------------------------- | ---------------------------------- | ------------------------------------------------------- |
| `RONNAGE_E2E_BASE_URL`      | `http://127.0.0.1:8080`            | veřejný vstup (přepíše ho `--base-url`)                 |
| `RONNAGE_E2E_PASSWORD`      | testovací hodnota z `.env.example` | heslo všech testovacích účtů (nikdy se nevypisuje)      |
| `RONNAGE_E2E_MAIL_SINK_URL` | `http://127.0.0.1:8025`            | HTTP adresa vývojového mail sinku s ověřovacími e-maily |

## Ověření e-mailu (M4.1)

Server od M4.1 pouští k postavám a do zóny jen účty s potvrzeným e-mailem (ADR 0011). Testovací
účty skript potvrzuje stejně jako hráč: odkaz si přečte z vývojového **mail sinku**
(`tools/mail-sink`, služba `mailsink` v `docker-compose.override.yml`, kterou spouští i `pnpm dev`)
a token pošle na `POST /api/auth/verify-email`. Žádná zadní vrátka ani přímý zápis do DB.

- `loginOrRegister` (všechny scénáře) po přihlášení zkontroluje `account.emailVerified`. Když
  `GET /api/meta` říká `emailVerification.required` a účet potvrzený není, vezme nejnovější
  e-mail pro adresu ze sinku (chvíli, asi 2 s, počká, protože přihlášení posílá odkaz na pozadí).
  Když žádný nepřišel, požádá o nový (`POST /api/auth/resend-verification`; při `429` jednou
  počká `retryAfterS`). Neplatný (nahrazený novějším) nebo prošlý odkaz zkusí jednou znovu
  s novějším e-mailem. Účty z doby před M4.1 jsou po migraci neověřené a potvrdí se při prvním
  běhu, další běhy už nic neověřují.
- Sink drží zprávy jen v paměti. Po jeho restartu skript nový odkaz vyžádá sám (cooldown 60 s
  může běh jednou zdržet).
- Bez běžícího sinku (a se zapnutým ověřením) skript skončí s radou `docker compose up -d mailsink`.
  Proti serveru s `EMAIL_VERIFICATION_REQUIRED=false` sink nepotřebuje (kromě scénáře `verify`).

Testovací účty jsou pevné: `e2e-a@ronnage.test` (postava Jiskřena, Runový mág)
a `e2e-b@ronnage.test` (postava Kamenoslav, Strážce) pro `m1`, `e2e-c@ronnage.test` (Brouzdal,
Strážce) a `e2e-d@ronnage.test` (Hlídalka, Runový mág) pro `m2`, `e2e-e@ronnage.test` (Vlkobijec,
Strážce) pro `m3`. Scénář `m4` si při každém běhu založí nový účet `e2e-m4-<náhodný
hex>@ronnage.test` se strážcem `Lovec<8 náhodných písmen>`, aby vždy začínal na úrovni 1 s 0 XP
(spotřebuje jednu registraci z limitu na běh; heslo je stejné `RONNAGE_E2E_PASSWORD`).
Scénář `verify` si stejně tak založí `e2e-verify-<náhodný hex>@ronnage.test` s postavou
`Posel<8 náhodných písmen>` a scénář `play` (M4.2) `e2e-play-<náhodný hex>@ronnage.test`
s runovým mágem `Novic<8 náhodných písmen>`, aby vždy začínal jako nová postava úrovně 1.
Scénář `look` (M4.3) si při každém běhu založí dva účty `e2e-look-<náhodný hex>@ronnage.test`
se strážcem a runovým mágem `Vzhled<8 náhodných písmen>` (vzhled je po založení neměnný, takže
potřebuje postavy bez historie). Oddělené účty zaručí, že chůze v `m2` ani boj a smrt v `m3` nikdy nepohnou
postavami jiných scénářů. Doména `.test` je rezervovaná, žádný
skutečný e-mail to není. Při prvním běhu se účty i postavy založí, další běhy je jen použijí
(skript se nejdřív přihlásí, registruje jen při `invalid_credentials`, takže opakované běhy
nespotřebují limit registrací 10 za 10 minut). Když účet existuje s jiným heslem, skript
skončí s radou nastavit `RONNAGE_E2E_PASSWORD`. Proti serveru, kam mají přístup i jiní, použij
vlastní heslo.

## Scénáře

| Scénář       | Spuštění                 | Co dělá                                                                                                                                                                                                                                                                                                                 |
| ------------ | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `m1`         | `pnpm e2e` (výchozí)     | herní akceptace M1 (níže)                                                                                                                                                                                                                                                                                               |
| `m2`         | `pnpm e2e -- m2`         | pohyb, AOI a uložení pozice (níže)                                                                                                                                                                                                                                                                                      |
| `m3`         | `pnpm e2e -- m3`         | moby, boj, smrt a oživení (níže)                                                                                                                                                                                                                                                                                        |
| `m4`         | `pnpm e2e -- m4`         | zkušenosti, úrovně a jejich uložení (níže)                                                                                                                                                                                                                                                                              |
| `verify`     | `pnpm e2e -- verify`     | ověření e-mailu nového účtu přes mail sink (M4.1, níže)                                                                                                                                                                                                                                                                 |
| `play`       | `pnpm e2e -- play`       | hratelnost M4.2: nový runový mág na Medové louce do úrovně 2, brod, částečná cesta a `detour`, čerstvá úroveň hned po odchodu (níže)                                                                                                                                                                                    |
| `look`       | `pnpm e2e -- look`       | vzhled postavy M4.3: neplatná volba → `appearance_invalid`, dvě postavy s různým vzhledem, vidí ho ostatní i po návratu (níže)                                                                                                                                                                                          |
| `game`       | `pnpm e2e -- game`       | `verify`, `m1` až `m4`, `play` a `look` (scénáře všech milníků, funguje i proti `pnpm dev`)                                                                                                                                                                                                                             |
| `entrypoint` | `pnpm e2e -- entrypoint` | jen nginx kontejner: `index.html` a hashované assety (immutable cache, CSP bez inline skriptů, v bundlu jsou cesty API a české texty), `/ws/api/*`, `/metrics`, `/ws/metrics` → 404, žádné CORS hlavičky pro cizí `Origin` (API i Colyseus), tělo nad 32 kB → 413, `/verify-email` vrací SPA (`index.html`, `no-cache`) |
| `shell`      | `pnpm e2e -- shell`      | klientská skořápka M4.4 (jen klient, sestavený bundle, níže)                                                                                                                                                                                                                                                            |
| `all`        | `pnpm e2e -- all`        | `entrypoint`, doručení assetů M4.3 (`/CREDITS.md`, GLB s typem a cache), `shell`, `verify`, `m1`–`m4`, `play` a `look`                                                                                                                                                                                                  |

`entrypoint` dává smysl jen proti compose stacku (port 8080). Pod Vite dev serverem assety,
CSP ani `/ws/api/` neplatí.

## Co se kontroluje (scénář m1)

1. `GET /health` je `ok`, `GET /api/meta` má verzi protokolu skriptu a obě třídy.
2. Účty A a B: přihlášení (případně registrace + přihlášení), cookie `ronnage_rt` má
   `HttpOnly`, `SameSite=Strict`, `Path=/api/auth` a kladné `Max-Age`. `GET /api/characters`
   bez tokenu vrací 401.
3. Postavy: založí se, když účet žádnou nemá.
4. Odmítnuté joiny: nesmyslný token → 4004, token A + postava B → 4005, starý protokol → 4001.
5. A a B vstoupí (`welcome` se zónou postavy, `self`), do 3 s vidí oba hráče se správným jménem
   a třídou.
6. A odejde → B ho do 3 s nevidí.
7. A vstoupí znovu → stojí na pozici z doby před odchodem (v M1 se nikdo nehýbe, silnou
   kontrolou uložení je DB test room).
8. B se přihlásí podruhé (druhý SDK klient = druhá záložka) → první spojení dostane `error` 4006
   a zavře se, nové dostane `self` se stejným id entity, A vidí pořád přesně 2 hráče.
9. Refresh: bez CSRF hlavičky 403, rotace (200 + nová cookie), stará cookie v okně
   `REFRESH_REUSE_GRACE_S` → 409 `refresh_conflict`, odhlášení → 204 + smazaná cookie,
   refresh po odhlášení → 401.
10. Všichni odejdou.

## Co se kontroluje (scénář m2)

Souřadnice jsou pevné body mapy „Zelená úžlabina“ (M2.md §4.4): spawn (60, 140) na tržišti,
dům H1 se středem (36, 111), místo za východní bránou (104, 136) leží v jiné buňce AOI než spawn.

1. Účty C a D: přihlášení (případně registrace), postavy, oba vstoupí (`welcome` s protokolem v3
   a kladnou `playerSpeedMps`, vlastní hráč ve stavu).
2. Srovnání pozic, které se mezi běhy ukládají: C dojde na (64, 140), D na (60, 140), pokud už
   nestojí do 1 m od cíle. `walkTo` = `move_to` s novým `seq`, čeká na `path` se stejným `seq`
   a pak na zastavení (`moving` false) do 0,1 m od posledního bodu cesty (limit délka cesty /
   rychlost + 3 s).
3. Klik doprostřed domu H1 (36, 111) → `move_rejected` s důvodem `blocked` a klíčem
   `error.move_blocked`, žádná `path`. Hned potom klik daleko na skalnatý svah (230, 230) →
   `move_rejected` s důvodem `too_far` a klíčem `error.move_too_far` (klient ukáže hlášku
   „Cíl je moc daleko, klikni blíž.“).
4. Klik těsně za zeď H1 (36,1; 115,8) → `path` končí v nejbližší volné buňce (36,25; 116,25)
   ± 0,01 m, C tam dojde.
5. D vidí C. C dojde na (104, 136) → do 3 s zmizí z `players` klienta D, `playerCount` u D
   pořád počítá oba (≥ 2), D vidí sám sebe.
6. C odejde (consented) a hned vstoupí znovu → stojí na (104, 136) ± 0,05 m (uloženo při odchodu;
   rychlý návrat dřív, než server dokončí odchod, se objeví na místě odchodu, M2.md §6.5).
7. C dojde zpět na (64, 140) → D ho do 3 s zase vidí. D za celou dobu nedostal žádnou `path`
   za pohyby C (posílá se jen vlastníkovi), C ani D nedostali zprávu `error`.
8. Oba odejdou.

## Co se kontroluje (scénář m3)

Strážce E (účet `e2e-e`) projde akceptaci M3 na mapě „Zelená úžlabina“. Pevné body:
spawn (60, 140), brána (96, 136), rozcestí (150, 136), louka `hollow_meadow` kolem (190, 62),
skalnatý svah `rocky_slope` kolem (195, 210). Celý scénář má limit 4 minuty (1,5× s opakováním).

1. Přihlášení (případně registrace), postava, vstup. Přijde `vitals` a `stats` se stejným
   `maxHp` (od M4 závisí na atributech a úrovni, E opakovanými běhy roste) a plné životy. Když předchozí běh skončil uprostřed, postavu nejdřív oživí, nechá doregenerovat
   a dojde na spawn.
2. Chůze na louku přes bránu, rozcestí a (160, 100) (pomocníci z `m2`: `move_to` s novým `seq`,
   čekání na `path` a zastavení). Ve stavu `mobs` se objeví živý `mob.grey_wolf`.
3. `attack` na nejbližšího vlka → `auto_attack {target}`. Do 60 s přijde v `combat_events` zásah
   `src` = vlastní postava, `dst` = vlk, `killed: true`, a vlk mezitím aspoň jednou zaútočil zpět
   (`src` = vlk, `dst` = postava). Když postava padne dřív, pošle `respawn` a krok 2–3 jednou
   zopakuje.
4. Vlk má ve stavu `dead: true`, jeho záznam do `corpse_s + 2` s (6 s) od zabití zmizí a do
   `respawn_s + 10` s (25 s) se na louce objeví nový vlk s vyšším id.
5. Chůze na skalnatý svah, `attack` na minibosse `mob.ancient_stoneshell`, do 60 s přijde `died`
   s `killerNameKey` minibosse (zabil-li postavu cestou někdo jiný, oživí se a krok zopakuje).
   Vlastní `PlayerState.dead` je `true`, `vitals.hp` 0 a `move_to` dostane `move_rejected`
   s důvodem `immobile`.
6. `respawn` → postava stojí na spawnu (60, 140) ± 1 m, `dead` je `false`, `vitals.hp == maxHp`.
7. Znovu na svah a znovu smrt, odchod mrtvé postavy, nový vstup → postava je živá na spawnu
   ± 1 m s plnými životy (mrtví se při návratu oživují). Nikdo nedostal zprávu `error`.

## Co se kontroluje (scénář m4)

Nový strážce F (čerstvý účet, viz Nastavení) loví vlky na louce. Celý scénář má limit 3 minuty.

1. Registrace, postava, vstup. První `progress` je `{level 1, xp 0, sp 0, xpToNext > 0}`, `stats`
   má úroveň 1 a stejné `maxHp` jako `vitals`, vlastní `PlayerState.level` je 1.
2. Chůze na louku (pomocníci z `m3`), útok na vlka, který už postavu napadl, jinak na nejbližšího
   živého; vlka dál než 30 m postava nejdřív dojde blíž (od M4.2 jsou v Kotlině jen 4 vlci
   a nejbližší může stát za limitem cíle 40 m). Po zabití přijde `xp_gain` s `xp > 0`, `sp >= 0` a `source` = id vlka a pak `progress`,
   kde `xp` a `sp` narostly přesně o zisk (při level-upu nová úroveň a zbytek XP).
3. Další vlci, dokud nevyprší 75 s, životy neklesnou pod 35 % nebo nepřijde level-up. Pod 35 %
   se postava jednou stáhne na (160, 100), doregeneruje na 75 % a vrátí se (jen když zbývá aspoň
   50 s); vlci, kteří už v `combat_events` padli, se nevybírají, i když je stav ještě ukazuje živé. Při
   `level_up {2}`: `progress.level` i `stats.level` 2, vlastní `PlayerState.level` 2 a první
   `vitals` s novým `maxHp` má plné životy (nižší jen tehdy, když postavu ve stejném ticku zasáhl
   vlk). Level-up se do 75 s stihnout nemusí, scénář ho jen ohlásí.
4. `stop`, odchod z louky na (160, 100) a čekání, až postavu 9 s nic nezasáhne (odchod v boji by
   postavu podle ADR 0009 §10 nechal ve světě a uložil později), poslední `progress`. Odchod
   (mrtvou postavu nejdřív oživí, postih XP je 0), `GET /api/characters` vrací dosaženou úroveň, nový vstup pošle stejný `progress` (úroveň,
   XP, `xpToNext`, SP) a `stats` i `PlayerState.level` mají stejnou úroveň. Nikdo nedostal `error`.

## Co se kontroluje (scénář verify)

Čerstvý účet `e2e-verify-…` (viz Nastavení), server se zapnutým ověřením a běžící mail sink.

1. `GET /api/meta` má `emailVerification.required: true` (jinak skončí s radou), registrace → 201
   s `emailVerified: false`.
2. Přihlášení → 200 s `emailVerified: false`, `GET /api/auth/me` taky `false`.
3. `GET` i `POST /api/characters` → 403 `email_not_verified`.
4. Join do zóny s tokenem a náhodným `characterId` → odmítnutí kódem 4007.
5. Hned `POST /api/auth/resend-verification` → 429 `rate_limited` s kladným `retryAfterS`
   (registrační e-mail se do limitu počítá).
6. V sinku je do 10 s právě jeden e-mail pro adresu: `multipart/alternative`, předmět podle
   `email.verify.subject` z `content/i18n/cs.yaml`, textová i HTML část obsahují stejný odkaz
   `<PUBLIC_BASE_URL>/verify-email#token=<43 znaků>` s originem veřejného vstupu (token jen ve
   fragmentu, žádná query), HTML má odkaz jako tlačítko (`href`) i jako viditelnou adresu
   a deklaruje `color-scheme`.
7. `POST /api/auth/verify-email {token: "x"}` → 400 `verification_token_invalid`,
   `GET /api/auth/verify-email` → 404 (ověření GETem neexistuje; token se do URL nedává, skončil
   by v access logu).
8. `POST /api/auth/verify-email` se skutečným tokenem → 200 `verified`, podruhé `already_verified`.
9. `me` → `emailVerified: true`, `resend-verification` → 204 a do 2 s žádný další e-mail.
10. Založení postavy, vstup do zóny (`welcome` se zónou postavy, `self`) a odchod.

Krok 5 počítá s výchozím `EMAIL_RESEND_COOLDOWN_S` (60 s), kroky 1–5 trvají jednotky sekund.
Krok 6 vyžaduje, aby `PUBLIC_BASE_URL` serveru odpovídal adrese, proti které E2E běží (dev compose
`http://127.0.0.1:8080`, `pnpm dev` `http://127.0.0.1:5173`).

## Co se kontroluje (scénář play)

Nový runový mág G (čerstvý účet potvrzený přes mail sink, viz Nastavení) na mapě „Zelená
úžlabina“ po M4.2 (pevné body v [docs/maps.md](../../docs/maps.md), „Rozvržení M4.2“). Celý
scénář má limit 6 minut.

1. Registrace, potvrzení e-mailu, postava, vstup: `progress` úroveň 1 s 0 XP, plné životy.
2. Chůze spawn → brána (96, 136) → severní cesta (104, 112) → střed Medové louky (83, 76). Útok na
   nejbližšího živého moba ze začátečnických šablon (`mob.field_longear`, `mob.moss_beetle`), který
   ještě nepadl v `combat_events`. První boj: mob padne, postava žije a má aspoň 50 % životů
   a přišlo `xp_gain` (zdroj = mob) s odpovídajícím `progress`. Další moby, dokud nepřijde
   `level_up` na úroveň 2 (limit 4 minuty, pod 50 % životů postava odpočívá, pasivní moby
   nenapadají); level-up se kontroluje stejně jako v `m4` (`progress`, `stats`,
   `PlayerState.level`, doplnění životů). Smrt scénář shodí.
3. Brod: z (106, 95) `move_to (120, 95)` → cesta nejvýš 20 m (přímo přes brod, ne oklikou přes
   most), postava dojde a stojí na x > 117.
4. Zpět na spawn. `move_to (20, 140)` (za západní hradbou, 40 m vzdušnou čarou) → `path`
   s `partial: true`, délkou 160 ± 1 m a začátkem v pozici postavy; hned `stop`. Pak chůze na
   (28, 140) a `move_to (10, 140)` → `move_rejected` s důvodem `detour` a klíčem
   `error.move_detour`, žádná `path`. Že tyto dvojice opravdu mají nejkratší cestu 160–200 m
   (asi 174 m) a přes 200 m (asi 209 m), dokazuje `tools/map-gen/src/routes.test.ts` na skutečné
   navigační mřížce.
5. Odchod (consented, mimo boj) a hned **jeden** `GET /api/characters` (bez opakování) → úroveň 2:
   server počká na uložení při odchodu (nález 7 z playtestu). Nikdo nedostal zprávu `error`.

## Co se kontroluje (scénář look)

1. `GET /api/meta` hlásí `PROTOCOL_VERSION` (5), katalog `appearance.slots` není prázdný
   a `appearanceDefaults` strážce i runového mága pokrývají každý slot.
2. Dva nové ověřené účty (přes mail sink). `POST /api/characters` s neexistující možností
   posledního slotu → `400 appearance_invalid` s `params.slot` (postava nevznikne, jméno zůstane
   volné).
3. Strážce dostane v každém slotu první nabízenou možnost odlišnou od výchozí, runový mág
   poslední (obě respektují omezení `classes`), vzhledy se liší. Odpověď `201` i `GET
/api/characters` vrátí přesně zvolený vzhled.
4. Obě postavy vstoupí na spawn: každý klient vidí sebe i toho druhého s `PlayerState.appearance`
   rovným `encodeAppearance(vzhled, pořadí slotů z /api/meta)`.
5. Runový mág odejde a vrátí se: oba ho vidí se stejným vzhledem.

Jen v `all` (nginx): `/CREDITS.md` odpoví 200 jako text (ne SPA) a zmiňuje CC0; první GLB
z `content/assets.yaml` na `/game/…glb?v=<sha8>` odpoví 200 s `content-type: model/gltf-binary`,
`cache-control` s dlouhým `max-age` a `immutable` a tělem binárního glTF (hlavička `glTF`).

## Co se kontroluje (scénář shell)

M4.4 mění jen klienta (úvodní obrazovka, lobby, herní nabídka, nastavení, zvuk), takže skript
kontroluje to, co je vidět bez prohlížeče. Obrazovky samotné ověřuje ruční kontrola
v prohlížeči podle [docs/milestones/M4.4.md](../../docs/milestones/M4.4.md) §14.

1. `index.html`, jeho skripty (JS) a styly (CSS) odpoví 200. Pod Vite dev serverem (bez
   bundlu) se kroky 2 a 3 přeskočí s poznámkou.
2. Bundle obsahuje klíč nastavení `ronnage.settings.v1`, zapečený zvukový manifest (každou
   cestu k souboru z `content/audio.yaml`, skript je čte přímo z YAML), sloty ilustrací
   (`art/title.webp`, `art/lobby.webp`, `art/logo-wordmark.svg`) a české texty nových obrazovek
   (herní nabídka, nastavení, lobby).
3. Styly obsahují třídy skořápky, nastavení, měřiče FPS a náhledu postavy.
4. Každý soubor z `content/audio.yaml` odpoví na `/audio/<cesta>` 200 s typem zvuku (`.m4a`
   i `.ogg`, takže se ověří i typy z nginx). Soubory jsou v repozitáři, chybějící je chyba.
   Sloty `/art/*`: buď skutečný soubor (typ obrázku), nebo 404 či SPA `text/html`, což klient
   bere jako chybějící soubor (zůstane CSS pozadí, žádná chyba).
5. `GET /api/meta` hlásí `PROTOCOL_VERSION` skriptu (M4.4 protokol neměnil, od M4.3 je 5).

Proti `pnpm dev` bez Dockeru: `pnpm build`, pak v `apps/client`
`RONNAGE_SERVER_URL=http://127.0.0.1:2567 npx vite preview` (proxy `/api` a `/ws` jako dev
server) a `pnpm e2e -- shell --base-url http://127.0.0.1:4173`.

## Poznámky

- `m3` počítá s čísly z obsahu (vlk `respawn_s` 15,
  `balance.spawn.corpse_s` 4) a s mapou zóny ze stejného commitu jako server. Žádný vývojový
  přepínač serveru nepotřebuje: čeká na skutečný respawn vlka.
- `m4` předpokládá, že XP za vlka (40 na úrovni 1) a tabulka `xp_to_next` dávají level-up po
  třech vlcích; jiná čísla v obsahu scénář nerozbijí, jen se level-up nemusí stihnout. Od M4.2
  jsou na louce jen 4 vlci s aggro 5 m (dřív 6 a 7 m); body tras `m3`/`m4` zůstaly.
- `play` počítá se začátečnickými moby z `content/zones/greenhollow.yaml` (16 a 20 XP na úrovni 1,
  `xp_to_next[0]` 100 → 5–7 zabití) a s `max_path_length_m` 160 m.

- Krok 9 předpokládá výchozí `REFRESH_REUSE_GRACE_S` (10 s). S hodnotou `0` server starou
  cookie vyhodnotí jako reuse (401) a krok selže.
- Rate limity jsou v paměti serveru. Desítky běhů za minutu z jedné IP narazí na limit
  přihlášení (20 za minutu); restart serveru je vynuluje. Dev compose je násobí
  `HTTP_RATE_LIMIT_SCALE=20`.
- `m2` potřebuje mapu zóny z commitu, ze kterého běží server (souřadnice z M2.md §4.4). Když
  předchozí běh skončil uprostřed, krok 2 postavy vrátí. Při odmítnutí (např. postava stojí
  příliš daleko po ručním hraní za C nebo D) pomůže čistá databáze.
- Výstup je jen popis kroků, tokeny, cookies ani heslo skript nevypisuje.
