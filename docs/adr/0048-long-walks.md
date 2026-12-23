# ADR 0048: Dlouhé cesty – hrubá trasa a zpřesňování po úsecích (M4.15)

- **Stav:** přijato
- **Datum:** 2026-12-23
- **Mění:** ADR [0008](0008-fair-path-search.md) (hierarchická mřížka tam byla odložená) a ADR
  [0012](0012-partial-paths-client-movement.md) (zkrácená cesta `partial`)
- **Mění ho:** ADR [0061](0061-maps-for-looking.md) (M4.17): kliknutí do minimapy a atlasu už postavu neposílá, dlouhé cesty
  platí pro kliknutí na zem a pro super režim
- **Navazuje na:** ADR [0016](0016-running.md) (přečasování cesty), ADR
  [0038](0038-world-scale-coordinates.md) (velikost světa)
- **Specifikace:** [docs/milestones/M4.15.md](../milestones/M4.15.md) §7

## Kontext

Kliknutí dál než 80 m server odmítal („Cíl je příliš daleko“) a cestu delší než 160 m zkrátil. Ve
světě 1024 × 1024 m to znamenalo klikat pořád dokola, do mapy světa se kliknout nedalo vůbec. Jen
zvednout limity nejde: přesné hledání A\* na mřížce 0,5 m prohledá plochu, která roste se čtvercem
délky, a jeden hráč by na okamžik zastavil celou zónu. Svět navíc poroste na 1024 × 1536 m.

## Rozhodnutí

1. **Hrubý graf zóny.** Při startu zóny se mřížka rozdělí na dlaždice 8 m. Uzel je každá souvislá
   průchozí část dlaždice, hrana spojuje části, které se dotýkají přes hranici dlaždic. Graf je
   přesný v tom, co je dosažitelné; nepřesná je jen délka. Dvě dlaždice spojené jen rohem dostanou
   hranu, když vedou obě cesty kolem rohu: dosažitelnost to nemění, ale šikmá trasa pak nevychází
   jako schodiště o 41 % delší (odhad délky je v mediánu +1,5 %, nejhůř +12 %).
2. **Nejdřív trasa, pak úseky.** Vzdálené kliknutí najde trasu v hrubém grafu a naplánuje jen první
   přesný úsek (aspoň 64 m nebo 7 s chůze). Další úsek se plánuje za chůze, když z toho současného
   zbývá 24 m nebo 2,5 s, a to z bodu 6 m před postavou (při vysoké rychlosti dál, nejméně čtvrtina
   té vzdálenosti). Postava proto nikdy neprochází středem
   dlaždice a na spojích se nezastaví ani nezalomí.
3. **Blízká kliknutí se nemění.** Do 110 m trasy (a 80 m vzdušnou čarou) platí dál jedno přesné
   hledání.
4. **Trasa je součást cesty** (`MovePath.route`). Co cestu nahradí nebo zruší (zastavení, WASD, útok,
   sesílání, smrt, posazení, přesun), zruší i trasu. Žádná zvláštní pravidla.
5. **Boj ukončí trasu, ne krok.** Po zásahu (rozdaném i schytaném) postava dojde rozdělaný úsek
   a další se neplánuje. Hráč dostane oznámení. Kdyby se postava zastavila hned, stála by bezmocně
   pod útokem; kdyby šla dál, došla by do smrti bez hráče.
6. **Férovost zůstává.** Uzly hrubého hledání i úseků se platí ze stejného kreditu postavy a ze stejného
   rozpočtu zóny (ADR 0008). Mobové, přiblížení k boji a ke kořisti dlouhé trasy nepoužívají.
7. **Drát se jen doplňuje** (protokol v10): `path.route` (cíl a zbývající metry), `path.extended`
   (pokračování pod stejným `seq`), zpráva `route_ended`.
8. **Čísla jsou v obsahu:** nepovinná část `balance.movement.route`. Bez ní platí staré chování.

## Naměřeno (skutečná mapa, 300 náhodných dvojic přes celou zónu)

Graf asi 60 ms a 13 211 uzlů, hledání trasy p99 0,8 ms (medián 0,12 ms), jeden úsek p99 0,7 ms, délka proti nejkratší cestě
medián +1 % a nejhůř +10 %, žádná neúspěšná trasa. Sto hráčů na cestách potřebuje asi dva úseky za
tick, tedy méně než dnešní jedno kliknutí na 80 m.

Zátěž 100 botů (`pnpm loadtest -- --far`, vývojový server na notebooku vytíženém i jinou prací): asi
200 dlouhých cest a 1 340 úseků za 100 s, žádné `busy`, žádná přerušená trasa ani zastavení na cestě.
Hledání cest celkem p95 1,2–1,3 ms na tick, celý tick p95 8,2–9,0 ms; stejný běh s krátkými kliky
1,6–1,9 ms a 8,5–8,6 ms.

## Zvažované alternativy

- **Zvednout limity přesného hledání.** Kliknutí přes celou zónu by stálo miliony uzlů a stovky ms.
- **Dlaždice 4 m.** Čtyřikrát víc uzlů, čtyřikrát pomalejší trasa, délka stejná.
- **HPA\* s předpočítanými průchody mezi dlaždicemi.** O něco přesnější délka, ale víc kódu a paměti;
  při odchylce nejvýš 10 % to nestojí za to.
- **Proudové pole pro každý cíl.** Výhodné pro mnoho postav s jedním cílem, tady má každý hráč svůj.
- **Trasu počítat v klientovi.** Klient by posílal výsledek místo záměru; server má zůstat
  autoritativní.

## Důsledky

- `too_far` hráč v praxi neuvidí, `partial` server hráčům už neposílá (pole v protokolu zůstává).
- Paměť serveru +17 MB na zónu 1024 × 1024 m (příslušnost buněk k uzlům).
- Graf se staví z mřížky, takže změna mapy ani větší svět nic dalšího nepotřebují.
- Kdyby přibyly zavíratelné brány, musí se dotčené dlaždice grafu přepočítat; dnes je mřížka neměnná.
