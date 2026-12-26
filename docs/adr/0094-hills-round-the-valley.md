# ADR 0094: Kolem úžlabiny a před Šerým hvozdem stojí vrchy, ne valy podle pravítka

- Stav: přijato (po vydání 20261226.1030, 26. 12. 2026)
- Souvisí: [ADR 0060](0060-walkable-old-land.md), [ADR 0080](0080-hills-instead-of-a-rim.md), [docs/maps.md](../maps.md#vrchy-uvnitř-starého-kraje)

## Kontext

Hráč na mapě uviděl „asi původní okraje, jako hory“ u Zelené úžlabiny a Jeleních pasek. Zbyly tam tři hřebeny z M6.2 (Úžlabinský val, Lipový práh, Jelení
hřbet): rovné pásy široké 16 m s kolmými stěnami, 20 až 40 m skály po celé délce mezi průsmyky. M6.4 (ADR 0080) stejnou zeď mezi starým krajem a pobřežím
nahradil jednotlivými vrchy, uvnitř starého kraje ale zůstala. Atlas ji navíc severně od z 950 stínoval tvrději než pobřeží, takže bila do očí ještě víc.

## Rozhodnutí

1. **Místo tří hřebenů stojí třináct vrchů** (`tools/map-gen/src/rim-hills.ts`) stejného tvaru jako Hraniční vrchy: mírný hřbet, na který se vyjde, a nejvýš jedna skalní
   stěna. Mezi nimi je volná země. Čtyři průsmyky zůstaly na svých cestách i s cedulemi a oblastmi a po obou stranách mají skálu.
2. **Stěna smí stát jen tam, kde byl starý hřeben zavřený** (`OLD_RIDGES`). Všude jinde se vrch sám obrousí na stoupání 0,3. Co bylo průchozí, je tedy průchozí
   dál, uložené postavy se nehnou.
3. **Stěny hledí na stranu s nižší úrovní a stojí před útočnými tvory:** lišky pasek, zmije návrší a vlci hvozdu mají mezi sebou a slabším krajem skálu. Volně se z úžlabiny
   vychází tam, kde za ní žijí jen mírní tvorové (jihovýchodní roh k Vyhlídce, jih k Návrší).
4. **Barvy se prolínají:** prstenec skály kolem úžlabiny (M2) je na východě a na jihu tráva a tráva úžlabiny vybíhá do vřesu v jazycích dlouhých až 40 m (`valleyGrassAt`).
   Stejně se prolíná okraj Šerého hvozdu s pasekami (`woodEdgeAt`), jinak by za vrchy dál vedla rovná hrana lesa po x 587.
5. **Okraj světa má zátoky** (`rimWidth`) a dva zasněžené masivy přišly o rohy (`massifInset`), obojí jen směrem dovnitř skály.
6. **Atlas stínuje celou zónu stejně měkce** jako od M6.4 pobřeží.

## Důsledky

- Změna leží jen v obdélnících `CHANGED_LAND`. `rim-hills.test.ts` porovnává každou jinou buňku a výšku celé zóny s vydáním 20261226.1030; ve starém kraji přibylo asi
  3,5 ha volné země a ubylo ji jen pod několika novými kmeny (2 m od volné země).
- Biomy, spawny, lidé, cesty ani souřadnice se nezměnily. Domovy tvorů se losují jinak, protože přibyla volná země: kde přesně tvor stojí, se mění i na pobřeží.
- Prstenec hor klienta začíná pod zemí, ze které vyrůstá: v tenkém lemu by jinak jeho vnitřní okraj trčel nad terénem.
- Z úžlabiny se dá vyjít i mimo cesty. Úroveň dalšího kraje říkají cedule, názvy oblastí a barva úrovní, stejně jako jinde (ADR 0080).

## Zamítnuto

- **Kolem úžlabiny nechat úplně otevřeno:** nováček z Lipovce by z pastvin došel za 100 m mezi zmije úrovně 6.
- **Sedlo uprostřed východní strany:** ústilo přímo do lovišť lišek (`glades_1`).
- **Vrchy se stěnou kdekoli:** hezčí rozmístění, ale zavřelo by zemi, na které někdo může stát.
- **Přemalovat jen atlas:** ve hře by zůstala kolmá zeď.
