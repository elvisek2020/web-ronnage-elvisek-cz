# CLAUDE.md – pravidla projektu RonnAge

## Kontext

RonnAge je prohlížečová MMORPG s tab-target bojem, mechanikami inspirovaná Lineage II, ale ve
**vlastním světě**. Stack: TypeScript strict (ESM, Node 26), Colyseus 0.18 + Schema 5,
three r187, PostgreSQL + Drizzle, Zod 4, pnpm workspaces. Hra je česky, kód anglicky.

- PRD a research: `_docs/` (jen lokálně, je v `.gitignore`). Kontrakty balíčků: `docs/CONTRACTS.md`.
- Rozhodnutí: `docs/adr/`. Dokumentace modulů: `docs/modules/<id>.md`.
- Aktuální milník a tabulka milníků: `README.md`, další kroky: `docs/roadmap.md`. Inženýrská
  specifikace milníku: `docs/milestones/M<n>.md` (anglicky).
- Tento soubor drží pravidla a **současný** stav konstant mezi balíčky. Podrobnosti jednoho modulu,
  historie a průběh milníků patří do `docs/`; každá oblast níže začíná řádkem „Před změnou čti“.

## Architektonická pravidla (MUST)

- **Herní logika jen v `packages/sim`.** Sim je čistý TS bez I/O: žádné importy colyseus, pg,
  drizzle, pino, three, `fs` ani `node:*`. Čas a náhoda jen přes injektovaný `Clock` a `Rng`
  (`Date`, `Math.random`, `performance`, časovače a `crypto` v sim hlídá `pnpm lint`).
- **Hodnotu komponenty nikdy neměň uvnitř objektu**, vždy vlož novou přes `world.add`; seznam z `world.query` jen čti. Tentýž objekt a tentýž seznam znamenají „nic se nezměnilo“ (ADR 0101),
  spoléhá na to `aoi` i `rooms/zone-projection.ts`. Do paměti mezi ticky píše jen její systém, dotaz nikdy, a hlídá ji test proti výpočtu od nuly.
- **Moduly** (`packages/sim/src/modules/<id>/`) komunikují jen přes `EventBus` a veřejné
  `index.ts`. Nikdy neimportuj interní soubor jiného modulu.
- **Server je autoritativní:** klient posílá záměry, nikdy výsledky. `ZoneRoom` je tenký
  adaptér: validace Zodem → příkaz simulace → projekce stavu do Schema.
- **Každá C→S zpráva** má Zod schéma v `packages/protocol` a rate limit
  (`CLIENT_MESSAGE_RATE_LIMITS`, vynucuje `ZoneRoom`). Chyby se vrací jako
  `{code, i18nKey}`. Nekompatibilní změna protokolu = zvýšit `PROTOCOL_VERSION`.
- **Obsah** (moby, itemy, skilly, dropy, čísla) jen v `content/**/*.yaml`. Vzorce
  v `packages/shared/src/formulas.ts` (dovednosti `skills.ts`), konstanty v `content/balance.yaml`.
  Žádná magická čísla v kódu.
- **Hráčské texty jen přes i18n klíče** v `content/i18n/cs.yaml` a `cs.<oblast>.yaml` (klíč smí být jen
  v jednom souboru; ICU MessageFormat, čeština
  má tři plurálové tvary `one`/`few`/`other`).
- **Klient** (`apps/client`) jen renderuje a posílá záměry. Neimportuje `@ronnage/sim` ani server.
- **Funkce se připojují k hostiteli** (M4.20, ADR 0082), na serveru i v klientovi ve složce `apps/<app>/src/features/<id>/`:
  `feature.ts` ji zapojuje, `public.ts` je jediné, co smí vidět ostatní, seznam je v `features/index.ts`. `ZoneRoom.ts`, `app.ts`,
  `net/connection.ts` ani `render/world-view.ts` se kvůli nové funkci **neotevírají**. Když to bez nich nejde, chybí háček (potřebují ho dvě
  funkce) nebo token (stačí jedna). Hostitel žádnou funkci nezná jménem. Strop řádků `LINE_RATCHET` obou souborů jen klesá.
- **Nikdy nevyjmenovávej ostatní:** co ukončí vlastní záměr, které okno ustoupí, co zavře `Esc` a co vezme `F`, řekne funkce hostiteli sama;
  příčiny v `release` se naopak vypisují vždy.
- Pohyb předmětů a měny jen přes InventoryService v DB transakci + ledger.
- **Assety** (ADR 0014): do repa jen výstup `tools/asset-pipeline` (`apps/client/public/game/`)
  se záznamem v `content/assets.yaml` (licence jen `CC0-1.0`/`OFL-1.1`, vlastní dílo `LicenseRef-RonnAge` nebo `LicenseRef-RonnAge-NC` s `own: true`, důkaz v `content/licenses/`).
  Surové archivy (`assets/vendor/`) nikdy necommitovat ani nespouštět, nové balíčky stahovat jen
  se souhlasem uživatele. Každá entita v klientovi má procedurální náhradu (jen `low`
  a po chybě, ne během načítání).
- Hranice hlídá `pnpm lint:boundaries` (dependency-cruiser, `.dependency-cruiser.cjs`).

## Jak přidat herní systém

Postupuj podle `docs/modules/_template.md`: zkopíruj `packages/sim/src/modules/_template`,
přidej schémata (protocol, content-schema), zaregistruj modul v
`packages/sim/src/modules/registry.ts`, napiš testy a `docs/modules/<id>.md`.

Mimo simulaci přidej podle potřeby dvě složky a po jednom řádku do obou `features/index.ts`:

- **server** `apps/server/src/features/<id>/feature.ts` (`defineServerFeature`: zprávy klienta, načtení při vstupu, stav po `self`, `release`,
  zápisy při vypnutí), návod a háčky v `docs/modules/host.md`. V `after` má aspoň `inventory`.
- **klient** `apps/client/src/features/<id>/feature.ts` (`defineClientFeature`: zprávy serveru, okna, `Esc`, klik, `F`, vrstva 3D světa), návod
  v `docs/modules/client-host.md`. Id výběru dostane rozsah v `render/pick-ids.ts`.

Každá nová funkce má vlastní scénu v záznamu serveru i klienta; řádky jiných oblastí se v nich nesmějí změnit.

Příkazy se zpracují před první fází ticku; příkaz zařazený během kroku čeká na další tick. Systémy běží
podle fáze, `order`, pořadí modulů (`dependsOn`, shoda podle id). Současné pořadí, na kterém moduly
závisí:

- `pre_update`: `spawn.respawn` 0, `party.watch` 5, `lamps.burn` 9, `ai.think` 10, `encounters.lead` 12, `companions.lead` 14, `events.run` 15, `tide.water` 19, `locomotion.unlock` 20;
- `update`: `movement.advance` 0, `movement.steer` 1, `movement.route` 2, `combat.update` 10, `skills.approach` 12, `skills.cast` 15, `marks.watch`, `marks.patches` a `skills.traps` 16, `skills.step_aside` 17,
  `inventory.resume_deferred` 19, `effects.update` a `loot.approach` 20, `quests.process` 20,5, `loot.auto_pickup` 21,
  `npc.approach` 22, `npc.leash` 23, `npc.walk` 24, `hazards.burn` 30, `hazards.crusts` 31, `travel.channel` 50, `quests.use` 51;
- `post_update`: `vitals.shield` -11, `vitals.regen` -10, `aoi.update` 0, `loot.expire` 5, `discovery.scan` 20,
  `quests.scan` 21, `shop.sweep` 30.

## Příkazy

pnpm není nainstalované globálně a Node 26 nemá corepack. Spouštěj ho přes npx (verze je
v `packageManager` v `package.json`):

```bash
alias pnpm='npx --yes pnpm@12.30.1'
```

Základ:

- `pnpm install` – instalace (CI: `--frozen-lockfile`).
- `pnpm dev` – postgres a mail sink v Dockeru + content build + server (tsx watch) + klient (Vite).
- `pnpm check` – vše, co spouští CI (typecheck → lint → boundaries → format:check → content:check →
  assets:check → content:build → test → build → sim:run).
- `pnpm typecheck` – `tsc` (TS 7) ve všech balíčcích. `pnpm lint` / `pnpm format` – ESLint / Prettier
  (`pnpm format:check` jen kontroluje; ESLint má haldu 6 GB, 5 GB už nestačilo).
  `pnpm lint:boundaries` – hranice modulů.
- `pnpm content:check` / `pnpm content:build` – validace YAML a referencí / zápis
  `content/dist/content.bundle.json`.
- `pnpm test` – Vitest (projekty: `pnpm vitest run --project sim` apod.).
- **Záznamy a zlaté seznamy** (M4.20, jak je číst: `docs/milestones/M4.20.md` §3), porovnání, které nic nezapíše:
  `CI=true pnpm vitest run --project server zone-trace golden --maxWorkers=2` (co celá místnost pošle, zařadí a uloží),
  `CI=true pnpm vitest run --project client app-trace golden --maxWorkers=2` (skutečný klient bez obrazu, asi 1,9 GB paměti),
  `CI=true pnpm vitest run golden` (všechny seznamy: zprávy, metriky, pole Schema, pořadí háčků, povrchy, id výběru).
  Červený záznam je změněné chování, ne starý soubor: nejdřív důvod pro **každý** řádek, teprve pak `-u`, nikdy naslepo.
- `node tools/touch-check/check.mjs` a `node tools/ipad-sim/check.mjs` – hra pod prsty v Chromu a ve skutečném Safari v simulátoru iPadu, jen lokálně
  (`docs/touch-tools.md`); s `--mouse --still` a `compare.mjs` důkaz, že se počítač nezměnil ani o bod.
- `tools/trailer` – natáčení a střih traileru a obrázek sdíleného odkazu `share.jpg`, jen lokálně (`docs/trailer-tools.md`).
- `node tools/coupling/count.mjs <základ> [vlastní globy…]` – kolik míst v cizích souborech funkce otevřela (při každém sloučení, cíl v `app.ts`
  a `ZoneRoom.ts` je 0).
- `pnpm build` – content bundle + build serveru (tsup) a klienta (Vite).
- `pnpm db:generate` / `pnpm db:migrate` – Drizzle migrace (`apps/server/drizzle`, commitují se).
- `pnpm map:generate` – deterministický generátor mapy zóny → `content/maps/` (commituje se, CI hlídá
  shodu).
- `pnpm assets:build` – jen lokálně (potřebuje `assets/vendor/`): recepty → `apps/client/public/game/`,
  `content/assets.yaml`, `content/licenses/`, `CREDITS.md`. `pnpm assets:check` – shoda doručených
  souborů s manifestem (SHA-256, rozpočty, důkazy, titulky; CI, bez vendor). `pnpm assets:credits` –
  jen přegenerovat `apps/client/public/CREDITS.md`. `pnpm assets:icons -- --from <složka> --kind item|skill|portrait` –
  malované ikony z PNG (bez vendor, `docs/assets.md`). `pnpm assets:voices` – namluvené pozdravy z nahrávek (jen macOS).

Ověření běhu:

- `pnpm sim:run` – content build + headless simulace s invarianty a moby, výchozí scénář `walkers`;
  `-- --scenario idle|combat|steer|loot|skills|invasion|world|shop|quests|chest|chain` (`steer` měří odchylku predikce,
  p95 < `--max-desync-m` 0,5 m; `loot` ruční i automatické sbírání, exit 1 bez jednoho z nich;
  `world` objevy, cestování a uspávání mobů; `shop` obchodování, exit 1, když nikdo neobchodoval;
  `quests` 1. kapitola se 40 postavami, exit 1, když ji nedohraje 90 %; `chest` truhly u všech deseti správců, i se ztracenými odpověďmi databáze;
  `chain` všechny cesty řetězem „Cizí oheň“, i s pády serveru, asi 40 s, exit 1, když cesta skončí jinde nebo odměna nepřijde právě jednou;
  `walkers --far` dlouhé cesty, `steer --super-factor 3` super režim). Invarianty mj. `steer_state_valid`, `route_state_valid`,
  `sit_consistent`, `skill_approach_valid`, `loot_lifetime`, `quest_log_valid`, `quest_paid_once`, součet ledgeru.
- `pnpm e2e -- <scénář>` – `m1` (výchozí), `m2`–`m4`, `verify`, `reset`, `report`, `play`, `look`,
  `nav`, `steer`, `chat`, `rest`, `loot`, `skills`, `events`, `raid` (odměna z celého nájezdu, asi 3 min, jen samostatně), `bots` (boti serveru, asi 6 min, jen samostatně, profil `bots`), `delete` (mazání postav), `admin`
  (správcovské menu, hlášení chyb, ban ze hry), `world`, `shop` (rozhovor a obchod), `chest` (truhly, dvě postavy jednoho účtu), `quest` (úkoly a zakázky), `town` (Kotvín), `wilds` (žhavá země a hon na vzácné zvíře, asi 2 min), `ashfolk` (tábory Popelářů a začátek 7. kapitoly, asi 5 min), `chain` (cvičný oheň: řetěz událostí z CLI, asi 1 min), `summit` (vrchol Hlásky a konec 7. kapitoly, asi 75 s), `answers` (půjčená odpověď R3), `tide` (moře s posunutými hodinami), `shoals` (kdo žije na mělčinách, asi 3 min, s posunutým časem 6), `party` (družina, dvě stránky a třetí, která se nic nedozví, asi 45 s), `companion` (Toník: úkol, zapískání, kamarád ve svazku, tábor, asi 4 min), `castle` (host na úrovni 1 pěšky na hrad a na věž, asi 5 min), `settings` (nastavení v účtu), `guest` (hra bez přihlášení až po vlastní jméno), `fame` (síň slávy), `maintenance` (odpojí všechny, proto běží
  poslední); `game` = verify, reset, report, m1–m4, play, look, nav, steer, chat, rest, loot, skills,
  events, settings, guest, fame, delete, admin, world, shop, chest, quest, town, wilds, ashfolk, chain, summit, answers, tide, shoals, party, companion, castle, maintenance (v tomto pořadí);
  `shell`, `entrypoint`, `assets` (jen doručení assetů přes nginx), `manifest` (každý soubor
  z `content/assets.yaml` beze změny a v rozpočtu); `all` = `game` + nginx, assety, manifest a shell.
  Scénáře s operátorským CLI (`chat`, `events`, `admin`, `shop`, `chest`, `quest`, `town`, `wilds`, `ashfolk`, `chain`, `summit`, `maintenance`) potřebují
  `RONNAGE_E2E_DATABASE_URL` a podle scénáře
  `RONNAGE_E2E_{MODERATION,EVENTS,INVENTORY,QUESTS,MAINTENANCE,REPORTS,RESTART}_CMD`
  a `RONNAGE_E2E_{MODERATION,MAINTENANCE}_POLL_S` (`tools/e2e/.env.example`, `docs/CONTRACTS.md`
  části „Tools“); CLI `events` volají i `ashfolk` a `summit`, aby se jim řetěz nespustil sám.
- `pnpm loadtest` – boti přes veřejný vstup: `-- --bots 50 --duration 180 --assert-aoi [--attack]
[--run 0.5] [--far] [--steer 1 [--lag 150]] [--chat 4] [--loot] [--auto-loot 0.5] [--attack --skills 0.5]
[--shop 0.2] [--quests 0.5] [--spread | --gather kotvin]` (`tools/loadtest/README.md`). `--chat` do 6 zpráv za minutu nesmí mít odmítnutí.

Operátorské CLI (`pnpm --filter @ronnage/server <jméno>`, v produkci
`docker compose exec server node dist/<jméno>.js …`; čtecí příkazy mají `--json`, `moderation`, `maintenance`, `events` a `quests abandon` i `--operator`):

- `reports` – hlášení chyb: `list [--status new|seen|resolved|all] [--limit N]`, `show <ref>`,
  `mark <ref> <stav>`, `stats`, `purge [--days N]`.
- `moderation` – `reports list|show|resolve`, `mute --minutes|--permanent`, `unmute`,
  `ban --days|--permanent`, `unban`, `role`, `sanctions`, `audit`; cíl `Jméno` | `email:` |
  `account:`, e-maily nikdy nevypisuje.
- `inventory` – jen pro čtení: `show <postava>`, `ledger <postava> [--limit N] [--reason R]`,
  `verify [<postava>]` (exit 1 = nesoulad), `economy [--since 7d|24h|ISO]` (peníze podle důvodu, podíl
  odčerpaných peněz, nejčastější zboží).
- `maintenance` – `announce --in <45s|10m|1h30m> [--reason update|fix|database|hardware]`, `cancel`,
  `status`, `history [--limit N]`.
- `events` – `status`, `start <eventId> [--wait S]`, `stop [<eventId>]` (bez id nejdřív invaze, pak řetěz), `xp <násobek|off>`, `history [--limit N]`
  (fronta `event_request`; `status` čte `EVENTS_*` a `WORLD_CLOCK_OFFSET_S` ze svého prostředí, u řetězu s mořem řekne, kdy se otevře okno).
- `quests` – `show <postava>`, `abandon <postava> <quest.id>` (jen mimo hru, auditováno). Hotový úkol znovu
  neotevře žádný příkaz.
- `telemetry` – `heat [--zone id] [--since 7d] [--until ISO] [--bbox x0,z0,x1,z1]
[--format grid|csv|json] [--top N]`, `stats`, `purge [--days N]`.
- `inventory` a `moderation` hledají podle jména nejdřív živou postavu, jinak naposledy smazanou
  (označí ji), UUID najde každou.

Docker: `docker compose up -d --build` (dev, klient na http://127.0.0.1:8080, mail sink na
http://127.0.0.1:8025),
`--profile observability` přidá Prometheus, Grafanu (127.0.0.1:3000) a Loki, `--profile backup`
(nebo `COMPOSE_PROFILES=backup`) službu záloh `backup`. `docker compose down`
bez `-v` (data v pojmenovaných volumes zůstávají).

DB testy (`describe.skipIf(!DATABASE_URL)`):
`DATABASE_URL=postgres://ronnage:ronnage@localhost:5432/ronnage pnpm --filter @ronnage/server test`
proti `docker compose up -d postgres`; v CI je spouští job `db-tests`.

## Integrační konstanty

**Současné verze** (při změně uprav i tento řádek):

- protokol **v11** (`PROTOCOL_VERSION`, `packages/protocol/src/version.ts`),
- formát obsahu **13** (`CONTENT_FORMAT_VERSION`, `packages/content-schema/src/bundle.ts`),
- nastavení klienta **verze 8** (`SETTINGS_VERSION`, klíč `ronnage.settings.v1`),
- poslední migrace **`0027_report_view`** (`apps/server/drizzle`).

Co z toho už běží v produkci, říká úvod `README.md`.

Rozhraní a důvody: **R2** (značky na zemi, Popeláři, „Cizí oheň“, vrchol Hlásky §23–§29) `docs/milestones/R2.md`, **M6.5** (truhly, viditelná výbava, lidé na cestách, hlasy)
`docs/milestones/M6.5.md` (§3, §8). Postup nasazení README.

Pravidla změn:

- Protokol: přidat zprávu nebo nepovinné pole lze bez zvýšení verze, nekompatibilní změna = zvýšit.
  Nové zprávy oblasti dej do vlastního souboru `packages/protocol/src/<oblast>.ts` a připoj je jedním
  spreadem **na konec** seznamů schémat, limitů a S→C zpráv.
- Obsah: nové **povinné** pole nebo část = zvýšit `CONTENT_FORMAT_VERSION`; nepovinná část verzi nemění.
- Nastavení klienta: nové pole s výchozí hodnotou jde přidat bez zvýšení verze (doplní ho záchrana po
  polích, jako `interface.showStatus`). Nová akce klávesy potřebuje krok migrace v
  `settings-store.ts`: dostane výchozí klávesu, jen když ji nemá jiná akce. Nové pole nebo akce uvnitř části,
  která patří k účtu (viz „Nastavení v účtu“), navíc zvyšuje číslo části v `SECTION_FORMATS`.
- Migrace: další číslo v pořadí, `when` v `drizzle/meta/_journal.json` musí růst (starší `when`
  Drizzle přeskočí; `docs/CONTRACTS.md` „Migration order after the M5 merge“). Nová tabulka patří do `TABLES` v `ops/backup/restore-test.sh` (hlídá test).
- Texty: nový blok v `cs.yaml` vlož před `ui.credits` a jeho povinné klíče zapiš do
  `tools/content-build/src/<oblast>-i18n-keys.ts`.

### Připojení a protokol

Před změnou čti: ADR 0005, 0006, 0007, 0082 (hostitel funkcí), `docs/CONTRACTS.md` („Integration constants“),
`docs/modules/presence.md`, `aoi.md`, `spatial.md`, `host.md` (háčky místnosti, kdo vlastní kterou zprávu), `client-host.md`.

- Room `zone` je singleton (ADR 0006 §7), join options `{protocolVersion, accessToken, characterId,
resume?, contentHash?}`. `onAuth` odmítá přes `ServerError(code, i18nKey)` v pořadí: nesoulad verze 4001, chybné
  options 4002, jiný otisk obsahu 4001, zóna zavřená pro údržbu 4010, neplatný token 4004, ban 4008 (moderační profil hned po
  tokenu), neověřený e-mail 4007, cizí, smazaná nebo neexistující postava 4005, chyba DB 4500.
- Vypadlé spojení čeká na obnovení `RECONNECT_WINDOW_S` (20 s), postava se ukládá při odchodu
  a každých `AUTOSAVE_INTERVAL_S` (60 s).
- Další kódy: 4003 `rate_limited`, 4006 `kicked_duplicate_login`, 4009 `kicked`, jen pro hosty 4011 `guest_full`, 4012 `guest_closed` a 4013 `guest_idle`. Kódy z `ERROR_CODES`
  se kryjí s close kódy Colyseus (4001 = SERVER_SHUTDOWN). Platí jen v odmítnutém joinu nebo ve
  zprávě `error {code, i18nKey}`; po joinu **nikdy** `client.leave(<kód>)`: nejdřív pošli `error`,
  pak zavři spojení (i ban 4008, kick 4009 a údržba 4010).
- Po 4006, 4008, 4009 a 4011 až 4013 se klient sám znovu nepřipojí. 4010 je pro klienta přechodná (obrazovka údržby
  a nové pokusy).
- `contentHash` = prvních 16 hex znaků SHA-256 bajtů `content.bundle.json`; klient ho má zapečený
  (`__CONTENT_HASH__`) a build ho píše do `/content-hash.txt`. V produkci jiný otisk = 4001, jinde jen
  log. Oba image se proto staví z jednoho commitu; před `up -d` to ověří `ops/deploy/check-images.sh`.
- Po joinu server pošle `welcome` (mj. `zone`, `playerSpeedMps`, `runFactor`) a `self {entityId}`
  (vlastní hráč ve `state.players`). Po **každém** `self` (vstup, převzetí, obnovení spojení) server
  znovu pošle stav vlastníka: `run_state`, `sit_state`, `vitals`, `progress`, `stats`, `inventory`, `skills`,
  `cooldowns`, `hotbar`, `chat_status`, `discoveries`, `event_state`, `event_aftermath`, `quest_log`, `encounter_state` a `encounter_fighters` (jen když nějaký souboj běží; po obnovení spojení i běžící `skill_approach`). Klient po každém `self` posílá
  `set_run`, `set_auto_loot` a `set_look` (server je neukládá) a zahodí vlastní sesílání (běžící server pošle znovu).
- Duplicitní přihlášení téže postavy: starší spojení dostane `error` 4006 a zavře se, nové převezme
  entitu. Automatický rejoin klienta posílá `resume: true` a nesmí převzít postavu, kterou hraje jiné
  připojené spojení (4006). Dvě postavy jednoho účtu smějí být online současně.
- `seq` je jeden čítač záměrů klienta (uint32) společný pro `move_to`, `stop`, `steer`, `attack`,
  `skill_use`, `loot_pickup`, `loot_pickup_nearest`, `waystone_travel`, `portal_use` a `npc_interact`.
- AOI: `state.players`, `state.mobs` a `state.loot` (Schema `.view()`, `StateView` na klienta) obsahují
  jen entity ve 3 × 3 buňkách po 32 m kolem vlastní postavy (vždy i ji); `playerCount` počítá všechny. Soukromou entitu má jen klient, kterému patří (viz Soukromý souboj).
  Klíč je id entity (`mobKey(id)`, `playerKey(id)`), jedinečné napříč druhy. `x`/`z` jsou kvantované
  (16 bitů na 0–2048 m, krok 3,1 cm), `heading` 16bitový úhel (0 = +Z, 16384 = +X).
- `PlayerState`: `id, name, classId, x, z, heading, moving, level, hpPct, dead, sitting, appearance,
weapon, offhand, casting, castMs, targetId, bot, worn, answer, ride?, buckles?`. `hpPct` 0–100 (ostatní vidí jen procenta), `sitting` nikdy
  spolu s `dead`, `weapon`/`offhand` = id předmětu ('' = nic), `worn` = oblečení (viz „Viditelná výbava“).
- `MobState`: `id, templateId, nameKey, level, model, color, scale, x, z, heading, moving, hpPct, dead,
aggressive, targetId, rare, casting, castMs, eventMob`. `targetId` = cíl auto-útoku, u tvora i během
  sesílání (0 = nikdo).
  Úrovně a staty server jen promítá ze simulace.
- Veřejný vstup je jen kontejner `client` (nginx :8080): `/ws/` → `server:2567` (bez prefixu,
  websockety), `/api/` → `server:2567/api/` (cesta zůstává), `/health` → server; `/ws/api/` vrací 404.
  `/ws/matchmake/` má `limit_req` (2 r/s, burst 20). Matchmaking vystavuje jen `joinOrCreate`
  a `reconnect`. Klient se připojuje na `` `${location.origin}/ws` `` a volá
  `` `${location.origin}/api/…` ``.
- Server tiká 10 Hz (`TICK_RATE_HZ`).
- **Hlídač spojení** (`rooms/connection-guard.ts`, `docs/modules/host.md`): spojení, na které čeká víc než 4 MB paměti, které do 10 s nepotvrdí vstup nebo pošle `ROOM_REQUEST` či `ROOM_DATA_BYTES`,
  server ukončí jako obyčejný výpadek. Kdo by tyto rámce (`room.request`, `sendBytes`) chtěl použít v klientovi, musí je nejdřív povolit a dát jim limit.
  Websocket bez místnosti a `sessionId` v adrese odmítne `src/transport.ts` (400), nepřevzatý do 30 s ukončí.

### Pohyb, běh a sezení

Před změnou čti: ADR 0007, 0008, 0012, 0016 (běh), 0022 (WASD), 0025 (sezení a dodatek M4.9),
`docs/modules/movement.md` (rychlé hledání má prosté znění v testu, měň obojí), `locomotion.md`, `rest.md`, `client-steer.md`, `client-mouse.md`,
`client-host.md` (tabulka vlastních záměrů); milníky M2, M4.2, M4.5, M4.6, M4.8, M4.9.

**Cesty (`move_to`)**

- C→S `move_to {x, z, seq?, run?}` (10/s), `stop {seq?}` (5/s). Server plánuje A\* na mřížce 0,5 m
  a vlastníkovi pošle `path {seq, tick, speed, points, partial?, retimed?}` nebo
  `move_rejected {seq, reason, i18nKey}` (`invalid`, `out_of_bounds`, `blocked`, `too_far`,
  `unreachable`, `busy`, `detour`, `immobile`). Chyby pohybu nejdou přes zprávu `error`.
- **Dlouhé cesty** (ADR 0048, `balance.movement.route`): vlastní `move_to` dojde kamkoli v zóně. Do 80 m
  vzdušnou čarou a 110 m trasy jedna přesná cesta, jinak hrubá trasa po dlaždicích 8 m
  (`spatial.routeGraph`, staví se při startu zóny) a přesné úseky (64 m nebo 7 s), další se plánuje za
  chůze (`movement.route`). `path.route {x, z, remainingM}` = body jsou jen úsek, `path.extended` = další úsek
  pod stejným `seq` (není to odpověď na klik), bez `route` poslední. Trasa je součást `MovePath`: co cestu
  nahradí nebo zruší, zruší i ji. Zásah (i minutý) ukončí jen trasu, úsek postava dojde a dostane
  `route_ended {seq, reason combat|interrupted, i18nKey}`; znehybnění (pavučina) pošle totéž a zastaví hned. Boj, AI a kořist dlouhé trasy nepoužívají.
  Převzetí postavy a začátek bojového setrvání cestu ukončí (`endOwnWalk`), obnovené spojení ne.
- `unreachable` = cesta neexistuje; `busy` = došel férový rozpočet hledání (kredit uzlů na postavu +
  pojistka zóny na tick, ADR 0008, platí i pro trasu a úseky), zkus za chvíli; `too_far` = trasa nad
  `max_length_m` (4,6 km, v praxi nikdy). Boj a AI: vzdušná čára nad 80 m `too_far`, delší cesta než limit
  `detour`. `partial` a limit 200 m platí už jen pro obsah bez `route`.
- Klient po kliknutí jen ukáže značku a postavou hýbe **až po serverové `path`** (žádná předpověď po
  přímce).

**Běh**

- C→S `set_run {run}` (4/s) a nepovinné `run` v `move_to` a `steer` (server zařadí
  `locomotion.set_run` před pohyb ve stejném ticku; bez pole platí dosavadní záměr). S→C
  `run_state {run, locked}` při každé změně. Běh = `player_speed_mps` 5 × `run_factor` 1,8 = 9 m/s;
  testovací balance serveru a sim drží 1,4, E2E a boti berou rychlosti z `welcome`. Klient běží sám
  (`controls.alwaysRun` výchozí zapnuto, ADR 0055), `R` přepíná na chůzi, `Shift` ukazuje druhou stránku lišty.
- Přepnutí běhu za chůze cestu přečasuje: `path` s `retimed: true`, stejné `seq`, body od aktuální
  pozice, žádné nové A\*, auto-útok neruší. Cesty s explicitní rychlostí (`fixedSpeed`) se
  nepřečasují.
- Každý úder (i minutí) a zásah, rozdaný i schytaný, zamkne běh na `run_combat_lockout_s` (4 s, po konci boje
  jen 1,5 s, viz Boj a moby), respawn zámek zruší. Modul `locomotion` mění jen násobič rychlosti (`setSpeedFactor` se `source`);
  rychlost = základ × Π(`effects`, `gm`, `locomotion`) v rozsahu 0,1–6, na obou stranách přesně výraz
  `composeSpeedMps` (`@ronnage/shared`).

**Klávesy WASD (`steer`)**

- C→S `steer {angle: u16 | null, seq, run?}` (20/s, úhel jako `heading`, `null` = puštěno). Nový `seq` =
  nový záměr, stejný `seq` = heartbeat (každých `STEER_HEARTBEAT_MS` 200 ms, změny slučuje klient na
  ≤ 15/s). Bez heartbeatu server záměr ukončí po `balance.movement.steer_timeout_s` (0,6 s);
  **ukončený záměr heartbeat neoživí**.
- S→C `steer_ack {seq, steps, tick, x, z, active, ended?}` (`released|expired|immobile|superseded`) po
  prvním kroku nového záměru, každé 2 ticky a při konci; odmítnutí přes `move_rejected` (`immobile`,
  `invalid`).
- Řízení ukončí (`superseded`) nová cesta, `stop` i start vlastního útoku (útok a řízení se vylučují),
  smrt `immobile`. Každý nový záměr zruší auto-útok. Převzetí postavy a obnovení spojení zařadí
  důvěryhodný `movement.steer_reset` (nová stránka počítá `seq` od nuly).
- Krok `stepWithCollision` (`@ronnage/shared/steering.ts`) je celočíselný (pozice v 1/1024 m, směr
  z tabulky bez `Math.sin`) a musí zůstat **stejný na serveru i v klientovi**; `SteerPredictor` dělá
  predikci, převinutí a přehrání, skok nad `STEER_SNAP_M` 3 m. Kolizní mřížku klient bere z
  `virtual:ronnage-zone-collision`. Vývojový přepínač odezvy `?lag=<ms>` jen pod Vite dev.

**Sezení a „nejdřív vstát“**

- C→S `sit {sit}` (2/s) → `rest.sit`. S→C `sit_state {sitting, regenFactor, reason?}` (`reason`
  `command|action|attacked|died` jen při změně) a `sit_rejected {reason, i18nKey}` (`invalid`, `dead`,
  `in_combat`; vstát jde vždy). Sednout nejde mrtvé postavě ani v boji (`isInCombat`, okno
  `balance.regen.out_of_combat_s` 8 s, po konci boje 1,5 s); sednutí zastaví auto-útok, cestu i řízení a tiše zruší
  přibližování ke kořisti. Neukládá se (vstup = stojí).
- Regenerace HP i MP vsedě × `balance.regen.sit_factor` (3) přes `vitals.setRegenFactor` se `source`
  `rest`; regenerace = Π(`effects`, `rest`) v rozsahu 1–10.
- Po celou dobu sezení drží `rest` v `movement` zámek `MoveHold` (jen `setMoveHold`, dotaz
  `isMoveHeld`; oddělený od `Immobile`, takže smrt, root a sezení se navzájem neruší). Vlastní
  `move_to`, nový `steer`, útok mimo dosah a přiblížení ke kořisti vrací `held` bez vedlejších účinků
  a **odmítnutý záměr postavu nikdy nezvedne**. Drát nemá nové hodnoty výčtů, jen klíč
  `error.sit_stand_first` (`SIT_STAND_FIRST_I18N_KEY`): `move_rejected immobile`,
  `combat_rejected out_of_range`, `loot_rejected out_of_range`.
- **Jak kdo sedí** (`rules.sitting` v `characters.yaml`, směry končetin, ne úhly): strážce má zkřížené nohy, mág sedí na patách; `stretched` (nohy dopředu) je pro toho, kdo se na něčem veze.
- Útok a dovednost na dosah postavu zvednou (`action`; dovednost na cíl mimo dosah vsedě = `error.sit_stand_first`), zásah i minutý úder (`attacked`) a smrt také;
  sebrání kořisti na dosah ji nechá sedět. Klient vsedě klik na zem, do minimapy ani WASD neposílá,
  útoky a sebrání ano.

### Boj a moby

Před změnou čti: ADR 0009, 0038 (uspávání), 0046 (zranění mobi), `docs/modules/combat.md`, `vitals.md`,
`spawn.md`, `ai.md`, `marks.md`; milníky M3, M4.13, R2.

- C→S `target {entityId | null}` (10/s), `attack {entityId, seq?}` (5/s), `respawn {}` (1/s).
- S→C `combat_events {tick, events: {src, dst, dmg, crit, miss, killed, skill?, heal?, periodic?}[]}` –
  jedna zpráva za tick všem, jejichž AOI obsahuje `src` nebo `dst` (rány soukromého souboje jen jeho hráči); nese i dovednosti, léčení a tiky
  (zdroj 0 = žádný). Jen vlastníkovi: `vitals {hp, maxHp, mp, maxMp}`, `auto_attack {target | null,
reason?}`, `combat_rejected {action, reason, i18nKey}` (`invalid`, `not_found`, `out_of_range`,
  `not_attackable`, `target_dead`, `dead`, `not_dead`), `died {killerId, killerNameKey?, killerName?, hazard?}`.
- Auto-útok dojde na dosah (`attack_range` + 0,5 m) přes `planMove` a seká každých `1 / atk_speed` s;
  ruší ho `move_to`, `steer`, `stop`, sednutí, smrt cíle nebo útočníka. PvP není.
- Mrtvý hráč (`dead`, hp 0) se nehne (`immobile`), dokud nepošle `respawn` → plné HP/MP na bodu
  oživení (viz Svět a cestování). HP/MP se ukládají při odchodu a autosave; kdo odejde mrtvý, vrátí
  se živý na spawnu. **Moby se nikdy neukládají.**
- **Konec boje hráče** rozhoduje jediné místo, `vitals/fight.ts` (`isInCombat`, `isFightOver`): 8 s od posledního úderu, ale jen
  `balance.regen.fight_over_s` (1,5 s, i zámek běhu), když proti postavě nic živého nebojuje. Boj drží útok nebo sesílání z kterékoli
  strany, jed a **zraněný živý tvor**, se kterým si v těch 8 s vyměnila ránu (i leknutý nebo cestou domů). Nový důvod přidá
  modul přes `registerFightSource`. Mobům platí vždy 8 s, klient vlastní čas nemá.
- Odchod v boji (dokud platí `isInCombat`) spustí combat-logout linger: postava ve světě
  setrvá, room ji uloží hned na jeho začátku.
- `ZoneRoom.onCreate` zařadí systémový příkaz `spawn.populate {zoneId}` (actor null); respawn
  (`respawn_s` z obsahu, mrtvola `balance.spawn.corpse_s`) a AI pak řeší sim. Nečinní mobové daleko
  od hráčů se uspávají (`balance.ai.dormancy`).
- Skládání statů: základ (třída, úroveň) → výbava v `derivePlayerStats(cls, level, rules, gear)` → buffy
  a debuffy `applyModifiers` (`vitals.effectiveCombatStats`). `CombatStats.critChance` mají jen hráči
  (moby berou `balance.combat.crit_chance`). Vzorec poškození `resolveAttack`.
- Mob: `rank normal|rare`, `ai.pack_call`, `ai.flee`, `ai.leash_reset`, `skills`; vzácný mob přes
  `rare {mob, chance, after?, lair?}` u spawnu zóny (`after` = nejpozději po tolika zabitích lovce, viz Úkoly; `lair` = vlastní kout,
  kde žije mimo sloty, takže lovišti nikoho nebere, náhodou nejvýš jeden). **Silný tvor v úžlabině musí žít mimo dosah lovců slabších**
  (`valley-lairs.test.ts` v `tools/sim-runner`).
- **Obyčejný mob se nikdy nevyléčí naráz**, jen regenerací (`balance.regen.mob_hp_pct_per_s`, po
  `out_of_combat_s` bez zásahu). Živý boj sleduje až do `leash_range × balance.ai.chase.max_leash_factor`,
  pak jde domů zraněný a zásah do `leash_range` ho vrátí do boje. `ai.flee` je leknutí: nejvýš jednou za
  boj, `distance_m` ≤ 12, pak se vrátí k útočníkovi; auto-útok hráče se kvůli němu neztratí.
- Silný mob (`rank: rare` nebo `ai.leash_reset: true`, rozhoduje jen `resetsOnLeash`) se za `leash_range`
  vzdá, vyléčí naplno a cestou domů ignoruje zásahy (jde-li domů jen proto, že nepřítel padl, zásah ho vrátí do boje). Smrt jednoho ani dvou ze skupiny boj neruší: mob jde po dalším, kdo do něj bije (`nextAttackers`, M6.4). Nová elita s `rank: normal` **musí** mít
  `leash_reset: true`; silný mob nesmí mít `ai.flee`. Stejně se vyléčí i obyčejný mob, který vzdá boj
  s hráčem aspoň o `chase.evade_level_gap` (3) úrovně slabším, když na něj `evade_after_s` (4 s)
  nedosáhl (střelba z nedostupného místa, vodění pomalého moba; `shouldEvade`). Dohratelnost bojů hlídá `hunt.test.ts`
  v `tools/sim-runner` nad skutečným obsahem.
- **Lidští nepřátelé** (R2.2, `docs/milestones/R2.md` §11–§14, `docs/modules/client-render-world.md`): `appearance.model: person` potřebuje `appearance.person` (bez vlastní zbroje i `person.simple`, jinak by nosil první oblečení hráčů; hlídá test), klient je pozná podle
  `templateId` v `RenderCatalog.people`. Stojí ve dvojicích ve třech táborech (`ASH_CAMPS`, dva řádky `zone.spawns` se stejným středem, poloměr 1 m, `respawn_s` 60). Kdo patří
  k tlupě, říká jen `isSameBand` (`ai.pack_call.band`), `ai.wander_m` = jak daleko se od domova toulají, `ai.skill_gap_s` = pauza mezi dvěma dovednostmi. **Poražení utíkají** (`defeat: flee`,
  jen obraz klienta, server říká `dead` jako vždy) a žádný text neříká, že někdo umřel. Boti na ně neútočí. Dohratelnost hlídá `camps.test.ts`.
- **Země, která zraní** (M4.18, ADR 0070, `docs/modules/hazards.md`): druh země z `balance.hazards.grounds` (dnes `ember`) pálí
  hráče všude, kde leží, moby nikdy. Je to **zranění bez boje** (`vitals.applyDamage(…, hazard)`: žádný `CombatClock`, zámek běhu ani
  zásluha), kdo nemůže jednat (výpadek, vstup, oživení, přesun, pavučina a jiné znehybnění), je chráněný (`hazards.shelter`, `Immobile`). S→C `hazard_state {hazard | null}`,
  `combat_events` s `hazard`. Kliknutá cesta ji obchází cenou (`path_cost_m`, `movement/ground.ts`), nikdy zdí; klávesy a predikce o ní nevědí;
  tvor s `hazard_proof` ji neobchází. Dohratelnost bojů v kotli hlídá `crater.test.ts`.
- **Útoky ohlášené na zemi** (R2.1, ADR 0088, `docs/modules/marks.md`): dovednost s `ground`. Plocha se od začátku sesílání nehne a na konci zasáhne každého z druhé strany,
  kdo je uvnitř; na cíl ani dosah se neptá, nemine a není kritická. **Kdo ji vidí, stihne odejít:** nejkratší varování počítá `fairWarnMs` (hlídá `content:check`), tvor ji
  nepoloží přes toho, komu cestu ven zavírá zeď nebo jiná plocha (`isFairMark`), a ušetřený je, kdo při plnění kdykoli nemohl jednat (`Immobile`, `HazardShelter`).
  Proto **žádný tvor hráče nezpomalí** a pavučina s plochou nikdy nepatří jednomu tvorovi. Rána je boj, hořící zem po ní (`ground.leaves`, `hazards.addPatch`) ne.
  Tvor smí sesílat jen `ground` nebo `interruptible`; při sesílání nemá auto-útok, `ai` se proto nejdřív ptá `castingOf`. S→C `ground_mark`, `ground_mark_end` podle AOI
  a po každém `self` (funkce serveru `fights`). Mají ji silní tvorové, někteří Popeláři, strážce na Hlásce
  a past mága.
  Kdo z plochy odešel, bije dál sám (`skills/step-aside.ts`): nový vlastní záměr hráče patří i do jejího seznamu zapomínání. Poctivost hlídá `marks-fair.test.ts`, souboje `marks-balance.test.ts`;
  skript, který umí uhýbat, je `dodge` v `duel.ts` a `party.ts`.
  **Klient:** co na zemi leží, kdo co sesílá a jaký má postava štít, drží čistý kód `apps/client/src/fights` a ostatní se ptají jen `FIGHTS`; výplň končí o jednu změřenou cestu tam a zpět dřív.
  Kreslí je vrstva `render/ground-marks` na každé kvalitě stejně. Kdo v nepřátelské ploše sedí, vstane klávesou, ťuknutím i páčkou (`App.getUp`), jinde platí „Nejdřív vstaň“.
- **Kůry a žár** (V1, ADR 0096, `docs/milestones/V1.md`, jen v souboji z `content/encounters`): rána s `ground.hardens` nechá na zemi kůru, tvar `flood` udeří a pálí každého, kdo na žádné nestojí. **Jestli to někde pálí, říká
  na obou stranách jen `burnsAt`, jestli plocha zasáhne, `strikesAt`** (`@ronnage/shared` `crusts.ts`), nikdy samotné `insideMark`. Souboj s `asleep: true` existuje jen pro správu, roli čte server z databáze.
  Útok ani dovednost mimo dosah postavu z kůry neodvede, dokud je kolem žár (`registerApproachHold`), vlastní krok ano. Rána během žáru padne, jen když je vidět kůra, která tam bude
  ležet i při dopadu (`hurtingGroundBy`). Souboj může skončit uprostřed průchodu všemi postavami: čí co je, čti před ním. Jestli je sen dobrý souboj, říká `dreams.test.ts` v `tools/sim-runner`: měň obsah, ne pásma.
  **Klient:** kůra je jediná plocha s výškou (`render/ground-marks/crusts.ts`, žár `flood.ts`) a nic bezpečného nesmí nikdy vypadat, že hoří; kdo kreslí postavu, přičte `raisedAt`. „Na kůru!“ patří prvním třem žárům postavy (`FightWords`).
  Spící souboj ukáže místo jen roli správy z `chat_status`, tělo a věc snu říká `DREAMS` (`figures/mob-dream.ts`).
- **Soukromý souboj** (R2.4, ADR 0090, `docs/modules/encounters.md`, `client-encounters.md`, obsah `content/encounters`): strážce na Černé Hlásce patří jedné postavě (`Private`), pro ostatní
  neexistuje (`not_found`). **Kdo hledá podle vzdálenosti nebo strany, ptá se `mayMeet`; kdo přidá zprávu nebo pole o tvorovi, ráně či ploše, spustí `apps/server/test/private.test.ts`.** Kdo prochází
  něco pro každou postavu, oddělí soukromé věci předem (`patchesByCharacter`).
  Zavolá ho jen postava s otevřeným cílem `encounter`, nejvýš 8 naráz (z jednoho účtu 2), mimo `MAX_ZONE_MOBS`; nic se neukládá, prohra nic nestojí. Vede ho systém `encounters.lead` podle fází v obsahu, ne `ai`. Při výpadku
  spojení do něj nikdo neudeří a útok i sesílání postavy skončí. Než tvor vstane (`prelude_s`), odpovídá útok i dovednost klíčem `error.target_not_risen`. `damage.hp_share` a `ground.at: near` smí jen dovednost souboje. Jestli je to dobrý souboj, říká `guardian.test.ts`: měň obsah, ne pásma.
  C→S `encounter_start {id}` (1/s), S→C `encounter_state`, `encounter_rejected`, `encounter_fighters` (kdo další na dohled bojuje, nikdy s čím). V klientovi má pruh souboje místo událostí
  (`EVENT_BANNER_PLACE`) a bezpečné místo je vidět na každé kvalitě. `defeat: fade` = poklekne a zhasne, žádný text neříká, že umřel.
- **Kůže, ticho, provazy** (HN a PV1, ADR 0103, `docs/milestones/HN-PV1.md`, obě zkoušky spí): nepovinná slovesa souboje `skin`, `drops`, `special.hush`, `special.from` (plochy ze zdí bez sesílání), `draughts`, `level: caller` s řádkem čísel pro každou úroveň až ke stropu hry.
  **Hluk je jen nový krok nebo nová dovednost, zatímco tvor poslouchá**: dřívější chůzi zastaví server, útok čeká (`registerAttackHold`). Kdo přidá pohyb, který hráč nechtěl, nebo útok, který se spustí sám, podívá se do `encounters/hush.ts`. Provaz se tahá `quest_use`, jako jediná věc i v boji.
  Co ublíží, je vždy dovednost, i když ji nikdo nesesílá. Úroveň tvora říká `mobLevelOf`, ne šablona. Soubojů smí být v obsahu 16.
  **Kde se počítají lektvary (`draughts`), nedorazí k bojujícímu ani cizí léčení, štít a posila:** nová dovednost pro přítele se ptá `mayHelp` (`vitals/aid.ts`). Útok, který se rozjede sám, jde přes `attackOnceClear`: nikdo sám nevejde do plochy, která se plní.
  Jestli jsou to dobré souboje, říkají `nobody.test.ts` a `listener.test.ts`: měň obsah, ne pásma. **Mága s počítanými lektvary měř i s many**, je pro něj cennější než léčení.
  **Klient** (`features/trials`, `client-encounters.md` „Zkoušky“): ticho je vidět bez zvuku a na každé kvalitě (rám stránky `ui/trials/silence.ts`), držené klávesy a páčku pustí klient sám o cestu na server dřív (`handsOff`). Před tažením provazu nikdy neposílej `stop`. Žádné slovo, jmenovka ani `F` nesmí volat hráče do ohlášené plochy.
  Kruh pod lustrem nesmí vypadat jako útok. Těla obou říká `encounters/trial-mobs.ts`, otevřenou kůži `skin-state.ts`.

### Postup, inventář a kořist

Před změnou čti: ADR 0010, 0027 (inventář a ledger), 0028 a 0035 (kořist), 0021 (bez pay-to-win),
`docs/modules/progression.md`, `inventory.md`, `loot.md`, `client-inventory.md`; milníky M4, M5, M4.10.

**Zkušenosti a úrovně**

Konec souboje je až klidné ohniště (`waitsForThings`), ne poslední rána; nebe, lem ohně i maják řídí `features/encounters`.

- XP dostane ten, kdo moba dorazil (`spawn.mob_killed`), podle `killReward` s modifikátorem rozdílu
  úrovní; strop úrovně `balance.xp_curve.max_level` 23, level-up (i o více úrovní) přepočte vlastnosti
  a doplní HP/MP, postih XP za smrt je 0. XP vždy jen přes `progression.grantXp`.
- S→C (jen vlastník, po spawnu a při změně) `progress {level, xp, xpToNext, sp}` (`xp` uvnitř úrovně,
  na stropu `xpToNext` 0), `stats {level, attributes {str, dex, con, int, wis, will}, maxHp, maxMp,
patk, pdef, matk, mdef, atkSpeed, critChance, attackRange}` (efektivní čísla včetně výbavy a buffů),
  `xp_gain {xp, sp, source}`, `level_up {level}`. Úroveň, XP a SP se ukládají s HP.
- `balance.progression.xp_to_next` má `max_level − 1` hodnot (`round(100·L^2.4)`), content-build hlídá
  délku a růst.

**Inventář: rozhoduje DB**

- Sim jen plánuje a pak použije: příkaz (`inventory.equip|unequip|move|destroy|use`,
  `loot.pickup|pickup_nearest`, systémový `inventory.grant`) vydá `inventory.mutation_requested`, server
  (`rooms/zone-inventory.ts`) provede **jednu** transakci `InventoryRepository.apply` a vrátí systémový
  `inventory.commit` (ok s `revision`, nebo `conflict`, `already_claimed`, `invalid_state`,
  `not_found`, `db_error`). Žádný optimistický stav, jedna čekající změna na postavu (jinak `busy`).
- Výsledek každé změny počítá jediná čistá funkce `applyInventoryOps`
  (`packages/shared/src/inventory.ts`) v simu, paměťové i Drizzle implementaci. Sloty `bag:<n>`
  a `equip:<right_hand|left_hand|head|chest|legs|hands|feet>`.
- **Sady výstroje** (R2.4, ADR 0092): `content/sets.yaml`, bonus sčítá jen `gearBonusOf(items, catalog, sets, buckles)`, slova o něm (i v odměně úkolu) píše jen
  `inventory/tooltip-model.ts`. Kus sady se nikdy neprodává ani nepadá (hlídá `content:check`).
- **Přezky** (V3, ADR 0097, `docs/modules/buckles.md`, `docs/milestones/V3.md`): stupeň patří postavě a místu, ne kusu, a leží v `InventorySnapshot.buckles` pod toutéž revizí; kdo skládá obraz inventáře, předá je
  (chybějící = žádné). Kalí se `buckle_temper` u osoby s `buckles: true`, vždy přesně o další stupeň (`temperedBuckles`), jedna transakce s důvodem `temper`, po `db_error` se čte znovu. Boti a postavy pod 20 je nemají.
  **Spí** (`balance.buckles.enabled: false`), dokud V2 nedá zrnka: žádná záložka, zpráva ani pole stavu. Nová sada se se starou porovnává se stejnými přezkami.
  Klient (`docs/modules/client-buckles.md`): záložku kreslí funkce `smith`, uhlíky stupně III na všech postavách jsou jedno volání (`render/buckle-glow.ts`).
- Transakce: `SELECT … FOR UPDATE` řádku postavy, `inventory_version` = očekávaná revize (**nikdy**
  `version`, ta patří ukládání pozice a HP), u kořisti `INSERT loot_claim` (klíč
  `<instance roomu>:<entita>`), přesun přes dočasné sloty `tmp:<id>`, řádky `item_ledger` se společným
  `tx_id`, `currency`, `inventory_version + 1`. Chyba DB = `db_error`, nikdy výjimka; transakce přesto
  mohla projít, proto se batoh čte znovu (`ZoneInventory.reload`, nepovedené čtení opakuje automatické ukládání).
- `item_ledger` je jen pro přidávání (trigger odmítne UPDATE/DELETE/TRUNCATE) a nemaže se; součet
  ledgeru = držené předměty a zlaťáky (`inventory verify`). Přeskládání batohu se nezapisuje.
  `loot_claim` se uklízí po `LOOT_CLAIM_RETENTION_DAYS` (7).
- `ZoneInventory.runExclusive(characterId, task)` zařadí úkol do řady transakcí postavy (M6.1). **Nikdy ho
  nevolej uvnitř jiného úkolu téže postavy**, čekal by sám na sebe.
- Startovní výbava se udělí jednou při `load`, když je `starter_kit_at` null. Měna je `currency.gold`.
- C→S `item_equip {instanceId}` (5/s), `item_unequip {slot, toSlot?}` (5/s), `item_move {from, to}`
  (8/s), `item_destroy {instanceId}` (2/s), `item_use {instanceId}` (4/s); všech pět, tři zprávy `shop_*`, čtyři `chest_*`, `buckle_temper` a `quest_turn_in` navíc sdílí
  `INVENTORY_MUTATION_RATE_LIMIT` (2/s, nárazově 6, klient ho zrcadlí).
- S→C (jen vlastník) `inventory {revision, bagSlots, currency, items}` (i po resynchronizaci),
  `inventory_delta {revision, reason, upserted, removed, currency?, gained?}` po každé potvrzené
  transakci (**revize bez mezer**), `inventory_rejected {action, reason, i18nKey, params?}`.
- Převlékání a zpětný odkup mají společný rozpočet řádků ledgeru **na účet** (240 naráz, 1 za 2 s, `inventory/ledger-budget.ts`, pak `too_fast`; odkup platí i za svůj prodej). Nový způsob, jak zapisovat řádky ledgeru zadarmo, potřebuje také svůj. Host má jeden přísnější na všechno i s truhlami.
- `balance.inventory`: 40 slotů, stoh 999, společné čekání použití 10 s.

**Kořist na zemi**

- `LootState {id, itemId, nameKey, rarity, qty, x, z, ownerId, isProtected, expiring}`; chráněný drop má
  `ownerId` = aktuální entitu vlastníka (0, když není v zóně), nechráněný 0 = kdokoli.
- Právo má hráč s největším poškozením, které si mob ještě nevyléčil (regenerace podíly poměrně
  zmenšuje; shoda: kdo ho dosáhl dřív; bot serveru až po každém skutečném hráči), po `protect_s` (10 s), pak kdokoli;
  zmizí po `despawn_s` (15 s), `expiring` se zapne jednou v `despawn − expiry_warning_s` (5 s).
- Před dropem vydá `loot` událost `loot.kill_shares` (podíly na poškození, i u moba bez dropu).
- Drop se hází vlastním Rng proudem na kill (ostatní náhoda beze změny). Server seed odvozuje
  z tajného klíče místnosti (`SimContext.keyedSeeds`, HMAC-SHA256), který se **nikdy neloguje ani
  neposílá**; bez klíče (testy, `sim:run`) `lootSeed(seed, tick, mob)`.
- C→S `loot_pickup {lootId, seq?}` (5/s), `loot_pickup_nearest {seq?}` (4/s), S→C
  `loot_rejected {lootId, reason, i18nKey, auto?}`. Sebrání do `pickup_range_m` (2,5 m), dál až do
  `approach_max_m` (30 m) postava nejdřív dojde, nejbližší do `nearest_radius_m` (12 m).
- Automatické sbírání (`loot.auto_pickup`, výchozí zapnuto, C→S `set_auto_loot {on}` 2/s): kořist, kterou
  postava smí vzít, do `auto_pickup_radius_m` (3,5 m), nejvýš jedno nárokování na postavu a tick,
  stejnou transakcí jako ruční. Nikdy nechodí, nezvedá ze sezení, neruší útok ani sesílání.
- **Hráč má přednost před automatem:** automatické nárokování je změna na pozadí
  (`isBackgroundPending`); příkaz hráče, který přijde během něj, se neodmítne `busy`, ale počká
  (`DeferredIntent`, `LootDeferred`, nejvýš jeden, druhý = `busy`) a spustí se dřív než další
  automatické nárokování. Selhání automatu v DB (`LootState.autoFailed`) se pro tu dvojici postava–kořist
  už automaticky neopakuje (po `conflict` jen do nového načtení batohu); ruční sebrání dál funguje. Selhání i plný batoh (`inventory_full`) se hlásí
  s `auto: true` jen jednou na dvojici.
- content-build hlídá `pickup_range_m ≤ auto_pickup_radius_m ≤ nearest_radius_m`,
  `expiry_warning_s < despawn_s`, `protect_s < despawn_s`.

### Lidé, rozhovory a obchod

Před změnou čti: ADR 0049, 0050, `docs/modules/npc.md`, `shop.md`, `client-npc.md` (okna, klávesy),
`client-ledger.md` (společné díly oken), `client-render-world.md` část „Lidé“; milník M6 (`docs/milestones/M6.md`,
nejdřív „Step 0 result“ a výsledky stupňů; okna `M6-UI.md`).

- NPC je **statický obsah, ne entita** (`npc.<jméno>`, umístění `zone.npcs`): bez stavu ve Schema, AOI
  a kolize. Rozhovor vede server (`NpcSession`): vyhodnotí podmínky a pošle uzel s viditelnými volbami.
- **Kdo chodí (M6.5, ADR 0085, `docs/modules/walkers.md`), není entita:** jeho místo je funkce času světa a trasy z content-build (`walks.ts`). Vzdálenost
  k člověku měř vždy přes `placeFor(ctx, postava, npcId)` (kdo stojí jinde po příběhu, stojí tam jen pro toho, kdo ho dohrál; `placeOf` jen bez postavy), nikdy z `zone.npcs`. Přijatý klik ho zastaví v tomtéž ticku, nejdéle na 3 min (`walked_on`, `walking_on`). S→C `walkers`, `walker_state`.
  V klientovi se na místo ptej jen `WALKERS.placeOf` (`WalkerStore`), nikdy `x`/`z` z průvodce; nohy jdou podle ujitých metrů, obsah chodí 1,4 až 1,7 m/s.
  Chodí šest lidí (Květa s oslicí a obchodem, Bohouš s úkolem, Vilém, Tonka, Slávek a Lampert po hradbách Strážova): zastávka 8 m od každého stojícího, bez sukně, zástěry, hole a kopí.
- C→S `npc_interact {npcId, seq?}` (3/s), `npc_choose {npcId, node, option}` (4/s), `npc_close {}` (2/s),
  `shop_buy {npcId, itemId, qty ≤ 99, total}` (4/s), `shop_sell {npcId, lines ≤ 40, total}` (3/s),
  `shop_buyback {npcId, entryId}` (3/s). `total` = cena, kterou hráč viděl.
- S→C (jen vlastník) `npc_dialogue`, `npc_closed {npcId, reason}`, `npc_rejected {npcId, reason, i18nKey,
seq?}`, `shop_open`, `shop_buyback_list`, `shop_rejected {action, reason, i18nKey, params?}`; po
  `price_changed` přijde nový `shop_open`. Úspěch je běžné `inventory_delta` s důvodem `shop_buy|shop_sell|shop_buyback`.
- Rozhovor do `talk_range_m` 2,5 m, ze 40 m postava dojde sama, za 6 m končí (`left`). Ukončí ho i zásah
  (i minutý; ne v super režimu s nekonečným zdravím), vlastní útok, cesta kamenem a smrt; v boji začít
  nejde. Otevření zastaví chůzi (i dlouhou trasu), útok i sesílání. Klient zavře okna při každém `self` a při opuštění světa, server zařadí `npc.cancel` při
  převzetí, obnovení spojení, bojovém setrvání a údržbě.
- **Každý obchod je jedna transakce InventoryService**, `source_ref` = id NPC, nic optimistického. Příkaz
  hráče počká na automatické sbírání, vlastní čekající změna = `busy`. Každý odmítnutý obchod má právě
  jednu odpověď z události `shop.rejected`; `ZoneNpc` jiné zdroje záměrně nečte.
- Zpětný odkup: posledních 10 prodaných řádků v paměti simu podle id postavy (15 min po odchodu, restart
  ho zahodí), mění se jen při `inventory.committed`. Klíč `buyback:<instance roomu>:<položka>`
  v `loot_claim` = nejvýš jednou.
- Ceny jen z `@ronnage/shared` `shop.ts` (`balance.shop.sell_factor`, `price_factor` obchodu 1–2). Kdo
  přidá obchod mezi hráči nebo sklad, musí znovu projít startovní výbavu a výkupní ceny (ADR 0050).
- Hromadný prodej (`ui/shop/sale-list.ts`, košík `ShopDesk`: instance a kusy) je jedno `shop_sell`. Co potřebuje **běžící** úkol
  (`NeededItems`), do soupisu nejde, vzácné věci jen ručně a s otázkou.
- **Klient** (`apps/client/src/{npc,shop}`, `ui/{npc,shop,ledger}`, `render/npcs.ts`): mluvit = levý i pravý klik
  na postavu nebo jmenovku a `F` nebo mezerník (akce `pickup`, jen když do 6 m neleží vlastní kořist). Id výběru je `-1000 − index`
  a nikdy nejde na server. Zapojení drží `features/npc/feature.ts`; vlastní záměr hráče jde vždy přes `intents.start(druh, …)`
  (`host/intents.ts`), cestu k postavě pak ukončí hostitel. Rozhovor slyší jiná funkce přes token `NPC_TALK`.
- Rozhovor, obchod, Úkoly, síň slávy, okno Postava a kniha dovedností se vylučují (společný slot `.hud__character-slot`); panel
  cestovního kamene je pod nimi skrytý. V rozhovoru jsou `1`–`3` vždy záložky „Úkoly“, „Obchod“, „Zeptat se“, `4` „Úschova“ jen u správců truhel a `5` záložka jiné funkce (`NPC_TALK.registerTab`, jeden člověk má nejvýš jednu: „Přezky“ kovář, který je kalí, „Odpověď“ Alžběta tomu, kdo odpověděl; čísla se nikdy nepřečíslují; i nad stránkou úkolu a odpovědí; jen obraz skupin `DIALOGUE_GROUPS`, server o nich neví), řádky čísla nemají; v obchodu čísla zůstávají liště a `I`
  dá fokus do batohu. Šipky hýbou světlem, `F` a mezerník stisknou řádek se světlem nebo zlaté tlačítko úkolu jako `Enter` (ne podržené, ne
  do 250 ms po novém uzlu, stránce nebo záložce; tatáž pojistka platí i pro klik a prst), v obchodu `F` nedělá nic. `Esc` i `×` v obchodu zavřou obchod i rozhovor. Okna staví z dílů `ui/ledger` (rozměry `.rl-frame.<okno>`, jen container
  queries, žádný druhý WebGL kontext: v oblouku je malovaný portrét). Vypnuté tlačítko okna je `aria-disabled`
  (`setOff`), nikdy `disabled`: fokus by spadl na stránku a další `Enter` by obchodoval.
- Fakta pro podmínky rozhovoru dodává `registerDialogueFacts(world, provider)`, podmínka `quest_open` = úkol ještě není hotový, podmínku `event: {id, step? | aftermath?}` (co se děje v okolí) čte `chain-facts.ts` z událostí; `first_visit` je jen
  v paměti zóny. Příjmy a ceny hlídá `economy.test.ts` v `tools/sim-runner`.

### Truhly

Před změnou čti: ADR 0083, `docs/modules/chest.md` (databáze, simulace, server), `client-chest.md` (okno, svět).

- Správce v každé osadě (`npc.chest: true`) otevírá truhlu postavy a společnou truhlu účtu, 48 míst každou. Zlaťáky jen ve společné, **ukládá se do ní od 5. úrovně**, brát jde hned
  (jinak by se vyplatilo zakládat postavy a vyprodávat je, `chest-economy.test.ts`). Boti truhly nemají. `balance.chest.enabled: false` je celé skryje, obsah zůstane.
- **Přesun nic nevyrobí ani nezničí:** jedna transakce batoh ↔ jedna truhla přes `applyChestOps` (součet každého předmětu i peněz musí dát nulu). Zámky vždy `character` → jeden `item_chest`,
  nikdy řádek účtu. Věc si nechá id. `db_error` neznamená, že se nic nestalo: pravdu řekne až nové čtení.
- **Každý součet `item_ledger` za postavu potřebuje `chest_id IS NULL`.** Přechod má dva řádky se stejným `tx_id`; rozpočet knihy je na účet.
- C→S `chest_put`, `chest_take` (3/s), `chest_move` (4/s), `chest_sort` (1/s), klik na truhlu = `npc_interact {open: 'chest'}` (bez pozdravu). S→C `chest_open`, `chest_delta` (**vždy až po
  `inventory_delta`**), `chest_rejected` (`action: 'open'` = truhly nejdou přečíst). `chest.load_requested` musí server vždy zodpovědět.
- Volba `kind: chest` (v klientovi čtvrtá záložka „Úschova“, otevírá hned jako obchod) je v **každém uzlu** rozhovoru správce hned za obchodem, správce nechodí; hlídá `content:check`.
- Klient: okno je host rozhovoru (`NpcViewPart`) a nese třídy i styl obchodu, změna `ui/shop/shop.css` se týká obou. Co hráč nakliká během čekání, jde jako jedna dávka (`ChestNet`).
  Truhla ve světě je vrstva `render/chests.ts` (id −100 …) na místě z `chestPlace`; `F` patří vždy člověku. Kdo přesune správce, jeho souseda nebo trasu chodce, spustí `chests.test.ts`.

### Dovednosti a lišta akcí

Před změnou čti: ADR 0031, 0032 (uložení lišty), 0036 (předměty na liště), 0072 (základní akce), `docs/modules/skills.md`, `bar.md`,
`effects.md`, `client-skills.md`, `client-hud.md`; milníky M7, M4.9, M4.10.

- Obsah `content/skills/*.yaml` (`SkillSchema`: `icon` z `SKILL_ICONS`, `target self|enemy|ally`,
  1–4 `effects` podle `kind`: `damage`, `heal`, `buff`, `debuff`, `dot`, `hot`, `taunt`); třída `skills`
  určuje pořadí knihy. Nová třída jde čistě přes YAML (test `new-class.test.ts` v `tools/sim-runner`).
- Vzorce v `packages/shared/src/skills.ts`. Efekty se obnovují, nevrství, strop
  `max_effects_per_entity` 12, root = `Immobile` od `effects`.
- `skills.use` kontroluje v pořadí `SKILLS_ERRORS`. Globální přebíjení 1 s + přebíjení dovednosti.
  Sesílání přeruší vlastní pohyb, smrt a ztráta cíle, **ne zásah**; mana se platí až na konci sesílání.
  `combat.target {null}` vydá `combat.target_cleared` a sesílání pak auto-útok neobnoví.
- **Dovednost na nepřítele mimo dosah** (M4.16, jen hráč, `balance.skills.approach_max_s` 15): postava k cíli dojde
  a dovednost použije (`skills/approach.ts`, systém `skills.approach`; hledání cesty sdílí s auto-útokem
  `combat/approach.ts`). Globální přebíjení a mana se kontrolují až na místě. Tiše to zruší každý jiný vlastní záměr
  (pohyb, `stop`, útok, jiný cíl, jiná přijatá dovednost, sednutí, cestování, předmět úkolu) a smrt; bez cesty, za
  `max_target_distance_m` nebo po vypršení času přijde dosavadní `out_of_range` a přerušený auto-útok pokračuje. Po
  dovednosti útočí postava na její cíl, ne na předchozí. Nový modul s vlastní chůzí nebo
  sesíláním ji musí ukončit na `skills.approach_started`. `self`, `ally` a mobové beze změny.
- **Rozběh, přeskok, podmínka (R2.2):** co má dovednost proti cíli právě teď, říká jen `targetRefusal` (`too_close`, `no_run`, `not_yet`); odmítnutá nic nestojí. Rozběh hráče
  (`dash`) je jeho cesta k cíli: i na dosah ho ohlásí `skill_approach` před `path` a `null` po ní, auto-útok jde s ním, nový směr kláves ho neruší. `blink` ukončí chůzi i auto-útok, držené
  klávesy vedou dál z nového místa, ostatním ho řekne S→C `blinked`. `ground.pulses`: po první ráně leží nová plocha s vlastním id až do poslední. Tvor nesmí mít `blink`, `jump` ani `pulses`.
- Do DB se nic z toho neukládá, ale běžící cooldowny přežijí odchod a návrat (room je po spawnu vrátí
  důvěryhodným `skills.restore_cooldowns`; restart je ztratí).
- C→S `skill_use {skillId, targetId?, seq?}` (5/s; klient dává `seq` jen dovednosti na nepřítele). S→C (jen vlastník)
  `skill_approach {approach: {skillId, targetId, seq} | null}` (před `path` se stejným `seq`), `skills {known}`,
  `cooldowns {gcdMs, gcdTotalMs, entries}` (relativní), `skill_rejected {skillId, reason, i18nKey, seq?}`,
  `cast` / `cast_end`, `effects {entity, list, moveFactor?}` (vlastní postava a vybraný cíl, dokud je
  v AOI klienta).
- Lišta je funkce serveru (`features/bar`, `docs/modules/bar.md`), ne sim: C→S `hotbar_set {slot 0–19, entry}` (4/s), `entry`
  = `{type: 'skill', id}` | `{type: 'item', id: item.<snake>}` | `{type: 'draught', id: 'healing'|'mana'}` (nejlepší lektvar, který
  postava nese a smí pít; vybírá klient přes `bestDraught`) | `null` (`{type: 'action', id: 'attack'|'sit'}` jen dokud leží na uložené liště); S→C `hotbar {slots}` i po každém přijatém zápisu a po nových dovednostech, `hotbar_rejected {slot, reason, i18nKey}`
  (`invalid`, `slot_out_of_range`, `not_class_skill`, `not_usable`, `basic_action`, `unavailable`).
- **Útok a sednutí nejsou na liště**, mají vlastní dvě tlačítka vlevo od ní (`ui/basic-actions.ts`) s právě přiřazenou klávesou; nejdou
  přesunout, odebrat ani přepsat a kniha je jen popisuje.
- `balance.skills.hotbar_slots` 20 = dvě stránky po deseti (`HOTBAR_PAGE_SLOTS`, pozice = stránka × 10 + klávesa), protokol i tabulka dovolují právě 20;
  kód musí fungovat pro libovolnou hodnotu. Stránku mění přepínač `1 | 2` a držený `Shift` (`skills/bar-pages.ts`).
- Tabulka `character_hotbar (character_id, slot, type action|skill|item|empty, ref)`: bez řádků =
  výchozí lišta (`defaultBar` v `@ronnage/shared`: 1–5 dovednosti, 7 a 8 nejlepší lektvar, zbytek prázdný), `draught` se ukládá jako
  `type action, ref draught_<druh>`. Zápis celé lišty v transakci, zápisy za postavu po sobě. Selhání načtení = výchozí lišta, nikdy chyba vstupu.
- **Dovednosti za pátou přijdou na lištu samy, každá jednou** (při vstupu i nové úrovni, i postavě, která tu úroveň dávno má): kolik jich lišta dostala, drží
  `character.skills_offered`, vždy v transakci lišty. V seznamu třídy stojí za pátou podle úrovně, nová vždy na konec.
- **Přetahování v HUD jen přes `ui/drag`** (pointer události, jedna vrstva `WorldHud.drag` pro lištu, knihu i batoh),
  nikdy HTML5 `draggable`: `preventDefault` na `mousedown` slotu ho vypne a Safari při něm nepošle puštění kláves.
  Puštění dál než 24 px od lišty pozici vyprázdní, `Esc` tažení zruší. V posuvné mřížce prst zvedá jen do strany (`finger: 'aside'`),
  od zvednutí se ruší `touchmove`. Změny lišty posílá `skills/hotbar-outbox.ts`
  tempem serveru.
- Předmět na liště jen s `use`; použití = běžné `item_use` prvního stohu šablony v batohu (vybírá
  klient), 0 kusů = šedá, položka zůstane.

- **Přerušení, štít, pasti** (R2.1, `docs/milestones/R2.md` §3): přerušit jde jen sesílání s `interruptible`, stojí celé přebíjení a sesílatel je 2 s ochromený, pak
  8 s odolný. Silného tvora (`isStrongMob`) nic nepřikove, jen zpomalí. Plošná rána hráče zasáhne jen toho, kdo už bojuje, a vybraný cíl. Štít (`vitals/shield.ts`) bere každé zranění
  první; `dmg` i `amount` v událostech je jen ztráta zdraví, `absorbed` vzal štít, a rána, kterou vzal celou, je rána všude (`amount` 0). Kdo hlásí ránu před `applyDamage`, dělí ji `soakOf`.
  Co dovednosti dělají se souboji, hlídá `skills-balance.test.ts`; ruce opatrného hráče drží `HANDS` v `tools/sim-runner/src/duel.ts`.

### Odpovědi a větve (R3)

Před změnou čti: ADR 0093, `docs/milestones/R3.md`, `docs/modules/branches.md`, `client-answers.md`.

- Odpověď (`stay|go`) promění třídě tři stará tlačítka, žádné nepřidá. **Místo** (stará dovednost) nese lištu, `known`, čekání, `skill_use`, `skill_approach` a odmítnutí, **podoba** sesílání, účinky,
  rány a plochy. Ptej se jen `skillFormOf` / `formOf`, v klientovi `buttonOf`. Podobu nejde stisknout ani uložit pod jejím jménem.
- Ptá se úkol `quest.two_shadows` (8. kapitola, úroveň 20, Alžběta) u staré lampy na vrcholu Hlásky (`object: old_lamp`, jeden předmět dvou soubojů): oba stíny (`encounter` s `lends`) půjčí první tlačítko, pak se odpoví. Od první výhry jde souboj zkusit znovu (`free_after`). První odpověď je zadarmo,
  každá další stojí svíčku. Druhé a třetí tlačítko za 25 000 a 50 000 dovednostních bodů učí jen Alžběta (`npc.answers`, záložka „Odpověď“ na `5`, `features/lessons`), v otevřeném rozhovoru; kniha dovedností jen řekne, kam jít. Pravidla drží modul `answers`, klient `features/lamp`. Bez `question` v `content/branches.yaml` to celé spí. Půjčit si odpověď umí i správa (`gm_command answer`,
  na jakékoli úrovni, audit, neukládá se).
- **Bez odpovědi se hra nezmění ani o řádek záznamu.** Boti odpověď nemají. Nová třída potřebuje obě odpovědi a ruce v `tools/sim-runner/src/answers-hands.ts`.
- Odpověď se ukládá přes `QuestXpMarks.setAnswer`, v jednom zápisu s dovednostními body, které stála; ta za svíčku v transakci, která svíčku vezme (`InventoryRepository.apply` s `answer`). Uložení postavy zapíše odpověď jen do prázdného řádku, hodnost vždy. Kdo se vrací,
  tomu platí nejdřív zaplacená svíčka (`paidLate`, `unheard`), pak značky, nakonec řádek (`ZoneAnswers.spawned`).
- **Hodnosti IV až VI** (P6, `docs/milestones/P6.md`) jsou hotové a spí: `open_ranks: 3` v `content/branches.yaml`. Hodnost n + 3 přidá tlačítku hodnosti n **jedno pravidlo** (`deeper`, slova `branch-rules.ts`), nikdy procento. Ptej se jen
  `ruleOf` / `ruleOfKind` (simulace) a `BranchStore.ruleOf` (klient), a to až ve chvíli, kdy na tom záleží; zavřená hodnost čeká uložená celá, správa si půjčí všech šest.
  Nové slovo potřebuje řádek v `RULE_FITS` (`tools/content-build/src/branch-rules.ts`): pravidlo, které se na svém tlačítku nikdy nestane, `content:check` odmítne.
- Runy pro `per_rune` patří nepříteli, na kterého kouzlo letělo; plochy ani skoky řetězu je neodvedou. `skills/memory.ts` a `answers/moments.ts` v klientovi musí držet totéž pravidlo.
- Rovnováhu hlídá `answers-balance.test.ts`, `guardian.test.ts` a souboje se stíny `second-shadow.test.ts`, hodnosti IV až VI `answers-deeper.test.ts` (hodina lovu) a `answers-deeper-strong.test.ts` (silní tvorové): měň obsah, ne pásma. Slova stínů, úkolu a svíčky jsou v `cs.two-shadows.yaml`, větve v `cs.answers.yaml`, karta v `cs.answers-ui.yaml`.

### Úkoly a denní zakázky

Před změnou čti: ADR 0051, `docs/modules/quests.md`, `client-quests.md`, `client-render-world.md` („Úkoly ve světě“),
`docs/milestones/M6.1.md` (nejdřív „Step 0 result“ a výsledky stupňů), vzhled `M6-UI.md`, bible
`docs/world/greenhollow-world.md` kapitoly 5.1 a 10.1 (příběh, hlasy, jak přidat úkol).

- Obsah je nepovinná část `quests` (`content/quests/*.yaml`, texty `content/i18n/cs.quests.yaml`): pravidla
  `rules.yaml`, 37 hlavních (7. a 8. kapitola jsou pro úroveň 20, bez XP, 9. vede od 20 do 23) a 77 vedlejších úkolů, 45 zakázek na 9 tabulích, 51 předmětů ve světě. Nový úkol,
  kapitola či tabule = další YAML bez kódu; `checkQuests` hlídá pravidla. Id úkolů se nepřejmenovávají.
  Nové spawny přidávej na konec `zone.spawns`, jinak se posune náhoda všech mobů. Kam úkol ukazuje, říká
  `hintToward` (`@ronnage/content-schema`): kde postava stojí, jinak první nápověda, nikdy „nejbližší místo“. Jmenuje-li text úkolu jiné loviště, než je nejblíž zadavateli, dostane cíl `kill` nepovinné `near`. Cíl za obloukem ukazuje na oblouk (`quests/quest-ways.ts`).
- **Dostupnost je jedna čistá funkce** v `@ronnage/shared` `quests.ts` (`questAvailability`,
  `contractsOfDay`, `npcMark`, `nextMainQuest`): simulace podle ní rozhoduje, klient kreslí. Server posílá jen
  deník, nikdy značky.
- C→S `quest_accept {npcId, questId}` (3/s), `quest_turn_in {npcId, questId, choice?}` (2/s),
  `quest_abandon {questId}` (2/s), `quest_use {objectId}` (2/s). S→C (jen vlastník) `quest_log` (po každém
  `self`, po načtení a při změně dne), `quest_update {change, questId, entry}`, `quest_completed` (vždy až po
  `inventory_delta`), `quest_rejected`, `quest_use_state`. Přijmout a odevzdat jde jen v otevřeném rozhovoru.
- Po odevzdání **příběhu** se smí sám otevřít další díl u téže postavy, po vedlejším úkolu a zakázce vždy její seznam.
- Přijetí, postup a zahození drží simulace a server je dopíše; **odevzdání je jedna transakce
  InventoryService** (důvod `quest_reward`), právě jednou díky klíči `character_quest_done (postava, úkol, období)`.
- **XP právě jednou:** řádek začíná `xp_applied = false`, značky „tyhle XP už jsou v úrovni“ (`QuestXpMarks`)
  cestují vždy s úrovní. Proto **každé uložení postavy jde přes `ZoneRoom.save`** a snímek bere `questXpOf`;
  jiná cesta zaplatí XP po restartu podruhé. Postava, která se vrátí z `RecentLeave`, čte deník znovu v řadě za
  svými transakcemi (do té doby `available: false`, vše `unavailable`). Totéž platí po `db_error` odevzdání:
  odpověď se mohla ztratit, proto se deník i batoh načtou znovu.
- Zapisovatelé `saveState`, `InventoryRepository.apply` a `QuestRepository.saveActive` zamykají nejdřív řádek
  `character`. Paměťové repozitáře postav, inventáře a úkolů sdílejí v testech jeden `MemoryQuestStore`.
- Zásluha za zabití: aspoň 10 % poškození nebo poslední rána, do 60 m (`loot.kill_shares`). V super režimu platí
  pro úkoly i zakázky. XP úkolu je pevné (bez násobku událostí). Modul nepoužívá náhodu.
- **Hon na vzácného moba** (ADR 0071, `quests/hunt.ts`): lovci s běžícím cílem se počítají zabití obyčejných mobů na území vzácného
  (`QuestEntry.hunt`, uložené s úkolem jako `h`), po `rare.after` přijde na místo posledního, s `lair` do svého kouta
  (na půdě s vlastním silným mobem jen na jeho místo, `callRare`). Počet zůstává plný, dokud přivolaný nepadne: se zásluhou pak od nuly, přivolávající
  bez zásluhy od poloviny. `QuestEntry.coming` = je na cestě. S→C `rare_sighting {mobId, entity, at | null}`
  všem lovcům v zóně. Text úkolu počet neříká, ukazuje ho sledovaný úkol. Úkol na vzácného moba bez `after` content-build odmítne.
- Den zakázek zná jen server (04:00 Europe/Prague, `quests.day_changed`): 3 na tabuli (`per_day`), nejvýš 5 přijatých denně. Tabule Ignáce (`ignac_board`) nabízí vždy obě své
  zakázky (`contract.foreign_fire`, `contract.kept_flame`), tyrkysové uhlíky dávají jen ony a mění se za kusy sady (`keeper_set.yaml`). Úklid maže jen zaplacené zakázky
  (`QUEST_DAILY_RETENTION_DAYS`, 30), hotové úkoly nikdy.
- **Cíl `event`** (`{event, step?, outcome: any | success}`) smí být jen v zakázce a vedlejším úkolu, hlavní příběh na událost nečeká; cíl `encounter` (výhra ve vlastním souboji) kdekoli. Oba potřebují vlastní
  slova `obj.<id>`. `quest_use` platí i pro věc kroku řetězu, bez úkolu a bez deníku (viz Události).
- Tempo, zlaťáky a výběr odměn hlídá `quest-economy.test.ts`, dohratelnost obou tříd `quest-walkthrough.test.ts`
  a `foreman.test.ts` v `tools/sim-runner`. Nová třída musí mít použitelnou odměnu v každém `choice`.
- **Klient** (`quests/`, `ui/quests/`, `render/quest-*.ts`): jediný stav je `QuestLogStore`, katalog chodí ve vlastním
  chunku `virtual:ronnage-quests` (`vite-quests.ts`), rozhraní mezi okny a světem jsou v `quests/contracts.ts`.
  Zavřený deník (`available: false`) nic neznamená: sledované úkoly ani okna se kvůli němu nemažou.
- Sledované úkoly (nejvýš 7, v nízkém sloupci se poslední složí na řádek, pak se seznam posouvá) a sbalení: `ronnage.quests.v1.<id postavy>`. Pořadí (`trackedOrder`): úkol,
  na který hráč klikl, k odevzdání, příběh, ostatní; mapy a kompas ukazují na první, u kterého postava nestojí (`QuestStore.leads`). Značka jednoho cíle je všude stejná
  (`runningMark` v `@ronnage/shared`), kruh s paprsky má jen skutečné odevzdání.
  **Sledované úkoly nikdy nezmizí**: `trackerPlace` (`ui/quests/tracker-place.ts`) volí jedno ze čtyř míst, nové okno přes pravý sloupec patří
  do `WINDOWS` v `tracker.ts`.
- Věnec za splněný úkol, kapitola a název oblasti sdílí jednu frontu (`moment-queue.ts`), nikdy dva naráz. Novou úroveň
  z odevzdání řekne věnec, ne oznámení. Ve frontě je i objev místa (jeho prostá cedule oblasti se zahodí). Poslední úkol 7. kapitoly
  má místo jejího pruhu vlastní list (`FINALES` v `ui/quests/completion.ts`). Odměna `quest_reward` nemá řádek „Získáno“.
- Co postava u předmětu úkolu viděla nebo slyšela, řekne hned po použití `quest_seen.<předmět>.<kolikátý bod>`, u místa s vlastními slovy `.at_<číslo bodu>` (`features/seen`, `client-shoals.md`); předmět bez slov mlčí. Kdo mění text zadavatele, mění obojí.
- Předmět úkolu je jen kresba klienta (pick id −500 − n, `questWorld.refOfPickId`): `F` (akce `pickup`) bere vlastní kořist → předmět úkolu, nález odlivu
  nebo oheň události na dosah → ohniště souboje → oblouk → člověka → totem síně slávy (5 m) nebo předmět či oheň s viditelným popiskem (12 m), co je blíž → ostatní kořist. Pořadí je `KEY_ORDER` (`host/parts.ts`), v boji u totemu platí výjimka z `client-fame.md`. Kontrola pohledem: `?debug=photo&quest=<předmět>&point=<n>`.

### Svět a cestování

Před změnou čti: ADR 0038–0041, 0052, 0060–0063, `docs/modules/discovery.md`, `travel.md`, `client-travel.md`,
`client-world-map.md`, `docs/maps.md`, bible `docs/world/greenhollow-world.md`; milníky M6.2, M6.3, M4.17.

- Jedna zóna `zone.greenhollow` („Lipovské pomezí“) 1024 × 2048 m (M6.3, od M6.4 pobřeží v celé šířce: Slaniska, Kotvínské luhy, Vraní útesy, od P1 odlivové mělčiny na z 1415–2030): nav 2048 × 4096 buněk po
  0,5 m, scéna 1 m, biomy 8 m, výškové pole 257 × 513 po 4 m. **Hlouběji zóna růst nemůže**, z 2048 je konec rozsahu na drátě. Pás z 1024–1536 hlídá `coast-frozen.test.ts`, sever (z < 1024) otisky
  `NORTH_SHA256` v `north-frozen.test.ts`: měň je jen spolu s mapou a s důvodem v komentáři; pobřeží s Kotvínem maluje `tools/map-gen/src/south*.ts`, jeho kraje `west*.ts` a `east*.ts`. Stará úžlabina
  zůstává na 0–256 m (pozice uložených postav se nemigrují, **souřadnice neposouvej**), Lipovec se spawnem (60, 140).
- Oblasti (`areas`: `id`, `name_key` `area.<zóna>.<id>`, `kind town|wild|landmark`, `level_range`,
  `rect`, `discover`, `vista`): **první shoda vyhrává** (`areaAt`), pořadí: původní → landmarky → osady →
  kraje (`wild`, id = biom) → `valley` jako záchytná poslední, dohromady 14 krajů. content-build hlídá
  průchozí buňku v každé oblasti a spawn v první town oblasti.
- `balance.world`: objev kamene 8 m, cesta do 5 m od kamene, sesílání 4 s, nabíjení 60 s (neukládá se),
  přistání 2–4 m, cena 0. Poloměr „u kamene“ bere klient z `__WORLD_GUIDE__`, ne z konstanty.
- Jmenovka nad kamenem (`render/waystone-labels.ts`, do 40 m, název a „Cestovní kámen“ / „Neobjevený
  kámen“) sdílí rozmístění jmenovek se zápornými id. Panel kamene (bez kamene, u kterého postava stojí) má 184–300 px (23,5 % místní šířky
  HUD), s otevřeným oknem postavy nebo knihou dovedností 184 px (`ui/travel/travel.css`).
- C→S `waystone_travel {to, seq?}` (1/s). S→C `discoveries {waystones, landmarks}`,
  `discovery_found {kind, id, xp}`, `travel_state {to, castMs, remainingMs, cooldownMs, reason?}`,
  `travel_rejected {reason, i18nKey, params?, seq?}`. Kontroly v pořadí `TRAVEL_ERRORS`; cestu přeruší
  pohyb, akce, zásah, smrt i posazení. Oživení: nejbližší bod k místu smrti se známým kamenem.
- **Oblouky** (R2.4, ADR 0091, `client-portals.md`, `zone.portals`, C→S `portal_use {portalId, seq?}` 1/s → `travel.portal`): sesílání jako u kamene, bez nabíjení, z boje ne. Odpovídá `travel_state`
  s `portal: true` a `travel_rejected` (navíc `not_at_portal`, `locked`). Oblouk s `requires` otevírá přijetí úkolu, napořád (odpovídá `quests` přes `registerPortalGate`); botům je zavřený každý.
  Odkud se nedá odejít pěšky, tam musí být oblouk bez `requires` (`content:check`).
- **Vrchol Hlásky** (`tools/map-gen/src/watch-top.ts`): oblast `hlaska_top` = přesně zem, kam vede jen oblouk; cíl úkolu na druhé straně proto všechno ukazuje na oblouk. Kdo se ptá „dostane se tam vůbec
  někdo“, začíná z `floodStartsOf` (v generátoru `FLOOD_STARTS`), „dojde tam pěšky“ jen od spawnu. Tvorové pod ním žijí i s touláním mimo dostřel mága od okraje (18,5 m, `watch-top.test.ts`).
- Objevy: tabulka `character_discovery` (PK `character_id, zone_id, kind, ref_id`), jen
  `INSERT … ON CONFLICT DO NOTHING`; XP za objev právě jednou. Selhané načtení v `onAuth` =
  `discovery.restore {unknown: true}`: platí jen Lipovec a **sken je pozastavený**, dokud autosave
  načtení úspěšně nezopakuje.
- Limity `WORLD_LIMITS` (`@ronnage/content-schema`, používají je příkazy simu) se musí rovnat
  `TRAVEL_LIMITS` (protokol; hlídá test `world-limits.test.ts`). `checkDiscoveryLimits` v content-build
  hlídá, že zóna nemá víc než 256 kamenů ani 256 objevitelných oblastí (`discover` nebo `vista`).
- Rozptyl stromů `scatterCell` (`@ronnage/shared`, i maska hájů `groveDensity`) sdílí generátor mapy
  a klient: po jeho změně přegeneruj mapu (`pnpm map:generate`), okno úžlabiny 0–256 m má zůstat beze
  změny. Výškové pole klient jen čte přes `heightFieldAt` (`@ronnage/content-schema`), výšky zapisuje
  generátor (`tools/map-gen/src/heights.ts`). Lesy jsou řídké (`GROVE_FILL` 0,24), kde žijí mobové, ještě
  řidší: `SCATTER_THIN` se musí rovnat `WORLD_MOB_AREAS` a `SCATTER_THIN_CIRCLES` kruhovým spawnům severu (test;
  nový spawn = zapsat i tam a přegenerovat mapu). Husto je v `SCATTER_DENSE` a ve skupinách `standDensity` dvou tmavých lesů.
- **Co vypadá průchozí, musí být průchozí, a co blokuje, musí být vidět.** Volnou zemi smí v celé zóně ukončit jen voda,
  skála nebo věc, která na ní stojí (jedno pravidlo svahu po buňkách, `slope-rule.ts`: do 0,4 průchozí, strmější
  zavřená a skála; žádné neprostupné houštiny; `ember` je průchozí a pálí); zboží a rekvizity s výškou nad kolena blokuje `south-solid.ts` (tabulka
  `SOLID_FOOTPRINTS`, nový druh do ní přidej). Hlídají `north-solid.test.ts`, `south-solid.test.ts` (map-gen), `solid-props.test.ts` a `solid-collision.test.ts` (klient).
- **Mezi starým krajem a pobřežím není zeď** (M6.4, ADR 0080): Hraniční vrchy jsou jednotlivé kopce s mírným hřbetem a nejvýš jednou stěnou
  (`border-hills.ts`, `hill-shape.ts`), tři cesty `pass-roads.ts`. Vrchy počítá jedna funkce (`borderHillAdd`) pro obě půlky; malíř pobřeží severně od z 1024
  nezmění ani buňku (jen kapsu přes tu čáru zavře až nad celou zónou). Kraje do sebe zapadají v jazycích (`join-land.ts`, z 945–1125), novou skupinu tvorů u hranice zapiš do `HOMES`. Starý kraj se smí změnit jen tam, kde to dovolí `join.test.ts` (srovnání s vydáním 20261223.2200).
- **Totéž uvnitř starého kraje** (ADR 0094, `rim-hills.ts`): kolem úžlabiny a před Šerým hvozdem stojí vrchy místo rovných hřbetů. Stěna smí stát jen v `OLD_RIDGES`, jinde se vrch sám obrousí,
  a mezi útočnými tvory a slabším krajem zůstává skála. Co se liší od vydání 20261226.1030, vyjmenovává `CHANGED_LAND`; zbytek zóny drží po buňkách `rim-hills.test.ts`.
- **Po mostě a molu se chodí přesně po nakreslené mostovce** (ADR 0081, `decks.ts`): zábradlí je zavřené i nad břehem a bez mezer, vstup z cesty volný;
  ploty, zdi a palisády jsou zavřené po celé čáře. Hlídá `decks.test.ts` nad celou zónou.
- **Voda leží rovně až ke břehu:** poslední krok výšek je `waters.ts` (jezero −0,9 m, každá řeka má jednu klesající
  hladinu). Nová voda potřebuje kolem sebe rovný břeh a dno 4 m od něj mírné, jinak klient hladinu nenakreslí.
  Brod patří pod stejnou hladinu a klient na něj klade kameny (`ford-slabs.ts`). Hlídají `waters.test.ts` a `water-level.test.ts`.
- Moře za hranou zóny maluje na atlasu i minimapě tentýž malíř jako moře v ní (`ui/atlas/atlas-sea.ts`), pro zónu jakékoli hloubky: změna barev vody patří do `waterPigment`,
  nikdy jen do jedné z obou stran.
- Známý cestovní kámen odkryje na atlasu celý kraj, ve kterém stojí (`ui/nav/known-regions.ts`), Kotvín až po první návštěvě: jeho kámen postava najde, nebo ji ho naučí dopis rychtáře (`quest.teaches`, bez zkušeností). Je to jen obraz:
  do uložené mlhy se **nikdy** nezapisuje (`NavModel.fog` se ukládá, `shownFog` se kreslí). Skrytá místa zůstávají skrytá.
  Každý kraj má svůj kámen (v Olšinách `olsiny`), v zóně je jich 18 i s nádvořím hradu (`strazov`, `CASTLE_WAYSTONE`, bez bodu oživení). Který je k místu nejblíž, říká `metresFromStone`
  (i s cestou dolů ze skály), ne vzdušná čára. **Neobjevený kámen mapa, minimapa ani seznam neukáže**, jen počet zbývajících (rozhodnutí uživatele; `shownWaystones`): vede k němu značka úkolu, správci vidí v atlasu všechny.
- **Co svítí, to pálí, a co pálí, to svítí:** žár prasklin se kreslí jen z buněk `ember` (`render/world/crack-field.ts`, test nad skutečnou
  mapou), v kotli navíc jen tam, kde je maluje mapa (`craterCrack`, bez puklin do 3 m od srdcí kotlů `CRATER_CLEAR`); žíly a srdce sopky (`volcanoLook`) jen v zavřené skále.
- **Sopka kolem Popelného kotle** (`volcano.ts` v map-gen, `docs/maps.md`) je předposlední krok výšek (po ní už jen hrad): co je otevřené, rozhoduje země před ní (`HeightResult.walked`), proto nic nezavřela. Dřímá, nikdy nevybuchuje.
- **Vodopád má za sebou skálu a voda k němu odněkud teče:** rekvizita `waterfall` říká jen směr, šířku a výšku hrany, útes, potok i potůček od paty si hledá klient (`world/cliff-fall.ts`,
  `client-render-world.md` „Vodopády z hor“). Tůň Bílé stužky leží u paty útesu, kam voda padá. Po změně výšek u ní nebo u Lipového vodopádu spusť `cliff-fall.test.ts`.
- **Místa z objevů a úkolů jde najít klávesami** (`place-walks.test.ts` v map-gen, výjimky jmenovitě s důvodem) a řeka mezi otevřenými
  břehy má přechod nejdál po 140 m.
- **Hrad Strážov** (H1, ADR 0102, `docs/milestones/H1.md`, `client-castle.md`): **podlahy nad zemí (`map.floors`) zná jen mapa a klient, server o výškách neví.** Jedno místo má jednu podlahu, patra nikdy nad sebou, a podlaha nese **celé buňky** (`createFloorField`), jinak by se u zábradlí propadlo. Uvnitř nikdo neútočí, nikdo (ani klidný)
  nežije do 18,5 m od zvýšené podlahy a nic se nesmí dát použít ani oslovit z podlahy o víc než 2,5 m jinde. Druhá brána by přerušila cestu po hradbách. V klientovi `heightAt` = země s podlahami (nohy, světlo, značky, klik),
  `landAt` = bez nich, **jen pro kameru**. Půdorys je jediný, `packages/shared/src/castle.ts`: generátor podle něj zavírá buňky (`castle.ts`, úplně poslední krok), klient na něm staví (`render/town/castle-*`), `castle.test.ts` na obou stranách
  hlídá, že co je zavřené, je vidět. Co ustoupí před kamerou, říká jen `givesWay` (`castle-cut.ts`), ne pravidlo Kotvína: nic, co končí do 1,5 postavy nad jejíma nohama, a nikdy zeď, která nestojí mezi kamerou a postavou. Srovnání se starší mapou se ptá `beforeCastle`. Boti do místa s podlahami nechodí.
  Příkop je voda s hladinou z půdorysu (`CASTLE.water`, `world/moat.ts`), skálu pod hradem kreslí `castle-crag.ts` a nikdy nesahá na buňku, kde se dá stát; zahrada je v předhradí.
  **Nábytek je pevný** (`CASTLE_FURNITURE` v půdorysu, pak `map:generate`), znak hradu je devět světel, nikdy kotva. Světlo ohňů a oken je předem spočítané ve vrcholech (`castle-light.ts`), proto jsou místnosti teplé i na `low`.
  **Uvnitř** (`client-indoors.md`) je každá podlaha mapy s `room`, ne jen hrad: neprší, lampy místnosti (`registerRoomLight`, nikdy `registerNightLight`) hoří i ve dne, jméno neprojde zdí (`isNameSeen`) a hudba ustoupí; jiná funkce se ptá `INDOORS`.
  **Každý vidí svůj hrad** (`features/castle`, `client-castle-life.md`): úkoly mění jen světla, stůl, ohně a prapory, nikdy zeď ani cestu. Zbroje, Nikdo a nálezy jsou jen obraz klienta; co visí na zdi, zmizí s ní (`render/castle-life/hiders.ts`). Mapy hrad malují až po objevení (`castle-paint.ts`).
  Příběh a slova hradu: bible kapitola 18, `content/quests/castle.yaml`; „Nikdo“ s velkým N je zbroj v čele stolu, hlídači nejsou strážci a **co na hradě ještě není, o tom žádný text nemluví** (`castle.test.ts` v content-build).
- `beckons: true` mají jen čtyři úkoly hradu: jejich značka nezmizí ani tomu, kdo je přerostl. Oblast na skále má `way_in` (kudy se tam jde), předmět s body v různých výškách `in_order` (vede se v napsaném pořadí, ne k nejbližšímu).
- Kdo se odhlásil tam, kde dnes stojí zeď, probudí se vedle ní (`balance.movement.saved_place_radius_m`), nikdy na ostrově za obloukem, a kdo stál na zemi, ne na podlaze nad ní.
- **Příliv** (P1, ADR 0095, `docs/modules/tide.md`, obraz `client-tide.md`, nálezy `client-finds.md`, rozhraní `docs/milestones/T1.md`): moře má hodiny, `tideAt(zone.tide, čas světa)` platí stejně v simulaci i v klientovi a **žádná zpráva
  neříká, kdy voda přijde**. Voda jen zdržuje a nese, **nikdy nezavře ani jednu buňku**. Kde platí, říká `map.tide` (`floodedKindAt`, `TideGround.cover`), nikdy druh země `tideflat` nebo `gully`. Křivky stružek a články řetězu jen
  z `tide-lines.ts` (`smoothLine`, `chainLinksOf`). Cenu země, kterou říká jiný modul, dává `registerGroundPrice`. Nálezy jsou objevy druhu `find` (jeden za den, nikdy id oblasti ani kamene).
  **„Mělčina zdržuje, stružka nese“:** v mělčině se do 20. úrovně jen chodí (21 a 22 pomaleji běží, od 23 nic), kdo stojí 4 s v tekoucí stružce, toho proud odveze 12 m/s (`path.ride`, `PlayerState.ride`). Ukončí to každý vlastní krok,
  páčka až od 60° stranou, a nikdy neveze bota ani toho, kdo něco dělá: nový důvod patří do `letsItselfBeCarried` (`tide/current.ts`). Kdo jde vlastním kliknutím a do 2 s vyjde, toho nechá.
  Posunout moře jde jen s hodinami celého světa (`WORLD_CLOCK_OFFSET_S`, jen testy, v produkci 0). Zóna s `tide` potřebuje aspoň jednoho chodce (čas světa jde s nimi, hlídá `content:check`). Člun je oblouk s `look: boat`.
  Lidé bez nahraného hlasu jsou jmenovitě v `PEOPLE_WITHOUT_VOICE` (dnes nikdo; společník v `COMPANIONS_WITHOUT_VOICE`), portrét má každý, věci bez malované ikony v `ITEMS_WITHOUT_ART` (dnes prázdný).
- **Obydlené mělčiny** (P2 až P5, `docs/milestones/T2.md`, obraz `client-shoals.md`): na přílivu závisí `zone.spawns[].phase` (přijde jednou za příliv, v boji odejde až po něm), `chain.start_tide`, `step.until` a předmět `under_water`; moduly pod
  `tide` se na moře ptají jen `seaNowIn` a `isUnderSea` ze `spatial`, obě strany jen čistými funkcemi `tide-moments.ts`. Rozhoduj jen v ticku, v `onCreate` moře ještě nemá čas. **Hlavní příběh na fázi, na řetěz ani na druhého hráče nikdy nečeká.**
  - **Pan domácí** sílí s počtem lidí (`mob.fighters`, nejsilnější je zadarmo; počítá se jen ten, kdo udělá aspoň `fair_share` toho, co nejpilnější): žádný přítel jakékoli úrovně nesmí boj prodloužit proti boji o samotě (`landlord.test.ts`). Nový zdroj zranění tvora se ptá `takenDamage` (`vitals/factor.ts`), ne až v `applyDamage`.
    Dvě lampy u Dvorku (modul `lamps`) svítí každý od úrovně 1; kdo jen svítil, dostane po jeho pádu `thanks`. Mezi Brodcem a Dvorkem nesmí žít nikdo, kdo útočí sám (`shoal-creatures.test.ts`). Zdaleka ho klient kreslí jen odhadem z hodin moře.
  - **Kámen** (`encounter.stands`) se nehne ani neotočí, otáčet tvora smí jen `turnTo`. Pásma `one-word.test.ts`, Bdělí `vigil.test.ts`, „Velká voda“ `high-water.test.ts`, prázdno a cesta čtvrté úrovně `shoal-creatures.test.ts`.
  - Kdo stojí jinde před úkolem a po něm, má v `zone.npcs` dva řádky s `when` (`isPlacedFor`, vlastní `role_key` smí mít každý), v simulaci `placeFor`, v klientovi `npc/presence.ts`. Boti vidí obsah jen přes `contentForBots` (`apps/bots/src/rare.ts`).
  - Stejný tvar věci v jiné barvě je `item.dye`. Mořské perly dává jen tabule Háty (nejvýš 7 denně, počty jsou i v textech). **Kdo nehrál 9. kapitolu, nesmí nikde slyšet, proč moře odchází** (`sea-story.test.ts`).
  - Klient: lampy, světla a tvorové s vodou jsou v `__SHOAL_GUIDE__`, slova v `cs.shoals-ui.yaml`, úkoly a lidé v `cs.sea-story.yaml` a `cs.shoals.yaml`. Dům na zádech kraba (`render/figures/roofs.ts`) nikdy nemění kruh na klikání.
- **Vzhled terénu nikdy nesmí změnit výšku průchozí buňky** (`rock-relief.ts`, test
  `relief-walkable.test.ts` nad `content/dist`); scéna se staví až s kolizní mřížkou
  `setZoneScene(scene, collision)`.

### Chat a moderace

Před změnou čti: ADR 0023, 0024, `docs/modules/chat.md` (závazné pořadí algoritmu `send`, seznam GM
příkazů), `gm.md`, `client-chat.md`; milník M4.7.

- Chat je serverová služba `apps/server/src/chat/` (čisté jádro s injektovaným časem, napojení
  `rooms/zone-social.ts`), **ne sim modul**. Pravidla textu jsou čisté funkce
  v `packages/shared/src/moderation.ts`, čísla a slova v `content/moderation.yaml` (nepovinná část
  bundlu `moderation`).
- C→S `chat {channel: say|zone, text}` | `{channel: whisper, to, text}` (4/s je jen pojistka přenosu,
  herní limit vrací `chat_rejected rate_limited`), `gm_command` (2/s), `block`/`unblock {name}` (2/s),
  `report_player {name, category spam|harassment|hate|cheating|name|other, note?}` (1/s).
- S→C `chat_message {id, channel, fromEntityId?, fromName, toName?, staff?, text, ts}` (příjemci +
  ozvěna odesílateli), `chat_rejected {reason, i18nKey, params?, retryInS?}` (`muted`,
  `rate_limited`, `repeated`, `blocked_word`, `link`, `not_found`, `self`, `you_blocked`, `invalid`),
  `chat_status {role, mutedUntil}` (po `self` a při změně, 0 = trvale), `system_msg {i18nKey, params?}`,
  `gm_result`, `block_list {entries, max}`, `social_result`.
- Text prochází `normalizePlainText` (NFKC, bez neviditelných znaků, nejvýš 3 kombinující za sebou),
  1–200 kódových bodů bez řídicích znaků, zalomení a bidi; filtr kontroluje přesně doručený text.
  `blocked` slova a odkazy se odmítají, `profanity` projde a maskuje ji klient. Do klienta jde jen
  `leet`, `profanity` a `allow` (`__CHAT_FILTER__`), **odmítaná slova a odkazy nikdy**.
- Limity: Okolí = AOI ∩ 30 m, 1/s burst 3 na účet, Zóna navíc 0,2/s burst 2, postavy mladší 30 min
  0,25/s (Zóna 0,05/s), stejný text nejvýš 2× za 30 s, ≤ 100 blokací na účet, ≤ 5 nahlášení za hodinu.
- **Chat se neloguje ani neukládá**: kruhový buffer 500 řádků na zónu jen v paměti; do nahlášení jde
  ≤ 20 řádků za 15 min, cizí šepoty nikdy.
- Limity chatu, blokace, umlčení i ban jsou **po účtech**. Blokovaný se k blokujícímu nedostane (šepot se
  tiše zahodí, odesílatel dostane ozvěnu); `already`/`you_blocked` jen pro právě zablokované jméno,
  jiná postava téhož účtu dostane odpověď jako nový blok (neprozrazuje účet). `unblock {name}` ruší
  blokaci uloženou pod tím jménem nebo účtu s **živou** postavou toho jména.
- Ban a kick: `error` 4008 / 4009, pak zavřít, odpojení bez bojového setrvání; spojení čekající na
  obnovení ukončí odmítnutím čekání (postava hned zmizí). Poll nepřepíše GM změnu (umlčení, role)
  provedenou během jeho běhu.
- Tabulky `account.role` (`player|gm|admin`), `account_block`, `account_sanction` (ban nastaví
  i `account.banned_until` a zruší relace), `player_report`, `gm_audit` (jen přidávání, trigger odmítne
  UPDATE/DELETE/TRUNCATE). Env `MODERATION_POLL_INTERVAL_S` (15; room znovu čte roli, ban a mute
  připojených účtů), `PLAYER_REPORT_RETENTION_DAYS` (180).
- Sim modul `gm` má jen systémové příkazy `gm.teleport {entity, x, z}` a `gm.super {entity, speedFactor,
health, oneHit}`; řízení při přesunu klávesami zastaví přes
  `stopSteering(…, 'superseded')`, ne `resetSteering`.
- Klient: Enter otevře chat, `/w /r /z /o /help /gm …`, `/sednout`, `/vstat`, `/assist Jméno`,
  `/gm super …`; Deník jen
  lokálně, nastavení chatu `ronnage.chat.v1`, akce `chat_toggle` (`H`) panel sbalí.

### Správa hry (GM příkazy a panel)

Před změnou čti: ADR 0024, 0037, 0045, 0106, `docs/modules/gm.md`, `client-admin.md`, `chat.md`; milníky
M4.10, M4.12, M4.13.

- `gm_command` je Zod unie podle `cmd` (`chat.ts`, `admin.ts`, `admin-tools.ts`; schémata z posledního
  jdou přes `adminToolsGmCommandSchemas(refs)` kvůli cyklu importů). Odpověď `gm_result`; datová odpověď
  jde **jen tazateli** těsně před `gm_result ok`.
- **Závazné pro každý příkaz:** role a ban se čtou z DB (`staffStatusOf`), ne ze spojení; **audit
  napřed**, teprve pak účinek (selže-li audit, nestane se nic); neoprávněný pokus = `forbidden` bez
  auditu; zabanovaný správce = `forbidden` + 4008. S běžícím pollem dostane spojení s rolí `player`
  `forbidden` bez dotazu do DB.
- Cíl sankce a přesunu (`kick`, `mute`, `unmute`, `ban`, `unban`, `summon`) jen **nižší** role, jinak
  `protected`; sankce nikdy na vlastní účet ani jeho jinou postavu (`self`).
- gm i admin: `kick {target, reason?}`, `mute {target, minutes 1–10080, reason?}`, `unmute`,
  `announce {text}`, `teleport_to`, `summon`, `give {target, itemId, qty ≤ 999}` (ledger `gm_grant`,
  `source_ref gm:<audit id>`), `event_start {eventId}` (invaze i řetěz), `event_stop {eventId?}`, `event_xp {factor|null}`, `who` (→
  `gm_who`, ≤ 200 řádků), `ban {target, days 1–3650 | null = natrvalo, reason povinný ≤ 120}`,
  `unban {target}`, `player_lookup {target}` (→ `gm_player`), `bug_reports_list {status, before?,
limit 1–50}` (→ `gm_bug_reports`, klíčové stránkování), `bug_report_show {id}`, `bug_report_mark {id,
status}` (→ `gm_bug_report`), `announce_history {}` (→ `gm_announcements`, ≤ 8),
  `maintenance_history {}` (→ `gm_maintenance_history`, ≤ 6). Jen admin (`gm` → `admin_only`,
  auditováno): `maintenance_announce {inS 10–86400, reason?}`, `maintenance_cancel`.
- `travel {zoneId, waystone}` (M4.17, gm i admin, jen vlastní postava, posílá ho atlas): hned ke kterémukoli kameni, i
  neobjevenému a z boje, bez sesílání a nabíjení, ne po smrti. Účinek je důvěryhodný příkaz simu `travel.jump`; odpovědi
  `travel_unknown|travel_unavailable|travel_dead` (ADR 0062).
- `map_watch {on}` (gm i admin, posílá ho otevřený atlas, `rooms/zone-staff-map.ts`): S→C `gm_map` se všemi postavami zóny hned a každé 2 s jen
  tomu, kdo se dívá; audit jen při otevření. **Hráč polohu ostatních mimo AOI nikdy nedostane** (ADR 0062, dodatek).
- `kick`, `teleport_to`, `summon`, `give` jen online; `mute`, `unmute`, `ban`, `unban`,
  `player_lookup` i postavu mimo hru (živá před naposledy smazanou) a mají nepovinné `account` =
  8 znaků id účtu pro jméno, které po smazané postavě převzal jiný účet.
- Ban = stejná transakce jako CLI (`account_sanction`, `banned_until` se jen prodlužuje, zneplatnění
  relací, audit), pak 4008 všem spojením účtu, i čekajícímu na obnovení a teprve vstupujícímu
  (`ZoneSocial.bannedSince`). `/gm ban` v chatu není (jen dialog panelu nebo CLI).
- **Uživatelé** (U1, ADR 0106, `docs/milestones/U1.md`): `accounts_list`, `account_show`, `account_items` jen pro admina, jen čtou a odpověď (`gm_accounts`, `gm_account`, `gm_account_items`) dostane jen tazatel. **Jediné místo, kde ven odejde cizí e-mail**; adresa ani hledaný text
  nikdy do auditu, logu, metrik ani `gm_result` (`accountsAuditParams`), zástupná adresa hosta nikdy nikam, bot tam není. Poslední přihlášení se počítá z relací (`accounts-admin/times.ts`), kdy host odejde, musí souhlasit s `GuestRepository.removable`: kdo mění jedno, mění obojí. Klient `admin/accounts.ts`, `ui/admin/accounts-tab.ts` (vlastní chunk, `client-admin.md`): nic si nepamatuje, na cestě je nejvýš jeden dotaz na seznam.
- Jinde nikdy e-mail ani IP. Chybějící repozitář v `ZoneRoomDeps` = `maintenance_disabled`,
  `bug_reports_disabled`, u `who` `error`.
- **Super režim** (`rooms/zone-super.ts`, jen vlastní postava, gm i admin): `gm_command super_mode {speed?,
health?, oneHit?}` (rychlost × `moderation.gm.super_speed_factor` 3, nekonečné HP a MP, zabití moba ranou);
  řádek auditu nese výsledný stav. `super_state {speed, health, oneHit, speedFactor}` správci po každém
  `self` a v kroku změny, před `steer_ack`. Neukládá se; sám se vypne (s auditem `by: left|role_lost`) při
  odchodu, bojovém setrvání, kicku, banu a ztrátě role. XP a kořist zůstávají, sezení se nepočítá do
  trychtýře nováčků ani teplotní mapy (`ronnage_super_mode_active`, `ronnage_super_kills_total`).
- `guests {open?}` (gm i admin): bez `open` jen čte, s ním otevře nebo zavře dveře hostům (→ `gm_guests`), karta „Hosté“ v záložce „Hráči“; viz Hosté.
- `ADMIN_QUIET_GM_COMMANDS` (čtecí příkazy panelu včetně obou historií): chat jejich `gm_result`
  nevypisuje do kanálu Systém.
- **Tři přepínače v HUD** (`ui/admin/super-switches.ts`, `AdminMenu.superSwitches`) vidí `gm` i `admin` pořád, hráč nikdy. Stav jen z `super_state`, příkaz jde frontou panelu. Řádek je kvůli
  nim širší: ustoupí slova „Herní nabídka“, pak kompas (`--compass-w`), nakonec mají vlastní řádek; vše pod `:has(.super-switches:not([hidden]))`.
- Panel „Správa hry“ (`ui/admin/**`): jen role `gm|admin` z `chat_status`, položka herní nabídky
  a `admin_menu` = `F10`, zavírá se jako horní překryv, ztráta role ho zavře. Nepolluje. Vlastní tlačítka
  `.admin-btn` (ne `.button*` skořápky). Předvolby `gm.mute_presets_minutes`, `ban_presets_days`,
  `maintenance_presets_minutes` jdou do klienta přes `__ADMIN_CATALOG__`, server je ignoruje.
- **Záložka „Úkoly“** (`admin/quest-overview.ts`, `ui/admin/quests-tab.ts`, vlastní chunk) ukazuje správě všechny úkoly hry z katalogu klienta a jak na tom je vlastní postava. Jen čte, server
  o ní neví; stav říkají tytéž funkce jako v okně Úkoly, nový důvod „zatím ne“ patří do `overviewState`. Vlastní deník jí dává `quests/own-log.ts`. Nový úkol, tabule i kraj se v ní ukáže sám.
- Výběr předmětu v „Dát předmět“: čistý model `admin/item-picker-model.ts` (kategorie z `type` a `slot`
  katalogu, hledání bez diakritiky), pohled `ui/admin/item-picker.ts`; limity `give` rozhoduje server.

### Hosté

Před změnou čti: ADR 0098, `docs/modules/guests.md` (server, měření míst), `client-guest.md`; milník `docs/milestones/G1.md` (kontrakty).

- **Host je účet `account.kind = 'guest'` bez hesla a e-mailu s jednou postavou**, ukládá ho tentýž kód jako hráče. Klik v e-mailu z téhož řádku udělá hráče: id účtu ani postavy se nikdy nemění.
  **Ptej se `kind === 'player'`, nikdy `kind !== 'bot'`.** Jeho zástupná adresa se nikdy neukazuje, neloguje ani na ni nejde pošta.
- `requireBearer` ho odmítne (403 `guest_not_allowed`), dokud trasa neřekne `guests: 'allow'`. Jeho klíč (dnešní cookie) se nestřídá, jen prodlužuje, a **odhlásí ho jen jeho vlastní tlačítko**.
  Karta nikdy tiše nezmění majitele (`error.session_replaced`, i u hráčů) a před přihlášením i registrací se klient přesvědčí, že v prohlížeči host není (`GuestFlow.isHere`): přihlášení ho vždy nechá za sebou, proto otázka.
- Adresu si host nezamluví, takže **jeho e-mail s odkazem říká, ke které postavě patří** (`email.verify.character`).
- **Mlčí host i každý, kdo má jméno ze seznamu** (`content/guests.yaml`, `guestNamesOf`; slova se jen přidávají): nepíše, nehlásí a šeptat mu nejde. Není to umlčení. Jméno si vybere až jako hráč, mimo svět.
- **Dveře** (`guests/door.ts`, `ModerationRepository.guests`, token `GUEST_DOOR`): nejvýš `GUESTS_MAX` (10) hostů ve světě (místo má, koho dveře pustily, i než se objeví), přepínač správy v `guest_control`; kdo je host, řekne poslední vstup
  (`joinProfile`). 15 minut na místě = 4013. Ban je pro hosta konec, zruší mu klíč. Výchozí počet je změřený (`tools/sim-runner/src/crowd.ts`), kdo ubere tvory u Lipovce, změří ho znovu.
- Zmizí se svým klíčem (30 dní, na 1. úrovni 3), úklid po stovkách (`guests/removal.ts`), jediné skutečné mazání účtů. **Nová tabulka se sloupcem účtu nebo postavy potřebuje
  `ON DELETE CASCADE`**; `item_ledger`, `loot_claim` a `gm_audit` zůstávají. Do ekonomiky, trychtýře nováčků ani síně slávy se hosté nepočítají, do CCU ano.

### Družina

Před změnou čti: ADR 0099, `docs/milestones/D1.md` (kontrakty, hosté, měření §9, útok §10), `docs/modules/party.md`, `client-party.md`.

- Svazek nejvýš tří postav bez vůdce, jen v paměti simulace. `balance.party.enabled: false` ho uspí a hra je bez něj do posledního řádku záznamů; ptej se `activeParty(balance)`, v klientovi `bakedPartyRules()`.
  **Kdo měl v zabití prsty, říká jen `withAHand`** (zkušenosti, kořist, úkoly), méně než dva = dnešní pravidla. Drop má vždy jednoho majitele.
- **„Srovnat krok“ nikdy nemění `Level`:** boj se ptá `bodyLevelOf`, uložené zdraví je `ownVitalsOf`, všechno ostatní `Level`. Modul `party` úrovně nezná. Zdraví drží při kroku podíl (`applyStatsInShare`), v boji konec kroku počká.
- **Prsty** se píšou na tvora (`party/hands.ts`): kdo přidá nový způsob, jak se do tvora pustit, zranit ho, otočit nebo pomoci příteli, musí tam být slyšet. **Dostávat rány stačí jen tomu, kdo sám něco dělá**, jinak by vydělávala zaparkovaná postava.
  Posádka je svazek v okamžiku první rány, řada na kořist patří postavě. Kolik se učí ten vedle silnějšího, říká na obou stranách jen `carriedFactor`; krok platí silnějšímu podle toho, čím je tvor pro srovnané tělo.
  Rovnováhu hlídají `party-rewards.test.ts` a `party-step.test.ts` v `tools/sim-runner`: měň obsah, ne pásma.
- C→S `party_*` (1/s, `party_answer` 2/s), S→C `party_state`, `party_invited`, `party_list`, `party_called`, `party_loot`, `party_rejected`, jen členům a tomu, kdo se ptal. Nikdy volný text ani id postavy; proto smí být ve svazku i host.
  Bot nikdy. Blokace a umlčení čte funkce z `Member.social`, pokaždé znovu, a při každém „ano“ se simulace ptá `registerBondGate` na celý svazek.
- **Server** (`features/party/zone-party.ts`): pozvání přes blokaci vypadá pro zvoucího zprávu po zprávě stejně jako mlčení, nová odpověď na pozvání proto patří i do `pretend`; seznam ho ukazuje dál. Kdo zablokuje člena, odejde ze svazku dřív, než odejde další
  místo. Limity jsou na účet (host 3 pozvání, hráč 5 za 10 min, po dvou kartách bez odpovědi dotyčnému 10 min nic). `party_again` jen do 10 min po startu a nikdy pro ty, kdo se rozešli schválně. Všechno, co simulace o svazku řekne, odchází až z `report`. E2E `party`.
- **Klient** (`features/party`, `ui/party`): kdo je sám, má na obrazovce navíc jen vchod v řádce u zvuku, nikdy nic, co by posunulo zbytek. Úroveň těla v kroku zná jen `conLevel` (`party/own-body.ts`) a ptají se jí
  jen barvy obtížnosti. Karta pozvaného nebere fokus ani klávesu, v boji čeká jako obálka. Řádek do nabídky hráče přidává `addPlayerMenuRows`, otázku před „Blokovat“ `setBlockQuestion`, ne chat. Obrázky: scény `party…` v `tools/touch-check`.

### Společník (Toník)

Před změnou čti: ADR 0100, 0104, `docs/milestones/D2.md` (pravidla, kontrakty, kdo co vlastní), `docs/modules/companions.md`.

- `balance.companions.enabled: false` ho uspí a hra je bez něj do posledního řádku záznamů, jen příkaz odmítne. Ptej se `activeCompanions(content)`, v klientovi `bakedCompanionGuide()`. Má ho i host. Člověk, rozhovor, místo i úkol leží v jediném souboru
  `content/companions/tonik.yaml` a k ostatním je přidá content-build, až když je vzhůru (s méně než 100 hláškami ho nepustí).
- **Léčí jídlem** (K1, ADR 0104, `balance.companions.food`): buchta 8 %, bochník 30 % (vedle silného 15 % a žádná buchta), jen tomu, kdo v posledních 6 s sám něco dělal, a nic v soukromém souboji, nájezdu ani řetězu (`watches`, rámeček to říká). Kdo a čím pomáhá, rozhoduje pro každého pomocníka jen `helpNow` (`@ronnage/shared`): jedno čekání, jeden strop.
  Je to `applyHeal` bez zdroje a nikdy není v `combat_events`: ostatní by ho poznali.
- Jde s tím, kdo hraje sám. **Není `Mob`, není ve Schema, vidí ho jen jeho přítel, nebije, nikdo nebije jeho a nic nevlastní.** Kamínek je `applyEffect` bez zdroje, nikdy na silného tvora, soukromý souboj, invazi ani řetěz, a **není to ochromení** (`halts`): „může jednat?“ říká `isStopped`, „otevírá to něco?“ `isStaggered`. Jiná pomoc (štít, provokace) je nový návrh.
- C→S `companion {do}` (1/s), S→C `companion_state`, `companion_body`, `companion_pebble`, `companion_food`, `companion_brought`, `companion_rejected`, jen příteli a bez textu: slova vybírá klient (`companion_line.tonik.<id>`, nejvýš 90 znaků).
- Chodí jen po **své mřížce** (`companions/ground.ts`, `planMove … grid`): žhavá zem, tábory a místa z `refuses` i tekoucí stružky jsou pro něj zeď. Z plochy nakreslené pro přítele sám odejde. Komu se ztratí, k tomu za `late_s` přijde pěšky; nový druh cesty hráče (přesun, svezení) mu nic hlásit
  nemusí, když ji ohlásí `movement.teleported` nebo `MovePath.ride`. Hodinu lovu smí zlepšit nejvýš o 15 % (`companion-gate.test.ts`), odloženou postavu a silné tvory hlídá `companion-food.test.ts`, cestu hlídá `companion.test.ts`, soukromí `companion-private.test.ts`.
- **S druhým členem družiny ve hře jde domů** a zapískat nejde (`registerCompany`, v klientovi `PARTY.hasCompany`); kdo ze hry jen odešel, společnost není. „Srovnat krok“ i „Sejít se“ chtějí někoho ve hře, takže se s ním nikdy nepotkají. Jeho rámeček stojí pod sledovanými úkoly (`ui/companion/companion-place.ts`), jen na nízké stránce vlevo pod družinou;
  velikost rámečku a co kvůli levému sloupci ustoupí, říká jen `ui/friends/friend-column.css`. Funkce klienta se jmenuje `sidekick`. E2E `companion`.
- **Klient** (`docs/modules/client-companions.md`): co řekne a kdy, rozhoduje jen `companions/talk.ts`; tatáž hláška nikdy dvakrát za večer, ani odpověď (jen slova ke kamínku po 20 minutách; k jídlu nejvýš jedna za 10 minut), a nová má vždy přednost před včerejší. Kdy nikdo nežertuje, říká společné `createHush` (`features/passing/public.ts`). Úplně umlčet ho jde v nabídce, vypínačem
  `interface.companionWords` nebo „Hlasy“, zůstane jen „Uhni!“ z ploch, které klient zná. Doma ho skrývá `npc/presence.ts`: nikdy nesmí být vidět dva. Nová hláška nic neslibuje, nejmenuje Popeláře před kapitolou 7 ani moře před koncem kapitoly 9
  (`companions.test.ts` v content-build).

### Boti serveru a síň slávy

Před změnou čti: ADR 0064, 0065, `docs/milestones/M4.19.md`, `docs/modules/bots.md`, `client-admin.md` („Boti“),
`client-fame.md`.

- `account.kind = 'bot'`: bez hesla, relace, pošty a role (hlídá i databáze). Token bota (údaj `bot`, 60 s) platí jen
  pro místnost zóny, `requireBearer` ho odmítá. **Nová trasa nebo cesta k účtu musí boty odmítnout také.**
- Rozhoduje server (`src/bots`, `rooms/zone-bots.ts`), služba `apps/bots` jen plní plán z vnitřního rozhraní
  (`@ronnage/protocol/bots-service`, `BOTS_SERVICE_TOKEN`, port 9465, nikdy přes nginx). Strop 50 platí při každém vstupu.
- Oživení (`bot_control`) přežije restart, zátěžový test (`bot_load_run`) má vždy konec a restart ho uzavře.
- Správce nastavuje **nejvyšší počet postav ve hře, lidé a boti dohromady** (`bots_life.count` = `life_count`, 1–50). Botů má být `počet − lidé`: člověku ustoupí bot hned, jeho místo
  se po odchodu drží 3 minuty (`PLACE_KEPT_MS`), aby výpadek s nikým nehnul. Lidi číslo nikdy neomezí.
- `bots_reset` (admin, s otázkou): všichni boti začnou jako nové postavy. Stará se **vyřadí jako smazaná** (`BotRepository.restart`, jedna transakce, `CharacterDeletionGate`), nic se nemaže ani nenuluje.
  Kdo se ptá „je to bot?“, ať se ptá `isBot` nebo druhu účtu, ne `bot_profile`: tam je jen dnešní postava. Na lovištích začátečníků loví naráz nejvýš `life.beginners.hunters` botů (`beginners.test.ts`).
- Stavový panel ukazuje všechny postavy i s boty (`characterCount`, „Ve hře je # postav“, „V okolí“). Boti se nepočítají do `playerCount`, CCU, telemetrie, ekonomiky ani síně slávy a v invazi nemají body (`isBot` v simulaci).
  Nová statistika hráčů je musí vynechat; po transakci se ptej `isBotCharacter` (bot už může být pryč). Chování sdílí se zátěžovým nástrojem jen přes `tools/loadtest/src/kit.ts`.
- Hlava bota oživení je čistá (`apps/bots/src/life/mind.ts`, čísla `content/bots.yaml` `life`): hráč má vždy přednost, bere jen vlastní
  chráněnou kořist, nikdy nemluví. Každé pravidlo ustupování má test (`mind.test.ts`), nové přidej také.
- Vzácného tvora nikdy nenapadne žádný bot (ani v zátěžovém testu) a úkol s honem nevezme (`src/rare.ts`). Ze žhavé země boti do vteřiny
  sejdou a cíl na ní nemají (`StepOff`, `hurtingGroundOf` v `tools/loadtest/src/hazards.ts`; `pnpm loadtest` se nemění). Týž reflex je odvede z plochy na zemi a dokud neskončí, zpátky nejdou.
- Země, kam vede jen oblouk, není pro boty (`FootLand`): místo pro bota se vybírá jen tam, kam se dojde pěšky.
- Řetěz událostí patří hráčům: bot ho nezačne, nezvětší a oheň neuhasí. Bot oživení z místa kroku odejde a tabuli se zakázkou `event` nebo `encounter` boti vynechávají celou (`withoutEvents`).
- Jména botů jsou psaný seznam `roster.names` v `content/bots.yaml` (pravidla jako jména hráčů, hlídá `content:check`); bota s jiným jménem
  přejmenuje start serveru. `roster.seed` (vzhled, záložní jména) se po nasazení nemění. Zpráva o testu má vždy řádek kroku, který zastavila pojistka.
- Hráči nesmí překážet: klik na něj platí až po všem ostatním, na mapách je menší a šedozelený, bez nápisu o nové úrovni.
- Síň slávy: `GET /api/hall-of-fame` (jen s ověřeným e-mailem), jeden dotaz nejvýš za 60 s, nikdy účet ani e-mail. Okno se otevírá jen u **totemu**
  (`fame_totem`, rekvizita mapy, právě jeden v každé oblasti `town`: `FAME_TOTEMS` v `tools/map-gen/src/totems.ts`, na konci generátoru), v herní nabídce není.
  Je to věc klienta bez zprávy serveru: dosah, klávesa i zavření platí jako u rozhovoru (`fame/totem-visit.ts`), id výběru `−300 − index` nikdy nejde na server.
  Totem nikdy nebere klik ani `F` boji, kořisti, lidem a předmětům úkolů. Zapojení: `features/fame/feature.ts`,
  jmenovky jsou vrstva 3D světa `totems`.

### Události (invaze, řetěz a násobek XP)

Před změnou čti: ADR 0033, 0089 (řetěz), `docs/modules/events.md`, `client-events.md`; milníky M5.1 a R2 (§16–§22).

- Nepovinná část obsahu `events` (`content/events.yaml`). Invaze: `announced` → `running` →
  `success|failure` → `ended`, výsledky `success|failure|stopped|aborted`; moby invaze nemají
  `drop_table`.
- Kalendář má **jen server** (`src/events/schedule.ts`, `Intl` s `timezone`), sim dostává systémové
  příkazy `events.start`, `events.stop {reason gm|cli|maintenance|shutdown}`, `events.set_xp_boost`.
- Účinný násobek = ruční (GM/CLI, otevřený řádek `event_run` druhu `xp_boost`, skončí po
  `manual_max_hours`) ?? okno z rozvrhu ?? 1. Platí **jen pro XP za zabití** (`killReward(…,
xpFactor)`), nikdy pro `grantXp` a odměny.
- Zavřená zóna (drain údržby, zavřené okno, vypínání) žádnou invazi nespustí (`server_closed`); drain
  a SIGTERM běh ukončí `aborted` bez odměn (běh už v `success` odměny doručí), restart otevřené
  **invaze** označí `aborted` (`server_restart`), nevypršený ruční násobek XP naopak
  obnoví. Zmeškané plánované invaze se nedohánějí.
- Adaptér `rooms/zone-events.ts`: poll každých `EVENTS_POLL_INTERVAL_S` (5 s, 0 = vypnuto), rozvrh jen
  s `EVENTS_SCHEDULE_ENABLED`, fronta CLI `event_request` (starší 120 s = `expired`).
- S→C `event_state {id, kind, nameKey, phase, wave?, waves?, mobsLeft?, endsAt?, remainingMs?, xpFactor?,
xpSource?, outcome?}` celé zóně, `event_progress {id, share, eligible}` a `event_reward {id, nameKey, xp,
sp, currency, items, itemsForfeited?, xpForfeited?}` vlastníkovi; `system_msg` `notice.event.*` má
  v parametru `name` vždy i18n klíč.
- Odměna: příspěvek = poškození útočníkům + `heal_weight` × léčení HP ztracených s útočníky + `first_hit_points` za
  první zásah každého útočníka + `support_points` za dovednost na spojence s body; oprávněný má aspoň
  `max(1, min(threshold_cap, součet × min_share))` bodů. **Výše je podle úrovně a třídy postavy**
  (`reward.by_level`, `eventRewardFor` v `@ronnage/shared`: 4 % úrovně, asi 5 % jejích zlaťáků, lektvary její síly),
  bez `by_level` stejná pro všechny; pásma hlídá `event-economy.test.ts`. XP přes `grantXp`, peníze a předmět
  přes InventoryService (důvod `event_reward`, klíč `event:<instance roomu>:<běh>:<postava>`
  v `loot_claim`), tedy **přesně jednou** i přes reconnect; nedoručená počká na další `self`.
- Tabulky `event_run` (nejvýš jeden otevřený řádek na zónu a druh), `event_request` a `event_chain` (kde řetěz je).
- **Řetěz událostí** (`events.chains`): graf kroků `douse` (uhasit), `hunt` (zahnat) a `defend` (ubránit); výhra i prohra vede na další krok, dozvuk (`aftermaths`), nebo jen pauzu.
  Nový řetěz je jen YAML a texty, nový druh kroku je kód. Běží nejvýš jeden, i vedle invaze. Obsah: `event.foreign_fire` (od úrovně 15, sám), `event.high_water` („Velká voda“, od 20, začíná i končí mořem) a `event.fire_drill` (jen příkazem).
  - **Začíná přítomností** (`presence`: někdo od `min_level` je v oblasti `stay_s`), ne hodinami. Přijetí zakázky s cílem `event` zkrátí pauzu, postavě jednou za den.
  - **Dá se zahrát sám:** počet tvorů roste s hráči do `scale.radius_m` (25 m) od středu značky kroku, proto značka nesmí zasahovat mezi obchodníky v osadě. Jeden uhašený oheň je
    celý podíl. Prohraný krok platí 40 % (`failure_share`, `event_reward.partial`). Hlídá `chain.test.ts`, odměnu celého řetězu (≤ 8 % úrovně, ≤ 7 % zlaťáků) `event-economy.test.ts` v `tools/sim-runner`.
  - Nosiči ohně `mob.raid_*` mají vlastní tlupu i jména a žádnou kořist, živých je nejvýš 12 (`max_alive`), mimo `MAX_ZONE_MOBS`.
  - **Nejdřív zápis, pak odměna:** `events.chain_changed` s `awaited` → řádek `event_chain` → `events.chain_saved` → odměna a další krok, bez odpovědi po 10 s v paměti. Kdo spouští
    simulaci bez serveru, musí odpovídat také. Řádky `event_run` druhu `chain` mají vždy `ends_at` = `started_at`, jinak by je starší server vzal za ruční násobek XP.
  - Po restartu krok začne znovu, až je někdo v oblasti `presence` nebo na místě kroku, nejpozději za `resume.max_age_s`, jinak řetěz odpočívá; řetěz bez `presence` restart ukončí.
    Zavřená zóna ho drží (`events.chain_hold`).
  - S→C `event_state` druhu `chain` (`step`, `need`, `done`, `out`, `threat`) a `event_aftermath {id, aftermath | null, nameKey?, remainingMs?}`, oboje celé zóně. Oheň hasí `quest_use`.
    Kdo se vrátí na své místo do 20 s, dostane u řetězu i konce. Klient po dalším `self` v téže místnosti události nejdřív zapomene (`sameRoomAgain`), konec něčeho neznámého je tichý.
  - **Klient** (`features/event-chains`, `render/event-fires`, místa z `__EVENT_GUIDE__`): pruh kroku a invaze se dělí o výšku jednoho. Ohně a kouř vidí každý, pruh, hašení, značky a zvuky
    jsou až od `min_level`, s `helpers_from` už od něj (slabší přítel pomáhá a dostane svou odměnu, ale řetěz nezačne ani nezvětší). V boji vezme `F` jen oheň, u kterého postava stojí. Bez řetězu v obsahu nic z toho nevznikne. Pruh mluví slovy řetězu a kroku (`stepWordsOf`), nový řetěz potřebuje vlastní.

### Údržba a telemetrie

Před změnou čti: ADR 0026, `docs/modules/maintenance.md`, `telemetry.md`, `client-maintenance.md`;
milník P1.2.

- Okno údržby v tabulce `maintenance_window` (nejvýš jedno otevřené, jinak `already_open`) zapíše CLI
  nebo panel správy; `MaintenanceMonitor` (jeden na proces) ho čte každých
  `MAINTENANCE_POLL_INTERVAL_S` (5 s) a sdílí ho zóna i `GET /api/meta` (`maintenance {shutdownAt,
remainingMs, reason, closed} | null`).
- S→C `server_notice {kind scheduled|cancelled|closing|restarting, i18nKey, params?, shutdownAt?,
remainingMs?, reason?}` všem v zóně a novému joinu po `welcome`. Hráč vidí jen klíče
  `notice.maintenance.*` a čísla, **nikdy text operátora**.
- V čase T: join → 4010, `closing` všem, despawn každé postavy (i linger a čekající reconnect), čekání
  na uložení ≤ `MAINTENANCE_DRAIN_TIMEOUT_S` (20 s), pak `error` 4010 + zavření; proces běží dál se
  zavřenou zónou. Okno končí prvním startem serveru po T nebo `maintenance cancel`. SIGTERM:
  `restarting` + 4010 se stejným limitem uložení, který musí zůstat pod `stop_grace_period` 30 s.
- Telemetrie (`ZoneTelemetry`, `TELEMETRY_ENABLED`) jen ze serveru. **Žádný štítek metriky ani sloupec
  tabulky nikdy nenese id účtu či postavy, jméno ani IP**; hodnoty štítků jsou pevné výčty nebo id
  z obsahu.
- Trychtýř `ronnage_newcomer_funnel_total{step}` je po účtech: počítá jen první postavu účtu vůbec,
  i smazanou (`firstOfAccount`, `firstCharacterIdOfAccount`). Teplotní mapa: buňka 8 m a hodina UTC,
  tabulka `telemetry_heat`, úklid po `TELEMETRY_RETENTION_DAYS` (90).
- Metriky všech oblastí mají předponu `ronnage_` (`apps/server/src/metrics/`), seznam po milnících je
  v `docs/CONTRACTS.md` („Metrics“). Přejmenování = uprav i `ops/grafana/dashboards/ronnage-server.json`.

### Nastavení v účtu

Před změnou čti: ADR 0056, `docs/modules/client-account-settings.md`; milník M4.16 (§9).

- Hráče následují části účtu `controls`, `camera`, `view`, `chat`, `audio` (hlasitosti s vypínači), `display` (velikost rozhraní,
  monitor výkonu) a části postavy `tutorial`, `tracking`, `thumb` (dovednosti pod palcem), `fog` (`pins` server jen přijímá od starších klientů).
  V zařízení zůstává kvalita grafiky, celá obrazovka a `interface.showMapBots`. Chybějící pole nechá místní hodnotu.
- `GET|PUT /api/settings` (Bearer, bez brány ověření e-mailu, 30/min na účet a metodu, tělo ≤ 24 kB, limit každé části
  v `ACCOUNT_SETTINGS_SECTIONS` a `CHARACTER_SETTINGS_SECTIONS`), tabulka `account_setting`. Klient posílá **stáří** změny,
  ne čas. Vyhrává vyšší `format`, pak novější změna, mlha se sjednotí (nejvýš 12 kB). **`data` se nikdy nelogují.**
- Klient (`account-settings/`): obchody (stores) dál píší své záznamy, ale přes `synced.storage`, **nikdy rovnou
  `localStorage`**, jinak si změny nikdo nevšimne. Změna dostane čas až po prvním porovnání s účtem, proto nové
  zařízení účet nepřepíše. Jiný účet v témže prohlížeči: části předchozího se odloží (`ronnage.sync.v1`).
- Karty jednoho hráče se sledují (`storage` → `reread()`, `set()` zapisuje jen změněná pole). Kopie v prohlížeči patří
  účtu přihlášenému naposled; karta jiného účtu běží jen v paměti a nic neposílá (`checkOwner`). Část postavy změněná
  dřív, než ji stránka porovnala s účtem, čeká (`SectionMeta.base`).
- Smazání postavy maže její části v téže transakci. Bez spojení i odhlášený platí místní kopie.

### Účet, e-mail a postavy (HTTP API)

Před změnou čti: ADR 0005 (relace), 0011 (ověření), 0015 (vzhled), 0018 (obnova hesla), 0019 (hlášení
chyb), 0042 (mazání postav), `docs/CONTRACTS.md` (M1, M4.1, M4.3, P1, M4.11); milníky M4.1, M4.3, P1,
M4.11.

**Trasy** (`API_ROUTES` v `@ronnage/protocol`): `POST /api/auth/{register,login,refresh,logout}`,
`GET /api/auth/me`, `POST /api/auth/verify-email {token}`, `POST /api/auth/resend-verification`,
`POST /api/auth/password-reset/{request,confirm}`, `GET /api/meta`, `GET|POST /api/characters`,
`DELETE /api/characters/:characterId`, `POST /api/bug-report`, `GET|PUT /api/settings`.

- Ikona na ploše iPadu dostane od Safari kopii refresh cookie a **nikdy ji nepoužije**, jednou se přihlásí sama (`session/icon-sign-in.ts`);
  jinak by detekce reuse odhlásila obě.
- Access token (JWT, 15 min) jen v paměti klienta, refresh token v cookie `ronnage_rt` (httpOnly,
  SameSite=Strict, rotace + detekce reuse). Refresh a logout vyžadují hlavičku `x-ronnage-csrf: 1`,
  trasy s Bearer tokenem ne.
- `GET /api/meta` nese `serverVersion`, `protocolVersion`, `classes` (s `appearanceDefaults`),
  `character` (limity jména a počtu), `appearance.slots` (bez zastaralých možností),
  `emailVerification`, `passwordReset`, `maintenance`. `account.emailVerified` je v login, refresh i `me`.
- `HTTP_RATE_LIMIT_SCALE` násobí limity HTTP API (dev compose 20 kvůli E2E a botům, **v produkci vždy
  1**), nenásobí limity odesílání e-mailů na účet.

**Ověření e-mailu a obnova hesla**

- Účet vzniká neověřený. Přihlásí se, ale `/api/characters` vrací 403 `email_not_verified` a join 4007
  (`EmailVerificationGate` z DB). Žádná zadní vrátka: E2E a boti čtou odkazy z mail sinku
  (`RONNAGE_E2E_MAIL_SINK_URL`, `--mail-sink-url`) a ověřují skutečným API.
- Tokeny obou odkazů: 32 B base64url (43 znaků), v DB **jen SHA-256**, jednorázové, nový zneplatní
  starší; ověření 24 h, obnova 1 h. Odkazy `${PUBLIC_BASE_URL}/verify-email#token=…`
  a `/reset-password#token=…`: token je ve **fragmentu** (nedostane se do access logu), SPA ho pošle
  POSTem, nikdy ověření GETem.
- `password-reset/request {email}` odpoví **vždy 204** ještě před prací (neprozradí účet; neplatná,
  neznámá i zabanovaná adresa bez e-mailu, limity na účet tiché, 429 jen na IP).
  `confirm {token, password}`: 204, 400 `reset_token_invalid`, 410 `reset_token_expired`, 400
  `password_too_short|long`.
- Úspěšná obnova v jedné transakci: nový hash, `email_verified_at ??= now`, zneplatní všechny relace,
  zvýší `account.credentials_epoch`, smaže nepoužité tokeny. Relace nese epochu přečtenou **před**
  ověřením hesla a rotace ji kopíruje; refresh s jinou epochou = `401 session_expired`.
- **Obnova ukončí i běžící hry účtu** (`error` 4004) a staré access tokeny: nesou epochu, kdo někoho pouští dál, ověřuje je přes `withCurrentCredentials`, nikdy samotným
  `createAccessTokenService`. Zabanovaný dostane na trasách hry `403 account_banned` z `requireBearer(tokens, {now})`; nová trasa se musí rozhodnout, brána e-mailu o banu nemluví.
- Neúspěšná přihlášení: 5 za 15 min na e-mail **a adresu**, 100 na samotný e-mail (`http/login-attempts.ts`), jinak by majitele zamkl kdokoli.
- Limity odesílání na účet: `EMAIL_RESEND_COOLDOWN_S`/`EMAIL_RESEND_MAX_PER_DAY`,
  `PASSWORD_RESET_COOLDOWN_S`/`PASSWORD_RESET_MAX_PER_DAY`.

**Postavy**

- Nejvýš `balance.character.max_per_account` (3) **živých** postav, jinak 409
  `character_limit_reached {max}`; vytvoření i smazání zamyká řádek účtu. `GET` vrací jen živé od
  nejstarší s `maxCharacters` a `gear` (co má postava na sobě; kdo ve světě ještě nebyl, má tu startovní výbavu; bez odpovědi DB seznam bez `gear`).
- `POST {name, classId, appearance?}` kontroluje v pořadí třída → vzhled → jméno; chybějící sloty doplní
  výchozí vzhled třídy, nepovolená možnost = 400 `appearance_invalid`. Nové jméno (`validateNewCharacterName`) nesmí začínat jako správa
  (`reserved_beginnings`) ani se tvářit jako cizí (velké I místo malého l); dřívějších postav a botů se to netýká.
- Vzhled = mapa `slot → možnost` z `content/appearance.yaml`. **Id možností se nikdy nemažou ani
  nepřejmenovávají** (`deprecated: true`); `{}` v DB = výchozí vzhled třídy. Po založení neměnný,
  simulace o něm neví. Pravidla v `@ronnage/shared` (`resolveAppearance` nikdy nehází; `sturdy` je muž, `slender` žena, co patří jen jednomu z nich, má `bodies`), drát
  `encodeAppearance` / `decodeAppearance` (`body=sturdy;skin=fair;…`, ≤ 12 slotů, id ≤ 32, celek ≤ 400
  znaků).
- `DELETE` s tělem `{confirmName}` (NFC a oříznutí, jinak přesně) je měkké smazání (`deleted_at`): jméno
  je hned volné (částečný unikátní index), předměty, měna, ledger, audit a nahlášení **zůstávají**.
  Odpovědi 204, 400 `character_confirm_mismatch`, 404 `not_found` (cizí, smazaná i chybná id se
  nerozlišují), 409 `character_online`, 429 (10 za 600 s na účet).
- Souběh mazání a vstupu hlídá `CharacterDeletionGate` (`characters/presence-gate.ts`): postava
  přítomná v zóně (i linger, čekání na obnovení spojení, běžící despawn) = 409, během mazání
  `onAuth` i `onJoin` odmítnou 4005. Dotazy na živé postavy filtrují `deleted_at IS NULL`.
- Seznam postav i mazání čekají na dokončení ukládání při odchodu (`CharacterSaveBarrier`, nejvýš
  `LEAVE_SAVE_WAIT_MS` 2 s), klient před načtením na odchod z roomu (`LeaveGate`, 2 s).

**Hlášení chyb** (pro hráče „Zpětná vazba“, i nápady; id, trasy a CLI si název nechaly)**:** `POST /api/bug-report` (Bearer, bez brány ověření e-mailu, 5/h na účet, gm a admin bez limitu, tělo ≤ 32 kB,
`BugReportRequestSchema`) → `201 {id}`. Server texty prožene `redactDiagnosticText` (e-maily, tokeny,
řídicí znaky), i text zapnutého monitoru výkonu (`context.performance`), cizí `characterId` zahodí, **IP ani e-mail neukládá**. Tabulka `bug_report`, úklid po
`BUG_REPORT_RETENTION_DAYS` (90). **Nikdy obrázek:** hlášení nese pohled v číslech (`context.view`, jen čísla a id), úroveň a povolání doplní server a `bugReportViewPath` z toho složí adresu
režimu fotografie (řádek `open` v `reports show`, tlačítko v panelu správy).

### Klient a HUD

Před změnou čti: ADR 0013, 0016, 0022, 0025, 0043, 0047, 0082, `docs/modules/client-shell.md` (obrazovky, `Esc`,
nastavení, zvuk, vykreslování), `client-host.md` (funkce, okna, záměry, `F`, vrstvy 3D světa), `client-hud.md` (rozložení, tokeny šířek), `client-nav.md`,
`client-mouse.md`, `client-touch.md` (prsty, tablet), `client-tutorial.md` a `client-<oblast>.md`; milníky M4.4, M4.5, M4.8, M4.9, M4.11,
M4.13, M4.14.

- Obrazovky `title` → `entry` („Jak chceš hrát?“, viz Hosté) → `auth` → `verify` | lobby (`characters`) → `world`; odkaz z e-mailu má přednost.
  Vstup do světa (M4.15, `client-render-world.md`): načítací obrazovka stojí až do prvního úplného snímku,
  assety se stahují **před** připojením (≤ 10 s), po `self` ≤ 15 s; do té doby `inWorld` = false. Na
  `medium`/`high` se místo načítaného modelu **nikdy** nekreslí procedurální náhrada. Skok vlastní postavy
  nad 48 m kryje clona (≤ 4 s). Nová vrstva scény hlásí rozdělanou práci přes `pendingWork`/`loadingNear`.
  Hlavní renderer se mimo svět pozastaví, lobby má vlastní `WebGLRenderer` náhledu (uvolní se při odchodu).
- Nastavení: `ClientSettingsSchema` (`apps/client/src/settings/settings-schema.ts`), při načtení se
  platné hodnoty zachrání po polích, novější verze se ignoruje, výsledek i každé `set()` validuje Zod;
  změny se projeví hned. Jen v prohlížeči jsou i `ronnage.chat.v1`, `ronnage.tutorial.v1.*`,
  `ronnage.mapfog.v1.*` (mřížka 128 × 128), `ronnage.quests.v1.*`, `ronnage.dodge.v1.*`, `ronnage.crust.v1.*` (kolikrát už bylo „Uhni!“ a „Na kůru!“), `ronnage.slow.v1` (odpověď na nabídku nižší kvality), na telefonu `ronnage.phone_welcome.v1` (uvítání přečteno), `ronnage.phone_arc.v1.*` (volba vnějších kruhů) a `ronnage.played.v1` (už se tu hrálo).
- Pořadí `Esc` (jeden posluchač v capture fázi `input/escape-key.ts`, čistá funkce `ui/escape.ts`): zavřít
  tažení → horní překryv → herní nabídku → otázku a soupis v obchodu → obchod i s rozhovorem → rozhovor →
  otázku „Zahodit úkol?“ → okno Úkoly → síň slávy → knihu dovedností → okno Postava → zrušit cíl → otevřít nabídku.
  Kroky oken si okna přinášejí sama (`EscapePart`, `ESCAPE_ORDER`), `ui/escape.ts` žádné nezná.
  V textovém poli platí jen zavření překryvu a návrat z přihlášení; během rozpracovaného přihlášení nic.
  Otevřená nabídka blokuje vstup světa, hra běží dál.
- Výchozí klávesy (`input/keymap.ts`, `KeyboardEvent.code`, ADR 0055): WASD pohyb, `X` stop, `R` běh nebo chůze, `V` sednout,
  `F` a mezerník sebrat, použít předmět úkolu, uhasit oheň, projít obloukem, zavolat strážce, promluvit nebo číst u totemu (`pickup`), `E` útok (`attack`), `1`–`9`, `0` lišta (`hotbar_1..10`), `T` útočník na mě, šipky kamera, `C`
  okno Postava, `I` totéž okno (batoh), `K` dovednosti, `J` Úkoly (`quest_journal`), `M` mapa (otevře i zavře), `H` chat, `F10` správa. `RESERVED_CODES` (mj. `Escape`,
  `Enter`, `NumpadEnter`) přiřadit nejdou. `Shift` = druhá stránka lišty, dokud je držený (`hotbar_page`, ADR 0055 dodatek).
  `P` Družina (`party`). `Q`, `B`, `G`, `O`, `U` a `N` drž volné (klany).
  Dvě celé sady dává `keySet('default' | 'classic')`. Fokus v textovém poli uvolní držené klávesy
  (`WorldKeyRouter.textFocus()`), puštění `Cmd` také: macOS při drženém `Cmd` puštění kláves neposílá.
- Mezerník patří prvku jen tehdy, když na něj hráč došel tabulátorem (`input/keyboard-focus.ts`), jinak hře;
  stránku nikdy neposune.
- `Tab` (`util/tab-target.ts`, čistá funkce): útočník v obraze, pak koho má za cíl kamarád z družiny, pak ostatní v obraze podle vzdálenosti a směru pohledu,
  mimo obraz nebo pod okny jen když v obraze nikdo není; další stisk do 3 s jde dál, později začíná znovu.
- **Další útočník** (`features/combat/next-target.ts`, `controls.nextAttacker`, `client-mouse.md`): když padne vlastní cíl, klient vybere dalšího tvora, který útočí
  na postavu, a pokračuje v útoku. Nikdy toho, kdo na ni neútočí, a nikdy k němu neběží (útok až do 4 m za dosahem); s klávesami pohybu a po konci boje jen výběr;
  každý vlastní záměr a `Esc` to ruší, kořist na dosah ne.
- **Boj začatý dovedností pokračuje** (`features/combat/opener.ts`): po dopadu vlastní dovednosti pošle klient jedno `attack`, když žádný útok neběží; nikdy k tvorovi neběží ani nepřeruší sesílání.
- Myš (čistá funkce `input/click-intent.ts`): levé na zem = `move_to`; na živého moba = výběr + `attack`
  hned (`controls.clickAttack` `instant`) nebo až druhým kliknutím; na mrtvého moba a jiného hráče jen
  výběr; na kořist `pickup` (cizí chráněný drop se přeskočí, klik projde na zem); na NPC rozhovor, na předmět úkolu jeho použití. Krátké pravé =
  `App.interact(entityId)`, vstupní bod interakcí (kořist, NPC, předmět úkolu); tažení pravým = kamera (360°, náklon
  10–90°). `Alt` ukáže popisky kořisti.
- Okno Postava (`ui/character-window/`, vlastnosti + živá postava s výbavou + batoh) **není překryv**:
  svět běží, lišta i klávesy fungují, předmět na lištu jde přetáhnout rovnou. Přepíná ho
  `App.toggleCharacterWindow('character'|'bag'|'button')`; s knihou dovedností se vylučují. Postavu kreslí
  druhý malý WebGL kontext (`render/character-preview.ts`), při zavřeném okně stojí; ve světě smí být
  nejvýš dva kontexty. Jen zobrazuje zprávy serveru, žádný optimistický stav. Vybraný kus z batohu si postava v okně jen zkusí („Zkoušíš“), nic se neposílá.
- Kamera (`render/camera-rig.ts`, `docs/modules/client-camera.md`): **nekopíruje hrboly**, výška pohledu je průměr země kolem nohou a nahoru a dolů má vlastní tempo (hlídá `camera-ride.test.ts`, i že se u skal obraz nerozřízne o zem); vektor „nahoru“ se počítá z natočení a náklonu (90° je stabilní), při
  nízkém náklonu ji kopce a pod 25° i budovy (`render/world/camera-walls.ts`) zvednou nebo přitáhnou, domy a hradby Kotvína se místo toho rozplynou (`render/town/building-fade.ts`, i na `low`) a stromy v celém světě
  ustoupí celé před postavou, jejím cílem i útočníkem (`render/world/see-through.ts`, zůstane pařez);
  `currentPitch` hráče se tím nemění.
- Lobby má dvě obrazovky kolem jednoho náhledu postavy (`ui/lobby/select-view.ts`, `create-view.ts`). Otevře se s naposledy hranou postavou
  (`lastPlayedAt` ze serveru, `initialSelection`) v tom, co má na sobě; při tvorbě je bez čepice a kápě, aby bylo vidět vlasy.
- **Tvorba postavy** (`client-shell.md` „Scéna“): plátno je přes celou stránku, postava stojí ve `stageBox`, světlo `render/preview-stage/light.ts` je společné s oknem Postava a kamera jede na
  obličej jen podle `shotForChange`. Kdo stojí první a co smí „Náhodně“, říká `ui/lobby/people.ts`, co slíbí „Kým se staneš“, katalog předmětů (`promise.ts`). Postavu posuzuj **zepředu, z boku
  i zezadu**, na všech pletích, v lobby i ve světě: lobby smí mít jen lepší světlo, nikdy jinou postavu.
- Odhlásit se jde jen z úvodní obrazovky a obrazovky neověřeného e-mailu, vždy s otázkou (`ui/logout-dialog.ts`); herní nabídka má jen „Opustit svět“.
- **Velké okno** (`WindowPart` se skupinou `large`) hlásí hostiteli `opened`/`closed` a o sobě řekne, co dělá kolem sebe: ztmaví svět, skryje
  jmenovky, zakryje chat, posune obraz. Žádné okno nezavírá jiné jménem. Co v HUD zakrývá jmenovky světa, má atribut `data-hud-solid`.
- Věc na pevném místě, ke které se dojde a použije, má `SpotVisit` (`input/spot-visit.ts`); víc věcí na dosah hlásí `PEOPLE.addThingAtHand`.
- **Prsty a Safari** (`input/browser-gestures.ts`, `client-shell.md`): označování textu a zvětšení stránky dvěma prsty jsou vypnuté. Nikdy
  neposlouchej `gesturestart`/`gesturechange` na `document` ani `body`: Safari pak ztrácí kliknutí rychlých ťuknutí.
- Stav, na kterém záleží, ber ze zprávy nebo ze `selfChanged`, nikdy z `frame`: skrytá karta žádný snímek nekreslí.
- **Telefon ve světě** (ADR 0105, `docs/modules/client-phone.md`): hraje se naležato, přednost má výhled. **Nový díl obrazovky světa potřebuje řádek v `PHONE_PARTS`** (`ui/touch/phone/parts.ts`), jinak spadne záznam klienta, a místo ve
  `phone.css` nebo `phone-lanes.css`; rozměry hlídá `parts.test.ts`. V boji nesmí nic zakrýt postavu, její cíl ani plochu na zemi. Kruhy drží 12 bodů od sebe. Text, který posílá na místo, které telefon nemá, potřebuje `phone.<klíč>`. Zkouška
  `tools/touch-check --sizes phone-tabs,phone-small,phone-android`.
- **Okno na telefonu** je list přes celou stránku (`phone-windows.css`, mapa `phone-map.css`): nové okno i panel vyzkoušej `tools/touch-check --sheets` (jeden prst posouvá každý seznam, klávesnice nezakryje pole)
  a dej mu scénu. Přes otevřené okno nic ze světa neleží, krátká slova stojí v jeho hlavičce.
- **Telefon mimo svět** (ADR 0105, `docs/modules/client-phone.md`): rozhoduje jen `isPhoneMode()`, tablet ani počítač nesmí z toho vidět ani bod. Mezi „Hrát“ a „Jak chceš hrát?“ jednou uvítání `phone_welcome`
  s odkazem do počítače. Naležato nechá klávesnice iPhonu jen 92 bodů, s řadou karet 42: nový formulář patří do `phone-keyboard.css` (`kb-one-row`, `kb-field-only`) a odeslání ho zavře (`endWriting`).
  Návrat po zamčení řeší `ZoneConnection.pageSeen` (jen `handheld`): 4006 do 12 s po něm je vlastní staré spojení, potom konec.
- **Dotykový režim** (M6.7, ADR 0087, `docs/modules/client-touch.md`): jeden stav `input/touch-mode.ts`, v CSS jen `html.is-touch`, v kódu `isTouchMode()` a `whenTouch()`,
  zkouška `?touch=1|0`. **Bez něj se na počítači nesmí změnit bod obrazu ani řádek záznamu.** Jedno pravidlo: ťuknutí věc udělá, podržení (0,4 s) o ní řekne (`title`),
  s tažením ji nese. Dva tažené prsty = kamera (roztažení a sevření = přiblížení, `input/pinch.ts`), jeden nic, jen vlevo dole páčka (`steer` jako WASD, kamera se za ní netočí). Místo na ťuknutí má aspoň 44 px (`--tap`),
  v dolních rozích 48 × 48 px nic. Pozice lišty se pro prsty počítá z šířky stránky (78 px na 13″, 74 na 11″, konec `gauges.css`), všechno ostatní v celku je její podíl
  (`bar-size.test.ts`); výšku stránky ber z `--hud-height` (`100vh` v Safari počítá i lišty). Tlačítko, které skládá chat, se nesmí hnout. Rozložení jen přes tokeny (`--slot-size`, `--cluster-top`, `--chat-line`, `--left-floor`, `--cluster-floor`, `--topright-floor`, `--safe-*`, `--kb`), vrstva přes celou
  stránku má `inset: var(--whole-page, 0)`. Tlačítko nařizuje jen přes `PLAYER_ACTIONS`, stav bere z `CombatHud.addView`. **Text s klávesou, myší nebo kliknutím potřebuje i
  `touch.<klíč>`** v `cs.touch.yaml` (překladač ho vezme sám, `content:check` hlídá originál a parametry), slova jen pro prsty `ui.touch.*`.
- **Tři dovednosti pod palcem** (`ui/touch/skill-buttons.ts`, `client-touch.md`): co na nich leží, říká `thumb` třídy v YAML, pak první tlačítko odpovědi (místo 1), nakonec volba hráče (podržení → karta), která nikdy nezmění jiný kruh. Rozhoduje jen
  `skills/thumb-places.ts` (`thumbRow`, `withSkill`, `withAnswer`). Blíž než 98 × `--thumb` k Útoku nepatří žádná dovednost. Sledované úkoly nesmí zakrýt: třetí je jen tam, kde nad ní zbude místo (`--grid-third`). Stisk = `SKILLS.use`, nikdy vlastní cesta.
  Popisky dovedností začínají výsledkem z vlastních čísel (`skills/skill-results.ts`), nový druh účinku tam patří také.
- Panely oken otevírá `App.openHudWindow`, tedy stejné přepínače jako klávesy. Nastavení má záložky
  (`ShellPanel` = `settings|about`, `openShellPanel(kind, context, variant, {tab?})`), samostatný panel
  Ovládání není. Nastavení, „Správa hry“ i „Zpětná vazba“ se z herní nabídky otevírají **nad ní**
  a zavřením se do ní vrátí. Zvuk rozhraní jde jedním delegovaným posluchačem, `data-ui-sound="off"` ho vypne.
- Jméno a úroveň vlastní postavy stojí na jednom řádku stavového panelu („Miki · úroveň 3“, `.hud__identity`, úroveň z `progress`).
- HUD: `.hud__screen` je vlastní kontext vrstvení, nic z obrazovky nesmí vylézt nad překryv nabídek;
  rozložení drží CSS tokeny (`--topleft-bottom`, `--cluster-*`, `--chat-air`, `--skills-top`,
  `--maintenance-banner-h`), změnu šířky nebo výšky prvku ověř podle `client-hud.md`. Řada životů a many má
  šířku `--row-width` (dvě základní akce, lišta i čtyři tlačítka oken: `--basics-count` 2, `--menu-count` 4, `--cluster-full` 849 i s přepínačem stránek `--page-switch`, `--cluster-min` se počítá;
  medailon uprostřed). Pravý sloupec `.hud__right` pod minimapou drží panel cestovního kamene a pod ním sledované úkoly. Chat má **pevnou velikost**
  (`--chat-w`, `--chat-h`, 480 px), hráč ji nemění tažením ani nastavením (rozhodnutí uživatele),
  jen vedle otevřeného okna postavy se zúží (`--character-window-left`);
  skládání rozložení se počítá z `--chat-w-legacy`. Popisky ve světě pod
  HUD zmizí (`ui/hud-occluders.ts`). Vypnutý stavový panel (`interface.showStatus`) je skrytý jen
  vizuálně, jeho živá oblast pro čtečky zůstává.
- Minimapa a mapa kreslí tečky jen z AOI (atlas správců navíc všechny postavy, `admin/staff-map.ts`). **Podle mapy se nechodí** (ADR 0061, rozhodnutí uživatele): klik do minimapy
  otevře atlas, levý klik v atlasu jen vybírá a ukazuje jména; chodí jím jen zapnutý super režim a gm s adminem
  se jím přesouvají ke kamenům (`admin/map-rights.ts`, podruhé `App.moveFromMap`). Pravý nedělá nic, špendlík není. Každé otevření mapy ukáže postavu uprostřed (`openingView`). Cíl
  cesty drží jediný stav `route-target.ts`: značka na zemi, minimapa, mapa i kompas čtou jen ten. Klik do mapy na
  člověka, kámen nebo ruinu pošle postavu **vedle** (`npc/map-walk.ts`), server by střed odmítl.
- „Monitor výkonu“ (`interface.monitor`, `ui/perf-monitor/`) je jediný přepínač výkonu a odezvy: vypnutý nic neukazuje ani nezapisuje (délku snímku měří `renderer.ts` vždy, kvůli velikosti obrazu a nabídce nižší kvality).
  Tik serveru (`server_perf`, každé 2 s) dostává jen spojení s rolí gm nebo admin, nikdy hráč. „Celá obrazovka“ se
  neukládá, přepínač ukazuje skutečnost (`ui/fullscreen.ts`, pravidla v `docs/modules/desktop.md`).
- Zvuk jen přes rozhraní `GameAudio` (`audio/types.ts`). `AudioContext` vzniká a obnovuje se v události
  s aktivací uživatele (`Esc` ne), posluchače gest se **neodebírají** a obnovuje se každý stav kromě
  `running`/`closed` (Safari má i `interrupted`). Stav ukazuje `ui/sound-button.ts` (HUD, úvod, Zvuk).
- Nadpisy jen přes `var(--shell-serif)` (Cinzel, širší písmo: ověř šířku s nejdelším textem). Manifest zvuku
  `content/audio.yaml` (nepovinná část bundlu), chybějící soubor klient tiše přeskočí. Ilustrace a logo jen
  přes `ui/art.ts` (bez souborů CSS pozadí a textové logo). URL vždy z `import.meta.env.BASE_URL`.
- Data z obsahu dostává klient při buildu přes Vite define: `__RENDER_CATALOG__`, `__ITEM_CATALOG__`,
  `__SKILL_CATALOG__`, `__WORLD_GUIDE__`, `__NPC_GUIDE__`, `__CONTENT_HASH__`, `__ADMIN_CATALOG__`, `__AUDIO_MANIFEST__`, `__VOICE_CATALOG__`, `__TUTORIAL__`, `__EVENT_GUIDE__`, `__ENCOUNTER_GUIDE__`, `__TIDE_GUIDE__`, `__SHOAL_GUIDE__`, `__BUCKLE_RULES__`, `__PARTY_RULES__`, `__COMPANION_GUIDE__`, `__GEAR_SETS__`,
  `__CHAT_FILTER__`, `__GM_CONTEXT_MUTE_MINUTES__`, `__APP_VERSION__`; scénu, kolize a úkoly z virtuálních
  modulů. Změna obsahu tedy vyžaduje nový build klienta.
- Průvodce prvními kroky: `content/tutorial.yaml` (povinná část `tutorial`), jen klient; content-build
  hlídá, že ICU argumenty textu kroku jsou přesně parametry `keys`; navíc smí být jen
  `TUTORIAL_SETTING_PARAMS` (dnes `click_attack` a `always_run`, plní je klient z nastavení), které do `keys` nepatří.
- Vstup stránky je `src/entry.ts` (režim fotografie, jinak `main.ts`).

### Assety a grafika

Před změnou čti: ADR 0014, 0017, 0039, 0041, 0084, `docs/assets.md`, `docs/modules/client-render-world.md`,
`client-atmosphere.md`, `client-photo-mode.md`, `client-shell.md` (části o vykreslování); milníky M4.3,
M4.3.1, M6.2 (§18 kola vzhledu, §18.7 opravy).

- **Hlavy a vlasy** mají barvu i reliéf (`fine`, `docs/assets.md`): každý bod UV kůže musí mít v obrázku své místo (jinak šíje ukáže ústa), obrázky účesů jsou jen dva a účes je jmenuje v `paint`.
- GLB (KHR_mesh_quantization, WebP textury, **bez Draco a meshopt**, CSP se nemění) a WebP pod
  `apps/client/public/game/`, URL `<BASE_URL><soubor>?v=<prvních 8 znaků sha256>`
  (`render/assets/catalog.ts`), nginx `/game/` s `immutable` cache. Titulky `/CREDITS.md` se dál doručují.
- **Malované ikony** se hledají podle id (`item.<id>` → `asset.icon_item_<id>`, `skill.<id>` →
  `asset.icon_skill_<id>`, `currency.gold` → `asset.icon_ui_gold`); v UI vždy přes `itemArt`/`skillArt`/
  `actionArt` (`ui/art-icon.ts`), vektorová `icon` je náhrada. Nové přidá `pnpm assets:icons`; chybějící je jen
  varování `content:check`. Portréty lidí `asset.portrait_<jméno>` přidá `--kind portrait` (bez nich znak role).
  Vlastní dílo projektu má v receptu balíčku `own: true` a licenci `LicenseRef-RonnAge`, z OpenArtu `LicenseRef-RonnAge-NC` (jen nekomerční užití, ADR 0086; hlasy přímo z ElevenLabs mají balíček `ronnage_voices_own` bez omezení), **nikdy CC0**:
  veřejně ho uvolnit smí jen majitel projektu.
- **Hlasy** (ADR 0086, `docs/assets.md` „Hlasy obyvatel“): klip `asset.voice_<jméno>_<first|again|after|road|quest|ember|home>` (`VOICE_GREETINGS`) nebo `_pass1` (`VOICE_PASSING`, `VOICE_OCCASIONS`), slova v `recipes/voices.yaml` jsou jeden kus textu
  `npc_text.<jméno>.<pozdrav>`. Kdo ten kus textu změní, musí hlas nahrát znovu nebo odebrat (hlídá test). Střihy schválil majitel, neposouvat.
  Moc vysoká špička = tišší klip, nejvýš o 1 dB, nikdy limiter. Nový člověk potřebuje portrét i nahrávku (hlídají testy).
  Zvuk schválených klipů hlídá otisk `HEARD` (`voices.test.ts`), nikdy ho nepřepisuj. Klipy z 29. 12. 2026 mají vlastní otisky `OWN_RECORDINGS` a `OWN_MOMENTS`.
  Přehrává je jen klient (`docs/modules/client-voice.md`, `audio/speech.ts`): jeden hlas naráz, jen pozdrav a pokřik Popelářů (i slova strážce, `mob_call.<hlas>.<pokřik>`, `voices.calls`, před člověkem v rozhovoru ustoupí), bez klipu ticho, se ztlumenými „Hlasy“ se nic nestahuje.
  Věty Popelářů, když postavu ztratí, porazí nebo jim uhasí oheň (`voices.calls.moments`), pozná klient sám: jedna za dvě minuty, jen nejbližší. Tvor souboje, který není člověk (kámen Zpátky), má slova ve `calls.phases`, `cast`, `end` a `used`; Soumar čeká v `AWAITED_VOICES`.
  **Hlášky lidí, když jdeš kolem** (`features/passing`, čísla `voices.passing`): zřídka, jen z chůze, nikdy v boji, rozhovoru, poplachu, v kouři prohraného řetězu (jen `event_lost` smí), s oknem ani přes jiný hlas (`audio.speaking`); slova stojí vždy i v bublině,
  která je částí jmenovky. Věta pro chvíli (`VOICE_OCCASIONS`: po události, déšť, mlha, večer; `voice/occasions.ts`) obyčejnou jen nahradí, nikdy nepřidá (po události si smí vzít její příští tah předem). Že náměstí nezačne křičet, hlídá `passing-walks.test.ts`; vypínač `interface.passingWords` je v záložce Zvuk.
- **Zvuky tvorů** (`docs/modules/client-creatures.md`, `docs/assets.md` „Zvuky tvorů“): druh = `appearance.model`, předpis `recipes/creatures.yaml`, pravidla a soubory `creatures` v `content/audio.yaml`
  (nepovinná část). Hrají jen v klientovi pod obyčejnou ránou, nikdy hlasitější; do 32 m, kam server říká o všech. Nový tvar tvora potřebuje hlas nebo jméno v `silent` (`content:check`),
  lidé mají pokřiky; sny a kámen mlčí schválně. Klipy schválil majitel, otisk `APPROVED` (`creatures.test.ts`) nepřepisuj.
- **Viditelná výbava** (ADR 0084, `docs/modules/client-armour.md`): `PlayerState.worn` = pět id předmětů (`encodeWorn`), píše ho jen funkce serveru `worn`.
  Chybějící text = oblečení třídy, `''` = prosté oblečení a vlasy, neznámý kus = prosté oblečení, **nikdy díra**. Předmět nese rodinu (`look`) nebo model (`visual`),
  soubory a barvy rodin `content/visuals/wardrobe.yaml`, zdroj `tools/wardrobe` (`pnpm assets:wardrobe`, jen lokálně). Postava je jedna síť, barvy jsou uniformy.
  Rodina `keeper` svítí linkami a celá sada dýchá (`breath` ve `wardrobe.yaml`), poznaná jen z `worn`. Vrstvy a směsi rodin hlídají `keeper-lines.test.ts` a `short-skirt.test.ts`.
  Skupina `wear` nesmí do žádné fronty na pozadí: stahuje se, co je na obrazovce, a vlastní postava **před** vstupem (`ownCharacterOf`), po `self` už nic.
  Jediná výjimka je `WorldView.expectPeople` (kdo se za chvíli jistě objeví, dnes strážce Hlásky a stíny R3).
  Skrytá přilba = `interface.hideHead` (oko v okně Postava, Nastavení → Rozhraní) → C→S `set_look {hideHead}` (2/s); server ji neukládá, obrana se nemění.
- **Stavba postavy** (`docs/modules/client-figure.md`, čísla `content/visuals/figure.yaml`): štíhlé, sportovní tělo dělá klient jednou mapou při načtení souboru, soubory se nemění. Platí pro těla, klouby, všechny rodiny i obyvatele; hlavy, rukou
  a chodidel se nedotkne. Kdo změní `heights`, změní krok (`run_clip_speed_mps`, `CYCLE_M`) a `drop_m` póz vsedě. Hrdinové rodinného filmu: žádné přehnané tvary ani víc kůže.
- Rozpočet: vše ≤ 128 MB (dnes 45,2), hlasy ≤ 10 MB (dnes 9,35), první vstup (skupiny `lobby` + `world` a startovní výbava nejdražší třídy) ≤ 5 MB; moby líně (`lazy`), skupiny
  `detail` a `region` mimo první vstup. Položka manifestu `planned: true` je zástupce bez souboru, hotový
  milník žádnou nemá. Scratch pro archivy `RONNAGE_ASSET_SCRATCH` (mimo repo).
- První kvalita bez uložené volby je na tabletu a telefonu `medium`, na počítači `high` (`firstQuality`, `settings/quality.ts`). Pomalému počítači nižší nabídne `features/quality-offer`, **volbu hráče nikdy nepřepíše
  ani se na ni neptá**: kdo mění kvalitu z kódu, volá `takeOfferedQuality`.
- Kvalita `low|medium|high` (`settings/quality.ts`, přepínače v `RenderQuality`) se celá mění za běhu;
  obnovit stránku by potřeboval jen antialias plátna (`usesCanvasAntialias`), který dnes žádná předvolba
  nepoužívá (hrany od `medium` vyhlazuje post-processing). `low` = procedurální postavy a rekvizity, terén
  bez textur, žádný post-processing, částice ani průhledné střechy; modely, textury a LOD animací až `medium`/`high`.
- **Na shader nikdo nečeká** (`client-render-world.md` „Bez zaseknutí“): `render/patient-shaders.ts` vynechá, co ještě nemá přeložený program, a drží programy navždy; co zraní nebo zachrání,
  má `mustBeSeen`. Věc, která se skrytá čeká na svou chvíli, volá `drawOnceCovered`. Stojí to na vnitřku three r187: při změně verze ověřit v prohlížeči.
- **„Šetřit baterii“** (`graphics.saveBattery`, zůstává v zařízení, výchozí vypnuto, `renderQualityOf`): 30 snímků, nejvýš bod na bod, bez stínů mraků. Vlastní smyčka
  kreslení ve světě se ptá `isFrameDue` (`util/frame-pace.ts`). Jmenovka světa je vždy `WorldLabel` (`render/label-layer.ts`), nikdy `CSS2DObject`.
- **Klid** (`features/calm`, `RenderQuality.calmAfterS`, `calmFps`, `coveredFps`): 3 s bez pohybu, doteku a boje na dohled kreslí polovinu snímků, pod nabídkou a velkým oknem 30; první dotyk nebo rána vrátí plný počet hned, v boji nikdy. Co běží, zatímco postava jen stojí, si plný počet vezme přes `PACE.keep`.
  Kdo čte `matrixWorld` věci, která mohla být skrytá, volá `wakeMatrix` (`render/scene-matrices.ts`).
- Čísla vzhledu světa a postav jsou v `content/visuals/{world,environment,atmosphere,characters,wardrobe,figure}.yaml`.
  Post-processing jen z three addons. three r187 nemá `PCFSoftShadowMap` (`soft` = PCF s poloměrem z YAML).
- Vzhled přidává jen klient, nikdy nemění herní geometrii: kolize a cesty patří mapě (viz Svět).
- **Efekty akcí** (`client-effects.md`): knihovna `render/fx/` kreslí všechny rány, kouzla a okamžiky nejvýš třemi voláními, čísla a podoby jsou v
  `content/visuals/effects.yaml`. Nový efekt = podoba v YAML, nikdy vlastní mesh ani světlo; nová dovednost hraje podobu své rodiny (`vfx`), vlastní řádek ve
  `skills` hlídá test. Co se stalo, řekne světu funkce `effects`, co se zahraje, ví jen `action-effects.ts`.
- **Plochy na zemi** (R2.1, `render/ground-marks/`, tamtéž): svítící okraj = ještě to platí; co udeřilo nebo bylo přerušeno, okraj nemá. Tvar a pohyb to říkají dřív než barva.
  Ohlášený útok má v `effects.yaml` i `land`, v `content/audio.yaml` řádek ve `skills`. Zlatá lišta sesílání se zářezem jde přerušit, šedá se zámkem ne.
- Kotvín (M6.3, ADR 0053, `client-town.md`, `client-town-life.md`): budovy, hradby a nábřeží staví procedurální
  stavebnice `render/town/` (jeden materiál, části města po 48 m), drobné rekvizity a světla `town-life.ts`;
  ostatní rekvizity dál `prop-layer.ts`, model bez kusu do 0,75 × `landmarkViewM` od kamery se nekreslí.
- Vzduch dozvuku řetězu (`Atmosphere.setAir`, `render/atmosphere/air.ts`) mění jen mlhu, světlo a plameny, nikdy nepřidá světlo, síť ani volání kreslení; platí i na `low`.
- Slaniska a Vraní útesy (M6.4): barvy a povrch kreslí `render/world/region-ground.ts`, vrak, solné pánve a čedič `render/town/{shipwreck,salt-works,basalt}.ts`.
  Podíl kraje nese vrchol (`terrainRegion`), vzdálená síť má tutéž kresbu zjednodušeně (`REGION_FAR_GLSL`): měň obojí. Shader pozná sůl a čedič podle barvy vrcholu: po změně `REGION_COLORS` ověř prahy (`region-ground.test.ts`). Trup vraku v klientovi a `WRECK_HULL` v map-gen musí souhlasit.
- Ladění: `?debug=render` (`globalThis.__ronnageRender`), režim fotografie bez sítě
  `?debug=photo&view=…` (`globalThis.__ronnagePhoto.ready`, 37 pevných pohledů, `qset=`, `fixedres=1`).

### Obsah a mapa

Před změnou čti: `docs/maps.md`, `docs/CONTRACTS.md` (části „Content“), `docs/world/greenhollow-world.md`
(svět); schémata v `packages/content-schema/src/`.

- Povinné části bundlu mj. `appearance`, `assets` (generuje `pnpm assets:build`), `visuals`, `tutorial`,
  `maps`, `balance.skills`; nepovinné `audio`, `voices`, `moderation`, `events`, `quests`, `encounters`, `sets`, `walks` (počítá content-build), `zone.tide` s `balance.tide`, `balance.party`, `companions` s `balance.companions`, `visuals.environment`,
  `visuals.atmosphere`, `visuals.effects`, `visuals.figure`, `balance.world` (bez něj je cestování vypnuté), `balance.chest`, `balance.buckles` a `balance.ai.dormancy`.
- Mapa: `content/maps/<jméno>.tmj` (id `map.<jméno>`) + `<jméno>.height.png` (16 bit), generuje
  `pnpm map:generate`. content-build ji kompiluje do `ContentBundle.maps`, klient dostane scénu a kolize
  při buildu.
- Zóna: spawny `{mob, count, area}` (obdélník `mob_area` z mapy) nebo `{mob, count, center, radius}`,
  `areas`, `waystones`, `respawn_points`, nepovinné `portals`. Kruhové spawny hlídá `checkWorldRules` (průchozí a dosažitelný
  střed, ≥ 60 % průchozí plochy, odstup od měst a kamenů, agresivní mob ≥ 80 m od Lipovce), **nejvýš
  1 720 mobů na zónu** (`MAX_ZONE_MOBS`, dnes 1 716 i se dvěma doupaty, z toho 438 na pobřeží a 230 na mělčinách; místo je asi na 500 dalších, strop zvedne až ten, kdo je přidá a tick změří, ADR 0101); skupiny po 6–8, okraje dvou skupin ≥ 12 m od sebe; hustotu kolem Lipovce i na pobřeží hlídá `density.test.ts` a `coast-regions.test.ts`. Rekvizita `signpost` má povinný `label_key` (jinde zakázaný),
  povrch `ford` je průchozí brod a jeho buňky nesmí být blokované.
- **Lidé stojí u svého domu nebo věci, ne na hromadě** (ADR 0085): dva stojící aspoň 8 m od sebe, k obchodníkovi od kamene nebo návratu nejvýš 60 m chůze (`town-people.test.ts`),
  štít obchodu jde za nimi. Vozy skladu u západní brány tábora U Hlásky staví `camp-store.ts` až po dokončené zemi (po něm už jen hrad). Stráže (role `guard`) jen mluví, nebojují a žádný text to nesmí slibovat. Kde kdo stojí, říkají i čísla v `tools/e2e` a pár textů.
- Lidé (`content/npcs`, `dialogues`, `shops`): každá oblast `town` a každý cestovní kámen má člověka do
  40 m, každý člověk je umístěný, má portrét a oděv (`look.legs`, `look.wear`: `skirt`, `apron`, `cloak`, `shawl`,
  `scarf`, `bun`), promluva ≤ 240 znaků, volba `end` bez podmínky. Kusy `glade`, `ridge`,
  `ashen` a předměty `epic` se nikdy neprodávají, řada `beacon` jen v `shop.beacon_arms`.
- Třída: `attributes` (vlastní neutrální názvy Síla, Obratnost, Odolnost, Intelekt, Moudrost, Vůle),
  `combat`, `growth`, `appearance {…, attack_anim: melee|cast, defaults}`, `skills`. Předmět: `rarity`, `icon`,
  `look` (oblečení), `visual` (věc do ruky), `classes`, `req_level`, `stats`, `use`.
- content:check odmítá rodově zabarvené texty (`findGenderedWording`): hráče oslovuj neutrálně. Odmítá i `<…>` v textu (klient by místo něj ukázal klíč). Klíč musí
  existovat v každém katalogu; desetinná čísla v textech jako `{seconds, number}`.
- Popeláři a 7. kapitola jsou v `cs.ashfolk.yaml` (`ashfolk-i18n-keys.ts`), řetěz „Cizí oheň“ v `cs.foreign-fire.yaml`, slova klienta k řetězu v `cs.event-chain.yaml` (`event-chain-i18n-keys.ts`). Vrchol, konec 7. kapitoly a výměna uhlíků jsou v `cs.summit.yaml`,
  oblouky a souboj v klientovi v `cs.summit-ui.yaml`, sada v `cs.keeper.yaml` (klíče `<jméno>-i18n-keys.ts`), strážce a odmítnutí v `cs.encounters.yaml`, levá ruka devátého hlasu a její úkol v `cs.ninth-voice.yaml`, přezky v `cs.buckles.yaml`, hrad v `cs.castle.yaml` a `cs.castle-life.yaml`. Texty M4.16 jsou v `cs.owner.yaml` (povinné klíče `owner-i18n-keys.ts`), texty krajů pobřeží v `cs.coast.yaml`, `cs.west.yaml` a `cs.east.yaml`.
- Texty se pojmenovávají `<druh>.<id>.*` (`item`, `skill`, `mob`, `area`, `waystone`, `sign`, `npc`, `npc_text`, `shop`), rozhraní
  `ui.<oblast>.*`, chyby `error.*`, oznámení `notice.*` a `system.*`.
- Testy nad skutečnou mapou čtou `content/dist`, proto před nimi spusť `pnpm content:build`.

### Provoz

Před změnou čti: ADR 0003, 0020, README (env tabulka, nasazení), `ops/backup/README.md`,
`docs/CONTRACTS.md` („Server config“, „Compose“), `docs/modules/host.md` (start nanečisto, úložiště, čekání při vypnutí).

- Konfigurace z env validovaná Zodem v `apps/server/src/config.ts`; výchozí hodnoty v `.env.example`
  a v README (env tabulka). Nová proměnná = config, `.env.example`, compose i env tabulka.
- Repozitáře mají Drizzle i paměťovou implementaci (`persistence/<x>.ts`, `memory-<x>.ts` pro testy);
  změna rozhraní nebo chování patří do obou. Úložiště funkce má token v `rooms/host/tokens.ts` a řádek `.set(…)` v `src/index.ts`. Start ukončí
  chyba funkce i zpráva bez jediného vlastníka (zkouška nanečisto před `listen`), v produkci i chybějící úložiště (`requireStores`).
- Údržba i SIGTERM čekají na jeden seznam zápisů (`ZoneRoom.writesSettled`); nový zápis funkce patří do `settle` nebo `settleBeforeSaves`.
- Spojení s DB ztracené uprostřed transakce smí shodit jen tu transakci: `createDatabase` má posluchač `error` na
  každém klientovi poolu (jinak výpadek PostgreSQL ukončí proces). Do poolu se spojení vrací, jen když transakce opravdu skončila
  (`transactionsOf`), jinak se zavře: vlastní `drizzle` nad poolem to nesmí obejít.
- `GET /health` → `{status, version, db}`, při výpadku DB 503. `/metrics` jen na interním listeneru
  `METRICS_PORT` 9464 (v compose jen v síti `ronnage_obs`), nikdy přes veřejný vstup.
- Kontejner serveru běží vždy v produkčním režimu: `JWT_SECRET` (min. 32 znaků) je povinný (dev override
  má veřejnou vývojovou hodnotu, `docker-compose.prod.yml` ho vyžaduje v `.env`).
- Pošta: nodemailer, jen env `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`,
  `SMTP_FROM_NAME`, `SMTP_USE_TLS` (výchozí true: STARTTLS, port 465 implicitní TLS),
  `SMTP_VALIDATE_CERTS` (výchozí true); staré `SMTP_SECURITY`/`SMTP_VERIFY_CERT` = chyba při startu.
  Produkce s `EMAIL_VERIFICATION_REQUIRED` bez `SMTP_HOST`/`SMTP_FROM`/`PUBLIC_BASE_URL` nenastartuje;
  v produkci je `PUBLIC_BASE_URL` povinné i bez ověření e-mailu, kdykoli je nastavené `SMTP_HOST` (mimo
  produkci výchozí `http://127.0.0.1:8080`). Token, odkaz ani `SMTP_PASSWORD` se nelogují (odkaz
  jen v log režimu mimo produkci).
- Server jde ven jen sítí `ronnage_egress`. Vývojový `mailsink` (`tools/mail-sink`): SMTP 127.0.0.1:2525,
  HTTP 127.0.0.1:8025, síť `ronnage_dev_mail`.
- Úklid (`housekeeping.ts`, každých `HOUSEKEEPING_INTERVAL_S`) maže stará hlášení, prošlé tokeny i relace (relace hostů nikdy, počítá se od nich jejich odstranění),
  `loot_claim` a teplotní mapu; `item_ledger` a `gm_audit` nikdy.
- Zálohy: služba `backup` (profil `backup`, uid 70, read-only, jen síť `ronnage_db`), `pg_dump -Fc` každých
  `BACKUP_INTERVAL_S` (6 h), rotace `BACKUP_KEEP` (28), úložiště volume nebo `BACKUP_DIR`
  (`chown 70:70`). Obnova **jen** přes `restore.sh --confirm <dump>` se zastaveným serverem (nová DB, pak
  výměna, stará zůstane jako `ronnage_before_restore_<čas>`); **nikdy** `pg_restore --clean` do živé DB.
  Zkouška obnovy `restore-test.sh`, v CI job `backup-restore`. Zálohy nejsou šifrované ani kopírované mimo stroj.
- Aplikace pro macOS a Windows (`desktop/`, mimo workspace; ADR 0054, `docs/modules/desktop.md`): workflow `desktop.yml` jen ručně
  nebo značkou `desktop-v*` nad commitem v `main`, image `…-downloads:<verze aplikace>`, volitelná služba a profil `downloads` (síť
  `ronnage_downloads`, `RONNAGE_DOWNLOADS_TAG`), ven jen přes nginx klienta `/download/`. Klient aplikaci pozná jen podle
  User-Agentu `RonnAge/<verze>` a jen kvůli nabídce (`apps/client/src/desktop/`). Texty `cs.desktop.yaml`.
- Návrat ke staršímu image po migraci `0013` jen s ručním rollbackem (README „Před nasazením…“); `0014` až `0027`
  starší server snese beze změny (po otevření hodností IV až VI už ne za `0025`, viz [P6](docs/milestones/P6.md) §4). `0018` až `0025` a `0027` při startu čekají na běžící zálohu: nikdy nenasazovat během ní.
  **Návrat na 20261227.0700 a starší ale bere úrovně:** starší obsah má strop 20, kdo je na 21 až 23, toho při vstupu uloží jako 20 bez zkušeností (`docs/CONTRACTS.md`, P1).

## Workflow

- Před změnou modulu si přečti `docs/modules/<id>.md` a relevantní ADR, před novou funkcí mimo simulaci `docs/modules/host.md` a `client-host.md`.
- Malé kroky: jeden milník = více PR, každý PR s testy. Testy jsou deterministické (seed, `ManualClock`).
- Před commitem: `pnpm check` (minimálně `pnpm content:build && pnpm test && pnpm content:check && pnpm lint:boundaries`;
  bez čerstvého `content/dist` se testy nad skutečnou mapou přeskočí nebo čtou starou).
- Architektonickou změnu zapiš jako ADR do `docs/adr/`.
- Dokumentaci udržuj průběžně v každé změně, ne až na konci: tabulka milníků v `README.md`
  (stav, nové milníky), `docs/milestones/M<n>.md`, `docs/CONTRACTS.md`, `docs/modules/<id>.md`,
  integrační konstanty v tomto souboru a env tabulka v README. Změna bez aktualizované
  dokumentace není hotová.
- Tento soubor čte každý agent celý: integrační konstanty **přepisuj na současný stav** v příslušné
  oblasti, nepřidávej odstavec za milník. Historie, důvody a detaily jednoho modulu patří do `docs/`.
- Verze aplikace je CalVer `RRRRMMDD.HHMM` v `/version.json`. Při vydání ji zvyš: server ji
  vrací v `/health`, klient ji má zapečenou v buildu a ukazuje v rohu. Ke každé verzi napiš hráčům blok v `content/i18n/cs.news.yaml` (Novinky, hlídá test).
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
