# Lišta akcí na serveru

Kód: `apps/server/src/features/bar/`. Rozhodnutí: [ADR 0032](../adr/0032-hotbar-persistence.md) (uložení, dodatek R2.1),
[0036](../adr/0036-hotbar-items.md) (předměty), [0072](../adr/0072-basic-actions-default-bar.md) (výchozí lišta). Milník: [R2](../milestones/R2.md) §4.
Klient: [client-skills.md](client-skills.md), [client-hud.md](client-hud.md).

## Účel

Lišta patří postavě a drží ji server, simulace o ní neví. Do R2.1 žila v `ZoneRoom.ts`, teď je to funkce hostitele ([host.md](host.md)).

| Soubor                                        | Co v něm je                                                                                                         |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `feature.ts`                                  | zapojení: načtení při vstupu, zpráva `hotbar_set`, háčky                                                            |
| `zone-bar.ts`                                 | `ZoneBar`: lišty postav v zóně, řada zápisů každé postavy, odpovědi, nové dovednosti                                |
| `hotbar.ts`                                   | pravidla bez stavu: `defaultHotbar`, `resolveHotbar` (řádky → lišta), `applyHotbarSet`, `offerSkills`, `offeredOf`  |
| `characters/hotbars.ts`                       | rozhraní úložiště `HotbarRepository` (`load` → `{rows, offered}`, `save(id, lišta, offered)`), token `HOTBAR_STORE` |
| `persistence/hotbars.ts`, `memory-hotbars.ts` | PostgreSQL a paměť, obě proti `test/hotbar-repository-cases.ts`                                                     |

## Pravidla

- **20 pozic = dvě stránky po deseti**, pozice = stránka × 10 + klávesa (`balance.skills.hotbar_slots`, meze `HOTBAR_SLOT_BOUNDS`). Kód musí fungovat pro
  libovolný počet; klient ukazuje vždy jednu stránku ([client-hud.md](client-hud.md#dvě-stránky-r21)).
- Lišta v paměti se mění **až po uložení**. Změny jedné postavy jdou po sobě, každá se ověří proti liště, jaká je, když na ni přijde řada. Odpověď je celá
  `hotbar`, nebo `hotbar_rejected`.
- Vstup postavy čeká na její běžící zápis (háček `idle`), až pak čte řádky. Údržba i vypnutí čekají na všechny (`settle`).
- Selhané čtení = výchozí lišta, nikdy odmítnutý vstup. Je jen pro oko (`unread`): nic se přes uložené řádky nezapíše, dokud se nepřečtou. Zkusí to
  každá změna hráče (nejde-li to, odpověď `unavailable`) a každé automatické ukládání, pak hráč dostane svou lištu.
- `hotbar_set` od okna, které převzalo jiné, nebo před vznikem postavy se zahodí jako každá jiná zpráva.

## Nové dovednosti (R2.1)

Prvních pět dovedností třídy (`FIRST_SKILLS`) leží na výchozí liště vždy. Další přijdou na lištu **samy, každá jednou**:

1. `character.skills_offered` říká, kolik dovedností ze seznamu třídy už uložená lišta dostala. Zapisuje se jen spolu s lištou, ve stejné transakci.
2. Při vstupu a při každé nové úrovni se známé dovednosti za tímto číslem dají na první volné pozice (nejdřív první stránka) a číslo se posune.
   Platí to i pro postavu, která tu úroveň měla dávno.
3. Dovednost, kterou si tam hráč dal sám, se počítá. Kterou sundá, ta se sama nevrátí.
4. Bez volného místa číslo stojí a dovednost počká na další vstup nebo úroveň.
5. Výchozí lišta (bez řádků) se nezapisuje, jen ukazuje, co postava zná. První změna ji uloží a co na ní leželo, se počítá.
6. Když se zápis nepovede, lišta zůstane, jak byla, a zkusí to další pravidelné ukládání.

Seznam `skills` třídy proto musí mít dovednosti za pátou **podle úrovně** a nová patří vždy na konec (hlídá `content:check`).

**Starší server po návratu verze** čte jen svých deset pozic. Jakmile lištu změní, zapíše deset řádků a neznámé dovednosti jako prázdné. Novější server takovou
lištu pozná podle počtu řádků (`offeredOf`) a dovednosti za pátou nabídne ještě jednou.

**Návrat z R2.2 na R2.1 (20261225.2330) se takhle poznat nedá:** R2.1 zná obě stránky a zapíše všech dvacet řádků, jen tři dovednosti 16., 18. a 20. úrovně jako
prázdné, a číslo nechá na jedenácti. Lišta, kterou R2.1 jen četla, o nic nepřijde. Na lištu, kterou tam hráč změnil, se samy nevrátí a musí si je přetáhnout z knihy.
Kdo chce, aby se vrátily samy, spustí **před** novým povýšením při zastaveném serveru `UPDATE character SET skills_offered = 8 WHERE skills_offered > 8;`:
co na liště leží, tam zůstane jednou, a zbytek přijde na volná místa (i ten, kdo dovednost sundal schválně, ji dostane ještě jednou).

## Testy

`hotbar.test.ts` (pravidla, paměť), `zone-bar.test.ts` (nové dovednosti: úrovně 9, 12 a 20 s uloženou, výchozí a plnou lištou, chyby databáze, návrat verze),
`hotbar-repository.db.test.ts` (PostgreSQL), `zone-room-hotbar.test.ts` (skutečná místnost), záznamy `server-hotbar.txt` a `server-new-skills.txt`.
