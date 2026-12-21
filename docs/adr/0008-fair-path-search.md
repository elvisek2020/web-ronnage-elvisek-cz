# ADR 0008: Hledání cesty omezené délkou a férový rozpočet (M2)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Upřesňuje:** ADR [0007](0007-map-movement-aoi.md), bod 6

## Kontext

První verze `movement.move_to` (ADR 0007) omezovala A\* pevným počtem expanzí na jedno hledání
(`max_search_nodes: 16000`) a jedním rozpočtem zóny na tick (`search_budget_per_tick: 48000`),
o který se všichni hráči dělili stylem „kdo dřív přijde“. Adversariální revize M2 našla tři
související chyby:

1. **Falešné „nedosažitelné“.** Na mřížce 0,5 m nestačí 16 000 expanzí na kliknutí do 80 m
   s objížďkou do 160 m (např. kolem hradeb). Hledání, které narazilo na limit, se hlásilo jako
   „cesta neexistuje“, přestože na mapě Zelené úžlabiny žádná opravdu nedosažitelná místa nejsou
   (průchozí mřížka je jedna souvislá oblast). Postihlo to asi 9 % náhodných platných kliknutí;
   cesty delší než 160 m dostaly špatný důvod (`unreachable` místo `too_far`).
2. **Hladovění ostatních hráčů.** Neúspěšné hledání stálo celý limit (16 000), takže tři klienti,
   kteří klikají legálním tempem na „drahá“ místa, vyčerpali rozpočet zóny v každém ticku a všem
   ostatním se pohyb odmítal jako `busy`.
3. **DoS.** Totéž šlo udělat úmyslně se třemi levnými účty (registrace je otevřená) a zároveň
   držet tick na hraně rozpočtu CPU.

## Rozhodnutí

1. **A\* je omezené délkou cesty, ne počtem uzlů.** Hledání neotevře uzel, jehož `g + h` (v cenách
   1000/1414 za krok) přesahuje `max_path_length_m × GRID_PATH_SLACK` (1,1). Rezerva 10 % pokrývá
   rozdíl mezi mřížkovou cestou a vyhlazenou cestou (mřížková cesta je nejvýš o ~8,3 % delší
   než úsečka, kterou sleduje; limit délky se kontroluje na vyhlazené cestě). Když se otevřený
   seznam vyprázdní po takovém ořezu, je odpověď prokazatelně `too_far`. Díky konzistentní
   heuristice leží všechny expandované buňky v elipse „vzdálenost(start, buňka) + vzdálenost
   (buňka, cíl) ≤ limit“, takže práce jednoho hledání je shora omezená plochou, kterou cesta
   povolené délky může pokrýt (pro 160 m a 0,5 m asi 98 400 buněk, funkce
   `pathSearchAreaCells`).
2. **`max_search_nodes` je jen pojistka a kapacita kreditu.** `content:check` vyžaduje, aby
   pokrýval celou plochu z bodu 1 (`max_search_nodes ≥ pathSearchAreaCells(max_path_length_m)`),
   proto ho hledání v mezích délky nikdy nedosáhne; kdyby ano, znamená to také `too_far`.
   Hodnota v `balance.yaml`: 100 000.
3. **Nedosažitelnost se pozná v O(1).** `spatial.navRegions(grid)` jednou spočítá souvislé průchozí
   oblasti mřížky (flood fill přes hrany, což je přesně konektivita A\* bez řezání rohů). Cíl
   v jiné oblasti než start je `unreachable` bez jakéhokoli hledání. `unreachable` tak znamená
   jen „cesta opravdu neexistuje“.
4. **Každá postava má vlastní kredit uzlů** (komponenta `movement.search_credit`): kapacita
   `max_search_nodes`, doplňuje se rychlostí `search_credit_per_s` (25 000 uzlů/s) podle
   simulovaného času. Hledání smí expandovat nejvýš tolik uzlů, kolik postavě zbývá; spotřebované
   uzly (i neúspěšného hledání) se odečtou. Když kredit nestačí, dostane `busy` jen tato postava.
   Kdo náklady způsobuje, ten čeká.
5. **Rozpočet zóny na tick je jen pojistka.** Po vyčerpání `search_budget_per_tick` (120 000)
   smí každé další hledání v tom ticku ještě `search_nodes_when_busy` (2 000) uzlů. Krátké kliknutí
   (desítky až stovky uzlů) tedy projde vždy; dlouhé dostane `busy` a může to zkusit o tick později.
6. **Rychlejší A\*:** halda otevřených uzlů je v typovaných polích znovu použitých pro mřížku
   (stejné pořadí rozhodování shod jako dřív, výsledky beze změny). Jedno nejdražší hledání na
   Zelené úžlabině (~30 000–50 000 expanzí) trvá lokálně kolem 5–9 ms.

Protokol se nemění: důvody `too_far`, `unreachable` a `busy` zůstávají, mění se jen jejich
přesný význam (docs/CONTRACTS.md).

## Zvažované alternativy

- **Fronta hledání přes více ticků (time-slicing, round-robin).** Nejférovější, ale vyžaduje
  pozastavitelný A\* se stavem pro každou postavu (paměť O(buněk) na souběžné hledání) a
  asynchronní odpověď na `move_to` (změna serveru, protokolu i klienta). Pro M2 zbytečně velké;
  může přijít s moby (M3), pokud bude AI hledat cesty často.
- **Hrubší / hierarchická mřížka (HPA\*, JPS).** Výrazně méně expanzí, ale složitější kód
  a jiný tvar cest (stávající testy a determinismus by se přepisovaly). Délkový limit + kredit
  řeší správnost i férovost; zrychlení algoritmu zůstává jako možnost, kdyby přibyly větší zóny.
- **Jen zvýšit `max_search_nodes`.** Odstraní falešné `unreachable`, ale bez kreditu na postavu
  by se DoS jen zhoršil (dražší neúspěšné hledání).

## Důsledky

- `unreachable` se na Zelené úžlabině v praxi nevyskytuje; dlouhé objížďky přes 160 m dostanou
  správně `too_far`.
- Útočník s N účty spotřebuje nejvýš N × `search_credit_per_s` uzlů za sekundu (plus jednorázově
  plný kredit každé nové postavy); ostatní hráči nejsou dotčeni, krátké pohyby projdou i při
  vyčerpaném rozpočtu zóny. Nová postava (reconnect) začíná s plným kreditem; to je omezeno
  limity přihlášení a joinů.
- Hráč, který rychle za sebou kliká na vzdálená místa za překážkou, může na chvíli (1–4 s)
  dostávat `busy`, protože jeho kredit spotřebovávají rozběhnutá hledání. Klient kliknutí sám
  omezuje pod 10/s, běžné hraní na to nenarazí.
- Nové hodnoty v `balance.yaml` (`search_credit_per_s`, `search_nodes_when_busy`) a změněná
  sémantika `max_search_nodes` (kontrola v `content:check`).
