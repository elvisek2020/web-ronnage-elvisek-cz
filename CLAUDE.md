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

| Příkaz                                      | Co dělá                                                                                                                                                                 |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install`                              | instalace (CI: `--frozen-lockfile`)                                                                                                                                     |
| `pnpm dev`                                  | postgres a mail sink v Dockeru + content build + server (tsx watch) + klient (Vite)                                                                                     |
| `pnpm check`                                | vše, co spouští CI (typecheck → lint → boundaries → format:check → content:check → assets:check → test → build → sim:run)                                               |
| `pnpm typecheck`                            | `tsc` (TS 7) ve všech balíčcích                                                                                                                                         |
| `pnpm lint` / `pnpm format`                 | ESLint / Prettier (`pnpm format:check` jen kontroluje)                                                                                                                  |
| `pnpm lint:boundaries`                      | hranice modulů (dependency-cruiser)                                                                                                                                     |
| `pnpm content:check` / `pnpm content:build` | validace YAML a referencí / zápis `content/dist/content.bundle.json`                                                                                                    |
| `pnpm test`                                 | Vitest (projekty: `pnpm vitest run --project sim` apod.)                                                                                                                |
| `pnpm build`                                | content bundle + build serveru (tsup) a klienta (Vite)                                                                                                                  |
| `pnpm sim:run`                              | content build + headless simulace s invarianty a moby, scénář `walkers` (`-- --scenario idle\|combat`)                                                                  |
| `pnpm db:generate` / `pnpm db:migrate`      | Drizzle migrace (`apps/server/drizzle`, commitují se)                                                                                                                   |
| `pnpm map:generate`                         | deterministický generátor mapy zóny → `content/maps/` (commituje se, CI hlídá shodu)                                                                                    |
| `pnpm assets:build`                         | jen lokálně (potřebuje `assets/vendor/`): recepty → `apps/client/public/game/`, `content/assets.yaml`, `content/licenses/`, `CREDITS.md` (M4.3)                         |
| `pnpm assets:check` / `pnpm assets:credits` | shoda doručených souborů s manifestem (SHA-256, rozpočty, důkazy, titulky; CI, bez vendor) / jen přegenerovat `apps/client/public/CREDITS.md`                           |
| `pnpm e2e`                                  | E2E: `-- m1` (výchozí), `m2`–`m4`, `verify` (M4.1), `play` (M4.2), `look` (M4.3), `game` (verify + m1–m4 + play + look), `shell` (M4.4), `all` (+ nginx, assety, shell) |
| `pnpm loadtest`                             | boti přes veřejný vstup (`-- --bots 50 --duration 180 --assert-aoi [--attack]`, `tools/loadtest/README.md`)                                                             |

Docker: `docker compose up -d --build` (dev, klient na http://127.0.0.1:8080, mail sink na
http://127.0.0.1:8025),
`--profile observability` přidá Prometheus, Grafanu (127.0.0.1:3000) a Loki. `docker compose down`
bez `-v` (data v pojmenovaných volumes zůstávají).

DB testy (`describe.skipIf(!DATABASE_URL)`):
`DATABASE_URL=postgres://ronnage:ronnage@localhost:5432/ronnage pnpm --filter @ronnage/server test`
proti `docker compose up -d postgres`; v CI je spouští job `db-tests`.

## Integrační konstanty

- Room `zone`. Join options `{ protocolVersion, accessToken, characterId, resume? }` (protokol v5
  od M4.3; join options se nezměnily).
  `onAuth` odmítá přes `ServerError(code, i18nKey)`: nesoulad verze 4001, chybné options 4002,
  neplatný token 4004, neověřený e-mail 4007 (M4.1, hned po tokenu), cizí nebo neexistující
  postava 4005, chyba DB 4500.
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
  nejdřív pošli `error`, pak zavři spojení (viz `docs/CONTRACTS.md`).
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
immutable`, `model/gltf-binary` a gzip; titulky `/CREDITS.md` a panel „O hře“. Rozpočet: vše
  ≤ 40 MB, první vstup (skupiny `lobby` + `world`) ≤ 5 MB, moby líně (`lazy`). Kvalita `low` =
  vzhled před M4.3 (procedurální postavy a rekvizity, plochý terén), `medium`/`high` modely,
  textury, LOD animací (`settings/quality.ts`). Scratch pro rozbalení archivů
  `RONNAGE_ASSET_SCRATCH` (mimo repo). GLB moby: vlk, pavouk (`spider`), krysa (`critter`) podle
  `content/visuals/characters.yaml` `creatures`; ostatní procedurální. Debug statistiky kreslení
  `globalThis.__ronnageRender` jen s `?debug=render` (nebo ve Vite dev).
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
- Klientská skořápka (M4.4, ADR 0013, `docs/milestones/M4.4.md`, `docs/modules/client-shell.md`):
  **jen klient**, protokol (tehdy v4), HTTP, DB ani sim se nemění. Obrazovky `title` → `auth` →
  `verify` | lobby (`characters`) → `world`; úvodní obrazovka je výchozí po startu (ověřovací
  odkaz z M4.1 má přednost). Nastavení v `localStorage` pod klíčem `ronnage.settings.v1`
  (`ClientSettingsSchema` v `apps/client/src/settings/settings-schema.ts`, pole `version` 1):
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
  `input/escape-key.ts`): zavřít horní překryv → zavřít herní nabídku → zavřít panel postavy →
  zrušit cíl → otevřít nabídku; otevřená nabídka blokuje vstup světa, hra běží dál. Lobby má
  vlastní `WebGLRenderer` náhledu (`render/character-preview.ts`, uvolní se při odchodu), hlavní
  renderer se mimo svět pozastaví. Nové texty jen v blocích `ui.title|lobby|menu|settings|controls|about`
  (povinné klíče v `tools/content-build/src/shell-i18n-keys.ts`). V textovém poli platí z pořadí
  `Esc` jen zavření překryvu a návrat z přihlášení na úvodní obrazovku, herní akce ne; během
  rozpracovaného přihlášení nebo registrace přihlášení opustit nejde (Zpět vypnuté, `Esc` nic). Klikací
  zvuk rozhraní jde jedním delegovaným posluchačem v HUD; prvek s `data-ui-sound="off"` ho nemá.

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
