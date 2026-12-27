# ADR 0027: Inventář, výbava a ledger – nejdřív databáze, potom simulace (M5)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Navazuje na:** ADR [0002](0002-sim-isolation-and-module-contract.md),
  [0006](0006-zone-presence.md), [0009](0009-mobs-combat-death.md),
  [0010](0010-progression-stats.md), [0021](0021-no-pay-to-win.md); kořist: ADR
  [0028](0028-loot-rights.md)
- **Specifikace:** [docs/milestones/M5.md](../milestones/M5.md) §3–§6

## Kontext

PRD (kapitola 8) i CLAUDE.md vyžadují, aby se předměty a měna od M5 pohybovaly jen přes
InventoryService v jedné DB transakci s auditním ledgerem. Simulace je ale čistá (žádné I/O,
ADR 0002) a tiká 10× za sekundu, kdežto transakce trvá milisekundy až desítky milisekund
a může selhat. Pozice a HP se dnes ukládají dávkově (autosave, odchod), což pro předměty
nestačí: předmět, který hráč viděl v batohu, musí přežít pád serveru, a žádný předmět se nesmí
zdvojit (souběžné sebrání, opakovaná zpráva, dvě spojení).

## Rozhodnutí

1. **Databáze rozhoduje první, simulace teprve potom (žádný optimistický stav).** Každou změnu
   inventáře simulace jen _naplánuje_ (`inventory.mutation_requested` se seznamem kroků
   `InventoryOp`), server ji provede v jedné transakci a výsledek vrátí systémovým příkazem
   `inventory.commit`. Teprve commit změní komponentu `Inventory` v paměti, statistiky výbavy
   a stav kořisti. Klient tedy vidí změnu o 1–3 ticky později, zato nikdy nevidí předmět, který
   v databázi není. Alternativa „simulace hned, databáze dozadu“ by při chybě DB musela vracet
   stav světa zpět (předmět už mohl být nasazený, kořist zmizela) – to je křehké a těžko
   testovatelné.
2. **Jedna rozpracovaná změna na postavu.** Dokud čeká commit, další akce inventáře dostane
   `busy` (klient ukáže „Ukládám…“). Pořadí změn jedné postavy je proto jednoznačné a server
   nepotřebuje frontu ani slučování.
3. **Jedna sémantika pro všechny.** Čistá funkce `applyInventoryOps` v `@ronnage/shared`
   (kroky `create`, `add`, `remove`, `move`, `swap`, `currency`) rozhoduje, co je platná změna,
   a vrací nový stav i řádky ledgeru. Používá ji simulace při commitu, paměťový repozitář
   v testech i Drizzle repozitář uvnitř transakce. Tři implementace se tak nemohou rozejít;
   obsahová pravidla (třída, úroveň, správný slot) hlídá plánovač v simulaci.
4. **Schéma (migrace `0007_m5_inventory`):** `item_instance` (UUID, postava, `item_id`, `qty`,
   `slot` jako text `bag:<n>` nebo `equip:<slot>`, unikátní `(character_id, slot)`),
   `character.currency` (bigint, ≥ 0), `character.inventory_version` (+1 za každou transakci),
   `character.starter_kit_at`, append-only `item_ledger` (jedna transakce = jedno `tx_id`,
   řádek za každou změnu, trigger odmítá UPDATE/DELETE/TRUNCATE jako u `gm_audit`)
   a `loot_claim` (ADR 0028). Řádky předmětů nemají `version`: mění je jen služba pod zámkem
   řádku postavy (`SELECT … FOR UPDATE`) a optimistickou pojistkou je `inventory_version`
   (simulace posílá `expectedRevision`, nesoulad = `conflict`).
5. **Inventář je oddělený od ukládání pozice.** `saveState` (pozice, HP, úroveň) sloupce
   inventáře nikdy nepíše a transakce inventáře nemění `character.version`, takže se autosave
   a změny inventáře nikdy navzájem neodmítnou.
6. **`conflict` se léčí znovunačtením.** Když DB nesouhlasí s pamětí (souběh dvou místností,
   zpožděný commit staré relace), server načte inventář z DB a pošle `inventory.reload`; klient
   dostane plný `inventory`. Databáze je vždy pravda, nic se neztratí ani nezdvojí.
7. **Startovní výbava** se uděluje líně při prvním načtení (`starter_kit_at IS NULL`) v jedné
   transakci s ledgerem `starter_kit`; dostanou ji i postavy založené před M5. Výbavu, kterou
   třída unese na úrovni 1, rovnou nasadí (`planStarterKit`).
8. **Bonusy výbavy jsou ploché a přičítají se po faktorech atributů** (`derivePlayerStats(…,
gear)`); `atk_speed_pct` násobí rychlost útoku. Při spawnu je počítá `vitals` z načteného
   inventáře, takže uložené HP nad základním maximem se neořízne.
9. **Objem ledgeru je omezený (revize security-1).** Ledger zapisuje jen to, co mění vlastnictví
   nebo množství, a nasazení či sundání výbavy: čisté přeskládání batohu (`move` mezi dvěma místy
   `bag:*`, i obě poloviny výměny v batohu) se do `item_ledger` nezapisuje
   (`isLedgerRecorded`/`recordedLedgerEntries` v `@ronnage/shared`, používají ho oba repozitáře).
   Součty pro `inventory verify` se tím nemění a nová místa se dál ukládají ve stejné transakci.
   Všechny změny batohu a výbavy jednoho klienta (`item_equip`, `item_unequip`, `item_move`,
   `item_destroy`, `item_use`) navíc sdílí rozpočet `INVENTORY_MUTATION_RATE_LIMIT` (2/s, nárazově 6) nad limity jednotlivých typů; klient ho zrcadlí, takže žádnou zprávu nezahodí server.
   Nejhorší případ skriptovaného klienta (výměna zbraně tam a zpět) jsou asi 4 řádky/s, tedy
   zhruba 350 tisíc řádků (desítky MB) denně na **spojení** (účet může mít ve hře tři postavy, viz dodatek); běžný hráč zapíše jednotky až desítky řádků
   za hodinu (kořist, nasazení, lektvary). Pool spojení: transakce jedné postavy běží přísně za
   sebou, takže jeden klient drží nejvýš jedno spojení na několik milisekund.
10. **Retence ledgeru.** Ledger se běžným úklidem nemaže (triggery odmítají UPDATE, DELETE
    i TRUNCATE). Až tabulka přeroste rozumnou velikost (orientačně desítky milionů řádků nebo
    jednotky GB, sleduje se při zálohách), přijde řízená údržbová migrace: rozdělení podle měsíců
    (`PARTITION BY RANGE (created_at)`) a archivace starých oddílů do zálohy před jejich
    odpojením. Archivace musí zachovat ověřitelnost: před odpojením oddílu se součty za něj
    zapíšou jako souhrnné řádky (nový `reason` `archive_carry`, kontrolu důvodů rozšíří tatáž
    migrace), aby `inventory verify` dál sedělo.
    Do té doby žádné mazání a žádné vypínání triggerů mimo migraci.
11. **Peníze jsou jedna měna** (`balance.currency`, zlaťáky). Nákup a prodej přijdou v M6 jako
    další důvody ledgeru (`shop_buy`, `shop_sell`), nová měna ani placené výhody ne (ADR 0021).

## Důsledky

- Kontrola „součet ledgeru = držené předměty a peníze“ je jednoduchý SQL dotaz (CLI `inventory
verify`, DB testy, invariant `sim:run`).
- Zpoždění commitu (typicky 1–2 ticky) je u sebrání a nasazování neznatelné; u lektvarů je
  přijatelné (léčení přijde s commitem).
- Výpadek DB znamená, že se inventář dočasně nedá měnit (`failed`), boj a pohyb běží dál.
- Pozemní kořist se neukládá (restart ji smaže), předměty v batohu ano.
- Odložené: obchod s NPC (M6), sklad, obchod mezi hráči (M9, stejná služba se dvěma postavami
  v jedné transakci), dělení stacků a zahazování na zem.

## Dodatek 27. 12. 2026: rozpočet řádků zadarmo na účet

Bezpečnostní kontrola (nález penize-1): rozpočet z bodu 9 platí na spojení, ne na účet, takže tři postavy jednoho účtu zapsaly výměnami zbraně až milion řádků
denně do tabulky, ze které se nemaže. Za týdny by zaplnily disk všem.

- Řádky z nasazování a sundávání (`equip`, `unequip`) mají vlastní rozpočet **na účet** vedle rozpočtu truhel (`inventory/ledger-budget.ts`): 240 řádků naráz a pak
  1 za 2 s, tedy nejvýš asi 43 tisíc denně místo milionu. Je v paměti a přežije odchod postavy, ne restart serveru.
- **Zpětný odkup čerpá z téhož rozpočtu** (`shop_buyback`): prodat věc a vzít ji zpět za přesně stejnou cenu nic nestojí a píše stejně jako výměna zbraně. Platí jen
  odkup, a to své řádky i dva řádky prodeje, který ruší. Samotný prodej se nikdy neodmítne, věc při něm z batohu opravdu zmizí. Plný rozpočet je 60 odkupů po sobě,
  pak jeden za 8 s; nad něj přijde `shop_rejected {reason: too_fast}` a řádek v seznamu odkupu zůstane.
- Kdo hraje, na něj nenarazí: celá výstroj (7 kusů) jde převléknout sedmnáctkrát po sobě a jedna zbraň měnit každé 4 s donekonečna.
- Nad rozpočet se databáze vůbec neptá: převléknutí skončí `inventory_rejected {reason: too_fast}` a nic se nestalo.
- Řádky se zapisují dál. Vynechat je by zmenšilo knihu ještě víc, ale nešlo by z ní vyčíst, kdy měl kdo co na sobě.
