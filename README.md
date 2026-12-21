# RonnAge

Prohlížečová MMORPG s tab-target bojem, levelováním a vylepšováním výbavy. Mechanikami je
inspirovaná Lineage II, ale svět, názvy i data jsou vlastní. Hra je česky a cílí na komunitu
100–300 souběžných hráčů.

Server je autoritativní (Colyseus 0.18, Node 26). Herní logika žije v čisté simulaci
`packages/sim` a obsah (moby, předměty, skilly, dropy) v YAML souborech validovaných schématem.
Klient je Vite + three s HTML overlay UI.

**Stav:** milníky **M4.3** – grafika světa a postav a vzhled postavy, **M4.4** – úvodní
obrazovka, lobby, nastavení a zvuk a **M4.2** – průchod hratelností (vše viz níže), postavené na **M4.1** – ověření e-mailu a **M4** – zkušenosti,
úrovně a vlastnosti postavy. Zabitý mob dá tomu, kdo ho dorazil, zkušenosti (XP) a body dovedností (SP); mob
o hodně nižší úrovně dává méně. Po dosažení hranice z tabulky v `balance.yaml` postava postoupí na
další úroveň (maximum 20), vlastnosti spočítané z atributů (Síla, Obratnost, Odolnost, Intelekt,
Moudrost, Vůle) a úrovně vzrostou a životy i mana se doplní. Úroveň vidí i ostatní hráči. Úroveň, XP
a SP přežijí odhlášení. Dole na obrazovce je lišta zkušeností a klávesa `C` otevře panel postavy.
Navazuje na M3 (moby, AI, boj), M2 (pohyb A\*, AOI, mapa zóny) a M1 (účty, postavy, vstup do zóny).
Specifikace a výsledky akceptace jsou v [docs/milestones/M4.md](docs/milestones/M4.md) (§14),
rozhodnutí v [ADR 0010](docs/adr/0010-progression-stats.md), starší milníky v
[M3.md](docs/milestones/M3.md), [M2.md](docs/milestones/M2.md) a [M1.md](docs/milestones/M1.md).

Hotový **M4.1** přidává ověření e-mailu: nový účet (i účty založené před M4.1) musí potvrdit
e-mail odkazem z e-mailu, jinak nevytvoří postavu ani nevstoupí do hry. Specifikace a výsledky
akceptace v [docs/milestones/M4.1.md](docs/milestones/M4.1.md) (§14), rozhodnutí v
[ADR 0011](docs/adr/0011-email-verification.md).

Hotový **M4.2** je průchod hratelností po prvním produkčním playtestu: začátečnická
**Medová louka** severně od městečka s pasivními moby úrovně 1 (Polní ušák, Mechový brouk), menší
a méně útočná vlčí smečka v Kotlině, **brod** přes potok severně od mostu a nová cesta od brány
přes louku a brod do Kotliny, **ukazatele cest** u brány a na rozcestích, pohyb postavy jen po
cestě od serveru (žádné předbíhání přes vodu), částečná cesta u dlouhých objížděk místo odmítnutí,
kamera dokola o 360° a texty, které hráče oslovují bez rozlišení rodu. Specifikace a výsledky
akceptace v [docs/milestones/M4.2.md](docs/milestones/M4.2.md) (§15), rozhodnutí v
[ADR 0012](docs/adr/0012-partial-paths-client-movement.md).

Hotový **M4.4** (jen klient, protokol ani databáze se nemění) přidává úvodní obrazovku
s ilustrací a logem, lobby s živým 3D náhledem postavy, herní nabídku na `Esc`, nastavení
(hlasitost, kvalita grafiky, kamera, FPS), které si prohlížeč pamatuje, a hudbu se zvuky přes
Web Audio. Ilustrace, logo, ikony a CC0 hudba se zvuky jsou v `apps/client/public/` (autoři zvuků
jsou od M4.3 v `/CREDITS.md` a `content/assets.yaml`); když některý soubor chybí, hra ukáže CSS pozadí
a textové logo a hraje potichu (viz [Úvodní obrazovka, nastavení a zvuk](#úvodní-obrazovka-nastavení-a-zvuk-m44)).
Specifikace v [docs/milestones/M4.4.md](docs/milestones/M4.4.md), rozhodnutí v
[ADR 0013](docs/adr/0013-client-shell-settings-audio.md).

**M4.3** přináší grafiku světa a postav a vzhled postavy. Postavy jsou skutečné low-poly modely
s kostrou a animacemi (stání, chůze, běh, útok nebo kouzlo, zásah, smrt), strážce nosí kyj
a štít, runový mág hůl, vlci, pavouci a polní ušáci jsou animované modely. Terén má akvarelové textury podle druhu
povrchu (tráva, les, cesty, dlažba, brod, koryto potoka), voda se hýbe, stromy, keře a kameny
jsou modely, domy mají textury, dveře, okna a komíny, hradby a brána jsou z hradní stavebnice
a na Skalnatém svahu stojí rozpadlá věž. Při založení postavy si hráč vybere stavbu těla, pleť,
účes, barvu vlasů, vousy a barvu oděvu s živým náhledem (tlačítka „Náhodně“ a „Výchozí vzhled“).
Server volbu ověří proti obsahu, uloží ji k postavě a ostatní hráči ji vidí (protokol v5).
Předvolba kvality „nízká“ zachová vzhled před M4.3 (jednoduché tvary, jen barvy vzhledu).
Modely a textury pochází z CC0 balíčků, autoři jsou v panelu „O hře“ a v `/CREDITS.md`
(viz [Grafika a assety](#grafika-a-assety-m43)). Specifikace v
[docs/milestones/M4.3.md](docs/milestones/M4.3.md), rozhodnutí v
[ADR 0014](docs/adr/0014-asset-pipeline-licensing.md) (pipeline assetů a licence) a
[ADR 0015](docs/adr/0015-character-appearance.md) (vzhled v obsahu, databázi a protokolu).

### Ovládání

| Vstup                              | Akce                                                            |
| ---------------------------------- | --------------------------------------------------------------- |
| levé tlačítko na zem               | chůze na místo (zruší auto-útok)                                |
| levé tlačítko na moba/hráče        | výběr cíle (kroužek pod cílem, rámeček cíle s úrovní a životy)  |
| `Tab`                              | další nejbližší viditelný živý mob                              |
| pravé tlačítko na moba, `F`        | auto-útok na cíl (postava dojde na dosah), také tlačítko „Útok“ |
| `Esc`                              | zavře otevřený panel, pak zruší výběr cíle, jinak herní nabídka |
| tlačítko „Vrátit se do města“      | po smrti návrat na spawn ve městečku s plnými životy            |
| `C`                                | panel postavy: úroveň, SP, atributy a bojové vlastnosti         |
| `S`                                | zastavení                                                       |
| `Q`/`E`, tažení pravým             | otáčení kamery dokola (360°)                                    |
| `↑`/`↓`, tažení pravým nahoru/dolů | náklon pohledu 20–89° (rozhlédnutí po krajině až pohled shora)  |
| kolečko myši                       | přiblížení a oddálení kamery                                    |

**Kde začít (M4.2):** z tržiště vyjdi východní branou. Hned za ní stojí ukazatel: na sever vede
cesta k **Medové louce** (asi 20 s chůze), kde se pasou pasivní moby úrovně 1. Sami nikoho
nenapadnou, brání se jen, když na ně postava zaútočí, a nová postava s nimi vyhraje i jako runový
mág. Po úrovni 2 až 3 pokračuj
po stejné cestě přes **brod** („Ke Kotlině přes brod“) k vlkům v Kotlině, nebo z brány rovně
přes most na rozcestí („Ke Kotlině“, „Ke Skalnatému svahu“). Ukazatele stojí u brány, na rohu
louky, za brodem a na rozcestí za mostem.

## Požadavky

- Node.js **26** (`.nvmrc`)
- pnpm **12.30.1**. Když ho nemáš globálně (Node 26 nemá corepack), spouštěj ho přes npx:
  `npx --yes pnpm@12.30.1 <příkaz>`, případně `alias pnpm='npx --yes pnpm@12.30.1'`.
- Docker s Compose v2 (pro databázi a běh celého stacku)

## Rychlý start (vývoj)

```bash
pnpm install
pnpm dev
```

`pnpm dev` spustí v Dockeru PostgreSQL (publikovaný na `127.0.0.1:5432`) a vývojový mail sink
(http://127.0.0.1:8025), sestaví content bundle a paralelně pustí server (`tsx watch`, port 2567)
a klienta (Vite, http://127.0.0.1:5173). Vite proxuje `/ws`, `/api` a `/health` na server stejně
jako produkční nginx. Na úvodní obrazovce si založ účet (heslo aspoň 10 znaků). Ověřovací e-mail
nikam neodchází, přistane v mail sinku: otevři http://127.0.0.1:8025, klikni na odkaz
v e-mailu a pak vytvoř postavu a vstup do světa. Na obrazovce nové postavy vybereš jméno,
povolání a vzhled (stavba těla, pleť, účes, barva vlasů, vousy, barva oděvu); náhled vpravo
se mění s každou volbou, „Náhodně“ zvolí náhodný vzhled a „Výchozí vzhled“ vrátí výchozí vzhled
povolání. Vzhled se po založení nemění. `SMTP_HOST= pnpm dev` místo sinku jen zaloguje
odkaz do výstupu serveru. Druhý hráč = druhý profil prohlížeče (nebo anonymní okno) s jiným účtem.

Ve světě se chodí **levým klikem** do terénu (server naplánuje cestu kolem domů, přes most
nebo brod; postava se rozejde, až cesta od serveru dorazí), `S` zastaví. Kamera: kolečko myši
přibližuje, pravé tlačítko (tažení) nebo `Q`/`E` ji dokola otáčí. Klik do domu dojde k jeho zdi.
K místu za dlouhou objížďkou postava ujde kus cesty (nápověda řekne, ať pak klikne znovu), klik
dál než 80 m vzdušnou čarou nebo za velmi dlouhou objížďku hra odmítne s hláškou.

Celý stack v kontejnerech (stejná topologie jako produkce):

```bash
docker compose up -d --build      # klient na http://127.0.0.1:8080
docker compose logs -f server
docker compose down               # data v DB zůstávají ve volume ronnage_postgres_data
```

Bez `.env` vše běží s vývojovými výchozími hodnotami. Pro vlastní nastavení
`cp .env.example .env`. Stejný `.env` načítá i `pnpm dev` (server přes
`tsx --env-file-if-exists`, Vite přes `loadEnv`); když změníš `POSTGRES_PASSWORD` nebo
`POSTGRES_DEV_PORT`, nastav v něm i `DATABASE_URL`.

Testy databáze se spouští jen s nastaveným `DATABASE_URL` (jinak se přeskočí), např. proti
postgresu z `docker compose up -d postgres`:
`DATABASE_URL=postgres://ronnage:ronnage@localhost:5432/ronnage pnpm --filter @ronnage/server test`.
V CI je spouští job `db-tests` s vlastní službou `postgres:19-alpine`.

End-to-end testy proti běžícímu stacku: `m1` (registrace testovacích účtů, postavy, vzájemná
viditelnost, odchod, návrat, duplicitní přihlášení, rotace refresh tokenu), `m2` (klik do domu
je odmítnut, klik do zdi se přichytí k nejbližšímu volnému místu, hráč, který odejde z oblasti
zájmu, zmizí druhému klientovi, pozice se uloží při odchodu) a `m3` (strážce zabije vlka, který
se brání, mrtvola zmizí a objeví se nový vlk, minibos postavu zabije, oživení ve městečku,
odchod mrtvé postavy a návrat živé na spawnu s plnými životy; trvá asi 3–4 minuty), `m4`
(zabití vlků zvýší zkušenosti, level-up a uložení úrovně a zkušeností po návratu), `verify`
(M4.1: neověřený účet nesmí k postavám ani do zóny, e-mail z mail sinku, potvrzení odkazem)
a `play` (M4.2: nový runový mág vyhraje první boj na Medové louce, dojde na úroveň 2, přebrodí
potok, dostane částečnou cestu i odmítnutí `detour` a hned po odchodu vidí v seznamu postav
úroveň 2) a `look` (M4.3: neplatná volba vzhledu vrátí `appearance_invalid`, dva noví hráči
založí strážce a runového mága s různým vzhledem, seznam postav ho vrací, oba ve světě vidí
vzhled toho druhého i po odchodu a návratu; `all` navíc ověří `/CREDITS.md` a doručení GLB
s typem `model/gltf-binary` a dlouhou cache).
Všechny scénáře své testovací účty potvrzují přes mail sink stejně jako hráč (žádná zadní
vrátka), stack proto musí běžet s ním (`docker compose up` i `pnpm dev` ho spouští):

```bash
docker compose up -d --build
pnpm e2e                                               # m1, http://127.0.0.1:8080
pnpm e2e -- m2                                         # pohyb, AOI, uložení pozice
pnpm e2e -- m3                                         # moby, boj, smrt a oživení
pnpm e2e -- m4                                         # zkušenosti, level-up a jejich uložení
pnpm e2e -- verify                                     # ověření e-mailu přes mail sink (M4.1)
pnpm e2e -- play                                       # začátečnická louka, brod, částečná cesta (M4.2)
pnpm e2e -- look                                       # vzhled postavy: validace, uložení, vidí ho ostatní (M4.3)
pnpm e2e -- game --base-url http://127.0.0.1:5173      # verify + m1 až m4 + play + look proti pnpm dev
pnpm e2e -- shell                                      # klientská skořápka M4.4 (sestavený klient)
pnpm e2e -- all                                        # nginx kontroly + assety + shell + game (jen compose)
```

Podrobnosti a testovací účty v [tools/e2e/README.md](tools/e2e/README.md).

Zátěž botů (`tools/loadtest`): N botů si přes HTTP API založí účty (potvrdí je přes mail sink)
a postavy (každá nová s náhodným platným vzhledem z `/api/meta`), vstoupí do zóny
a chodí na náhodná průchozí místa. Když bota zabije mob, za 1–3 s pošle `respawn`; s `--attack`
boti občas zaútočí na nejbližšího viditelného moba. Na konci vypíše souhrn (připojení, pohyby,
boj, chyby, kolik hráčů každý bot viděl proti celkovému počtu v zóně) a volitelně tick p99 ze
serverových metrik:

```bash
docker compose up -d --build                           # dev override zvedá HTTP_RATE_LIMIT_SCALE na 20
pnpm loadtest -- --bots 50 --duration 180 --assert-aoi
pnpm loadtest -- --bots 50 --duration 180 --attack     # boti bojují s moby
pnpm loadtest -- --base-url http://127.0.0.1:5173 --metrics-url http://127.0.0.1:9464/metrics   # pnpm dev
```

Headless simulace `pnpm sim:run` (bez serveru) zaplní zónu moby a kontroluje invarianty (životy
celé číslo v 0..max, mrtvý právě při 0, počet mobů, moby na průchozích buňkách, mrtvý neútočí).
`pnpm sim:run -- --scenario combat` nechá každého druhého chodce bojovat s nejbližším mobem
a vypíše zabití, smrti a dobu ticku.

Přepínače a návratové kódy v [tools/loadtest/README.md](tools/loadtest/README.md).

Mapa zóny je Tiled mapa `content/maps/greenhollow.tmj` (+ `terrain.png`, `collision.png`), kterou
vyrábí deterministický generátor `pnpm map:generate` (`tools/map-gen`). Výstup se commituje, CI
ho přegeneruje a selže, když se liší. Úpravy v editoru Tiled popisuje [docs/maps.md](docs/maps.md).

### Konfigurace

Všechny proměnné popisuje [`.env.example`](.env.example). Nové v M1 a M2:

| Proměnná                | Výchozí   | Význam                                                                                 |
| ----------------------- | --------- | -------------------------------------------------------------------------------------- |
| `JWT_SECRET`            | –         | klíč access tokenů (min. 32 znaků, `openssl rand -base64 48`); **v produkci povinný**  |
| `ACCESS_TOKEN_TTL_S`    | `900`     | platnost access tokenu (JWT)                                                           |
| `REFRESH_TOKEN_TTL_S`   | `2592000` | platnost refresh cookie (30 dní)                                                       |
| `REFRESH_REUSE_GRACE_S` | `10`      | okno pro souběžný refresh z jiné záložky (409 místo zneplatnění session)               |
| `COOKIE_SECURE`         | `auto`    | příznak `Secure` refresh cookie (`auto` = podle `X-Forwarded-Proto` od proxy)          |
| `RECONNECT_WINDOW_S`    | `20`      | jak dlouho postava po výpadku spojení čeká ve světě na reconnect (0 = vypnuto)         |
| `AUTOSAVE_INTERVAL_S`   | `60`      | periodické ukládání pozice postav (0 = jen při odchodu a vypnutí)                      |
| `HTTP_RATE_LIMIT_SCALE` | `1`       | násobí limity HTTP API na IP/účet (M2); dev compose 20 kvůli E2E a botům, v produkci 1 |

Nové v M4.1 (ověření e-mailu, [ADR 0011](docs/adr/0011-email-verification.md)):

| Proměnná                      | Výchozí                 | Význam                                                                                              |
| ----------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------- |
| `PUBLIC_BASE_URL`             | `http://127.0.0.1:8080` | veřejná adresa hry pro odkazy v e-mailech (https, bez `/` na konci); **v produkci povinná**         |
| `SMTP_HOST`                   | –                       | SMTP relay; prázdný = žádný e-mail (mimo produkci se odkaz jen zaloguje); **v produkci povinný**    |
| `SMTP_PORT`                   | 587 / 25                | prázdný = 587 se `SMTP_USE_TLS=true`, 25 s `false`; port 465 = implicitní TLS                       |
| `SMTP_USE_TLS`                | `true`                  | TLS k relayi (STARTTLS, na portu 465 implicitní TLS); `false` jen pro vývojový mail sink            |
| `SMTP_USER` / `SMTP_PASSWORD` | –                       | přihlášení k relay; prázdný uživatel = bez AUTH; heslo se nikdy neloguje                            |
| `SMTP_FROM`                   | –                       | adresa odesílatele; povinná se `SMTP_HOST`                                                          |
| `SMTP_FROM_NAME`              | `RonnAge`               | jméno odesílatele                                                                                   |
| `SMTP_VALIDATE_CERTS`         | `true`                  | `false` vypne ověření certifikátu (relay zadaný IP adresou, self-signed certifikát)                 |
| `EMAIL_VERIFICATION_REQUIRED` | `true`                  | `false` = chování před M4.1 (bez e-mailů a bez omezení), nedoporučeno                               |
| `EMAIL_VERIFICATION_TTL_S`    | `86400`                 | platnost odkazu (300–604800 s)                                                                      |
| `EMAIL_RESEND_COOLDOWN_S`     | `60`                    | nejkratší rozestup e-mailů jednomu účtu (registrace se počítá); nenásobí ho `HTTP_RATE_LIMIT_SCALE` |
| `EMAIL_RESEND_MAX_PER_DAY`    | `5`                     | nejvýš e-mailů jednomu účtu za 24 h (registrace se počítá)                                          |

Lokální compose posílá poštu vždy do vývojového mail sinku (`docker-compose.override.yml`
nastaví `SMTP_HOST=mailsink` a `PUBLIC_BASE_URL=http://127.0.0.1:8080`, hodnoty z `.env` se tam
neuplatní). `pnpm dev` míří na sink na `127.0.0.1:2525` a odkazy staví na Vite
(`http://127.0.0.1:5173`).

`HTTP_RATE_LIMIT_SCALE` nastavuje jen `docker-compose.override.yml` (20); pro boty proti
`pnpm dev` ho dej do `.env` (např. `HTTP_RATE_LIMIT_SCALE=20`). V produkci ho nikdy nezvyšuj.

Server v kontejneru běží s `NODE_ENV=production`, a proto `JWT_SECRET` vyžaduje vždy. Lokálně ho
doplní `docker-compose.override.yml` veřejnou vývojovou hodnotou, `pnpm dev` (mimo produkci)
použije vestavěný vývojový klíč. Produkční compose bez `JWT_SECRET` v `.env` odmítne start.

## Skripty

| Příkaz                 | Co dělá                                                                                         |
| ---------------------- | ----------------------------------------------------------------------------------------------- |
| `pnpm dev`             | postgres a mail sink v Dockeru + content build + server a klient ve watch režimu                |
| `pnpm build`           | content bundle + produkční build serveru (tsup) a klienta (Vite)                                |
| `pnpm typecheck`       | kontrola typů ve všech balíčcích                                                                |
| `pnpm lint`            | ESLint                                                                                          |
| `pnpm lint:boundaries` | hranice mezi balíčky a moduly (dependency-cruiser)                                              |
| `pnpm test`            | unit testy (Vitest)                                                                             |
| `pnpm content:check`   | validace obsahu: schémata, křížové reference, i18n klíče                                        |
| `pnpm content:build`   | zápis `content/dist/content.bundle.json`                                                        |
| `pnpm sim:run`         | content build + headless simulace s moby a invarianty; scénář `walkers` (výchozí) nebo `combat` |
| `pnpm format`          | Prettier (`pnpm format:check` jen kontroluje)                                                   |
| `pnpm db:generate`     | vygeneruje Drizzle migraci ze `apps/server/src/persistence/schema.ts`                           |
| `pnpm db:migrate`      | aplikuje migrace (server je jinak aplikuje sám při startu)                                      |
| `pnpm check`           | vše, co spouští CI: typecheck, lint, boundaries, format, content, assets, test, build, sim:run  |
| `pnpm assets:build`    | jen lokálně: z archivů v `assets/vendor/` vyrobí modely a textury v `apps/client/public/game/`  |
| `pnpm assets:check`    | ověří doručené soubory proti `content/assets.yaml` (SHA-256, rozpočty, licence, `CREDITS.md`)   |
| `pnpm assets:credits`  | přegeneruje `apps/client/public/CREDITS.md` z manifestu                                         |
| `pnpm map:generate`    | přegeneruje mapu zóny `content/maps/greenhollow.tmj` (deterministicky, výstup se commituje)     |
| `pnpm e2e`             | E2E: `-- m1` (výchozí), `m2`, `m3`, `m4`, `verify`, `play`, `look`, `game`, `shell`, `all` …    |
| `pnpm loadtest`        | boti v zóně (`-- --bots 50 --duration 120 --assert-aoi [--attack]`, `tools/loadtest/README.md`) |

## Struktura

```
apps/
  client/            Vite + three, HTML/CSS UI, @colyseus/sdk (render, ui, net, input, i18n, audio, settings)
                     public/game/ = zpracované modely a textury (M4.3), public/CREDITS.md = autoři
  server/            Colyseus server: HTTP API (/api), rooms, auth, persistence (Drizzle), metrics
packages/
  sim/               čistá herní simulace bez I/O: core (World, EventBus, Scheduler, Rng, Clock) + modules
  protocol/          Zod schémata zpráv, PROTOCOL_VERSION, chybové kódy
  shared/            vzorce řízené konstantami z balance.yaml, pravidla vzhledu postavy (M4.3)
  content-schema/    Zod schémata obsahu
content/             YAML obsah, balance.yaml, i18n/cs.yaml, maps/, appearance.yaml, assets.yaml,
                     visuals/ (co čím kreslit), licenses/ (kopie důkazů licencí)
tools/
  content-build/     validace a build content bundlu
  asset-pipeline/    pnpm assets:build|check|credits: archivy → GLB/WebP, manifest licencí (M4.3)
  sim-runner/        headless simulace s invarianty (scénáře idle, walkers a combat)
  map-gen/           deterministický generátor Tiled mapy zóny (pnpm map:generate)
  e2e/               end-to-end scénáře přes veřejný vstup (fetch + @colyseus/sdk)
  loadtest/          bot runner (pnpm loadtest): boti přes HTTP API a @colyseus/sdk
  mail-sink/         vývojový SMTP sink pro ověřovací e-maily (jen dev compose a pnpm dev)
  eslint-config/     sdílená ESLint konfigurace
ops/                 Prometheus, Loki a Grafana (profil observability)
docs/                ADR, dokumentace modulů, kontrakty balíčků
```

Pravidla architektury a práce s agentem jsou v [CLAUDE.md](CLAUDE.md), rozhodnutí
v [docs/adr](docs/adr), postup přidání herního systému v
[docs/modules/\_template.md](docs/modules/_template.md).

## Docker

Jediný veřejný vstup je kontejner **client** (nginx, port 8080). Servíruje klienta a proxuje
`/ws/` na Colyseus server (WebSockety, prefix se odřízne), `/api/` na HTTP API serveru (cesta
zůstává) a `/health` na server. `/ws/api/` je zablokované (404), aby API nešlo obejít druhou
cestou. Matchmaking Colyseus (`/ws/matchmake/`) má v nginx rate limit 2 požadavky/s na adresu
(burst 20) a server z něj vystavuje jen `joinOrCreate` a `reconnect` (zóna je jediná room). Server a databáze nejsou publikované. `/metrics` běží na samostatném portu 9464 jen v síti `ronnage_obs` (Prometheus),
z klientského kontejneru dostupný není. Server posílá ověřovací e-maily (M4.1) přes vlastní síť
`ronnage_egress`, jedinou síť s cestou ven.

| Služba       | Image                                               | Port (interní)       | Síť                                                          |
| ------------ | --------------------------------------------------- | -------------------- | ------------------------------------------------------------ |
| `client`     | `ghcr.io/elvisek2020/web-ronnage-elvisek-cz-client` | 8080                 | `ronnage_proxy`, `ronnage_net`                               |
| `server`     | `ghcr.io/elvisek2020/web-ronnage-elvisek-cz-server` | 2567, 9464 (metriky) | `ronnage_net`, `ronnage_obs`, `ronnage_db`, `ronnage_egress` |
| `postgres`   | `postgres:19-alpine`                                | 5432                 | `ronnage_db`                                                 |
| `prometheus` | `prom/prometheus` (profil `observability`)          | 9090                 | `ronnage_obs`                                                |
| `loki`       | `grafana/loki` (profil `observability`)             | 3100                 | `ronnage_obs`                                                |
| `grafana`    | `grafana/grafana` (profil `observability`)          | 3000                 | `ronnage_obs`                                                |
| `mailsink`   | `node:26-alpine` (jen dev override)                 | 2525 (SMTP), 8025    | `ronnage_dev_mail`                                           |

Všechny sítě kromě `ronnage_egress` jsou `internal: true`. `ronnage_egress` (M4.1,
[ADR 0011](docs/adr/0011-email-verification.md) §7) má cestu ven kvůli SMTP a je na ní jen server
(konvence: aplikace, která musí ven, dostane vlastní síť `<slug>_egress`); klient, databáze ani
observabilita na ní nejsou. Kontejnery běží jako non-root s `read_only`, `cap_drop: [ALL]`,
`no-new-privileges` a limity paměti a procesů.

### Vývoj (lokální build)

`docker-compose.yml` + automaticky načtený `docker-compose.override.yml`, který publikuje
porty **jen na 127.0.0.1**: klient `8080`, postgres `5432`, mail sink `8025` (přijaté e-maily)
a `2525` (SMTP pro `pnpm dev`), s profilem observability Grafana `3000`.

Mail sink (`tools/mail-sink`, služba `mailsink`) existuje jen ve vývoji: server do něj posílá
všechny ověřovací e-maily, http://127.0.0.1:8025 je ukáže a E2E i boti si z něj čtou odkazy.
Zprávy drží jen v paměti (restart je smaže). Má vlastní nevnitřní síť `ronnage_dev_mail` (kvůli
publikování portů), sdílenou jen se serverem. Popis v [tools/mail-sink/README.md](tools/mail-sink/README.md).

```bash
docker compose up -d --build                              # build a start
docker compose up -d --build server                       # rebuild jedné služby
docker compose --profile observability up -d              # + Prometheus, Loki, Grafana
```

Grafana: http://127.0.0.1:3000 (výchozí `admin` / `admin`), dashboard „RonnAge – server“.

### Produkce (image z GHCR)

GitHub Actions při pushi do `main` spustí CI a pak postaví oba image pro `linux/amd64`
i `linux/arm64` s tagy `latest` a `sha-<commit>`. Produkce používá
`docker-compose.prod.yml`, který místo lokálního buildu bere image z GHCR a nepublikuje
žádné porty.

```bash
git clone https://github.com/elvisek2020/web-ronnage-elvisek-cz.git
cd web-ronnage-elvisek-cz
cp .env.example .env
# v .env nastav POSTGRES_PASSWORD (URL-safe znaky; prázdné heslo produkce odmítne),
# JWT_SECRET (openssl rand -base64 48; bez něj produkce nenastartuje),
# PUBLIC_BASE_URL a SMTP (viz níže, bez nich produkce nenastartuje)
# a odkomentuj COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml

docker compose pull
docker compose up -d
```

Bez `COMPOSE_FILE` v `.env` předávej soubory ručně:
`docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d`.

Aktualizace: `docker compose pull && docker compose up -d`. Konkrétní verzi připneš přes
`RONNAGE_TAG=sha-<commit>` v `.env`. Migrace databáze spouští server sám při startu.

**Před nasazením M4.1 nastav v `.env`** (vedle `docker-compose.yml`; jinak server nenastartuje):

- `PUBLIC_BASE_URL=https://<veřejná adresa hry>` (bez `/` na konci; z ní jsou odkazy v e-mailech),
- `SMTP_HOST` a `SMTP_FROM` (adresa odesílatele), případně `SMTP_FROM_NAME` (výchozí `RonnAge`),
- `SMTP_USE_TLS` (výchozí `true` = STARTTLS, na portu 465 implicitní TLS) a `SMTP_PORT`, když
  relay nepoužívá 587,
- `SMTP_USER` a `SMTP_PASSWORD`, když relay vyžaduje přihlášení,
- `SMTP_VALIDATE_CERTS=false`, když relay nemá certifikát platný pro `SMTP_HOST` (třeba interní
  relay zadaný IP adresou nebo self-signed certifikát); spojení je pak šifrované, ale neověřené,
- staré názvy `SMTP_SECURITY` a `SMTP_VERIFY_CERT` server odmítne s chybou, která řekne nový název,
- volitelně `EMAIL_VERIFICATION_TTL_S`, `EMAIL_RESEND_COOLDOWN_S`, `EMAIL_RESEND_MAX_PER_DAY`;
  `EMAIL_VERIFICATION_REQUIRED=false` celé ověření vypne (nedoporučeno).

Kontejner serveru potřebuje odchozí TCP na port SMTP (síť `ronnage_egress`, firewall hostitele
to musí povolit). Migrace `0002_m4_1_email_verification` označí všechny dosavadní účty jako
neověřené: hráči dostanou odkaz při dalším přihlášení nebo obnovení relace (cookie). Start bez
SMTP se pozná podle chyby konfigurace v `docker compose logs server` (jméno proměnné, nikdy
hodnota). Odkaz má token ve fragmentu (`/verify-email#token=…`), takže se nedostane do access logu
nginx ani reverzní proxy před ním; v proxy kvůli tomu nic nastavovat netřeba.

**Monitoring v produkci (volitelně).** Grafana není v žádné síti, kterou vidí NPM, a bez
dalšího kroku se k ní nedostaneš. `docker-compose.observability.yml` ji publikuje jen na
`127.0.0.1:3000` hostitele a vyžaduje `GRAFANA_ADMIN_PASSWORD` v `.env`:

```bash
# COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml:docker-compose.observability.yml v .env, nebo:
docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.observability.yml \
  --profile observability up -d
ssh -L 3000:127.0.0.1:3000 <server>                       # lokálně pak http://127.0.0.1:3000
```

NPM nikdy nepřipojuj do `ronnage_net` ani `ronnage_obs` – zpřístupnil bys mu server:2567 i metriky.

**Privátní image.** Repo i image jsou privátní, produkční stroj se musí do GHCR přihlásit
tokenem s oprávněním `read:packages`:

```bash
echo $GITHUB_TOKEN | docker login ghcr.io -u USERNAME --password-stdin
```

### Reverzní proxy (Nginx Proxy Manager)

- Připoj NPM do sítě aplikace: `docker network connect ronnage_proxy <npm-kontejner>`,
  nebo trvale v compose NPM jako `external: true` síť `ronnage_proxy`.
- Proxy host: `http://client:8080`, zapni **Websockets Support** (jinak se hra nepřipojí)
  a SSL přes Let's Encrypt.
- Stačí jeden proxy host na `/`. Cesty `/ws`, `/api` a `/health` už rozděluje nginx v klientském
  kontejneru.
- Refresh cookie dostane příznak `Secure`, když NPM posílá `X-Forwarded-Proto: https`
  (výchozí `COOKIE_SECURE=auto`). Když hra běží jen přes HTTPS, můžeš nastavit
  `COOKIE_SECURE=true`.
- Skutečnou IP hráče bere klientský nginx z `X-Forwarded-For` od NPM (důvěřuje jen Docker poolu
  `172.16.0.0/12`). Pokud `docker network inspect ronnage_proxy` ukáže jinou podsíť, přidej ji
  do `set_real_ip_from` v `apps/client/nginx/nginx.conf`.

### Logy

Server loguje strukturovaně do stdout (pino JSON), `docker compose logs server`. Loki je
v profilu observability připravený jako datasource Grafany, sběr logů do něj se doplní v M6
(viz [ADR 0003](docs/adr/0003-deployment-topology.md)).

## Úvodní obrazovka, nastavení a zvuk (M4.4)

Po načtení stránky se ukáže úvodní obrazovka: ilustrace přes celou plochu, logo, svislá nabídka
vlevo (Hrát nebo Pokračovat, Nastavení, Ovládání, O hře, Odhlásit se), kulatá přepínací tlačítka
zvuku a kvality grafiky vpravo nahoře a lišta s klávesami dole. „Hrát“ vede na přihlášení nebo
registraci, přihlášeného hráče rovnou do lobby (případně na ověření e-mailu z M4.1). V lobby je
vlevo seznam postav (šipky a `Enter`, dvojklik vstoupí do světa), tlačítka Vstoupit do světa,
Nová postava, Hlavní nabídka a Odhlásit se, vpravo se otáčí 3D náhled vybrané postavy (tažením
myší jde otočit, s `prefers-reduced-motion` stojí). Ve světě `Esc` (nebo tlačítko Herní nabídka)
otevře nabídku Pokračovat ve hře, Nastavení, Ovládání, Opustit svět a Odhlásit se; hra mezitím
běží dál, jen klik do světa a herní klávesy nereagují.

Nastavení (hlasitost hlavní, hudby, efektů, rozhraní a okolí se ztlumením, kvalita grafiky
nízká/střední/vysoká, zobrazení FPS, citlivost a obrácení kamery) se ukládá do `localStorage`
pod klíčem `ronnage.settings.v1` a projeví se hned. Jen vyhlazování hran (součást kvality) se
změní až po obnovení stránky; nastavení na to upozorní. Poškozená uložená data hru nerozbijí,
platné hodnoty zůstanou a zbytek dostane výchozí hodnoty. Zvuk začne hrát až po prvním kliknutí
nebo stisku klávesy (pravidla prohlížečů pro automatické přehrávání).

**Dodané soubory a jejich formát** (vše pod `apps/client/public/`, každý jde nahradit, žádný není
povinný; zvuky jsou CC0, autoři od M4.3 v `apps/client/public/CREDITS.md` a `content/assets.yaml`):

| Soubor (kontext v `content/audio.yaml`)                                                     | Formát pro náhradu                                                                                              |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `art/title.webp`                                                                            | ilustrace úvodní obrazovky, přihlášení a ověření; WebP 16:9, 2560×1440 (min. 1920×1080), ≤ 600 kB, bez textu    |
| `art/lobby.webp`                                                                            | pozadí lobby; stejný formát, klidnější kompozice, pravá polovina zůstane volná pro 3D náhled                    |
| `art/logo-wordmark.svg`, `art/logo-wordmark-light.svg`, `art/logo-emblem.svg`               | logo „RonnAge“; SVG s průhledným pozadím, text převedený na křivky, bez skriptů a externích odkazů, poměr ≈ 4:1 |
| `audio/music/exploration.m4a` (`title`, `field`), `harvest_season.m4a` (`lobby`)            | hudební smyčky 1–3 min, stereo, AAC ≈ 112–160 kb/s, ≈ −16 LUFS                                                  |
| `audio/music/old_tower_inn.m4a` (`town`), `battle.m4a` (`combat`)                           | stejně jako výše                                                                                                |
| `audio/ambient/river.m4a` (`town`), `birds.ogg` (`field`)                                   | smyčky okolí 30–90 s, ≈ −24 LUFS                                                                                |
| `audio/sfx/{hit_1,hit_2,hit_3,crit,death,level_up}.ogg`, `{miss_1,miss_2,player_death}.m4a` | krátké efekty (< 2 s, level_up < 4 s, player_death ≈ 7 s), mono, špička ≤ −1 dBFS                               |
| `audio/ui/{click,hover,menu_open,menu_close}.ogg`                                           | velmi krátké zvuky rozhraní (< 0,3 s), mono                                                                     |

Jiné názvy nebo formáty (ogg, mp3, m4a, opus, wav, webm) nastavíš v `content/audio.yaml`; skript
`pnpm e2e -- shell` ověří, že každý soubor z manifestu jde stáhnout. Starší Safari Ogg
nedekóduje, takové zvuky (okolí pole a většina krátkých efektů) tam pak nejsou slyšet. Cesty k ilustracím jsou na jednom místě
v `apps/client/src/ui/art.ts`. Podrobnosti v [docs/milestones/M4.4.md](docs/milestones/M4.4.md)
§12 a v [docs/modules/client-shell.md](docs/modules/client-shell.md).

## Grafika a assety (M4.3)

Modely a textury jsou zpracované, vybrané soubory z CC0 balíčků (Quaternius, Kenney, KayKit,
VoxelCoreLab; písma pod OFL). Surové archivy se stahují jen lokálně do `assets/vendor/` (je
v `.gitignore` i `.dockerignore`) a nikdy se necommitují. Pipeline `tools/asset-pipeline`
z nich podle receptů deterministicky vyrobí GLB (kvantizované vrcholy, WebP textury 256–1024 px,
bez Draco/meshopt, aby CSP nemusela povolit WASM) do `apps/client/public/game/`, zapíše strojový
manifest licencí `content/assets.yaml` (balíček, autor, licence `CC0-1.0` nebo `OFL-1.1`, SHA-256
archivu a souboru, velikost, rozpočet, skupina načítání), zkopíruje důkazy licencí do
`content/licenses/` a vygeneruje titulky `apps/client/public/CREDITS.md`:

```bash
pnpm assets:build      # jen lokálně, potřebuje assets/vendor/; druhý běh nic nezmění
pnpm assets:check      # v pnpm check i CI, bez assets/vendor/: shoda souborů s manifestem
pnpm assets:credits    # jen titulky z manifestu
```

Archivy jsou nedůvěryhodná data: pipeline je rozbaluje jen do scratch adresáře mimo repozitář
(`RONNAGE_ASSET_SCRATCH`, výchozí `../.ronnage-asset-scratch`) a nic z nich nespouští. Rozpočet:
všechny doručené soubory dohromady do 40 MB, první vstup do světa (skupiny `lobby` a `world`) do
5 MB, moby se načítají líně, až se první objeví v okolí. Klient soubory načítá
z `/game/…?v=<prvních 8 znaků SHA-256>`, nginx je posílá s `Cache-Control: immutable`, typem
`model/gltf-binary` a gzipem. Každá entita má procedurální náhradu: kreslí se během načítání,
při chybě a vždy na kvalitě „nízká“. Co čím kreslit (klipy animací, zbraně, moby, vrstvy terénu,
rekvizity) je v `content/visuals/characters.yaml` a `world.yaml`, možnosti vzhledu postavy
v `content/appearance.yaml`. Nový asset (jen se souhlasem a důkazem licence) popisuje
[docs/assets.md](docs/assets.md).

| Kvalita | Co se kreslí                                                                                                   |
| ------- | -------------------------------------------------------------------------------------------------------------- |
| nízká   | vzhled před M4.3: jednoduché tvary postav a rekvizit, plochý terén, bez stínů; barvy vzhledu postavy zůstávají |
| střední | modely postav, mobů a rekvizit, textury terénu do 512 px, statická voda, stíny, 70 % keřů, 24 animací naplno   |
| vysoká  | vše: textury do 1024 px, animovaná voda, větší stínová mapa, všechny keře, 48 animací naplno                   |

## Milníky

Další pořadí, zdůvodnění a zásobník nápadů jsou v [docs/roadmap.md](docs/roadmap.md).

| Milník | Obsah                                                                                                | Akceptace                                                        | Stav   |
| ------ | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------ |
| M0     | monorepo, CI, Docker, CLAUDE.md                                                                      | `docker compose up` běží, CI zelené                              | hotovo |
| M1     | auth + join zóny                                                                                     | 2 prohlížeče se vidí                                             | hotovo |
| M2     | pohyb A\*, interpolace, AOI, mapa zóny                                                               | 50 botů, hráč vidí jen okolí                                     | hotovo |
| M3     | moby, AI, boj, smrt/respawn                                                                          | zabití moba end-to-end                                           | hotovo |
| M4     | XP, level, staty                                                                                     | level-up podle `balance.yaml`                                    | hotovo |
| M4.1   | ověření e-mailu (SMTP)                                                                               | neověřený účet nevstoupí do hry                                  | hotovo |
| M4.2   | hratelnost: začátečnická oblast, brod, ukazatel cesty, predikce pohybu, kamera 360°, neutrální texty | nová postava úrovně 1 přežije první boj                          | hotovo |
| M4.3   | grafika světa a postav, customizace postavy                                                          | textury terénu, modely postav, vzhled se uloží a vidí ho ostatní | hotovo |
| M4.4   | úvodní obrazovka a lobby s ilustrací a logem, herní menu, nastavení, hudba a zvuky                   | menu na Esc, hlasitost a kvalita grafiky se pamatují             | hotovo |
| P1     | provoz: zálohy s testem obnovy, ohlášená údržba, obnova hesla, serverová telemetrie, nahlášení chyby | obnova zálohy v CI projde, restart ohlásí odpočet                | plán   |
| M4.5   | kompas, minimapa, mapa se špendlíkem, běh na Shift, přemapování kláves, jmenovky, nápis oblasti      | minimapa ukáže okolí, běh se v boji vypne                        | plán   |
| M4.6   | pohyb WASD s kolizemi, kamera za postavou, průvodce prvními kroky                                    | 50 botů se `steer`, rozdíl pozic pod 0,5 m                       | plán   |
| M4.7   | chat (okolí, zóna, šepot), blokování a nahlášení, minimální GM nástroje s auditem                    | dva prohlížeče si píšou, GM příkaz je v auditu                   | plán   |
| M5     | drop, pickup, inventář, equip, právo na kořist, porovnání výbavy, vzácné moby                        | předmět přežije restart                                          | plán   |
| M5.1   | události lite: invaze na město, víkend dvojnásobných XP                                              | invaze se seedem v `sim:run`, odměna pro všechny, kdo přispěli   | plán   |
| M7     | skilly a třídy (F2), lišta rychlých akcí, buffy, sednout, assist, dovednosti mobů; před M6           | nová třída jen přes YAML                                         | plán   |
| M6     | NPC rozhovory a obchod, perzistence, ledger, load test                                               | 300 botů, tick p99 pod 30 ms                                     | plán   |
| M6.1   | úkoly a deník, úvodní linka, denní zakázky, hostinec, úspěchy                                        | nová postava dojde linkou do úrovně 8 (E2E)                      | plán   |
| M6.2   | větší svět: zvětšená úžlabina, více zón s přechody, cestovní kameny                                  | přechod do 2. zóny a zpět bez duplikace                          | plán   |
| M8     | party, přátelé, enchant (F2)                                                                         | testy šancí se seedem                                            | plán   |
| M8.1   | světový boss, podíl na boji, sezónní akce                                                            | scénář `boss` v `sim:run`, kořist podle podílu                   | plán   |
| M9     | trade, craft, klany (F3), žebříčky, kosmetika                                                        | trade bez duplikace (test souběhu)                               | plán   |
| M10    | PvP/karma, instance a první dungeon (F3–F4)                                                          | stavový automat karmy pokryt testy                               | plán   |
| M11    | úrovně 21–40, druhé povolání, více procesů, angličtina                                               | 300 botů ve 3 zónách na 2 procesech                              | plán   |

## Známá omezení (M1)

- Heslo nejde obnovit. Registrace prozradí, že e-mail už existuje. (Ověření e-mailu přidává
  M4.1.)
- Odhlášení zneplatní refresh cookie, ale vydaný access token platí do vypršení (max. 15 min)
  a otevřené herní spojení se neukončí.
- Rate limity, reconnect okna a detekce duplicitního přihlášení platí v rámci jednoho procesu.
- Při pádu serveru bez korektního vypnutí se ztratí změny od posledního autosave (max. 60 s).
- Klient (Colyseus SDK) se po výpadku spojení znovu připojí sám, jen pokud byl v místnosti
  aspoň 5 s. Při dřívějším výpadku skončí spojení chybou a postava zůstane ve světě až do konce
  reconnect okna (20 s).

Podrobně v [docs/milestones/M1.md](docs/milestones/M1.md) §12 a v ADR
[0005](docs/adr/0005-auth-sessions.md) a [0006](docs/adr/0006-zone-presence.md).

## Známá omezení (M2)

- Postavy se navzájem neblokují (kolize entit nebudou nikdy), všichni hráči mají stejnou rychlost.
- Objížďky delší než `max_path_length_m` z `balance.yaml` server odmítne jako „příliš daleko“;
  hráč klikne blíž (od M4.2 postava ujde prvních 160 m a odmítne se až objížďka nad
  `max_detour_path_length_m`, viz ADR 0012). „Nedosažitelné“ znamená, že cesta opravdu neexistuje (cíl v jiné průchozí
  oblasti mapy). Hledání cesty má férový rozpočet: každá postava má vlastní kredit uzlů A\*
  a zóna pojistku na tick, takže hráč, který spamuje dlouhá hledání, dostává „Server je vytížený“
  jen sám (ADR [0008](docs/adr/0008-fair-path-search.md), výsledky v M2.md §14).
- Výška terénu je jen kosmetická, klik se promítá do roviny y = 0.
- Klient kreslí mapu zapečenou ve svém buildu; server a klient se proto nasazují ze stejného commitu.
- Ruční úpravy mapy v Tiled přepíše další `pnpm map:generate` (viz [docs/maps.md](docs/maps.md)).
- `HTTP_RATE_LIMIT_SCALE` uvolní limity HTTP API pro celý stack; patří jen do vývoje.

Podrobně v [docs/milestones/M2.md](docs/milestones/M2.md) §13 a v
[ADR 0007](docs/adr/0007-map-movement-aoi.md) a [0008](docs/adr/0008-fair-path-search.md).

## Známá omezení (M3)

- Aggro i útoky měří jen vzdálenost, bez přímé viditelnosti: mob zaútočí i přes zeď domu.
- Auto-útok runového mága je okamžitý na 10 m (bez projektilu), vlky jde utéct jen těžko.
- Mob drží prvního nepřítele (žádná tabulka hrozby, moby si nepomáhají).
- Smrt nemá postih; kořist je v obsahu jen připravená (M5).
- Moby a hráči procházejí jeden druhým (kolize entit nebudou nikdy).

Podrobně v [docs/milestones/M3.md](docs/milestones/M3.md) §13 a v
[ADR 0009](docs/adr/0009-mobs-combat-death.md).

## Známá omezení (M4)

- Bez party: zkušenosti dostane jen ten, kdo moba dorazil (jde „ukrást“ zabití).
- Smrt zatím zkušenosti nebere (konstanta `death_xp_penalty_pct` je 0), SP zatím nejdou utratit.
- Magický útok a obrana se jen zobrazují (magické poškození přijde se skilly).
- Vlastnosti mobů nerostou s úrovní (čísla jsou v obsahu u každého moba).
- Změněná tabulka zkušeností jen ořízne uložené XP při načtení, sama postavu nepovýší.

Podrobně v [docs/milestones/M4.md](docs/milestones/M4.md) §13 a v
[ADR 0010](docs/adr/0010-progression-stats.md).

## Známá omezení (M4.1)

- Obnova hesla ani změna e-mailu zatím nejsou.
- Limity odesílání e-mailů jsou v paměti procesu: po restartu serveru může přijít odkaz dřív než
  za 60 s.
- Doručení nemá frontu ani opakování: když SMTP selže, e-mail se ztratí (zaloguje se chyba)
  a hráč si nechá poslat nový („Poslat znovu“).
- Už otevřené herní spojení se nekontroluje znovu (ověření se nikdy neodebírá).
- Při vypnutí serveru se nečeká na e-maily, které se právě odesílají; hráč si nechá poslat nový.
- Když se stránka s odkazem znovu načte dřív, než ověření projde (server nedostupný), odkaz
  z adresy už zmizel a je potřeba ho z e-mailu otevřít znovu (token se v prohlížeči nikde
  neukládá).

Podrobně v [docs/milestones/M4.1.md](docs/milestones/M4.1.md) a v
[ADR 0011](docs/adr/0011-email-verification.md).

## Známá omezení (M4.2)

- Částečná cesta nepokračuje sama: po dojití je potřeba kliknout znovu.
- Brod se prochází stejnou rychlostí jako souš, jinde se plavat nedá.
- Ukazatele nemají kolizi (tenký sloup, jen vizuál).
- Medovou louku sdílí všichni: při mnoha nových hráčích naráz může být mobů málo.
- Úroveň 2 → 3 jde na louce pomalu (528 XP, asi 26–33 zabití); dalším krokem jsou vlci v Kotlině.
- Hladina potoka se kreslí i přes svah břehu, takže postava stojící na krajním průchozím políčku
  vypadá, jako by stála na okraji vody (kosmetika z M2, chůze vodou to není).
- Kdo bez oddechu útočí na další moby (třeba opakovaně `Tab` a `F` uprostřed boje), může mít
  proti sobě dva naráz a runový mág pak klesne nízko; jednotlivý souboj je bezpečný.

Podrobně v [docs/milestones/M4.2.md](docs/milestones/M4.2.md) §14 a v
[ADR 0012](docs/adr/0012-partial-paths-client-movement.md).

## Známá omezení (M4.4)

- Nastavení se ukládá jen v prohlížeči, mezi zařízeními se nepřenáší a nejde přenastavit klávesy.
- Vyhlazování hran (kvalita grafiky) se změní až po obnovení stránky.
- Bez souborů ilustrací, loga a zvuků hra ukáže CSS pozadí a textové logo a hraje potichu.
- Panel nastavení neumí kvalitu náhledu v otevřeném lobby změnit za běhu (projeví se při
  dalším otevření lobby); měřič FPS je vpravo dole nad verzí.
- Náhled postavy potřebuje WebGL, bez něj lobby ukáže jen text (modely postav od M4.3).
- Město pro výběr hudby je obdélník kolem hradeb a bran z mapy (bez nich kruh kolem spawnu).

Podrobně v [docs/milestones/M4.4.md](docs/milestones/M4.4.md) a v
[ADR 0013](docs/adr/0013-client-shell-settings-audio.md).

## Známá omezení (M4.3)

- Vzhled se volí jen při založení postavy, potom ho změnit nejde. Postavy z doby před M4.3 mají
  výchozí vzhled svého povolání.
- Bezplatná verze balíčku oděvů nemá brnění ani róbu: strážce nosí tónovaný oděv hraničáře,
  runový mág oděv vesničana. Další oděvy půjdou doplnit receptem a záznamem v obsahu bez změny
  kódu.
- Animované modely mají jen vlk, pavouk a polní ušák (krysa z FBX); kanec, brouci a kamenný krunýř zůstávají
  přebarvenými procedurálními tvary.
- Server a klient se nasazují společně (protokol v5): starší otevřená záložka dostane při vstupu
  4001 a obnoví se.
- Archivy assetů nejsou v repozitáři, `pnpm assets:build` proto jde spustit jen tam, kde jsou
  stažené; CI jen ověřuje shodu doručených souborů s manifestem.
- Stromy mají 2,7–4,2 tisíce trojúhelníků (listy jsou samostatné karty a skoro se nezjednoduší),
  v pohledu na okraj lesa tak na vysoké kvalitě vychází kolem 0,8 milionu trojúhelníků.
- Brána je otevřený oblouk složený z dílů hradby (díl brány ze stavebnice je zavřený); soubor
  `castle_gate.glb` (13 kB) se dál doručuje, ale svět ho nepoužívá.
- Strážce má až 9–11 meshů na postavu (cíl 8), hůl runového mága drží postava v klidu šikmo přes
  tělo a zjednodušená zřícená věž je hrubší; jde o kosmetické ladění receptů a `characters.yaml`.
- Hráč schovaný za domem není vidět (střechy se neprůhlední).
- Barva oděvu je jen jemný nádech přes texturu oblečení (například vínová na zeleném oděvu
  hraničáře vypadá jako tmavší zelená).

Podrobně v [docs/milestones/M4.3.md](docs/milestones/M4.3.md) §15 a v ADR
[0014](docs/adr/0014-asset-pipeline-licensing.md) a [0015](docs/adr/0015-character-appearance.md).

## Verze

CalVer `RRRRMMDD.HHMM` v [`version.json`](version.json). Server ji vrací v `GET /health`,
klient ji má zapečenou v buildu a zobrazuje ji v rohu obrazovky.

## Právní poznámka

Projekt přebírá jen obecné herní mechaniky. Nepoužívá názvy, texty, grafiku, data ani kód
z Lineage II nebo L2J (viz [ADR 0004](docs/adr/0004-naming-and-legal.md)). Repo je privátní
a bez licence pro třetí strany.
