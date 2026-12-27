# Truhly (`chest`)

Stav: hotovo (milník [M6.5](../milestones/M6.5.md)), zapnuté. Okno a truhly ve světě popisuje [client-chest.md](client-chest.md), rozhodnutí
[ADR 0083](../adr/0083-chests.md), batoh a účetní knihu [ADR 0027](../adr/0027-inventory-ledger.md).

## Účel

Každá postava má **vlastní truhlu** a všechny postavy jednoho účtu mají jednu **společnou**. Zlaťáky leží jen ve společné.
Věc v truhle je tentýž řádek `item_instance` jako v batohu: při přesunu se jí změní majitel a místo, id zůstává.

## Pravidla, která nesmí nikdo porušit

- **Přesun nic nevyrobí ani nezničí.** `applyChestOps` (`packages/shared/src/chest.ts`) spojí batoh s jednou truhlou, provede kroky
  přes `applyInventoryOps` a porovná součty před a po: každý předmět i zlaťáky musí dát dohromady nulu, jinak `not_zero_sum`. Stejnou funkci
  volá simulace, paměťový i databázový repozitář. Krokem `create` smí vzniknout jen část rozděleného stohu, meč se vždy přesouvá.
- **Pořadí zámků navždy:** řádek `character`, potom **jeden** řádek `item_chest`, nic dalšího. Řádku účtu se transakce truhly nedotkne:
  mazání postavy zamyká účet → postavu, byl by z toho kruh. Dvě postavy účtu se potkají jen na společné truhle, a ta je poslední zámek obou.
- Nikdy z truhly do truhly. Nošené věci (`equip:*`) musí být po přesunu přesně stejné jako před ním, nepomůže ani oklika přes batoh.
- **`db_error` neznamená, že se nic nestalo.** Přesun je v databázi buď celý, nebo vůbec; ztratí-li se odpověď na `commit`, je celý. Pravdu řekne
  až nové čtení (`openChests` počká na zámek postavy). Poslat tentýž vstup znovu je bezpečné, vrátí se `conflict`.
- Důvod `chest_put|chest_take|chest_move` patří k transakci s truhlou a jiná ho mít nesmí (`chestInputError`). Nesmí nést ani nárok na kořist či úkol.

## Databáze (migrace `0018_m6_5_chests`)

| Co                       | Jak                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `item_chest`             | `character_id` **nebo** `account_id` (právě jedno, každé nejvýš jednou), `revision`, `currency` (u vlastní vždy 0) |
| `item_instance.chest_id` | vyplněné je právě jedno z `character_id` a `chest_id`; v truhle jen místa `chest:0` až `chest:99`                  |
| `item_ledger.chest_id`   | strana truhly; prázdné = strana postavy. `character_id` je vždy ten, kdo přesun udělal                             |
| `item_ledger_reason_ck`  | tři nové důvody, `NOT VALID`: rostoucí kniha se kvůli nim znovu nekontroluje                                       |

- Truhly vznikají při prvním otevření, dvěma samostatnými příkazy mimo jinou transakci (`openChests`).
- Smazaná postava si truhlu nechá jako batoh, společná patří účtu. Smazání účtu vezme obojí, kniha zůstane.
- Starší server tabulky snese beze změny, jen k věcem v truhlách nikdo nemůže. Ruční návrat migrace popisuje její hlavička.
- `migrate` má vlastní spojení bez limitu 5 s na příkaz (`persistence/db.ts`), jinak by jeden pomalý příkaz zastavil každý start serveru.
  Migrace je jedna transakce: přerušená v půlce nenechá nic a další start ji udělá znovu. Na běžící zálohu (`pg_dump`) počká.
- **Spojení se vrací do poolu, jen když jeho transakce opravdu skončila** (`transactionsOf` v `persistence/db.ts`, platí pro celý server). `pg` po 5 s
  přestane na odpověď čekat, ale příkaz běží dál. Bez téhle pojistky se vracelo spojení s otevřenou transakcí a cizí `commit` pak zapsal i půlku přesunu.

## Repozitář (`InventoryRepository`, Drizzle i paměť)

| Metoda                    | Co dělá                                                                                                                                                                          |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `openChests(characterId)` | `{bag, own, shared}` jako jeden stav za zámkem postavy, takže počká i na transakci, jejíž odpověď se ztratila; chybějící truhly založí; `null` = postava není                    |
| `apply({…, chest})`       | `chest: {chestId, expectedRevision}`; obě revize +1, i když se jen přerovnává. Cizí truhla `not_found`, jiná revize truhly **`chest_conflict`**, odmítnuté kroky `invalid_state` |
| `equippedOf(ids)`         | nošené předměty víc postav najednou (seznam postav); kdo nic nenosí, v mapě není                                                                                                 |

- Počet míst dává `InventoryRules.chestPlaces` z `balance.chest`. Co leží nad počtem míst (po zmenšení), jde jen vyndat: ani přidat na stoh, ani vyměnit.
- Paměťový repozitář potřebuje pro společnou truhlu `accountOf(characterId)`, jinak je každá postava sama. Pomocníci `chestOf`, `failNext` (platí i pro `openChests`).
- Zápis rozdílu (`writeDifference`) posílá nejvýš čtyři příkazy bez ohledu na počet věcí; platí pro kořist, obchod i úkoly.

## Správci (obsah)

Deset lidí, po jednom v každé oblasti `town`: Hedvika, Johana, Rostislav, Jitka, Matouš, Jarmil, Vít, Salomena, Blažena a Zora. Každý má v osobě
`chest: true` a v dialogu řádek `{ id: chest, kind: chest, text_key: ui.npc.option.chest }` **v každém uzlu**, hned za obchodem (kdo neobchoduje, má ho první). Klient z něj dělá záložku „Úschova“.
`content:check` (`tools/content-build/src/chests.ts`) hlídá příznak, řádek, jeho místo i uzel, ve kterém by chyběl, že v každé osadě někdo truhly má,
a že se do `ledger_burst` vejde i největší přesun. Správce nikdy nechodí po cestách (`walkers.ts`).

| `balance.chest`                | Hodnota | K čemu                                                                                                                                                                         |
| ------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `enabled`                      | `true`  | `false` = nikdo truhly nemá a nic po nich není vidět; co v nich leží, zůstane                                                                                                  |
| `own_slots`, `shared_slots`    | 48 a 48 | počet míst, nejvýš 100                                                                                                                                                         |
| `shared_put_min_level`         | 5       | od kdy se do společné **ukládá**; brát smí každý. Jinak by se vyplatilo zakládat postavy, vyprodat je a smazat                                                                 |
| `ledger_burst`, `ledger_per_s` | 240 a 4 | řádky účetní knihy, které smí účet zapsat najednou a kolik za sekundu přibývá (host má navíc přísnější společný, [guests.md](guests.md)); přerovnání uvnitř truhly nic nestojí |

Že se začínání od nuly nevyplatí, hlídá `tools/sim-runner/src/chest-economy.test.ts`: výbava, lov a úkoly do 5. úrovně musí za hodinu vynést méně než
80 % lovu na 6. úrovni (dnes asi 35 % u strážce a 58 % u mága).

## Simulace (`packages/sim/src/modules/chest`)

Modul bez systému, `dependsOn: ['npc', 'inventory', 'vitals', 'presence', 'progression']`. Komponenta `ChestView {own, shared}` je obraz obou truhel, dokud
je okno otevřené; věci z truhly nikdy nejsou v `Inventory`. Mimo entity si svět pamatuje nejnovější známou revizi každé truhly a rozpočet řádků každého účtu.

1. `npc.chest_opened` → `chest.load_requested` → server přečte → důvěryhodné `chest.loaded` → `chest.opened`. Než čtení dojde, je okno zavřené (`no_session`).
2. `chest.put|take|move|sort` přesun jen naplánuje (`plan.ts`) a vyzkouší přes `applyChestOps`, pak požádá `inventory` o jednu změnu
   (`InventoryMutation.chest {action, before}`). Nic se nezmění před potvrzením.
3. Potvrzení spočítá batoh i truhlu toutéž funkcí a `inventory.committed` nese truhlu po přesunu (`chest`). Modul ji dá **každému, kdo se do ní
   dívá**, a vydá `chest.changed` (`mine: false` = udělala to druhá postava účtu).

**Odmítnutí** má vždy právě jedno `chest.rejected`, i u příkazu, který čekal za automatickým sbíráním, a u transakce, která selhala. Pořadí je v `CHEST_ERRORS`;
nejdřív se hledají věci, pak peníze, pak místo, nakonec rozpočet. Navíc `action: 'open'` s `failed`: truhly se nepovedlo přečíst.

**Skládání.** Bez `to` se plní hromádky téže věci od prvního místa a zbytek jde na první volné; celá hromádka si nechává id, novou instanci má jen část. S `to`
(jen jediná věc): volné místo ji vezme, stejná věc přibere, co se vejde, jiná si s ní vymění místo (jen celé hromádky). Výměna při braní ze společné truhly je zároveň
ukládání, takže pro ni platí úroveň. Dávka se vejde celá, nebo vůbec, `missing` = kolik míst chybí. Srovnat: spojí hromádky, stáhne věci z míst nad počtem,
seřadí zbraně, výstroj, spotřební a suroviny, lepší dřív. Když není co dělat, přijde místo změny celé `chest.opened`.

**Pravda je v databázi, obraz nikdy nejde zpátky v čase:**

- Přečtená truhla nahradí obraz, jen když není starší než nejnovější známá revize; jinak se čte znovu (nejvýš třikrát, pak platí databáze: někdo ji obnovil ze zálohy).
- Potvrzený přesun se použije, jen když je přesně další v pořadí. Chybí-li mezi tím některý nebo už jeho postava odešla, čtou se truhly znovu.
- `chest_conflict` → `changed` a nové čtení truhel, batoh byl správně. `db_error`, `invalid_state` a `not_found` → `failed` a čte se **batoh i truhly**, i když je okno už
  zavřené: odpověď se mohla ztratit, ale přesun platí. Zastaralý batoh (`conflict`) načítá inventář místnosti sám.

## Server (`apps/server/src/features/chest`)

`ZoneChest` čte přes `INVENTORY.runExclusive` (tedy ve frontě transakcí postavy) a **vždy odpoví** `chest.loaded`, při chybě `null`. S `withBag` dá před něj
`inventory.reload`; totéž, když je přečtený batoh novější než ten v simulaci (ztracená odpověď jiné změny), otevření truhel tedy opraví i batoh. Příkazy řadí ještě uvnitř úkolu, aby došly ve stejném pořadí jako transakce. Zprávy hráči odesílá až z `report`, protože modul slyší potvrzení dřív než
inventář: pořadí je vždy `inventory_delta` → `chest_delta` a po ztracené odpovědi `chest_rejected`, `inventory`, `chest_open`.
**Kdo v tomtéž kroku rozhovor ukončil, `chest_open` ani `chest_delta` už nedostane** (`npc_closed` odešlo hned, okno by zůstalo stát nad ničím). Transakci s truhlou posílá `rooms/zone-inventory.ts`.

Metriky: `ronnage_chest_opens_total`, `ronnage_chest_rejected_total{reason}`, `ronnage_chest_items_moved_total{chest,direction}` (kusy; přerovnání nic nepočítá), transakce
v `ronnage_inventory_tx_total{reason="chest_*"}`. Do toku peněz (`ronnage_currency_flow_total`) truhly nepatří. `chest_conflict` se neloguje, není to chyba.

Příliš rychlé zprávy (čtyři `chest_*` sdílejí `INVENTORY_MUTATION_RATE_LIMIT`, `chest_sort` smí jednou za sekundu) dostanou jako všude `error` 4003, ne `chest_rejected`.

## Účetní kniha a `inventory verify`

Přechod mezi stranami = dva řádky se stejným `tx_id`: `−n` s prázdným `chest_id` a `+n` s truhlou (při vyzvednutí opačně). Pořadí uvnitř truhly se jako
v batohu nezapisuje, rozdělení a sloučení ano. **Každý součet za postavu potřebuje `chest_id IS NULL`** (překladač to nepohlídá).

`inventory verify` počítá v jednom snímku databáze, tedy přesně i za provozu: postavy, truhly a transakce truhel (každá musí dát nulu). `inventory show` ukáže
obě truhly, `inventory ledger <postava> --chest own|shared` všechny řádky té truhly i s tím, kdo je zapsal. Účet se vypisuje jen osmi znaky.
Do `inventory economy` ani do metriky toku peněz se truhly nepočítají.

## Testy

- `packages/sim/src/modules/chest/plan.test.ts` a `chest.test.ts`: plány nad skutečným `applyChestOps`, okno, pořadí odmítnutí, dvě postavy účtu, ztracené odpovědi, rozpočet.
- `packages/sim/src/modules/chest/chest-storm.test.ts`: podvodné příkazy, tři postavy a špatná databáze naráz; nic nevznikne, nezmizí ani se nesvlékne.
- `apps/server/test/support-chest-storm.ts`: totéž přes skutečná spojení (nesmysly, výpadky, převzetí, ztracené odpovědi), nad pamětí i PostgreSQL. `Picture` zná jen zprávy a po
  jednom klidném otevření musí ukazovat přesně to, co je uložené.
- `sim:run -- --scenario chest`: 40 postav 20 účtů u deseti správců, i se ztracenými spojeními a odpověďmi; invarianty `chest_nothing_made_or_lost`,
  `chest_ledger_matches`, `chest_view_matches_db` (`tools/sim-runner/src/chest-*.ts`).
- `apps/server/test/zone-room-chest.test.ts` a `zone-room-chest.db.test.ts` (skutečná místnost nad PostgreSQL), `zone-trace-chest.test.ts`: celý záznam místnosti.
- `packages/shared/src/chest.test.ts`: každý krok a náhodné posloupnosti dvou postav nad třemi truhlami.
- `apps/server/test/chest-repository-cases.ts`: společné případy paměti a PostgreSQL.
- `apps/server/test/chest-races.db.test.ts`: truhla vedle všeho ostatního (kořist, obchod, odevzdání úkolu, oblékání, ukládání, mazání postavy, první vstup),
  ztracené odpovědi a migrace 0018 zastavená v půlce nad mnoha řádky. `pool-safety.db.test.ts`: spojení, jehož příkaz nedostal odpověď.
- E2E `chest` (`pnpm e2e -- chest`): dvě postavy jednoho účtu naráz, pravidlo úrovně, část hromádky, závod o jednu věc, odchod uprostřed, `inventory verify`.
- `apps/server/test/chest.db.test.ts` (ve vlastní databázi): souběh, zablokování, spojení ztracené uprostřed zápisu, poškozená data, migrace nad databází z 0017.
