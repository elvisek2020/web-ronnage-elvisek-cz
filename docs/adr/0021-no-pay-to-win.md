# ADR 0021: Bez placených výhod

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Navazuje na:** ADR [0004](0004-naming-and-legal.md)
- **Specifikace:** [docs/roadmap.md](../roadmap.md) (P1)

## Kontext

RonnAge je hra pro komunitu 100–300 souběžných hráčů. S každým novým systémem (kořist, obchod,
vylepšování výbavy, události) přijde otázka, jestli se něco z toho jednou bude prodávat. Chceme to
rozhodnout předem, aby návrh systémů s prodejem výhod nikdy nepočítal.

## Rozhodnutí

1. **Za peníze se nikdy neprodá nic, co ovlivní hratelnost:** žádné úrovně, zkušenosti ani
   zrychlení postupu, žádné předměty, měna, suroviny, šance na vylepšení, místo v inventáři či
   skladu, přednostní přístup k obsahu, odolnost proti smrti ani jiná výhoda proti ostatním.
2. **Žádné náhodné balíčky za peníze** (loot boxy) ani prodej herní měny.
3. Pokud by hra někdy přijímala podporu, smí to být jen **dobrovolný dar** nebo čistě kosmetická
   věc bez vlivu na souboj, ekonomiku a postup, dostupná i hraním (ADR k tomu by se psal zvlášť).
4. Herní systémy se navrhují tak, aby nepotřebovaly umělé brzdy, které by se pak „odemykaly“
   penězi (čekací doby, energie, denní limity jen kvůli zpeněžení).
5. Výhody pro testery nebo GM (M4.7) jsou nástroje správy s auditem, nikdy výhoda v běžné hře.

## Důsledky

- Rovnováha ve `content/balance.yaml` se ladí jen pro hratelnost, nikdy pro prodej.
- Prodej výhod by vyžadoval nové ADR, které toto výslovně zruší, a veřejné oznámení hráčům.
- Provoz (server, doména, SMTP) se platí mimo hru; dary nesmí nic odemykat.
