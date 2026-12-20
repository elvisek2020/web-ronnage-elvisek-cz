# RonnAge

Prohlížečová MMORPG s tab-target bojem, levelováním a vylepšováním výbavy. Mechanikami je
inspirovaná Lineage II, ale svět, názvy i data jsou vlastní. Hra je česky a cílí na komunitu
100–300 souběžných hráčů.

Server je autoritativní (Colyseus 0.18, Node 26). Herní logika žije v čisté simulaci
`packages/sim` a obsah (moby, předměty, skilly, dropy) v YAML souborech validovaných schématem.
Klient je Vite + three s HTML overlay UI.

**Stav:** milník **M0** (kostra monorepa, CI, Docker). Hrát se zatím nedá.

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
Vite proxuje `/ws` a `/health` na server stejně jako produkční nginx.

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

## Skripty

| Příkaz                 | Co dělá                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------- |
| `pnpm dev`             | postgres v Dockeru + content build + server a klient ve watch režimu                              |
| `pnpm build`           | content bundle + produkční build serveru (tsup) a klienta (Vite)                                  |
| `pnpm typecheck`       | kontrola typů ve všech balíčcích                                                                  |
| `pnpm lint`            | ESLint                                                                                            |
| `pnpm lint:boundaries` | hranice mezi balíčky a moduly (dependency-cruiser)                                                |
| `pnpm test`            | unit testy (Vitest)                                                                               |
| `pnpm content:check`   | validace obsahu: schémata, křížové reference, i18n klíče                                          |
| `pnpm content:build`   | zápis `content/dist/content.bundle.json`                                                          |
| `pnpm sim:run`         | content build + headless simulace s kontrolou invariantů (`pnpm sim:run -- --ticks 500 --seed 7`) |
| `pnpm format`          | Prettier (`pnpm format:check` jen kontroluje)                                                     |
| `pnpm db:generate`     | vygeneruje Drizzle migraci ze `apps/server/src/persistence/schema.ts`                             |
| `pnpm db:migrate`      | aplikuje migrace (server je jinak aplikuje sám při startu)                                        |
| `pnpm check`           | vše, co spouští CI: typecheck, lint, boundaries, format, content, test, build, sim:run            |

## Struktura

```
apps/
  client/            Vite + three, HTML/CSS UI, @colyseus/sdk (render, ui, net, input, i18n)
  server/            Colyseus server: rooms, auth, persistence (Drizzle), metrics
packages/
  sim/               čistá herní simulace bez I/O: core (World, EventBus, Scheduler, Rng, Clock) + modules
  protocol/          Zod schémata zpráv, PROTOCOL_VERSION, chybové kódy
  shared/            vzorce řízené konstantami z balance.yaml
  content-schema/    Zod schémata obsahu
content/             YAML obsah, balance.yaml, i18n/cs.yaml, maps/
tools/
  content-build/     validace a build content bundlu
  sim-runner/        headless simulace s invarianty
  loadtest/          zástupný balíček (boti v M6)
  eslint-config/     sdílená ESLint konfigurace
ops/                 Prometheus, Loki a Grafana (profil observability)
docs/                ADR, dokumentace modulů, kontrakty balíčků
```

Pravidla architektury a práce s agentem jsou v [CLAUDE.md](CLAUDE.md), rozhodnutí
v [docs/adr](docs/adr), postup přidání herního systému v
[docs/modules/\_template.md](docs/modules/_template.md).

## Docker

Jediný veřejný vstup je kontejner **client** (nginx, port 8080). Servíruje klienta a proxuje
`/ws/` na Colyseus server (WebSockety) a `/health` na server. Server a databáze nejsou
publikované. `/metrics` běží na samostatném portu 9464 jen v síti `ronnage_obs` (Prometheus),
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
# v .env nastav POSTGRES_PASSWORD (URL-safe znaky; prázdné heslo produkce odmítne)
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
- Stačí jeden proxy host na `/`. Cesty `/ws` a `/health` už rozděluje nginx v klientském kontejneru.
- Skutečnou IP hráče bere klientský nginx z `X-Forwarded-For` od NPM (důvěřuje jen Docker poolu
  `172.16.0.0/12`). Pokud `docker network inspect ronnage_proxy` ukáže jinou podsíť, přidej ji
  do `set_real_ip_from` v `apps/client/nginx/nginx.conf`.

### Logy

Server loguje strukturovaně do stdout (pino JSON), `docker compose logs server`. Loki je
v profilu observability připravený jako datasource Grafany, sběr logů do něj se doplní v M6
(viz [ADR 0003](docs/adr/0003-deployment-topology.md)).

## Milníky

| Milník | Obsah                                      | Akceptace                           | Stav    |
| ------ | ------------------------------------------ | ----------------------------------- | ------- |
| M0     | monorepo, CI, Docker, CLAUDE.md            | `docker compose up` běží, CI zelené | probíhá |
| M1     | auth + join zóny                           | 2 prohlížeče se vidí                |         |
| M2     | pohyb A\*, interpolace, AOI                | 50 botů, hráč vidí jen okolí        |         |
| M3     | moby, AI, boj, smrt/respawn                | zabití moba end-to-end              |         |
| M4     | XP, level, staty                           | level-up podle `balance.yaml`       |         |
| M5     | drop, pickup, inventář, equip              | předmět přežije restart             |         |
| M6     | NPC obchod, perzistence, ledger, load test | 300 botů, tick p99 pod 30 ms        |         |
| M7     | skilly a třídy (F2)                        | nová třída jen přes YAML            |         |
| M8     | party, enchant (F2)                        | testy šancí se seedem               |         |
| M9     | trade, craft, klany (F3)                   | trade bez duplikace (test souběhu)  |         |
| M10    | PvP/karma, instance (F3–F4)                | stavový automat karmy pokryt testy  |         |

## Verze

CalVer `RRRRMMDD.HHMM` v [`version.json`](version.json). Server ji vrací v `GET /health`,
klient ji má zapečenou v buildu a zobrazuje ji v rohu obrazovky.

## Právní poznámka

Projekt přebírá jen obecné herní mechaniky. Nepoužívá názvy, texty, grafiku, data ani kód
z Lineage II nebo L2J (viz [ADR 0004](docs/adr/0004-naming-and-legal.md)). Repo je privátní
a bez licence pro třetí strany.
