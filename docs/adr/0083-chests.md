# ADR 0083: Truhla postavy a společná truhla účtu

- **Stav:** přijato (M6.5)
- **Datum:** 2026-12-25
- **Navazuje na:** ADR [0027](0027-inventory-ledger.md) (inventář a ledger), [0042](0042-character-deletion.md) (mazání postav), [0050](0050-shop-economy.md)
  (ekonomika obchodu), [0021](0021-no-pay-to-win.md) (bez pay-to-win), [0082](0082-feature-hosts.md) (hostitelé funkcí)
- **Podrobnosti:** [chest.md](../modules/chest.md) (jádro, databáze, simulace, server), [client-chest.md](../modules/client-chest.md) (okno a svět)

## Kontext

Batoh má 40 míst a věci dosud nemohly přejít z jedné postavy na druhou. Kdo si založí druhou postavu, začíná s prázdnýma rukama, i když první má výbavu,
kterou už neunosí. ADR 0050 zároveň varuje: jakmile jdou věci mezi postavami, vyplatí se zakládat postavy, vyprodat startovní výbavu a smazat je.

## Rozhodnutí

1. **Dvě truhly u správce v každé osadě:** vlastní (jedna postava) a společná (všechny postavy účtu), každá 48 míst. Zlaťáky leží jen ve společné,
   vlastní by pro ně neměla využití.
2. **Věc v truhle je tentýž řádek `item_instance`.** Patří buď postavě, nebo truhle, nikdy oběma (kontrola v databázi). Při přesunu si nechá id, později i vylepšení.
3. **Přesun nic nevyrobí ani nezničí a hlídá to stroj.** Jedna čistá funkce (`applyChestOps`) spojí batoh s jednou truhlou, provede kroky a odmítne vše, co nedá nulu
   pro každý předmět i pro peníze. Volá ji simulace i oba repozitáře, `inventory verify` součty počítá znovu.
4. **Jeden přesun = jedna transakce mezi batohem a jednou truhlou**, nejvýš 40 řádků, celý, nebo vůbec. Nikdy z truhly do truhly. Zámky vždy postava → jedna truhla;
   řádku účtu se transakce nedotkne, protože mazání postavy zamyká účet jako první.
5. **Do společné truhly se ukládá od 5. úrovně** (`balance.chest.shared_put_min_level`), brát jde hned. Úroveň bere zakládání postav smysl: výbava, lov a úkoly
   prvních čtyř úrovní vynesou za hodinu méně než poctivý lov. Hlídá to test v `tools/sim-runner`. Startovní výbava se kvůli tomu neváže na postavu: vazba by potřebovala příznak
   u každé věci a peníze by stejně nepokryla.
6. **Rozhoduje server, klient nic nepředvídá.** Obraz se mění až po `chest_delta`. Co hráč nakliká, zatímco se čeká, počká v řadě a odejde jako jedna dávka: limit změn batohu
   (2 za sekundu) platí i pro truhly.
7. **Účetní kniha má u truhel vlastní rozpočet** (240 řádků naráz, 4 za sekundu na účet). Obchod omezuje zboží, přesouvání tam a zpět neomezuje nic a kniha se nemaže.
8. **Okno je host rozhovoru** (`NpcViewPart`), ne samostatné velké okno. Samostatné by při otevření rozhovor zavřelo, a tím i truhly na serveru.
9. **Truhla ve světě je vlastní vrstva klienta.** Server zná jen člověka: klik na truhlu dojde ke správci a otevře ji rovnou, bez pozdravu. `F` patří vždy člověku,
   truhla stojí tak blízko, že by ho jinak navždy zakryla.
10. **Boti truhly nemají** a místa se nikdy neprodávají za skutečné peníze.
11. **Jeden vypínač:** `balance.chest.enabled: false` skryje truhly, řádek v rozhovoru i značky. Co v nich leží, zůstane a zapnutím se vrátí.

## Zvažované alternativy

- **Vlastní tabulka věcí v truhle.** Věc by při přesunu zanikla a vznikla jinde, id by se měnilo a „nic se neztratí“ by nešlo zkontrolovat jedním součtem.
- **Kurýr nebo pošta mezi postavami.** Druhý způsob, jak totéž udělat, s čekajícím stavem uprostřed. Společná truhla ho nepotřebuje.
- **Truhla kdekoli, z okna Postava.** Osady by přišly o důvod se vracet a boj by měl bezedný batoh.
- **Rozšiřování za zlaťáky.** Zatím ne. Nic v návrhu ho neblokuje (sloupec s počtem polic a jeden důvod v knize).

## Důsledky

- Migrace `0018_m6_5_chests` jen přidává. Starší server s ní běží dál, truhly nevidí a nic v nich neztratí; ruční návrat popisuje hlavička SQL.
- Každý dotaz, který sčítá účetní knihu za postavu, musí mít `chest_id IS NULL`. Překladač to nepohlídá.
- Smazaná postava bere svou truhlu s sebou, společná zůstává. Říká to otázka před smazáním.
- Kdo přidá obchod mezi hráči, musí znovu projít startovní výbavu, výkupní ceny i pravidlo 5. úrovně: teď platí jen uvnitř jednoho účtu.
