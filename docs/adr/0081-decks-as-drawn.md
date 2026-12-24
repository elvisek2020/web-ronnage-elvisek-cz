# ADR 0081: Po mostě se chodí tam, kde je nakreslený

- Stav: přijato (M6.4, 23. 12. 2026)
- Souvisí: [ADR 0060](0060-walkable-old-land.md), [M6.4 §5](../milestones/M6.4.md)

## Kontext

Most kreslí klient jako rovnou natočenou mostovku se zábradlím, průchozí buňky ale vznikaly jako pás kolem osy cesty. Pás sahal až za zábradlí, zábradlí
nebránilo ničemu a mola Rákosné byla průchozí ještě metr a půl za posledním prknem. Podobně dlažba kolem cestovního kamene znovu otevřela
osm metrů palisády tábora U Hlásky.

## Rozhodnutí

1. **Vzorem je nakreslená mostovka.** Poslední slovo má `settleDecks` podle rekvizit `bridge` a `dock`: uvnitř zábradlí volno, zábradlí zavřené (i nad břehem),
   prkna mimo mostovku jsou zase voda, a kde leží na břehu, půda kolem nich (jinak by před molem stála neviditelná zeď).
   Pás pod zábradlím je tak široký, aby v natočené čáře buněk nezůstala mezera: nad břehem zasahuje nejvýš 26 cm za okraj mostovky.
2. **Co je postavené, žádná pozdější dlažba neotevře** (`Ctx.built`).
3. Hlídá to `decks.test.ts` nad celou zónou: mostovky, vstup na ně z cesty, zábradlí bez mezer, ploty, palisády, zdi i živé ploty.

## Důsledky

- Platí to i pro most v Lipovci: jeho zábradlí je čtvrtá výjimka ze zmrazeného okna úžlabiny (`closeValleyRailings`).
- Volná šířka dřevěného mostu je 5,1 m z nakreslených 6 m. Brody a hatě bez rekvizity kreslí klient z buněk, těch se to netýká.
- Nový most stačí položit jako rekvizitu; kdo změní šířku zábradlí v klientovi, musí změnit `RAILING_INSET_M`.
