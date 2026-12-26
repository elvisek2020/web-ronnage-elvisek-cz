# ADR 0084: Výbava je vidět na postavě

- **Stav:** přijato (M6.5)
- **Datum:** 2026-12-25
- **Souvisí:** ADR [0014](0014-asset-pipeline-licensing.md) (assety a licence), [0015](0015-character-appearance.md) (vzhled),
  [0017](0017-environment-look-v2.md) (postavy), [0027](0027-inventory-ledger.md) (inventář), [0056](0056-account-settings.md) (nastavení v účtu),
  [0082](0082-feature-hosts.md) (hostitelé), [0086](0086-voices.md) (licence `LicenseRef-RonnAge-NC`)
- **Zadání:** [M6.5](../milestones/M6.5.md), postup [M6.5-armour](../milestones/M6.5-armour.md), popis [client-armour](../modules/client-armour.md)

## Kontext

Přilba, zbroj, rukavice, kalhoty a boty byly jen čísla: postava nosila pořád oblečení své třídy a ostatní nepoznali, kdo má co na sobě. Majitel schválil
podle obrázků deset rodin zbroje pro každou třídu, nové zbraně, štíty a hole. Všechno má být vidět ve hře, v okně Postava i v lobby, a padesát lidí
v Kotvíně nesmí kreslit pomaleji než dřív.

## Rozhodnutí

1. **Po drátě jdou id předmětů, ne vzhled.** `PlayerState.worn` je text pěti jmen (`guild_helm,guild_armor,,,`, `packages/protocol/src/worn.ts`), poslední pole
   schématu. Server o obrázcích nic neví, kus lze překreslit bez něj. Protokol zůstává 11: starší klient pole ignoruje, starší server ho neposílá.
2. **„Nikdo neřekl“ není „nic nemá“.** Chybějící `worn` = oblečení třídy jako dřív, `''` = prosté oblečení a holá hlava. Postava tak nikdy
   netvrdí něco, co klient neví. Neznámý předmět nebo rodina se kreslí jako prosté oblečení, nikdy jako díra.
3. **Skrytá přilba je přání hráče, ne stav hry.** `interface.hideHead` patří k účtu, klient ho říká po každém `self` a při změně (`set_look`), server ho drží jen
   s entitou a hlavu z `worn` vynechá. Nic se neukládá do databáze a obrana se nemění. Vlastní postava poslechne hned, ostatní po zprávě serveru; po vstupu proto
   mohou přilbu na okamžik zahlédnout.
4. **Seznam postav říká, co postava má na sobě** (`CharacterSummary.gear`): lobby ji tak ukáže a klient stáhne její oblečení ještě před vstupem. Postava, která
   ve světě ještě nebyla, má v seznamu startovní výbavu, kterou při vstupu dostane. Neúspěšné čtení znamená seznam bez `gear`, nikdy chybu.
5. **Tvorba postavy je bez čepice a kápě.** Obě třídy s nimi začínají a zakryly by účes, který si hráč právě vybírá.
6. **Jedna postava = jedna síť se dvěma texturami** (atlas třídy a společný atlas hlav), věci v rukou zvlášť. Volání kreslení jsou nejvýš tři a dva stejně
   oblečení lidé sdílejí geometrii; barvy kůže, vlasů a látky jsou uniformy.
7. **Co kus mění na sousedech, říká jeho soubor** (`extras`: účes, vousy, délka róby). Vlasy pod kápí a pod čepicí jsou hotové sestřihy z pipeline, klient
   jen vybírá soubor. Tabulka směsí neexistuje.
8. **Vlastní skupina načítání `wear`.** Není v prvním vstupu ani ve frontách na pozadí: stahuje se jen to, co má na sobě někdo na obrazovce, a vlastní postava
   před vstupem. Jinak by každý stáhl oblečení všech (7,5 MB, od R2.4 8,1 MB).
9. **Zdroj modelů je čistý JavaScript** v `tools/wardrobe` (`pnpm assets:wardrobe`, jen lokálně). Asi 10 000 řádků modelování se nepřepisuje do TypeScriptu: důkazem
   je, že dá tytéž bajty, jaké majitel schválil, ne typy. Je to vědomá výjimka jako `desktop/`.
10. **Licence `LicenseRef-RonnAge-NC`:** povrchy vznikly z obrázků služby, jejíž tarif dovoluje jen nekomerční užití (ADR 0086).

## Zvažované možnosti

- **Posílat rodinu nebo hotový vzhled:** server by musel znát kreslení a každá změna obrázku by byla změna serveru.
- **`set_look` do databáze:** migrace a zápis kvůli jednomu bitu, který už účet má v nastavení.
- **Kus = síť na kostře:** osm volání na postavu, 600 místo 311 v davu padesáti lidí.
- **Stříhat vlasy za běhu:** krátké vlasy vypadaly pod kápí oholené a dlouhé prorážely látku.
- **Obchod se zkoušením na postavě:** okno obchodu smí být bez vlastního WebGL. Kus z batohu si jde zkusit v okně Postava („Zkoušíš“), nic se při tom neposílá.

## Důsledky

- Nový kus staré rodiny je jen `look` v YAML, nová rodina potřebuje sadu, záznam ve `wardrobe.yaml` a schválení vzhledu.
- `worn` má `default('')` a píše ho jen funkce `worn`; `ZoneRoom.ts` se kvůli ní nemění.
- První vstup se drží pod 5 MB (3,9 MB s výbavou nejdražší třídy). Skutečně stažených bajtů je v Lipovci o 0,7–1,0 MB víc, dokud obyvatelé nosí staré oděvy.
- Barva oblečení z tvorby postavy barví jen košili, kápi a kalhoty prostého oblečení, zbroje mají vlastní barvy.
- Obyvatelé a stráže dál nosí staré oděvy. Převléct je = obsah, ne kód.
