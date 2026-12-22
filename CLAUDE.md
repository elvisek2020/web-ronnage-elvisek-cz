# CLAUDE.md – pravidla projektu RonnAge

## Kontext

RonnAge je prohlížečová MMORPG s tab-target bojem, mechanikami inspirovaná Lineage II, ale ve
**vlastním světě**. Stack: TypeScript strict (ESM, Node 26), Colyseus 0.18 + Schema 5,
three r187, PostgreSQL + Drizzle, Zod 4, pnpm workspaces. Hra je česky, kód anglicky.

- PRD a research: `_docs/` (jen lokálně, je v `.gitignore`). Kontrakty balíčků: `docs/CONTRACTS.md`.
- Rozhodnutí: `docs/adr/`. Dokumentace modulů: `docs/modules/<id>.md`.
- Aktuální milník a tabulka milníků: `README.md`. Inženýrská specifikace milníku:
  `docs/milestones/M<n>.md` (anglicky).

## Architektonická pravidla (MUST)

- **Herní logika jen v `packages/sim`.** Sim je čistý TS bez I/O: žádné importy colyseus, pg,
  drizzle, pino, three, `fs` ani `node:*`. Čas a náhoda jen přes injektovaný `Clock` a `Rng`
  (`Date`, `Math.random`, `performance`, časovače a `crypto` v sim hlídá `pnpm lint`).
- **Moduly** (`packages/sim/src/modules/<id>/`) komunikují jen přes `EventBus` a veřejné
  `index.ts`. Nikdy neimportuj interní soubor jiného modulu.
- **Server je autoritativní:** klient posílá záměry, nikdy výsledky. `ZoneRoom` je tenký
  adaptér: validace Zodem → příkaz simulace → projekce stavu do Schema.
- **Každá C→S zpráva** má Zod schéma v `packages/protocol` a rate limit
  (`CLIENT_MESSAGE_RATE_LIMITS`, vynucuje `ZoneRoom`). Chyby se vrací jako
  `{code, i18nKey}`. Nekompatibilní změna protokolu = zvýšit `PROTOCOL_VERSION`.
- **Obsah** (moby, itemy, skilly, dropy, čísla) jen v `content/**/*.yaml`. Vzorce
  v `packages/shared/src/formulas.ts`, konstanty v `content/balance.yaml`. Žádná magická čísla v kódu.
- **Hráčské texty jen přes i18n klíče** v `content/i18n/cs.yaml` (ICU MessageFormat, čeština
  má tři plurálové tvary `one`/`few`/`other`).
- **Klient** (`apps/client`) jen renderuje a posílá záměry. Neimportuje `@ronnage/sim` ani server.
- Pohyb předmětů a měny jen přes InventoryService v DB transakci + ledger (od M5).
- **Assety** (M4.3, ADR 0014): do repa jen výstup `tools/asset-pipeline` (`apps/client/public/game/`)
  se záznamem v `content/assets.yaml` (licence jen `CC0-1.0`/`OFL-1.1`, důkaz v `content/licenses/`).
  Surové archivy (`assets/vendor/`) nikdy necommitovat ani nespouštět, nové balíčky stahovat jen
  se souhlasem uživatele. Každá entita v klientovi má procedurální náhradu.
- Hranice hlídá `pnpm lint:boundaries` (dependency-cruiser, `.dependency-cruiser.cjs`).

## Jak přidat herní systém

Postupuj podle `docs/modules/_template.md`: zkopíruj `packages/sim/src/modules/_template`,
přidej schémata (protocol, content-schema), zaregistruj modul v
`packages/sim/src/modules/registry.ts`, napiš testy a `docs/modules/<id>.md`.

## Příkazy

pnpm není nainstalované globálně a Node 26 nemá corepack. Spouštěj ho přes npx (verze je
v `packageManager` v `package.json`):

```bash
alias pnpm='npx --yes pnpm@12.30.1'
```

| Příkaz                                      | Co dělá                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install`                              | instalace (CI: `--frozen-lockfile`)                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `pnpm dev`                                  | postgres a mail sink v Dockeru + content build + server (tsx watch) + klient (Vite)                                                                                                                                                                                                                                                                                                                                                                                         |
| `pnpm check`                                | vše, co spouští CI (typecheck → lint → boundaries → format:check → content:check → assets:check → test → build → sim:run)                                                                                                                                                                                                                                                                                                                                                   |
| `pnpm typecheck`                            | `tsc` (TS 7) ve všech balíčcích                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `pnpm lint` / `pnpm format`                 | ESLint / Prettier (`pnpm format:check` jen kontroluje)                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `pnpm lint:boundaries`                      | hranice modulů (dependency-cruiser)                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `pnpm content:check` / `pnpm content:build` | validace YAML a referencí / zápis `content/dist/content.bundle.json`                                                                                                                                                                                                                                                                                                                                                                                                        |
| `pnpm test`                                 | Vitest (projekty: `pnpm vitest run --project sim` apod.)                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `pnpm build`                                | content bundle + build serveru (tsup) a klienta (Vite)                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `pnpm sim:run`                              | content build + headless simulace s invarianty a moby, scénář `walkers` (`-- --scenario idle\|combat\|steer\|loot\|skills\|invasion`; `steer` měří odchylku predikce, `--max-desync-m`; `loot` kořist a inventář, M5; `skills` dovednosti v boji, M7)                                                                                                                                                                                                                       |
| `pnpm db:generate` / `pnpm db:migrate`      | Drizzle migrace (`apps/server/drizzle`, commitují se)                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `pnpm map:generate`                         | deterministický generátor mapy zóny → `content/maps/` (commituje se, CI hlídá shodu)                                                                                                                                                                                                                                                                                                                                                                                        |
| `pnpm assets:build`                         | jen lokálně (potřebuje `assets/vendor/`): recepty → `apps/client/public/game/`, `content/assets.yaml`, `content/licenses/`, `CREDITS.md` (M4.3)                                                                                                                                                                                                                                                                                                                             |
| `pnpm assets:check` / `pnpm assets:credits` | shoda doručených souborů s manifestem (SHA-256, rozpočty, důkazy, titulky; CI, bez vendor) / jen přegenerovat `apps/client/public/CREDITS.md`                                                                                                                                                                                                                                                                                                                               |
| `pnpm e2e`                                  | E2E: `-- m1` (výchozí), `m2`–`m4`, `verify` (M4.1), `reset`, `report` (P1), `play`, `look`, `nav` (M4.5), `steer` (M4.6), `chat` (M4.7), `rest` (M4.8), `loot` (M5), `skills` (M7), `events` (M5.1), `maintenance` (P1.2, odpojí všechny, proto běží poslední), `game` (verify + reset + report + m1–m4 + play + look + nav + steer + chat + rest + loot + skills + events + maintenance), `shell`, `assets`/`manifest` (M4.3.1), `all` (+ nginx, assety, manifest a shell) |
| `pnpm --filter @ronnage/server reports`     | hlášení chyb z DB (P1): `list [--status new\|seen\|resolved\|all] [--limit N] [--json]`, `show <ref>`, `mark <ref> <stav>`, `stats`, `purge [--days N]`; produkce `docker compose exec server node dist/reports.js …`                                                                                                                                                                                                                                                       |
| `pnpm --filter @ronnage/server moderation`  | moderace z DB (M4.7): `reports list\|show\|resolve`, `mute`, `unmute`, `ban`, `unban`, `role`, `sanctions`, `audit` (`--json`, `--operator`); produkce `docker compose exec server node dist/moderation.js …`                                                                                                                                                                                                                                                               |
| `pnpm --filter @ronnage/server inventory`   | inventář z DB jen pro čtení (M5): `show <postava>`, `ledger <postava> [--limit N] [--json]`, `verify [<postava>]` (1 = nesoulad); produkce `docker compose exec server node dist/inventory.js …`                                                                                                                                                                                                                                                                            |
| `pnpm --filter @ronnage/server maintenance` | ohlášená údržba (P1.2): `announce --in 10m [--reason update\|fix\|database\|hardware]`, `cancel`, `status`, `history [--limit N]` (`--json`, `--operator`); produkce `docker compose exec server node dist/maintenance.js …`                                                                                                                                                                                                                                                |
| `pnpm --filter @ronnage/server events`      | události (M5.1): `status`, `start <eventId> [--wait S]`, `stop`, `xp <násobek\|off>`, `history [--limit N]` (`--json`, `--operator`); fronta `event_request`, server ji čte každých `EVENTS_POLL_INTERVAL_S`; produkce `docker compose exec server node dist/events.js …`                                                                                                                                                                                                   |
| `pnpm --filter @ronnage/server telemetry`   | teplotní mapa (P1.2): `heat [--zone id] [--since 7d] [--until ISO] [--format grid\|csv\|json] [--top N]`, `stats [--json]`, `purge [--days N]`; produkce `docker compose exec server node dist/telemetry.js …`                                                                                                                                                                                                                                                              |
| `pnpm loadtest`                             | boti přes veřejný vstup (`-- --bots 50 --duration 180 --assert-aoi [--attack] [--run 0.5] [--steer 1 [--lag 150]] [--chat 4] [--loot] [--attack --skills 0.5]`, `tools/loadtest/README.md`)                                                                                                                                                                                                                                                                                 |

Docker: `docker compose up -d --build` (dev, klient na http://127.0.0.1:8080, mail sink na
http://127.0.0.1:8025),
`--profile observability` přidá Prometheus, Grafanu (127.0.0.1:3000) a Loki, `--profile backup`
(nebo `COMPOSE_PROFILES=backup`) službu záloh `backup` (P1). `docker compose down`
bez `-v` (data v pojmenovaných volumes zůstávají).

DB testy (`describe.skipIf(!DATABASE_URL)`):
`DATABASE_URL=postgres://ronnage:ronnage@localhost:5432/ronnage pnpm --filter @ronnage/server test`
proti `docker compose up -d postgres`; v CI je spouští job `db-tests`.

## Integrační konstanty

- Room `zone`. Join options `{ protocolVersion, accessToken, characterId, resume? }` (protokol v9
  od nočního vydání M4.8 + P1.2 + M5 + M7, jedno zvýšení z produkční v7; vývojová v8 z M4.8 se
  nevydala), v7 od společného vydání M4.6 + M4.7, v6 od M4.5, v5 od M4.3; join options se
  nezměnily).
  `onAuth` odmítá přes `ServerError(code, i18nKey)`: nesoulad verze 4001, chybné options 4002,
  zóna zavřená pro údržbu 4010 (P1.2, hned po options), neplatný token 4004, ban 4008 (M4.7, moderační profil hned po tokenu), neověřený e-mail 4007
  (M4.1), cizí nebo neexistující postava 4005, chyba DB 4500.
- Po joinu server pošle `welcome` (s `zone` a `playerSpeedMps`) a `self` `{entityId}` (vlastní
  hráč ve `state.players`).
- Pohyb (M2, ADR 0007 a 0008): klient posílá `move_to {x, z, seq?}` (10/s) a `stop {seq?}` (5/s), server
  plánuje cestu (A\* na mřížce 0,5 m z mapy zóny) a vlastníkovi pošle `path {seq, tick, speed,
points}` nebo `move_rejected {seq, reason, i18nKey}` (`invalid`, `out_of_bounds`, `blocked`,
  `too_far`, `unreachable`, `busy`, od M4.2 `detour`). Chyby pohybu nejdou přes zprávu `error`.
  Hledání cesty je omezené délkou cesty a férovým rozpočtem (kredit uzlů na postavu + pojistka
  zóny na tick, ADR 0008); `unreachable` = cesta neexistuje, `busy` = zkus za chvíli.
- Částečné cesty (M4.2, ADR 0012): `too_far` = jen vzdušná čára nad `max_target_distance_m`
  (80 m). Hráčův `move_to` hledá cesty do `balance.movement.max_detour_path_length_m` (200 m):
  nejkratší cesta do `max_path_length_m` (160 m) normálně, 160–200 m se zkrátí na prvních 160 m
  a `path` nese `partial: true` (aditivně, **protokol zůstává v4**), delší (nebo strop
  `max_search_nodes` 160 000) = `move_rejected detour` (`error.move_detour`). Boj a AI plánují bez
  `allowPartial`, jejich dlouhé cesty jsou `detour`. Klient po kliknutí jen ukáže značku a postavou
  hýbe až po serverové `path` (žádná předpověď po přímce), u částečné cesty ukáže
  `ui.world.partial_path`. Kamera se otáčí dokola (360°, yaw bez omezení)
  a naklání v rozmezí 20–89° (`↑`/`↓` nebo tažení pravým nahoru a dolů, `CameraRig.tilt`).
- Boj (M3, ADR 0009, `docs/milestones/M3.md`): C→S `target {entityId | null}` (10/s),
  `attack {entityId, seq?}` (5/s, `seq` ze stejného čítače jako `move_to`), `respawn {}` (1/s).
  S→C (jen vlastník, není-li uvedeno jinak): `combat_events {tick, events: {src, dst, dmg, crit,
miss, killed}[]}` (jedna zpráva za tick všem klientům, jejichž AOI obsahuje `src` nebo `dst`),
  `vitals {hp, maxHp, mp, maxMp}` (po spawnu a při každé změně), `auto_attack {target | null,
reason?}`, `combat_rejected {action, reason, i18nKey}` (`invalid`, `not_found`, `out_of_range`,
  `not_attackable`, `target_dead`, `dead`, `not_dead`), `died {killerId, killerNameKey?,
killerName?}`; `move_rejected` má nový důvod `immobile` (pohyb mrtvého). Auto-útok dojde na dosah
  (`attack_range` + 0,5 m) přes `planMove` a seká každých `1 / atk_speed` s; ruší ho `move_to`,
  `stop`, smrt cíle nebo útočníka. Mrtvý hráč (`dead`, hp 0) se nehne, dokud nepošle `respawn` →
  spawn zóny s plnými HP/MP. HP/MP se ukládají při odchodu a autosave; kdo odejde mrtvý, vrátí
  se živý na spawnu s plnými HP. Moby se nikdy neukládají.
- Moby: `ZoneRoom.onCreate` zařadí systémový příkaz `spawn.populate {zoneId}` (actor null), sim
  pak sám řeší respawn (`respawn_s` z obsahu, mrtvola `balance.spawn.corpse_s`) a AI. Stav:
  `state.mobs` (Schema `.view()`, klíč `mobKey(id)` = id entity, stejné AOI jako hráči) s
  `MobState {id, templateId, nameKey, level, model, color, scale, x, z, heading, moving, hpPct,
dead}`; `PlayerState` má navíc `level`, `hpPct` (0–100, ostatní vidí jen procenta), `dead`.
- Zkušenosti a úrovně (M4, ADR 0010, `docs/milestones/M4.md`): sim modul `progression`
  (komponenty `Level`, `Experience {xp, sp}`, `StatSheet`; API `grantXp`, `progressOf`,
  `statSheetOf`; události `progression.xp_gained`, `progression.leveled_up`). XP dostane ten, kdo
  moba dorazil (`spawn.mob_killed`), podle `killReward` s modifikátorem rozdílu úrovní; level-up
  (i o více úrovní, strop `balance.xp_curve.max_level` 20) přepočte vlastnosti přes
  `derivePlayerStats` a `vitals.applyStats(…, refill)` a doplní HP/MP. Postih XP za smrt je 0.
  S→C (jen vlastník, nové zprávy, **protokol zůstává v4**): `progress {level, xp, xpToNext, sp}`
  (`xp` uvnitř úrovně, na stropu `xpToNext` 0), `stats {level, attributes {str, dex, con, int,
wis, will}, maxHp, maxMp, patk, pdef, matk, mdef, atkSpeed, critChance, attackRange}` (obojí po
  spawnu a při změně), `xp_gain {xp, sp, source}`, `level_up {level}`. `PlayerState.level` se
  promítá ze simulace, takže level-up vidí i ostatní. Úroveň, XP a SP se ukládají s HP při
  odchodu a autosave (`CharacterStateUpdate.level/xp/sp`, sloupce existují od M1, **žádná
  migrace**); `GET /api/characters` vrací uloženou úroveň. Klient: lišta XP dole, panel postavy
  na `C`. `CombatStats.critChance` mají jen hráči (moby berou `balance.combat.crit_chance`).
- AOI: `state.players` (Schema `.view()`, `StateView` na klienta) obsahuje jen hráče ve 3 × 3
  buňkách po 32 m kolem vlastní postavy (vždy i ji), `playerCount` počítá všechny v zóně.
  `x`/`z` jsou kvantované (16 bitů na 0–1024 m), `heading` 16bitový úhel, `moving` při chůzi. Duplicitní přihlášení stejné postavy: starší spojení dostane `error` 4006
  a zavře se, nové převezme entitu (ADR 0006).
- Kódy z `ERROR_CODES` se kryjí s close kódy Colyseus (4001 = SERVER_SHUTDOWN). Platí jen
  v odmítnutém joinu nebo ve zprávě `error` `{code, i18nKey}`; po joinu nikdy `client.leave(<kód>)`,
  nejdřív pošli `error`, pak zavři spojení (viz `docs/CONTRACTS.md`). Takto i M4.7 ban (4008)
  a kick (4009) a P1.2 údržba (4010, pro klienta přechodná: obrazovka údržby a nové pokusy).
- Veřejný vstup je jen kontejner `client` (nginx :8080): `/ws/` → `server:2567` (bez prefixu,
  websockety), `/api/` → `server:2567/api/` (cesta zůstává), `/health` → server; `/ws/api/` vrací 404.
  `/ws/matchmake/` má v nginx `limit_req` (2 r/s, burst 20). Matchmaking vystavuje jen
  `joinOrCreate` a `reconnect`; zónová room je singleton (ADR 0006 §7). Automatický rejoin klienta
  posílá `resume: true` a nesmí převzít postavu, kterou hraje jiné připojené spojení (4006).
  Klient se připojuje na `` `${location.origin}/ws` `` a volá `` `${location.origin}/api/…` ``.
- HTTP API (`API_ROUTES` v `@ronnage/protocol`): `POST /api/auth/{register,login,refresh,logout}`,
  `GET /api/meta`, `GET|POST /api/characters`; od M4.1 `GET /api/auth/me` (Bearer),
  `POST /api/auth/verify-email {token}` (bez přihlášení, limit na IP) a
  `POST /api/auth/resend-verification` (Bearer, 204 nebo 429 `{retryAfterS}`). Access token (JWT, 15 min) jen v paměti klienta,
  refresh token v cookie `ronnage_rt` (httpOnly, SameSite=Strict, rotace + detekce reuse).
  Refresh a logout vyžadují hlavičku `x-ronnage-csrf: 1` (ADR 0005).
- `GET /health` → `{status, version, db}`, při výpadku DB 503. `/metrics` jen na interním
  listeneru `METRICS_PORT` 9464 (v compose jen v síti `ronnage_obs`), nikdy přes veřejný vstup.
- Server tiká 10 Hz (`TICK_RATE_HZ`). Konfigurace z env validovaná Zodem v `apps/server/src/config.ts`.
  `JWT_SECRET` (min. 32 znaků) je při `NODE_ENV=production` povinný; kontejner serveru běží vždy
  v produkčním režimu, takže ho compose předává (dev override má veřejnou vývojovou hodnotu,
  `docker-compose.prod.yml` ho vyžaduje v `.env`). Další M1 proměnné: `ACCESS_TOKEN_TTL_S`,
  `REFRESH_TOKEN_TTL_S`, `REFRESH_REUSE_GRACE_S`, `COOKIE_SECURE`, `RECONNECT_WINDOW_S`,
  `AUTOSAVE_INTERVAL_S` (výchozí hodnoty v `.env.example` a `docs/CONTRACTS.md`). M2 přidává
  `HTTP_RATE_LIMIT_SCALE` (násobič limitů HTTP API, výchozí 1, dev compose 20 kvůli E2E a botům,
  v produkci vždy 1).
- Mapa zóny: `content/maps/<jméno>.tmj` (id `map.<jméno>`, generuje `pnpm map:generate`, úpravy
  v Tiled podle `docs/maps.md`), content-build ji kompiluje do `ContentBundle.maps` (bundle v2).
  Klient dostává scénu (bez navigační mřížky) z Vite virtuálního modulu při buildu.
- Content bundle formátu 3 (M3) přidal: mob `appearance {model, color, scale}`,
  `stats.attack_range`, `ai`, `respawn_s`; třída `combat {patk, pdef, atk_speed, attack_range}`;
  spawny zóny `{mob, count, area}` (obdélník `mob_area` z mapy) nebo `{mob, count, center,
radius}`; `balance.combat/regen/spawn/ai`. Vzorec poškození `resolveAttack` v
  `packages/shared/src/formulas.ts`.
- Content bundle má od M4 `CONTENT_FORMAT_VERSION` 4: třída `attributes` (vlastní neutrální
  názvy Síla, Obratnost, Odolnost, Intelekt, Moudrost, Vůle), `combat {patk, pdef, matk, mdef,
atk_speed, attack_range}`, `growth {patk, pdef, matk, mdef}`; `balance.xp_curve`,
  `balance.progression {xp_to_next (max_level − 1 hodnot, round(100·L^2.4), content-build hlídá
délku a růst), level_diff_xp, death_xp_penalty_pct}`, `balance.stats` (faktory atributů).
  Vzorce `clampLevel`, `xpRequired`, `levelDiffXpFactor`, `killReward`, `addXp`,
  `derivePlayerStats` v `packages/shared/src/formulas.ts`.

- Content bundle má od M4.2 `CONTENT_FORMAT_VERSION` 5: povrch `ford` (průchozí brod, content-build
  hlásí `ford cell blocked`), prop `signpost` s povinným `label_key` (Tiled string vlastnost, klíč
  musí existovat v každém katalogu, jinde zakázaný), model moba `critter`,
  `balance.movement.max_detour_path_length_m`. Začátečnická oblast `honey_meadow` (x 64–102,
  z 62–90, asi 20 s chůze od spawnu přes bránu) s pasivními moby úrovně 1 `mob.field_longear` ×7
  a `mob.moss_beetle` ×5; vlci v `hollow_meadow` 4 místo 6, aggro 5 m. Mapa: brod
  `rect(111, 92, 117, 98)`, cesta brána → louka → brod → Kotlina, ukazatele S1–S4
  (`docs/maps.md`). content:check odmítá rodově zabarvené texty (`findGenderedWording`, M4.2 §8.2).
- Seznam postav po odchodu (M4.2): `GET /api/characters` počká na dokončení ukládání při odchodu
  (`CharacterSaveBarrier`, nejvýš `LEAVE_SAVE_WAIT_MS` 2 s). Odchod v boji (do
  `out_of_combat_s` po zásahu, např. hned po zabití, které dalo level-up) spustí combat-logout
  linger; room pak postavu uloží hned na jeho začátku a seznam čeká na toto uložení. Klient před
  načtením seznamu počká na dokončení odchodu z roomu (`LeaveGate`, nejvýš 2 s), takže hned po
  „Opustit svět“ ukazuje čerstvou úroveň.
- Content bundle má od M4.3 `CONTENT_FORMAT_VERSION` 6: nové povinné části `appearance`
  (`content/appearance.yaml`), `assets` (`content/assets.yaml`, manifest licencí, generuje
  `pnpm assets:build`) a `visuals` (`content/visuals/characters.yaml`: klipy animací, zbraně,
  moby, pravidla animací; `world.yaml`: vrstvy terénu podle povrchu, voda, rekvizity); třída
  `appearance {color, outfit, weapon?, offhand?, attack_anim: melee|cast, defaults}`; prop
  `ruin_tower` (rozpadlá věž na Skalnatém svahu, `docs/maps.md`). content-build hlídá katalog
  (`checkAppearance`: jeden `body` slot první, druhy možností, odkazy na assety a třídy, výchozí
  vzhled tříd, nejdelší zakódovaný vzhled ≤ 400 znaků, ≤ 12 slotů) a manifest a visuals
  (`checkAssetManifest`, `checkVisuals`).
- Vzhled postavy (M4.3, ADR 0015, `docs/milestones/M4.3.md` §5–§6): výběr = mapa `slot → možnost`
  (id z `content/appearance.yaml`; sloty `body`, `skin`, `hair`, `hair_color`, `beard`,
  `outfit_color`). Id možností se nikdy nemažou ani nepřejmenovávají (`deprecated: true`).
  Pravidla v `@ronnage/shared` (`appearanceRulesOf`, `defaultAppearance`, `validateAppearance`,
  `resolveAppearance`, který nikdy nehází), drát v `@ronnage/protocol` (`encodeAppearance(výběr,
pořadí slotů)` → `body=sturdy;skin=fair;…`, `decodeAppearance` nikdy nehází;
  `PROTOCOL_LIMITS.maxAppearanceSlots` 12, `maxAppearanceIdLength` 32, `maxAppearanceLength`
  400). `POST /api/characters {name, classId, appearance?}`: kontrola třída → vzhled → jméno,
  chybějící sloty doplní výchozí vzhled třídy, neznámý slot, neznámá, zastaralá nebo třídě
  nedovolená možnost → 400 `appearance_invalid` (`params.slot`, metrika
  `ronnage_characters_created_total{result="appearance_invalid"}`), víc než 12 párů nebo
  ne-snake_case id → 400 `invalid_request`. Ukládá se úplný výběr do
  `character.appearance jsonb NOT NULL DEFAULT '{}'` (migrace `0003_m4_3_character_appearance`,
  bez dopočítání: starší postavy mají `{}` = výchozí vzhled třídy, ukládání stavu sloupec nepíše).
  `GET /api/characters` vrací vyřešený vzhled, `GET /api/meta` katalog `appearance.slots` (bez
  zastaralých možností a renderovacích dat) a `classes[].appearanceDefaults`.
  `PlayerState.appearance` (string, **protokol v5**) nastaví `ZoneRoom.onPlayerEntered` na
  `encodeAppearance(resolveAppearance(record.appearance), pořadí slotů)` a už ho nemění; simulace
  o vzhledu neví. Vzhled je v M4.3 po založení neměnný.
- Assety v klientovi (M4.3, ADR 0014): GLB (KHR_mesh_quantization, WebP textury, bez Draco
  a meshopt, CSP se nemění) a WebP pod `apps/client/public/game/`, URL
  `<BASE_URL><soubor>?v=<prvních 8 znaků sha256>` (`render/assets/catalog.ts`, Vite define
  `__RENDER_CATALOG__` z bundlu), nginx `/game/` s `Cache-Control: public, max-age=31536000,
immutable`, `model/gltf-binary` a gzip; titulky `/CREDITS.md` (dál se doručuje, od M4.8.1 na
  něj panel „O hře“ neodkazuje: ukazuje příběh, autory a jen větu `ui.credits.intro`). Rozpočet: vše
  ≤ 40 MB, první vstup (skupiny `lobby` + `world`) ≤ 5 MB, moby líně (`lazy`). Kvalita `low` =
  vzhled před M4.3 (procedurální postavy a rekvizity, plochý terén; od M4.3.1 navíc tónové
  mapování a kopule oblohy, bez průhledných střech), `medium`/`high` modely,
  textury, LOD animací (`settings/quality.ts`). Scratch pro rozbalení archivů
  `RONNAGE_ASSET_SCRATCH` (mimo repo). GLB moby: vlk, pavouk (`spider`), krysa (`critter`), od M4.3.1 kanec a brouk (i kamenný krunýř) podle
  `content/visuals/characters.yaml` `creatures`; ostatní procedurální. Debug statistiky kreslení
  `globalThis.__ronnageRender` jen s `?debug=render` (nebo ve Vite dev).
- Druhý průchod grafikou (M4.3.1, ADR 0017, `docs/milestones/M4.3.1.md`): světla, tónové mapování,
  obloha, barva mlhy, detail terénu a vody a travní porost jsou v nepovinném
  `content/visuals/environment.yaml` (bez něj vzhled M4.3), přepínače v `RenderQuality`
  (`skyDome`, `shadowSoftness`, `terrainDetail`, `waterDetail`, `groundCover*`, `treeLodDistanceM`,
  `roofFade`). Skupina assetů `detail` (vylepšení po `world`, mimo rozpočet prvního vstupu).
  Položka manifestu `planned: true` je zástupce bez souboru (klient ji nevidí, `assets:check`
  na ní selže, jen `--allow-planned` ji dovolí s varováním); hotový milník žádnou nemá. E2E `assets` = jen doručení assetů přes nginx, `manifest` = každý
  soubor z `content/assets.yaml` se doručí beze změny (velikost + sha256) a rozpočty platí.
  Stíny: three r187 nemá `PCFSoftShadowMap`, `soft` = PCF s poloměrem z YAML.
- Ověření e-mailu (M4.1, ADR 0011, `docs/milestones/M4.1.md`): účet vzniká neověřený
  (`account.email_verified_at` null, i dřívější účty). Neověřený účet se přihlásí
  (`account.emailVerified` v login/refresh/me), ale `GET|POST /api/characters` vrací 403
  `email_not_verified` a join 4007; stav čte `EmailVerificationGate` z DB. Token: 32 B
  base64url (43 znaků), v tabulce `email_verification_token` jen SHA-256, 24 h, jednorázový,
  nový odkaz zneplatní starší. Odkaz `${PUBLIC_BASE_URL}/verify-email#token=…` (token ve
  fragmentu, takže se nedostane do access logu nginx ani proxy) otevře SPA, ta token pošle POSTem
  (nikdy ověření GETem). Odesílání (registrace, přihlášení nebo refresh bez platného tokenu,
  resend) sdílí limity na účet `EMAIL_RESEND_COOLDOWN_S`/`EMAIL_RESEND_MAX_PER_DAY`
  (nenásobí je `HTTP_RATE_LIMIT_SCALE`). `GET /api/meta` má `emailVerification {required,
resendCooldownS, linkTtlS}`.
- Pošta: nodemailer, SMTP jen z env (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`,
  `SMTP_FROM`, `SMTP_FROM_NAME`, `SMTP_USE_TLS` (výchozí true: STARTTLS, port 465 implicitní TLS),
  `SMTP_VALIDATE_CERTS` (výchozí true); staré `SMTP_SECURITY`/`SMTP_VERIFY_CERT` = chyba při startu) +
  `PUBLIC_BASE_URL`, `EMAIL_VERIFICATION_REQUIRED`, `EMAIL_VERIFICATION_TTL_S`. Produkce se
  zapnutým ověřením bez `SMTP_HOST`/`SMTP_FROM`/`PUBLIC_BASE_URL` nenastartuje. Token, odkaz ani
  `SMTP_PASSWORD` se nelogují (odkaz jen v log režimu mimo produkci). Server jde ven jen sítí
  `ronnage_egress` (ne interní, jen server). Vývoj: dev-only služba `mailsink`
  (`tools/mail-sink`, SMTP 127.0.0.1:2525, HTTP 127.0.0.1:8025, síť `ronnage_dev_mail`); E2E
  a boti z ní čtou odkazy (`RONNAGE_E2E_MAIL_SINK_URL`, `--mail-sink-url`) a ověřují skutečným
  API. Žádná zadní vrátka pro ověření účtu.
- Obnova hesla (P1, ADR 0018, `docs/milestones/P1.md` §3): `POST /api/auth/password-reset/request
{email}` (bez přihlášení a CSRF) odpoví **vždy 204** ještě před prací (žádné prozrazení účtu,
  neplatná i neznámá adresa = 204 bez e-mailu, zabanovaný účet nic nedostane), limit na IP
  10/600 s (`429`), tiché limity na účet `PASSWORD_RESET_COOLDOWN_S`/`PASSWORD_RESET_MAX_PER_DAY`
  (nenásobí je `HTTP_RATE_LIMIT_SCALE`). Odkaz `${PUBLIC_BASE_URL}/reset-password#token=…`
  (`passwordResetLink`, token 32 B base64url, 43 znaků, v tabulce `password_reset_token` jen
  SHA-256, `PASSWORD_RESET_TTL_S` 1 h, jednorázový, nový odkaz zneplatní starší, e-mail
  `reset_password`). `POST /api/auth/password-reset/confirm {token, password}` (limit na IP
  20/600 s): `204`, `400 reset_token_invalid` (špatný formát, neznámý, použitý, nahrazený),
  `410 reset_token_expired`, `400 password_too_short|long {min|max}` (`checkPassword`, pravidla
  registrace). Úspěch v jedné transakci: argon2id hash, `email_verified_at ??= now` (odkaz
  dokazuje vlastnictví adresy), zneplatní všechny refresh sessions účtu a zvýší
  `account.credentials_epoch` (už vydaný access token platí do vypršení, otevřené spojení se
  zónou se neukončí), smaže nepoužité tokeny obnovy i ověření, vynuluje čítač chybných
  přihlášení. Relace nese epochu přečtenou při přihlášení před ověřením hesla (rotace ji
  kopíruje); refresh s jinou epochou než účet rodinu zneplatní (`401 session_expired`), takže
  přihlášení ani rotace souběžná s obnovou ji nepřežije (migrace `0005_p1_credentials_epoch`).
  V produkci je `PUBLIC_BASE_URL` povinné i bez ověření e-mailu, kdykoli je nastavené `SMTP_HOST`.
  GET na obě routy = 404. `GET /api/meta` má `passwordReset {enabled, linkTtlS,
resendCooldownS}` (`enabled` = server umí posílat e-maily). **Protokol zůstává v5**, HTTP je
  jen rozšířené.
- Hlášení chyb (P1, ADR 0019, `docs/milestones/P1.md` §4): `POST /api/bug-report` (Bearer, bez
  brány ověření e-mailu, limit 5/h na účet, vlastní JSON limit 32 kB) s `BugReportRequestSchema`
  (`packages/protocol/src/bug-report.ts`: popis 10–2000 znaků, kategorie z
  `BUG_REPORT_CATEGORIES`, kontext `{clientVersion, characterId, zoneId, position, viewport?,
errors[≤20]}`) → `201 {id}` (hráč vidí prvních 8 znaků). Server přidá účet, verzi serveru
  a User-Agent, cizí `characterId` zahodí, texty prožene `redactDiagnosticText` (e-maily →
  `[email]`, tokeny → `[token]`, řídicí znaky C0 a U+0000 pryč, osamocené surrogaty → U+FFFD;
  verzi, zónu a User-Agent sanitizuje taky), IP ani e-mail neukládá. `atMs` chyby ≤ rok 2100;
  klient zahazuje nejstarší chyby, dokud tělo nevejde do 31 kB (`fitBugReportToBodyLimit`). Tabulka `bug_report` (stav
  `new|seen|resolved`, `version`), úklid serveru (`housekeeping.ts`, každých
  `HOUSEKEEPING_INTERVAL_S`) maže hlášení starší než `BUG_REPORT_RETENTION_DAYS` (90) a prošlé
  tokeny obnovy. Čtení: CLI `reports` (`dist/reports.js`, jen `DATABASE_URL`) nebo SQL z README.
  Migrace `0004_p1_password_reset_bug_report` (obě tabulky).
- Zálohy (P1, ADR 0020, `ops/backup/README.md`): služba `backup` v `docker-compose.yml`, profil
  `backup` (bez profilu se nespustí), image `postgres:19-alpine`, uid 70, read-only, jen síť
  `ronnage_db`, skripty `./ops/backup` jen pro čtení. `backup.sh`: `pg_dump -Fc` každých
  `BACKUP_INTERVAL_S` (6 h, první po `BACKUP_START_DELAY_S`) do `ronnage-<UTC>.dump` (+ `.sha256`,
  `last-success`), rotace `BACKUP_KEEP` (28), `BACKUP_ONCE=1` jedna záloha; s argumenty je spustí
  místo smyčky (`docker compose --profile backup run --rm backup <příkaz>`). Úložiště volume
  `ronnage_backup_data` nebo `BACKUP_DIR` (adresář hostitele, `chown 70:70`). `restore-test.sh`
  obnoví nejnovější zálohu do dočasné DB a porovná počty (`RESTORE_TEST_COMPARE=present|exact`).
  Obnova jen přes `restore.sh --confirm <dump>` (server zastavený): nová DB, pak výměna, stará
  zůstane jako `ronnage_before_restore_<čas>`; nikdy `pg_restore --clean` do živé DB. V CI job
  `backup-restore` (+ `restore-drill.sh` s novějším živým schématem). Bez šifrování a kopie mimo stroj (úloha hostitele).
- Klientská skořápka (M4.4, ADR 0013, `docs/milestones/M4.4.md`, `docs/modules/client-shell.md`):
  **jen klient**, protokol (tehdy v4), HTTP, DB ani sim se nemění. Obrazovky `title` → `auth` →
  `verify` | lobby (`characters`) → `world`; úvodní obrazovka je výchozí po startu (ověřovací
  odkaz z M4.1 má přednost). Nastavení v `localStorage` pod klíčem `ronnage.settings.v1`
  (`ClientSettingsSchema` v `apps/client/src/settings/settings-schema.ts`, pole `version` 1, od M4.5 2):
  při načtení se platné hodnoty ručně zachrání, zbytek dostane výchozí, novější verze se
  ignoruje a výsledek se validuje Zodem (stejně jako každé `set()`); změny se ukládají a projeví hned (`SettingsStore.subscribe`). Kvalita
  grafiky `low|medium|high` (`settings/quality.ts`) mění za běhu pixel ratio, stíny, mlhu
  a dohled, antialias až po obnovení stránky. Zvuk jen přes rozhraní `GameAudio`
  (`apps/client/src/audio/types.ts`; Web Audio, sběrnice master → music/sfx/ui/ambient,
  `AudioContext` až po prvním gestu). Manifest `content/audio.yaml` → nepovinná část bundlu
  `audio` (přidaná bez zvýšení `CONTENT_FORMAT_VERSION`, od M4.2 je 5; server ji ignoruje) → Vite define
  `__AUDIO_MANIFEST__`; soubory pod `apps/client/public/audio/`, chybějící klient tiše přeskočí.
  Sloty ilustrací a loga `apps/client/public/art/{title.webp,lobby.webp,logo-wordmark.svg}`
  (jediné místo: `apps/client/src/ui/art.ts`), bez nich CSS pozadí a textové logo; URL vždy
  z `import.meta.env.BASE_URL`. Pořadí `Esc` (jeden posluchač v capture fázi,
  `input/escape-key.ts`, čistá funkce `ui/escape.ts`): zavřít horní překryv → zavřít herní
  nabídku → (M7) zavřít knihu dovedností (`K`) → zavřít panel postavy → zrušit cíl → otevřít
  nabídku; otevřená nabídka blokuje vstup světa, hra běží dál. Lobby má
  vlastní `WebGLRenderer` náhledu (`render/character-preview.ts`, uvolní se při odchodu), hlavní
  renderer se mimo svět pozastaví. Nové texty jen v blocích `ui.title|lobby|menu|settings|controls|about`
  (povinné klíče v `tools/content-build/src/shell-i18n-keys.ts`). V textovém poli platí z pořadí
  `Esc` jen zavření překryvu a návrat z přihlášení na úvodní obrazovku, herní akce ne; během
  rozpracovaného přihlášení nebo registrace přihlášení opustit nejde (Zpět vypnuté, `Esc` nic). Klikací
  zvuk rozhraní jde jedním delegovaným posluchačem v HUD; prvek s `data-ui-sound="off"` ho nemá.
- Orientace, ovládání a běh (M4.5, ADR 0016, `docs/milestones/M4.5.md`, **protokol v6**, obsah
  formátu 7, DB beze změny): C→S `set_run {run}` (4/s) a nepovinné `move_to.run` (server
  zařadí `locomotion.set_run` a pak `movement.move_to` ve stejném ticku; bez pole zůstává
  dosavadní záměr). S→C (jen vlastník) `run_state {run, locked}` po spawnu, převzetí,
  obnovení spojení a při každé změně (diff po kroku, `Binding.runSent`) a `path` s
  `retimed: true` (přepnutí chůze/běhu za chůze přečasuje stejnou cestu: stejné `seq`, body od
  aktuální pozice, nová `speed`, žádné nové A\*, auto-útok neruší). Rychlost běhu =
  `player_speed_mps × balance.movement.run_factor` (5 × 1,8 = 9 m/s od M4.8.1, dříve 1,4 =
  7 m/s; testovací balance serveru a sim drží 1,4); každý úder (i minutí)
  a zásah, rozdaný i schytaný, zamkne běh na `run_combat_lockout_s` (4 s), respawn zámek
  zruší. Sim modul `locomotion` (komponenta `Run`, příkaz `locomotion.set_run`, systém
  `locomotion.unlock`, událost `locomotion.run_changed`, dotaz `runStateOf`) mění jen násobič
  rychlosti `movement` (`SpeedFactor`, `setSpeedFactor`, událost `movement.retimed`; cesty
  s explicitní rychlostí mají `fixedSpeed` a nepřečasují se). Záměr běhu se neukládá, klient
  ho pošle po každém `self`. `MobState` má navíc `aggressive` (statické) a `targetId` (cíl
  auto-útoku moba, 0 = nikdo). Metriky `ronnage_path_retimes_total`,
  `ronnage_run_lockouts_total`. Obsah: `balance.ui.con_bands` (pásma obtížnosti podle
  rozdílu úrovní, `conBand` v `@ronnage/shared`), `areas` zón (`id`, `name_key`
  `area.<zóna>.<id>`, `kind town|wild|landmark`, `level_range` mimo town, `rect`; první
  shoda vyhrává, `areaAt`; content-build hlídá průchozí buňku v každé oblasti a spawn v první
  town oblasti), nepovinné `visuals…rules.run_clip_speed_mps`. Klient dostane oblasti
  a pásma z Vite define `__WORLD_GUIDE__` (`worldGuideOf`); nastavení `version` 2 pod stejným
  klíčem `ronnage.settings.v1` (`controls` s přemapovanými klávesami a „vždy běžet“,
  `interface`); špendlík a prozkoumaná místa mapy jen v prohlížeči
  (`ronnage.mappin.v1.*`, `ronnage.mapfog.v1.*`). Minimapa a mapa kreslí tečky jen ze
  `state.players`/`state.mobs` (AOI), klik do nich = běžné `move_to`. Ping přes Colyseus
  `room.ping`. Texty v blocích `ui.nav|run|target|hud|keybind|interface` (povinné klíče
  v `tools/content-build/src/nav-i18n-keys.ts`). E2E `pnpm e2e -- nav`, boti `--run <podíl>`.
- Pohyb klávesami WASD (M4.6, ADR 0022, `docs/milestones/M4.6.md`, **protokol v7** jeden bump
  společně s M4.7, obsah formátu 8, DB beze změny): C→S `steer {angle: u16 | null, seq, run?}`
  (20/s, `packages/protocol/src/steer.ts`; úhel ve stejné konvenci jako `heading`, 0 = +Z,
  16384 = +X; `null` = klávesy puštěné; `seq` sdílí čítač s `move_to`/`stop`/`attack`). Nový `seq`
  = nový záměr, stejný `seq` = heartbeat (klient ho opakuje každých `STEER_HEARTBEAT_MS` 200 ms,
  změny slučuje na ≤ 15/s); server záměr bez heartbeatu ukončí po
  `balance.movement.steer_timeout_s` (0,6 s) a ukončený záměr heartbeat neoživí. `run` = server
  nejdřív zařadí `locomotion.set_run`. S→C (jen vlastník) `steer_ack {seq, steps, tick, x, z,
active, ended?}` (`ended` `released|expired|immobile|superseded`) po prvním kroku nového záměru,
  každé 2 ticky (`STEER_ACK_INTERVAL_TICKS`) a při konci; odmítnutí přes `move_rejected`
  (`immobile`, `invalid`). `welcome.runFactor` (= `run_factor`). Sim `movement`: příkaz
  a systém `movement.steer` (fáze update, pořadí 1, bez A\* a bez kreditu hledání), komponenta
  `Steer`, události `movement.steer_started` (metrika), `movement.steer_intent` (každý nový
  záměr, combat zruší auto-útok) / `movement.steer_ended`; start vlastního útoku řízení ukončí
  (útok a řízení se vylučují), převzetí postavy a obnovení spojení zařadí důvěryhodný
  `movement.steer_reset` (zapomene uložené `seq`, nová stránka počítá od nuly),
  důvod zastavení `steered`, dotazy `steerStateOf`, `steerVelocityOf` (pronásledování míří
  před řízený cíl); nová cesta (`move_to`, přiblížení k útoku) i `stop` řízení ukončí
  (`superseded`), smrt `immobile`. Krok `stepWithCollision` ve `@ronnage/shared/steering.ts`
  je celočíselný (pozice v 1/1024 m, směr z tabulky bez `Math.sin`, podkroky po půl buňce,
  skluz po stěnách), stejný na serveru i v klientovi; `SteerPredictor` (`steer-predictor.ts`)
  dělá predikci, převinutí a přehrání, skok nad `STEER_SNAP_M` 3 m. Klient dostane kolizní
  mřížku z Vite virtuálního modulu `virtual:ronnage-zone-collision` (RLE, ~13 kB), klávesy
  `move_forward/back/left/right` = W/S/A/D, `stop` = X (dříve S), ←/→ druhé klávesy kamery;
  `Enter`/`NumpadEnter` jsou v `RESERVED_CODES` (otevírají chat M4.7, nejdou přiřadit) a když
  fokus dostane textové pole (`focusin` → `WorldKeyRouter.textFocus()`), klient zapomene držené
  klávesy, takže WASD držené při otevření chatu řízení hned ukončí;
  nastavení `version` 3 pod `ronnage.settings.v1` (`camera.autoFollow`, migrace kláves z v2),
  vývojový přepínač `?lag=<ms>` jen pod Vite dev. Metriky `ronnage_steer_started_total`,
  `ronnage_steer_ended_total{reason}`, `ronnage_steer_acks_total`. Texty v blocích `ui.steer`
  a `ui.tutorial` před bloky M4.7 a `ui.credits` (povinné klíče v
  `tools/content-build/src/steer-i18n-keys.ts`). `sim:run -- --scenario steer` (invariant
  `steer_state_valid`, měření odchylky p95 < `--max-desync-m` 0,5 m při 75 ms + 0–20 ms každým
  směrem), boti `--steer <podíl>`, E2E `pnpm e2e -- steer`.
- Průvodce prvními kroky (M4.6, `docs/modules/client-tutorial.md`): `content/tutorial.yaml` →
  povinná část bundlu `tutorial` (`TutorialSchema`, `version`, `auto_start_max_level` 3, kroky
  s `title_key`, `text_key`, nepovinnými `keys {param: akce klávesy}` a spouštěčem `move|run
{distance_m}`, `target`, `auto_attack`, `open_panel {panel: map|character}`); content-build
  (`checkTutorial`) hlídá, že ICU argumenty textu kroku jsou přesně parametry `keys` v každém
  katalogu. Jen klient (Vite define `__TUTORIAL__`, server ho ignoruje): panel `ui/tutorial/`
  ve slotu HUD `.hud__tutorial` (`WorldHud.mountTutorial`), průběh na postavu v `localStorage`
  `ronnage.tutorial.v1.<characterId>` (`{version, done, dismissed, restarted?}`, jiná `version`
  = začít znovu; klíč `ronnage.tutorial.v1.*` = „znovu všem postavám“), sám se ukáže postavě do
  `auto_start_max_level`, znovu ho spustí Nastavení → Ovládání.
- Chat a moderace (M4.7, ADR 0023 a 0024, `docs/milestones/M4.7.md`, **protokol v7 sdílený
  s M4.6** (jeden bump), formát obsahu se nemění (bump na 8 patří M4.6), **migrace `0006`**):
  chat je tenká serverová služba `apps/server/src/chat/` (čisté jádro s injektovaným časem,
  napojení `rooms/zone-social.ts`), ne sim modul; pravidla textu jsou čisté funkce
  v `packages/shared/src/moderation.ts` (sdílí je klientské maskování). Nové zprávy jsou
  v `packages/protocol/src/chat.ts` a na konci seznamů. C→S `chat {channel: say|zone, text}` |
  `{channel: whisper, to, text}` (4/s, text `normalizePlainText`: NFKC, bez neviditelných znaků
  `\p{Cf}` kromě ZWJ mezi emoji, nejvýš 3 kombinující znaky za sebou; 1–200 kódových bodů bez
  řídicích znaků, zalomení a bidi znaků; filtr kontroluje přesně doručený text; jméno jen písmena), `gm_command` (Zod unie `kick {target, reason?}`, `mute {target, minutes
1–10080, reason?}`, `unmute`, `announce {text}`, `teleport_to`, `summon`; 2/s), `block`/`unblock
{name}` (2/s), `report_player {name, category spam|harassment|hate|cheating|name|other, note?}`
  (1/s). S→C `chat_message {id, channel, fromEntityId?, fromName, toName?, staff?, text, ts}`
  (příjemci + ozvěna odesílateli), `chat_rejected {reason, i18nKey, params?, retryInS?}` (`muted`,
  `rate_limited`, `repeated`, `blocked_word`, `link`, `not_found`, `self`, `you_blocked`,
  `invalid`), `chat_status {role, mutedUntil}` (po `self` a při změně, 0 = trvale), `system_msg
{i18nKey, params?}` (`system.welcome|announce|muted|muted_permanent|unmuted|teleported`),
  `gm_result`, `block_list {entries, max}`, `social_result`. Nové kódy **4008 `banned`**
  (`error.banned`) a **4009 `kicked`** (`error.kicked`): po joinu `error`, pak zavřít, odpojení bez
  bojového setrvání, klient se znovu nepřipojí; spojení čekající na obnovení (výpadek) ban/kick
  ukončí odmítnutím čekání (postava hned zmizí, obnovení selže, `onReconnect` odmítne moderované
  spojení). Poll nepřepíše GM mute/unmute ani roli změněnou během jeho běhu (lokální pořadí změn). Pravidla z `content/moderation.yaml` (nepovinná část
  bundlu `moderation`, jako `audio`): Okolí = AOI ∩ 30 m, limit 1/s burst 3 na účet, Zóna navíc
  0,2/s burst 2, postavy mladší 30 min 0,25/s burst 2 (Zóna 0,05/s), stejný text nejvýš 2× za 30 s
  (klíč bez číslic), běhy znaku nad 5 se zkrátí, `blocked` slova a odkazy se odmítají, `profanity`
  projde a klient ji maskuje (`leet` mapuje i podobná písmena cyrilice a řečtiny); `gm.context_mute_minutes`
  15 = rychlé umlčení v kontextové nabídce; kruhový buffer 500 řádků na zónu jen v paměti (kontext nahlášení:
  ≤ 20 řádků za 15 min, cizí šepoty nikdy), chat se neloguje ani neukládá; ≤ 100 blokací na účet,
  ≤ 5 nahlášení za hodinu. Blokovaný se k blokujícímu nedostane (šepot tiše zahozen, odesílatel
  dostane ozvěnu). Tabulky: `account.role` (`player|gm|admin`), `account_block`,
  `account_sanction` (mute/ban, ban nastaví i `account.banned_until` a zruší relace),
  `player_report`, `gm_audit` (jen přidávání, trigger odmítne UPDATE/DELETE/TRUNCATE, bez FK;
  audit se zapisuje před účinkem, neoprávněný pokus ne). Role a ban se čtou z DB
  (`staffStatusOf`) u každého GM příkazu správce, zabanovaný správce → `forbidden` + 4008 (ban
  z CLI roli nemění); s běžícím pollem dostane spojení s rolí `player` `forbidden` bez dotazu do DB
  (povýšení přijde pollem), varování v logu nejvýš 1× za minutu na účet. Blokování je po účtech,
  ale `already`/`you_blocked` jen pro právě zablokované jméno (jiná postava téhož účtu dostane
  odpověď jako nový blok, při plném seznamu `limit`, šepot jí se tiše zahodí).
  Sankce GM jen na nižší roli. Sim modul `gm` jen se systémovým příkazem `gm.teleport {entity, x,
z}` (událost `gm.teleported`; zastaví cestu i řízení klávesami přes `stopSteering(…,
'superseded')`, ne `resetSteering`). Env `MODERATION_POLL_INTERVAL_S` (15, room znovu čte roli/ban/mute
  připojených účtů, ban z CLI → 4008) a `PLAYER_REPORT_RETENTION_DAYS` (180). CLI `moderation`
  (`reports`, `mute --minutes|--permanent`, `ban --days|--permanent`, `role`, `sanctions`, `audit`; cíl `Jméno`|`email:`|`account:`,
  e-maily nikdy nevypisuje). Klient: panel chatu vlevo dole (Enter/Esc, `/w /r /z /o /help /gm …`;
  Enter je rezervovaný, s textovým fokusem se uvolní držené klávesy WASD), Deník
  jen lokálně, nastavení chatu pod `ronnage.chat.v1`, `__CHAT_FILTER__` (jen `leet`, `profanity`,
  `allow`; odmítaná slova a odkazy do klienta nejdou), `__GM_CONTEXT_MUTE_MINUTES__`; texty v blocích
  `ui.chat|moderation|gm`, `chat.rejected`, `system` před `ui.credits` (klíče
  `tools/content-build/src/chat-i18n-keys.ts`). E2E `pnpm e2e -- chat` (potřebuje CLI:
  `RONNAGE_E2E_MODERATION_CMD`, `RONNAGE_E2E_DATABASE_URL`, `RONNAGE_E2E_MODERATION_POLL_S`), boti
  `--chat <za minutu>` (do 6 žádné odmítnutí).
- Ovládání myší a sezení (M4.8, ADR 0025, `docs/milestones/M4.8.md`, **protokol v9** společně
  s P1.2, M5 a M7, vyvíjený jako v8, která se nevydala; obsah formátu 9, po sloučení s M5 a M7 10; DB beze změny). Myš (jen klient, čistá funkce `input/click-intent.ts`): levé na zem
  = `move_to`, levé na živého moba (každého, i pasivní zvíře) = výběr + `attack` hned (nastavení
  `controls.clickAttack` `instant`) nebo až kliknutím na už vybraného moba (`second_click`), levé
  na mrtvého moba nebo jiného hráče = jen výběr (PvP není), levé na kořist = `pickup` (M5, jen
  drop, který vlastní postava smí sebrat: `WorldView.pick` cizí chráněný drop přeskočí, klik projde
  na zem), pravé bez tažení na postavu, moba či kořist (i na popisek kořisti, `data-loot-id`) =
  `App.interact(entityId)` (vstupní bod interakcí: kořist na zemi sebere přes `pickupAt` (M5,
  server k ní postavu nejdřív dovede), jinak jen výběr a jednou za relaci `ui.mouse.interact_soon`;
  rozhovory NPC v M6), tažení pravým = kamera (i z popisku kořisti); útok pravým
  tlačítkem skončil (`F`, tlačítko „Útok“). Sezení: C→S `sit {sit: boolean}` (2/s,
  `packages/protocol/src/rest.ts`) → sim `rest.sit` 1:1. S→C (jen vlastník) `sit_state {sitting,
regenFactor, reason?}` (`regenFactor` = `balance.regen.sit_factor` v každé zprávě; `reason`
  `command|action|attacked|died` jen při změně, bez něj po spawnu, převzetí a obnovení spojení;
  diff po kroku přes `Binding.sitSent` jako `run_state`, sednout a vstát v jednom ticku = nic)
  a `sit_rejected {reason, i18nKey}` (`invalid` → `error.invalid_message`, `dead` →
  `error.sit_dead`, `in_combat` → `error.sit_in_combat`; vstát jde vždy). `PlayerState.sitting`
  (ostatní vidí sedící postavu, nikdy spolu s `dead`). Sim modul `rest` (komponenta `Sitting
{sinceMs}`, událost `rest.sit_changed`, dotazy `isSitting`/`restStateOf`): sednout nejde mrtvé
  postavě ani v boji (`isInCombat`, okno `balance.regen.out_of_combat_s` 8 s, stejné jako
  regenerace); sednutí zastaví auto-útok, cestu i řízení; vstává se synchronně z událostí ve
  stejném ticku (vlastní `movement.started`, nový `movement.steer_intent`,
  `combat.auto_attack_started` → `action`; úder na postavu i minutí, `vitals.damaged` →
  `attacked`; `vitals.died` → `died`), adaptér žádné „nejdřív vstaň“ neřadí, takže odmítnutý pohyb
  ani heartbeat WASD postavu nezvedne. Regenerace HP i MP vsedě × `balance.regen.sit_factor` (3)
  přes obecný `vitals.RegenFactor` (`setRegenFactor`, `regenFactorOf`, rozsah 1–10, vzorec
  `regenPerTick` v `@ronnage/shared`; od M7 je sezení jeden zdroj, `source` `rest`, a násobky
  zdrojů se násobí); sezení se neukládá (vstup = stojí). Obsah formátu 9:
  povinné `balance.regen.sit_factor`, nepovinné `rules.sit_pose` v `content/visuals/characters.yaml`
  (procedurální sed, GLB klip sezení na zemi není), akce průvodce `sit`. Klient: klávesa `sit`
  (výchozí `V`), tlačítko vedle útoku, `/sednout` (`/sit`) přepíná, `/vstat` zvedne, indikátor
  `ui.rest.indicator {factor}`; nastavení `version` 4 pod `ronnage.settings.v1` (`clickAttack`,
  migrace v3: `sit` dostane `V`, pokud ji nemá jiná akce). Texty v blocích `ui.mouse|rest`
  (povinné klíče v `tools/content-build/src/rest-i18n-keys.ts`). Metriky
  `ronnage_sit_requests_total{result}`, `ronnage_stand_ups_total{reason}`. `sim:run` invariant
  `sit_consistent`. E2E `pnpm e2e -- rest` (vsedě regenerace ≥ 2,5× vestoje).
- Dávka UI M4.8.1 (`docs/milestones/M4.8.md` §M4.8.1, **jen klient a obsah**, protokol v9,
  obsah formátu 9, nastavení v4 a DB beze změny): běh 9 m/s (`balance.movement.run_factor` 1,8,
  strop časového měřítka klipu běhu `RUN_CLIP_SCALE_MAX` 1,8; E2E `nav`/`steer` a boti berou obě
  rychlosti z `welcome`, `tools/e2e/src/run-speed.ts`); skrytí chatu (akce `chat_toggle`, výchozí
  `H`, sekce Rozhraní; pole `collapsed` v `ronnage.chat.v1` bez zvýšení verze; sbalený panel je
  záložka s počtem nepřečtených, Enter nebo `/` ho dočasně otevře; uložený záznam bez
  `chat_toggle` dostane `H`, jen když ji nemá jiná akce, `migrateChatToggleBinding`); panel
  „O hře“ (příběh, Autoři, `ui.credits.intro`, verze a PS; bez seznamu balíčků a odkazu na
  `/CREDITS.md`); bojový HUD `.combat-hud` (koule HP a MP `ui/orbs.ts`, lišta akcí
  `ui/action-bar.ts` s 5 sloty: 1 útok s mečem nebo holí podle `attack_anim` třídy, 2 sednout/vstát,
  3–5 prázdné; `CombatHud.setAttackKey`/`setSitKey`; `docs/modules/client-hud.md`; od M7
  nastavitelná, sloty `action|skill`, viz níže).
- Ohlášená údržba a telemetrie (P1.2, ADR 0026, `docs/milestones/P1.2.md`, **protokol v9**
  společný bump nočního vydání s M4.8, M5 a M7 (v8 z M4.8 se nevydala), obsah
  beze změny, sim beze změny, **migrace `0008_p1_2_maintenance_telemetry`** po `0007_m5_inventory`, rostoucí `when` v journalu,
  SQL jen `IF NOT EXISTS`, protože se na lokální dev DB s dřívější 0008 spustí znovu; viz
  `docs/CONTRACTS.md` „Migration order after the M5 merge“): operátor `node dist/maintenance.js announce --in <45s|10m|1h30m> [--reason
update|fix|database|hardware]`, `cancel`, `status`, `history` zapíše tabulku `maintenance_window`
  (nejvýš jedno otevřené okno, částečný unikátní index, 23505 → `already_open`); jeden
  `MaintenanceMonitor` na proces ji čte každých `MAINTENANCE_POLL_INTERVAL_S` (5 s, 0 = vypnuto)
  a sdílí ho zóna i `GET /api/meta` (`maintenance {shutdownAt, remainingMs, reason, closed} | null`,
  počítané na každý požadavek). S→C `server_notice {kind scheduled|cancelled|closing|restarting,
i18nKey, params?, shutdownAt?, remainingMs?, reason?}` (`packages/protocol/src/maintenance.ts`,
  všem v zóně mimo AOI, novému joinu po `welcome`): při ohlášení, T-30/15/10/5/1 min, T-30 s,
  posledních 10 s každou sekundu, při zrušení; minuty od 60 s výš (`ceil`), jinak sekundy. Hráč
  vidí jen klíče `notice.maintenance.*` a čísla, nikdy text operátora. V čase T: join → **4010
  `maintenance`** (`error.maintenance`), `closing` všem, despawn každé postavy (i linger
  a čekající reconnect) s důvodem `shutdown`, čekání na uložení ≤ `MAINTENANCE_DRAIN_TIMEOUT_S`
  (20 s), pak `error 4010` + zavření; proces běží dál se zavřenou zónou. Konec okna: první start
  serveru po T (`completeDue`) nebo `maintenance cancel`. SIGTERM: `restarting` + `error 4010`,
  stejný limit uložení (pod `stop_grace_period` 30 s). Telemetrie (`ZoneTelemetry` ze stávajících
  handlerů událostí ZoneRoom, `TELEMETRY_ENABLED`): metriky `ronnage_level_ups_by_band_total{band}`,
  `ronnage_player_deaths_total{cause mob|other}`, `ronnage_newcomer_funnel_total{step}`
  (`account_created`, `email_verified` a `character_created` z HTTP rout, `first_kill`, `level_2`,
  `level_5` ze zóny), `ronnage_session_duration_seconds`, `ronnage_players_by_area{zone, area}`
  (oblasti z obsahu + `none`), `ronnage_maintenance_*`, `ronnage_telemetry_heat_*`; žádná id ve
  štítcích. Teplotní mapa: každých `TELEMETRY_SAMPLE_INTERVAL_S` (10 s) buňka 8 m a hodina UTC
  v paměti, upsert do `telemetry_heat` každých `TELEMETRY_HEAT_FLUSH_INTERVAL_S` (300 s) a při
  vypnutí, úklid po `TELEMETRY_RETENTION_DAYS` (90), CLI `telemetry heat|stats|purge`. Grafana:
  sekce „Údržba a telemetrie“ na konci `ops/grafana/dashboards/ronnage-server.json`. Klient: pruh
  s odpočtem, řádek v kanálu Systém, obrazovka „Probíhá údržba“ s novými pokusy (`resume: true`),
  údržba na úvodní obrazovce a v seznamu postav z meta; texty `notice.maintenance.*`,
  `ui.maintenance.*` před `ui.credits` (klíče `tools/content-build/src/maintenance-i18n-keys.ts`).
  E2E `pnpm e2e -- maintenance` (poslední v `game`, `RONNAGE_E2E_MAINTENANCE_CMD`,
  `RONNAGE_E2E_DATABASE_URL`, `RONNAGE_E2E_MAINTENANCE_POLL_S`, nepovinně `RONNAGE_E2E_RESTART_CMD`).
- Kořist, inventář a výbava (M5, ADR 0027 a 0028, `docs/milestones/M5.md`, **protokol v9** jeden
  bump společně s M4.8, P1.2 a M7, **obsah formátu 10** (obsahuje i změny formátu 9 z M4.8
  a obsah M7), **migrace `0007_m5_inventory`**). Rozhoduje
  DB, sim jen plánuje a pak použije: příkaz hráče (`inventory.equip|unequip|move|destroy|use`,
  `loot.pickup|pickup_nearest`, systémový `inventory.grant`) vydá událost
  `inventory.mutation_requested {mutationId, characterId, reason, expectedRevision, ops, loot?,
sourceRef?, gained?}`, server (`rooms/zone-inventory.ts`) ji provede jako JEDNU transakci
  `InventoryRepository.apply` (`apps/server/src/inventory/types.ts`; Drizzle
  `persistence/inventory.ts`, paměťová `persistence/memory-inventory.ts` pro testy) a vrátí
  systémový příkaz `inventory.commit` (ok s `revision` a `created`, nebo `conflict`,
  `already_claimed`, `invalid_state`, `not_found`, `db_error`); žádný optimistický stav, jedna
  čekající změna na postavu (jinak `busy`). Výsledek každé změny počítá jediná čistá funkce
  `applyInventoryOps` (`packages/shared/src/inventory.ts`; operace `create|add|remove|move|swap|
currency`, sloty `bag:<n>` a `equip:<right_hand|left_hand|head|chest|legs|hands|feet>`) v simu,
  paměťové i Drizzle implementaci. Transakce: `SELECT … FOR UPDATE` řádku postavy,
  `inventory_version` = očekávaná revize (nikdy `version`, ukládání pozice/HP se s inventářem
  nepere), u kořisti `INSERT loot_claim` (klíč `<instance roomu>:<entita kořisti>`, existující
  = `already_claimed`), přepis `item_instance` přes dočasné sloty `tmp:<id>`, řádky
  `item_ledger` se společným `tx_id` (jen přidávání, trigger odmítne UPDATE/DELETE/TRUNCATE),
  `currency` a `inventory_version + 1`; chyba DB = `db_error`, nikdy výjimka. `load(id,
starterKit)` při `starter_kit_at IS NULL` jednou udělí startovní výbavu třídy (`planStarterKit`,
  důvod `starter_kit`, i postavám z doby před M5). Součet ledgeru = držené předměty a zlaťáky
  (`inventory verify`, invariant `sim:run`). Kořist (sim modul `loot`): drop tabulky se hází
  vlastním Rng proudem na kill (ostatní náhoda beze změny): server jeho seed odvozuje z tajného
  klíče místnosti (`SimContext.keyedSeeds`, HMAC-SHA256 `loot:tick:mob`, 256 b z `node:crypto`,
  nikdy se neloguje ani neposílá), testy a `sim:run` bez klíče `lootSeed(seed, tick, mob)`, právo má hráč
  s největším poškozením (shoda: kdo ho dosáhl dřív) po `balance.loot.protect_s` (30 s), pak
  kdokoli, zmizí po `despawn_s` (120 s); sebrání do `pickup_range_m` (2,5 m), dál až do
  `approach_max_m` (30 m) postava nejdřív dojde (cesta s `seq`), nejbližší do `nearest_radius_m`
  (12 m). C→S (`packages/protocol/src/inventory.ts`, na konci seznamů jedním spreadem):
  `loot_pickup {lootId, seq?}` (5/s), `loot_pickup_nearest {seq?}` (4/s), `item_equip
{instanceId}` (5/s), `item_unequip {slot, toSlot?}` (5/s), `item_move {from, to}` (8/s),
  `item_destroy {instanceId}` (2/s), `item_use {instanceId}` (4/s); všech pět `item_*` navíc
  sdílí rozpočet `INVENTORY_MUTATION_RATE_LIMIT` (2/s, nárazově 6, klient ho zrcadlí).
  Přeskládání batohu se do `item_ledger` nezapisuje (ADR 0027 §9). S→C (jen vlastník):
  `inventory {revision, bagSlots, currency, items}` po `self` a po resynchronizaci,
  `inventory_delta {revision, reason, upserted, removed, currency?, gained?}` po každé potvrzené
  transakci (revize bez mezer), `inventory_rejected {action, reason, i18nKey, params?}`,
  `loot_rejected {lootId, reason, i18nKey}`; změnu vlastností nese dosavadní `stats`. Stav:
  `state.loot` (`.view()`, AOI, `LootState {id, itemId, nameKey, rarity, qty, x, z, ownerId,
isProtected}`; chráněný drop má `ownerId` = aktuální entitu vlastníka, 0 když není v zóně,
  nechráněný 0 = kdokoli), `PlayerState.weapon`/`offhand` (id předmětu, '' = nic), `MobState.rare`.
  GM `/gm give Jméno id [počet]` (`gm_command {cmd: 'give', target, itemId, qty ≤ 999}`, audit,
  ledger `gm_grant`, `source_ref gm:<audit id>`). Obsah formátu 10: předmět `rarity`, `icon`,
  `visual`, `classes`, `req_level`, `stats {patk, pdef, matk, mdef, atk_speed_pct, max_hp,
max_mp}`, mob `rank: normal|rare`, spawn zóny `rare {mob, chance}`, `balance.inventory {slots 40,
max_stack 999, use_cooldown_s 10}`, `balance.loot`, `ui.rarity_colors`, `ui.rare_mob_color`;
  `derivePlayerStats(cls, level, rules, gear)` přičítá výbavu (`gearBonusOf`; buffy a debuffy M7
  se skládají až navrch: základ → výbava → `applyModifiers`). Měna zůstává
  `currency.gold` (zlaťáky). Klient: `__ITEM_CATALOG__`, inventář na `I`, `G` sebere nejbližší,
  `Alt` ukáže popisky, klik na popisek (levý i pravý) sebere; `pickupNearest()`/`pickupAt(entityId)`
  (levý klik M4.8 na kořist = záměr `pickup`, krátký pravý klik na kořist volá přes `App.interact`
  `pickupAt`, cizí chráněný drop se kliknout nedá, `docs/milestones/M5.md` §10.6). Posazení během
  přibližovací cesty ke kořisti ji tiše zruší (sim `loot` poslouchá `rest.sit_changed`). Texty v blocích `item.*`,
  `ui.inventory|loot`, `error.loot|inventory` před `ui.credits` (klíče
  `tools/content-build/src/inventory-i18n-keys.ts`). Env `LOOT_CLAIM_RETENTION_DAYS` (7, úklid
  `loot_claim`; ledger se nemaže). CLI `inventory show|ledger|verify` (jen čtení). Metriky
  `ronnage_loot_*`, `ronnage_inventory_tx_total|tx_duration_ms|rejected_total`,
  `ronnage_currency_flow_total`, `ronnage_rare_spawns_total`. E2E `pnpm e2e -- loot`, boti
  `--attack --loot`.
- Dovednosti, efekty a lišta akcí (M7, ADR 0031 a 0032, `docs/milestones/M7.md`, **protokol v9**
  společně s M4.8, M5 a P1.2, **obsah formátu 10** společně s M4.8 (formát 9) a M5, **migrace
  `0009_m7_character_hotbar`** po `0007_m5_inventory` a `0008_p1_2_maintenance_telemetry`).
  Obsah: `content/skills/*.yaml` (`SkillSchema` v `packages/content-schema/src/skills.ts`: `icon`
  z `SKILL_ICONS` (vlastní SVG v klientovi), `vfx`, `level_required`, `mp_cost`, `cooldown_s`,
  `cast_time_s` (0 = hned), `range_m`, `target self|enemy|ally`, `effects` 1–4 jako unie podle
  `kind`: `damage`, `heal`, `buff`, `debuff` (modifikátory, `root`), `dot`, `hot`, `taunt`, každý
  s `on: target|self`), třída `skills` (pořadí knihy, 5 na třídu, úrovně 1–8), mob `skills`,
  `ai.pack_call {radius_m}` (vlk) a `ai.flee {hp_pct, distance_m, speed_factor}` (ušák, vše povinné), povinné
  `balance.skills` (`gcd_s` 1, `range_tolerance_m`, `miss_chance`, `magic_crit_chance`,
  `heal_variance`, `max_effects_per_entity` 12, `mob_use_chance`, `interrupt_on_damage` false,
  `hotbar_slots` 5, meze `HOTBAR_SLOT_BOUNDS` 2–5 = klávesy lišty v klientovi); nová třída jde čistě přes YAML (`tools/sim-runner` `new-class.test.ts`).
  Vzorce `resolveSkillDamage`, `skillHealAmount`, `periodicAmount`, `composeModifiers`,
  `applyModifiers` v `packages/shared/src/skills.ts` (buffy jsou vrstva navrch: základ →
  výbava M5 v `derivePlayerStats(cls, level, rules, gear)` → `applyModifiers`). Sim moduly `effects` (aktivní efekty s vypršením, obnovení místo vrstvení, strop,
  root = `Immobile` od `effects`) a `skills` (příkaz `skills.use`, kontroly v pořadí
  `SKILLS_ERRORS`, globální přebíjení + přebíjení dovednosti, sesílání s přerušením vlastním
  pohybem, smrtí, ztrátou cíle, ne zásahem; mana se platí až na konci sesílání; mimo dosah =
  odmítnutí, žádné docházení). Skládání násobků: rychlost = základ × Π(`effects`, `locomotion`),
  regenerace = Π(`effects`, `rest`) v rozsahu 1–10 (`setSpeedFactor`/`setRegenFactor` s
  `source`), bojové staty = `vitals.effectiveCombatStats` (pravidlo `vitals.withStatModifiers`).
  Nic z toho se neukládá do DB; běžící cooldowny ale přežijí odchod a návrat: room si je při
  odchodu pamatuje v čase simulace a po spawnu je vrátí důvěryhodným `skills.restore_cooldowns`
  (restart je ztratí). `combat.target {null}` (Esc, převzetí, linger) vydá
  `combat.target_cleared` a sesílání pak auto-útok neobnoví. C→S
  `skill_use {skillId, targetId?, seq?}` (5/s) → `skills.use` 1:1, `hotbar_set {slot 0–11, entry
{type: 'action', id: 'attack'|'sit'} | {type: 'skill', id} | null}` (4/s, služba lišty v room,
  ne sim). S→C (jen vlastník): `skills {known}` (po spawnu, převzetí, obnovení a při změně; řádek
  Deníku „Nová dovednost“ si klient odvodí z rozdílu), `cooldowns {gcdMs, gcdTotalMs, entries}`
  (relativní, po spawnu a když přebíjení začalo), `skill_rejected {skillId, reason, i18nKey,
seq?}`, `cast` / `cast_end`, `effects {entity, list, moveFactor?}` (vlastní postava a vybraný
  cíl při změně množiny nebo cíle; cíl jen dokud je v AOI klienta, po návratu do AOI znovu), `hotbar {slots}` (po spawnu, převzetí, obnovení a po každém
  přijatém `hotbar_set`), `hotbar_rejected {slot, reason, i18nKey}` (`invalid`,
  `slot_out_of_range`, `not_class_skill`, `unavailable`). `combat_events` nese i dovednosti
  (`skill`), léčení (`heal: true`) a tiky (`periodic: true`, zdroj 0 = žádný). Stav:
  `PlayerState.casting/castMs/targetId`, `MobState.casting/castMs`. `stats` ukazuje efektivní
  čísla (`progression.effectiveStatSheetOf`, server jen promítá). Lišta: tabulka `character_hotbar (character_id,
slot, type action|skill|empty, ref)`, bez řádků = výchozí lišta (útok, sednutí, první 3
  dovednosti třídy), zápis celé lišty v transakci, `HotbarRepository` (pg
  `persistence/hotbars.ts`, paměťová `memory-hotbars.ts` jako výchozí `ZoneRoomDeps.hotbars`),
  načtení v `onAuth` (selhání = výchozí lišta, nikdy chyba vstupu), zápisy po sobě za postavu.
  Metriky `ronnage_skill_uses_total{skill,result}`, `ronnage_mob_skill_uses_total{skill}`,
  `ronnage_skill_casts_total{result}`, `ronnage_cast_interrupts_total{reason}`,
  `ronnage_effects_applied_total{kind}`, `ronnage_hotbar_sets_total{result}`. Klient: klávesy
  lišty `1`–`5` (`hotbar_1..5`), kniha dovedností `K`, `T` útočník na mě, `/assist Jméno`,
  nastavení `version` 5 (jedno zvýšení M5 + M7, jedna migrace v4 → v5: M5 `pickup` G a
  `inventory` I, M7 `hotbar_1..5`, `skill_book` K, `target_attacker` T; nová akce dostane výchozí
  klávesu, jen když ji nemá jiná akce); texty v blocích `error.skill_*`,
  `error.hotbar_*`, `skill.<id>.*`, `ui.skills|cast|buffs` (`skills-i18n-keys.ts`; desetinná
  čísla jako `{seconds, number}`, content-build holé `{seconds}` odmítne). Klient po každém
  `self` vlastní sesílání zahodí (běžící server pošle znovu). E2E
  `pnpm e2e -- skills`, boti `--attack --skills <podíl>`, `sim:run -- --scenario skills`.
- Události lite (M5.1, ADR 0033, `docs/milestones/M5.1.md`, **protokol v9 jen rozšířený** (bez
  zvýšení), obsah formátu 10 s nepovinnou částí `events` z `content/events.yaml`, **migrace
  `0010_m5_1_events`**): invaze na město (vlny mobů bez `drop_table` z kruhu za východní branou
  pochodují na tržiště, `announced` → `running` → `success|failure` → `ended`, výsledky
  `success|failure|stopped|aborted`) a násobek XP (jen XP za zabití, `killReward(…, xpFactor)`,
  `clampXpFactor`; `grantXp` a odměny nikdy). Sim modul `events` (systémové příkazy
  `events.start {eventId}`, `events.stop {reason gm|cli|maintenance|shutdown}`,
  `events.set_xp_boost {factor, source}`), kalendář má **jen server** (`src/events/schedule.ts`,
  `Intl` s `timezone`, správně přes změnu času): účinný násobek = ruční (GM/CLI, uložený jako
  otevřený řádek `event_run` druhu `xp_boost`, sám skončí po `manual_max_hours`) ?? okno z rozvrhu
  (`EVENTS_SCHEDULE_ENABLED` a poll > 0) ?? 1; plánované invaze od minulého pollu (zmeškané se
  nedohánějí). Zavřená zóna (drain údržby, zavřené okno, vypínání) žádnou invazi nespustí
  (`server_closed` pro GM, CLI i rozvrh).
  Adaptér `rooms/zone-events.ts` (`ZoneEvents`): poll každých `EVENTS_POLL_INTERVAL_S` (5 s; násobek,
  rozvrh, fronta CLI `event_request`, požadavek starší 120 s = `expired`), při startu roomu otevřené
  invaze → `aborted` (`server_restart`) a obnoví ruční násobek, drain údržby a SIGTERM běh ukončí
  `aborted` bez odměn (běh už v `success` jen skončí zobrazení, odměny se doručí). `events status`
  čte `EVENTS_SCHEDULE_ENABLED`/`EVENTS_POLL_INTERVAL_S` ze svého prostředí. S→C (protokol v9): `event_state {id, kind, nameKey, phase, wave?, waves?,
mobsLeft?, endsAt?, remainingMs?, xpFactor?, xpSource?, outcome?}` celé zóně (změna, `mobsLeft`
  nejvýš 1×/s, po každém `self`), `event_progress {id, share, eligible}` vlastníkovi (nejvýš 1×/2 s
  a hned po každém `self`), `event_reward {id, nameKey, xp, sp, currency, items, itemsForfeited?,
xpForfeited?}` vlastníkovi jednou za běh (doručená bez spojení, i při čekání na reconnect, počká na
  další `self`; `xp` je vždy skutečně udělené – zápis po odchodu postavy nechá XP čekat na další
  vstup do `hold_s`, pak `xpForfeited`), `system_msg` `notice.event.*` (param `name` je vždy
  i18n klíč), `MobState.eventMob`. GM `gm_command` `event_start {eventId}` / `event_stop` /
  `event_xp {factor|null}` (role znovu z DB, audit napřed, důvody `unknown_event`, `event_running`,
  `no_event`, `invalid_factor {max}`, `events_disabled`, `server_closed`; `event_xp_off` jako
  přepis klíče úspěchu). Odměna: příspěvek = poškození útočníkům + `heal_weight` × léčení HP, která
  léčený ztratil s útočníky (každé HP jednou, smrt je vynuluje), oprávněný má aspoň
  `max(1, součet × min_share)` bodů, všichni stejně; XP přes `grantXp`, peníze a předmět přes
  InventoryService s důvodem ledgeru `event_reward` a klíčem `event:<instance roomu>:<běh>:<postava>`
  v `loot_claim` (přesně jednou i přes reconnect). Tabulky `event_run` (historie, nejvýš jeden
  otevřený řádek na zónu a druh) a `event_request` (fronta CLI). Metriky
  `ronnage_events_started_total{event,source}`, `ronnage_events_ended_total{event,outcome}`,
  `ronnage_event_rewards_total{result}`, `ronnage_event_mobs_alive{zone}`,
  `ronnage_xp_boost_factor{zone}`, `ronnage_event_requests_total{action,result}`. E2E
  `pnpm e2e -- events` (CLI moderace, událostí a inventáře), `sim:run -- --scenario invasion`.

## Workflow

- Před změnou modulu si přečti `docs/modules/<id>.md` a relevantní ADR.
- Malé kroky: jeden milník = více PR, každý PR s testy. Testy jsou deterministické (seed, `ManualClock`).
- Před commitem: `pnpm check` (minimálně `pnpm test && pnpm content:check && pnpm lint:boundaries`).
- Architektonickou změnu zapiš jako ADR do `docs/adr/`.
- Dokumentaci udržuj průběžně v každé změně, ne až na konci: tabulka milníků v `README.md`
  (stav, nové milníky), `docs/milestones/M<n>.md`, `docs/CONTRACTS.md`, `docs/modules/<id>.md`,
  integrační konstanty v tomto souboru a env tabulka v README. Změna bez aktualizované
  dokumentace není hotová.
- Verze aplikace je CalVer `RRRRMMDD.HHMM` v `/version.json`. Při vydání ji zvyš: server ji
  vrací v `/health`, klient ji má zapečenou v buildu a ukazuje v rohu.
- Commit, push ani změnu git konfigurace nedělej bez výslovného pokynu.
- Jazyk: README, CLAUDE.md, ADR a dokumentace modulů česky. Identifikátory, komentáře v kódu
  a commit messages anglicky.

## Docker konvence

- Non-root, `read_only: true` + `tmpfs`, `cap_drop: [ALL]`, `no-new-privileges`, `mem_limit`,
  `pids_limit`, healthcheck v Dockerfile i compose (node image nemá curl → `node -e "fetch(…)"`).
- Sítě `internal: true`. DB jen v síti se serverem. Lokálně se publikuje jen na `127.0.0.1`.
  Výjimka: služba, která musí ven, dostane vlastní nevnitřní síť `<slug>_egress` (u nás
  `ronnage_egress` jen pro server kvůli SMTP); dev-only publikované služby mají vlastní dev síť.
- Nikdy `docker.sock`, `privileged`, `network_mode: host`. Tajné údaje jen v `.env` (commituje se `.env.example`).
- Testovací přihlašovací údaje jen v example/seed souborech (např. `tools/e2e/.env.example`),
  nikdy skutečná osobní data a nikdy hesla ve výpisech.

## Zákazy

- Žádné názvy, texty, lore, data ani kód z Lineage II / L2J (ADR 0004). Vymýšlej vlastní.
- Neupgraduj major (u Colyseus a three ani minor) verze závislostí bez ADR.
- Neměň `PROTOCOL_VERSION` ani DB schéma bez migrace a poznámky.
- Necommituj surové archivy assetů ani soubory bez záznamu v `content/assets.yaml` (ADR 0014).
- Žádné hráčské texty natvrdo v kódu.
