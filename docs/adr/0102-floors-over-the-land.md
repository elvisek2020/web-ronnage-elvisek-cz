# ADR 0102: Podlahy nad zemí zná mapa, výšku nezná server

- Stav: přijato (28. 12. 2026, hrad Strážov, [H1](../milestones/H1.md))
- Souvisí: [ADR 0007](0007-map-movement-aoi.md) (mřížka a cesty), [ADR 0039](0039-terrain-height-model.md) (výšky jen pro oko), [ADR 0053](0053-town-building-kit.md) (stavebnice Kotvína),
  [ADR 0081](0081-decks-as-drawn.md) (chodí se po nakreslené mostovce), [ADR 0094](0094-hills-round-the-valley.md) (co se ve starém kraji smělo změnit), [maps.md](../maps.md), [client-castle.md](../modules/client-castle.md)

## Kontext

Majitel chce hrad, kterým se dá projít celý: nádvoří, místnosti, cimbuří dokola i vrchol věže. Hra přitom zná jedinou rovnou mřížku. Výškové pole má vzorky po 4 metrech, takže umí kopec, ale ne schod,
hradbu ani podlahu v patře, a server o výškách neví vůbec nic.

Tři cesty:

1. **Druhá úroveň v simulaci:** postava ví, ve kterém patře je. Mění pohyb, hledání cest, okolí, rány, kořist i drát. Největší práce a riziko pro každou část hry.
2. **Patra jako oddělená místa za obloukem.** Cimbuří by bylo jinde než hrad a nic by z něj nebylo vidět.
3. **Podlahy, o kterých ví jen klient.** Jedno místo na mapě má jednu podlahu. Patra leží vedle sebe, nikdy nad sebou.

## Rozhodnutí

1. **`map.floors`** (nepovinné): seznam obdélníků a ramp s výškou nad mořem, kreslí se do vrstvy `floors` mapy v Tiled. Leží v kompilované mapě, takže generátor, `content:check` i klient čtou totéž. Kde se podlahy
   překrývají, platí nejvyšší. **Podlaha nese celé buňky:** buňka je průchozí, když na podlaze leží její střed, ale stát se dá i v jejím rohu a kdo se opře o zeď, stojí přesně tam. `createFloorField` proto každý obdélník
   natáhne k hranám buněk, které otevřel (rampa pokračuje stejným sklonem). První podoba to nedělala a z věže se propadalo 13 metrů. `content:check` hlídá rohy každé buňky.
2. **Server je ignoruje.** Co je průchozí, říká dál jen mřížka. Z toho plynou tři pravidla každého místa s podlahami:
   - uvnitř nikdo nepřátelský, protože rána, slovo i ruka projdou podlahou;
   - žádný tvor, ani klidný, nežije na dostřel mága (18,5 m) od zvýšené podlahy, jinak se z hradeb střílí zadarmo;
   - co se dá použít nebo oslovit, nesmí mít ve svém dosahu podlahu o víc než 2,5 m výš nebo níž.
3. **V klientovi jsou dvě výšky.** `heightAt` je země s podlahami: nohy, světlo, značky, klik. `landAt` je země bez nich a má ji jen kamera, pro kterou by jinak hradba byla kopec a lepila by se postavě na záda.
4. **Jeden půdorys.** `packages/shared/src/castle.ts` říká, kde jsou podlahy, zdi, příkop i předhradí. Generátor podle něj otevře a zavře buňky, klient na něm staví. Test střílí paprsky mezi buňkami a zdmi: co je
   zavřené, je vidět, a co je otevřené, tím se projde.
5. **Zdi ustupují po kusech**, ne po domech (`castle-cut.ts`): komu hradba nebo věž stojí v pohledu, tomu končí těsně pod jeho nohama. Kotvín má dál svoje pravidlo i svůj počet míst v shaderu.
   Od 29. 12. 2026 platí i tady pravidlo majitele z M4.17: co nesahá výš než 1,5 postavy nad její nohy, neustoupí nikdy ([client-castle.md](../modules/client-castle.md#co-ustoupí)).
6. **Hrad je poslední krok generátoru.** `HeightResult.bare` a `GeneratedMap.bare` drží zemi před ním, takže test hrad zase odebere a dostane otisky předchozího vydání.

## Důsledky

- Druhá brána, branka nebo průchod pod hradbou cestu po cimbuří přeruší. Kdo je chce, vrací se k cestě 1.
- Kopie místa s více patry (sklep, Podvěží) musí být jinde na mapě, ne pod hradem.
- Bod úkolu ani oblast na skále nesmí vést vzdušnou čarou do útesu: oblast má `way_in`, předmět s body v různých výškách `in_order`.
- Kdo kreslí cokoli na zem nebo na postavu, bere `heightAt` a nestará se. Kdo hýbe kamerou, bere `landAt`.
- Protokol, formát obsahu ani databáze se nemění. Mapa bez `floors` je přesně ta dosavadní.

## Zamítnuto

- **Podlahy jako jemnější výškové pole** (po 0,5 m): 64krát víc vzorků, z podlahy by byl zase kopec pro kameru a schod by se rozmazal.
- **Obdélníky jen v kódu klienta** (prototyp): `content:check` by nepoznal most nad příkopem od strmého svahu a obsah by se s kresbou tiše rozešel.
