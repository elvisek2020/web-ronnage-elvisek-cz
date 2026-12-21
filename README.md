# RonnAge

Prohlížečová MMORPG s tab-target bojem, levelováním a vylepšováním výbavy. Mechanikami je
inspirovaná Lineage II, ale svět, názvy i data jsou vlastní. Hra je česky a cílí na komunitu
100–300 souběžných hráčů.

Server je autoritativní (Colyseus 0.18, Node 26). Herní logika žije v čisté simulaci
`packages/sim` a obsah (moby, předměty, skilly, dropy) v YAML souborech validovaných schématem.
Klient je Vite + three s HTML overlay UI.

**Stav:** milník **M4** – zkušenosti, úrovně a vlastnosti postavy. Zabitý mob dá tomu, kdo ho
dorazil, zkušenosti (XP) a body dovedností (SP); mob o hodně nižší úrovně dává méně. Po dosažení
hranice z tabulky v `balance.yaml` postava postoupí na další úroveň (maximum 20), vlastnosti
spočítané z atributů (Síla, Obratnost, Odolnost, Intelekt, Moudrost, Vůle) a úrovně vzrostou
a životy i mana se doplní. Úroveň vidí i ostatní hráči. Úroveň, XP a SP přežijí odhlášení. Dole
na obrazovce je lišta zkušeností a klávesa `C` otevře panel postavy. Navazuje na M3 (moby, AI,
boj), M2 (pohyb A\*, AOI, mapa zóny) a M1 (účty, postavy, vstup do zóny). Specifikace
a výsledky akceptace jsou v [docs/milestones/M4.md](docs/milestones/M4.md) (§14), rozhodnutí
v [ADR 0010](docs/adr/0010-progression-stats.md), starší milníky v
[M3.md](docs/milestones/M3.md), [M2.md](docs/milestones/M2.md) a [M1.md](docs/milestones/M1.md).

### Ovládání

| Vstup                         | Akce                                                            |
| ----------------------------- | --------------------------------------------------------------- |
| levé tlačítko na zem          | chůze na místo (zruší auto-útok)                                |
| levé tlačítko na moba/hráče   | výběr cíle (kroužek pod cílem, rámeček cíle s úrovní a životy)  |
| `Tab`                         | další nejbližší viditelný živý mob                              |
| pravé tlačítko na moba, `F`   | auto-útok na cíl (postava dojde na dosah), také tlačítko „Útok“ |
| `Esc`                         | zrušení výběru cíle                                             |
| tlačítko „Vrátit se do města“ | po smrti návrat na spawn ve městečku s plnými životy            |
| `C`                           | panel postavy: úroveň, SP, atributy a bojové vlastnosti         |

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

`pnpm dev` spustí v Dockeru PostgreSQL (publikovaný na `127.0.0.1:5432`), sestaví content
bundle a paralelně pustí server (`tsx watch`, port 2567) a klienta (Vite, http://127.0.0.1:5173).
Vite proxuje `/ws`, `/api` a `/health` na server stejně jako produkční nginx. Na úvodní obrazovce
si založ účet (e-mail se neověřuje, heslo aspoň 10 znaků), vytvoř postavu a vstup do světa.
Druhý hráč = druhý profil prohlížeče (nebo anonymní okno) s jiným účtem.

Ve světě se chodí **levým klikem** do terénu (server naplánuje cestu kolem domů a přes most),
`S` zastaví. Kamera: kolečko myši přibližuje, pravé tlačítko (tažení) nebo `Q`/`E` ji v omezeném
rozsahu otáčí. Klik do domu dojde k jeho zdi, klik příliš daleko hra odmítne s hláškou.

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
odchod mrtvé postavy a návrat živé na spawnu s plnými životy; trvá asi 3–4 minuty) a `m4`
(zabití vlků zvýší zkušenosti, level-up a uložení úrovně a zkušeností po návratu):

```bash
docker compose up -d --build
pnpm e2e                                               # m1, http://127.0.0.1:8080
pnpm e2e -- m2                                         # pohyb, AOI, uložení pozice
pnpm e2e -- m3                                         # moby, boj, smrt a oživení
pnpm e2e -- m4                                         # zkušenosti, level-up a jejich uložení
pnpm e2e -- game --base-url http://127.0.0.1:5173      # m1 až m4 proti pnpm dev
pnpm e2e -- all                                        # nginx kontroly + m1 až m4 (jen compose)
```

Podrobnosti a testovací účty v [tools/e2e/README.md](tools/e2e/README.md).

Zátěž botů (`tools/loadtest`): N botů si přes HTTP API založí účty a postavy, vstoupí do zóny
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

`HTTP_RATE_LIMIT_SCALE` nastavuje jen `docker-compose.override.yml` (20); pro boty proti
`pnpm dev` ho dej do `.env` (např. `HTTP_RATE_LIMIT_SCALE=20`). V produkci ho nikdy nezvyšuj.

Server v kontejneru běží s `NODE_ENV=production`, a proto `JWT_SECRET` vyžaduje vždy. Lokálně ho
doplní `docker-compose.override.yml` veřejnou vývojovou hodnotou, `pnpm dev` (mimo produkci)
použije vestavěný vývojový klíč. Produkční compose bez `JWT_SECRET` v `.env` odmítne start.

## Skripty

| Příkaz                 | Co dělá                                                                                         |
| ---------------------- | ----------------------------------------------------------------------------------------------- |
| `pnpm dev`             | postgres v Dockeru + content build + server a klient ve watch režimu                            |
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
| `pnpm check`           | vše, co spouští CI: typecheck, lint, boundaries, format, content, test, build, sim:run          |
| `pnpm map:generate`    | přegeneruje mapu zóny `content/maps/greenhollow.tmj` (deterministicky, výstup se commituje)     |
| `pnpm e2e`             | E2E proti stacku: `-- m1` (výchozí), `m2`, `m3`, `m4`, `game` (m1–m4), `entrypoint`, `all`      |
| `pnpm loadtest`        | boti v zóně (`-- --bots 50 --duration 120 --assert-aoi [--attack]`, `tools/loadtest/README.md`) |

## Struktura

```
apps/
  client/            Vite + three, HTML/CSS UI, @colyseus/sdk (render, ui, net, input, i18n)
  server/            Colyseus server: HTTP API (/api), rooms, auth, persistence (Drizzle), metrics
packages/
  sim/               čistá herní simulace bez I/O: core (World, EventBus, Scheduler, Rng, Clock) + modules
  protocol/          Zod schémata zpráv, PROTOCOL_VERSION, chybové kódy
  shared/            vzorce řízené konstantami z balance.yaml
  content-schema/    Zod schémata obsahu
content/             YAML obsah, balance.yaml, i18n/cs.yaml, maps/
tools/
  content-build/     validace a build content bundlu
  sim-runner/        headless simulace s invarianty (scénáře idle, walkers a combat)
  map-gen/           deterministický generátor Tiled mapy zóny (pnpm map:generate)
  e2e/               end-to-end scénáře přes veřejný vstup (fetch + @colyseus/sdk)
  loadtest/          bot runner (pnpm loadtest): boti přes HTTP API a @colyseus/sdk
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
z klientského kontejneru dostupný není.

| Služba       | Image                                               | Port (interní)       | Síť                                        |
| ------------ | --------------------------------------------------- | -------------------- | ------------------------------------------ |
| `client`     | `ghcr.io/elvisek2020/web-ronnage-elvisek-cz-client` | 8080                 | `ronnage_proxy`, `ronnage_net`             |
| `server`     | `ghcr.io/elvisek2020/web-ronnage-elvisek-cz-server` | 2567, 9464 (metriky) | `ronnage_net`, `ronnage_obs`, `ronnage_db` |
| `postgres`   | `postgres:19-alpine`                                | 5432                 | `ronnage_db`                               |
| `prometheus` | `prom/prometheus` (profil `observability`)          | 9090                 | `ronnage_obs`                              |
| `loki`       | `grafana/loki` (profil `observability`)             | 3100                 | `ronnage_obs`                              |
| `grafana`    | `grafana/grafana` (profil `observability`)          | 3000                 | `ronnage_obs`                              |

Všechny sítě jsou `internal: true`. Kontejnery běží jako non-root s `read_only`,
`cap_drop: [ALL]`, `no-new-privileges` a limity paměti a procesů.

### Vývoj (lokální build)

`docker-compose.yml` + automaticky načtený `docker-compose.override.yml`, který publikuje
porty **jen na 127.0.0.1**: klient `8080`, postgres `5432`, s profilem observability Grafana `3000`.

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
# JWT_SECRET (openssl rand -base64 48; bez něj produkce nenastartuje)
# a odkomentuj COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml

docker compose pull
docker compose up -d
```

Bez `COMPOSE_FILE` v `.env` předávej soubory ručně:
`docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d`.

Aktualizace: `docker compose pull && docker compose up -d`. Konkrétní verzi připneš přes
`RONNAGE_TAG=sha-<commit>` v `.env`. Migrace databáze spouští server sám při startu.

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

## Milníky

| Milník | Obsah                                      | Akceptace                           | Stav   |
| ------ | ------------------------------------------ | ----------------------------------- | ------ |
| M0     | monorepo, CI, Docker, CLAUDE.md            | `docker compose up` běží, CI zelené | hotovo |
| M1     | auth + join zóny                           | 2 prohlížeče se vidí                | hotovo |
| M2     | pohyb A\*, interpolace, AOI, mapa zóny     | 50 botů, hráč vidí jen okolí        | hotovo |
| M3     | moby, AI, boj, smrt/respawn                | zabití moba end-to-end              | hotovo |
| M4     | XP, level, staty                           | level-up podle `balance.yaml`       | hotovo |
| M5     | drop, pickup, inventář, equip              | předmět přežije restart             |        |
| M6     | NPC obchod, perzistence, ledger, load test | 300 botů, tick p99 pod 30 ms        |        |
| M7     | skilly a třídy (F2)                        | nová třída jen přes YAML            |        |
| M8     | party, enchant (F2)                        | testy šancí se seedem               |        |
| M9     | trade, craft, klany (F3)                   | trade bez duplikace (test souběhu)  |        |
| M10    | PvP/karma, instance (F3–F4)                | stavový automat karmy pokryt testy  |        |

## Známá omezení (M1)

- E-mail se při registraci neověřuje a heslo nejde obnovit (chybí SMTP). Registrace prozradí,
  že e-mail už existuje.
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
  hráč klikne blíž. „Nedosažitelné“ znamená, že cesta opravdu neexistuje (cíl v jiné průchozí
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

## Verze

CalVer `RRRRMMDD.HHMM` v [`version.json`](version.json). Server ji vrací v `GET /health`,
klient ji má zapečenou v buildu a zobrazuje ji v rohu obrazovky.

## Právní poznámka

Projekt přebírá jen obecné herní mechaniky. Nepoužívá názvy, texty, grafiku, data ani kód
z Lineage II nebo L2J (viz [ADR 0004](docs/adr/0004-naming-and-legal.md)). Repo je privátní
a bez licence pro třetí strany.
