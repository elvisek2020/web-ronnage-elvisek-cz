# ADR 0070: Zem, která bolí

- Stav: přijato (M4.18, 23. 12. 2026)
- Souvisí: [ADR 0060](0060-walkable-old-land.md) (bod 4 tím přestává platit), [ADR 0008](0008-fair-path-search.md),
  [ADR 0048](0048-long-walks.md), [M4.18 §2](../milestones/M4.18.md), modul [`hazards`](../modules/hazards.md)

## Kontext

Do M4.17 byly pukliny v popelu zdi. M4.17 je otevřela a nechala neškodné s tím, že by nikdo nevěděl, proč ho zem zraňuje.
Vlastník to po hraní vidí opačně: žhavá láva, po které se dá beztrestně chodit, je divnější než zeď. Má pálit.

## Rozhodnutí

1. **Jedno pravidlo pro jeden vzhled.** Pálí typ země z mapy (`balance.hazards.grounds`, dnes `ember`), v pustině i v kotli stejně.
   Rozhoduje jen simulace; klient kreslí přesně tutéž zem.
2. **Dotek po celé cestě ticku,** ne jen na jejím konci: běžec by metrovou prasklinu přeskočil. První dotek pálí hned
   (3,5 % životů), stání zabije asi za 14 s, přejít celý kotel stojí asi pětinu.
3. **Jen hráčské postavy.** Kdyby pálila i tvory, zabíjela by za hráče: zkušenosti zadarmo, ukradená zásluha, elity upálené
   z bezpečí.
4. **Popálení není boj.** Nezamkne běh (ze země se musí dát utéct) a odchod ze hry není útěk z boje. Jen na 3 s stojí
   regenerace. Zásluhu za takovou smrt nemá nikdo.
5. **Nepálí toho, kdo nemůže jednat:** po vstupu, návratu, oživení a přesunu do prvního kroku (nejdéle 30 s), s vypadlým
   spojením po celou dobu, a dokud ji drží pavučina nebo jiné znehybnění (pak má `interval_ms` na to, aby ze země sešla).
   Lezouni kolem prasklin by jinak z jedné chyby udělali šest popálení.
6. **Pro cesty je to cena, ne zeď.** Metr takové země platí hledání cesty jako 6 metrů navíc: klik krátkou prasklinu obejde,
   dlouhou přejde nejkratším směrem. Limity délky zůstávají v metrech; když je obchůzka moc dlouhá, plánuje se jako dřív.
   Tvorové, kteří jsou na té zemi doma (`hazard_proof`), chodí rovně. Klávesy a předpověď pohybu o ní nevědí.

## Důsledky

- Na 2 000 dvojicích bodů v pustině klesla délka cesty po prasklinách z 1 892 m na 102 m, cesty se v mediánu neprodloužily
  a p99 prodloužení je 6 m. Hledání rozbalí v p99 o 21 % víc uzlů, mimo pustinu je totožné jako dřív.
- Zavřená síť v kotli se obejít nedá, klik přes dno tedy několik popálení stojí.
- Úkolové předměty, lidé, kameny a body oživení mají 2,5 m kolem sebe bez prasklin (test v `tools/map-gen`).
- Další zem (jed, mráz) je řádek v obsahu a dva texty. Útoky na zem mají použít stejné popálení s jiným zdrojem doteku.

## Zamítnuto

- **Praskliny zase zavřít:** vlastník je chce přecházet.
- **Pálit i tvory:** viz bod 3.
- **Zpomalení místo zranění:** bere ovládání, ale nic neříká.
