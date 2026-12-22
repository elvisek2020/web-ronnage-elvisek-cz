# ADR 0036: Použitelné předměty na liště akcí (M4.10)

- **Stav:** přijato
- **Datum:** 2026-12-22
- **Upřesňuje:** ADR [0032](0032-hotbar-persistence.md) (lišta akcí uložená na serveru),
  [0027](0027-inventory-ledger.md) (použití předmětu `item_use`)
- **Specifikace:** [docs/milestones/M4.10.md](../milestones/M4.10.md) §3.2, §5, §7.3, §8.3

## Kontext

Nápad uživatele: dávat předměty na lištu. Lišta M7 zná akce (útok, sednutí) a dovednosti třídy;
lektvary se dnes používají jen z inventáře. Lišta žije v DB (`character_hotbar`), protokol v9 je
v produkci a jeho schéma položky lišty nezná nic dalšího, takže starší klient by novou položku
odmítl.

## Rozhodnutí

1. **Položka lišty `{type: 'item', id}` odkazuje na šablonu předmětu, ne na instanci.** Pozice
   ukazuje ikonu, celkový počet kusů v batohu a sdílené přebíjení použití
   (`balance.inventory.use_cooldown_s`). Když kusy dojdou, pozice zůstane (zašedlá, počet 0) a po
   doplnění zásob se zase rozsvítí.
2. **Na lištu jde jen použitelný předmět** (má `use`, tj. spotřební lektvary a tonika). Výbava
   a suroviny → `hotbar_rejected not_usable`, neznámé id → `invalid`. Uložený řádek předmětu, který
   z obsahu zmizel nebo přestal být použitelný, se při načtení vyřeší jako prázdná pozice (jako
   dovednost, kterou třída ztratila).
3. **Stisk pozice = stávající `item_use` první hromádky dané šablony v batohu** (nejnižší
   `bag:<n>`). Instanci vybere klient ze svého inventáře; server nic nového nepotřebuje a všechny
   kontroly (přebíjení, plné HP, mrtvá postava, sdílený rozpočet změn inventáře) zůstávají
   v `inventory.use`. Prázdný batoh = klient nic nepošle a ukáže `ui.hotbar_item.none_left`.
   Přebíjení klient spustí po `inventory_delta {reason: 'use'}` a opraví podle
   `inventory_rejected cooldown {seconds}`; po obnovení spojení přebíjení nezná (mezera).
4. **DB:** kontrola `character_hotbar.type` připouští `item` (migrace `0011_m4_10_hotbar_items`,
   jen výměna CHECK, aditivní). `ref` = id předmětu. Repozitáře (pg i paměťový) se nemění kromě
   typu řádku.
5. **Klient:** předmět se na lištu dostane přetažením z inventáře nebo volbou „Na lištu“ v nabídce
   předmětu (první volná pozice, plná lišta = `ui.hotbar_item.bar_full`). Logika pozic předmětů je
   v nových souborech, `ui/action-bar.ts` jen volá jejich model (souběžný M4.9 lištu rozšiřuje na
   10 pozic a mění vzhled; kód funguje pro libovolné `hotbar_slots`).
6. **Protokol v10:** změna schématu S→C `hotbar` je pro v9 klienta nekompatibilní; M4.10 zvyšuje
   verzi jednou spolu s ADR 0035 a 0037 (integrátor sladí s M4.9).

## Důsledky

- Lektvar jde vypít klávesou lišty uprostřed boje bez otevírání inventáře.
- Mezery: přebíjení po obnovení spojení klient neukazuje, dokud předmět znovu nepoužije; na liště
  nemůže být výbava (rychlá výměna zbraně je nápad do zásobníku).
