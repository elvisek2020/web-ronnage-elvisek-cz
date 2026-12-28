# ADR 0051: Úkoly – dostupnost se počítá, dokončení je transakce (M6.1)

- **Stav:** přijato
- **Datum:** 2026-12-23
- **Navazuje na:** ADR [0002](0002-sim-isolation-and-module-contract.md) (moduly simulace),
  [0027](0027-inventory-ledger.md) (inventář a ledger), [0033](0033-events-lite.md) (odměna právě jednou),
  [0040](0040-waystones-discovery.md) (objevy), [0049](0049-npcs-dialogue.md) (rozhovor),
  [0050](0050-shop-economy.md) (`runExclusive`)
- **Specifikace:** [docs/milestones/M6.1.md](../milestones/M6.1.md), modul simulace:
  [docs/modules/quests.md](../modules/quests.md)

## Kontext

M6.1 přidává 64 úkolů a 25 denních zakázek. Úkol dává naráz předměty, zlaťáky a zkušenosti, ale ty se
ukládají na dvou místech: předměty a peníze zapisuje transakce inventáře, úroveň a XP ukládá postava
(odchod, automatické ukládání). Mezi oběma zápisy může spadnout server, hráč může zavřít stránku a za
200 ms být zpátky nebo postavu převezme druhé okno. Odměna se přitom nesmí ztratit ani zdvojit.
Zároveň musí být na všech místech (značka nad hlavou, mapa, okno, rozhovor) vidět totéž, co dovolí server.

## Rozhodnutí

1. **Dostupnost je jedna čistá funkce** v `@ronnage/shared` (`quests.ts`). Simulace podle ní rozhoduje,
   klient podle ní kreslí značky, mapu i nabídku. Server posílá jen deník postavy, nikdy značky.
   Zprávu, na kterou klient neměl nárok, server odmítne stejnou funkcí.
2. **Rozdělaný úkol drží simulace, dokončení databáze.** Přijetí, postup a zahození rozhodne modul
   `quests` hned a místnost je dopíše. Odevzdání je jedna transakce InventoryService: vezme věci,
   dá odměnu, zapíše ledger, vloží řádek do `character_quest_done` a smaže řádek z `character_quest`.
3. **Právě jednou zaručuje primární klíč** `(postava, úkol, období)`. Úkol má období prázdné, zakázka
   den, kdy byla přijata. Druhý pokus dostane `already_claimed` a nezapíše nic; místnost pak deník
   načte znovu (`quests.resync`). Žádný příkaz ani nástroj hotový úkol znovu neotevře.
4. **XP cestují se značkou.** Řádek hotového úkolu začíná s `xp_applied = false`. Kdekoli místnost drží
   úroveň, XP a SP, drží k nim i množinu úkolů, jejichž XP už v těch číslech jsou (`QuestXpMarks`):
   u živé postavy, v uloženém snímku i v `RecentLeave`. Uložení postavy zapíše úroveň a otočí značky
   v jedné transakci. Když uložení selže, neotočí se nic; když se zahodí čísla, zahodí se i značky.
   Každé načtení deníku doplatí `nezaplacené řádky − značky`.
5. **Kdo se vrátí hned, čte znovu.** Řádky načtené při vstupu (`onAuth`) platí jen pro postavu bez
   `RecentLeave`, jejíž deník se od toho čtení nezapisoval (`QuestWrites.writtenSince`). Jinak deník začne zavřený a načte se v řadě postavy (`runExclusive`), tedy za každou
   transakcí a zápisem, který po sobě stará postava nechala. Stejnou cestu má `quests.resync` i načtení,
   které se nepovedlo. Pro hráče jsou úkoly po obnovení stránky pár milisekund zavřené.
6. **Dva druhy zápisů postupu.** Přijetí, změna kroku, zahození a odchod jdou v řadě postavy, takže
   dorazí dřív než pozdější odevzdání. Samotná počítadla se slučují, zapisují nejvýš po 5 s mimo řadu
   a jen když je volná, takže pomalý zápis nezdrží sebrání ani nákup. Zápisy jedné postavy se
   nepřekrývají a `UPDATE` nikdy nevytvoří řádek, takže opožděné počítadlo hotový úkol neoživí. Nepovedený
   zápis zůstane v paměti a zkusí ho další automatické uložení, při údržbě a vypnutí ještě jednou konec čekání.
7. **Den zakázek zná jen server.** Mění se ve 4:00 Europe/Prague (`questDay`, `Intl`), simulace dostane
   `quests.day_changed`. Nabídku dne počítá hash ze dne, tabule a zakázky, pro všechny stejnou a bez
   uloženého stavu.
8. **Zásluha za zabití bez skupiny:** kdo dal aspoň 10 % poškození nebo poslední ránu a je do 60 m, i mrtvý.
   Zdrojem je událost `loot.kill_shares`; `loot` ani `npc` o úkolech nevědí. Modul nepoužívá náhodu.
9. **Obsah jen v YAML.** Kapitola, sezóna nebo kraj je další soubor v `content/quests/`. Část bundlu je
   nepovinná: bez ní server běží a na každou zprávu odpoví `unavailable`.

## Co se stane, když…

Každý řádek má test místnosti (`zone-room-quests-once.test.ts`), první a třetí i nad PostgreSQL
(`quest-repository.db.test.ts`).

| Situace                                             | Výsledek                                                                                                          |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| server spadne mezi transakcí a uložením postavy     | v DB je odměna a nezaplacený řádek, úroveň bez XP → XP se doplatí při dalším vstupu                               |
| hráč se vrátí dřív, než se uloží odchod             | úroveň z `RecentLeave`, úkol je mezi značkami → nic se neplatí podruhé                                            |
| transakce doběhne, až když je postava pryč a zpátky | načtení čeká v řadě za transakcí, najde nezaplacený řádek → XP jednou                                             |
| odchod ještě zapisuje postup, nový vstup už četl    | řádky ze vstupu se nepoužijí, čte se až za zápisem → žádné počítadlo se nevrátí                                   |
| zápis postupu při odchodu selže                     | zkusí ho automatické uložení nebo vypnutí; stihne-li to mezi `onAuth` a vstupem, deník se čte znovu               |
| odchod se neuloží, protože DB neodpovídá            | ukládá se dál, dokud neodpoví; do té doby drží `RecentLeave` úroveň i značky pro návrat → XP jednou               |
| server skončí dřív, než se odchod uložil            | úroveň z DB a nezaplacený řádek → XP jednou                                                                       |
| úroveň 20                                           | XP propadnou jako u zabití, řádek se přesto označí                                                                |
| dvojí kliknutí, dvě okna, převzetí při odevzdání    | jedno rozpracované odevzdání na postavu, druhé je `busy`; převzetí deník nemění                                   |
| DB potvrdí, ale odpověď se ztratí                   | hráč dostane `failed`, deník i batoh se hned načtou znovu: úkol je hotový a XP se doplatí bez dalšího kliknutí    |
| spadne spojení s DB uprostřed transakce             | totéž, ale úkol v načteném deníku dál běží a další pokus zaplatí jednou; server běží dál                          |
| DB deník nepřečte                                   | postava vstoupí, deník je zavřený (`unavailable`), nic se nezapisuje; další pokus při každém automatickém uložení |

## Důsledky

- **Každé nové uložení postavy musí jít přes `ZoneRoom.save`** a brát snímek s `questXpOf`. Kdo by
  uložil úroveň bez značek, způsobí dvojí XP po restartu.
- `CharacterRepository.saveState`, `InventoryRepository.apply` a `QuestRepository.saveActive` zamykají
  nejdřív řádek `character`. Kdo přidá dalšího zapisovatele, musí zachovat totéž pořadí.
- Paměťové repozitáře postav, inventáře a úkolů musí v testech sdílet jeden `MemoryQuestStore`.
- Údržba a vypnutí čekají na zápisy úkolů dřív než na uložení postav, ve stejném limitu.
- Místnost do řádku `quest_log` posílá nejvýš 512 hotových úkolů. Víc než 200 úkolů obsah nedovolí.
- CLI `quests` je jiný proces než server. „Ve hře“ pozná podle uložení novějšího než poslední odchod,
  nejvýš 5 minut starého. První minutu po vstupu to nevidí; zahozený řádek pak nevadí: postava hraje
  dál se svým deníkem a po odchodu úkol nemá.
- Zaplacené zakázky se po `QUEST_DAILY_RETENTION_DAYS` (30) mažou, hotové úkoly nikdy. Nezaplacený řádek
  se nesmaže bez ohledu na stáří.
- Návrat na starší server: obě tabulky ignoruje, odměny zůstávají v ledgeru. Rozdělané úkoly po
  opětovném nasazení pokračují.
- Texty všech úkolů zůstávají v hlavním katalogu klienta (asi 16 kB gzip navíc). Vlastní načítání by
  přineslo další stav „texty ještě nejsou“ a první vstup je hluboko pod rozpočtem.

## Zvažované alternativy

- **XP v transakci inventáře:** úroveň by měla dva zapisovatele. Simulace drží úroveň v paměti a při
  dalším uložení by zapsanou hodnotu přepsala.
- **Uložit postavu před odevzdáním a po něm:** okno mezi zápisy se jen posune a každé odevzdání čeká na
  dvě uložení navíc.
- **Deník v paměti místnosti i po odchodu:** druhý zdroj pravdy vedle DB, který by se musel slučovat
  s řádky ze vstupu. Čtení v řadě za zápisy je jednodušší a stojí pár milisekund.
- **Značky a stavy počítané serverem:** znamenaly by posílat stav devatenácti lidí každému hráči při každé
  změně úrovně, batohu a dne. Klient má všechna data i tutéž funkci.
- **Úkolové předměty v batohu:** daly by se ztratit, prodat a překážely by. Místo nich počítá postup
  použitý předmět ve světě.
