# ADR 0104: Pomáhá vždy jen jeden, a jen tomu, kdo sám něco dělá

- Stav: přijato (K1 „Toník léčitel“, 29. 12. 2026, na přání majitele)
- Souvisí: [ADR 0100](0100-a-companion-is-nobodys-enemy.md) (společník; tohle rozhodnutí mění jeho větu „neléčí“), [ADR 0090](0090-private-fights.md) (soukromý souboj), [ADR 0089](0089-event-chains.md) (řetěz), [ADR 0099](0099-a-bond-without-a-leader.md) (družina),
  [ADR 0103](0103-a-skin-that-opens.md) (`mayHelp`), modul [companions.md](../modules/companions.md)

## Kontext

ADR 0100 řekl, že druhý způsob pomoci je nový návrh. Majitel si ho vyžádal: Toník má být léčitel. Později přijde pes, který bude umět totéž. Léčení se ale sčítá: měření k návrhu ukázalo, že dvě pomoci naráz udrží odloženého strážce naživu celých deset minut, a že třicetiprocentní záchrana
by na 23. úrovni vyhrála Bouřného tura 32krát ze sta místo dvakrát.

## Rozhodnutí

1. **Toník hází jídlo.** Buchta vrátí 8 % zdraví, nejvýš jednou za 10 s, pod 80 %. Bochník 30 %, nejvýš jednou za minutu, pod 40 %. Čísla jsou v `balance.companions.food`; obsah bez nich je hra jako dřív, do posledního řádku záznamů.
2. **Kdo, čím a kolik, říká jediná čistá funkce** `helpNow` v `@ronnage/shared`. Dostane všechny, kdo by mohli pomoct, a vybere jednoho; čekání a strop mají společné a střídají se. Pes se bude ptát jí, ne vedle ní.
3. **Jen tomu, kdo v posledních 6 s sám udeřil, sesílal nebo použil dovednost,** a jen když proti němu něco živého bojuje. Kdo jen stojí a dostává rány, nedostane nic a padne jako bez něj.
4. **Vedle silného tvora jen půl bochníku (15 %) a žádná buchta.** Silný je i ten, kterého zrovna drží někdo jiný, dokud si s ním přítel vyměňuje rány.
5. **V soukromém souboji, v nájezdu a v řetězu nic.** Ty jsou měřené pro toho, kdo v nich je. Aby to nevypadalo jako chyba, server to příteli řekne (`watches`), Toník k tomu má slova a jeho rámeček píše „Jen kouká, nehází“, i když je umlčený.
6. **Je to `applyHeal` bez zdroje.** Žádná zásluha, prsty, body události ani boj navíc. Kde se počítají lektvary, neprojde (`mayHelp`).
7. **Ostatní ho z toho nepoznají.** Zpráva `companion_food` jde jen příteli a v `combat_events` léčení není. Kdo stojí vedle, vidí jen, že postavě stouplo zdraví, přesně jako po vypitém lektvaru.
8. **Oheň, jed a žár.** Do ohně nehází: dokud pod přítelem hoří zem, čeká, až z něj vyjde. Samotný jed není boj, takže když po něm nic živého nezbylo, nepřijde nic. Žár kůry je jen v soukromém souboji, kde nehází vůbec.

## Důsledky

- Hodina lovu se nezměnila (nejvýš + 2,4 % na jednom lovišti, hranice je + 15 %), ale strážce na 20. úrovni vypije čtyři lektvary za hodinu místo jedenácti. Měření v [companions.md](../modules/companions.md).
- Protokol 11, formát obsahu 13 i databáze zůstávají. `companion_food` a `companion_state.own.watches` jsou navíc.
- S druhým členem družiny ve hře jde domů jako dřív, takže tam léčení není. To má vyřešit až pes.
- Kdo přidá dalšího pomocníka, nepřidává druhé čekání ani druhý strop, jen se zapíše mezi `helpers`.

## Zamítnuto

- **Léčivý účinek (`hot`) nebo dovednost:** má zdroj, takže zásluhu a prsty, a vidí ho každý, kdo se na postavu dívá.
- **`combat_events` s léčením a zdrojem 0:** kolemjdoucí by viděl zelené číslo odnikud a poznal by, že tam někdo je.
- **Počítat jen stisky, ne rány obyčejného útoku:** kdo bojuje jen Útokem, by dostal buchtu jednou na začátku a pak už ne, a vypadalo by to jako chyba. Odložená postava s Útokem stejně nic nevydělá: tvorové se nevracejí pod ruku (nejvýš 8 za hodinu na 20. úrovni, lovec jich má 190).
- **Polévka, která po boji vrací manu:** + 16 až 20 % k hodině lovu strážce, tedy přes hranici. Patří k návrhu dovedností.
