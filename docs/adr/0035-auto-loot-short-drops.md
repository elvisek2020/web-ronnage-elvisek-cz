# ADR 0035: Automatické sbírání kořisti a krátká životnost dropů (M4.10)

- **Stav:** přijato
- **Datum:** 2026-12-22
- **Upřesňuje:** ADR [0027](0027-inventory-ledger.md) (InventoryService a ledger),
  [0028](0028-loot-rights.md) (práva na kořist, `protect_s`, `despawn_s`)
- **Specifikace:** [docs/milestones/M4.10.md](../milestones/M4.10.md) §4, §6

## Kontext

Nápad uživatele: sbírání kořisti má být automatické, dropy na zemi výraznější a po krátké době
(asi 15 s) mají zmizet. V M5 se kořist sbírá jen ručně (`G`, klik, pravý klik), drop leží 120 s
a vlastník ho má pro sebe 30 s. Pravidla projektu platí dál: předměty se hýbou jen přes
InventoryService v DB transakci a ledger, jedna čekající změna inventáře na postavu, simulace je
čistá a rozhoduje server.

## Rozhodnutí

1. **Automatické sbírání je v simulaci (modul `loot`), ne v klientovi.** Systém `loot.auto_pickup`
   (fáze `update`, pořadí 21, hned po `loot.approach`) projde živé hráče se zapnutým sbíráním,
   bez čekající změny inventáře a bez rozběhnuté ruční cesty ke kořisti (`LootApproach`), a každému
   zabere nejvýš jeden drop za tick: nejbližší (vzdálenost, pak id), který smí vzít (vlastní
   chráněný nebo nechráněný) a nikdo ho nezabral, do `balance.loot.auto_pickup_radius_m` (3,5 m).
   Jde stejnou cestou jako ruční sebrání: `planGrant` → `requestMutation` (důvod `loot`, klíč
   `loot_claim`) → transakce → `inventory.commit`. Postava se kvůli tomu **nikam nepohne** (žádné
   automatické cesty, které by bral pohyb hráči). Další drop přijde na řadu v dalším ticku po
   potvrzení předchozího (fronta je implicitní: jedna čekající změna, `busy` = počkat).
2. **Volba patří postavě a posílá ji klient.** Nová C→S zpráva `set_auto_loot {on}` (2/s) →
   příkaz `loot.set_auto` 1:1, komponenta `AutoLoot`. Bez zprávy je sbírání zapnuté (výchozí stav,
   boti a starší testy ho tak dostanou zadarmo). Volba se neukládá do DB: klient ji drží v
   nastavení („Automaticky sbírat kořist“, výchozí zapnuto) a pošle ji po každém `self` jako
   `set_run`. Ruční sběr (`G`, klik, pravý klik) funguje dál beze změny.
3. **Plný batoh:** drop zůstane ležet a hráč dostane stávající odmítnutí `inventory_full`
   **nejvýš jednou za drop** (`loot.pickup_failed {auto: true}` → `loot_rejected {auto: true}`,
   klient ho ukáže tiše, bez chybového zvuku). Modul si pamatuje ohlášené dvojice (hráč, drop)
   a zapomene je se zmizením dropu.
4. **Životnost 15 s, ochrana 10 s:** `despawn_s` 120 → 15, `protect_s` 30 → 10. Ochrana musí být
   kratší než životnost (content-build to hlídá od M5), jinak by cizí drop nikdy nebyl volný.
   Posledních `expiry_warning_s` (5 s) má drop ve stavu `expiring` (jednorázová změna stavu, žádná
   synchronizace hodin), klient ho nechá blikat a slábnout. Zabraný drop čeká na commit i po
   vypršení (beze změny z M5). Sémantika `loot_claim` se nemění.
5. **Kompromis zkrácení:** s automatickým sbíráním vlastník svou kořist sebere hned po boji, takže
   ochrana 10 s stačí. Ostatní mají na volný drop 5 s; drop, který nikdo nechce, rychle zmizí
   a nezahlcuje svět ani AOI (`max_ground_items` se v praxi nedosáhne). Cena: kdo po boji odběhne
   nebo umře, o kořist přijde dřív než v M5; při plném batohu je na uvolnění místa jen 15 s.
   Čísla jsou v `balance.yaml` a dají se ladit bez kódu.
6. **Výraznější dropy jsou jen klient:** světelný sloup v barvě vzácnosti (jen kvalita
   `medium`/`high`), kroužek na zemi, pomalé houpání a otáčení, čitelnější popisek s množstvím,
   cizí chráněný drop ztlumený; krátké popisky vždy pro dropy do `balance.ui.loot_label_radius_m`
   (6 m), ostatní dál na `Alt`. Jednoduchá sdílená geometrie, žádné nové assety.
7. **Nejdřív hráč, žádné opakování selhání (dodatek po revizi, correctness-1 a security-1).**
   Automatický claim drží jediné místo pro čekající změnu inventáře postavy; po každém zabití by
   tak hráčovy vlastní akce (lektvar z lišty, nasazení, ruční sebrání) končily `busy` a stisk by se
   ztratil. Proto je automatický claim **změna na pozadí** (`MutationDraft.background`): hráčský
   příkaz inventáře nebo ruční sebrání, které přijde, když čeká jen ona, se uloží (`DeferredIntent`
   v `inventory`, `LootDeferred` v `loot`, nejvýš jeden na postavu, odpověď `ok`) a spustí se hned
   po jejím potvrzení (`inventory.resume_deferred` update/19, odložená sebrání na začátku
   `loot.auto_pickup`), dřív než automat zabere další drop. Odmítnutí odloženého příkazu dojde
   hráči stejně jako odmítnutí příkazu (`inventory.intent_rejected` → `inventory_rejected`,
   `loot.pickup_failed` → `loot_rejected`). Odložení je pravidlo hry, a proto je v simulaci
   (deterministické, testované bez serveru), ne v adaptéru; ruční (ne-pozadí) čekající změna dál
   odpovídá `busy` jako v M5. Selže-li automatický claim v DB (cokoli kromě `already_claimed`),
   automat tu dvojici (hráč, drop) už nezkusí (`LootState.autoFailed`; po `conflict` až s nově načteným batohem) a hráč dostane jediné tiché
   `loot_rejected {reason: failed, auto: true}`; bez toho by nemocná DB dostávala transakci každý
   tick (10/s na hráče u dropu po celých 15 s) a hráč chybový toast s každou. Ruční sebrání dál jde.
   Odklad bez časového limitu: každá čekající změna skončí (commit, selhání nebo zmizení entity).

## Důsledky

- Protokol v10 (spolu se změnami ADR 0036 a 0037): nová zpráva C→S, `LootState.expiring`,
  `loot_rejected.auto`.
- Obsah formátu 11: tři nová povinná pole (`balance.loot.auto_pickup_radius_m`,
  `expiry_warning_s`, `balance.ui.loot_label_radius_m`); podle konvence projektu nové povinné pole
  zvyšuje `CONTENT_FORMAT_VERSION` (oprava z revize architecture-1), takže starší balík formátu 10
  odmítne už kontrola verze, ne až striktní schéma uvnitř.
- E2E `loot` musí auto sbírání vypnout pro kroky, které ověřují ruční sběr a ochranu, a nově
  dokázat automatické sebrání bez `loot_pickup`; boti `--loot` dál fungují (ruční sběr najde
  méně, protože auto sbírání je rychlejší).
- Mezery: volba se neukládá na serveru (nová stránka bez nastavení = zapnuto); automatické sbírání
  nedojde k dropu dál než 3,5 m (vědomě, kvůli pohybu); vzácné předměty se sbírají stejně jako
  ostatní (filtr podle vzácnosti je nápad do zásobníku).
