# ADR 0082: Funkce se připojují k hostiteli, ne do `app.ts` a `ZoneRoom.ts`

- **Stav:** přijato (25. 12. 2026); obě poloviny jsou hotové, ověřené strojem i průchodem hrou v prohlížeči ([M4.20](../milestones/M4.20.md) §7)
- **Datum:** 2026-12-24
- **Navazuje na:** ADR [0002](0002-sim-isolation-and-module-contract.md) (čistá simulace), [0006](0006-zone-presence.md) (místnost zóny),
  [0047](0047-character-window-camera-tilt.md) (okna)
- **Zadání:** [docs/milestones/M4.20.md](../milestones/M4.20.md)

## Kontext

Simulace má moduly s jasnou hranicí, server a klient ne. Každá nová funkce se vepisuje na desítky míst do
`apps/client/src/app.ts` (4 505 řádků) a `apps/server/src/rooms/ZoneRoom.ts` (3 419). Totemy síně slávy, tedy jedno okno a věc
ve světě bez jediné nové zprávy, potřebovaly 39 míst v `app.ts`, protože každé okno zná každé jiné. Dvě větve se v těch souborech
vždy potkají a pořadí volání, na kterém závisí i vyplacení odměn, drží jen komentáře.

## Rozhodnutí

1. **Server i klient dostanou hostitele** (`apps/server/src/rooms/host/`, `apps/client/src/host/`). Hostitel má pevný seznam
   háčků (přihlášení k událostem, stav po `self`, zrušení rozdělaného, konec kroku, okna, `Esc`, použití věci ve světě) a volá je
   ve známém pořadí. **Žádnou funkci nezná jménem.**
2. **Funkce je složka** `apps/<aplikace>/src/features/<id>/`: `feature.ts` ji připojuje, `public.ts` je to jediné, co z ní smí vidět
   ostatní. Seznam všech je v `features/index.ts` a jinde se `feature.ts` neimportuje.
3. **Funkce se domlouvají přes tokeny** (`provide` a `use` typované služby), ne importem tříd. Chybějící vlastník je chyba při startu.
4. **Pořadí určuje `after`, pak id.** Neznámé nebo kruhové `after`, zpráva se dvěma vlastníky nebo bez vlastníka ukončí start.
   Jen `release` smí mít navíc číslo.
5. **`release` vyjmenuje příčiny, na které reaguje** (`drop`, `takeover`, `reconnect`, `linger`, `drain`). Pravidlo „na všechno
   kromě“ by při dvouvteřinovém výpadku sítě zrušilo cestování.
6. **Server nikdy neběží bez některé funkce.** Chyba při jejím vzniku ukončí start a zůstane starý image. Produkce navíc odmítne start
   bez úložiště (`requireStores`). Místnost vzniká až s prvním hráčem, proto se funkce před startem jednou vytvoří nanečisto. Klient chybu
   v provozu ohlásí a poběží bez té funkce, v testech je to chyba.
7. **V místnosti záměrně zůstává:** vstup a jeho kontroly, přítomnost, převzetí, bojové setrvání, ukládání postavy a značky XP,
   projekce, pohyb, boj, dovednosti, lišta, chat, super režim, boti, telemetrie a údržba.
8. **Nový háček vzniká, až ho potřebují dvě funkce.** Jedné stačí token. Výjimka jsou háčky, které při přestavbě převzaly místo, kde místnost nebo
   `app.ts` volaly jedinou oblast (server `messages`, `left`, `closing`; klient `zoneChanged`, `selfChanged`), a háčky vrstvy 3D světa, které čekají na truhly.
9. **Hranice hlídá stroj:** pravidla v `.dependency-cruiser.cjs`, strop řádků `LINE_RATCHET`, který jen klesá, a zlaté seznamy.
10. **Klient: žádné okno a žádný záměr nezná jiný.** Co nový vlastní záměr ukončí, říká jedna tabulka (`INTENT_RULES`), funkce dostane
    jen jeho druh. Okno o sobě řekne, co dělá se svým okolím (ztmaví svět, skryje jmenovky, zakryje chat, posune obraz), a přinese vlastní krok
    `Esc`; hostitel drží jen pravidlo, že dvě velká okna nejsou otevřená naráz.
11. **Klient: zprávu serveru čte ten, komu patří.** Funkce si přinese kontrolu tvaru i obsluhu a `net/connection.ts` se kvůli ní neotevírá. Zprávu, kterou čte
    i jádro, jí jádro předá na místě, kde na pořadí záleží. Co klávesa `F` udělá, je seznam nabídek s pevným pořadím, ne podmínka v `app.ts`.
12. **Klient: co funkce kreslí ve 3D světě, je vrstva** (`WorldLayer`). `render/world-view.ts` se vrstev ptá na místech, kde se ptá vlastních postav, a žádnou nezná
    jménem. Id výběru všech věcí klienta jsou v jediné tabulce (`render/pick-ids.ts`).

Háčky a návod, jak přidat funkci, popisují [docs/modules/host.md](../modules/host.md) (server) a
[docs/modules/client-host.md](../modules/client-host.md) (klient).

## Zvažované možnosti

- **Nechat to a jen soubory rozdělit:** kratší soubory, ale stejný počet míst na funkci. Okna by se dál znala navzájem.
- **Sběrnice událostí i v klientovi a na serveru:** pořadí by bylo ještě méně vidět než dnes, a právě pořadí je tu to nebezpečné.
- **Generovaný seznam funkcí a zpráv:** generátor bez zákazníka. Nová zpráva stojí asi sedm řádků na konci čtyř souborů a ty se
  slučují samy. Vrátí se, až se třetí seznam střetne při slučování.
- **Přestavět i obsah** (texty, čísla a místa jako složky): patří před rozšíření světa, ne sem. Rozhodne se podle čísel příštího vydání.
- **Přestavbu vydat s novými funkcemi:** chyba by měla dvě možné příčiny.

## Důsledky

- Nová funkce má otevřít `app.ts` a `ZoneRoom.ts` **0×**. Měří to `tools/coupling/count.mjs` při každém sloučení a čísla jsou v M4.20 §5.
  Když to nevyjde, nejdřív se doplní háček.
- Pořadí volání je v `apps/server/test/__golden__/hook-order.txt`. Změna řádku je změna chování hry a potřebuje důvod.
- Přibyla nepřímost: háček se hledá v seznamu, ne v jedné metodě. Návrh ji změřil na 0,33 µs na tik.
- Hostitel se může stát druhým `app.ts`. Proto nesmí importovat žádnou funkci a nový háček schvaluje integrátor.
- Protokol, databáze, obsah ani nastavení se nemění; cesta zpět je předchozí image.
