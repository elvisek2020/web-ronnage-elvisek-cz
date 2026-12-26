# ADR 0092: Sada výstroje a její bonus

- Stav: přijato (R2.4, 26. 12. 2026)
- Souvisí: [ADR 0021](0021-no-pay-to-win.md) (bez pay-to-win), [ADR 0027](0027-inventory-ledger.md) (inventář), [ADR 0050](0050-shop-economy.md) (ceny a obchody),
  [ADR 0084](0084-visible-armour.md) (viditelná výbava), [R2 část R2.4](../milestones/R2.md), modul [`inventory`](../modules/inventory.md)

## Kontext

Na úrovni 20 už zkušenosti nic nedávají a nejlepší oblečení se dalo koupit. Závěr příběhu o Černé Hlásce má dát něco, co se nekupuje a je na něm vidět, odkud
je: výstroj posledního strážce. Pět kusů, které k sobě patří, má spolu znamenat víc než pět dobrých kusů zvlášť.

## Rozhodnutí

1. **Sada je obsah** (`content/sets.yaml`, nepovinná část `sets`): kusy pro každou třídu, nejvýš jeden na místo, a řádky bonusu od kolika kusů platí. Řádky se
   sčítají. Kus, který nosí obě třídy, je v obou seznamech.
2. **Bonus je obyčejné `ItemStats` a sčítá ho jediná funkce.** `gearBonusOf(items, catalog, sets)` přičte `setBonusOf`; simulace, okno Postava, obchod i testy
   berou totéž. Parametr `sets` nemá výchozí hodnotu, aby na něj nikdo nezapomněl.
3. **Slova o bonusu mají také jediné místo** (`inventory/tooltip-model.ts` v klientovi): kolik kusů je na těle, co platí, co zatím ne, a co by výměna jednoho kusu
   začala nebo ukončila. Bublina, obchod a truhla jen kreslí.
4. **Sada se získává, nikdy nekupuje.** `content:check` odmítne obchod, který kus prodává, i tvora, ze kterého padá. Hrudní kus je za závěr příběhu, ostatní za
   uhlíky z denních zakázek. Žádná náhoda, žádné peníze.
5. **Bonus je malý.** Podle měření při návrhu zkrátí celá sada běžný souboj o 6 až 13 %. Do modelů cen a tempa se nepočítá, ty dál počítají s tím, co prodá obchod. Zbraň v ní není:
   palcáty a hole Devátého hlasu zůstávají nejlepší.
6. **Celou sadu je vidět.** Linky rodiny `keeper` svítí vždy, na postavě s pěti kusy pomalu dýchají (`breath` ve `wardrobe.yaml`). Je to násobek záře v uniformě
   materiálu, poznaný jen z `PlayerState.worn`; po drátě nic nepřibylo.

## Důsledky

- Protokol 11 a formát obsahu 13 zůstávají, databáze se nemění. Starší klient sadu zná jen jako obyčejné předměty bez bonusu ve slovech.
- Řádek jen pro jednu třídu potřebuje víc kusů, než mají třídy společných (`GearSetSchema`), jinak by nešlo říct, komu patří.
- Skrytá přilba (`interface.hideHead`) v `worn` chybí, proto postava se skrytou přilbou nedýchá. Bonus jí platí dál, ten počítá server z batohu.
- Další sada = YAML, texty `set.<jméno>.name` a rodina oblečení. Kód se nemění.

## Zamítnuto

- **Zvláštní vrstva statů pro sady:** druhé místo, které by se s prvním rozešlo.
- **Efekt (buff) místo výbavy:** bral by místo v účincích, dal by se sejmout a po oživení by se musel vracet.
- **Bonus v popisu předmětu:** psaná čísla by po změně obsahu lhala.
- **Nový atlas jen pro tuto rodinu:** volání kreslení navíc na každého nositele a 0,3 až 0,5 MB. Linky jsou tvar s buňkou `ember`, plechy a látka jsou společné buňky.
