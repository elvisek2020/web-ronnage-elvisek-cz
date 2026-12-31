# ADR 0024: Role, sankce, GM příkazy a audit (M4.7)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Navazuje na:** ADR [0005](0005-auth-sessions.md), [0006](0006-zone-presence.md),
  [0019](0019-bug-reports.md), [0023](0023-chat.md)
- **Specifikace:** [docs/milestones/M4.7.md](../milestones/M4.7.md) §3.3, §4, §7, §8

## Kontext

S chatem přichází potřeba zasáhnout: umlčet spammera, odpojit hráče, oznámit restart, dostat se
k postavě, která se zasekla. Dosud existoval jen sloupec `account.banned_until` (login a refresh
ho kontrolují) bez nástroje na jeho nastavení a bez stopy, kdo co udělal. Zásahy správce musí být
dohledatelné a nesmí jít obejít upravenou klientskou aplikací.

## Rozhodnutí

1. **Role účtu** `account.role` = `player | gm | admin` (výchozí `player`, CHECK v DB,
   migrace `0006_m4_7_chat_moderation`). Roli mění jen operátor přes CLI `moderation role`,
   nikdy hra ani HTTP API. Klient se o roli dozví ze `chat_status` (nápověda GM příkazů, štítek
   „GM“ u zpráv), ale klientské informaci server nikdy nevěří.
2. **Pořadí rolí** `player < gm < admin`. Sankční příkazy (kick, mute, unmute, summon) jdou jen
   na účet s nižší rolí než má odesílatel (GM nemůže zasáhnout jiného GM ani admina, admin může
   GM, ale ne jiného admina) a nikdy na vlastní postavu. `teleport_to` (přesun k postavě) jde
   k libovolné cizí postavě. `announce` cíl nemá.
3. **GM příkazy** píše správce do chatu jako `/gm …`; klient je převede na C→S `gm_command`
   (diskriminovaná unie v `@ronnage/protocol`: `kick`, `mute {minutes 1–10080}`, `unmute`,
   `announce {text}`, `teleport_to`, `summon`), limit 2/s. Server u **každého** příkazu
   správce znovu přečte roli i ban z DB (`staffStatusOf`), nespoléhá na roli z připojení.
   Správce s aktivním banem dostane `forbidden` a jeho spojení se zavřou s 4008 hned, ne až
   pollem; CLI `ban` roli nemění (po `unban` ji správce má zpět), práva bere samotný ban.
   Člen, kterého spojení vede jako `player`, dostane při běžícím pollu `forbidden` bez dotazu
   do DB (povýšení k němu dojde pollem do `MODERATION_POLL_INTERVAL_S`); bez pollu se čte
   u každého příkazu. Neoprávněný pokus se neaudituje (jinak by kdokoli mohl plnit tabulku),
   jen se počítá v metrice a loguje (nejvýš jednou za minutu na účet). „Start eventu“
   z roadmapy čeká na eventy (M5.1).
4. **Sankce** v `account_sanction` (druh `mute | ban`, důvod, vytvořeno, konec nebo null =
   trvale, kdo vydal, odvolání). Umlčení platí pro celý účet, server ho drží v paměti připojení
   a kontroluje při každé zprávě proti nástěnnému času. Ban kromě řádku sankce nastaví
   `account.banned_until` (trvalý ban = 9999-12-31), aby dosavadní kontroly loginu, refreshe
   a obnovy hesla fungovaly beze změny, a v téže transakci zneplatní všechny refresh relace
   účtu. Vstup do zóny s banem odmítne `onAuth` novým kódem **4008 `banned`** (`error.banned`)
   hned po ověření tokenu, takže nepomůže ani ještě platný access token.
5. **Živé spojení:** GM příkazy působí okamžitě (stejný proces). Zásahy z CLI (jiný proces)
   převezme zónová room pravidelným dotazem na stav připojených účtů
   (`MODERATION_POLL_INTERVAL_S`, výchozí 15 s, jeden dotaz na všechny): nový ban → zpráva
   `error {4008}` a zavření spojení (nikdy `client.leave(<kód protokolu>)`, viz CLAUDE.md), nové
   nebo zrušené umlčení a změna role → nový `chat_status`. Kick posílá **4009 `kicked`**
   (`error.kicked`) a postava se odpojí okamžitě bez bojového setrvání (ADR 0009 by jinak nechal
   postavu ve světě); klient se sám znovu nepřipojuje, hráč se může vrátit ručně. Ban nebo kick
   spojení, které právě vypadlo a čeká na obnovení (ADR 0006), ukončí čekání odmítnutím (jako
   převzetí): postava hned zmizí a obnovení selže. Obnovení spojení totiž neprochází `onAuth`
   s kontrolou banu, proto `onReconnect` moderované spojení navíc odmítne. Snímek pollu, který
   vznikl před zápisem GM umlčení nebo odvolání, změnu v paměti nepřepíše (lokální pořadí změn).
6. **Audit** `gm_audit` je jen pro přidávání: trigger v migraci odmítne `UPDATE`, `DELETE`
   i `TRUNCATE`, takže aplikace řádek změnit ani smazat nemůže (jen superuživatel databáze, který
   trigger odstraní). Bez cizích klíčů, aby smazání účtu audit nezměnilo ani nezablokovalo;
   jména postav jsou v popiscích. Zapisuje se každý příkaz správce s rolí `gm`/`admin` (i ten,
   který skončil chybou) a každý měnící příkaz CLI (`source = 'cli'`, operátor volitelně
   `--operator`). **Zápis do auditu předchází účinku:** když se audit nepodaří zapsat, příkaz
   se neprovede (`gm_result error`); umlčení, ban a role se zapisují v jedné transakci se
   sankcí.
7. **Operátorské CLI** `moderation` (vzor P1 `reports`): `pnpm --filter @ronnage/server moderation …`
   ve vývoji, `docker compose exec server node dist/moderation.js …` v produkci. Příkazy
   `reports list|show|resolve`, `mute|unmute` (umlčení na minuty nebo `--permanent`),
   `ban|unban`, `role`, `sanctions`, `audit`. Cíl jako
   jméno postavy, `email:<adresa>` nebo `account:<uuid>`; výpisy e-mail nikdy neukazují. Čte jen
   `DATABASE_URL`.
8. **Teleport** mění svět, proto jde přes nový sim modul `gm` se systémovým příkazem
   `gm.teleport {entity, x, z}` (actor null, klient ho poslat nemůže): zastaví pohyb (cestu i řízení klávesami z M4.6), přichytí
   cíl na nejbližší průchozí místo a nastaví pozici; klient skok vyřeší jako respawn.

## Důsledky

- První správce vzniká jen přes CLI s přístupem k databázi; webový panel moderátora přijde
  později a použije stejný repozitář.
- Ban z CLI se k živému spojení dostane až do `MODERATION_POLL_INTERVAL_S`; přihlášení
  a refresh zablokuje hned. Pro okamžitý zásah ve hře má správce `kick`.
- Audit roste jen přidáváním; retence (např. po letech) by vyžadovala vědomé odstranění triggeru
  v nové migraci s ADR.
- Role a ban se čtou z DB u každého GM příkazu správce (jeden dotaz navíc), běžné hraní tím
  zatížené není; spam `gm_command` od hráče DB ani log nezatěžuje (s pollem bez dotazu, log
  vzorkovaný). Povýšení hráče působí v živém spojení až po pollu (nebo po novém vstupu).
- Ban z CLI se k živému spojení správce dostane nejpozději jeho dalším GM příkazem (ten ban
  odmítne a spojení zavře 4008), i když je poll vypnutý.
- Kódy 4008 a 4009 se kryjí s close kódy Colyseus jen číselně; platí jen v odmítnutém joinu
  nebo ve zprávě `error`.

## Dodatek M4.12: ban a unban i ze hry (2026-12-22)

Rozhodnutí uživatele „ban ať můžou dávat i GM“, zapsané v ADR
[0045](0045-admin-tools-ban-bug-inbox.md), mění body 2, 3 a 7 tohoto ADR v části o banu:

- **Ban a unban ze hry** (`gm_command ban {target, days 1–3650 | null, reason}` a
  `unban {target}`) smějí `gm` i `admin`, ale stejně jako ostatní sankce **jen na účet s nižší
  rolí** (gm → hráč, admin → hráč a gm, na admina nikdo). Role odesílatele i cíle se čte z DB
  u každého příkazu (cíl přes `findCharacterAccount`, nikdy z cache roomu).
- Pravidlo „nikdy na vlastní postavu“ platí pro `ban`, `unban`, `mute` a `unmute` od M4.12 na
  úrovni **účtu**: ani druhá postava vlastního účtu (M4.9 dovolil až 3 postavy) → `self`.
- `ban`, `unban`, `mute`, `unmute` (a čtecí `player_lookup`) najdou i postavu, která není online
  (jméno v DB). `kick`, `teleport_to`, `summon` a `give` zůstávají jen online.
- Ban ze hry je stejná transakce jako v CLI (audit, sankce s `created_by_label gm:<jméno>`,
  `banned_until` se jen prodlužuje, zneplatnění relací), pak všechna živá spojení účtu v zóně
  dostanou hned `error 4008`. Důsledek „ban z CLI dojde k živému spojení až pollem“ pro ban ze
  hry neplatí.
- `/gm ban` v chatu není: ban jde jen přes dialog panelu „Správa hry“ s potvrzením a povinným
  důvodem. CLI `moderation ban|unban` zůstává beze změny; role dál mění jen CLI.

## Dodatek 27. 12. 2026: umlčení mezi `onAuth` a `onJoin`

Kdo si místo v zóně zamluvil těsně před umlčením (Colyseus ho drží 15 s) a použil ho až po něm, přinesl si profil bez umlčení a psal dál až do dalšího
pollu (nález prava-1). Místnost si proto pamatuje poslední umlčení a jeho zrušení ze hry i s časem (`muteNews`, 10 minut) a po každém `self` jím opraví profil, který
je starší, stejně jako to u banu dělá `bannedSince`. Poll, který mezitím přečetl databázi, poznámku přepíše: změna z CLI má pravdu.

## Dodatek U1 (2026-12-31)

„Nikdy e-mail“ má jednu výjimku: záložku „Uživatelé“ jen pro `admin` ([ADR 0106](0106-admin-sees-accounts.md)).
