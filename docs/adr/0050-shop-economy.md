# ADR 0050: Obchod s NPC – jedna transakce, zpětný odkup a právě jednou (M6)

- **Stav:** přijato
- **Datum:** 2026-12-23
- **Navazuje na:** ADR [0002](0002-sim-isolation-and-module-contract.md),
  [0021](0021-no-pay-to-win.md), [0027](0027-inventory-ledger.md) (inventář a ledger),
  [0028](0028-loot-rights.md) (`loot_claim`), [0035](0035-auto-loot-short-drops.md) (odložený příkaz hráče);
  lidé a rozhovory: ADR 0049
- **Specifikace:** [docs/milestones/M6.md](../milestones/M6.md) §6, §7, §9.2–§10

## Kontext

Do M5 hráč zlaťáky jen sbíral. M6 přidává obchodníky: nákup, prodej a zpětný odkup. Každý obchod
mění zároveň předměty a peníze, takže chyba tu znamená zdvojený předmět nebo peníze z ničeho. Hráč
přitom může dvakrát kliknout, otevřít druhou kartu, přijít uprostřed uložení o spojení nebo se vrátit
dřív, než se předchozí změna zapíše. Server může spadnout mezi zápisem a odpovědí.

## Rozhodnutí

1. **Obchod je obyčejná změna inventáře.** Modul `shop` v simulaci obchod jen naplánuje (kroky
   `InventoryOp` a jeden krok `currency`) a předá ho přes `requestMutation`; rozhodne databáze jednou
   transakcí InventoryService (ADR 0027). Předmět i peníze se tedy zapíšou spolu, nebo vůbec. Klient
   se o úspěchu dozví z běžného `inventory_delta`, před zápisem se neposílá nic. Důvody v ledgeru jsou
   `shop_buy`, `shop_sell` a `shop_buyback`, `source_ref` je id obchodníka (`npc.smith_radim`).
   Migrace `0014_m6_shop` jen rozšiřuje kontrolu důvodů, novou tabulku nemá; zároveň přidává
   `quest_reward` pro M6.1.
2. **Cenu určuje server, klient posílá cenu, kterou viděl.** `buyUnitPrice` a `sellUnitPrice`
   z `@ronnage/shared` počítají obě strany, částka se porovnává jako celé číslo. Nesoulad =
   `price_changed` a hned nový `shop_open`, nikdy tichý nákup za jinou cenu.
3. **Nákup je vždy dražší než dvojnásobek výkupu.** `price_factor` obchodu je 1–2, výkup je podíl
   ceny podle druhu předmětu (`balance.shop.sell_factor`). Pravidlo hlídá content-build pro každé
   zboží v každém obchodě, takže koupí a prodejem nejde vydělat. Zásoby jsou neomezené a ceny pevné:
   není žádný sdílený stav, který by šlo vykoupit nebo rozhodit.
4. **Zpětný odkup drží simulace podle id postavy.** Posledních `buyback_slots` prodaných řádků, celý
   řádek za přesně vyplacenou cenu, u kteréhokoli obchodníka. Seznam se mění **jen** při
   `inventory.committed`, i když postava mezitím odešla (`applied: false`), protože pravdu má
   databáze. Zůstává `buyback_keep_s` po odchodu ze zóny. Do DB se neukládá: restart ho smaže, což
   nikoho o nic nepřipraví, prodej platí a peníze zůstaly. Vrácený předmět je nová instance; až budou
   předměty nést vlastní vlastnosti (očarování v M8), musí je položka seznamu převzít.
5. **Jedna položka se vrátí nejvýš jednou.** Transakce odkupu si v `loot_claim` zabere klíč
   `buyback:<instance roomu>:<položka>` (stejně jako kořist a odměna za událost). Druhý požadavek
   dostane `already_claimed` i tehdy, když už zná novou revizi inventáře. Odmítnutá transakce (málo
   peněz, plný batoh) klíč nezabere, protože se vrátí celá.
6. **Každý odmítnutý obchod má právě jednu odpověď.** Zdrojem `shop_rejected` je jen událost
   `shop.rejected`. Místnost (`rooms/zone-npc.ts`) záměrně nečte odmítnutí `shop.*` z výsledků ticku ani
   z `inventory.intent_rejected`: byla by to druhá odpověď a kód důvodu by neuměl nést chybějící
   částku.
7. **Hráč má přednost před automatickým sbíráním.** Příkaz obchodu, který přijde během změny na
   pozadí, se odloží (ADR 0035) a proběhne znovu se všemi kontrolami. Vlastní rozpracovaná změna
   = `busy`. Klient nic neopakuje sám.
8. **Rozhovor končí na obou stranách.** Klient při každém `self` zavře okna, server zařadí
   `npc.cancel` při převzetí postavy, obnovení spojení, bojovém setrvání a před odpojením kvůli
   údržbě. Obchodovat jde jen s otevřeným rozhovorem a do `leave_range_m`.
9. **`runExclusive` pro další služby.** `ZoneInventory.runExclusive(postava, úkol)` zařadí úkol do
   téže řady jako transakce inventáře. Použije ho M6.1 pro odevzdání úkolu. Úkol nesmí volat
   `runExclusive` pro stejnou postavu (čekal by sám na sebe).
10. **Audit je ledger, správa hry obchod neukazuje.** Provoz sleduje CLI `inventory economy` (peníze
    dovnitř a ven podle důvodu, podíl odčerpaných peněz, nejčastější zboží), `inventory ledger --reason`
    a řádek „Obchod (M6)“ v Grafaně. Podíl odčerpaných peněz počítá odkup na obou stranách jako
    zrušený prodej, jinak by ho zvedalo pouhé prodávání a vracení dokola. Štítky metrik jsou jen id
    z obsahu a pevné výčty; id, které si klient vymyslí, se počítá jako `unknown`.

## Co se stane, když…

| Situace                                                   | Výsledek                                                                                                               |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| dvojité kliknutí nebo dvě karty                           | jedna čekající změna na postavu, `inventory_version` a zámek řádku: druhý požadavek je `busy`, nebo předmět už nenajde |
| peněz je jen na jeden ze dvou nákupů                      | `applyInventoryOps` uvnitř transakce odmítne záporný zůstatek                                                          |
| hráč prodá, ztratí spojení a hned se vrátí                | vstup počká na běžící transakce, batoh se načte z DB, položka odkupu je v seznamu                                      |
| server spadne po zápisu a před odpovědí                   | předmět i peníze jsou v DB; zmizí jen možnost odkupu                                                                   |
| DB zápis potvrdí, ale spojení s ní spadne před potvrzením | hráč dostane `failed`; další změna skončí `conflict` a batoh se načte znovu. Nic se nezdvojí, jen položka odkupu chybí |

## Důsledky

- Obchod nepotřebuje vlastní zápisy, zámky ani opravné úlohy; `inventory verify` platí beze změny.
- Peníze konečně mizí ze hry: výbavou, lektvary, přirážkou malých obchodníků a ztrátou při prodeji.
- **Kdo přidá obchod mezi hráči, sklad účtu nebo poštu, musí se znovu podívat na startovní výbavu
  a výkupní ceny.** Dnes peníze ani předměty nejde přesunout mezi postavami, takže opakované
  zakládání postav a prodej startovní výbavy nic nepřináší. S převodem by to byl zdroj peněz zdarma.
- Změna ceny v obsahu platí po restartu serveru; otevřené okno se srovná přes `price_changed`.
- Obrazy serveru a klienta musí vzniknout z jednoho commitu (`contentHash`, M6.md §8.1).
- Návrat na starší server: nové důvody nikdy nezapíše. Kontrolu z `0010` jde vrátit, jen dokud
  v ledgeru není žádný řádek s novým důvodem.

## Zvažované alternativy

- **Vlastní tabulka obchodů nebo odkupu:** druhý zdroj pravdy vedle ledgeru a další zápis v transakci.
  Odkup po restartu za to nestojí.
- **Kopie seznamu odkupu v místnosti serveru:** rozešla by se se simulací při pozdním zápisu; seznam
  podle id postavy v simulaci žádné obnovování nepotřebuje.
- **Okamžitá změna v klientovi s pozdější opravou:** ADR 0027 ji odmítá a u peněz to platí dvojnásob.
