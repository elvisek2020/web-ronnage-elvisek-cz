# ADR 0097: Přezka patří místu, ne kusu

- Stav: přijato (V3 „Sedm přezek“, 27. 12. 2026), v obsahu spí
- Souvisí: [ADR 0021](0021-no-pay-to-win.md) (bez pay-to-win), [ADR 0027](0027-inventory-ledger.md) (inventář a účetní kniha), [ADR 0050](0050-shop-economy.md) (ceny),
  [ADR 0083](0083-chests.md) (ztracená odpověď), [ADR 0092](0092-gear-sets.md) (sady), [V3](../milestones/V3.md), modul [`buckles`](../modules/buckles.md)

## Kontext

Na stropu úrovní nemají zlaťáky co koupit. Vylepšování výbavy to umí spolehlivě, jenže obvykle dvěma způsoby bolí: náhodou (kus se nepovede nebo rozbije) a tím, že
lepší kus zahodí všechno, co do starého kdo dal. Hráči jsou tu tři a hrají pár večerů týdně, takže zmařený večer nikdo nedožene.

## Rozhodnutí

1. **Vylepšuje se přezka, ne kus.** Každé ze sedmi míst na těle má jednu, má tři stupně a patří postavě a místu. Jiný kus, jiná sada i sada z budoucna ji nechají být,
   platí i na místě, kde zrovna nic není.
2. **Jistota, žádná náhoda.** Stupeň má cenu ve zlaťácích a žhavých zrnkách a vždy se povede. Všech 21 stupňů stojí 140 000 zlaťáků a 70 zrnek, stejně na každém místě.
3. **Stupně leží v obrazu inventáře** (`InventorySnapshot.buckles`), pod toutéž revizí `character.inventory_version`. Čtou se, mění a po konfliktu načítají znovu
   **vždy spolu** s penězi a batohem. Zvláštní stav s vlastním načítáním by se mohl s penězi rozejít přesně ve chvíli, kdy se ztratí odpověď databáze.
4. **Jedna transakce, stupeň přesně o jedna.** `InventoryRepository.apply` s důvodem `temper` vezme zlaťáky a zrnka, zapíše knihu a řádek `character_buckle`. Pravidlo
   „přesně další stupeň“ (`temperedBuckles`) rozhoduje v simulaci, v paměti i v databázi. Dvojí stisk ani ztracená odpověď proto nikdy nezaplatí dvakrát a `db_error`
   neznamená, že se nic nestalo: obraz se přečte znovu jako u truhel.
5. **`gearBonusOf` má třetí díl bez výchozí hodnoty** (`buckles: OwnBuckles | undefined`), stejně jako `sets`. Kdo sčítá výbavu, musí říct, čí přezky počítá, nebo že žádné.
6. **Kovář nepotřebuje řádek rozhovoru.** Osoba má příznak `buckles: true` a stačí s ní mluvit. Pátou záložku kreslí klient sám, server ověří jen rozhovor a vzdálenost.
7. **Od úrovně 20 a nikdy bot.** Zlaťáky smí přijít ze společné truhly, přezky na postavu 4. úrovně ale nikdo nedostane.
8. **Spí, dokud nejsou zrnka.** `balance.buckles.enabled: false`: žádná záložka, zpráva ani pole ve stavu a uložené stupně nic nepřidávají. `content:check` probuzení odmítne, když
   zrnko nedává žádný úkol, kořist ani obchod.

## Důsledky

- Všech sedm přezek na třetím stupni přidá asi 6 až 11 % zabitých tvorů za hodinu, zhruba jako sada posledního strážce nad výbavu z obchodu (`buckles.test.ts` v `tools/sim-runner`).
- **Nová sada se porovnává se starou, obě se stejnými přezkami.** Strážce, kámen a ostatní zkoušky mají pásma pro postavy bez přezek a nikdo je kvůli nim nepřitvrdí.
- Protokol 11, formát obsahu 13 i nastavení 8 zůstávají. Migrace `0023` jen přidává: tabulku a širší kontrolu důvodů knihy (`NOT VALID`, stará kniha se nečte znovu).
  Starší server tabulku nezná, přezky tehdy nic nepřidávají a po návratu novějšího jsou zpátky.
- Další stupně (IV a V) jsou jen čísla v obsahu, drát i tabulka unesou devět.
- Kdo přidá další místo, které skládá obraz inventáře (`inventory.reload`, `SpawnPayload.inventory`), předá i `buckles`: chybějící znamená **žádné**.

## Zamítnuto

- **Šance na úspěch (100 → 35 %)**, i s jistotou po čase: při třech hráčích je nezdar jen ztracený večer.
- **Vylepšování kusů:** každý lepší kus by zahodil zlaťáky vložené do starého a nová výbava by se nedala dávat jako odměna.
- **Stupně v řádku postavy** (`character`): psalo by je ukládání polohy s vlastní verzí a peníze by se s nimi mohly rozejít.
- **Nový krok `InventoryOp`:** kniha i součty by musely umět krok, který nic nepřesouvá.
- **Volba `kind: buckles` v každém uzlu rozhovoru** jako u truhel: tam otevření něco načítá, tady není co.
