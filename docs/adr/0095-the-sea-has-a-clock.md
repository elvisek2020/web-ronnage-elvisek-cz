# ADR 0095: Moře má hodiny, země se nikdy nezavře

- Stav: přijato (26. 12. 2026, vydání P1 „Moře se vrací“)
- Souvisí: [ADR 0085](0085-people-of-the-road-and-the-watch.md) (hodiny světa), [ADR 0070](0070-ground-that-hurts.md) (cena země), [ADR 0022](0022-wasd-steering.md) (predikce),
  [ADR 0091](0091-portals.md) (člun je oblouk), [T1](../milestones/T1.md), [docs/modules/tide.md](../modules/tide.md)

## Kontext

Na jih od Slanisk přibude dno moře, přes které se každých 25 minut vrací voda. Taková země se dá postavit dvěma způsoby. V prvním voda zavře cestu, kdo na ní stojí, toho hra
někam odnese, a server všem oznamuje, co se děje. Ve druhém se nic nezavře a každý ví sám, kolik je hodin.

Hráči jsou tři, často sám jeden, na iPadu. Voda nesmí být trest s hodinami ani čekání, během kterého se nedá nic dělat. A nesmí rozbít nic z toho, co drží: hledání cest nad pevnou
mřížkou, predikci kláves, uložené pozice, ohlášené útoky, které počítají s chůzí 5 m/s.

## Rozhodnutí

1. **Moře má hodiny.** Kdy je voda kde, je čistá funkce času světa a čísel v obsahu (`tideAt`, `zone.tide`). Žádná zpráva, žádný stav, nic se neukládá. Simulace, klient, mapa, boti i nástroje se ptají téže
   funkce, stejně jako na lidi, kteří chodí. Po restartu, uspané kartě i skoku hodin je moře tam, kde má být.
2. **Země se nikdy nezavře.** Žádná buňka se vodou nezmění z průchozí na neprůchozí a naopak. Voda dělá jen dvě věci: **mělčina zdržuje** (běh dá méně, chůze nikdy) a **stružka nese** (po čtyřech vteřinách odveze
   po proudu). Nikoho nezraní, nikoho nepřenese proti jeho vůli dál než do prvního vlastního kroku.
3. **Voda dělá jen to, co je vidět.** Kde platí, neříká druh země, ale vrstva `map.tide` spočítaná z výšek, které hra opravdu má (vzorek po 4 m): buňka platí, jen když nad ní za přílivu stojí aspoň 20 cm. Od kolika
   dílů přílivu, si spočítá každá strana jednou při otevření mapy.
4. **Jedna rychlost na obou stranách.** Brodění je třetí důvod běhu vedle přání hráče a zámku po ráně (`runFactorOf`), nikoli další zdroj rychlosti: `composeSpeedMps` zůstává se třemi. Klient si krok spočítá sám podle místa, kde začíná.
5. **Klik si cestu najde.** Zatopená země stojí hledání tolik metrů navíc, kolik zabere času (`registerGroundPrice`), takže cesta vede po hřbetech. Zdí není nikdy.
   Metr stružky, která teče, stojí metr navíc každého, i toho, kdo jde, a úroveň 23, kterou voda nezdržuje: cesta podél ní by ho odnesla jinam, než kam ukázal.
6. **Čára je pár bodů.** Stružky a řetěz jsou v obsahu několika body, křivku i články z nich počítá `@ronnage/shared` pro generátor mapy, simulaci i klienta. Co je pevné, je tím pádem to, co je vidět.

## Důsledky

- Zóna bez `tide` je dosavadní hra beze změny čísla, vrstvy, zprávy i pole stavu. Protokol zůstává 11, formát obsahu 13.
- Uložená postava stojí vždy na průchozí buňce, ať se vrátí kdykoli. Žádná migrace pozic, žádné vyplavování po restartu.
- Všechny souboje a ohlášené plochy platí ve vodě stejně jako na souši: kdo bojuje, běžet stejně nemůže.
- Zkoušet příliv se nedá posunutím přílivu, jen posunutím hodin celého světa (`WORLD_CLOCK_OFFSET_S`, jen testovací server): s mořem se posune i den a lidé na cestách. Dvoje hodiny by se rozešly.
- Hladina `sea_m[0]` je hladina moře celé zóny. Dosavadní medián břehů by nové mělčiny posunuly i pod přístavem.
- Délka přílivu není v poměru k hernímu dni (24:48 proti 48 minutám), aby voda nechodila vždy ve stejnou hodinu.
- Zóna je s hloubkou 2048 m na konci toho, co unese protokol. Další růst znamená novou verzi.

## Zamítnuto

- **Zavírat mělčiny za přílivu:** cesty, které v polovině přestanou existovat, uložené pozice ve vodě, mřížka kolizí měněná za běhu na serveru i v klientovi, a hráč, který osm minut čeká.
- **„Trpělivost moře“** (po čase tě vlna odnese domů): trest s odpočtem. Proud, do kterého si člověk stoupne sám, je naopak hra.
- **Zpráva o fázi přílivu:** byla by druhá pravda vedle hodin a přišla by pozdě tomu, kdo ji nejvíc potřebuje, uspané kartě.
- **Pomalejší chůze ve vodě:** udělala by z každé ohlášené plochy nefér ránu (`fairWarnMs` počítá s 5 m/s).
- **Čtvrtý zdroj rychlosti:** klient by ho musel znát dřív, než mu ho server řekne, a pořadí násobení by se změnilo i tam, kde žádná voda není.
- **Účinek podle druhu země:** desetina buněk namalovaných jako mělčina leží v zkompilovaných výškách nad hladinou nebo pod 20 cm. Zdržoval by suchý písek.
