# ADR 0042: Mazání postav (M4.11)

- **Stav:** přijato
- **Datum:** 2026-12-22
- **Upřesňuje:** ADR [0005](0005-auth-sessions.md) (Bearer a CSRF), [0006](0006-zone-presence.md)
  (přítomnost v zóně, jeden proces), [0027](0027-inventory-ledger.md) (účetní kniha jen
  přidávání), [0024](0024-roles-moderation.md) (audit a sankce po účtech),
  [0026](0026-maintenance-telemetry.md) (trychtýř nováčků)
- **Specifikace:** [docs/milestones/M4.11.md](../milestones/M4.11.md) §7–§9, §13

## Kontext

Od M4.9 má účet až tři postavy, ale žádnou nejde smazat; hráč, který si vybral špatnou třídu nebo
jméno, se zasekne na plném seznamu. Uživatel po hraní M4.9 a M4.10 napsal, že ve výběru postavy
chybí mazání. Postava je ale navázaná na data, která se mazat nesmějí: řádky `item_ledger`
a `gm_audit` jsou jen pro přidávání (trigger odmítne `DELETE`), `loot_claim` hlídá jednorázovost
kořisti a odměn událostí, `player_report` a sankce odkazují na jména. Postava navíc může být právě
ve světě (hraje, setrvává po odchodu v boji, čeká na obnovení spojení) a zóna by ji pak dál
ukládala.

## Rozhodnutí

1. **Měkké smazání.** Sloupec `character.deleted_at timestamptz` (null = živá postava), migrace
   `0013_m4_11_character_delete`, bez dopočítání. Smazání nastaví `deleted_at = now()`,
   `updated_at = now()` a `version + 1` (případné pozdní uložení stavu skončí jako konflikt verze)
   a smaže jen řádky `character_hotbar` té postavy (nemají historickou hodnotu). Předměty
   (`item_instance`), měna, `item_ledger`, `loot_claim`, `gm_audit`, `player_report` a historie
   událostí zůstávají; `inventory verify` dál kontroluje i smazané postavy.
2. **Jméno je zase volné.** Unikátní index `character_name_key_uq` nahradil částečný
   `character_name_key_live_uq ON character (name_key) WHERE deleted_at IS NULL`. Klíč jména
   (`characterNameKey`: bez rozdílu velikosti písmen a diakritiky) se nemění, je unikátní jen mezi
   živými postavami. Rollback jen ručně, a jen dokud žádné dva řádky nesdílí `name_key`.
3. **Seznam, vstup a limit vidí jen živé postavy.** `listByAccount` a `findOwned` filtrují
   `deleted_at IS NULL` (vstup se smazaným id = 4005 `character_not_found`), limit
   `balance.character.max_per_account` počítá jen živé postavy. Vytvoření i smazání zamyká řádek
   účtu (`SELECT … FOR UPDATE`), takže souběžné vytvoření a smazání jednoho účtu se seřadí
   a počet sedí.
4. **HTTP `DELETE /api/characters/:characterId`**, tělo `{confirmName}`: hráč musí napsat přesné
   jméno postavy (`confirmNameMatches`: NFC a oříznutí mezer, jinak přesně včetně velikosti písmen
   a diakritiky). Pořadí middlewaru: Bearer → ověřený e-mail (403) → limit na účet 10 za 600 s
   (každý požadavek, i se špatným jménem; `HTTP_RATE_LIMIT_SCALE` platí) → JSON → id (ne-UUID = 404) → schéma (400) → čekání na bariéru ukládání po odchodu (M4.2, nejvýš 2 s) → služba.
   Odpovědi 204, 400 `invalid_request` | `character_confirm_mismatch`, 401, 403, 404 `not_found`
   (neznámé, cizí, už smazané nebo chybné id; nerozlišitelné), 409 `character_online`, 429.
   Protokol WebSocketu se nemění (**v10**).
5. **Bez hlavičky CSRF.** Endpoint ověřuje access token v hlavičce `Authorization`; token žije jen
   v paměti klienta a prohlížeč ho sám nikdy nepošle, takže cizí stránka požadavek nepodvrhne
   (stejně jako `POST /api/characters`). Hlavička `x-ronnage-csrf` zůstává jen u koncových bodů
   s cookie (refresh, logout, ADR 0005).
6. **Postava ve světě se smazat nedá a vstup během mazání neprojde.** Nová třída
   `CharacterDeletionGate` (`apps/server/src/characters/presence-gate.ts`) žije v paměti procesu
   jako `CharacterSaveBarrier` (zóna a HTTP API běží v jednom procesu, ADR 0006 §7);
   `index.ts` ji vytvoří, `defineZoneRoom` k ní připojí zónu jako zdroj přítomnosti
   (`ZoneRoom.isCharacterPresent` = existuje vazba postavy, tedy hraje, setrvává po odchodu v boji
   nebo čeká na obnovení spojení, nebo ještě běží její despawn) a `app.ts` ji předá API. Repozitář
   zamkne řádek účtu i živý řádek postavy a synchronně (bez `await` mezi zámkem a zápisem) zavolá
   rozhodnutí služby: shoda jména, pak `gate.tryBeginDelete` – kontrola přítomnosti a značka
   „maže se“ v jednom synchronním kroku. Node běží na jednom vlákně, takže vstup buď navázal
   postavu dřív (kontrola ho uvidí → 409), nebo přijde později: `onAuth` ji odmítne (`findOwned`
   ji po potvrzení nevrátí, během transakce už platí `gate.isDeletedSince`) a `onJoin` to před
   `welcome` ověří znovu (4005). Nepotvrzená transakce značku zruší, potvrzená si nechá čas
   smazání a platí jen pro vstupy, které postavu četly dřív (`isDeletedSince(id, čas čtení)`);
   postavu, kterou operátor obnovil v SQL, tak server pustí bez restartu.
7. **Telemetrie.** Trychtýř nováčků zůstává po účtech a počítá **první postavu účtu vůbec, i
   smazanou**: `character_created` jen když účet neměl žádný řádek postavy (`firstOfAccount`),
   kroky ze zóny (`first_kill`, `level_2`, `level_5`) jen pro nejstarší postavu účtu
   (`firstCharacterIdOfAccount`, smazané včetně). Smazání a nové založení se tak nikdy nezapočítá
   znovu; když hráč první postavu smaže, další postavy účtu kroky ze zóny nepočítají. Metrika
   `ronnage_characters_deleted_total{result}` (`ok`, `invalid_request`, `confirm_mismatch`,
   `not_found`, `online`, `rate_limited`, `email_not_verified`, `error`).
8. **Operátorská CLI** se na smazaných postavách nesmí zastavit: `inventory` i `moderation` při
   hledání podle jména dávají přednost živé postavě, jinak naposledy smazané; UUID najde jakoukoli.
   `inventory` vypisuje `(deleted <čas>)` a v JSON `deletedAt`, `moderation` přidá ke štítku
   ` (deleted)` (sankce jsou po účtech, fungují dál).
9. **Bez obnovy a bez čištění.** Hráč smazanou postavu obnovit nemůže; operátor jen ručně v SQL
   (`UPDATE character SET deleted_at = NULL …`), pokud jméno mezitím nikdo nezabral; server
   se kvůli tomu restartovat nemusí. Smazané řádky
   se v M4.11 nikdy fyzicky nemažou.
10. **Odblokování podle jména jen přes živé postavy.** Blokace jsou po účtech; `unblock {name}`
    zruší blokaci uloženou pod tímto jménem nebo blokaci účtu, který má **živou** postavu s tímto
    klíčem jména (`deleted_at IS NULL`, stejně v paměťovém repozitáři). Jméno smazané postavy může
    získat jiný účet, takže bez filtru by odblokování nového majitele potichu zrušilo i blokaci
    účtu, který jméno smazal. Zbývá okrajový případ: dvě blokace uložené pod stejným jménem (starý
    majitel zablokovaný před smazáním, nový po něm) zruší to jméno obě; seznam blokací ukazuje obě
    pod tím jménem.
11. **Bez návratu ke staršímu image.** Server z doby před M4.11 nefiltruje `deleted_at` (smazané
    postavy by se vrátily do seznamu a mohly by vstoupit) a obsazené jméno pozná podle starého
    názvu indexu (jinak 500 místo `409 name_taken`). Návrat ke staršímu image vyžaduje nejdřív
    ruční rollback migrace (README „Před nasazením M4.9 + M4.10 + M4.11 + M4.12 + M6.2“); podporovaná cesta je oprava dopředu.
    Migrace `0013_m4_11_character_delete` následuje po `0012_m6_2_discovery` (M6.2).

## Důsledky

- Hráč si uvolní místo i jméno; lobby (klient) nabízí „Smazat postavu“ s potvrzením napsaným
  jménem, po smazání poslední postavy ukáže prázdné lobby s formulářem nové postavy.
- Historie předmětů a moderace zůstává úplná; součet účetní knihy dál odpovídá drženým předmětům,
  i u smazaných postav.
- Tabulka `character` roste i o smazané řádky (zanedbatelné při třech postavách na účet).
- Ochrana proti souběhu je v paměti jednoho procesu; víc procesů (M11) bude potřebovat sdílený
  stav přítomnosti (stejná mezera jako bariéra ukládání a limity HTTP).

## Zvažované varianty

- **Tvrdé smazání s kaskádou:** odmítnuto – `item_ledger` a `gm_audit` jsou jen pro přidávání,
  `loot_claim` by ztratil jednorázovost a audit by ztratil souvislosti.
- **Přejmenování smazané postavy (např. `#deleted-<id>`) místo částečného indexu:** odmítnuto –
  mění zobrazovaná data v historii a kolidovalo by s pravidly jmen.
- **Kontrola přítomnosti jen podle zóny bez značky „maže se“:** odmítnuto – vstup, který prošel
  `onAuth` těsně před smazáním, by mohl postavu oživit; značka v synchronním kroku pod zámkem DB
  souběh uzavírá.
- **Hlavička CSRF i u `DELETE`:** zbytečná u požadavku ověřeného hlavičkou Bearer (prohlížeč ji
  sám nepřidá) a nesourodá s `POST /api/characters`.
- **Odklad smazání (např. 24 h na rozmyšlenou):** zatím ne; potvrzení napsaným jménem stačí
  a jednoduchá obnova přes SQL zůstává operátorovi.

## Dodatek: první kolo doladění (2026-12-22)

Akce mazání je u postavy, ne pod seznamem: vybraný řádek má vpravo tlačítko s košem („Smazat
postavu <jméno>“). Kvůli vzoru listboxu není uvnitř řádku, ale vedle seznamu a posouvá se nad
vybraný řádek. Dialog ukazuje jméno tučně s povoláním a úrovní, nápověda a chyba sdílí řádek pevné
výšky (dialog neposkakuje) a po zrušení se fokus vrátí na řádek. Server ani protokol se nemění.
