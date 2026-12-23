# ADR 0063: Výchozí zóna a jedinečná id v celém světě

- Stav: přijato (M4.17, 23. 12. 2026)
- Souvisí: [ADR 0006](0006-zone-presence.md), [ADR 0052](0052-zone-grows-south.md)

## Kontext

Server simuluje jednu zónu. Bral ji jako první id podle abecedy (`defaultZoneId`). Druhý soubor v `content/zones/` prošel
kontrolou obsahu, ale mohl server spustit v jiném světě. Postava z původní zóny by se tam objevila na spawnu a první uložení
by přepsalo její polohu.

## Rozhodnutí

1. Výchozí zónu určuje `starting_zone` tříd (`startZoneId`). Všechny třídy musí mít stejnou, jinak server nenastartuje
   a `content:check` skončí chybou. Žádné nové pole ani proměnná prostředí.
2. Id cestovních kamenů, bodů oživení a oblastí jsou jedinečná v celém světě (`checkWorldIds`). Objevy, úkoly i příkazy správy
   pojmenovávají místo jen jeho id.
3. Postavu, která stojí v jiné existující zóně, vstup odmítne (4500 a záznam v logu). Zóna, kterou obsah už nezná, znamená jako dosud
   spawn.

## Důsledky

Portály ani víc místností tím nevznikají, je to jen pojistka. Až přibude směrování mezi zónami, `startZoneId` nahradí registr
světa a bod 3 dostane vlastní kód.
