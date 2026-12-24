# ADR 0080: Mezi starým krajem a pobřežím stojí vrchy, ne zeď

- Stav: přijato (M6.4, 23. 12. 2026)
- Souvisí: [ADR 0052](0052-zone-grows-south.md), [ADR 0060](0060-walkable-old-land.md), [M6.4 §3](../milestones/M6.4.md)

## Kontext

Zóna vyrostla na jih (ADR 0052) za lemem, který byl do té doby koncem světa. Lem zůstal: rovný hřeben 61–84 m vysoký přes celou šířku, neprůchozí od
z 994, z 1 024 m otevřených 28 m. Na atlasu to vypadalo jako dva slepené listy a vedle Kotvína byl prázdný papír. Podmínka „starý kraj je zmrazený
a pobřeží smí měnit jen koridor soutěsky“ navíc jiné řešení nedovolila.

## Rozhodnutí

1. **Jižní lem se nestaví.** Místo něj stojí Hraniční vrchy: jednotlivé kopce, každý s mírným
   hřbetem, na který se dá vyjít, a nejvýš jednou skalní stěnou obrácenou pokaždé jinam; mezi nimi tři cesty a široká sedla. Zavírá se jen stěna.
2. **Vrchy počítá jedna funkce** (`borderHillAdd`) pro obě půlky generátoru a starý kraj pokračuje i pod pobřežím (`regionBase`), kde teprve postupně
   ustoupí. Šev na z 1024 tak nemá z čeho vzniknout.
3. **Starý kraj se smí změnit, kde to spojení potřebuje**, a jen tam: jižně od z 924, v zářezu cest (40 m) a v místech jmenovaných v testu. Průsmyky jsou
   obyčejné cesty starého kraje. Malíř pobřeží naopak severně od z 1024 nezmění ani buňku,
   jen zavře kapsu, která přes tu čáru přesahuje a nevede do ní cesta z žádné strany.
4. **Kraje do sebe zapadají v jazycích** (`join-land.ts`): olšiny, tráva mohyl a popel sbíhají po hřbetech vrchů až k z 1125, slaná louka a tráva
   stoupají průsmyky k z 945 a mezi nimi leží ostrůvky sousedního kraje. Skupin tvorů se hranice vyhýbá. Nic v ní nesleduje z 1024.

## Důsledky

- `NORTH_SHA256` se mění při každé úpravě vrchů, cest a mostovek; `join.test.ts` hlídá, že se nic nezměnilo jinde, srovnáním s vydáním 20261223.2200.
- Z čáry z 1024 je otevřených asi 800 m (dřív 28). Asi 0,4 ha dřív volné země je teď skála, volná země je odtud nejvýš 10 m. Postava, která se na takovém místě
  uložila, vstoupí u bodu oživení v Lipovci (dosavadní pravidlo `presence` pro místa zavřená změnou mapy).
- Do krajů vyšších úrovní se dá dojít i mimo cestu. Varují cedule, názvy oblastí a barva úrovní, ne zeď.

## Zamítnuto

- **Hranice krajů jako zvlněná čára** (první podoba, z 1032–1072): zeď zmizela, ale tři dvojice barev se dál střídaly v jedné výšce a na atlasu byl okraj vidět na první pohled.
- **Kopce strmé ze všech stran** (první podoba): shora řetěz tmavých klobás, z blízka zase zeď.
- **Lem jen rozvlnit a prorazit víc průsmyků:** hřeben by zůstal souvislý a z výšky pořád rovný pás.
- **Počítat celý svět jedním postupem najednou:** starý kraj by se změnil všude a nebylo by s čím ho srovnat.
