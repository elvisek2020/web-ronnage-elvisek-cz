# ADR 0096: Kam to udeří, tam je pak bezpečno

- Stav: přijato (27. 12. 2026, V1 „První sen“, zatím spí)
- Souvisí: [ADR 0088](0088-marks-on-the-ground.md) (plochy na zemi), [ADR 0070](0070-ground-that-hurts.md) (země, která zraní), [ADR 0090](0090-private-fights.md) (vlastní souboje),
  [ADR 0095](0095-the-sea-has-a-clock.md) (ostrov ve vodě), specifikace [V1](../milestones/V1.md), moduly [`marks`](../modules/marks.md) a [`hazards`](../modules/hazards.md)

## Kontext

Ohlášené plochy učí rok jednu věc: odejdi. Příliv učí druhou: najdi ostrov. Sny Dřímající Výhně potřebují pravidlo, které je nové, vejde se do jedné věty a nepřidá tlačítko ani míření na
zem, protože majitel hraje na iPadu a často sám.

## Rozhodnutí

1. **Každá rána do země po sobě nechá kůru**, kulatou, jednu a tam, kam mířila: uprostřed kruhu, u čáry a kužele pod nohama toho, na koho šla, když začala. Také ta, která zasáhla.
   Bez výjimky pro tvar, jinak by věta byla ve dvou třetinách snů lež.
2. **Pak stoupne žár** (tvar `flood`): udeří každého v dosahu, kdo na žádné kůře nestojí, a chvíli pálí. Hráč si útočiště staví z ran nepřítele.
3. **Kůra unese jednu výheň a roztaje.** Jakmile na ní za žáru někdo stojí, tají sama, i když odejde. Kdo stojí na dvou zároveň, taví jen jednu. Žár, který vydrží déle než kůra, znamená přeskočit. Kdo přejde až při posledním prasknutí, vystačí se dvěma (nejvýš ho na konci jednou pálí);
   kdo spěchá, tomu na konci žáru chybí tolik, o kolik si pospíšil. Rána během žáru padá, jen když je kam uhnout ještě ve chvíli dopadu.
4. **Kůra zasažená znovu praskne** a nová leží místo ní. Kdo se vrací na totéž místo, má jednu, ne pět. Sama zestárne a rozpadne se, ale **nikdy během žáru**, ke které se dá doběhnout.
5. **Nikdo nezůstane bez kůry.** Když je nejbližší dál než `near_m`, spadne při ohlášení hrouda a je kůrou do konce žáru. Hroudy se nepočítají do nejvyššího počtu a nevytlačí kůru, ke které někdo běží.
   Varování se proto počítá na cestu k ní (`fairWarnMs` s `near_m`), stejně jako u jiných ploch na cestu ven.
6. **„Pálí to tady?“ má jedinou odpověď** `burnsAt` v `@ronnage/shared`: na kůře nic, ani prasklina z mapy, jinak země mapy, jinak první oheň. Kůra je tak třetí zdroj, ne třetí pravda. Milost na hraně
   (`grace_m`) je vždy na straně hráče: u plochy ji zmenšuje, u kůry zvětšuje.
7. **Žár má vlastní čísla** na dovednosti (`ground.glow`), ne v `balance.hazards.grounds`: tam jsou jen druhy země z mapy. Bere si odtud jen jméno a vzhled. Celý nepochopený žár smí vzít nejvýš polovinu zdraví.
8. **Na drátě nic nového, jen víc.** Kůra je další druh `ground_mark` (pole `crust`), žár hořící plocha tvaru `flood`. Obojí se posílá po každém `self` jako vše, co leží na zemi. Protokol zůstává 11.
9. **Souboj může spát** (`encounter.asleep`): místo i začátek existují jen pro správu. O roli rozhoduje server čtením z databáze při každém začátku, ostatním odpoví `unknown`, jako by souboj nebyl. Probudit ho
   pro všechny znamená smazat jeden řádek obsahu.

## Důsledky

- Kůra i žár smějí jen do souboje z `content/encounters`: jinde by o cizích kůrách rozhodovali lidé, kteří o pravidle nevědí. Hlídá `content:check`.
- Kdo se ptá na plochu tvaru `flood`, volá `strikesAt` s kůrami, ne samotné `insideMark`: to říká jen „v dosahu“.
- Obsah bez `hardens`, `flood` a `balance.marks.crusts` je dosavadní hra beze změny čísla, zprávy i záznamu.
- Kůra má začít tát podle serveru, ne podle klienta: až když na ní za žáru stojí ten, komu souboj patří. Klient z toho kreslí praskliny a sám nic nepočítá.
- Jestli je stavět si ostrov zábava, žádné číslo neřekne. Proto V1 spí a čeká na pět soubojů majitele. Když to zábava není, odejde pravidlo a zůstane jedno bezpečné místo z R2.4.

## Zamítnuto

- **Kůra jen po kruzích:** první návrh. Sny s čárou a kuželem by po sobě nenechaly nic.
- **Bez hrud:** strážný se k tvorovi vrací a má jednu kůru, mág ustupuje a nechává je za sebou. V kráteru by na každou čtvrtou výheň mág nedoběhl. Změřeno.
- **Žár s číslem praskliny (7 % za vteřinu):** jedna dlouhá výheň, kterou hráč nepochopí, by vzala tři čtvrtiny zdraví.
- **Kůra, která taje jen pod nohama:** server by musel hlásit každý krok na ni a z ní a hráč by nevěděl, kolik jí zbývá.
- **Čas unesení na každé kůře:** patří výhni. Týž sen by ho opakoval na každé ráně a hrouda by ho neměla odkud vzít.
- **Příkaz správy na probuzení snu:** druhá cesta k témuž, kterou by V2 musela zase odstranit. Takhle majitel hraje přesně to, co pak dostanou všichni.
