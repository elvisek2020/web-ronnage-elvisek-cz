# ADR 0003: Topologie nasazení – jeden vstupní bod, privátní image

- **Stav:** přijato
- **Datum:** 2026-12-20

## Kontext

Hra poběží nejdřív v homelabu za Nginx Proxy Managerem (NPM), později na VPS. Potřebujeme
co nejmenší útočnou plochu, jednoduchou konfiguraci reverzní proxy a stejné chování ve vývoji
i v produkci.

## Rozhodnutí

- **Jediný veřejný vstup je kontejner `client`** (nginx-unprivileged, port 8080). Servíruje
  statický build klienta a proxuje:
  - `/ws/` → `server:2567/` (prefix se odřízne, WebSocket upgrade zapnutý),
  - `/health` → `server:2567/health`.
  - Od M1 navíc `/api/` → `server:2567/api/` (HTTP API, cesta se neodřízne) a `/ws/api/` → 404,
    viz [ADR 0005](0005-auth-sessions.md).

  Klient se připojuje na `` `${location.origin}/ws` ``. NPM proto potřebuje jeden proxy host
  na `client:8080` se zapnutou volbou **Websockets Support**. Vite dev server proxuje stejné
  cesty, takže vývoj i produkce mají stejné URL.

- **`/metrics` má samostatný listener** (`METRICS_PORT` 9464). Na portu 2567 by byl veřejně
  dostupný jako `/ws/metrics`. Listener se váže jen na adresu serveru v síti `ronnage_obs`
  (`METRICS_HOST=server-metrics`, alias existující jen v této síti), takže ho Prometheus
  scrapuje, ale z `ronnage_net` (tedy ani z kontejneru klienta) dostupný není.
- **Sítě v compose** (všechny `internal: true`, bez cesty ven):
  - `ronnage_proxy`: jen `client`, v produkci se k ní připojí NPM.
  - `ronnage_net`: jen `client` ↔ `server` (herní port 2567).
  - `ronnage_obs`: metriky serveru, Prometheus, Loki, Grafana. Klient v ní není.
  - `ronnage_db`: jen `server` ↔ `postgres`. Databáze není v žádné jiné síti.
- **Skutečná IP hráče:** nginx v klientském kontejneru důvěřuje `X-Forwarded-For` jen od peerů
  z výchozího Docker poolu `172.16.0.0/12` (NPM) a přepíše podle něj `$remote_addr`. Server tak
  v `X-Real-IP` (a Colyseus v `client.ip`) dostává IP hráče, ne IP proxy – základ pro pozdější
  rate limiting a bany podle IP.

  Lokální vývoj (`docker-compose.override.yml`) publikuje jen na `127.0.0.1`: klient 8080,
  postgres 5432 (pro `pnpm dev`), s profilem observability Grafana 3000. Publikace portů
  vyžaduje neinterní síť, proto override přidává dev sítě `ronnage_dev_ingress`
  a `ronnage_dev_db`.

- **Zabezpečení kontejnerů:** non-root uživatel, `read_only: true` + `tmpfs`,
  `cap_drop: [ALL]`, `no-new-privileges`, `mem_limit`, `pids_limit`, healthchecky,
  rotace logů. Nikdy `docker.sock`, `privileged` ani `network_mode: host`. Postgres běží
  rovnou pod uživatelem `postgres`, takže nepotřebuje žádné `cap_add`.
- **Image:** CI staví dva multi-arch image (`linux/amd64`, `linux/arm64`) do GHCR:
  `ghcr.io/elvisek2020/web-ronnage-elvisek-cz-server` a `…-client`, s tagy `sha-<commit>`
  a `latest` (jen default branch; od M6 se přesune až po sestavení obou, protože server odmítne klienta
  s jiným obsahem, kontrola před nasazením je `ops/deploy/check-images.sh`). Repo i image jsou privátní, produkční stroj se musí
  přihlásit (`docker login ghcr.io`).
- **Produkce** používá `docker-compose.yml` + `docker-compose.prod.yml`. Ten nahradí `build:`
  řádky `image:` z GHCR a vyžaduje `POSTGRES_PASSWORD` v `.env`.
- **Migrace DB** spouští server při startu (Drizzle migrator, migrace commitnuté
  v `apps/server/drizzle`).
- **Observability** (Prometheus, Grafana, Loki) je compose profil `observability`
  s konfigurací v `ops/`. V produkci je Grafana dostupná jen po explicitním kroku:
  `docker-compose.observability.yml` ji publikuje na `127.0.0.1:3000` hostitele (přístup přes
  SSH tunel) a vyžaduje `GRAFANA_ADMIN_PASSWORD`. NPM se nikdy nepřipojuje do `ronnage_net`
  ani `ronnage_obs`.

## Důsledky

- Reverzní proxy zná jediný cíl a jediný port, TLS řeší NPM.
- Databáze ani metriky nejsou dosažitelné zvenku ani z kontejneru klienta. Klient (jediný
  kontejner vystavený proxy) vidí jen herní port serveru.
- Interní sítě blokují i odchozí spojení. Až server bude potřebovat ven (e-mail při
  registraci, externí API), dostane vlastní síť `ronnage_egress`.
- Loki zatím nemá sběrač logů. Agent typu Alloy by potřeboval `docker.sock` nebo přístup
  k logům Dockeru na hostu, což konvence zakazují nebo omezují. Řešení (např. push přímo
  z pino) se rozhodne v M6.
