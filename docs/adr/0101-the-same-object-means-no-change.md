# ADR 0101: Tentýž objekt znamená, že se nic nezměnilo

- Stav: přijato (28. 12. 2026, zrychlení ticku po vydání 20261228.0800)
- Souvisí: [ADR 0007](0007-map-movement-aoi.md) (AOI), [ADR 0008](0008-fair-path-search.md) (rozpočet hledání), [ADR 0038](0038-world-scale-coordinates.md) (uspávání tvorů), [T2](../milestones/T2.md) (strop tvorů),
  [aoi.md](../modules/aoi.md), [movement.md](../modules/movement.md), [host.md](../modules/host.md)

## Kontext

Zóna má 1 716 tvorů a skoro nic se s nimi v jednom ticku neděje: stojí, mají plné zdraví a nikdo kolem nich není. Každý systém je přesto desetkrát za sekundu procházel od nuly a zjišťoval, že se nic
nezměnilo. Se 300 chodci to byla většina ticku a po mělčinách se tik ještě prodloužil, takže další tvorové neměli kam přijít.

Zrychlit se to dalo dvěma způsoby. Buď každá změna ohlásí, koho se týká (značky, fronty), a kdo na ohlášení zapomene, udělá tichou chybu. Nebo se změna pozná sama.

## Rozhodnutí

1. **Hodnota komponenty se nikdy nemění uvnitř objektu**, vždy se vloží nová přes `world.add`. Tentýž objekt tedy znamená, že se nic nezměnilo. Spoléhá na to `aoi` (`Position`) i projekce místnosti
   (`Position`, `Health`, `Casting`).
2. **`world.query` vrací tentýž seznam**, dokud některou z komponent nikdo nezískal ani neztratil. Tentýž seznam tedy znamená, že nikdo nepřibyl ani nezmizel. Seznam se jen čte (typ je `readonly`) a kdo ho zrovna
   prochází, smí přidávat i rušit entity: nový stav dostane nový seznam.
3. **Paměť mezi ticky smí mít systém jen kvůli času.** Výsledek ani pořadí událostí na ní nesmí záviset, neukládá se a svět bez ní dá totéž. Ke každé patří test, který ji v náhodném životě porovnává s výpočtem
   od nuly (vzor `aoi/memory.test.ts`, `movement/pathfinding-reference.test.ts`, `zone-projection.test.ts` na serveru).
4. **Do paměti píše jen systém, kterému patří. Dotaz ji jen čte.** `aoiStats` při dotazu zapomínal zničené entity; zeptat se uprostřed `aoi.update` pak posunulo události o tick. Hra se tam nikdy neptala, našel to
   až náhodný test.
5. **Kdo si pamatuje drahou odpověď, účtuje ji pokaždé celou.** Neúspěšné hledání cesty se podruhé nehledá, ale kredit, rozpočet zóny i `searchNodes` platí stejně. Jinak by na paměti záviselo, komu dojde rozpočet.
6. **Co se neprojeví v měření, do kódu nepatří.** Seznam „kdo má kdy přemýšlet“ (2 % ticku a skryté pravidlo navíc), dřívější konec `extendRoute` a tři zkratky ve zprávách místnosti jsme zkusili a zase odebrali.

## Co to dalo

Server s Linuxem (jádra 0–3), před a po, střed šesti kol (místnost pět), v milisekundách. Server měl přitom i jinou práci (zatížení 4 až 23), proto je vedle času i procesorový čas hlavního vlákna.

| Co běželo              | p99 kroku   | p99 procesoru | průměr      |
| ---------------------- | ----------- | ------------- | ----------- |
| 300 chodců             | 23,3 → 14,5 | 12,7 → 7,3    | 10,1 → 5,3  |
| 100 chodců             | 12,8 → 9,4  | 6,9 → 4,2     | 5,3 → 2,9   |
| 100 lidí s dovednostmi | 36,8 → 16,9 | 22,2 → 9,6    | 12,0 → 5,4  |
| 100 lidí v boji        | 19,6 → 13,7 | 12,6 → 7,1    | 7,6 → 4,2   |
| místnost, 50 klientů   | 24,9 → 18,1 | 20,5 → 11,4   | 12,6 → 7,3  |
| místnost, 100 klientů  | 41,9 → 22,9 | 26,7 → 15,5   | 18,5 → 11,4 |

- Úklid paměti: v simulaci o 58 až 73 % méně drobných úklidů. Jednotlivá pauza ale kratší není, u chodců je p95 delší (100 chodců 7,7 → 14,9 ms). Po 30 minutách paměť neroste.
- Chování je stejné: otisky celého stavu i náhodný tah po nich, události všech scénářů, záznamy místnosti a 600 000 náhodných ticků vedle starého kódu. Měřilo se před bodem 4 a před odebráním `extendRoute`,
  po nich se znovu porovnaly jen otisky a náhodné životy.

## Kolik tvorů se vejde

`MAX_ZONE_MOBS` (1 720) se tímto **nemění**, zvednout ho je rozhodnutí o hře. Podklady pro něj:

- Do dřívějšího p99 se vejde ještě asi 1 050 tvorů při 100 chodcích (nejtěsnější případ) a 1 900 při 300. Dřív se vyčerpá průměr: s dvojnásobkem tvorů je při 100 chodcích o 14 až 18 % nad dřívějším.
- Tím by ale zmizela celá úspora. **Rozumný další krok je asi 500 tvorů (strop kolem 2 200):** p99 zůstane o 10 % (100 chodců) až 34 % (300 chodců) pod dřívějším.
- Počítalo se s hustšími dnešními skupinami, ne s novými místy. S dvojnásobkem tvorů stojí posílání stavu o 34 % procesoru víc (asi 1 ms na tick). Neměřilo se kreslení v klientovi, objem dat ani zástup lidí na jednom místě.
- Kdo strop zvedne, změří tick znovu se skutečným obsahem.

## Důsledky

- Kdo napíše `world.require(entity, Position).x = …`, udělá chybu, kterou žádný typ nechytí: tvor se pohne v simulaci a nikdo to neuvidí. Hlídají to jen náhodné testy z bodu 3, proto pravidlo stojí i v šabloně modulu a v `CLAUDE.md`.
- Prosté a rychlé znění hledání cesty žijí vedle sebe (rychlé v kódu, prosté v testu). Kdo mění jedno, mění obojí.

## Zamítnuto

- **Ohlašování změn** (příznak „změnilo se“ u entity, fronty): každý modul by musel vědět, kdo všechno poslouchá.
- **Zmrazit hodnoty** (`Object.freeze`) v `world.add`: práce navíc při každém kroku každého chodce i v produkci (neměřeno, jen úvaha). Zapnout to jen v testech zůstává možností.
- **Řidší tik pro vzdálené tvory:** změnil by hru, uspávání podle ADR 0038 stačí.
