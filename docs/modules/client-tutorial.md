# Průvodce prvními kroky (`apps/client/src/ui/tutorial`, M4.6)

> Nejde o herní modul simulace (`packages/sim`), ale o klientský panel HUD. Server o průvodci nic
> neví. Specifikace: [docs/milestones/M4.6.md](../milestones/M4.6.md) §6.2, §6.3 a §7.9,
> rozhodnutí: [ADR 0022](../adr/0022-wasd-steering.md) bod 8, kontrakty:
> [docs/CONTRACTS.md](../CONTRACTS.md) (oddíl „M4.6 contracts“). Napojení do aplikace (HUD,
> nastavení, události hry) patří ke klientskému ovládání M4.6 (`app.ts`,
> `ui/screens/world-hud.ts`, `ui/settings/`).

## Účel

Nová postava dostane v HUD malý panel **První kroky**, který ji provede
základy ovládání: pohyb (klávesy WASD nebo klik), běh, výběr cíle, útok, mapa světa a okno postavy.
Každý krok se splní sám, když hráč udělá, co text popisuje, a panel přejde na další. Po posledním
kroku se na 6 s ukáže „Hotovo“ a panel zmizí. Křížkem jde průvodce skrýt (aplikace pak připomene,
že ho znovu spustí Nastavení → Ovládání).

## Obsah (`content/tutorial.yaml`, formát obsahu 8)

Schéma `TutorialSchema` (`packages/content-schema/src/tutorial.ts`), v bundlu povinná část
`tutorial`, do klienta jde přes Vite define `__TUTORIAL__` (`bakedTutorial()`).

| Pole                   | Význam                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------------- |
| `version`              | zvýšení ukáže průvodce znovu všem (uložený průběh jiné verze se zahodí)                        |
| `auto_start_max_level` | postavy do této úrovně (3) dostanou průvodce samy, jednou                                      |
| `steps[]`              | 1–20 kroků v pořadí: `id`, `title_key`, `text_key`, nepovinné `keys`, `trigger`                |
| `keys`                 | `{parametr: akce klávesy}`: ICU parametr textu se vyplní aktuální klávesou akce                |
| `trigger`              | `move {distance_m}`, `talk`, `run {distance_m}`, `target`, `auto_attack`, `open_panel {panel}` |

Dodané kroky: pohyb 8 m → rozhovor (M4.16: `F` osloví, odpoví, sebere i použije) → běh 40 m (od M4.16 postava běží sama, krok jen říká, jak přejít na chůzi, a komu chodí, jak běh zapnout) → výběr cíle → auto-útok → mapa (`M`) → okno postavy (`C`, od M4.14 ho splní i `I` a tlačítko Postava).
Od M4.8 (beze změny `version`, dokončený průvodce se znovu neukáže) krok výběru cíle říká, že
hráče vybere levé tlačítko a kohokoli pravé, a krok útoku má `keys: {attack: attack, sit: sit}` (M4.18: klávesa tlačítka vlevo od lišty; v M4.16 `hotbar_1`):
útok levým tlačítkem na tvora, klávesa útoku a po boji sezení klávesou `{sit}` (rychlejší
obnova zdraví). Útok levým kliknutím na nevybraného tvora splní oba kroky za sebou (aplikace
tvora nejdřív vybere, pak přijde `auto_attack`). Text kroku útoku se řídí nastavením
`controls.clickAttack`: parametry `TUTORIAL_SETTING_PARAMS` (`click_attack` = `instant` |
`second_click` a od M4.16 `always_run` = `yes` | `no` podle „Vždy běžet“) klient doplní z nastavení do každého textu kroku (`stepSettingParams`), text je
vybere ICU `select` (při `second_click` „vybereš ho, dalším kliknutím … zaútočí“). Změna nastavení
text hned překreslí (`refreshKeys`). Content-build tyto parametry v textech povoluje, ale v `keys`
je zakazuje (kolize jmen).
Texty jsou v `content/i18n/cs.yaml` v bloku `ui.tutorial` (`ui.tutorial.step.<id>.title|text`)
a oslovují hráče bez rozlišení rodu. Akce v `keys` musí být z `TUTORIAL_KEY_ACTIONS`; klientský
test hlídá, že každá existuje v registru kláves (`KEY_ACTION_IDS`). Přemapovaná klávesa se v textu
změní hned (`TutorialHud.refreshKeys`).

**Prsty (M6.7).** V dotykovém režimu má každý krok vlastní text `touch.ui.tutorial.step.<id>.text` (`cs.touch.yaml`, [client-touch.md](client-touch.md#texty)): páčka
a kamera dvěma prsty, ťuknutí na člověka a podržení kvůli jménu, tlačítka pod palci. Kroky, jejich pořadí i spouštěče jsou společné.

**Kontrola obsahu.** Content-build ověří odkazy `title_key`/`text_key` v každém katalogu
a `checkTutorial` (`tools/content-build/src/tutorial.ts`) navíc to, že ICU argumenty textu kroku
jsou přesně názvy parametrů `keys` (chybějící parametr by se vykreslil jako `{forward}`, nadbytečný
by ukazoval klávesu, o které text mlčí) a že titulek nepoužívá jiné argumenty. Chyba se hlásí
u `steps.<i>.keys`.

## Spouštěče

Kroky se plní **přísně v pořadí**: poslouchá jen aktuální krok (ten za posledním splněným), takže otevřená
mapa během kroku pohybu krok mapy nesplní. Krok přidaný dodatečně doprostřed se tak nevrátí tomu, kdo je dál
nebo má průvodce hotového.

| Spouštěč      | Splní ho                                                                                                                                                                                            |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `move`        | součet vykresleného pohybu vlastní postavy (klávesy i klik) dosáhne `distance_m`                                                                                                                    |
| `run`         | totéž, ale počítá se jen pohyb, když server hlásí běh (`run_state.run && !locked`)                                                                                                                  |
| `talk`        | otevřel se rozhovor s člověkem (M4.16)                                                                                                                                                              |
| `target`      | hráč vybral cíl (klik nebo `Tab`)                                                                                                                                                                   |
| `auto_attack` | server potvrdil auto-útok po vlastním záměru `attack` nebo dovednosti; útok, na který server navázal sám po kroku z ohlášené plochy (R2.1), se nepočítá (`features/combat`, `FIRST_STEPS.attacked`) |
| `open_panel`  | hráč otevřel mapu světa (`map`) nebo okno postavy (`character`)                                                                                                                                     |

Okno postavy může od M4.14 zůstat otevřené z dřívějšího kroku. Pak jeho krok platí za splněný, jakmile na
něj přijde řada (`panelOpen` v `TutorialSessionOptions`), i když klávesa jen přejde na druhou část okna.

Jeden vzorek pohybu nad 3 m (`MAX_SAMPLE_DISTANCE_M`: respawn, skok po obnovení spojení, dlouhé
zaseknutí snímku) se nepočítá. Rozpracovaná vzdálenost se neukládá (po obnovení stránky běží znovu
od nuly), splněné kroky ano.

## Úložiště

Záznam na postavu v `localStorage` pod `ronnage.tutorial.v1.<characterId>`, od M4.16 jde s účtem
([client-account-settings.md](client-account-settings.md)):

```json
{ "version": 1, "done": ["move", "run"], "dismissed": false, "restarted": true }
```

- Rozbitý záznam, záznam jiné `version` nebo špatného tvaru = žádný záznam; `done` se filtruje na
  jedinečná snake_case id (id kroků, které z obsahu zmizely, se ignorují).
- Klíč `ronnage.tutorial.v1.*` je značka „ukázat znovu všem postavám“ (tlačítko v nastavení mimo
  svět): smaže všechny záznamy a postava bez záznamu pak průvodce dostane v jakékoli úrovni.
- Každý přístup je ošetřený jako u mapy (`ui/nav/nav-storage.ts`): nedostupné úložiště
  (anonymní režim, plná kvóta) hráč nepozná, průběh zůstane v paměti do zavření stránky.

## Pravidla zobrazení (`TutorialHud.start`)

1. Uložený záznam stejné verze: nedokončený a neskrytý → panel na kroku za posledním splněným; jinak
   nic.
2. Bez záznamu: postava do `auto_start_max_level` (nebo se značkou „znovu všem“) → panel od kroku 1
   a záznam se uloží hned (pozdější level-up ho neschová); vyšší úroveň → nic a nic se neuloží.
3. `restart()` (tlačítko v nastavení ve světě) začne znovu od kroku 1 se záznamem
   `restarted: true`, který se ukáže v jakékoli úrovni. `restartTutorial(storage, characterId)`
   mimo svět zapíše takový záznam pro jednu postavu, s `null` nastaví značku „znovu všem“.

## Soubory

| Soubor                   | Obsah                                                                                                                                                                            |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`               | veřejné API: `createTutorialHud`, `restartTutorial`, `bakedTutorial`, typy (kontrakt M4.6)                                                                                       |
| `tutorial-model.ts`      | čistý stavový automat: aktuální krok, sčítání vzdálenosti, splnění, konec, skrytí                                                                                                |
| `tutorial-session.ts`    | sezení jedné postavy bez DOM: pravidla zobrazení, ukládání, pohled `hidden`/`step`/`done`                                                                                        |
| `tutorial-storage.ts`    | záznamy v `localStorage` (parsování, verze, značka „znovu všem“), ošetřený přístup                                                                                               |
| `tutorial-panel.ts`      | texty panelu (`tutorialPanelContent`, čistá funkce) a DOM jen přes `textContent`                                                                                                 |
| `ui/styles/tutorial.css` | vzhled karty: ve slotu `.hud__tutorial` ho vyplní, bez slotu levý okraj pod informačním panelem (mimo kompas a minimapu), `--ui-scale`, bez animace při `prefers-reduced-motion` |

Testy (Node, bez DOM): `tutorial-model.test.ts` (každý spouštěč, vzdálenost, pořadí, skrytí),
`tutorial-storage.test.ts` (klíče, verze, rozbitý JSON, filtrování, selhávající úložiště, značka),
`tutorial-session.test.ts` (pravidla zobrazení, uložení každého kroku, restart, paměť bez
úložiště), `tutorial-panel.test.ts` (texty s klávesami podle přemapování, akce existují
v registru kláves).

## Napojení (`app.ts`, M4.6 §7.5)

HUD průvodce vznikne při každém vstupu do světa, `WorldHud.mountTutorial` ho vloží do slotu
`.hud__tutorial` (umístění určuje slot, karta ho jen vyplní; bez slotu stojí vlevo pod informacemi
o postavě). Slot je v levém sloupci HUD `.hud__left` nad panelem chatu M4.7: chat drží dole svou
výšku, karta průvodce dostane zbytek místa a na nízkém okně se posouvá uvnitř, takže se panely
nepřekryjí a aplikace volá `start(character.id, character.level)`, každý snímek
`moved(vzdálenost vykreslené postavy, běh)`, `targetSelected()`, `autoAttackStarted()`,
`panelOpened('map' | 'character')`, při změně kláves `refreshKeys()` a při odchodu `stop()`;
`onDismissed` ukáže upozornění `ui.tutorial.dismissed_notice`.
