# Oblouky s průchodem v klientovi (`apps/client`, R2.4)

> Dva oblouky na Černé Hlásce: od Ignáce na vrchol a zpátky. Pravidla drží simulace (`travel`, brána z `quests`), zóna je má v `portals`
> (`WorldGuideZone.portals`). Rozhraní: [R2.md](../milestones/R2.md) §24 a §27.3. Pruh a clona jsou z [client-travel.md](client-travel.md).

## Účel

Hráč má na první pohled poznat, jestli oblouk spí, jestli ho zrovna volá, nebo je otevřený napořád. Říká to **tvar a pohyb, ne barva**, stejně na každé kvalitě.

| Podoba    | Kdy                                  | Jak vypadá                                                                    |
| --------- | ------------------------------------ | ----------------------------------------------------------------------------- |
| `asleep`  | úkol portálu není přijatý ani hotový | jen kámen; do 7 m jeden řádek „Oblouk spí“, kliknout nejde                    |
| `calling` | úkol portálu běží                    | jeden svislý paprsek uprostřed, světlo se do něj stahuje, na zemi kruh        |
| `open`    | úkol je hotový, nebo žádný nemá      | plná hladina s kruhy a runami po obvodu; jen tahle podoba má značku na atlasu |

**Člun** (P1, `portal.look: boat`, `PortalNow.boat`): tentýž portál s jiným vzhledem. Jmenovka, `F`, klik i průchod jsou jako u oblouku, světlo, hladina ani noční lampa ne; v mapě místo oblouku leží do 8 m rekvizita `boat`.

## Soubory (`apps/client/src/`)

| Oblast         | Soubor                                                                                                                             |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Podoba, čistá  | `portals/portal-look.ts` – `portalLookOf`, `portalsNow` (deník zavřený = oblouk si nechá, co měl)                                  |
| Zapojení       | `features/portals/feature.ts`, ostatní vidí jen `public.ts` (`PORTALS`: jméno portálu, začátek a konec průchodu)                   |
| Dojít a použít | `input/spot-visit.ts` – `SpotVisit`, společné s ohništěm souboje ([client-encounters.md](client-encounters.md))                    |
| Vrstva světa   | `render/portals/{layer,gate}.ts` – světlo všech oblouků i kruhy na zemi **jedním voláním**, noční světlo, jmenovka, místo pro klik |
| Jmenovka       | `render/spot-plate.ts` – `SpotPlate`, stejná má i oheň události                                                                    |
| Atlas          | `ui/nav/portal-draw.ts`, `nav.setPortals`, řádek legendy „Otevřený oblouk“                                                         |
| Texty          | `content/i18n/cs.summit-ui.yaml` (`ui.portal.*`), klíče `tools/content-build/src/summit-ui-i18n-keys.ts`                           |

## Jak se jím projde

- `F` jen **na dosah** (`useRadiusM` z obsahu); klik, ťuknutí i kulaté „Použít“ odkudkoli: postava dojde a pak odejde `portal_use {portalId, seq}`. Je to vlastní záměr
  (`intents.start('travel', …)`), takže ho zruší každý jiný. V boji jen oznámení `error.travel_in_combat`, nic se neposílá.
- Pořadí klávesy: `KEY_ORDER.portal` 140, tedy až za předmětem úkolu a ohništěm, před člověkem. Dokud je oblouk na dosah, Ignác vedle něj klávesu neukazuje (`addThingAtHand`).
- Průběh ukazuje pruh kamenů se jménem portálu, světlo v oblouku zatím roste a kamera se k němu dívá. Skok kryje stejná clona jako cestu od kamene. Nabíjení kamenů se netýká.
- **První rozhled:** kdo projde obloukem, který ho volal, podívá se nahoře poprvé kolem sebe: kamera na 7 s klesne a ukáže oblouk, ohniště, věž a hory (`FIRST_LOOK`, `rig.playVista`).
  Směr se počítá z oblouku, ze kterého vyšel. Jakýkoli vlastní záměr pohled hned vrátí, podruhé v téže návštěvě nepřijde, s omezeným pohybem nikdy.
- V boji a během vlastního souboje nejsou jmenovky oblouků vidět: v tu chvíli by jen překážely.

## Cíl úkolu za obloukem

Nahoru nikdo nedojde pěšky, proto všechno, co ukazuje cestu, ukazuje **na oblouk**, dokud postava stojí na druhé straně: sledované úkoly, deník, kompas, minimapa i místo na atlasu. Jméno místa je
jméno oblouku („Na vrchol Hlásky“), slova cíle zůstávají. Shora k Ignácovi vede stejně oblouk dolů. Na atlasu se k oblouku stěhuje jen to, co leží nahoře: kdo stojí na vrcholu, vidí místa ostatních
úkolů v kraji tam, kde jsou (`atlasArch`).

Rozhoduje čistý `quests/quest-ways.ts` (`behindArch`, `archToward`), ptá se ho `targetOfTask`, `targetOfGiver` a atlas. „Za obloukem“ = oblast, ve které stojí jeho `arrive` a ve které on sám není
(`hlaska_top`). Kdo přidá další oblouk, potřebuje oblast, která drží přesně celou zem, kam se pěšky nedojde; u vrcholu to hlídá `watch-top.test.ts`.

**Loď je také portál, ale do obou jejích měst se dojde pěšky.** `archToward` proto nejdřív hledá portál přímo mezi oběma stranami (Kotvín a Brodec spojí loď), a když žádný není, zeptá se podruhé bez lodí: z Kotvína i z Brodce vede
cíl na vrcholu k oblouku u Ignáce a shora k nim oblouk dolů.

## Loď (P1)

Portál s `boat` nemá světlo oblouku, má loď u mola. Na atlasu je to znak lodi s `boatTo` (kde se vystupuje). Slova příjezdu a přerušení jsou `ui.portal.boat.*`: `TravelModel` pozná loď podle `zone.portals`
a změna nese `boat: true`. **Klik a ťuknutí platí i na loď samotnou** (`boatBalls`: trup a plachta každé rekvizity `boat` do 8 m), ne jen na jmenovku: ukázat na loď je první, co kdo zkusí, a dřív se z toho stala chůze nebo „Na tohle místo se nedá dojít.“

## Pasti

- Bez `portals` v obsahu nevznikne nic: žádná vrstva, klávesa ani značka. Bez rekvizity `ruin_arch` do 1 m od portálu není kam světlo natočit, hlídá to `content:check`.
- Co server pošle hned po `self`, není novinka: oblouk se neprobouzí se zvukem.
- `sim` rozhoduje, kdo projde. Klient podle deníku jen kreslí, odmítnutí přijde jako `travel_rejected`.

## Testy

`portals/portal-look.test.ts`, `quests/quest-ways.test.ts` (i nad skutečným obsahem), `features/portals/feature.test.ts`, `input/spot-visit.test.ts`, `render/portals/layer.test.ts` (jedno volání, co kdy nejde kliknout, světla po sobě uklidí), `ui/travel/travel-model.test.ts`,
celá cesta v záznamu `client-summit`. Pohledem: `portal=` v [režimu fotografie](client-photo-mode.md).
