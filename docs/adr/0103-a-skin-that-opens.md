# ADR 0103: Nepřítel, který se otevře, když uděláš něco jiného než ránu

- Stav: přijato (28. 12. 2026, zkoušky HN „Nikdo“ a PV1 „Naslouchač“, zatím spí)
- Souvisí: [ADR 0090](0090-private-fights.md) (vlastní souboje), [ADR 0088](0088-marks-on-the-ground.md) (plochy na zemi), [ADR 0096](0096-the-blow-makes-the-ground-safe.md) (souboj, který spí), [ADR 0031](0031-skills-effects.md) (dovednosti),
  specifikace [HN a PV1](../milestones/HN-PV1.md), modul [`encounters`](../modules/encounters.md)

## Kontext

Hrad a Podvěží mají každý jeden souboj a každý chce jednu novou větu: „Proběhni pod lustrem a zatáhni.“ a „Ruce pryč.“ Návrhy je změřily zvenku, skriptem nad hotovou simulací. Obě pravidla mají stejné jádro: obyčejné rány skoro nic neznamenají, dokud hráč neudělá něco
jiného. A oba návrhy narazily na totéž: s plným batohem lektvarů se dá vyhrát i bez toho.

## Rozhodnutí

1. **Slovesa, ne dva souboje.** Každý souboj z `content/encounters` smí mít kůži, ticho, provazy, rány ze zdí, počítané lektvary a úroveň volajícího. Třetí takový souboj je jen YAML.
2. **Kůže** (`skin`) propustí jen část každé rány, i jedu. Něco ji na chvíli otevře: tvor klekne, a co dělal, nechá. Jestli ji zavře plocha, která hráče zasáhne, říká obsah. Je to důvod v `registerDamageFactor`, takže s ní počítají všechna čísla na obrazovce i podíly.
3. **Hluk je jen nový krok nebo nová dovednost, zatímco tvor poslouchá.** Hra pomáhá: chůzi z dřívějšího kliknutí zastaví server sám, útok i chůze na dosah dovednosti počkají a pak pokračují, první chvíle se odpouští. Hráč smí prohrát jen tím, co právě udělaly jeho ruce. Držená klávesa a páčka jsou krok,
   lektvar, jed, dřív začaté sesílání a ťuknutí na tvora ne.
4. **Provaz je věc jako každá jiná** (`quest_use`): jedno ťuknutí nebo jedno `F`, zbytek udělá postava. Podržení prstu na iPadu věci jen vysvětluje. V boji smí jen provazy. Obyčejná rána tah nepřeruší, krok a zásah plochou ano, protože uhýbat se musí i tak.
5. **Rány ze zdí** jsou obyčejné plochy, které nikdo nesesílá (`GroundMark.loose`, `strikeFrom`): dopadnou samy, tvor při nich chodí a bije dál, ale jinou plochu nezačne. Poctivost se počítá pro všechny najednou.
6. **Počet lektvarů je číslo souboje** (`draughts`). Žádná rána, která ušetří začátečníka, není silnější než dvacet lektvarů. Lektvar navíc zůstane v batohu a hráč se dozví proč. Dosavadní souboje ho nemají a bez slova majitele se nezmění.
7. **Úroveň volajícího** (`level: caller`) má pro každou úroveň vlastní řádek čísel, ne přímku: výstroj z obchodů neroste s úrovní rovnoměrně. Díru v řádcích a řádky, které nesahají ke stropu hry, odmítne `content:check`.
8. **Co ublíží, je vždy dovednost,** i když ji nikdo nesesílá (vlna po hluku, pád lustru): jméno, obraz, zvuk i číslo nad hlavou visí na jejím id.
9. **Na drátě nic nového, jen víc:** nepovinná pole `encounter_state` a `news`, co se právě stalo. Protokol zůstává 11.
10. **Kdo smí zadržet útok, je seznam.** `registerApproachHold` měl jediného držitele a kůry snů by ho přišly o místo. Vedle něj je `registerAttackHold`: útok ani nekráčí, ani nebije, ale nekončí.
11. Stropy se zvedají jednou pro hrad, Podvěží i sny: 16 soubojů v obsahu, 16 naráz z jednoho druhu (tick změřený). Dosavadní souboje zůstávají na osmi.
12. **Kde se počítají lektvary, bojuje se bez cizí pomoci.** Přítel s léčením a štítem by byl další lektvary bez počtu; se skriptem, který jen léčil, vyhrály obě zkoušky i ruce, které ani jednou neuhnuly. Platí to jen pro souboje s `draughts`, dosavadních šest se nemění.

## Důsledky

- Kdo přidá pohyb, který hráč nechtěl (chůze za něčím, proud), podívá se do `hush.ts`, jestli z něj nedělá hluk.
- Kdo přidá vlastní útok nebo dovednost, která se spustí později sama, ptá se `isAttackHeld`.
- V souboji s tichem nesmí žádná dovednost nechat hořet zem: kdo má stát, nesmí mít odkud utíkat.
- Zvednout strop úrovně hry znamená doplnit řádky každého souboje s `level: caller`.
- Jestli je zábava dát ruce pryč nebo vodit nepřítele pod lustr, žádné číslo neřekne. Proto oba souboje spí a čekají na pět pokusů majitele.

## Zamítnuto

- **Nová zpráva pro provaz a pro ticho:** pátý způsob, jak říct „používám věc“, a druhá zpráva o témž souboji.
- **Ticho jako dovednost tvora:** porušila by pravidlo, že tvor sesílá jen ohlášenou plochu nebo to, co jde přerušit.
- **Hlavní trest i odměna podle toho, jak moc se hráč hýbal:** nikdo by nevěděl, kdy už je to moc. Hluk je ano nebo ne.
- **Držet provaz prstem:** na iPadu to gesto znamená „pověz mi o tom“.
- **Silnější rány místo počítání lektvarů:** dvě po sobě by zabily z plného zdraví.
- **Čísla podle vzorce z úrovně:** mezi změřenými úrovněmi klesl strážný na 54 % výher.
