# @ronnage/e2e – end-to-end test přes veřejný vstup

Skript projde scénáře milníků M1 ([docs/milestones/M1.md](../../docs/milestones/M1.md) §10.3),
M2 ([docs/milestones/M2.md](../../docs/milestones/M2.md) §8.3), M3
([docs/milestones/M3.md](../../docs/milestones/M3.md) §8), M4
([docs/milestones/M4.md](../../docs/milestones/M4.md) §9), M4.1
([docs/milestones/M4.1.md](../../docs/milestones/M4.1.md) §10.2), M4.2
([docs/milestones/M4.2.md](../../docs/milestones/M4.2.md) §10) a M4.3
([docs/milestones/M4.3.md](../../docs/milestones/M4.3.md) §12), M4.5
([docs/milestones/M4.5.md](../../docs/milestones/M4.5.md)), M4.7
([docs/milestones/M4.7.md](../../docs/milestones/M4.7.md) §11.1), M4.8
([docs/milestones/M4.8.md](../../docs/milestones/M4.8.md) §10.1), M5
([docs/milestones/M5.md](../../docs/milestones/M5.md) §7), P1
([docs/milestones/P1.md](../../docs/milestones/P1.md) §10) a P1.2
([docs/milestones/P1.2.md](../../docs/milestones/P1.2.md) §10.1) a M6.2
([docs/milestones/M6.2.md](../../docs/milestones/M6.2.md) §13.2) stejnou cestou jako prohlížeč: HTTP API pod `/api` a Colyseus pod `/ws` přes nginx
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
pnpm e2e -- reset                # obnova hesla přes vývojový mail sink (P1, asi 10 s)
pnpm e2e -- report               # nahlášení chyby ze hry (P1, pár sekund)
pnpm e2e -- play                 # začátečnická louka, brod, částečná cesta, čerstvá úroveň (M4.2, do 6 minut)
pnpm e2e -- look                 # vzhled postavy: validace, uložení, vidí ho ostatní (M4.3, pár sekund)
pnpm e2e -- nav                  # běh, přečasovaná cesta, zámek běhu v boji, klik do minimapy (M4.5, asi 1 minuta)
pnpm e2e -- steer                # pohyb klávesami: steer_ack, skluz po zdi, puštění, vypršení, běh (M4.6, asi 1 minuta)
pnpm e2e -- chat                 # chat, filtr, blokování, nahlášení, GM a ban přes CLI (M4.7, asi 1–2 minuty)
pnpm e2e -- rest                 # sezení: sit_state, vsedě nejdřív vstát (M4.9), odmítnutí v boji, regenerace ×3 (M4.8, asi 1 minuta)
pnpm e2e -- loot                 # kořist, právo na ni, automatické sbírání, 15 s životnost, výbava, inventář po návratu (M5 + M4.10, do 11 minut)
pnpm e2e -- skills               # dovednosti a lišta: buff, přebíjení, úder na moba, hotbar_set, lišta po novém vstupu (M7, asi 1,5 minuty)
pnpm e2e -- events               # invaze: GM spustí cvičný poplach, dva bojují, odměna jednou, XP ×2, CLI start/stop (M5.1, asi 2 minuty)
pnpm e2e -- delete               # mazání postav: potvrzení jménem, cizí 404, ve světě 409, jméno znovu volné, vstup 4005 (M4.11, pár sekund)
pnpm e2e -- admin                # správcovské menu: who, dar, údržba jen pro admina, ohlášení a zrušení ze hry, hlášení chyb, vyhledání hráče, ban a unban ze hry, umlčení mimo hru, audit (M4.10 + M4.12, asi 2 minuty)
pnpm e2e -- world                # svět 1 km: běh Lipovec → Návrší → Rákosná → Sedlo a Rákosná jih, objevy, cestovní kameny (M6.2, asi 3–4 minuty)
pnpm e2e -- shop                 # postavy a obchod: dojití k NPC, dialog, nákup, prodej, zpětný odkup jednou, odmítnutí, ledger (M6, asi půl minuty)
pnpm e2e -- chest                # truhly: dvě postavy jednoho účtu, pravidlo 5. úrovně, část hromádky, závod o jednu věc, odchod uprostřed, ledger (M6.5, asi půl minuty)
pnpm e2e -- quest                # úkoly: první čtyři úkoly příběhu, dvojí odevzdání, odchod uprostřed, plný batoh, zakázky, CLI quests (M6.1, asi 3 minuty)
pnpm e2e -- town                 # Kotvín: kamenem z Lipovce, pěšky přes molo a most k majáku, druhý klient, WASD u hradby, návrat na molo, dva obchody, dva úkoly (M6.3); pak Slaniska a Vraní útesy (M6.4), celkem 7 až 11 minut podle zakázek dne
pnpm e2e -- wilds                # žhavé praskliny (popálení, obejití, smrt) a vzácný lov od přijetí po skolení (M4.18, asi 2 minuty)
pnpm e2e -- ashfolk              # tábory Popelářů a první tři úkoly kapitoly 7 (R2.2, asi 5 minut)
pnpm e2e -- chain                # cvičný oheň: řetěz událostí spuštěný z CLI, uhašení, odměna jednou (R2.3, asi 1 minuta)
pnpm e2e -- maintenance          # ohlášená údržba přes CLI: zrušení, zavření, 4010, návrat (P1.2, asi 1–2 minuty)
pnpm e2e -- summit               # oblouk na vrchol Hlásky, vlastní strážce, konec kapitoly 7 (R2.4, asi 1 minuta)
pnpm e2e -- answers              # půjčená odpověď správce a, když se obsah ptá, celá zkouška „Dva stíny“ (R3, asi 80 s)
pnpm e2e -- tide                 # člun, nález dne, s posunutým časem celý příliv (P1, asi 1 minuta, celý 7)
pnpm e2e -- shoals               # kdo žije na mělčinách: nájemníček, bouda v písku, Velká voda z CLI, Pan domácí s přílivem (P2 až P5, asi 3 minuty, s posunutým časem 6)
pnpm e2e -- party                # družina: dva kamarádi a třetí, který se nic nedozví; kde spí, scénář to řekne a skončí
pnpm e2e -- companion            # Toník: jeho úkol (jako host), první zapískání, kámen, kamarád ve svazku, tábor, kamínek (D2, asi 4 minuty)
pnpm e2e -- castle               # hrad Strážov: host na úrovni 1 pěšky z Lipovce až na věž, nikdo se ho nedotkne (H1, asi 5 minut, bez databáze a pošty)
pnpm e2e -- game --base-url http://127.0.0.1:5173   # verify + reset + report + m1 až m4 + play + look + nav + steer + chat + rest + loot + skills + events + settings + guest + fame + delete + admin + world + shop + chest + quest + town + wilds + ashfolk + chain + summit + answers + tide + shoals + party + companion + castle + maintenance proti pnpm dev (Vite proxy)
pnpm e2e -- shell                # klientská skořápka M4.4 (sestavený klient: compose nebo vite preview)
pnpm e2e -- assets               # jen doručení assetů (nginx se sestaveným klientem, M4.3.1)
pnpm e2e -- manifest             # každý soubor z content/assets.yaml beze změny, rozpočty, žádný planned (M4.3.1)
pnpm e2e -- all                  # entrypoint + assety M4.3 + manifest + shell + game (jen compose stack)
```

Návratové kódy: `0` vše prošlo, `1` selhala kontrola (zpráva říká který krok a co přišlo),
`2` špatné argumenty.

## Nastavení

Volitelně `cp tools/e2e/.env.example tools/e2e/.env`. Proměnné nastavené v shellu mají přednost.

| Proměnná                          | Výchozí hodnota                                                                                                                                                               | Význam                                                                                                                                                                                        |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RONNAGE_E2E_BASE_URL`            | `http://127.0.0.1:8080`                                                                                                                                                       | veřejný vstup (přepíše ho `--base-url`)                                                                                                                                                       |
| `RONNAGE_E2E_PASSWORD`            | testovací hodnota z `.env.example`                                                                                                                                            | heslo všech testovacích účtů (nikdy se nevypisuje)                                                                                                                                            |
| `RONNAGE_E2E_MAIL_SINK_URL`       | `http://127.0.0.1:8025`                                                                                                                                                       | HTTP adresa vývojového mail sinku s ověřovacími e-maily                                                                                                                                       |
| `RONNAGE_E2E_MODERATION_CMD`      | `npx --yes pnpm@12.30.1 --filter @ronnage/server moderation`                                                                                                                  | operátorské CLI pro scénáře `chat`, `events` a `admin` (argumenty se připojí na konec)                                                                                                        |
| `RONNAGE_E2E_DATABASE_URL`        | – (pak `DATABASE_URL` nebo kořenový `.env`)                                                                                                                                   | databáze testovaného stacku, předá se CLI jako `DATABASE_URL` (nikdy se nevypisuje)                                                                                                           |
| `RONNAGE_E2E_MODERATION_POLL_S`   | `15`                                                                                                                                                                          | `MODERATION_POLL_INTERVAL_S` serveru: ban z CLI musí dorazit do živého spojení do této doby + 3 s                                                                                             |
| `RONNAGE_E2E_MAINTENANCE_CMD`     | `npx --yes pnpm@12.30.1 --filter @ronnage/server maintenance`                                                                                                                 | operátorské CLI údržby pro scénáře `maintenance` a `admin` (argumenty se připojí na konec)                                                                                                    |
| `RONNAGE_E2E_MAINTENANCE_POLL_S`  | `5`                                                                                                                                                                           | `MAINTENANCE_POLL_INTERVAL_S` serveru: ohlášení a zrušení musí dorazit do této doby + 3 s                                                                                                     |
| `RONNAGE_E2E_MAINTENANCE_DRAIN_S` | `20`                                                                                                                                                                          | `MAINTENANCE_DRAIN_TIMEOUT_S` serveru: spojení se zavřou nejpozději tolik sekund po čase údržby + 3 s                                                                                         |
| `RONNAGE_E2E_RESTART_CMD`         | – (kroky se přeskočí)                                                                                                                                                         | restart serveru (SIGTERM + start) pro kroky 7–8, např. `docker compose restart server`                                                                                                        |
| `RONNAGE_E2E_WORLD_CLOCK_CMD`     | – (krok se přeskočí)                                                                                                                                                          | znovu spustí server s `WORLD_CLOCK_OFFSET_S` ze svého prostředí, pro celý příliv ve scénáři `tide`, např. `docker compose up -d server` (jen místní stack, jinde posunutý čas server odmítne) |
| `RONNAGE_E2E_EVENTS_CMD`          | `npx --yes pnpm@12.30.1 --filter @ronnage/server events`                                                                                                                      | operátorské CLI událostí pro scénář `events` (argumenty se připojí na konec)                                                                                                                  |
| `RONNAGE_E2E_INVENTORY_CMD`       | `npx --yes pnpm@12.30.1 --filter @ronnage/server inventory`                                                                                                                   | CLI inventáře (jen čtení) pro kontrolu účetní knihy ve scénáři `events`                                                                                                                       |
| `RONNAGE_E2E_QUESTS_CMD`          | odvozeno z příkazu inventáře                                                                                                                                                  | CLI úkolů pro scénář `quest`                                                                                                                                                                  |
| `RONNAGE_E2E_REPORTS_CMD`         | odvozený z `RONNAGE_E2E_MODERATION_CMD` (`moderation` → `reports`, `dist/moderation.js` → `dist/reports.js`), jinak `npx --yes pnpm@12.30.1 --filter @ronnage/server reports` | CLI hlášení chyb pro scénář `admin` (M4.12, `reports show <ref> --json`)                                                                                                                      |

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
Scénáře P1 si zakládají `e2e-reset-<náhodný hex>@ronnage.test` (bez postavy, zůstane s novým
vygenerovaným heslem, které skript zapomene) a `e2e-report-<náhodný hex>@ronnage.test` se
strážcem `Hlasatel<8 náhodných písmen>`.
Scénář `look` (M4.3) si při každém běhu založí dva účty `e2e-look-<náhodný hex>@ronnage.test`
se strážcem a runovým mágem `Vzhled<8 náhodných písmen>` (vzhled je po založení neměnný, takže
potřebuje postavy bez historie). Scénář `nav` (M4.5) si založí `e2e-nav-<náhodný hex>@ronnage.test`
s runovým mágem `Bezec<8 náhodných písmen>`, aby začínal na spawnu. Scénář `steer` (M4.6) si
založí dva účty `e2e-steer-s-…` a `e2e-steer-o-…@ronnage.test` se strážci `Ridic…` (řídí)
a `Divak…` (pozoruje). Scénář `rest` (M4.8) si založí `e2e-rest-<náhodný hex>@ronnage.test`
s runovým mágem `Sedi<8 náhodných písmen>`, scénář `loot` (M5) dva účty
`e2e-loot-a-…` a `e2e-loot-b-…@ronnage.test` se strážcem a runovým mágem `Lup…`, scénář `skills`
(M7) `e2e-skills-<náhodný hex>@ronnage.test` se strážcem `Dovedn<8 náhodných písmen>` (výchozí
lišta a úroveň 1 potřebují postavu bez historie), scénář `events` (M5.1) dva účty
`e2e-events-a-…` (strážce `Hlidka…`, dočasně GM) a `e2e-events-b-…@ronnage.test` (runový mág
`Obrance…`), scénář `admin` (M4.10, M4.12) čtyři účty `e2e-admin-a-…` (strážce `Velitel…`,
dočasně GM a admin), `e2e-admin-b-…` (runový mág `Poutnik…`), `e2e-admin-c-…` (strážce
`Vyhnanec…`, dočasně zabanovaný) a `e2e-admin-d-…@ronnage.test` (runový mág `Kastelan…`, dočasně
admin, do hry nevstoupí), scénář `delete` (M4.11) dva účty
`e2e-delete-a-…` (strážce `Mazal…` a další postavy, na konci všechny smazané) a
`e2e-delete-b-…@ronnage.test` (cizí účet bez postavy)
a scénář `maintenance` (P1.2) dva
účty `e2e-maint-a-…` a `e2e-maint-b-…@ronnage.test`. Oddělené účty zaručí, že chůze v `m2` ani boj a smrt v `m3` nikdy nepohnou
postavami jiných scénářů. Doména `.test` je rezervovaná, žádný
skutečný e-mail to není. Při prvním běhu se účty i postavy založí, další běhy je jen použijí
(skript se nejdřív přihlásí, registruje jen při `invalid_credentials`, takže opakované běhy
nespotřebují limit registrací 10 za 10 minut). Když účet existuje s jiným heslem, skript
skončí s radou nastavit `RONNAGE_E2E_PASSWORD`. Proti serveru, kam mají přístup i jiní, použij
vlastní heslo.

## Scénáře

| Scénář        | Spuštění                  | Co dělá                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `m1`          | `pnpm e2e` (výchozí)      | herní akceptace M1 (níže)                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `m2`          | `pnpm e2e -- m2`          | pohyb, AOI a uložení pozice (níže)                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `m3`          | `pnpm e2e -- m3`          | moby, boj, smrt a oživení (níže)                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `m4`          | `pnpm e2e -- m4`          | zkušenosti, úrovně a jejich uložení (níže)                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `verify`      | `pnpm e2e -- verify`      | ověření e-mailu nového účtu přes mail sink (M4.1, níže)                                                                                                                                                                                                                                                                                                                                                                                                         |
| `reset`       | `pnpm e2e -- reset`       | obnova hesla přes mail sink (P1, níže)                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `report`      | `pnpm e2e -- report`      | nahlášení chyby `POST /api/bug-report` (P1, níže)                                                                                                                                                                                                                                                                                                                                                                                                               |
| `play`        | `pnpm e2e -- play`        | hratelnost M4.2: nový runový mág na Medové louce do úrovně 2, brod, dlouhá cesta kolem hradby jedním klikem, čerstvá úroveň hned po odchodu (níže)                                                                                                                                                                                                                                                                                                              |
| `look`        | `pnpm e2e -- look`        | vzhled postavy M4.3: neplatná volba → `appearance_invalid`, dvě postavy s různým vzhledem, vidí ho ostatní i po návratu (níže)                                                                                                                                                                                                                                                                                                                                  |
| `nav`         | `pnpm e2e -- nav`         | běh M4.5: `run_state`, běh rychlostí z `welcome`, přečasovaná cesta, zámek běhu v boji a jeho uvolnění, `MobState.targetId`/`aggressive`, klik do minimapy, klik přes celou zónu (M4.15), data oblastí v bundlu (níže)                                                                                                                                                                                                                                          |
| `steer`       | `pnpm e2e -- steer`       | pohyb klávesami M4.6: `steer_ack` po krocích přesně 0,5 m v násobcích 1/1024 m, skluz po západní hradbě města, puštění, vypršení bez heartbeatu, `superseded` po `move_to`, běh 0,7 m na krok, zrušení auto-útoku, limit zpráv (níže)                                                                                                                                                                                                                           |
| `chat`        | `pnpm e2e -- chat`        | chat a moderace M4.7: Okolí, šepot, filtr, limit, blokování, nahlášení, GM přes roli z CLI (umlčení, oznámení, kick 4009), ban z CLI (4008, přihlášení 403) (níže)                                                                                                                                                                                                                                                                                              |
| `rest`        | `pnpm e2e -- rest`        | sezení M4.8: `sit_state`, `PlayerState.sitting`, M4.9 vsedě `move_to`/`steer`/vzdálený útok odmítnuty (`error.sit_stand_first`), `sit` hned po úderu → `sit_rejected in_combat`, regenerace vsedě aspoň 2,5× rychlejší než vestoje, vstání (níže)                                                                                                                                                                                                               |
| `loot`        | `pnpm e2e -- loot`        | kořist a inventář M5 + M4.10: startovní výbava, cizí kořist v ochranné době nesebere ani automat souseda a ruční pokus → `not_owner`, sebrání → `inventory_delta`, automatické sebrání bez zprávy `loot_pickup`, nedotčená kořist (ochrana 10 s, `expiring`, zmizí do 15 s + 2 s), výbava mění `pdef`, zničení, inventář po návratu (níže)                                                                                                                      |
| `skills`      | `pnpm e2e -- skills`      | dovednosti a lišta M7: `skills`, výchozí `hotbar`, buff `iron_skin` v `effects` + `cooldowns` + `skill_rejected cooldown` + vypršení, `heavy_blow` na moba v `combat_events`, `hotbar_set` / `hotbar_rejected`, lišta po novém vstupu (níže)                                                                                                                                                                                                                    |
| `events`      | `pnpm e2e -- events`      | události M5.1: GM `/gm event xp 1`, `/gm event start gate_drill` → `event_state` announced a running, dva útočníci s `eventMob`, XP za zabití 20 a po `/gm event xp 2` 40, každý právě jedno `event_reward` (i po novém vstupu), jeden řádek `event_reward` v účetní knize, CLI `events start` / `stop` / `status` (níže)                                                                                                                                       |
| `raid`        | `pnpm e2e -- raid`        | celý nájezd M4.16 s GM v super režimu: odměny podle úrovně, právě jednou, přihlížející nic (asi 3 minuty, mimo `game` i `all`, níže)                                                                                                                                                                                                                                                                                                                            |
| `bots`        | `pnpm e2e -- bots`        | boti serveru M4.19: admin zapne oživení a zátěžový test, shromáždění boti jsou na dohled se značkou, zpráva o testu, zastavení hned (asi 6 minut, profil `bots`, mimo `game` i `all`, níže)                                                                                                                                                                                                                                                                     |
| `settings`    | `pnpm e2e -- settings`    | nastavení v účtu M4.16: `GET` a `PUT /api/settings` ze dvou zařízení, nejnovější změna, starší formát, sloučená mlha, cizí a smazaná postava (níže)                                                                                                                                                                                                                                                                                                             |
| `guest`       | `pnpm e2e -- guest`       | „Hrát jako host“ G1: host bez e-mailu, co jde jen s účtem, mlčenlivý chat, tentýž klíč dvakrát, obsazená adresa, odkaz z mail sinku, vlastní jméno a tytéž věci na konci (níže)                                                                                                                                                                                                                                                                                 |
| `fame`        | `pnpm e2e -- fame`        | „Síň slávy“ M4.19: bez tokenu 401, chybné id 400, pořadí a místa na třech deskách, čerstvá postava s dalším výpočtem (do minuty), cizí postava své místo neprozradí, cesta k totemu v Lipovci (níže)                                                                                                                                                                                                                                                            |
| `delete`      | `pnpm e2e -- delete`      | mazání postav M4.11: `DELETE /api/characters/:id` se špatným jménem a jménem v jiné velikosti písmen → 400, cizí, neznámé a neplatné id → 404, nevalidní tělo → 400, bez tokenu → 401, postava ve světě → 409 `character_online`, po odchodu 204, jméno je znovu volné a limit počítá jen živé postavy, vstup se smazaným id → 4005, smazání všech → prázdný seznam (níže)                                                                                      |
| `admin`       | `pnpm e2e -- admin`       | správcovské menu M4.10 + M4.12: `who` hráče → `forbidden`, `who` GM → `gm_who`, dar, `maintenance_announce` GM → `admin_only`, hlášení chyb (seznam, detail, přečteno), `player_lookup`, ban ze hry (4008, přihlášení 403), `protected`/`self`, umlčení mimo hru, unban, admin ohlásí údržbu a zruší ji, super režim (M4.15), audit (níže)                                                                                                                      |
| `world`       | `pnpm e2e -- world`       | svět M6.2: nová strážkyně/strážce běží po cestách z Lipovce přes Potoční soutěsku na Návrší, do Rákosné a po Pobřežní cestě do Sedla (`discoveries` = `lipovec`, `discovery_found` pro tři kameny, poloha v kraji `highland`), cesta kamenem do Rákosné (4 s sesílání, přistání do 4 m), hned další → `travel_rejected cooldown`, po novém vstupu objevy právě jednou a cesta do Lipovce (níže)                                                                 |
| `shop`        | `pnpm e2e -- shop`        | postavy a obchod M6: cesta k NPC a uzel `first`, vzdálené NPC `too_far`, nákup, `price_changed`, `not_enough_gold`, prodej, zpětný odkup dvojklikem právě jednou, `left`, uzel `again`, odkup po novém vstupu, `inventory verify` a ledger se zdrojem NPC (níže)                                                                                                                                                                                                |
| `chest`       | `pnpm e2e -- chest`       | truhly M6.5, dvě postavy jednoho účtu ve světě naráz: klik na truhlu bez rozhovoru, část hromádky, rozdělení a srovnání, `level_too_low` na 1. úrovni, druhá postava uloží věci i zlaťáky a první je hned vidí a vezme, obě sahají po téže věci (dostane ji jedna), odchod uprostřed přesunu, `inventory verify` a ledger, kde každá transakce dá nulu. Potřebuje CLI `moderation` a `inventory` a databázi (úroveň druhé postavy)                              |
| `quest`       | `pnpm e2e -- quest`       | úkoly M6.1: `quest_log` po vstupu, `no_session`, `wrong_npc`, odměna, dvojí odevzdání jednou, předměty ve světě s přerušením, odchod uprostřed a návrat hned i po 3 s, plný batoh `bag_full`, denní zakázky, shoda s CLI `quests`, `inventory verify` (níže)                                                                                                                                                                                                    |
| `town`        | `pnpm e2e -- town`        | přístavní město M6.3: cesta kamenem, pěší trasa přes molo a most k majáku, druhý klient do 5 cm, WASD u hradby, návrat na molo, obchody o desetinu dražší, dopis a lucerny, `inventory verify` (níže)                                                                                                                                                                                                                                                           |
| `wilds`       | `pnpm e2e -- wilds`       | zem, která bolí, a vzácný lov (M4.18): vstup na prasklině bez popálení, popálení 3,5 %, klávesy přes prasklinu, klik kolem ní, smrt bez vraha, počítadlo lovu po odchodu, jelen nejpozději po 16 kusech                                                                                                                                                                                                                                                         |
| `ashfolk`     | `pnpm e2e -- ashfolk`     | tábory Popelářů (R2.2): tři ohniště, ke kterým se dojde nepozorovaně, jedna rána přivolá právě dvojici, ohlášený útok, šest Popelářů a čtyři šátky, čtyři věci z Jižního ohniště, pozdravy Blanky a Ignáce, žádné XP                                                                                                                                                                                                                                            |
| `chain`       | `pnpm e2e -- chain`       | řetěz událostí (R2.3) na cvičném ohni: CLI `events start event.fire_drill`, slova zóny, `event_state` druhu `chain`, druhá postava vstoupí uprostřed, vlče, uhašení přes `quest_use`, právě jedna odměna i po novém vstupu, odmítnutí před začátkem, `events stop event.fire_drill` bez odměny, `events status`                                                                                                                                                 |
| `summit`      | `pnpm e2e -- summit`      | vrchol Hlásky (R2.4): spící oblouk `locked`, s úkolem nahoru (`travel_state.portal`, bez čekání), `too_far` a `not_needed`, strážce ve třech fázích, druhá postava vedle z něj neuvidí ani číslo, jen `encounter_fighters`, konec ranou super režimu, ohniště, dolů, zlaťáky a zbroj bez XP, zakázka se třemi uhlíky                                                                                                                                            |
| `answers`     | `pnpm e2e -- answers`     | odpovědi (R3): hráč odpovědět nemůže a o ničem neví, správce úrovně 14 si půjčí odpověď (`branch_state` před `gm_result`), Podseknutí je Naplno a čeká pod starým id, vrácená a po odchodu pryč. S `question` v `content/branches.yaml` i celá zkouška: dva stíny, první odpověď zdarma, tlačítko za body u Alžběty, jiná odpověď za svíčku, odměna                                                                                                             |
| `tide`        | `pnpm e2e -- tide`        | příliv (P1): na první úrovni člunem z Kotvína do Brodce, kámen Brodce, Háta s vlastním krámem, Čeněk s truhlami, nález dne `too_far`, vyhrabaný právě jednou i po novém vstupu a bez XP, s `RONNAGE_E2E_WORLD_CLOCK_CMD` celý příliv (čtyři starty serveru s posunutým časem světa a jízda proudem, níže), člunem domů                                                                                                                                          |
| `shoals`      | `pnpm e2e -- shoals`      | mělčiny (P2 až P5): nájemníček, `quest.the_order` u Čeňka a vlastní souboj u boudy, tři lampy Velké vody spuštěné z CLI (`need`, odměna, další krok, `events status` zná okno přílivu), s `RONNAGE_E2E_WORLD_CLOCK_CMD` Pan domácí s začátkem přílivu, obě lampy u Dvorku (`lamps`) a zakázka Háty                                                                                                                                                              |
| `maintenance` | `pnpm e2e -- maintenance` | ohlášená údržba P1.2 přes CLI: ohlášení a zrušení před časem, zavření v čase (připomínky v posledních 10 s, `closing`, `error` 4010, zavření), vstup → 4010, zrušení po čase → návrat na uloženou pozici, volitelně restart serveru (níže); odpojí všechny, proto běží poslední                                                                                                                                                                                 |
| `party`       | `pnpm e2e -- party`       | družina D1: dva kamarádi a třetí, který se nic nedozví: seznam, „Teď ne“, ano, jeden tvor pro oba, „Srovnat krok“, „Sejít se“, druhá stránka, znovu spolu (s `RONNAGE_E2E_RESTART_CMD` po skutečném restartu), blokace. Potřebuje mail sink a databázi (úrovně a místa); kde družina spí, řekne to a skončí                                                                                                                                                     |
| `companion`   | `pnpm e2e -- companion`   | společník D2: Toník a host (kde server hosty nebere, hráč): bez úkolu `unknown`, úkol, první zapískání u jeho lavice, jde, čeká a jde domů, kamínek u vlků, po oživení a po kameni pěšky, s kamarádem ve svazku doma, před táborem Popelářů stojí venku; druhý klient se nic nedozví. Potřebuje mail sink a databázi (úrovně a místa); kde společníci spí, řekne to a skončí                                                                                    |
| `castle`      | `pnpm e2e -- castle`      | hrad Strážov (H1): host na úrovni 1 dojde pěšky z Lipovce k hradu, objeví ho až za vnější branou, promluví s Kunhutou, projde patro i hradby a vyjde na věž; za celou cestu ani jedna rána, po návratu stojí tam, kde odešel. Stačí server, který bere hosty, jinak se přeskočí                                                                                                                                                                                 |
| `game`        | `pnpm e2e -- game`        | `verify`, `reset`, `report`, `m1` až `m4`, `play`, `look`, `nav`, `steer`, `chat`, `rest`, `loot`, `skills`, `events`, `settings`, `guest`, `fame`, `delete`, `admin`, `world`, `shop`, `chest`, `quest`, `town`, `wilds`, `ashfolk`, `chain`, `summit`, `answers`, `tide`, `shoals`, `party`, `companion`, `castle` a nakonec `maintenance` (scénáře všech milníků, funguje i proti `pnpm dev`)                                                                |
| `entrypoint`  | `pnpm e2e -- entrypoint`  | jen nginx kontejner: `index.html` a hashované assety (immutable cache, CSP bez inline skriptů, v bundlu jsou cesty API a české texty), `/ws/api/*`, `/metrics`, `/ws/metrics` → 404, žádné CORS hlavičky pro cizí `Origin` (API i Colyseus), tělo nad 32 kB → 413, `/verify-email` a `/reset-password` vrací SPA (`index.html`, `no-cache`), `/content-hash.txt` má otisk obsahu (`no-cache`), `/download/` nabízí balíčky aplikace, nebo je tam 404 (ADR 0054) |
| `shell`       | `pnpm e2e -- shell`       | klientská skořápka M4.4 (jen klient, sestavený bundle, níže)                                                                                                                                                                                                                                                                                                                                                                                                    |
| `assets`      | `pnpm e2e -- assets`      | jen doručení assetů z `all` (`/CREDITS.md`, GLB s typem a immutable cache); potřebuje nginx se sestaveným klientem (M4.3.1)                                                                                                                                                                                                                                                                                                                                     |
| `all`         | `pnpm e2e -- all`         | `entrypoint`, doručení assetů M4.3 (`/CREDITS.md`, GLB s typem a cache), `manifest`, `shell`, `verify`, `reset`, `report`, `m1`–`m4`, `play`, `look`, `nav`, `steer`, `chat`, `rest`, `loot`, `skills`, `events`, `settings`, `guest`, `fame`, `delete`, `admin`, `world`, `shop`, `chest`, `quest`, `town`, `wilds`, `ashfolk`, `chain`, `summit`, `answers`, `tide`, `shoals`, `party`, `companion`, `castle` a nakonec `maintenance`                         |

`entrypoint` dává smysl jen proti compose stacku (port 8080). Pod Vite dev serverem assety,
CSP ani `/ws/api/` neplatí.

## Co se kontroluje (scénář m1)

1. `GET /health` je `ok`, `GET /api/meta` má verzi protokolu skriptu a obě třídy.
2. Účty A a B: přihlášení (případně registrace + přihlášení), cookie `ronnage_rt` má
   `HttpOnly`, `SameSite=Strict`, `Path=/api/auth` a kladné `Max-Age`. `GET /api/characters`
   bez tokenu vrací 401.
3. Postavy: založí se, když účet žádnou nemá.
   3b. (M4.9) Účet A: `GET /api/characters` má `maxCharacters` 3; dokud má A méně postav,
   založí další s náhodným jménem jen z písmen (`Druha` + 8 malých písmen), každé založení je 201,
   seznam se prodlouží o jednu a první postava zůstane první; při třech postavách `POST` →
   409 `character_limit_reached {max: 3}`. A pak vstoupí druhou postavou (`welcome`, `self`) a
   odejde. Trvalé testové účty jsou plné po prvním běhu, projde obojí.
4. Odmítnuté joiny: nesmyslný token → 4004, token A + postava B → 4005, starý protokol → 4001.
5. A a B vstoupí (`welcome` se zónou postavy, `self`), do 3 s vidí oba hráče se správným jménem
   a třídou. Stojí-li A dál než 12 m od B (např. po ručním hraní za `e2e-a` v prohlížeči), dojde
   nejdřív k B (M4.5).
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
   `error.move_blocked`, žádná `path`. Hned potom klik daleko na skalnatý svah (230, 230) → `path`
   s `route` (dlouhá cesta, M4.15), po `stop` postava stojí a `route_ended` nepřijde.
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
skalnatý svah (168, 228) na dohled minibosse, který žije v jeho jihozápadním rohu. Celý scénář má limit 4 minuty (1,5× s opakováním).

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
   `respawn_s + 10` s (25 s) se na louce objeví nový vlk s vyšším id (vzácný Šedotesák žije ve svém koutě a vlkovi místo nebere).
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
11. M6: otisk obsahu. Vstup s hodnotou `/content-hash.txt` projde, s jinou platnou hodnotou server
    odmítne s 4001 (jiný obsah v image serveru a klienta by nepustil nikoho). Krok se přeskočí jen pod
    Vite dev (HTML s `/@vite/client`); chybějící soubor nebo jiná odpověď je chyba.

Krok 5 počítá s výchozím `EMAIL_RESEND_COOLDOWN_S` (60 s), kroky 1–5 trvají jednotky sekund.
Krok 6 vyžaduje, aby `PUBLIC_BASE_URL` serveru odpovídal adrese, proti které E2E běží (dev compose
`http://127.0.0.1:8080`, `pnpm dev` `http://127.0.0.1:5173`).

## Co se kontroluje (scénář reset)

Čerstvý **neověřený** účet `e2e-reset-<náhodný hex>@ronnage.test` (heslo `RONNAGE_E2E_PASSWORD`),
server, který umí posílat e-maily, a běžící mail sink ([ADR 0018](../../docs/adr/0018-password-reset.md)).
Nové heslo si skript pro každý běh vygeneruje a nikde ho nevypisuje.

1. `GET /api/meta` má `passwordReset.enabled: true` (jinak skončí s radou k SMTP).
2. Registrace → 201, přihlášení → 200 s `emailVerified: false` (refresh cookie A si skript nechá).
3. `POST /api/auth/password-reset/request` pro adresu bez účtu `e2e-nobody-…@ronnage.test` → 204
   a do 2 s pro ni v sinku nic není; `{email: "x"}` → 204; `{}` a `{email, extra: 1}` → 400
   `invalid_request`. Pro účet zatím žádný e-mail o obnově.
4. Žádost pro účet → 204 a do 10 s e-mail s předmětem `email.reset.subject` z katalogu (registrační
   e-mail má jiný předmět): `multipart/alternative`, textová i HTML část obsahují stejný odkaz
   `<PUBLIC_BASE_URL>/reset-password#token=<43 znaků>` (token jen ve fragmentu, žádná query), HTML
   má tlačítko (`href`), viditelnou adresu a `color-scheme`.
5. Druhá žádost hned → 204 a do 2 s žádný další e-mail o obnově (tichý cooldown na účet).
6. `confirm {token: "x"}` → 400 `reset_token_invalid`; `GET /api/auth/password-reset/confirm` →
   404; skutečný token s pětiznakovým heslem → 400 `password_too_short` s `params.min` 10.
7. Skutečný token s novým heslem → 204, podruhé → 400 `reset_token_invalid` (jednorázový).
8. Refresh s cookie A → 401 `session_expired` (všechny relace zneplatněné), přihlášení starým
   heslem → 401 `invalid_credentials`, novým → 200 s `emailVerified: true` (odkaz dokazuje
   adresu) a `GET /api/characters` → 200.

Kroky 3–5 počítají s výchozím `PASSWORD_RESET_COOLDOWN_S` (60 s) a limitem žádostí na IP
(10 za 10 min, v dev compose × 20). Krok 4 vyžaduje, aby `PUBLIC_BASE_URL` serveru odpovídal adrese,
proti které E2E běží.

## Co se kontroluje (scénář report)

Čerstvý ověřený účet `e2e-report-<náhodný hex>@ronnage.test` se strážcem `Hlasatel<8 náhodných
písmen>` ([ADR 0019](../../docs/adr/0019-bug-reports.md)):

1. Bez `Authorization` → 401 `unauthorized`; `{}` → 400 `invalid_request`; popis s 5 znaky →
   400 `invalid_request`.
2. Úplné hlášení (kategorie `graphics`, vlastní postava a zóna, pozice, velikost okna, dvě
   smyšlené chyby klienta, jedna s textem jako e-mailová adresa) → 201 `{id}` (uuid).
3. Totéž s náhodným cizím `characterId` → 201 (server ho zahodí; to i zamaskování e-mailu
   v chybách ověřují serverové testy, API řádek nevrací). Obě id se liší.

Scénář pošle 4 požadavky s tokenem, tedy pod limitem 5 hlášení za hodinu na účet i v produkci.
Hlášení zůstanou v tabulce `bug_report` (verze klienta `00000000.0000-e2e`); provozovatel je
uvidí v `reports list` a smaže je úklid po `BUG_REPORT_RETENTION_DAYS`.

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
4. Zpět na spawn. Jeden klik `move_to (20, 140)` s během (za západní hradbou, 40 m vzdušnou čarou,
   nejkratší cesta asi 174 m) → `path` s `route` do cíle, další úseky `path {extended: true}` se stejným
   `seq`, poslední bez `route`, a postava bez zastavení dojde přesně do cíle (dlouhé cesty, M4.15, ADR
   0048; do M4.15 se cesta zkrátila na 160 m). Pak chůze na (28, 140) a `move_to (10, 140)` (asi 209 m,
   dřív `detour`) → také `route`; po `stop` už žádný další úsek nepřijde. Délky nejkratších cest
   dokazuje `tools/map-gen/src/routes.test.ts` na skutečné navigační mřížce.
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

## Co se kontroluje (scénář nav)

Rychlost chůze a běhu bere scénář ze serverového `welcome` (`runSpeedsOf` v `src/run-speed.ts`:
`playerSpeedMps`, `runFactor`, běh = jejich součin, od M4.8.1 5 × 1,8 = 9 m/s; scénář selže, když
`welcome` chybí nebo je běh vypnutý). Ostatní čísla z obsahu (konstanty `NAV_CONTENT`
v `src/nav.ts`): konec boje 1,5 s po zabití (`fight_over_s`), poloměr minimapy na druhém stupni přiblížení 60 m.

1. Nový ověřený runový mág vstoupí na spawn (60, 140) a do 2 s po `self` dostane
   `run_state {run: false, locked: false}`; rychlosti z `welcome` se zalogují.
2. `set_run {run: true}` → `run_state {run: true, locked: false}`.
3. `move_to (104, 136)` s `run: true` → `path.speed` = rychlost běhu (± 1e-6), bez `retimed`.
4. Po 0,6 s `set_run {run: false}` → `path {retimed: true}` se stejným `seq`, rychlostí chůze, prvním
   bodem do 1 m od dekódované pozice a stejným posledním bodem; žádná nová naplánovaná cesta.
5. Během na Medovou louku, boj s pasivním mobem: po prvním vlastním úderu `run_state.locked`,
   `targetId` moba je vlastní entita, dokud se brání (jinak další boj, nejvýš 4), žádný
   začátečnický mob nemá `aggressive`; hned po zabití `move_to {run: true}` dá rychlost chůze.
6. Nejpozději 1,5 s + 1,5 s po smrtelné ráně server sám pošle `run_state {locked: false}`
   a `move_to {run: true}` dá zase rychlost běhu.
7. „Klik do minimapy“: ze středu louky (83, 76) `move_to (40,6; 33,6)` 60 m na severozápad →
   `path` (ne `too_far`). „Klik do mapy“ (M4.15): `move_to` na kámen Hláska (830, 762) → `path`
   s `route`, za běhu aspoň dva další úseky `path {extended: true}` se stejným `seq` a postava mezi nimi
   ani jednou nestojí; po `stop` žádný další úsek ani `route_ended`.
8. Sestavený klient (ne pod Vite dev serverem) obsahuje v některém chunku data oblastí
   (`honey_meadow` s `levelRange {min: 1, max: 2}`), `conBands` a klíč `ronnage.settings.v1`.

## Co se kontroluje (scénář steer)

Pohyb klávesami (M4.6, ADR 0022) bez prohlížeče: skript posílá `steer` jako klient (nový `seq` =
nový záměr, heartbeat každých 200 ms se stejnou zprávou) a čte `steer_ack`. Čísla (konstanty
`STEER_CONTENT` v `src/steer.ts`): `steer_timeout_s` 0,6 s, tick 100 ms; délky kroků se počítají
z rychlostí ve `welcome` (`runSpeedsOf`, `stepUnitsOf`): chůze 5 m/s = 512/1024 m na tick, běh
od M4.8.1 9 m/s = 922/1024 m (dříve 7 m/s = 717); souřadnice zóny greenhollow: spawn (60, 140), západní hradba města
blokuje x < 25,0 mezi z 110 a 170.

1. Noví ověření strážci S (řídí) a O (pozoruje) vstoupí na spawn; rychlosti z `welcome` musí
   mít zapnutý běh a chůze se musí vejít do pevných bodů a časových limitů kroků 2–3
   (`walkSpeedProblem`).
2. `steer` na západ (úhel 49152) s heartbeaty 1 s: všechna potvrzení aktivní, první má `steps` 1,
   pozice jsou násobky 1/1024 m a mezi dvěma potvrzeními ubude x přesně o 0,5 m na krok.
3. Dál na západ, dokud se x nepřestane měnit (hradba, x ∈ [25,0; 25,05]), pak 4 s na
   severozápad (40960): žádné potvrzení nemá x < 25,0, poslední x ∈ [25,0; 25,05], z kleslo aspoň
   o 3 m (skluz po zdi) a O vidí `moving: true`.
4. `angle: null` (nový `seq`) → `steer_ack {steps: 0, active: false, ended: 'released'}`, S stojí
   (vlastní pohled i O).
5. Nový záměr bez heartbeatu → do 1,5 s `ended: 'expired'`; opakování téhož `seq` postavou
   nepohne (žádné aktivní potvrzení do 0,5 s).
6. `steer` na východ, pak `move_to` na spawn → `ended: 'superseded'` a `path`; S dojde na spawn.
7. `steer` na východ s `run: true` → kroky přesně podle rychlosti běhu (9 m/s → 922/1024 m);
   `angle: null, run: false`.
8. Na Medové louce útok na pasivního moba, pak `steer` → `auto_attack {target: null, reason:
'command'}` (když mob padne dřív, zkusí se další, nejvýš 3).
9. 30 zpráv `steer` za méně než sekundu → `error` 4003 `rate_limited`, spojení zůstane a další
   `steer` dostane potvrzení. Jiné chyby ani `move_rejected` za celý scénář nepřijdou.

## Co se kontroluje (scénář chat)

Scénář M4.7 ([docs/milestones/M4.7.md](../../docs/milestones/M4.7.md) §11.1,
[ADR 0023](../../docs/adr/0023-chat.md), [ADR 0024](../../docs/adr/0024-roles-moderation.md))
potřebuje vedle mail sinku i **operátorské CLI** `moderation` s přístupem k databázi stacku: roli
GM a ban lze dát jen přes něj a seznam nahlášení a audit čte také jen ono. Příkaz je
v `RONNAGE_E2E_MODERATION_CMD` (výchozí `npx --yes pnpm@12.30.1 --filter @ronnage/server
moderation`, spouští se z kořene repa s `DATABASE_URL=$RONNAGE_E2E_DATABASE_URL`):

```bash
# pnpm dev nebo dev compose (postgres publikovaný na 127.0.0.1:5432)
RONNAGE_E2E_DATABASE_URL=postgres://ronnage:ronnage@127.0.0.1:5432/ronnage pnpm e2e -- chat
# compose stack: CLI uvnitř kontejneru serveru (má vlastní DATABASE_URL)
RONNAGE_E2E_MODERATION_CMD='docker compose exec -T server node dist/moderation.js' pnpm e2e -- chat
# server s rychlejší kontrolou moderace (MODERATION_POLL_INTERVAL_S=2), kratší čekání na ban
RONNAGE_E2E_MODERATION_POLL_S=2 pnpm e2e -- chat --base-url http://127.0.0.1:5297
```

Dva nové ověřené účty A a B (`e2e-chat-a-…@ronnage.test`, postavy `Mluvka…` a `Hlasek…`)
vstoupí na spawn ve městečku. Nové postavy mají přísnější limit chatu (jedna zpráva za 4 s, burst
2), skript proto při nečekaném `rate_limited` počká `retryInS` a zprávu pošle znovu. Každý text
má jiné počítadlo slovy („(jedna dva)“), protože filtr při hledání opakované zprávy číslice
zahazuje.

0. CLI funguje: `moderation audit --limit 1 --json` (jinak skript hned skončí s radou, kterou
   proměnnou nastavit).
1. Oba dostanou `chat_status {role: player, mutedUntil: null}` a prázdný `block_list`; když spawn
   dá postavy dál než 25 m od sebe, A dojde k B. A napíše do Okolí → B dostane `chat_message
{channel: say, fromName: A, text}` (s `fromEntityId` A), A ozvěnu.
2. B šeptá A → A ho dostane, ozvěna B má `toName` A; šepot neznámému jménu → `chat_rejected
not_found` s `params.name`.
3. Odkaz (`www.priklad.cz`) → `link`; první celé slovo z `filter.blocked` v
   `content/moderation.yaml` (bez `*`) → `blocked_word`; tři zprávy rychle za sebou → aspoň jedno
   `rate_limited` s celým `retryInS ≥ 1` a stejným `params.seconds`.
4. A zablokuje B → `social_result ok`, `block_list` obsahuje B; B napíše do Okolí i šeptem A →
   B dostane obě ozvěny, A za 2 s nic; A odblokuje → `block_list` bez B a další řádek B dorazí.
5. A nahlásí B (`spam`, poznámka) → `social_result ok`; `moderation reports list --status new
--json` obsahuje nahlášení s `targetName` B a v `context` aspoň jeden řádek, který B napsal.
6. B pošle `gm_command` → `gm_result forbidden`. `moderation role B gm --operator e2e`, počká na `chat_status` s rolí `gm` (povýšení přijde pollem
   do `RONNAGE_E2E_MODERATION_POLL_S` + 3 s); B umlčí
   A na 1 min → `gm_result ok`, A dostane `chat_status` s `mutedUntil` a `system_msg
system.muted`, jeho zpráva → `chat_rejected muted`; B zruší umlčení → `chat_status` bez umlčení,
   `system.unmuted` a A zase píše.
7. B pošle `announce` → A dostane `system_msg system.announce {text, from: B}`. (Mezi dvěma
   příkazy GM scénář čeká aspoň 600 ms, protože přenosový limit `gm_command` je 2/s.)
8. `moderation audit --limit 100 --json` obsahuje `mute`, `unmute` a `announce` od `gm:<B>`
   (`source game`) a změnu role B (`source cli`).
9. B vyhodí A (`kick`) → A dostane `error 4009` a spojení se zavře; A se znovu připojí.
10. `moderation ban A --days 1` → živé spojení A dostane `error 4008` do
    `RONNAGE_E2E_MODERATION_POLL_S` + 3 s; nový vstup do zóny → odmítnutí 4008; přihlášení → 403
    `account_banned`.

Úklid (i po chybě): `moderation unban A` a `moderation role B player`. Účty zůstávají v databázi
(jako u `verify`), řádky auditu se smazat nedají (append-only). Chatové texty jsou jen vlastní
texty skriptu; výstup CLI se při chybě zkrátí a hesla z adres databáze se v něm nahradí `***`.

## Co se kontroluje (scénář rest)

Sezení a rychlejší regenerace (M4.8, [ADR 0025](../../docs/adr/0025-mouse-controls-resting.md),
[docs/milestones/M4.8.md](../../docs/milestones/M4.8.md) §10.1) bez prohlížeče: skript posílá
`sit` jako klient a čte `sit_state`, `sit_rejected`, `vitals` a `PlayerState.sitting`. Čísla
(konstanty `REST_CONTENT` v `src/rest.ts`, test je porovná s `content/balance.yaml`):
`sit_factor` 3, `out_of_combat_s` 8, regenerace 2 % maxima HP za sekundu.

1. Nový ověřený účet R (runový mág na spawnu) vstoupí do zóny → `sit_state {sitting: false,
regenFactor: 3}` bez důvodu, vlastní `PlayerState.sitting` je `false`.
2. `sit {sit: true}` → `sit_state {sitting: true, reason: 'command'}` a `PlayerState.sitting` `true`.
3. (M4.9, nejdřív vstát) vsedě `move_to` k bráně → `move_rejected {reason: 'immobile', i18nKey:
'error.sit_stand_first'}` bez `path`; nový `steer` (s heartbeaty po 200 ms) → totéž, heartbeaty
   už nedostanou odpověď; žádný `sit_state`, `PlayerState.sitting` zůstane `true`. Je-li v dohledu
   živý tvor mimo dosah mága (10,5 m + 4 m rezerva, do 36 m), `attack` → `combat_rejected
{out_of_range, error.sit_stand_first}` a postava sedí dál. Pak `sit {sit: false}` →
   `sit_state {sitting: false, reason: 'command'}` a `move_to` k bráně → `path`.
4. Cesta na Medovou louku a `skill_use skill.heavy_blow` na pasivního moba vzdáleného aspoň 6 m
   (přednostně mechový brouk, ušák na nízkém HP utíká). M4.16: server postavu dovede na dosah:
   `skill_approach` se `seq` použití, hned po něm `path` se stejným `seq`, na místě záznam
   `combat_events` se `skill: 'skill.heavy_blow'` a `src` = vlastní postava (při minutí nový pokus
   po přebití, nejvýš 3) a `skill_approach {approach: null}`; hned znovu → `skill_rejected cooldown`.
   Pak skript moba dorazí, aby odchod nebyl odchodem z boje.
5. `hotbar_set` pozice 3 → prázdná, pozice 5 → nejlepší lektvar many, poslední pozice obou stránek (9 a 19) → lektvar a čaj:
   každá odpověď je celá `hotbar` (20 pozic); útok a sednutí → `hotbar_rejected {reason: 'basic_action'}`, dovednost
   runového mága → `hotbar_rejected {reason: 'not_class_skill'}`.
6. Odchod a nový vstup jiným spojením → `hotbar` je uložená lišta. Žádná zpráva `error` za celý
   scénář nepřijde.

## Co se kontroluje (scénář events)

Události lite (M5.1, [ADR 0033](../../docs/adr/0033-events-lite.md),
[docs/milestones/M5.1.md](../../docs/milestones/M5.1.md) §11) bez prohlížeče. Čísla (konstanty
`EVENTS_CONTENT` v `src/events.ts`): cvičný poplach `event.gate_drill` (jedna vlna, dvě popelavá
vlčata, odpočet 5 s, odměna 50 XP, 5 SP a 20 peněz bez předmětu), vlče dává 20 XP.

1. Dva nové ověřené účty: A strážec (před vstupem dostane roli GM z CLI moderace), B runový mág;
   oba dojdou dovnitř východní brány (90, 138).
2. A `/gm event xp 1` (ruční násobek, aby víkendové okno nezkreslilo XP) → `gm_result
event_xp_set {factor: 1}`; běží-li invaze, A ji napřed `/gm event stop`.
3. A `/gm event start gate_drill` → `event_started {event: event.gate_drill.name}`; A i B dostanou
   `event_state` announced a pak running (vlna 1/1), A vidí dva útočníky s `eventMob`.
4. Oba bijí první vlče → `xp_gain` vraha je 20. A `/gm event xp 2` → oba vidí `event_state
xp_boost running` s násobkem 2. Oba bijí druhé vlče → `xp_gain` vraha je 40. Kdo padne, oživí
   se ve městě (vlčata jdou na tržiště) a bojuje dál.
5. Oba dostanou `event_state success`, oprávněné `event_progress`, právě jedno `event_reward`
   (50 XP, 5 SP, 20 peněz, bez předmětu) a `inventory_delta` s důvodem `event_reward`.
6. B odejde a vstoupí znovu → do 5 s žádné další `event_reward`; `inventory ledger <B> --json` má
   právě jeden řádek `event_reward` s +20 penězi.
7. Po konci zobrazení výsledku CLI `events start event.gate_drill --wait 20` → `ok`, A vidí
   oznámení; `events stop` → `ok`, A i B vidí `ended` (`stopped`); `events status` ukazuje ruční
   násobek ×2.
8. Úklid (vždy): `/gm event xp off` (bez spojení `events xp off` z CLI), případná invaze
   zastavena, role A zpět na hráče.

Potřebuje stejné nastavení jako `chat` (CLI moderace a `RONNAGE_E2E_DATABASE_URL`) a k tomu CLI
událostí a inventáře (`RONNAGE_E2E_EVENTS_CMD`, `RONNAGE_E2E_INVENTORY_CMD`; compose
`docker compose exec -T server node dist/events.js` a `… dist/inventory.js`). Server musí běžet
s `EVENTS_POLL_INTERVAL_S` > 0 (výchozí 5 s), jinak krok 7 skončí `no answer within 20 s`.

## Co se kontroluje (scénář raid)

Celý nájezd na město s odměnami podle úrovně (M4.16,
[docs/milestones/M4.16.md](../../docs/milestones/M4.16.md) §10). Trvá asi 3 minuty, proto není v `game` ani
`all`; potřebuje stejná CLI jako `events`. GM A zapne super režim a nájezd spustí, počká, až si začátečník
B vlastními údery vyslouží podíl (`event_progress {eligible: true}`), a pak porazí zbytek. A i B dostanou
právě jednu odměnu podle **své** úrovně (XP `max(30, 4 % úrovně)`, zlaťáky z tabulky, jeden stoh lektvarů
nebo kapuci), C na náměstí nic. Po novém vstupu B nepřijde nic dalšího a ledger má jeden řádek
`event_reward`.

## Co se kontroluje (scénář bots)

Boti serveru ze záložky „Boti“ (M4.19, [docs/milestones/M4.19.md](../../docs/milestones/M4.19.md) §10). Trvá asi 6 minut a chce zónu pro
sebe, proto není v `game` ani `all`. Potřebuje CLI moderace jako `chat` a stack s profilem `bots` a proměnnou `BOTS_SERVICE_TOKEN`
(dev compose má vývojovou hodnotu): `docker compose --profile bots up -d --build`.

1. Čerstvý účet dostane roli admin, `bots_watch` → `gm_bots {enabled: true}` a služba je `ok`.
2. `bots_life` se 3 boty → po jednom přijdou tři; `gm_who` je uvádí zvlášť, `total` jsou jen hráči.
3. `bots_load_start` se 6 boty na 5 minut → krok bez botů, 3 a pak 6 kolem správce, všichni v jeho `state.players` s `bot: true`, potom
   rozptýlení. `gm_bots_reports` přijde samo: `finished`, každý krok má všechny boty, ticky, procesor, paměť a žádnou chybu. V síni slávy
   žádný z nich není.
4. Oživení samo pokračuje; `bots_stop all` → do 4 s ve hře není žádný bot.
5. Úklid (vždy): `bots_stop all`, role zpět na hráče.

## Co se kontroluje (scénář fame)

„Síň slávy“ (M4.19, [ADR 0065](../../docs/adr/0065-hall-of-fame.md)) jen přes `GET /api/hall-of-fame`, na dvou čerstvých účtech jako
`delete`: bez tokenu 401, chybné id postavy 400; tři desky mají nejvýš 50 řádků, správné pořadí a místa (stejný výsledek = stejné
místo) a v odpovědi není e-mail ani id účtu. Čísla se počítají jednou za minutu, čerstvá postava se proto objeví nejpozději
s dalším výpočtem; cizí účet její místo nedostane. Nakonec postava vstoupí do hry a dojde ze spawnu k totemu v Lipovci (74, 143): sloup sám není průchozí, zastaví se
před ním do 2,5 m a jména přečte tam, stále ve hře. Scénář běží bez prohlížeče: ověřuje, že je totem pevný a dá se k němu dojít, **ne samotné okno klienta**
(to hlídají testy `totem-visit`, `fame-window` a `fame-totems` v `apps/client`). Trvá asi minutu.

## Co se kontroluje (scénář settings)

Nastavení v účtu (M4.16, ADR 0056, [docs/milestones/M4.16.md](../../docs/milestones/M4.16.md) §9) jen přes
`GET` a `PUT /api/settings`: nový účet nemá nic; starší změna druhého zařízení prohraje, novější vyhraje,
starší `format` nikdy nepřepíše novější, mlha mapy se sloučí; bez tokenu 401, neznámá nebo příliš velká část
a rozbité tělo 400; cizí účet části postavy nečte ani nezapíše; smazání postavy smaže její části a účet si
svoje nechá. Zakládá si dva účty jako `delete`.

## Co se kontroluje (scénář guest)

Potřebuje server s hosty (`GUESTS_MAX` nad 0, otevřené dveře) a mail sink. Bez povinného ověření e-mailu (`EMAIL_VERIFICATION_REQUIRED=false`)
proběhne také, krok 6 je pak hned hotový.

1. `POST /api/guest` bez hlavičky 403, s neznámým povoláním 400, jinak postava s daným jménem a účet bez e-mailu.
2. Založení postavy, vlastní jméno a síň slávy vrací 403 `guest_not_allowed`.
3. Vstup do světa, chat odpoví `guest`.
4. Obnovení dvakrát s **týmž** klíčem (nerotuje): tatáž postava a tytéž věci.
5. Obsazená adresa 409 `email_taken`, vlastní 202 a účet je dál hosta.
6. Odkaz z mail sinku udělá z téhož účtu hráčský, běžící hra se nezmění a pod daným jménem se dál nepíše.
7. Vlastní jméno: ve světě 409, dané jméno 400, pak jednou ano a podruhé 409.
8. Přihlášení novým heslem najde tutéž postavu s týmiž věcmi a chat ji pustí ke slovu.

## Co se kontroluje (scénář delete)

Scénář M4.11 ([docs/milestones/M4.11.md](../../docs/milestones/M4.11.md) §13,
[ADR 0042](../../docs/adr/0042-character-deletion.md)) ověří mazání postav jen přes HTTP API
a WebSocket, bez prohlížeče a bez CLI. Založí dva čerstvé účty ověřené přes mail sink:
`e2e-delete-a-<hex>@ronnage.test` (strážce `Mazal<8 písmen>`) a `e2e-delete-b-…` (cizí účet, postavu
nepotřebuje). Kroky:

1. A má tři postavy (`fillCharacterSlots`), čtvrtá → `409 character_limit_reached {max: 3}`.
2. `DELETE` první postavy A s `confirmName` `"x"` a se jménem v opačné velikosti písmen → obě
   `400 character_confirm_mismatch`; A má dál tři postavy.
3. B maže postavu A → `404 not_found`, stejně neznámé UUID a id, které není UUID; tělo s cizím
   klíčem → `400 invalid_request`; bez `Authorization` → `401 unauthorized`.
4. A vstoupí do světa druhou postavou (`welcome`, `self`), `DELETE` → `409 character_online`.
   Po odchodu (seznam počká na uložení) `DELETE` → `204` bez těla (dokud server postavu ještě
   odpojuje, smí odpovědět `character_online`: nejvýš 5 opakování po 500 ms).
5. `GET /api/characters` → dvě postavy ve stejném pořadí, `maxCharacters` 3, smazaná chybí.
6. Nová postava se jménem smazané → `201` s novým id, účet je znovu plný (další → 409).
7. Vstup do zóny se smazaným id → odmítnutí `4005` (`character_not_found`).
8. `DELETE` smazaného id znovu → `404`.
9. Smazání všech tří postav → `204`, seznam je prázdný (`maxCharacters` 3), tedy prázdné lobby.

Účet A pošle 8 požadavků `DELETE` (s opakováním z kroku 4 nejvýš 13), limit je 10 za 10 minut
na účet násobený `HTTP_RATE_LIMIT_SCALE` (dev compose 20). Proti serveru s násobkem 1 tedy
spouštěj scénář jednou za 10 minut na stejný účet (každý běh má účty nové, takže to platí
automaticky).

## Co se kontroluje (scénář admin)

Scénář M4.10 ([docs/milestones/M4.10.md](../../docs/milestones/M4.10.md) §11,
[ADR 0037](../../docs/adr/0037-admin-menu.md)), rozšířený v M4.12
([docs/milestones/M4.12.md](../../docs/milestones/M4.12.md) §8,
[ADR 0045](../../docs/adr/0045-admin-tools-ban-bug-inbox.md)), ověří příkazy, které posílá
správcovské menu „Správa hry“ (`gm_command`), bez prohlížeče. Založí čtyři účty
`e2e-admin-a-<hex>@ronnage.test` (strážce `Velitel<8 písmen>`, před vstupem `gm` přes CLI
moderace), `e2e-admin-b-…` (runový mág `Poutnik<8 písmen>`, hráč), `e2e-admin-c-…` (strážce
`Vyhnanec<8 písmen>`, hráč, kterého A zabanuje) a `e2e-admin-d-…` (runový mág `Kastelan<8 písmen>`,
přes CLI `admin`, postavu má jen založenou přes HTTP a do hry nevstoupí). Kroky:

0. CLI moderace (`audit --limit 1 --json`) a údržby (`status --json`) dosáhnou na databázi;
   otevřené okno údržby z dřívějšího běhu se zruší (jako ve scénáři `maintenance`).
1. A dostane `chat_status` s rolí `gm`, B s rolí `player`. B pošle `who` → `gm_result forbidden`
   a žádné `gm_who`.
2. A pošle `who` → `gm_who` přijde před `gm_result ok` s `params.count` = `total`; seznam je
   seřazený podle jména (bez ohledu na velikost písmen, české řazení) a obsahuje A (`gm`), B a C
   (`player`) se správnou entitou, třídou, úrovní ≥ 1, bez umlčení, živé a s klíčem oblasti
   (`area.*` nebo null) (`whoProblems`). Atlas správců (ADR 0062): B `map_watch` → `forbidden`; A dostane `gm_map` s B a C, bez sebe
   a bez e-mailu, po 2 s další, po `on: false` už žádnou.
3. A daruje B 2 léčivé lektvary (`give`) → `ok`, B dostane `inventory_delta gm_grant` s `gained`.
4. A (`gm`) pošle `maintenance_announce` → `admin_only`; žádné okno (CLI `status` null) a B do
   1,5 s žádné `server_notice`.
5. (M4.12) B pošle hlášení chyby přes HTTP (`POST /api/bug-report`, kategorie `graphics`, jedna
   chyba klienta s adresou podobnou e-mailu) → `201 {id}`; B pošle `bug_reports_list` →
   `forbidden` a žádné `gm_bug_reports`.
6. (M4.12) A pošle `bug_reports_list {status: new, limit: 10}` → `gm_bug_reports` před `gm_result
ok {count}`: ozvěna filtru, nejnovější první, hlášení B s referencí (8 znaků id), jménem
   postavy B, kategorií, `errorCount` 1, verzí klienta, `counts.new` ≥ 1 a nikde `@`
   (`bugReportsProblems`). `bug_report_show` → `gm_bug_report` s popisem, verzí serveru, zónou,
   pozicí, oknem, User-Agentem a chybou se začerněnou adresou (`[email]`)
   (`bugReportDetailProblems`); `bug_report_mark seen` → `gm_bug_report` se stavem `seen`
   a `statusChangedAt`, `ok {ref, status: seen}`; CLI `reports show <ref> --json` ukazuje `seen`.
   `bug_report_mark` náhodného uuid → `bug_report_not_found`.
7. (M4.12) A pošle `player_lookup C` → `gm_player` (role `player`, `online`, ne vlastní, bez banu,
   bez umlčení, bez sankcí, reference účtu 8 znaků, nikde `@`; `playerProblems`).
8. (M4.12) A pošle `ban {target: C, days: 1, reason}` → `ok {name, days: 1}`; C dostane `error 4008`
   a spojení se zavře, vstup s jeho tokenem → 4008, přihlášení → `403 account_banned`, CLI
   `moderation sanctions C --json` má aktivní ban od `gm:<jméno A>` s důvodem a koncem asi za den
   (`cliBanProblems`).
9. (M4.12) A pošle `ban` na postavu D (admin, mimo hru) → `protected`, `ban` na vlastní jméno →
   `self`.
10. (M4.12) A pošle `mute {target: C, minutes: 5}` (C je mimo hru) → `ok`; `player_lookup C` →
    `online: false`, `bannedUntil` i `mutedUntil` v budoucnu, 2 sankce (umlčení, ban) od `gm:<jméno
A>`; `unmute C` → `ok`.
11. (M4.12) A pošle `unban C` → `ok {name}`, druhý `unban C` → `not_banned`; C se znovu přihlásí
    a vstoupí do hry.
12. CLI `role A admin`; A pošle `maintenance_announce {inS: 600, reason: update}` → `ok
{minutes: 10}`, všichni připojení dostanou `server_notice scheduled` (klíč a minuty podle
    `remainingMs`, důvod `update`), A dostane `chat_status admin`; CLI `status --json` ukazuje
    okno s `announcedBy` `gm:<jméno A>`, důvodem a časem asi za 600 s. Druhé ohlášení →
    `maintenance_open` s `params.at`.
13. A pošle `maintenance_cancel` → `ok`, všichni dostanou `server_notice cancelled`, CLI `status`
    je null a `history --limit 1 --json` má u okna `cancelledBy` `gm:<jméno A>`. Druhé zrušení →
    `no_maintenance`.
14. Super režim (M4.15): hráč B `super_mode` → `forbidden` a žádné `super_state`. A zapne rychlost →
    `super_state` před `gm_result ok` se stavem, prázdný příkaz → `super_nothing`, `path` má rychlost
    chůze × `speedFactor` a rychlost změřená z poloh jí odpovídá (± 20 %). Se zdravím dobojuje s mobem
    na Medové louce a `vitals` jsou pořád plné; s jednou ranou zabije dalšího jediným zásahem
    a dostane `xp_gain`.
15. `moderation audit --limit 200 --json` má od `gm:<jméno A>` (zdroj `game`) `who ok`, `give ok`,
    `maintenance_announce` s výsledky `admin_only`, `ok` a `maintenance_open`,
    `maintenance_cancel` s `ok` a `no_maintenance`, `bug_reports_list ok`, `bug_report_show ok`,
    `bug_report_mark` s `ok` a `bug_report_not_found`, `player_lookup ok`, `ban` s `ok`,
    `protected` a `self`, `mute ok`, `unmute ok`, `unban` s `ok` a `not_banned`, `super_mode ok`, z CLI změny role
    A na `gm` a `admin` a D na `admin` a žádný řádek od B ani C (odmítnutí hráče se neaudituje).
    Žádná zpráva `error` (kromě očekávané 4008 prvního spojení C).
16. Role A přes CLI na `player` → do intervalu pollu moderace `super_state` se vším vypnutým, `path` zase
    rychlostí chůze; audit má čtyři řádky `super_mode` se stavy v pořadí, poslední s `by: role_lost`.
17. Úklid (vždy): okno, které běh mohl otevřít, se zruší (`maintenance cancel`, „no open
    maintenance window“ se ignoruje), C se odbanuje (`moderation unban`, u nezabanovaného jen
    poznámka), role D a A zpět na `player`.

Potřebuje CLI moderace, údržby a hlášení chyb s přístupem k databázi stacku
(`RONNAGE_E2E_MODERATION_CMD`, `RONNAGE_E2E_MAINTENANCE_CMD`, nepovinně `RONNAGE_E2E_REPORTS_CMD`,
`RONNAGE_E2E_DATABASE_URL`; compose `docker compose exec -T server node dist/moderation.js`,
`… dist/maintenance.js` a `… dist/reports.js`, který se z příkazu moderace odvodí sám).
`RONNAGE_E2E_MAINTENANCE_POLL_S` určuje jen rezervu čekání na oznámení (server po ohlášení ze
hry monitor přečte hned); ban ze hry odpojí hned, na poll moderace nečeká. Zónu nikdy nezavře,
proto běží v `game` a `all` před `maintenance`.

```bash
RONNAGE_E2E_DATABASE_URL=postgres://ronnage:ronnage@127.0.0.1:5432/ronnage pnpm e2e -- admin
```

## Co se kontroluje (scénář world)

Větší svět M6.2 ([docs/milestones/M6.2.md](../../docs/milestones/M6.2.md) §13.2,
[ADR 0040](../../docs/adr/0040-waystones-discovery.md)) bez prohlížeče. Čísla a trasy jsou
v `src/world-scenario.ts` (`WORLD_CONTENT`, `WORLD_ROUTES`); `src/world.test.ts` je porovná
s `content/balance.yaml` (`world`) a `content/zones/greenhollow.yaml` (kameny, kraj `highland`).

1. Nový ověřený účet (strážce, mail sink) vstoupí: zóna 1024 × 1536 m, `discoveries.waystones` je
   přesně `['kotvin', 'lipovec']` (známé od začátku), přijde klidový `travel_state`.
2. Běh po Lipovské stezce (brána, západní břeh potoka, Potoční soutěska, Vřesový můstek) na
   Návrší a dál do Rákosné: `move_to` s `run` po úsecích nejvýš 60 m (celou trasu
   zkouší scénář `nav`), částečná cesta pokračuje dalším požadavkem, zablokovaný bod se zkusí v okolí (2–11 m).
   U každého kamene (2,5 m jižně od středu) přijde `discovery_found` s 0 XP.
3. Po Pobřežní cestě do Sedla: poloha leží v kraji `highland` (úrovně 12–16), `discovery_found sedlo`.
4. Po vypršení boje (`out_of_combat_s`) `waystone_travel {to: 'rakosna'}` → `travel_state`
   s `castMs` 4000, pak `reason: 'arrived'` s nabíjením 60 s a poloha do 4,6 m od kamene;
   hned `waystone_travel {to: 'lipovec'}` → `travel_rejected cooldown` se sekundami 1–60.
5. Přes Rákosný most ke kameni Zvěda Víta (`rakosna_south`, M6.4). Odchod a nový vstup: `discoveries` je přesně `kotvin,
lipovec, navrsi, rakosna, rakosna_south, sedlo` (každý jednou, seřazené), postava stojí u něj a žádný `discovery_found` se nezopakuje.
6. `waystone_travel {to: 'lipovec'}` projde (nabíjení se neukládá), příchod u Lipovce.
7. Smrt cestou skončí jasnou chybou (mob area příliš blízko cesty, M6.2 §3.9).

Postava musí být nová (vychází ze spawnu); scénář si ji založí sám. Potřebuje mapu 1024 m z M6.2.

## Co se kontroluje (scénář shop)

Postavy, dialogy a obchod M6 ([docs/milestones/M6.md](../../docs/milestones/M6.md) §15) bez prohlížeče.
Čísla jsou v `src/shop.ts` (`SHOP_CONTENT`); `src/shop.test.ts` je porovná s obsahem (polohy, ceny, úrovně,
dosahy). Potřebuje CLI `moderation` (role GM kvůli `/gm give`, nastavení jako `chat`) a `inventory`
(nastavení jako `events`), proto běží v `game` a `all` až ke konci, před `maintenance`.

1. Nový ověřený strážce (role `gm` ještě před vstupem) klikne ze spawnu na Bylinkářku Vesnu: přijde `path`
   se stejným `seq` a po příchodu `npc_dialogue` s uzlem `first`, obchodem na prvním řádku a rozloučením.
   Dřevorubec Jarmil ve Smolné huti → `npc_rejected too_far`, rozhovor s Vesnou trvá.
2. Volba obchodu → `shop_open`; nákup bez peněz → `not_enough_gold` s chybějící částkou; `/gm give`
   500 zlaťáků a 3 vlčí kožešiny.
3. Špatný `total` → `price_changed` a nový `shop_open`; správný → `inventory_delta shop_buy` s `gained`,
   zůstatek na zlaťák přesně.
4. Kovář Radim (rozhovor s Vesnou mezitím skončil) prodá okovaný kyj nad úroveň postavy; nasazení →
   `inventory_rejected level_too_low`.
5. Kožešiny a kyj v jednom prodeji: přesný součet, `shop_buyback_list` má dva záznamy; nasazená zbraň →
   `equipped`. Odmítnutý obchod nikdy nezmění revizi batohu.
6. Kyj zpět dvojklikem: jednou dodán, jednou `busy` nebo `buyback_gone`.
7. Odchod na spawn → `npc_closed left`, další nákup → `no_session`.
8. Nový rozhovor začne uzlem `again`; po odchodu a novém vstupu jsou kožešiny pořád k odkupu a jdou vzít.
   8c. Lidé na cestách (M6.5, `src/shop-walkers.ts`, druhý klient `W`): po `self` přijde oběma `walkers`; Formanka Květa se najde podle jízdního řádu, ať je kdekoli
   (správcovská cesta k bližšímu kameni, pak pěšky), a prodá bochník; rozhovor na cestě zastaví chodce i pro `W` (`walker_state` s `heldAtMs`), po `npc_close` jde dál o tu dobu
   později a další rozhovor začne uzlem `road`. Když Květa spí, je na řadě hlídka ze Sedla. Trvá půl minuty, nejvýš dvě a čtvrt minuty.
9. `inventory verify` je čisté a ledger má přesné částky důvodů `shop_buy`, `shop_sell`, `shop_buyback` se
   zdrojem = id postavy. Nakonec se role vrátí na `player`.

```bash
RONNAGE_E2E_DATABASE_URL=postgres://ronnage:ronnage@127.0.0.1:5432/ronnage pnpm e2e -- shop
```

## Co se kontroluje (scénář quest)

Úkoly M6.1 ([docs/milestones/M6.1.md](../../docs/milestones/M6.1.md) §15,
[ADR 0051](../../docs/adr/0051-quests.md)) bez prohlížeče. Čísla jsou v `src/quest.ts` (`QUEST_CONTENT`);
`src/quest.test.ts` je porovná s obsahem. Potřebuje CLI `moderation` (role GM), `inventory` a `quests`.
Příkaz `quests` se odvodí z `RONNAGE_E2E_INVENTORY_CMD` (`inventory` → `quests`, `dist/inventory.js` →
`dist/quests.js`), jinak ho nastavuje `RONNAGE_E2E_QUESTS_CMD`.

Postava je nová a hraje v super režimu správce (rychlá chůze, zabití jednou ranou). Zabití se v něm pro
úkoly počítají, pro zakázky ne. Automatické sbírání je vypnuté, aby batoh měnil jen scénář.

1. Po `self` přijde otevřený prázdný `quest_log` se dnem zakázek.
2. `quest_accept` bez rozhovoru → `no_session`; u rychtáře Matěje `accepted`, podruhé `already_active`.
3. Rozhovor s Vesnou se započítá; odevzdání u Matěje → `wrong_npc`, u Hynka → `quest_completed`, zlaťáky,
   odvary a `xp_gain`.
4. Pět ušáků a dvě `quest_turn_in` naráz: jedno dokončení, jedno odmítnutí (`busy` nebo `not_active`).
5. Čtyři byliny na louce; první použití přeruší krok (`moved`) a nic nezapočítá.
6. Dva vlci, konec boje, odchod a hned nový vstup, potom ještě jeden po 3 s: stejný krok, počty, hotové
   úkoly, úroveň i XP, žádná druhá odměna. Pokaždé jde o novou entitu, ne o převzetí.
7. `/gm give` zaplní batoh: `bag_full` s jedním chybějícím místem, úkol zůstane. Po zničení jednoho kusu
   projde a v batohu je zbraň pro povolání.
8. Zakázky Lipovce: přijmou se přesně ty z dnešní nabídky, ostatní `not_today`, nad úroveň
   `level_too_low` s úrovní; zahozenou jde vzít znovu.
9. Po odchodu ukáže `quests show --json` totéž co klient a žádné nezaplacené XP. `inventory verify` je
   čisté a ledger má na každý úkol jednu transakci `quest_reward`.

```bash
RONNAGE_E2E_DATABASE_URL=postgres://ronnage:ronnage@127.0.0.1:5432/ronnage pnpm e2e -- quest
```

## Co se kontroluje (scénář town)

Přístavní město Kotvín z M6.3 ([docs/milestones/M6.3.md](../../docs/milestones/M6.3.md) §11,
[ADR 0052](../../docs/adr/0052-zone-grows-south.md)). Čísla jsou v `src/town.ts` (`TOWN_CONTENT`, `TOWN_WALK`);
`src/town.test.ts` je porovná s obsahem a s plánem generátoru. Potřebuje CLI `moderation` a `inventory` jako `shop`
a navíc **databázi** v `RONNAGE_E2E_DATABASE_URL`: úkoly pobřeží začínají na úrovni 6 a tu nové postavě nastaví
jen zápis do testovací databáze (`src/test-db.ts`, balíček `pg` si bere ze serveru, adresu nevypisuje).

1. `kotvin` je v objevech od začátku. Dopis od Matěje, cestovní kámen Lipovec → Kotvín (2–4 m od kamene), návštěva se
   započítá.
2. Devět cílů po jednom kliknutí: náměstí, kovárna, Přístavní, konec prostředního mola, nábřeží, Říční brána, most,
   Zářečí, maják. Žádné odmítnutí ani `partial`.
3. Druhý klient vidí postavu na náměstí i na konci mola do 5 cm (z > 1024).
4. WASD proti severní hradbě: klouže podél ní, nikdy v ní nestojí.
5. Odchod na konci mola a návrat: stejné místo do 5 cm.
6. Chléb od Matouše za běžnou cenu, zbraň od Kryštofa o desetinu dražší.
7. Dopis se vyplatí jednou (druhé odevzdání `not_active`). Čtyři lucerny pro Juditu, první přerušená krokem.
8. Slaniska a Vraní útesy (M6.4, `src/town-coast.ts`, čísla `src/town-coast-content.ts`) s vlastní postavou úrovně 19 v super
   režimu: pěšky do Solniček (kámen objevený bez XP a započtený úkolu), ryba u Blaženy o 15 % dražší, sůl pro Ambrože, tři značky
   mezi solnými pánvemi, vrak (XP jednou) a jeho deník. Odchod u vraku a návrat: stejné místo, objevy zůstaly, žádné XP podruhé.
   Pak Podmajáčí, Vraní kruh, Bouřný tur s výběrem odměny a z nových loveckých zakázek ty, které jsou dnes na tabuli.

Nakonec `inventory verify` a ledger: jen nákupy u obou obchodníků a jedna odměna na úkol. Správce má v super režimu
zapnuté jen zdraví, protože cestu k majáku hlídají kanci úrovně 14.

```bash
RONNAGE_E2E_DATABASE_URL=postgres://ronnage:ronnage@127.0.0.1:5432/ronnage pnpm e2e -- town
```

## Co se kontroluje (scénář maintenance)

Scénář P1.2 ([docs/milestones/P1.2.md](../../docs/milestones/P1.2.md) §10.1,
[ADR 0026](../../docs/adr/0026-maintenance-telemetry.md)) potřebuje vedle mail sinku
**operátorské CLI** `maintenance` s přístupem k databázi stacku (okno údržby se zakládá jen jím,
server ho čte pollem). Příkaz je v `RONNAGE_E2E_MAINTENANCE_CMD` (výchozí `npx --yes
pnpm@12.30.1 --filter @ronnage/server maintenance`, spouští se z kořene repa
s `DATABASE_URL=$RONNAGE_E2E_DATABASE_URL`):

```bash
# pnpm dev nebo dev compose (postgres publikovaný na 127.0.0.1:5432)
RONNAGE_E2E_DATABASE_URL=postgres://ronnage:ronnage@127.0.0.1:5432/ronnage pnpm e2e -- maintenance
# compose stack: CLI uvnitř kontejneru serveru, včetně kroku s restartem
RONNAGE_E2E_MAINTENANCE_CMD='docker compose exec -T server node dist/maintenance.js' \
  RONNAGE_E2E_RESTART_CMD='docker compose restart server' pnpm e2e -- maintenance
# server s rychlejším pollem údržby (MAINTENANCE_POLL_INTERVAL_S=2)
RONNAGE_E2E_MAINTENANCE_POLL_S=2 pnpm e2e -- maintenance --base-url http://127.0.0.1:5299
```

Scénář odpojí všechny hráče v zóně, proto je v `game` i `all` poslední. Nikdy nenechá otevřené
okno: na konci (i po chybě) zavolá `maintenance cancel` a odpověď „no open maintenance window“
ignoruje.

1. `maintenance status --json`; otevřené okno z dřívějšího běhu se zruší a skript počká, až
   `GET /api/meta` hlásí `maintenance: null`.
2. Dva nové ověřené účty A a B (`e2e-maint-a-…@ronnage.test`, postavy `Udrzba…` a `Vyckal…`);
   A vstoupí a dojde na první dosažitelné místo 4 m od spawnu (pozice se zapamatuje).
3. `announce --in 90s --reason fix` → A dostane do `RONNAGE_E2E_MAINTENANCE_POLL_S` + 3 s
   `server_notice {kind: scheduled}` s klíčem a parametrem odpovídajícím `remainingMs` (minuty
   od 60 s, jinak sekundy), `shutdownAt` a důvodem `fix`; `GET /api/meta` má `maintenance
{closed: false, reason: fix}`. `cancel` → A dostane `{kind: cancelled}`, zůstane připojený
   a meta je zase `null`.
4. `announce --in 20s --reason update` → A dostane `scheduled` (sekundy, `remainingMs ≤ 20 000`).
   B vstoupí během odpočtu a dostane `welcome` a po něm `scheduled`. A dostane aspoň 5
   připomínek v posledních 10 s. V čase T dostanou A i B `closing`, pak `error 4010` a spojení
   se zavře (v tomto pořadí, nejpozději T + `RONNAGE_E2E_MAINTENANCE_DRAIN_S` + 3 s).
5. Nový vstup A → odmítnutí 4010; `GET /api/meta` má `maintenance.closed === true`.
6. `cancel` → do poll + 3 s se A znovu připojí (pokus každou sekundu) a stojí do 0,5 m od
   zapamatované pozice. A od kroku 2 stojí, takže ji zapsalo uložení při zavření (nebo autosave;
   s `AUTOSAVE_INTERVAL_S` delším než běh scénáře jen uložení při zavření).
7. Jen s `RONNAGE_E2E_RESTART_CMD`: `announce --in 15s`, A se v čase zavře, restart serveru,
   `/health` do 60 s `ok`, `status --json` → `null` (okno dokončil start nového procesu) a A se
   připojí.
8. Jen s `RONNAGE_E2E_RESTART_CMD` (stejný příkaz, musí server zastavit signálem SIGTERM): A dojde
   na jiné místo, restart serveru s A uvnitř → A dostane `restarting`, pak `error 4010` a spojení
   se zavře; po `/health` se A připojí do 0,5 m od místa, kde stál (uložení při SIGTERM).
   Bez proměnné se kroky 7 a 8 přeskočí s informačním řádkem.

Účty zůstávají v databázi (jako u `verify`). Výstup CLI se při chybě zkrátí a hesla z adres
databáze se v něm nahradí `***`.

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
4. Každý soubor z `content/audio.yaml` odpoví na `/audio/<cesta>` 200 s typem zvuku (`.m4a`,
   takže se ověří i typ z nginx). Soubory jsou v repozitáři, chybějící je chyba.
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

## Co se kontroluje (scénář wilds)

[M4.18 §2 a §4](../../docs/milestones/M4.18.md), [ADR 0070](../../docs/adr/0070-ground-that-hurts.md),
[ADR 0071](../../docs/adr/0071-rare-hunts.md). Čísla jsou ve `src/world-wilds-scenario.ts` (`WILDS_CONTENT`), `src/world.test.ts` je porovná
s obsahem. Potřebuje CLI `moderation` a testovací databázi jako `town`: obě postavy v ní před vstupem dostanou úroveň a místo.

1. Postava, která vstoupí do hry na prasklině, nehoří, dokud se nepohne. Pak jí popálení bere 3,5 % životů (`combat_events` se `src` 0
   a `hazard`), přijde `hazard_state` a hned vedle si smí sednout, protože popálení není boj.
2. Klávesami rovně přes prasklinu = jedno popálení. Klik za její konec ji obejde bez popálení.
3. Kdo v prasklině zůstane stát, zemře asi za 14 s: `died` s `killerId: null` a `hazard`.
4. Vzácný lov: počet roste s každým kusem, odchod uprostřed ho nesmaže, jelen vyjde nejpozději po 16 kusech, `rare_sighting` řekne kde
   a po skolení značku zase vezme.

## Co se kontroluje (scénář ashfolk)

[R2 §14.2](../../docs/milestones/R2.md). Čísla jsou ve `src/ashfolk-scenario.ts` (`ASHFOLK_CONTENT`), `src/ashfolk.test.ts` je porovná s obsahem. Potřebuje CLI
`moderation` a testovací databázi jako `wilds`: postava v ní před vstupem dostane úroveň 20, místo v táboře U Hlásky a dva hotové úkoly (`setQuestsDone`), protože
příběh před kapitolou 7 trvá hodiny.

1. Blanka zdraví větou `first`, Drahomíra dá `quest.cold_footprints`. U žádného ze tří vychladlých ohnišť si postavy nikdo nevšimne.
2. Rozhovor s Ignácem se počítá. Rána jednomu ze dvojice přivolá právě oba a nikoho dalšího, jeden z nich pak ohlásí útok (`MobState.casting`).
3. Šest Popelářů a čtyři šátky ze země; odevzdání u Ignáce šátky vezme a zaplatí jen zlaťáky.
4. Čtyři věci z Jižního ohniště, Blanka (`quest`) a po odevzdání Ignácův poslední pozdrav (`quest`).

## Co se kontroluje (scénář chain)

[R2 §20.2](../../docs/milestones/R2.md). Čísla jsou v `src/chain-scenario.ts` (`CHAIN_CONTENT`), `src/chain.test.ts` je porovná s obsahem. Potřebuje CLI `events` a `inventory`
jako scénář `events` a testovací databázi jako `wilds` (`setCharacterPlace`: úroveň 10 a místo za západní bránou tábora U Hlásky). GM nepotřebuje.

1. CLI `events start event.fire_drill` → A dostane `system_msg` s `notice_key` kroku, `event_state` `announced` a pak `running` s jedním ohněm (`need` 1, `done` 0, `out` prázdné).
2. B vstoupí uprostřed a běžící krok dostane sám.
3. A zažene vlče a uhasí oheň: oba vidí `success` s `out: [0]`, A dostane právě jedno `event_reward` (i po novém vstupu, jeden řádek v účetní knize), B nic.
4. Druhý start: dokud je krok jen ohlášený, oheň odmítne `not_needed`. CLI `events stop event.fire_drill` ho ukončí (`stopped`), nikdo nedostane nic a `events status` řetěz zná.

Skutečný řetěz `event.foreign_fire` se tu nehraje (čtvrt hodiny); všechny jeho cesty hraje `tools/sim-runner`. Začíná ale sám, jakmile je v pustině dvě minuty někdo od
úrovně 15, proto ho `restForeignFire` (`events start` a hned `events stop`) uloží na hodinu a půl ke spánku. Volá ho i `ashfolk`, který tím nově potřebuje také CLI `events`.

## Co se kontroluje (scénář summit)

[R2 §27.2](../../docs/milestones/R2.md). Čísla jsou v `src/summit-scenario.ts` (`SUMMIT_CONTENT`), `src/summit.test.ts` je porovná s obsahem. Potřebuje totéž co `ashfolk`: CLI
`moderation` a `events` a testovací databázi. Dvě postavy úrovně 20: V má za sebou vše před posledním úkolem, W i ten poslední.

1. Oblouk spí: `portal_use` → `travel_rejected locked`. Ohniště je daleko: `encounter_start` → `too_far`.
2. Ignác dá `quest.last_ember`, tentýž oblouk vede nahoru: `travel_state` s `portal: true`, konec na (746, 613), návštěva se počítá, žádné čekání nezůstane.
3. W vyjde také. Její oheň nic nechce (`not_needed`), V zavolá strážce (`encounter_state`, fáze 1 ze 3) a vidí ho. W ho nesmí mít ve stavu ani v jediném `combat_events` nebo `ground_mark`,
   ví jen, že V s něčím bojuje (`encounter_fighters`).
4. Jedna rána super režimu boj ukončí (`won`), seznam W je zase prázdný, ohniště vezme věci.
5. Dolů obloukem, který se na nic neptá. Ignác zaplatí zlaťáky a zbroj, žádné XP, a zdraví uzlem `after`.
6. Zakázka `contract.kept_flame` zavolá strážce podruhé: tři uhlíky.

## Co se kontroluje (scénář answers)

[R3 §7.2](../../docs/milestones/R3.md). Čísla jsou v `src/answers-scenario.ts` (`ANSWERS_CONTENT`), `src/answers.test.ts` je porovná s obsahem. Potřebuje totéž co `summit`. **Jeden scénář pro dvě vydání:**
druhá část se hraje, jen když se `content/branches.yaml` ptá (`question`), jinak server musí hráči říct `unavailable`.

1. P (hráč) nesmí odpovědět, učit se ani si nic půjčit (`branch_rejected`, `gm_result` odmítnutý).
2. S (správce, úroveň 14) si půjčí „Vyjdu do tmy.“ se třemi tlačítky: `branch_state` přijde před `gm_result`, P vidí `PlayerState.answer`, lišta ani kniha se znovu neposílají.
3. `skill_use skill.hamstring` bez cíle: na S leží `skill.all_in` a čekání běží pod `skill.hamstring`. Půjčit si jde i hodnost 6 ([P6](../../docs/milestones/P6.md)), otevřená, nebo ne.
4. Po vrácení staré tlačítko čeká dál (`cooldown`). Kdo odejde s půjčenou odpovědí, vrátí se bez ní.
5. V (úroveň 20, za sebou kapitola 7) přijme úkol, vyslechne Libuši a Ignáce a vyjde nahoru.
6. P lampa nic nechce (`not_needed`). V nesmí odpovědět před oběma souboji (`not_tried`), každý mu půjčí svou odpověď (`by: trial`), P ji nevidí ani stín.
7. První odpověď je zdarma. Tlačítko u lampy nikdo nenaučí (`no_teacher`), Alžběta v Lipovci druhé za 25 000 bodů; `same_answer`, `no_candle`, `not_next` (i pro hodnost 4) a `no_sp` nic nezmění.
8. Oldřich prodá svíčku za 1 500, jiná odpověď ji spotřebuje (`use`) a naučená tlačítka zůstanou.
9. Po novém vstupu je všechno na místě (`again: true`). Alžběta zaplatí 600 zlaťáků a svíčku bez XP, Hynek zdraví podle odpovědi. P o odpovědích nikdy nic nepřišlo.

## Co se kontroluje (scénář tide)

P1, [T1 §7.3](../../docs/milestones/T1.md). Čísla jsou v `src/tide-scenario.ts` (`TIDE_CONTENT`), `src/tide.test.ts` je porovná s obsahem. Potřebuje mail sink a testovací databázi
(`RONNAGE_E2E_DATABASE_URL`), žádné CLI ani roli správce: čerstvá strážkyně má úroveň 1 a zůstane obyčejným hráčem.

1. Od kořene západního mola člunem do Brodce (`portal_use`, 3 s, žádné čekání potom), přes náves ke kameni (`discovery_found brodec`).
2. Háta pozdraví a otevře `shop.ferry_chest`, Čeněk nabízí truhly.
3. `finds` řekne místo, z dálky `too_far`, na místě se nález vyhrabe (`find_found`, pak `finds` bez místa), podruhé `not_needed`, po novém vstupu totéž, žádné XP.
4. Jen s `RONNAGE_E2E_WORLD_CLOCK_CMD`: server se čtyřikrát spustí s `WORLD_CLOCK_OFFSET_S` tak, aby se moře za 45 s změnilo. Klient slyší posunutý čas (`walkers`), postava po změně stojí tam, kde stála,
   za přílivu dojde na Východní lavici, postaví se do Brodecké stružky a proud ji po čtyřech vteřinách odnese domů (`tide_carry`, `path.ride`, 12 m/s), nález dne zůstává nalezený (jeho den je skutečný). Nakonec se server spustí bez posunu. Celý scénář pak trvá asi 7 minut, jinak jednu.
5. Člunem domů.

## Co se kontroluje (scénář party)

D1, [party.md](../../docs/modules/party.md). A (6. úroveň) a B (2. úroveň) stojí na louce pro začátečníky a vedle nich C. Bez prohlížeče: ověřuje server, ne okna klienta.

1. A dostane seznam: B se jménem, povoláním a úrovní, nikdy místo, a sebe v něm nenajde. Pozve, B řekne „Teď ne“, podruhé ano; oba o sobě vědí, kde stojí.
2. Oba udeří do téhož tvora: zkušenosti mají oba. Nejvýš šest tvorů, silnější může ránu stihnout sám.
3. „Srovnat krok“: A má tělo úrovně B a méně zdraví, pak zase své.
4. B odejde na náměstí a zavolá „Sem!“, A za ním skočí ke kameni; čekání kamenů se nezmění a „Sejít se“ si odpočine.
5. Druhá stránka B převezme postavu i svazek; B odejde ze hry a vrátí se na své místo.
6. S `RONNAGE_E2E_RESTART_CMD` se server opravdu restartuje a oba se jmenují (`party_again`): jeden sám se nedozví nic, oba jsou zase spolu bez karty. Bez něj A ze svazku schválně odejde: `party_again` obou skončí `expired` a spojí je až nová karta.
7. B zablokuje A: svazek hned skončí. A smí zvát dál a dostane obvyklou odpověď, B se o tom nedozví. C za celou dobu nedostal ani jednu zprávu (jen bez restartu, ten ho odpojí).

## Co se kontroluje (scénář companion)

D2, [companions.md](../../docs/modules/companions.md). A hraje jako host, když server hosty bere, jinak jako hráč. B stojí vedle něj a po celou dobu se o Toníkovi nesmí nic dozvědět. Čísla a místa drží `src/companion.ts`, `companion.test.ts` je porovná s obsahem.

1. Zapískání bez úkolu skončí `unknown`. Pak `quest.somebody_along`: Toník, Hedvika, Medová louka, Toník. Od odevzdání sedí doma jako společník A.
2. První zapískání u jeho lavice: vstane hned a přijde, jde s A na louku, na slovo čeká, přijde a odejde domů.
3. Zapískání zdálky trvá `late_s`. Vlci za brodem A porazí: do té doby letí právě jeden kamínek, po oživení přijde Toník pěšky.
4. Kámen do Kotvína: `on_foot`, pak zase stojí vedle A.
5. Družina: „ano“ od B ho hned pošle domů (`company`) a zapískat nejde. Když B odejde ze hry, jde to; když se vrátí, jde Toník zase domů. Po odchodu ze svazku ho jde zavolat znovu.
6. A stojí 20 m od tábora: Toník je `stays_out` bez místa, a jakmile A vyjde ven, je zpátky. Před tím scénář půl minuty čeká, než místnost zapomene, odkud A odešlo.

## Co se kontroluje (scénář castle)

H1, [H1.md](../../docs/milestones/H1.md). Čísla jsou v `src/castle-scenario.ts` (`CASTLE_CONTENT`), `src/castle.test.ts` je porovná s obsahem. Nepotřebuje poštu, databázi ani CLI.

1. Nový host (úroveň 1) jde z Lipovce přes Sedlo k vnější bráně cestou, na kterou nevidí žádný útočný tvor. Pod skálou hrad ještě objevený není.
2. Za branou ano, právě jednou a s 600 zkušenostmi; přes most na nádvoří.
3. Kunhuta ho pozdraví jako nového člověka (`first`), ne jako někoho, koho má poslat za Rostislavem.
4. Velkým schodištěm přes komnatu a knihovnu na hradby a po schodech kolem věže až nahoru.
5. Za celou cestu ani jedna rána. Odejde ze hry a vrátí se na totéž místo na věži.

## Co se kontroluje (scénář shoals)

P2 až P5, [T2 §8](../../docs/milestones/T2.md). Čísla jsou v `src/shoals-scenario.ts` (`SHOALS_CONTENT`), `src/shoals.test.ts` je porovná s obsahem. Potřebuje totéž co `summit` (CLI `moderation` a `events`, mail sink, testovací databázi):
postava má úroveň 22, hotové první dva úkoly kapitoly 9 a super režim správce. Oba řetězy uspí, aby se nic nespustilo samo.

1. Nájemníček (`mob.bucket_crab`) se loví jako každý jiný.
2. Čeněk dá `quest.the_order`, u boudy v písku `encounter_start`, jedna rána, `won`, cíl se započítá.
3. `events start event.high_water` v kteroukoli hodinu moře: tři lampy (`quest_use`), odměna za krok, další krok se ohlásí; `events stop` řetěz uspí a `events status` řekne, za jak dlouho se otevře jeho okno.
4. Jen s `RONNAGE_E2E_WORLD_CLOCK_CMD`: zakázka od Háty, server se spustí 75 s před přílivem. Na Dvorku nikdo není, s přílivem je tam Pan domácí, jedna rána a zakázka je splněná, obě lampy hoří všem (`lamps`; kdo u nich do postavy bije, toho nejdřív zažene, jinak by boj neskončil) a do deseti vteřin se nikdo další neobjeví.
