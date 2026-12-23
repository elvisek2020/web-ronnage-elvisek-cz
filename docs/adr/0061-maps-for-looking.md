# ADR 0061: Mapa je na dívání, objevený kámen odkryje kraj

- Stav: přijato (M4.17, 23. 12. 2026)
- Souvisí: [ADR 0040](0040-waystones-discovery.md), [ADR 0048](0048-long-walks.md) (mění význam kliknutí do mapy),
  [ADR 0062](0062-staff-travel.md)

## Kontext

Od M4.15 levé kliknutí do minimapy i atlasu poslalo postavu kamkoli v zóně. Majitel hry to po hraní vrátil: kdo cestuje mapou,
přestane dávat pozor na svět a ztratí chuť hrát. Zároveň mapa zůstávala prázdná i tam, kde hráč probudil cestovní kámen,
a prozkoumaná místa patřila jen jednomu prohlížeči.

## Rozhodnutí

1. **Kliknutí na zem v atlasu hráče nikam nepošle.** Levé tlačítko jen vybírá kameny (nebo na ně cestuje, stojí-li postava
   u kamene), pravé dál pokládá špendlík. Kliknutí na minimapu otevře atlas s postavou uprostřed.
2. **Chodit mapou smí jen super režim** (kterýkoli jeho přepínač, tedy jen gm a admin). Práva dává čistá funkce
   `mapRights(role, superState)`; platí hned, i v otevřené mapě, a `App.moveFromMap` je ověří ještě jednou.
3. **Zákaz drží klient.** Server dostane jen `move_to` a nepozná, jestli vzniklo na zemi nebo v mapě. Upravený klient si tím
   nepomůže k ničemu, co by nešlo dlouhou cestou po zemi, proto se protokol nemění.
4. **Známý kámen odkryje celý svůj kraj.** Kraj je biom buňky 8 m, na které kámen stojí, takže odkryté území má skutečný tvar
   kraje. Kameny známé od začátku (Lipovec, Kotvín) platí také.
5. **Odkrytí se neukládá.** Server si pamatuje kameny, obrázek se z nich na každém zařízení odvodí (`shownFog`). Uložená mlha
   drží dál jen vlastní kroky.
6. **Skrytá místa zůstanou skrytá:** jméno i kresba toho, co na nich stojí, se v atlasu a minimapě objeví až po nálezu.

## Důsledky

- Nová postava vidí Zelenou úžlabinu a Kotvínské luhy hned. Do „prozkoumáno“ se nepočítají, dokud tam nepřijde: začínat na
  37 % by objevování znehodnotilo. Počítá se zbytek zóny a vlastní kroky, všechny kameny = 100 %.
- Kraj bez kamene by se odkryl jen chůzí, každý proto potřebuje svůj.
- `ui/nav/known-regions.ts` nesmí nic zapisovat do `NavModel.fog`, jinak by se odvozený obrázek dostal do uložené mlhy.
