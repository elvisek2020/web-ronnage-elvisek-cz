# Chat (serverová služba)

Kód: `apps/server/src/chat/` (čisté jádro) a `apps/server/src/rooms/zone-social.ts` (napojení
na zónovou room), pravidla textu `packages/shared/src/moderation.ts`, čísla a seznamy slov
`content/moderation.yaml`. Rozhodnutí: [ADR 0023](../adr/0023-chat.md) (chat),
[ADR 0024](../adr/0024-roles-moderation.md) (role, sankce, audit). Specifikace:
[M4.7 §6](../milestones/M4.7.md). Světový účinek GM příkazů: sim modul [gm](gm.md).

## Proč ne sim modul

Chat nemění stav světa, zato potřebuje data účtu z databáze (blokace, umlčení, role) a nástěnný
čas sankcí. Je to proto tenká serverová služba s čistým jádrem: žádný Colyseus, žádná databáze,
žádné logování, čas jen přes injektovanou funkci `now` (room předává `Date.now`, testy ruční
hodiny). Ze simulace čte jen přes veřejné API (`visibleTo`, `Position`).

## Části

| Soubor                             | Obsah                                                                                                                                                         |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chat/chat-service.ts`             | `ChatService.send(sender, payload, directory)`: algoritmus níže, čítač id zpráv zóny (od 1), zápis do kruhového bufferu.                                      |
| `chat/rate-buckets.ts`             | Token buckety podle **účtu** (relog ani jiná postava účtu je nevynuluje), plynulé doplňování, `zone` bere z obou bucketů atomicky, úklid plných bez časovačů. |
| `chat/repeat-guard.ts`             | Klíče `chatSpamKey` přijatých zpráv účtu za posledních `repeat.window_s`.                                                                                     |
| `chat/ring-buffer.ts`              | `ChatRingBuffer(ring_buffer_lines)`: poslední řádky zóny jen v paměti, `recentFrom(nameKey)`, `contextFor(…)` pro nahlášení.                                  |
| `rooms/zone-social.ts`             | `ZoneSocial`: chat, GM příkazy, blokování, nahlášení, poll moderace, `chat_status` a `block_list` po `self`.                                                  |
| `persistence/memory-moderation.ts` | Paměťový `ModerationRepository` pro testy (implicitní účty, pomocníci `setRole`, `setBannedUntil`, `failMethod`, …).                                          |

## Algoritmus `send` (pořadí je závazné)

0. **Mlčí** (G1, `ZoneSocial.onChat`, ještě před `send`): host a postava s daným jménem → `guest`, žádný token se nespotřebuje ([guests.md](guests.md)).
1. **Umlčení**: aktivní `mute` odesílatele → `chat_rejected muted` (`params.until`, trvalé
   umlčení klíčem `chat.rejected.muted_permanent` bez parametrů). Token se nespotřebuje.
2. **Limit**: profil podle stáří postavy (`now − character.created_at <
new_character.age_minutes` → přísnější `new_character.rate` / `zone_rate`); `zone` bere
   z obou bucketů, jen když oba mají token → `rate_limited` (`retryInS` = `params.seconds`, celé
   sekundy ≥ 1, podle prázdnějšího bucketu). Každý další krok už token spotřeboval.
3. **Text**: `collapseRepeatedChars(text, max_repeated_chars)`, pak `checkChatText` →
   `blocked_word` / `link`. Vulgarismy (`profanity`) projdou, maskuje je klient.
4. **Opakování**: stejný `chatSpamKey` už `max_same`× v okně → `repeated` (zaznamenávají se
   jen doručené zprávy).
5. **Směrování**: `say` → postavy do `say_radius_m` (30 m) od odesílatele, které zároveň leží
   v jeho AOI; `zone` → všichni v zóně; `whisper` → postava podle `characterNameKey(to)`
   (nikdo → `not_found {name}`, stejná postava → `self`, příjemce, který neumí odpovědět (G1) → `guest` s klíčem
   `ui.guest.whisper {name}`, blokuji právě toto jméno → `you_blocked {name}`). Jiná postava zablokovaného účtu `you_blocked` nedostane (prozradilo
   by to, že obě patří jednomu účtu): šepot se tiše zahodí jako šepot blokujícímu, odesílatel
   dostane běžnou ozvěnu. Rozhoduje uložené jméno z blokace (`ChatSender.blockedNameKeys`).
6. **Blokace**: příjemci, jejichž účet blokuje účet odesílatele, zprávu nedostanou; šepot
   blokujícímu se tiše zahodí (odesílatel dostane běžnou ozvěnu).
7. **Zpráva** `chat_message {id, channel, fromEntityId, fromName, staff?, text, ts}`, ozvěna
   odesílateli (u šepotu navíc `toName`), řádek do kruhového bufferu (i tiše zahozený šepot).

Lingering postavy (odchod v boji) ani postavy, které moderace právě odpojuje, chat nevidí ani
nedostávají.

## Pravidla textu (`@ronnage/shared`)

Vstup je text po normalizaci na drátě (`normalizePlainText` v `@ronnage/protocol`, schéma
`plainText`): NFKC (znaky plné šířky a jiné kompatibilní tvary se složí na běžná písmena a tečky),
bez neviditelných znaků `\p{Cf}` (nulová mezera, spojovače, měkký spojovník, BOM, tagy; ZWJ mezi
dvěma emoji zůstává), nejvýš 3 kombinující znaky za sebou (proti „zalgo“ textu). Filtr tak
kontroluje přesně to, co příjemci uvidí; slovo rozdělené neviditelným znakem projde jako celé.

Token = souvislý běh písmen, číslic, kombinujících znaků a klíčů `filter.leet`; leet symboly na
konci tokenu se zahodí (`Ahoj!!!` → `Ahoj`, ale `$h1t` zůstane). Normalizace: malá písmena (cs),
bez diakritiky, leet → písmena (`filter.leet` mapuje i podobná písmena cyrilice a řečtiny
a latinská písmena bez rozkladu jako `ł`), zbylé číslice pryč; `plain` = běhy delší než 2 zkrácené na 2,
`collapsed` = každý běh na 1. Tři a více jednopísmenných tokenů za sebou se spojí („k u r v a“).
Shoda: přesná položka (`plain` nebo `collapsed`), položka s `*` jako předpona; `allow` má
přednost. Odkazy: `http(s)://`, `www.`, nebo `jméno.tld` pro TLD ze seznamu (záměrně bez `to`
a `co`: chybějící mezera za tečkou v české větě by vypadala jako adresa); tečky jiných písem
(`。 ｡ ． ﹒ ․`) platí za tečku. Maskování mění každý
kódový bod v nalezeném úseku na `•`, délka zůstává. Seznamy jsou vlastní (čeština + angličtina)
a ladí se jen v `content/moderation.yaml`; test se skutečnými seznamy
`apps/server/test/chat-filter-content.test.ts` hlídá i falešné shody na běžných větách.

## Napojení na room

- `onAuth` načte `joinProfile` hned po tokenu: chyba DB → 4500, neexistující účet → 4004,
  ban → **4008** (`zoneJoins{result="banned"}`), teprve pak e-mailová brána (4007), postava
  (4005) a kontrola obnovy (4006). Profil jde do `client.auth.profile`; data z něj (a
  `character.created_at`) se po matchmakingu oživují z řetězců na `Date`.
- `Binding.social` = role, umlčení, blokované účty, seznam blokací, stáří postavy. Převzetí
  postavy (nové přihlášení) ho nahradí čerstvým profilem.
- Po `self` (spawn, převzetí, obnova spojení) jde `chat_status` a `block_list`; po spawnu
  a převzetí navíc `system_msg system.welcome`.
- `chat`, `gm_command`, `block`, `unblock`, `report_player` nikdy nejdou do simulace jako
  klientské příkazy; bez spawnuté postavy dostane `chat` odpověď `chat_rejected invalid`, ostatní
  se zahodí.
- Moderované odpojení (`kick` 4009, ban 4008): `error`, pak zavření s `CONSENTED`, žádné
  obnovení spojení, `onLeave` postavu hned despawnuje s důvodem `kicked` (bez bojového setrvání),
  uloží se jako běžný odchod. Metrika `moderationKicks{reason}`. Spojení, které právě vypadlo
  a čeká na obnovení, nemá socket: `kickMember` místo zavření odmítne čekající
  `allowReconnection` (jako převzetí), Colyseus pak zavolá `onLeave` (despawn `kicked`) a SDK
  obnovení neprojde. Obnovení spojení neprochází `onAuth` (ani kontrolou banu), proto `onReconnect`
  moderované spojení navíc odmítne (`error` 4008/4009 a zavření).
- Stejnou cestou končí hry účtu po obnově hesla (`ZoneSocial.onPasswordChanged`, `error` 4004, ADR 0018, dodatek). Co se účtu stalo mezi `onAuth` a `self`
  (ban, umlčení nebo jeho zrušení, nové heslo), dohání `sendStatus` a `bannedSince`, protože profil v `client.auth` je starší.
- Poll moderace každých `MODERATION_POLL_INTERVAL_S` (výchozí 15 s, 0 = vypnuto, testovací
  fixtury 0): `statuses` pro účty živých postav (po 1000), ban → odpojení 4008, změna role nebo
  umlčení → nový `chat_status` (+ `system.muted` / `system.muted_permanent` / `system.unmuted`).
  Běh se přeskočí, dokud předchozí neskončil. Každá změna umlčení nebo role v roomu (GM `mute`,
  `unmute`, role načtená u GM příkazu) dostane pořadové číslo; poll si číslo zapamatuje na začátku
  a u účtů změněných během svého běhu použije jen ban, umlčení a roli nechá (jeho snímek mohl
  vzniknout před zápisem GM). Další poll stav dorovná.

## GM příkazy (`ZoneSocial`)

1. Oprávnění: s běžícím pollem (`MODERATION_POLL_INTERVAL_S` > 0) dostane člen s rolí
   spojení `player` `forbidden` **bez dotazu do DB** (povýšení k němu dojde pollem do jednoho
   intervalu, CLI to tak i hlásí). Správci podle spojení a bez pollu všichni se u každého
   příkazu znovu čtou z DB (`staffStatusOf`: role + ban platný teď), takže sesazení i ban
   platí hned (chyba čtení → `gm_result error`, neaudituje se). Aktivní ban (`banned_until >
now`) → `forbidden` a všechna spojení účtu se zavřou s 4008 stejně jako při pollu; role
   zůstává (CLI `ban` ji nemění). Ne-správce → `forbidden`. Odmítnutí se **neauditují**, metrika
   `ronnage_gm_commands_total{result="forbidden"}` počítá každé, varování
   `gm command refused {accountId, cmd, why}` jde do logu nejvýš jednou za minutu na účet
   (`why` = `cached` | `not_staff` | `banned`). Načtená role, která se liší od role spojení,
   se hned promítne do `chat_status`.
2. Cíl podle jména: `kick`, `teleport_to`, `summon` a `give` jen online (nikdo → `not_found`);
   `mute` a `unmute` od M4.12 i offline (nikdo online toho jména → `findCharacterAccount` v DB,
   teprve neexistující postava → `not_found`). Vlastní postava → `self`, u `mute`/`unmute` (a
   M4.12 `ban`/`unban`) **vlastní účet** → `self` (i jeho druhá postava). U `kick`, `mute`,
   `unmute`, `summon` (a `ban`, `unban`) role cíle (znovu z DB) stejná nebo vyšší → `protected`.
   Všechny tři výsledky se auditují (`applied: false`).
3. Účinek, **audit napřed**: `kick` → audit, odpojení 4009; `mute` / `unmute` → jedna transakce
   sankce + audit, pak `chat_status` a systémová zpráva cíli (všem jeho postavám); `announce` →
   audit (`params.text`), `system_msg system.announce {text, from}` celé zóně; `teleport_to` /
   `summon` → audit, sim `gm.teleport`, výsledek po ticku; M4.12 `ban` → jedna transakce
   (audit + sankce + `banned_until` + zneplatnění relací), pak 4008 všem živým spojením účtu.
   Selže-li zápis auditu nebo sankce, nestane se nic (`gm_result error`).

Popisky auditu: `actorLabel = gm:<jméno postavy>`, `targetLabel = jméno cíle`, `params` = payload
bez `cmd`. E-maily se nikdy nezapisují.

### Seznam příkazů `gm_command` (protokol v10)

| `cmd`                                                         | Od      | Kdo           | Cíl                             | Poznámka                                                                                                                                                           |
| ------------------------------------------------------------- | ------- | ------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `kick`, `mute`, `unmute`, `announce`, `teleport_to`, `summon` | M4.7    | gm, admin     | online jméno (kromě `announce`) | viz výše                                                                                                                                                           |
| `give`                                                        | M5      | gm, admin     | online jméno, i sám sebe        | audit napřed, id řádku auditu = `source_ref gm:<id>` v ledgeru, `given` až po commitu                                                                              |
| `event_start`, `event_stop`, `event_xp`                       | M5.1    | gm, admin     | –                               | `ZoneEvents`: kontrola napřed rozhodne výsledek auditu, pozdější odmítnutí simulací = druhý řádek auditu                                                           |
| `who`                                                         | M4.10   | gm, admin     | –                               | audit `ok`, pak `gm_who` (jen tazateli) a `gm_result ok {count}`                                                                                                   |
| `maintenance_announce`, `maintenance_cancel`                  | M4.10   | **jen admin** | –                               | gm dostane `admin_only` (auditováno); P1.2 repozitář údržby, popisek `gm:<jméno>`, viz [maintenance.md](maintenance.md) a [gm.md](gm.md) „Menu správce“            |
| `ban {target, days, reason}`, `unban {target}`                | M4.12   | gm, admin     | jméno online i offline          | jen nižší role, nikdy vlastní účet; ban = transakce jako CLI, pak 4008 všem spojením účtu; `unban` bez platného banu → `not_banned`                                |
| `player_lookup {target}`                                      | M4.12   | gm, admin     | jméno online i offline          | audit `ok`, pak `gm_player` (jen tazateli) a `gm_result ok {name}`; vlastní účet smí (`own: true`)                                                                 |
| `bug_reports_list`, `bug_report_show`, `bug_report_mark`      | M4.12   | gm, admin     | –                               | schránka hlášení chyb přes `ZoneAdmin`, `gm_bug_reports` / `gm_bug_report` jen tazateli, bez repozitáře `bug_reports_disabled`                                     |
| `announce_history {}`, `maintenance_history {}`               | M4.12   | gm, admin     | –                               | tiché čtení: `gm_announcements` (≤ 8, z řádků `announce` v `gm_audit`) a `gm_maintenance_history` (≤ 6, bez repozitáře údržby `maintenance_disabled`) jen tazateli |
| `guests {open?}`                                              | G1      | gm, admin     | –                               | dveře pro hosty: bez `open` čte, s ním přepne; audit, zápis, `gm_guests` jen tazateli, `gm_result ok {open}`; tichý i při změně ([guests.md](guests.md))           |
| `map_watch {on}`                                              | po M6.4 | gm, admin     | –                               | tiché čtení pro atlas správce: `gm_map` hned a každé 2 s jen tazateli, audit jen při `on: true` ([gm.md](gm.md))                                                   |

Ban a unban jdou od M4.12 i ze hry (gm i admin, jen na nižší roli, audit napřed, role z DB;
ADR 0045), jen přes dialog panelu „Správa hry“ – `/gm ban` v chatu není. CLI `moderation ban|unban`
zůstává.

**Tiché příkazy (M4.12):** výsledek čtecích příkazů panelu `ADMIN_QUIET_GM_COMMANDS` (`who`,
`player_lookup`, `bug_reports_list`, `bug_report_show`, od kola 2 i `announce_history`
a `maintenance_history`) klient do kanálu Systém nevypisuje (ani odmítnutí), panel ho ukazuje
u akce. Server je posílá i audituje stejně jako ostatní; sankce, oznámení a změny stavu hlášení
řádek v Systému dál mají.

## Blokování a nahlášení

- `block {name}`: cíl online, jinak autor posledního řádku toho jména v kruhovém bufferu (nikdo
  → `not_found`), vlastní účet → `self`, pak `block(…, max_per_account)` → `already` / `limit` /
  `ok` (+ `block_list`). Platí pro všechny postavy účtu ve hře. Blokace jsou po účtech, ale
  pojmenované postavou: `already` jen tehdy, když je zablokované právě toto jméno (uložené
  `blocked_name`). Jiná postava už zablokovaného účtu dostane přesně odpověď nové blokace
  (`social_result ok {name}` + `block_list`, při plném seznamu `limit` jako u kohokoli jiného),
  seznam ale dál ukazuje původní jméno (jeden řádek na účet). Zbytková prozrazení (vědomě ponechaná, odstranění by chtělo blokace po postavách
  a migraci): seznam se po takové „blokaci“ nezmění, `unblock` jménem kterékoli postavy účtu
  zruší celou blokaci účtu a blokující nevidí chat žádné postavy blokovaného účtu (blokace po
  účtech, ADR 0023 §5).
- `unblock {name}`: podle klíče jména (i přejmenovaného účtu) → `not_blocked` / `ok`, seznam se
  znovu načte (+ `block_list`). Funguje i bez obsahu `moderation`.
- `report_player {name, category, note?}`: kdo mlčí (G1), dostane `guest`; cíl jako u blokování, `max_per_hour` na účet →
  `limit`, kontext z bufferu: nejvýš `context_lines` řádků cíle z posledních
  `context_max_age_s` (okolí, zóna a šepoty jen mezi cílem a nahlašujícím), uložení →
  `social_result ok`. Do logu jdou jen id a kategorie.

## Soukromí

Server text chatu nikdy neloguje (ani na úrovni debug), poznámky nahlášení, kontext ani důvody
GM také ne; chyby DB jdou do logu přes `loggableError` (bez parametrů dotazu). Chat se ukládá jen
jako kontext nahlášení; kruhový buffer s restartem zmizí.

## Bez obsahu `moderation`

Room při vytvoření zaloguje jedno varování; každý `chat` → `chat_rejected invalid`, `block`
a `report_player` → `social_result error`, `unblock` a GM příkazy fungují, `block_list.max` je 0.

## Testy

`apps/server/test/chat-service.test.ts` (všechna odmítnutí, oba profily limitů a hranice stáří,
dvojitý bucket zóny, okno opakování, směrování, štítek správce, id),
`chat-ring-buffer.test.ts` (kapacita, soukromí kontextu, stáří, úklid),
`chat-memory-moderation.test.ts`, `chat-filter-content.test.ts` (skutečné seznamy),
`zone-room-chat.test.ts`, `zone-room-gm.test.ts`, `zone-room-moderation.test.ts` (Colyseus),
`zone-room-admin.test.ts` a `zone-admin.test.ts` (M4.10 menu správce),
`zone-room-admin-tools.test.ts`, `zone-admin-inbox.test.ts` a `zone-room-admin-tools.db.test.ts`
(M4.12 ban, hledání hráče, offline umlčení, schránka hlášení chyb),
`packages/shared/src/moderation.test.ts` (pravidla textu).
