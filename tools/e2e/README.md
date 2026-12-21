# @ronnage/e2e – end-to-end test přes veřejný vstup

Skript projde scénáře milníků M1 ([docs/milestones/M1.md](../../docs/milestones/M1.md) §10.3),
M2 ([docs/milestones/M2.md](../../docs/milestones/M2.md) §8.3), M3
([docs/milestones/M3.md](../../docs/milestones/M3.md) §8) a M4
([docs/milestones/M4.md](../../docs/milestones/M4.md) §9) stejnou cestou jako prohlížeč: HTTP API pod `/api` a Colyseus pod `/ws` přes nginx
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
pnpm e2e -- game --base-url http://127.0.0.1:5173   # m1 až m4 proti pnpm dev (Vite proxy)
pnpm e2e -- all                  # entrypoint + m1 až m4 (jen compose stack)
```

Návratové kódy: `0` vše prošlo, `1` selhala kontrola (zpráva říká který krok a co přišlo),
`2` špatné argumenty.

## Nastavení

Volitelně `cp tools/e2e/.env.example tools/e2e/.env`. Proměnné nastavené v shellu mají přednost.

| Proměnná               | Výchozí hodnota                    | Význam                                             |
| ---------------------- | ---------------------------------- | -------------------------------------------------- |
| `RONNAGE_E2E_BASE_URL` | `http://127.0.0.1:8080`            | veřejný vstup (přepíše ho `--base-url`)            |
| `RONNAGE_E2E_PASSWORD` | testovací hodnota z `.env.example` | heslo všech testovacích účtů (nikdy se nevypisuje) |

Testovací účty jsou pevné: `e2e-a@ronnage.test` (postava Jiskřena, Runový mág)
a `e2e-b@ronnage.test` (postava Kamenoslav, Strážce) pro `m1`, `e2e-c@ronnage.test` (Brouzdal,
Strážce) a `e2e-d@ronnage.test` (Hlídalka, Runový mág) pro `m2`, `e2e-e@ronnage.test` (Vlkobijec,
Strážce) pro `m3`. Scénář `m4` si při každém běhu založí nový účet `e2e-m4-<náhodný
hex>@ronnage.test` se strážcem `Lovec<8 náhodných písmen>`, aby vždy začínal na úrovni 1 s 0 XP
(spotřebuje jednu registraci z limitu na běh; heslo je stejné `RONNAGE_E2E_PASSWORD`). Oddělené účty zaručí, že chůze v `m2` ani boj a smrt v `m3` nikdy nepohnou
postavami jiných scénářů. Doména `.test` je rezervovaná, žádný
skutečný e-mail to není. Při prvním běhu se účty i postavy založí, další běhy je jen použijí
(skript se nejdřív přihlásí, registruje jen při `invalid_credentials`, takže opakované běhy
nespotřebují limit registrací 10 za 10 minut). Když účet existuje s jiným heslem, skript
skončí s radou nastavit `RONNAGE_E2E_PASSWORD`. Proti serveru, kam mají přístup i jiní, použij
vlastní heslo.

## Scénáře

| Scénář       | Spuštění                 | Co dělá                                                                                                                                                                                                                                                           |
| ------------ | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `m1`         | `pnpm e2e` (výchozí)     | herní akceptace M1 (níže)                                                                                                                                                                                                                                         |
| `m2`         | `pnpm e2e -- m2`         | pohyb, AOI a uložení pozice (níže)                                                                                                                                                                                                                                |
| `m3`         | `pnpm e2e -- m3`         | moby, boj, smrt a oživení (níže)                                                                                                                                                                                                                                  |
| `m4`         | `pnpm e2e -- m4`         | zkušenosti, úrovně a jejich uložení (níže)                                                                                                                                                                                                                        |
| `game`       | `pnpm e2e -- game`       | `m1` až `m4` (herní scénáře všech milníků, funguje i proti `pnpm dev`)                                                                                                                                                                                            |
| `entrypoint` | `pnpm e2e -- entrypoint` | jen nginx kontejner: `index.html` a hashované assety (immutable cache, CSP bez inline skriptů, v bundlu jsou cesty API a české texty), `/ws/api/*`, `/metrics`, `/ws/metrics` → 404, žádné CORS hlavičky pro cizí `Origin` (API i Colyseus), tělo nad 32 kB → 413 |
| `all`        | `pnpm e2e -- all`        | `entrypoint`, `m1`, `m2`, `m3` a `m4`                                                                                                                                                                                                                             |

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
   živého. Po zabití přijde `xp_gain` s `xp > 0`, `sp >= 0` a `source` = id vlka a pak `progress`,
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

## Poznámky

- `m3` počítá s čísly z obsahu (vlk `respawn_s` 15,
  `balance.spawn.corpse_s` 4) a s mapou zóny ze stejného commitu jako server. Žádný vývojový
  přepínač serveru nepotřebuje: čeká na skutečný respawn vlka.
- `m4` předpokládá, že XP za vlka (40 na úrovni 1) a tabulka `xp_to_next` dávají level-up po
  třech vlcích; jiná čísla v obsahu scénář nerozbijí, jen se level-up nemusí stihnout.

- Krok 9 předpokládá výchozí `REFRESH_REUSE_GRACE_S` (10 s). S hodnotou `0` server starou
  cookie vyhodnotí jako reuse (401) a krok selže.
- Rate limity jsou v paměti serveru. Desítky běhů za minutu z jedné IP narazí na limit
  přihlášení (20 za minutu); restart serveru je vynuluje. Dev compose je násobí
  `HTTP_RATE_LIMIT_SCALE=20`.
- `m2` potřebuje mapu zóny z commitu, ze kterého běží server (souřadnice z M2.md §4.4). Když
  předchozí běh skončil uprostřed, krok 2 postavy vrátí. Při odmítnutí (např. postava stojí
  příliš daleko po ručním hraní za C nebo D) pomůže čistá databáze.
- Výstup je jen popis kroků, tokeny, cookies ani heslo skript nevypisuje.
