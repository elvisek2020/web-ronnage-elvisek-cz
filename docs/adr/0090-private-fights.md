# ADR 0090: Souboj, který patří jedné postavě

- Stav: přijato (R2.4, 26. 12. 2026)
- Souvisí: [ADR 0088](0088-marks-on-the-ground.md) (plochy na zemi), [ADR 0051](0051-quests.md) (úkoly), [ADR 0082](0082-feature-hosts.md),
  [R2 §24–§25](../milestones/R2.md), modul [`encounters`](../modules/encounters.md)

## Kontext

Hlavní příběh končí soubojem na vrcholu Černé Hlásky. Příběh musí jít dohrát o samotě a nesmí čekat na druhé. Vrchol je ale jedno místo ve sdíleném světě a kopie zón
(instance) nemáme.

## Rozhodnutí

1. **Strážce je soukromý.** Komponenta `presence.private {characterIds}` na tvorovi, jeho plochách a hořící zemi. Všichni stojí na témže místě a každý má svého.
2. **Jedna otázka pro všechny:** `mayMeet(world, a, b)` v modulu `aoi`. Ptá se jí obraz, rány, plochy i každé hledání podle vzdálenosti. Bez `private` je vždy ano.
3. **Podle postavy, ne podle entity:** kdo se vrátí, má novou entitu. Seznam může mít víc jmen, až přijdou skupiny.
4. **Pro cizího ten tvor není** (`not_found`), ne „nejde na něj útočit“.
5. **Kdo je kolem, vidí jen záři** kolem bojujícího (`encounter_fighters`). Léčit a chránit ho může.
6. **Tvora vede obsah, ne `ai`:** fáze a tahy v YAML, bez mozku. `ai` se tak neučí výjimku a souboj je každému stejný.
7. **Smí ho zavolat jen ten, kdo na něj má otevřený cíl** (`encounter`), nejvýš osm naráz. Prohra nic nestojí.
8. **Nic se neukládá.** Odchod, údržba a dlouhý výpadek souboj zruší, úkol zůstane, kde byl.

## Důsledky

- Kdo přidá hledání podle vzdálenosti nebo zprávu o tvorovi, musí se `mayMeet` zeptat také. Hlídá to `private.test.ts` se dvěma skutečnými klienty.
- Po konci zůstává tvor ve světě ještě jeden tick, jinak by `combat_events` téhož kroku prozradily ránu od někoho, kdo už není.
- Stojí to tam málo: soukromé entity `aoi` třídí zvlášť, ostatní dvojice se na nic neptají. Osm soubojů vedle 300 chodců: p99 ticku
  +6 až +8 % podle fáze proti osmi lidem, kteří tam jen stojí. Kdo prochází něco pro každou postavu, ať soukromé věci oddělí předem (`patchesByCharacter`), ptát se na každou dvojici zvedlo p99 o polovinu.
- Kdo stojí vedle, dívá se na někoho, kdo bojuje s prázdnem. Je to cena, a k ohni, který každému ukazuje jeho vlastní, patří.

## Zamítnuto

- **Jeden strážce pro všechny:** fronta první večer a cizí ruce na jeho zdraví.
- **Zavřené dveře:** někdo by je mohl držet.
- **Kopie zóny:** patří k přechodům mezi zónami, tady by byla větší než celé vydání.
- **Zvláštní zprávy pro souboj:** rány, plochy a stav už existují, stačí je poslat jen tomu, komu patří.
