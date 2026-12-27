# Nálezy a police v Brodci v klientovi (`apps/client`, P1)

> Odliv nechá každé postavě jednu věc denně, vždy tu další, kterou ještě nemá. Pravidla drží simulace (`discovery/finds.ts`, práce přes `quests`), uložení server
> ([discovery.md](discovery.md)). Rozhodnutí a rozhraní: [T1](../milestones/T1.md) §4.2 a §7.3, [ADR 0095](../adr/0095-the-sea-has-a-clock.md).

## Účel

Na písku vedle řetězu leží něco, co patří jen této postavě. Vyhrabe se jako předmět úkolu, karta řekne, co to je, a od té chvíle to stojí na polici v Brodci. Bez boje, bez XP, od 1. úrovně. Kamarádi najdou
své věci na **stejném místě dne**, takže tam jdou spolu, ale každý vidí jen tu svou. Nikdo o žádnou nepřijde: kdo den vynechá, dostane ji příště.

## Soubory (`apps/client/src/`)

| Oblast      | Soubor                                                                                                                                                                 |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Zapojení    | `features/finds/feature.ts`: zprávy `finds` a `find_found`, `F`, klik, ťuknutí, cesta k věci, police; nic neposkytuje, proto nemá `public.ts`                          |
| Pravidla    | `features/finds/model.ts`: co leží na písku (`openFind`), řádek okna, odkud mapy vedou (`LEADS_M`)                                                                     |
| Karta       | `features/finds/card.ts`: „Moře ti něco nechalo“, 7 s v místě velkých okamžiků; čeká na věnec úkolu (`QUEST_GUIDE.afterMoment`) a okamžiku, který přijde, ustoupí      |
| Okno police | `features/finds/shelf-window.ts`: šestnáct přihrádek, pod nimi slova vybrané; prázdná neřekne, co v ní bude                                                            |
| Kresby      | `features/finds/drawings.ts`: šestnáct vlastních vektorů pro kartu a okno, `finds.css`                                                                                 |
| 3D          | `render/finds/{layer,shapes}.ts`: věc v písku, police a všechno na ní z vlastního kódu (`PropSink`), žádný soubor; police je jedna síť, celá věc na písku dvě a světlo |
| Mapy        | `nav.setFind` a `ui/nav/find-draw.ts` (mušle): atlas vždy, kompas a minimapa jen do 520 m od nálezu, tedy i ze západního mola Kotvína                                  |
| Texty       | `content/i18n/cs.finds.yaml` (`ui.finds.*`, klíče `finds-i18n-keys.ts`), věci `find.<id>.name` a `.desc` v `cs.tide.yaml` (hlídá `content:check`: jméno 40, věta 180)  |

## Jak se chová

- **Věc:** jmenovka „Něco tu leží“ do 12 m. `F` z dosahu jmenovky, klik i ťuknutí odkudkoli: postava dojde a pošle `quest_use {objectId: 'tide_find'}`. Dosah a délku práce mají předměty úkolů
  (`quests.rules.use_radius_m`, `use_s`). Pořadí `F` je `KEY_ORDER.object` a `in_sight`; dokud se hrabe, další stisk nedělá nic. V boji a po smrti ne.
- **Že se hrabe,** říká `QUEST_CASTING.objectAt` (zprávu `quest_use_state` čte jiná funkce); jméno práce do pruhu dá `QUEST_CASTING.name`.
- **Která věc to je,** neříká server, ale obsah: první z `zone.tide.finds.ids`, kterou postava nemá. Místo je `finds.place`.
- **Zmizí hned, karta přijde s uložením.** `find_found` chodí až po zápisu do databáze. Když zápis selže, přijde nejdřív `finds` bez místa (věc zmizí a stojí na polici) a karta až s opakováním.
- **Police** se otevírá pravidly totemu síně slávy (`TotemVisit`): `F` do 5 m, klik dojde, za 6 m a po ráně se zavře. Je to velké okno, takže se s ostatními vylučuje. Šipky a tabulátor chodí po přihrádkách.
- Pod prsty nic zvláštního: nejmenší místo na ťuknutí je celá přihrádka (84 px vysoká), karta ťuknutí nebere, žádný text nejmenuje klávesu.

## Pasti

- Bez `finds` v obsahu mají obě zprávy posluchače, který nic nedělá, a nevznikne ani vrstva, ani značka.
- Police se plní od prostředního prkna, pak spodní a horní nakonec: horní z běžné kamery z velké části kryje stříška a hned první nález má být vidět.
- Polici zavírá mapa (`TIDE_SHELF` v map-gen: 2,6 × 0,7 m, čelem na jih). Kdo změní `SHELF` v `shapes.ts`, mění i ji. Věc na písku nic nezavírá.
- Nová věc v obsahu potřebuje tvar (`FIND_SHAPES`), kresbu (`FIND_DRAWINGS`) a dva texty. Bez nich je to bedna, nikdy díra, ale testy to neprojde.
- Id věci se po vydání nemění (je v databázi) a nikdy nesmí být id oblasti ani kamene.

## Testy

`features/finds/{feature,drawings}.test.ts`, `render/finds/layer.test.ts` (tvary proti skutečnému obsahu, velikost, trojúhelníky, úklid), záznam `client-finds`; pravidla `quests/finds.test.ts` (sim) a `zone-room-finds.test.ts` (server).
