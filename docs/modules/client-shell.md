# Klientská skořápka (`apps/client`, M4.4, vykreslování a assety M4.3, ovládání M4.5)

> Nejde o herní modul simulace (`packages/sim`), ale o architekturu klienta kolem 3D světa:
> obrazovky, překryvy, klávesa `Esc`, nastavení, kvalita grafiky, zvuk a náhled postavy v lobby.
> Specifikace: [docs/milestones/M4.4.md](../milestones/M4.4.md), rozhodnutí:
> [ADR 0013](../adr/0013-client-shell-settings-audio.md), kontrakty:
> [docs/CONTRACTS.md](../CONTRACTS.md) (oddíl „M4.4 contracts“). M4.3 přidal modely postav,
> mobů a světa, vzhled postavy a titulky: [docs/milestones/M4.3.md](../milestones/M4.3.md),
> [ADR 0014](../adr/0014-asset-pipeline-licensing.md), [ADR 0015](../adr/0015-character-appearance.md),
> oddíl „M4.3 contracts“ v CONTRACTS.md. M4.5 přidal registr kláves s přenastavením, běh,
> nastavení v2, napojení orientačního HUD (kompas, minimapa, mapa zóny; vlastní dokumentace
> [client-nav.md](client-nav.md)), barvy obtížnosti, cíl cíle, odezvu serveru a velikost rozhraní:
> [docs/milestones/M4.5.md](../milestones/M4.5.md), [ADR 0016](../adr/0016-running.md).
> M4.3.1 (druhý průchod grafikou) přidal barevnou pipeline, oblohu, detail terénu, shaderovou vodu a travní porost:
> [docs/milestones/M4.3.1.md](../milestones/M4.3.1.md), [ADR 0017](../adr/0017-environment-look-v2.md).
> M4.8 přidal schéma myši (levé tlačítko na tvora útočí, pravé interaguje), sezení a nastavení v4:
> [client-mouse.md](client-mouse.md), [ADR 0025](../adr/0025-mouse-controls-resting.md).
> M4.9 přesunul přihlášený účet do levého dolního rohu úvodní obrazovky, dal přihlášení tlačítko
> „Hlavní nabídka“ dole, z lobby odebral „Odhlásit se“, povolil 3 postavy na účet a přidal štítek
> „Odpočíváš“ nad jmenovku sedící postavy: [docs/milestones/M4.9.md](../milestones/M4.9.md) §5.2, §5.7.
> M4.11 rozdělil nastavení do záložek se sloupcem vlevo, přesunul do nich panel Ovládání (samostatná
> položka na úvodní obrazovce i v herní nabídce zmizela), přidal přepínač stavového panelu
> a mazání postavy v lobby: [docs/milestones/M4.11.md](../milestones/M4.11.md) §5–§6, §9,
> [ADR 0043](../adr/0043-hud-layout-settings-tabs.md), [ADR 0042](../adr/0042-character-deletion.md).
> M4.14 rozdělil lobby na dvě obrazovky (Výběr postavy a Nová postava) kolem jedné živé postavy:
> [docs/milestones/M4.14.md](../milestones/M4.14.md) §5.
> Druhé kolo doladění M4.11 sjednotilo nadpisy oken: lobby, přihlášení a ověření (`.panel__title`),
> Nastavení (`.settings__title`), okno postavy (`.character-window__title`) a kniha dovedností
> (`.skill-book__title`) mají stejné zlaté patkové písmo (`--shell-serif`, `--shell-gold`) jako
> herní nabídka, inventář a dialogy (`.shell-panel__title`). M4.15: písmo je konečně Cinzel
> (`'RonnAge Cinzel'` z `fonts.css`; `--shell-serif` dřív jmenoval neregistrovaný `Cinzel`), používej
> jen `var(--shell-serif)` bez vlastní zálohy. `index.html` soubor přednačítá. Cinzel má jen verzálky
> a kapitálky a je asi o pětinu širší, takže u nového nadpisu ověř šířku s nejdelším textem.
> M4.15 ([docs/milestones/M4.15.md](../milestones/M4.15.md) §3–§4): zvuk v Safari a tlačítko zvuku,
> návrat ze „Správy hry“ a „Zpětné vazby“ do herní nabídky, větší okno nastavení. Obrazovka v `.hud__screen` je
> vlastní kontext vrstvení (`shell.css`), takže nic z ní (ani minimapa) nevyleze nad překryv.
> M4.16 ([docs/milestones/M4.16.md](../milestones/M4.16.md) §2, §8, §9): nové výchozí klávesy
> ([ADR 0055](../adr/0055-default-keys-running.md)), nastavení v7, celá obrazovka a nastavení, které jde s hráčem
> ([client-account-settings.md](client-account-settings.md), [ADR 0056](../adr/0056-account-settings.md)).

## Účel

Klient jen kreslí a posílá záměry (server je autoritativní). Skořápka řeší všechno, co se
serveru netýká: kudy hráč prochází od načtení stránky do světa a zpět, co dělá `Esc`, co si
prohlížeč pamatuje (nastavení) a co je slyšet. Nic z toho nemění protokol (v4 v M4.4), HTTP API,
databázi ani obsah simulace. M4.3 sem přidává načítání assetů, modely postav a světa
a obrazovku nové postavy se vzhledem; vzhled sám je jediná změna protokolu (v5,
`PlayerState.appearance`) a databáze (`character.appearance`).

## Soubory

| Oblast                    | Soubory (`apps/client/src/`)                                                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Řízení obrazovek          | `app.ts` (třída `App`: navigace, sezení, vstup do světa), `main.ts` (sestavení závislostí)                                                                                      |
| Obrazovky                 | `ui/screens/title-screen.ts`, `auth-screen.ts`, `verify-screen.ts`, `message-screen.ts`, `characters-screen.ts`, `world-hud.ts`                                                 |
| Pozadí, logo, ikony       | `ui/backdrop.ts`, `ui/art.ts` (jediné místo s cestami k ilustracím), `ui/icons.ts`                                                                                              |
| Překryvy a `Esc`          | `ui/overlay.ts`, `ui/escape.ts` (čistá funkce `escapeAction`), `input/escape-key.ts`, `ui/game-menu.ts`                                                                         |
| Panely                    | `ui/settings/settings-panel.ts` (+ `settings-model.ts`, M4.11 `settings-tabs.ts`, M4.15 `settings-layout.ts`), `ui/about-panel.ts`; texty tabulky kláves `ui/controls-model.ts` |
| Lobby                     | `ui/screens/characters-screen.ts`, `ui/lobby/` (M4.14), `ui/lobby-model.ts`, `render/character-preview.ts`, `render/character-model.ts`                                         |
| Nastavení                 | `settings/settings-schema.ts` (kontrakt), `settings-store.ts`, `quality.ts`, `camera-input.ts`                                                                                  |
| Kvalita grafiky           | `render/render-quality.ts`, `render/renderer.ts` (`setQuality`, `setPaused`), `render/world-view.ts` (`applyQuality`, `setRendering`)                                           |
| Zvuk                      | `audio/types.ts` (rozhraní `GameAudio`), `game-audio.ts`, `engine.ts`, `speech.ts` (hlasy, M6.5), `music-director.ts`, `sfx.ts`, `town-bounds.ts`, `manifest.ts`                |
| Tlačítko zvuku (M4.15)    | `ui/sound-model.ts` (stav a kliknutí, čisté), `ui/sound-button.ts`, `ui/styles/sound-button.css`                                                                                |
| Monitor výkonu            | `ui/perf-monitor/` (M4.16, místo ukazatele FPS a odezvy; [client-hud](client-hud.md))                                                                                           |
| Klávesy (M4.5)            | `input/keymap.ts` (registr akcí, výchozí klávesy, `findConflicts`, `actionsByCode`, `keyLabel`), `input/world-keys.ts` (čisté směrování), `input/pointer.ts`                    |
| Běh (M4.5)                | `input/run-intent.ts` (`RunIntentSender`), `input/world-keys.ts` (`effectiveRun`), `app.ts` (`set_run`, `move_to.run`, `run_state`)                                             |
| Přenastavení (M4.5)       | `ui/settings/controls-section.ts` (Ovládání, Rozhraní), `ui/settings/settings-model.ts` (stavový automat zachytávání), `input/key-capture.ts`                                   |
| HUD (M4.5)                | `ui/screens/world-hud.ts` (`mountNav`, běh, odezva, nápověda), `ui/target-model.ts`, `ui/combat-hud.ts`, `ui/styles/controls.css`                                               |
| Bojový HUD (M4.8.1, M4.9) | `ui/combat-hud.ts`, `ui/vital-gauge.ts`, `ui/action-bar.ts`, `ui/styles/gauges.css` – viz [client-hud.md](client-hud.md)                                                        |
| Prsty, ikona na ploše     | `input/browser-gestures.ts` (`keepPageStill`), `session/icon-sign-in.ts` (`createApiClient`), `public/site.webmanifest`                                                         |
| Styly                     | `ui/hud.css` (základ a tokeny), `ui/styles/shell.css`, `settings.css` (+ M4.11 `settings-tabs.css` z `settings-panel.ts`), `lobby.css`                                          |
| Assety (M4.3)             | `render/assets/catalog.ts` (`renderCatalog`, `assetUrl`, `assetIdsOfGroup`), `render/assets/asset-registry.ts` (načítání, cache, klony)                                         |
| Postavy a moby            | `render/figures/` (`appearance-render`, `character-figure`, `creature-figure`, `anim-state`, `animator`, `figure-lod`), `players.ts`, `mobs.ts`                                 |
| Svět (M4.3)               | `render/terrain.ts` + `render/world/terrain-material.ts`, `render/props.ts` + `render/world/{prop-layer,prop-placement,house-model,model-instances}.ts`                         |
| Vzhled postavy            | `ui/appearance-model.ts` (čistý model voleb), `ui/appearance-panel.ts`, `ui/screens/characters-screen.ts`                                                                       |
| Panel „O hře“             | `ui/about-panel.ts` (`aboutPanelModel`: příběh, Autoři, `ui.credits.intro`, verze, PS; od M4.8.1 bez balíčků a odkazu na `/CREDITS.md`)                                         |
| Prostředí (M4.3.1)        | `render/lighting.ts` (tónování, slunce, stíny), `render/sky.ts`, `render/world/{water-material,ground-cover}.ts`, `content/visuals/environment.yaml`                            |
| Jmenovky                  | `render/label-layout.ts` (čisté rozmístění `layoutLabels`, `easeShift`), `render/nameplate-declutter.ts` (lepidlo CSS2D), háček `onLabels` v `renderer.ts`                      |

Logika patří do čistých modulů bez DOM (testy běží ve Vitestu v prostředí node bez DOM, WebGL
a Web Audio); DOM, WebGL a Web Audio jsou jen tenké lepidlo kolem nich.

## Tok obrazovek

```
start ─▶ úvodní obrazovka ─Hrát (odhlášen)─▶ „Jak chceš hrát?“ ─▶ přihlášení/registrace ─▶ ověření e-mailu | lobby
             │  ▲                               └─Hrát jako host─▶ povolání a vzhled ─▶ svět (client-guest.md)
             │  ▲                               │ Esc / Hlavní nabídka ─▶ úvodní obrazovka
             │  └──────────── Hlavní nabídka ─────┐
             └─Pokračovat (přihlášen)─▶ ověření | lobby ─Vstoupit do světa─▶ svět
úvodní obrazovka (přihlášen) ─Odhlásit se, potvrdit─▶ úvodní obrazovka (odhlášen)
odkaz /verify-email#token (M4.1) ─▶ výsledek ověření ─▶ lobby | přihlášení
svět ─Herní nabídka: Opustit svět─▶ lobby
```

- **Odhlášení** je jen na úvodní obrazovce (a na obrazovce neověřeného e-mailu) a vždy se zeptá: `ui/logout-dialog.ts`, fokus začíná na
  „Zrušit“, `Esc` i klik vedle dialog zavřou. Z herní nabídky vede ven „Opustit svět“, z lobby „Hlavní nabídka“.
- Po startu (meta + obnovení sezení) se ukáže úvodní obrazovka; nevyřízený ověřovací odkaz
  z M4.1 má přednost. Všechna pravidla M4.1 (brána ověření po přihlášení, 403 a 4007 → obrazovka
  ověření, odpočet „Poslat znovu“) platí beze změny.
- ADR 0054: na Macu a Windows je pod nabídkou „Stáhnout aplikaci“, v aplikaci „Je nová verze aplikace …“, jen
  když server má platný `/download/latest.json`; nabídka se kvůli ní neposune. Adresa `/#download`
  otevře panel, nebo jednou řekne, proč to tady nejde. Podrobnosti v [desktop.md](desktop.md).
- **Novinky** (tlačítko v pravém dolním rohu úvodní obrazovky těsně nad verzí, `ShellPanel` `news`, `ui/news-panel.ts`): co přineslo každé
  vydání. Rozbalené je nejvýš jedno, na začátku nejnovější; otevřením dalšího se předchozí sbalí a řádek otevíraného zůstane vidět. Texty jsou `content/i18n/cs.news.yaml`, blok `news.v<datum>_<čas>` s `title` a `l1`–`l8`; klient vydání najde
  v katalogu sám (`news/news-model.ts`). **Každé vydání potřebuje svůj blok**, jinak neprojde `news.test.ts` v content-build.
- M4.9: přihlášenému hráči ukazuje úvodní obrazovka „Přihlášený účet: …“ dole, vystředěný pod
  tlačítky nabídky
  (`.title__account`, absolutně ve spodním odsazení sekce pod řádkem nápovědy kláves, takže se
  s ní nikdy nepřekryje; dlouhá adresa končí třemi tečkami, celá je v `title`; pravý roh patří
  verzi klienta). Čistá funkce `titleAccountLine(signedIn, email)`.
- M4.9: okno přihlášení nemá vlevo nahoře „Zpět“, ale dole na celou šířku tlačítko „Hlavní
  nabídka“ (`ui.lobby.back_to_title`, stejný text jako v lobby, třída `.auth__home`) pod odkazem
  „Zapomenuté heslo?“ (při registraci, kde odkaz není, je to poslední prvek). Během
  rozpracovaného přihlášení nebo registrace je vypnuté a `Esc` přihlášení neopustí (beze změny).
  `backButton` zůstává exportovaný pro další obrazovky.
- `screenPresentation(screen)` (`ui/screen-presentation.ts`) určuje pro každou obrazovku pozadí
  (`title`, `lobby` nebo žádné), hudební kontext (`title`, `lobby`, `world`) a jestli se má
  kreslit 3D svět. Pozadí je trvalá vrstva HUD pod slotem obrazovky, takže při přepínání
  obrazovek nebliká; obrazovky samy jsou mimo své panely průhledné.
- Ilustrace a logo: `ui/art.ts` → `art/title.webp`, `art/lobby.webp`, `art/logo-wordmark.svg`
  pod `apps/client/public/`. Klient je zkusí načíst jako `Image`; chybějící soubor (i SPA
  fallback, který vrátí `index.html`) skončí chybou a zůstane CSS gradient, resp. textové logo
  `ui.title.wordmark`. URL se skládají z `import.meta.env.BASE_URL`.

## Prsty a prohlížeč

Safari na iPadu dělá se stránkou věci, které hra nepotřebuje. Změřeno v Safari 27.3 v simulátoru iPadu nad vydáním 20261225.1100
a znovu po opravě. Na počítači bez dotykové obrazovky se nic z toho nezapne.

- **Podržení prstu** označilo text nebo jméno tlačítka, nad světem ukázalo prázdnou lupu a obraz zmodral. Na `body` proto platí
  `user-select: none` a `-webkit-touch-callout: none` (`ui/hud.css`), jen pro `(pointer: coarse)`. Pole pro psaní mají `text`.
- **Dva prsty na panelu** zvětšily celou stránku až třikrát a zůstalo to tak. `keepPageStill` (`input/browser-gestures.ts`, volá ho
  `main.ts`) ruší `touchmove`, když se dotýká víc než jeden prst. Samotné `touch-action: none` na stránce nestačí. Kamera dvěma prsty
  i posouvání seznamu jedním prstem fungují dál.
  Stránku, která už zvětšená je, nechá prstům: jinak by ji nešlo vrátit. Stane se to, když někdo roztáhne prsty dřív, než se klient načte, nebo když
  měl kartu zvětšenou ve starší verzi. Obnovení stránky zvětšení nezruší (změřeno, 3,2 × zůstalo).
- **Nikdy neposlouchej `gesturestart` ani `gesturechange` na `document` nebo `body`**, i když se to běžně radí: Safari pak ztrácí
  kliknutí rychlých ťuknutí, i když posluchač nic nedělá.
- **Po psaní** mohla stránka zůstat posunutá nahoru. Stránka nikdy není vyšší než okno, takže se vrací na `scrollTo(0, 0)`, když pole ztratí
  fokus (ne když ho jen předá dalšímu poli) a když se změní `visualViewport` a nikdo nepíše. Pole, které zmizí i s oknem, totiž `focusout` nepošle.
  Stránku zvětšenou systémem nebo trackpadem nechá být.
- **Klávesnice:** Safari kvůli poli vystrčí nahoru celou stránku. `bindKeyboard` (`ui/touch/keyboard.ts`) ji hned vrátí a posune jen to, do čeho se píše
  ([client-touch.md](client-touch.md) „Stránka“).

Dotykový režim, rozměry a texty pro prsty jsou v [client-touch.md](client-touch.md). Tažení věcí prstem popisuje [client-hud.md](client-hud.md) „Přetahování“, ťuknutí do světa [client-mouse.md](client-mouse.md).

### Sdílený odkaz

Co ukáže Facebook, chat nebo vyhledávač u odkazu na hru, říkají značky v `index.html` (`description`, `og:*`, `twitter:card`). Roboti čtou soubor tak, jak leží, bez
skriptů, proto jsou texty i celá adresa obrázku přímo v něm a ne v i18n. Obrázek `public/share.jpg` (1200 × 630, do 300 kB) je záběr z režimu fotografie s logem hry, vyrobí
ho `tools/trailer/share.mjs` ([trailer-tools.md](../trailer-tools.md)). nginx ho vydá každému pravidlem `location /`, jako ikony. Hlídá `ui/share-tags.test.ts`. Facebook si obrázek
pamatuje podle adresy: po výměně ho nech v jeho nástroji Sharing Debugger načíst znovu.

## Ikona na ploše

Safari → Sdílet → Zobrazit další → Přidat na plochu udělá z hry ikonu s vlastním oknem. `site.webmanifest` má `id`, `start_url` a `scope` `/`:
bez `start_url` by ikona napořád otevírala adresu, ze které vznikla, třeba odkaz z e-mailu. Ikony přidané dřív si drží starou adresu.

Ikona má vlastní úložiště, na začátku prázdné, ale **cookies jí Safari zkopíruje, tedy i obnovovací token**. Kdo z těch dvou token obnoví
první, udělá z druhého opakované použití a server zruší celou rodinu ([ADR 0005](../adr/0005-auth-sessions.md)): odhlásí se ikona i Safari.
`createApiClient` (`session/icon-sign-in.ts`) proto v ikoně (`navigator.standalone`) dá aplikaci `IconApiClient`, který zkopírovaný token nikdy
nepoužije:

- dokud se v ikoně nikdo nepřihlásil, `refresh` skončí bez dotazu na server chybou `icon_sign_in` a úvodní obrazovka ukáže
  „Hra na ploše má vlastní přihlášení…“ (`ui.title.icon_sign_in`) s tlačítkem Hrát;
- přihlášení založí ikoně vlastní rodinu, přepíše zkopírovanou cookie a uloží značku `ronnage.icon.v1`; od té doby se vše chová jako jinde
  a Safari zůstane přihlášené svým;
- ikona přidaná před touto změnou značku nemá, takže se jednou zeptá také.

**Známá mez:** „Přidat do Docku“ v Safari na Macu nejspíš kopíruje cookies stejně. Neměřeno, proto tam zůstává obyčejný `ApiClient`; nejdřív změř cookies, úložiště a
`navigator.standalone` ve skutečné aplikaci v Docku. Podle `display-mode` se rozhodovat nedá, aplikace z Chromu sdílí přihlášení s prohlížečem.

Pravidla relací na serveru se nezměnila.

## Lobby a náhled postavy

- **Dvě obrazovky kolem jedné postavy (M4.14, [M4.14.md](../milestones/M4.14.md) §5):**
  `.screen--lobby[data-view]` je `select` (Výběr postavy) nebo `create` (Nová postava). Společné věci
  drží `ui/screens/characters-screen.ts`: hlavičku, hlášení, jeden náhled (WebGL kontext vznikne
  jednou za návštěvu lobby, při přepnutí dostane jen jiný `show()`), cestu zpět vlevo dole a dialog
  mazání. Obě poloviny jsou `ui/lobby/select-view.ts` a `ui/lobby/create-view.ts`; jejich kořeny mají
  `display: contents`, takže části leží přímo v mřížce `.lobby` (`lobby.css`) a pořadí v DOM je
  pořadí tabulátoru.
- **Výběr:** vlevo karty postav jako `role=listbox` s jedním vybraným `role=option` (roving
  `tabindex`, `data-testid=lobby-card`): kulatý znak povolání (`ui/lobby/class-emblem.ts`, meč nebo
  hůl podle `attackStyleOf`, barva povolání), jméno, `ui.lobby_card.meta` a místo
  `ui.lobby_card.place` (název zóny; API vrací jen zónu, neznámá zóna = bez řádku). Šipky mění výběr
  dokola (fungují i z tlačítka „Vstoupit do světa“), `Home`/`End` na kartě, `Enter` nebo dvojklik
  vstoupí do světa. Pod kartami čárkovaná karta „Nová postava“ s počtem volných míst (mimo listbox),
  pod postavou jméno, povolání a úroveň a jediné zlaté tlačítko „Vstoupit do světa“. Dole vlevo jen
  „Hlavní nabídka“ (když ji `App` předá), široké jako karty a vysoké jako „Vstoupit do světa“; účet je jen na úvodní obrazovce; M4.9 odebral „Odhlásit se“ (odhlášení je
  v nabídce úvodní obrazovky).
- **Nová postava:** tři číslované části, žádný průvodce po krocích: **1 Povolání** vlevo (karty
  stejné výšky), **2 Vzhled** vpravo, **3 Jméno postavy** s jediným zlatým tlačítkem pod postavou.
  Číslo je jen ozdoba (`aria-hidden`), část se čtečce hlásí přes `ui.lobby_create.section`. Pod
  jménem jeden řádek drží výšku a ukazuje pravidlo, nebo místo něj chybu (jména i požadavku,
  `role=alert`), takže nic neposkočí. Zpět vede „Zpět na výběr“ vlevo dole nebo `Esc` (posluchač na `window`, takže funguje i po kliknutí mimo ovládací prvky); dokud běží požadavek na založení, obojí je vypnuté, aby hráč odmítnutí viděl. Rozepsaná
  postava zůstane do odchodu z lobby. Bez postav se obrazovka ukáže rovnou s `ui.characters.empty`
  a místo „Zpět na výběr“ má „Hlavní nabídku“. Fokus: po otevření zvolené povolání, po odeslání
  špatného jména pole jména, po zavření „Nová postava“.
- **Rozvržení:** obrazovka je velikostní kontejner `lobby`, dotazy tedy čtou velikost po měřítku
  rozhraní. Šířky sloupců `--lobby-list|class|look` sdílí `.screen--lobby` s `.backdrop--lobby`
  (kontejner `lobby-art`): z nich se počítá posun malby, aby její runová plošina ležela pod postavou
  v obou obrazovkách (měřítko `--art-scale` nechává posunu rezervu a `max()` ho zastaví, takže malba vždy
  kryje celou obrazovku; `translate` a `scale`, protože `transform` používá pomalý pohyb ze `shell.css`;
  1,05 s jako kamera, s `prefers-reduced-motion` bez přechodu). Při otevření lobby se malba neposouvá (`data-settled` přijde
  za 250 ms), jinak by ujížděla pod postavou, která už stojí. Panel vzhledu sahá i vedle pole jména; pod
  místní výškou 640 px (1280 × 720 při měřítku 1,4) je úspornější a vejde se celý, pod 500 px se posouvají
  jen jeho řádky a „Náhodně“ s „Výchozí vzhled“ zůstávají. Mřížka má nejvýš 1600 px a od této šířky
  větší písmo. Nápověda „otoč tažením“ zmizí po prvním tažení nebo po 6 s. Hlášení (údržba, smazaná
  postava, odmítnutý vstup) leží nad horním okrajem scény a nic neodsouvají; řádek o smazání
  a odmítnutém vstupu při přechodu na novou postavu zmizí. Pod 900 px místní šířky je jeden sloupec
  (postava, pak části), stránka se posouvá a lišta s hlavním tlačítkem drží u spodního okraje. Při tvorbě zůstává postava nahoře na očích
  (44 % výšky, `position: sticky`, vlastní výřez malby) a volby jedou pod ní; hostovi drží dole jen tlačítko. Malba je tu jen za postavou, přes celou šířku a dole i nahoře se ztrácí
  v klidném pozadí (`--lobby-ground`); popisek verze se v jednom sloupci neukazuje, ležel by přes hlavní tlačítko.
- **Scéna** (`render/character-preview.ts` a `render/preview-stage/`): plátno je v lobby přes celou stránku i pod panely, postava je komponovaná do volného místa
  mezi nimi (`stageBox`).
  - **Světlo** (`light.ts`, `PORTRAIT_LIGHT`) je tentýž večer jako na malbě: slunce zezadu, hlavní světlo zepředu, šedozelený stín lesa, nic modrého. Hlavní světlo vrhá stín jen na
    postavu, na namalovaný kámen jen slunce (`sunOnStone`). Tmavá pleť dostane víc světla zepředu a míň slunce zezadu, nejsvětlejší o něco méně (`lightOnSkin` v `figures/wardrobe/head-surface.ts`): jen
    pleť, vlasy a látka mají barvu, kterou hráč vybral, a vlasy ji v teplém světle nepřehánějí (`HAIR_KEEPS`). Stíny na postavě nemají zrno (`stillShadows`). Okno Postava má totéž
    světlo bez kamene, takže je to v obou táž osoba.
  - **Kamera** (`stage-camera.ts`, `shots.ts`) má dlouhé ohnisko. Volba pleti, účesu, barvy vlasů a vousů s ní dojede na obličej, všechno ostatní zpátky na celou postavu
    (`shotForChange`), ručně totéž dělá kulaté tlačítko `lobby-shot`. Malba jede s ní a rozostří se (`data-shot`), zbraň, štít i hůl klesnou z obrazu.
    Na vysoké úzké stránce (tablet nastojato) rozhoduje šířka a postava je menší, ale chodidla zůstávají na namalovaném kameni. Mezi seznamem a tvorbou se malba přesune hned, jako postava.
  - **Runy** jsou tyrkysové, jak jsou namalované. Když na plošinu vstoupí jiné povolání (až tam opravdu stojí, `onStanding`, ne při stisku), jednou vzplanou v jeho barvě (maska `art/lobby-runes.webp` z
    `tools/asset-pipeline/scripts/lobby-runes.mjs`, `--lobby-rune`, `data-lobby-flare`) a zvedne se pár jisker (`motes.ts`).
  - **Postava** se dívá na hráče, dýchá a mrká (`figures/presence.ts`, `stances.ts`, `life.ts`, viz [client-armour.md](client-armour.md)). S omezeným pohybem se nic nehýbe,
    ale kdo ji otočí, na toho se podívá taky.
  - **Úspora:** po 8 s bez doteku 30 snímků, se „Šetřit baterii“ vždy 30 a bod na bod; ostrost je jinak 2 body na bod a zařízení, které snímky nestíhá, ji samo sníží
    (`pace.ts`). Pravidelných 30 snímků za sekundu není pomalost, ale displej v úsporném režimu iPadu: tam ostrost zůstává. Na `low` zůstává procedurální figurka bez přiblížení a bez řádku „Kým se staneš“.
- **Kdo na scéně stojí první**, říká `ui/lobby/people.ts`: obrazovku otevírá runová mágyně, každé povolání a tělo má svou osobu. Je to jen začátek formuláře; výchozí vzhled třídy
  v `content/classes` platí dál pro postavy bez vzhledu. „Náhodně“ losuje podle téhož souboru, co k sobě jde (pleť, vlasy, látka), a nikdy nic, co tělo nemá mít.
  Co hráč vybral rukou, zůstane i po změně těla, povolání začíná znovu.
- **„Kým se staneš“** (`ui/lobby/road-view.ts`, `promise.ts`): Dnes | Úroveň 10 | Úroveň 20. Postava si oblékne nejlepší celou sadu a zbraně, které na té úrovni hra opravdu má
  (počítá se z katalogu předmětů, nic není sepsané rukou), bez přilby, aby zůstal vidět vybraný obličej; pod ní stojí `ui.lobby_road.ahead`. Do světa se vstupuje vždy jako dnes.
  Modely kroku se stáhnou, až když na něj hráč najede nebo ho stiskne.
- **První osoba se stahuje už na „Jak chceš hrát?“** (`prefetchFirstPerson`, `guest-flow.ts`), malba ještě před ní. Jakmile stojí, stáhne se v klidu i první osoba druhého povolání (asi 1 MB,
  ne se spořičem dat), aby stisk karty nečekal; nejpozději když na kartu někdo najede.
- M4.9: na účtu mohou být až 3 postavy (`balance.character.max_per_account`, server vrací
  `maxCharacters` v `GET /api/characters` a hlídá `character_limit_reached`). Počítadlo
  `ui.lobby.slots` = „Postavy: 2 / 3“ (bez předložky z/ze). `lobbyCreateEntry(count, max)`:
  pod maximem karta „Nová postava“ s `freeSlots`, na maximu místo ní poznámka `ui.lobby.slots_full`.
  Po založení se seznam načte znovu a nová postava je vybraná; výběr jiné postavy přepne náhled
  i popisek. Od M4.11 jde postavu smazat (níže).
- **Mazání postavy (M4.11, ADR 0042):** vybraný řádek má vpravo tlačítko s košem
  (`button.lobby-list__delete`, `data-testid=lobby-delete`, ikona `trash`, jméno a tooltip
  `ui.character_delete.row_action` „Smazat postavu Lada“, tlumeně červené, při najetí a fokusu
  výraznější). Tlačítko uvnitř `role=option` by rozbilo vzor listboxu, proto je sourozencem
  seznamu v obalu `.lobby-list-wrap` a `ui/lobby/select-view.ts` ho přes `--row-top` (střed
  vybraného řádku, `offsetTop`, `ResizeObserver` seznamu) posouvá nad pravý konec vybraného řádku;
  řádky mají vpravo místo. V pořadí tabulátoru je hned za seznamem, daleko od „Vstoupit do světa“.
  Totéž klávesa `Delete` na zaměřené postavě. (Do prvního kola doladění to bylo malé textové
  tlačítko pod hlavními akcemi, které neříkalo, kterou postavu smaže.) Druhé kolo: tlačítko jde za
  ukazatelem i nad nevybraný řádek (tlumeně, `.lobby-list__delete--hover`; klik ten řádek nejdřív
  vybere) a při najetí nebo fokusu ukáže vlastní tooltip hry `ui.character_delete.action`
  („Smazat postavu“, vlevo od tlačítka; nativní `title` už nemá, jméno pro čtečky zůstává
  „Smazat postavu Lada“). Třetí kolo: každý řádek má na stejném místě slabou značku koše
  (`.lobby-list__row-trash`, jen obrázek, `aria-hidden`), takže akce je vidět i bez najetí;
  skutečné tlačítko ji na vybraném nebo najetém řádku zakryje (`.lobby-list__option--delete-here`).
  Prázdné lobby říká `ui.characters.empty` „Na tomto účtu nemáš žádnou postavu. Založ si novou.“
  (bez „zatím“, které vedle hlášení o smazání znělo divně). Při zakládání a bez postav je skryté. Na maximu stojí pod
  `ui.lobby.slots_full` i rada `ui.character_delete.slots_full_hint` („Pro novou postavu nejdřív
  některou smaž.“; mezi oběma větami je mezera i v `textContent`, čtečka je přečte jako dvě
  věty). Tlačítko otevře překryv varianty `center` (`ui/screens/delete-character-dialog.ts`,
  `data-testid=delete-dialog`, jméno dialogu `ui.character_delete.title`): karta postavy (jméno
  tučně, pod ním povolání a úroveň „Strážce · Úroveň 1“), varování, že postava zmizí i se
  všemi předměty a zlaťáky a smazání nepůjde vrátit, výzva „Pro potvrzení napiš jméno postavy: …“ (jméno v obou větách tučně,
  `sentenceWithName` rozdělí přeložený text kolem značky, takže pořadí slov zůstává na překladu)
  a pole jména
  (`delete-confirm-input`, bez automatického doplňování a oprav, fokus jako první). Potvrzovací
  tlačítko „Smazat natrvalo“ (`delete-confirm`) je vypnuté, dokud se napsané jméno nerovná jménu
  postavy (`confirmNameMatches`: NFC a oříznutí mezer, jinak přesně včetně velikosti písmen);
  řádek nápovědy pod polem (třetí kolo, `deleteDialogHint`) drží od začátku výšku jednoho řádku
  a říká vždy něco užitečného: neutrálně `ui.character_delete.rule` („Na velikosti písmen
  i diakritice záleží.“) při psaní, červeně `ui.character_delete.mismatch` až po opuštění pole
  nebo `Enter` s neshodným jménem, zeleně `ui.character_delete.ready` („Jméno souhlasí.“) při
  shodě; zapnuté „Smazat natrvalo“ dostane červený prstenec. `Enter` v poli se shodným jménem
  potvrdí, „Ponechat“ (`delete-cancel`) a `Esc` zavřou. Během požadavku je text
  `ui.character_delete.pending`, obě tlačítka vypnutá, pole jen ke čtení a `Esc` dialog nezavře
  (volba překryvu `keepOpen`, oprava 4. kola: jinak by se chyba jako `character_online` ztratila
  se zavřeným dialogem). Chyby
  (`character_confirm_mismatch`, `character_online` „Postava je právě ve světě…“, `rate_limited`
  s odpočtem, výpadek sítě) se ukážou v řádku zpráv pod polem, který sdílí s nápovědou neshody
  a drží výšku aspoň jednoho řádku (`.delete-dialog__messages`), takže dialog při nápovědě neposkočí;
  po zavření se fokus vrátí na řádek postavy; `not_found` (postava už neexistuje)
  znovu načte lobby. Po úspěchu se lobby postaví znovu: počítadlo a „Nová postava“ se obnoví, výběr
  spadne na první postavu a stavový řádek (`role=status`) ohlásí `ui.character_delete.done`
  („Postava … je smazaná.“); po smazání poslední postavy se rovnou ukáže formulář nové postavy.
  Volání jde přes `ApiClient.deleteCharacter` (`DELETE /api/characters/:id` s `{confirmName}`)
  a `CharactersScreenOptions.deleteCharacter`; čisté pomocníky (`canDeleteCharacter`, poznámka
  plného účtu) jsou v `lobby-model.ts`.
- **Která postava je vybraná** (`initialSelection`): právě vytvořená, jinak ta, kterou hráč na této stránce vybral
  nebo se kterou vstoupil do světa, jinak **naposledy hraná** na kterémkoli zařízení (`CharacterSummary.lastPlayedAt` ze serveru, čas posledního
  uložení zóny, u postavy, která ve světě ještě je nebo čeká na obnovení spojení, aspoň čas vstupu: stránka obnovená hned po vstupu ji vybere také), jinak první. Smazaná postava v seznamu není, vybere se další podle téhož pravidla. V prohlížeči se nic neukládá.
- Scéna: `createCharacterPreview({container, label, pixelRatioCap, framing: 'lobby'})` – vlastní
  `WebGLRenderer` s průhledným pozadím, podstavec se zlatým prstencem a září, kamera ve 3/4
  pohledu, pomalé pohupování kolem pohledu zepředu podle povolání (`PREVIEW_POSES`: mág ±25° kolem 17°, strážce
  ±10° kolem 54°, aby štít nezakryl tělo; 12 s, od
  M4.14; s `prefers-reduced-motion` ne – pak se kreslí jen na požádání) a otáčení tažením. Natočení
  hráče zůstane, dokud nezmění povolání nebo vzhled či neotevře jinou obrazovku (`faceFront`), pak se
  plynule vrátí čelem. Pod tělem a chodidly je měkký kontaktní stín, slabé teplé světlo zepředu
  ukazuje záhyby tmavých látek. Otáčení (pointer capture, `touch-action: none`). Smyčka běží jen když je
  plátno v dokumentu, na obrazovce (`IntersectionObserver`) a karta je viditelná
  (`visibilitychange`); velikost hlídá `ResizeObserver`. `dispose()` (volá ho `destroy()`
  obrazovky) zastaví smyčku, uvolní geometrie, materiály, renderer a WebGL kontext a odstraní
  plátno i posluchače. Záběr je řádek `lobby` v `PREVIEW_FRAMINGS` (od M4.14 postava zabírá asi
  dvě třetiny výšky plátna, chodidla v 85 %). Bez WebGL vrátí `null` a lobby ukáže `ui.lobby.preview_unavailable`.
- Od M4.3 náhled používá stejnou stavbu postavy jako svět (`render/figures/character-figure.ts`):
  podstavec a světlo jsou hned, postava se po načtení GLB modelu prolne (M4.15; procedurální
  figurka je jen na `low` a po chybě), přehrává `idle` (s `prefers-reduced-motion` stojí na prvním snímku). Změna jen
  vzhledu u stejného povolání přebarví nebo vymění díly bez probliknutí. Při otevření lobby se
  přednačte skupina assetů `lobby`. Rozhraní pro UI zůstává `show({classId, color, appearance})`,
  `setLabel`, `dispose`; od M6.5 i `equipped` a `worn` (co má postava na sobě, [client-armour.md](client-armour.md)).
- Hlavní renderer světa se mimo svět pozastaví, takže v lobby kreslí jen náhled.

## Vzhled postavy (M4.3)

- Obrazovka nové postavy, část 2 Vzhled (`ui/appearance-panel.ts`): jeden řádek na slot z `meta.appearance.slots`
  (barvy jako vzorníky – přepínače s `aria-label` `ui.appearance.option_label`, tělo a díly jako
  popsané volby), možnosti filtrované podle povolání (`classes`) a postavy (`bodies`): první řádek je **Muž / Žena** a vousy i pěšinku nabízí jen
  u muže (u ženy řádek není, po návratu k muži platí předchozí volba), „Náhodně“ (náhodná nabízená
  možnost v každém slotu, v klientovi stačí `Math.random`) a „Výchozí vzhled“
  (`classes[].appearanceDefaults`). Změna povolání vrátí výchozí vzhled nového povolání. Každá
  změna volá `preview.show({classId, color, appearance})`, `create(name, classId, appearance)`
  posílá úplný výběr. Ovládání klávesnicí, žádné inline styly (CSP), texty z `ui.appearance.*`
  a `appearance.<slot>.<možnost>`. M4.14: název slotu vlevo a zvolená hodnota vpravo na jednom
  řádku (řádek textových voleb ji neopakuje, ukazuje ji stisknutá volba), volby ve stejně širokých sloupcích (`chipColumns`: dvě možnosti = 2, víc = 3), tenké čáry
  mezi tělem, vlasy a oděvem (`appearanceGroups`, neznámý slot patří do poslední skupiny).
- Pravidla vzhledu jsou stejná jako na serveru (`@ronnage/shared`: `validateAppearance`,
  `resolveAppearance`); klient je staví z `/api/meta`, server z content bundlu. Chyba
  `400 appearance_invalid` (`params.slot`) se ukáže ve formuláři přes `FormError`
  (`error.appearance_invalid`).
- Seznam postav ukazuje v náhledu uložený vzhled (`CharacterSummary.appearance`, už vyřešený
  serverem). Vzhled se po založení nemění.
- Ostatní hráči: `PlayerSnapshot.appearance` (zakódovaný řetězec ze stavu) → `decodeAppearance`
  → `resolveAppearance` proti katalogu z buildu → model.

## Vykreslování a assety (M4.3)

- **Katalog** `renderCatalog()` přichází z Vite define `__RENDER_CATALOG__` (z content bundlu:
  assety s `?v=`, balíčky pro titulky, katalog vzhledu, vzhled povolání, `visuals`). URL vždy
  `<BASE_URL><soubor>?v=<prvních 8 znaků sha256>` přes `assetUrl`; nginx je cachuje jako
  immutable.
- **Registr assetů** (`sharedAssetRegistry()`): `GLTFLoader` bez dekodérů (CSP beze změny),
  jedna sdílená promise na id, neúspěšné načtení se zapamatuje a zaloguje jednou, materiály se
  převádí na Lambert se zachovaným `userData.role`, textury se zmenšují na `textureMaxPx`
  kvality; `prefetch(group)` (`lobby` v lobby, `world` při nastavení scény zóny, `lazy` = moby až
  při prvním výskytu v AOI), `cloneModel` přes `SkeletonUtils.clone` s vlastními materiály.
- **Postavy:** tělo (kostra a hlava) + účes/vousy + oděv povolání + zbraně, díly se
  přivážou ke kostře těla podle jmen kostí, barvy vzhledu se násobí do materiálů podle role
  (`skin`, `hair`, `outfit`; `eyes` a `gear` se netónují). Animace (`idle`, `walk`, `run`,
  `attack_melee`/`attack_cast`, `hit`, `death`) řídí čistý stavový automat
  `render/figures/anim-state.ts` ze stavu (`moving`, rychlost z vykreslené polohy, `dead`)
  a z `combat_events` (útok, zásah); klipy jsou na místě, pohyb řídí server.
- **Moby:** vlk je GLB model se stejným automatem (klipy z modelu), ostatní moby zůstávají
  procedurální v nové paletě. Každá entita má procedurální náhradu (při chybě a vždy na kvalitě `low`;
  během načítání se od M4.15 nekreslí nic, [client-render-world.md](client-render-world.md)).
- **Svět:** terén míchá akvarelové textury podle druhu povrchu (váhy z okolních buněk, dvě
  `vec4` atributy, `onBeforeCompile` na Lambert materiálu), voda má texturu a na `high` se
  posouvá, stromy/keře/kameny jsou instancované GLB, domy procedurální kvádr s texturami
  a dekoracemi, hradby a brána tónované díly hradní stavebnice, rozpadlá věž, ukazatele beze
  změny. Co čím kreslit je v `content/visuals/world.yaml`.
- **Kvalita** (`settings/quality.ts`, pole `RenderQuality` z M4.3): `models`, `terrain`
  (`flat|textured`), `propModels`, `waterAnimated`, `textureMaxPx`, `maxAnimatedFigures`,
  `animationLodDistanceM`, `vegetationDensity`. `low` = vzhled před M4.3, `medium` modely
  a textury 512 px, `high` vše 1024 px. Postavy za limitem animací nebo dál než LOD vzdálenost
  aktualizují mixer jen 10× za sekundu. Stíny vrhají postavy, moby, stromy a budovy, terén je
  přijímá. Změna kvality za běhu přestaví postavy (`models`) a rekvizity (`propModels`).
- **Měření:** s `?debug=render` (nebo ve Vite dev) je `globalThis.__ronnageRender` s
  `renderer.info` a počty postav; výsledky měření jsou v M4.3.md §15.

## Vykreslování prostředí (M4.3.1)

Čísla jsou v `content/visuals/environment.yaml` (`renderCatalog().visuals.environment`, schéma
`EnvironmentVisualsSchema`), přepínače a vzdálenosti v předvolbě kvality. Bez souboru (starší
bundle, testy) klient vypadá jako v M4.3.

- **Barevná pipeline** (`lighting.ts`): `startRenderer` volá `applyColorPipeline` (sRGB výstup,
  ACES, expozice z YAML) na všech předvolbách. Světla staví `world-scene.ts` z
  `lighting`: slunce (barva, intenzita, směr `sunDirection` z výšky a azimutu), polokoule
  (obloha/zem) a volitelně ambient (0 = nepřidá se). Výchozí ladění: slunce z jihozápadu, stín
  na severovýchod, stinná strana drží asi třetinu jasu osvětlené.
- **Obloha** (`sky.ts`): obrácená koule kolem kamery (0,9 × dohled), jeden draw call, kreslí se
  první bez hloubky, gradient horizont → zenit, pod horizontem barva horizontu a dál `ground`,
  záře kolem slunce. Kopule se **netónuje**: barvy jsou doslova z YAML stejně jako barva mlhy
  (three ji míchá až po tónování), takže horizont a zamlžený terén na sebe navazují bez švu.
  Vypnutá kopule (`skyDome: false`) = pozadí v barvě horizontu.
- **Stíny:** three r187 odstranil `PCFSoftShadowMap` (přepne ho na PCF s varováním), proto
  `shadowSoftness` mění jen poloměr PCF filtru: `soft` = `lighting.shadow.radius`, `hard` = 1
  texel; typ mapy zůstává `PCFShadowMap` a nic se nepřekompilovává. Frustum stínu má poloviční
  rozměr `extent_m` kolem bodu kamery, hloubku těsně kolem něj (slunce 80 m od bodu, ±
  `extent_m` + 20 m) a střed i s výškou země přichycený na mřížku texelů mapy (`snapShadowCenter`), takže hrany
  stínů při chůzi neblikají. Mřížka se počítá od místa blízko postavy (nové po 60 m, vždy bod staré mřížky), jinak by se s pohybem
  slunce otáčela kolem rohu světa a stíny by se chvěly i stojící postavě. `bias`/`normal_bias` z YAML.
- **Detail terénu** (`terrainDetail`, `terrain-material.ts`): každá vrstva má vlastní dlaždici
  (`layer_tile_m`, jinak `world.terrain.tile_m`) a druhý vzorek v makroměřítku (`macro_tile_m`,
  otočený o 37°, rozmazaný přes gradienty), který jen ztmavuje a zesvětluje velké plochy proti
  opakování; hranice povrchů ruší hashovaný šum (`blend_noise_m`) a zrnitost textury a zostří
  mocnina `blend_sharpness` s renormalizací vah. Vrstva s nulovou váhou nebere žádný vzorek
  (`if` + `textureGrad` s gradienty spočtenými mimo větve), takže fragment vezme nejvýš 2 vzorky
  na texturovanou vrstvu (strop 16, hlídá test). Průměrný jas textury se čte jednou na CPU
  z malé kopie obrázku (žádný `textureLod` ve shaderu). Hladké normály (`smooth_normals`),
  `anisotropy = textureAnisotropy()` a trilineární filtrování; zblízka přidává procedurální
  jemné zrno, které s velikostí pixelu mizí (žádné třpytění). Na `low` zůstává plochý terén.
- **Voda** (`waterDetail`, `water-material.ts`): vlastní geometrie po buňkách s atributem
  `waterDepth` (čistá funkce `waterDepthField`: u břehu `WATER_SHORE_DEPTH`, ke středu roste
  podle vzdálenosti, na souši záporná podle výšky terénu, takže nula leží přesně na čáře
  vody). Shader (Lambert + `onBeforeCompile`) tónuje mělké → hluboké, kreslí pěnu podél čáry
  vody, dvě posouvané vrstvy šumu ohýbají normálu (vlnky po proudu +z), přidává odlesk slunce
  a nádech oblohy při ostrém úhlu. Brod má vlastní klidnější variantu (`ford_color`,
  `ford_opacity`, poloviční vlnky, bez pěny), dno a kameny jsou vidět. Animace jen
  s `waterAnimated`.
- **Travní porost** (`ground-cover.ts`): deterministické rozmístění po buňkách `cell_m`
  (`hash01`) na druzích povrchu z `ground_cover.layers`, ve vzdálenosti `clearance_m` od cest,
  vody, mostu, brodu a od stromů, kamenů, domů, hradeb a dalších rekvizit; `rank` instance
  rozhoduje o prořídnutí (`groundCoverDensity` × vzdálenost), takže předvolby jsou vnořené.
  Kreslí se okno kolem postavy (`groundCoverDistanceM`), rostliny v něm plynule rostou podle okamžité vzdálenosti
  ([client-render-world.md](client-render-world.md#louky-břehy-a-cesty)); jeden `InstancedMesh` na model,
  strop 200 000 viditelných trojúhelníků (`MAX_COVER_TRIANGLES`), stíny nevrhá, jemně se vlní ve větru.
  Modely skupiny `detail` se stahují jen při hustotě > 0 (ne na `low`).
- **Hradby a brána** (`render/world/masonry.ts`, čistá geometrie): `wall`/`gate` s `textures`
  jsou procedurální zdivo. UV ve světových metrech (zeď 2,5 m na opakování, střecha 2,2 m),
  římsa a pás oblouku z kamenného pásu `asset.tex_stone_trim`, sokl 0,5 m, základ zapuštěný pod
  nejnižší vzorek terénu, cimbuří na obou dlouhých hranách podle YAML `battlements`. Všechny
  hradby se slijí do 2 draw callů, brána do 3–4 (zeď, římsa, střecha, železo). Brána: věže 2,2 m
  vně průchodu (sokl do průchodu nezasahuje), o 1,2 m vyšší než brána, s jehlanovými střechami,
  překlad 28 % výšky brány; mříž (`decor[0]`) je natažená přes průchod od 2,6 m do překladu
  (bez modelu procedurální železné pruty), prapor (`decor[1]`) visí na obou stranách každé věže.
  Průchod do 2,5 m zůstává volný (hlídá test). Chybí-li textura zdi, použijí se kamenné řádky
  z cihlového pásu trim sheetu (`TRIM_BRICK_COURSES`), pak plochá barva.
- **Studna, lucerny, zboží** (`prop-layer.ts`, `prop-placement.ts`): studna je `fittedLook`
  s modelem `asset.town_well` a vědrem (`wellDecor`, deterministická strana, stojí vedle
  roubení); bez modelu zděná náhradní studna (osmiboký věnec, sloupky, jehlanová stříška)
  z textur zdi a domu. Domy mají lucernu u dveří (`HOUSE_DECOR_SLOTS.lantern`, 0,7 m, asi
  2,1 m vysoko, strana podle hashe), stánky sud jablek a bednu se zbožím na bedně
  (`STALL_DECOR_SLOTS`, `StallDecorSpot.y`). Dekor skupiny `detail` se stahuje s ostatními
  modely daného vzhledu.
- **Průhledné střechy** (`roofFade`, `render/world/roof-fade.ts`): každý dům má vlastní mesh
  a materiál střechy (`props:glb:house:roof:<i>`). `roofsToFade` (bez alokací, test úsečky
  kamera → bod sledování zvednutý o 1 m proti kvádru střechy s poloměrem 0,5 m, plus půdorys)
  vybere střechy, které se za 0,25 s ztlumí na průhlednost 0,2 (`stepOpacity`); ztlumená střecha
  je `transparent` s vypnutým `depthWrite` a dál vrhá stín. Pod ní je vidět strop: zeď končí o 1 cm výš než
  trámy pod okapem (`WALL_LID_M` v `house-model.ts`), ve stejné výšce se obě plochy praly o každý bod a blikaly. Jen vzhled GLB, procedurální domy
  na `low` jsou sloučené a neztlumují se, proto má `low` `roofFade: false`.
- **LOD stromů** (`treeLodDistanceM`): každá dávka (varianta × chunk 32 m) má vzdálené dvojče
  z `far_variants` se stejnými maticemi a barvami; chunk přepne na vzdálené dál než L + 4 m
  a zpět blíž než L (vodorovná vzdálenost kamery od středu chunku, kontrola až po posunu kamery
  o 1 m). Počet draw callů se nemění; když se vzdálený model nenačte, zůstane blízká dávka.
  `settled()` čeká i na vzdálené stromy. `createPropLayer` má volitelný 4. parametr
  `options {now}` (hodiny pro testy).
- **Postavy** (`render/figures/**`): výbava sedí na kostech rukou s naměřenými posuny
  v `characters.yaml` (štít na předloktí, v klidu strážce před hrudí; hůl 1,87 m svisle
  v `Idle_Loop` s úchopem ve 42 % délky). Přepisy klipů povolání `animation_overrides` řeší
  `resolveClipRef` (přepis, jinak sdílený klip; chybějící nebo nenačtený přepis spadne na sdílený
  klip): strážce stojí v `Idle_Shield_Loop`, runový mág zůstává v `Idle_Loop`. Barva oděvu v2
  (`figures/outfit-tint.ts`, jen textury s rolí `outfit` a jen s `rules.outfit_tint_strength`):
  `mix(texel, min(tint · luma^0,6 · 1,7, 1), maska · síla)`, maska = atribut `_tint_mask`
  (chybí = 1), `natural` = netónovaná textura, materiál sdílený meshi s maskou i bez ní se
  rozdělí; procedurální postavy (`low`) dál násobí barvou. `clipForBody` navíc srovná chodidla:
  svislá korekce boků z prvního snímku klipu (nejvýš 8 cm), takže tělo a figurína stojí stejně.
- **Moby a lobby:** kanec (`asset.creature_boar`) a brouk (`asset.creature_beetle`, kamenný
  krunýř = brouk × 2,2) jsou GLB tvorové načítaní líně, procedurální tvary zůstávají jako
  náhrada (`low`, chyba). Náhled postavy v lobby používá stejnou barevnou pipeline
  (`applyColorPipeline` + `defaultEnvironment`) a světla odvozená z `environment.lighting`
  (`previewLights`: klíč = barva slunce × 0,9, výplň = obloha × 1,15, chladný kontra `#a9c8ff`).
- **Napojení:** `WorldScene.updateView(camera, focus)` volá `world-view.ts` každý snímek:
  kopule následuje kameru, porost bod sledování, pak `PropLayer.updateView`. `setQuality` předá
  celou `RenderQuality` terénu, porostu i rekvizitám.

| Pole kvality           | low  | medium | high |
| ---------------------- | ---- | ------ | ---- |
| `skyDome`              | ano  | ano    | ano  |
| `shadowSoftness`       | hard | hard   | soft |
| `terrainDetail`        | ne   | ano    | ano  |
| `waterDetail`          | ne   | ano    | ano  |
| `groundCoverDensity`   | 0    | 0,5    | 1    |
| `groundCoverDistanceM` | 0    | 24     | 46   |
| `treeLodDistanceM`     | 0    | 34     | 48   |
| `roofFade`             | ne   | ano    | ano  |

## Překryvy a `Esc`

- `openOverlay({element, label, onClose})` otevře panel jako `role=dialog` s `aria-modal`,
  přesune fokus dovnitř (`[data-autofocus]` nebo první ovládací prvek), drží `Tab` uvnitř,
  zbytek označí `inert` a po zavření vrátí fokus. Překryvy tvoří zásobník (panel v herní nabídce).
- **Nadpis a tlačítka panelu jsou vždy vidět, posouvá se jen obsah mezi nimi.** Novinky, O hře, Zpětná vazba, Stáhnout aplikaci,
  nastavení chatu, nahlášení a smazání postavy proto staví `fixedShellPanel` (`ui/shell-panel.ts`): tělo dostane `.shell-panel__body`
  s tenkým posuvníkem a prolnutím okrajů (`watchScrollEdges`, stejné jako v Nastavení), hláška o chybě stojí mimo něj u tlačítek.
  Šipky, `PageUp`, `PageDown`, `Home`, `End` a mezerník posouvají tělo i s fokusem na nadpisu nebo tlačítku. Nový panel, který se
  nemusí vejít do nízkého okna nebo při velikosti rozhraní 1,4, stav stejně. Výška překryvu je v `dvh`, ne `vh`: počítá jen to, co
  nechají volné lišty prohlížeče na tabletu.
- Jediný posluchač `Esc` (`input/escape-key.ts`, `keydown` na `window` v capture fázi, bez
  modifikátorů; v textovém poli předá `textEntry`) volá `App.escape()`, které podle čisté funkce
  `escapeAction` provede první platné: zavřít horní překryv → (ve světě) zavřít herní nabídku →
  (M6) otázka na listu obchodu → soupis k prodeji → z obchodu zpět k rozhovoru → konec rozhovoru
  ([client-npc.md](client-npc.md)) → okno Úkoly (nejdřív jeho otázka) → síň slávy u totemu ([client-fame.md](client-fame.md)) → (M7) zavřít knihu dovedností (`K`) → zavřít okno postavy (`C`, `I`) → zrušit cíl → otevřít herní
  nabídku; kroky oken si od M4.20 říkají okna sama (`EscapePart`, [client-host.md](client-host.md)); na přihlášení zpět na úvodní
  obrazovku. M4.10: nabídka „Správa hry“ ([client-admin.md](client-admin.md)) je překryv, takže ji
  `Esc` zavře jako první (`escape.test.ts`). V textovém poli platí jen zavření překryvu a návrat z přihlášení, herní akce ne.
  Během rozpracovaného přihlášení nebo registrace (`authPending`) `Esc` přihlášení neopustí
  a tlačítko „Hlavní nabídka“ (do M4.9 „Zpět“) je vypnuté; pokračování požadavku navíc kontroluje navigační token (`nav`),
  takže pozdní odpověď nikdy nepřepne jinou obrazovku. Když akci provede, zastaví událost, takže
  `input/pointer.ts` ji nevidí.
- Otevřená herní nabídka vypne vstup světa (klik, výběr, `Tab`, `F`, mezerník, `W`/`A`/`S`/`D`, `X`, `C`,
  otáčení kamery),
  ale hra běží dál (MMO bez pauzy): spojení, stav i překryv smrti se dál aktualizují.
- M4.5: mapa zóny (`M`) je překryv varianty `fullscreen` bez herní nabídky. Dokud je otevřený
  jakýkoli překryv, vstup světa zpracuje jen akci `map` (mapu zavře) a podržené klávesy
  (otáčení kamery, běh) zapomene. `Esc` mapu zavře jako každý jiný překryv. Při zachytávání
  klávesy v nastavení (`input/key-capture.ts`) globální `Esc` nic nedělá: `Esc` patří
  zachytávání (zruší ho) a překryv nastavení zůstane otevřený.

- M4.10: herní nabídka má pro správce (`chat_status.role` gm/admin) položku **„Správa hry“** nad
  „Zpětná vazba“ (`GameMenuOptions.admin`, ikona `admin`); hráč ji nevidí. M4.15: položka sleduje
  roli i v otevřené nabídce (`GameMenu.setStaff`). Otevře panel
  [client-admin.md](client-admin.md); totéž klávesa `F10` (`input/admin-keys.ts`, vlastní posluchač
  na `window`, u hráče se stisk tiše ignoruje, výchozí chování prohlížeče se zruší jen když klávesa
  něco udělala).
- M4.15: Dialogy mají téměř neprůhledný podklad (`--shell-glass-solid`), ve WebKitu jinak prosvítal HUD.
  Nabídka pod otevřeným oknem je skrytá (`visibility`, shell.css) a s jeho zavřením se vrátí.
- „Zpětná vazba“ přikládá místo a pohled v číslech, nikdy obrázek (`reportContextOf` v `diagnostics/report-view.ts`, [ADR 0019](../adr/0019-bug-reports.md) dodatek). Bere se při
  otevření dialogu a dialog to hráči řekne. Kdo přidá do pohledu pole, přidá ho i do schématu, do výpisu `reports show` a do panelu správy.
- M4.15: Nastavení, „Správa hry“ i „Zpětná vazba“ se otevírají **nad** herní nabídkou, která
  zůstává otevřená pod nimi. Zavření (tlačítko, `Esc`, u správy i `F10`) vrátí hráče do nabídky
  a fokus na položku, ze které okno otevřel (`menuItem` si fokus při kliknutí bere sám, Safari ho
  tlačítku nedá). `F10` přímo ze hry otevře správu bez nabídky a zavře ji do hry. Ztráta role zavře
  panel, nabídka zůstane bez položky „Správa hry“. Dialog nad panelem správy pozná
  `App.adminDialogOpen` (počítá i nabídku pod panelem), `F10` pak nedělá nic.

## Klávesy a vstup světa (M4.5, od M4.6 WASD)

- Jediný seznam přenastavitelných akcí je `KEY_ACTIONS` v `input/keymap.ts` (sekce, druh
  `press`/`hold`, i18n název, výchozí klávesy). Klávesy jsou hodnoty `KeyboardEvent.code`
  (nezávislé na rozložení), nejvýš dvě na akci. Výchozí (od M4.6): `W`/`S` dopředu a dozadu,
  `A`/`D` úkrok doleva a doprava (pohyb vzhledem ke kameře, viz
  [client-steer](client-steer.md)), `X` zastavit (do M4.6 `S`), `R` přepnout běh a chůzi
  (od M4.16 postava běží sama, `run_hold` nemá výchozí klávesu), od M4.8 `V` sednout si / vstát,
  od M4.16 `F` a mezerník promluvit / sebrat / použít (útok je na `E` a `1`), `I` batoh, `Tab` další cíl, `←`/`→` otáčení kamery,
  `↑`/`↓` náklon (10–90°, M4.14), `C` okno postavy, `M` mapa, `Num +` a `Num −` přiblížení
  a oddálení minimapy. Myš (od M4.8 levé tlačítko na tvora útočí, pravé bez tažení interaguje,
  [client-mouse](client-mouse.md)), `Esc` a od M4.7 otevření chatu (`Enter`) jsou pevné
  (`FIXED_CONTROLS`), nejdou přiřadit ani klávesy z `RESERVED_CODES` (`Esc`, `Backspace`,
  `Enter`, `Num Enter`, Meta, F5, F11, F12, …).
- `input/world-keys.ts` (`WorldKeys`, čisté): stisk s Ctrl/Alt/Meta nebo v textovém poli se
  ignoruje (Shift je obyčejná klávesa); od M4.7 stisk v textovém poli i získání fokusu textovým
  polem (`textFocus()`, posluchač `focusin` v `bindWorldInput`) uvolní všechny držené klávesy,
  takže držené `W` při otevření chatu přes `Enter` hned pošle `steer {angle: null}` a během psaní
  nefunguje žádná herní klávesa; s otevřenou mapou (`mapOpen`, M4.14) projde jen akce `map`,
  pod jiným překryvem nic; `press` jednou na stisk (bez autorepeatu), `hold`
  trvá, dokud je některá jeho klávesa dole (`keyup`, ztráta fokusu okna, skrytí karty, změna celé
  obrazovky). M4.16: macOS neposílá puštění klávesy, dokud je držené `Cmd`, proto puštění `Cmd` uvolní
  všechny držené klávesy (totéž popisky kořisti a ceny na `Alt`). `preventDefault` jen
  u přiřazeného `Tab`, mezerníku, šipek a kláves minimapy. `bindWorldInput(viewport, target, bindings)`
  čte klávesy z nastavení při každé události, takže přenastavení platí okamžitě.
- **Mezerník (M4.16)** patří hře i tehdy, když má fokus tlačítko, na které hráč klikl nebo mu ho vrátila
  zavřená nabídka: nic se nestiskne ani neposune. Tlačítku ho nechá jen, když na ně hráč došel klávesou `Tab`
  (`input/keyboard-focus.ts`, `WorldKeyEvent.widget`). Držený mezerník akci neopakuje.
- **Dvě celé sady (M4.16):** `keySet('default' | 'classic')` = klávesy i způsob běhu, tlačítka „Výchozí klávesy“
  a „Původní klávesy“ nad tabulkou. Po převodu starého záznamu ukáže první vstup do světa jedno oznámení
  a v chatu řádky od staré klávesy k těm, které platí teď, a jen pro to, co se tomuhle hráči opravdu změnilo
  (`input/keys-notice.ts`, `App.showKeysNotice`, seznam změn `controls.keysNotice`). Tlačítko platné sady je
  stisknuté a řádek vedle něj říká, co platí (`activeKeySet`: výchozí, původní, vlastní). Klávesy, které nejsou
  v žádné sadě, by se ztratily, proto se na ně tlačítko nejdřív zeptá (`hasOwnKeys`).
- `keyLabel(code)` vrací text (písmena, číslice, interpunkce, F-klávesy) nebo i18n klíč
  `ui.keybind.key.*` (Shift, Ctrl, Alt, mezerník, Enter, Tab, Esc, šipky, numerická klávesnice
  jako `Num {key}`, neznámé jako `{code}`). Tabulka kláves v Nastavení → Ovládání
  (`keybindModel` v `settings-model.ts`, texty pevných řádků `controls-model.ts`) se generuje
  z registru a aktuálních kláves; samostatný panel Ovládání jen ke čtení M4.11 zrušil. Spodní nápovědu ovládání ve světě (`ui.hud.hint`, od M4.6
  `ui.steer.hint`) M4.9 odebral úplně; přehled zůstává v Nastavení → Ovládání.

## Běh (M4.5, ADR 0016)

- Efektivní běh = `controls.alwaysRun` (od M4.16 výchozí zapnuto) XOR podržená klávesa `run_hold`. Změnu klient pošle jako
  `set_run {run}` (nejvýš 3× za sekundu, poslední hodnota vyhrává; `RunIntentSender`), znovu po
  každé zprávě `self` (spawn, převzetí, reconnect – server záměr neukládá) a každé `move_to` nese
  `run`. `R` přepne a uloží „vždy běžet“ a ukáže `ui.run.always_on`/`always_off`.
- Rychlost rozhoduje jen server. `run_state {run, locked}` ukazuje pilulka vlevo dole
  (`ui.run.walking`/`running`/`locked`; při zamčení v boji vyhrává `locked`). `path` s
  `retimed: true` (přepnutí chůze/běhu uprostřed cesty) postava sleduje jako každou cestu,
  značka cíle zůstává.
- Animace: smyčka `run` hraje rychlostí `clamp(rychlost / run_clip_speed_mps, 0.75, 1.6)`
  (`content/visuals/characters.yaml`, `AnimRules.runClipSpeedMps`); změna o víc než 0,05 jen
  upraví `timeScale` bez restartu a prolnutí.

## Rozmístění jmenovek

Jmenovky hráčů a mobů (CSS2D) se v každém snímku rozestoupí v prostoru obrazovky, aby se moba
těsně u postavy (boj zblízka) a jeho jmenovka nekryly s jmenovkou postavy ani s bublinou chatu.
Jen klient, protokol ani simulace se nemění.

- M4.9 (§5.2): jmenovka sedícího hráče má nad jménem stavový řádek `.nameplate__status`
  (`sittingLabelKey(sitting, dead, self)`: vlastní postava „Odpočíváš“ `ui.rest.label_self`,
  ostatní hráči „Odpočívá“ `ui.rest.label_other`; vstoje a mrtvý nic, prvek je `hidden`). Zdroj
  je veřejné `PlayerState.sitting`, takže vlastní štítek odpovídá tomu, co vidí ostatní.
  `PlayerFigures.writeStatus` text přepíše jen při změně (sezení, smrt, `setSelf`) a zvýší
  `sizeKey`; jmenovka navíc přidá třídu `nameplate--resting`. Styl v `ui/styles/rest.css`
  (malá kurzíva, tlumená zlatá, stín písma jako jméno). Jmenovka sleduje sníženou hlavu sedící
  postavy (`CharacterFigure.height` odečítá pokles pózy). HUD ukazatel „Odpočíváš (regenerace
  ×3)“ zmizel.
- Pořadí ve snímku: `WorldView.frame()` → WebGL render → háček `onLabels(camera, šířka, výška)`
  ze `startRenderer` → `LabelLayer.render` (`render/label-layer.ts`, každá jmenovka světa je `WorldLabel`). Háček má kameru s maticemi aktuálního snímku.
- `NameplateDeclutter` (`render/nameplate-declutter.ts`) promítne kotvu každé zobrazené jmenovky
  (`PlayerFigures.collectNameplates()`, `MobFigures.collectNameplates()`; mob skrytý vzdáleností
  `nameplateVisible` se neúčastní, jmenovka za kamerou také ne) na obdélník v pixelech vrstvy
  (spodní střed = kotva). U moba se značkou agresivity se obdélník rozšíří o 19 px doleva
  (`AGGRO_MARKER_PX`: čtverec 12 px na `left: -16px` otočený o 45° sahá asi 18,5 px).
  Má-li hráč bublinu chatu (`ChatBubbles.anchorOf`), obdélník je sjednocení jmenovky a bubliny.
  Velikosti prvků (`offsetWidth/offsetHeight`) se čtou u nového prvku, hned po změně obsahu
  (`sizeKey` jmenovky: zobrazení nebo skrytí HP lišty při výběru cíle, přepsání úrovně, jména,
  pásma obtížnosti, značky vlastní postavy nebo (M4.9) štítku sezení) a jinak nejvýš každých 500 ms
  (`MEASURE_INTERVAL_MS`), všechna čtení před zápisy snímku. Nová bublina ještě není v DOM
  (CSS2D ji připojí až po háčku), takže v prvním snímku nemá velikost: posun vlastníka dostane
  i tak a všechny známé jmenovky si na ten jeden snímek nechají předchozí cílový posun, aby
  sousedé nezačali klesat a hned zase stoupat. Snímek nealokuje úměrně počtu jmenovek: odkazy
  na jmenovky a bubliny drží postavy, obdélníky, výsledek a pracovní pole rozmístění se
  používají znovu.
- Čistá funkce `layoutLabels` (`render/label-layout.ts`): řadí podle priority (vlastní jmenovka
  `self` 2, aktuální cíl `target` 1, ostatní 0), pak podle spodní hrany (níž na obrazovce, tedy
  blíž kameře, první), pak podle id. Umístěný obdélník se už nehne; další, který se s některým
  vodorovně překrývá, vystoupá do první volné mezery nad svou přirozenou polohou s mezerou 2 px
  (`LABEL_GAP_PX`). Kdo se s nikým nepřekrývá, zůstane na místě. Posun je nejvýš 240 px
  (`LABEL_MAX_SHIFT_PX`), v hustém davu se zbytek raději překryje. Posun nikdy nezvedne horní
  hranu obdélníku nad horní okraj vrstvy (`minTopPx: 0`); jmenovka u okraje tam zůstane a může
  se překrýt. Hystereze (`labelSortBias`): obdélník, který v minulém snímku posunutý nebyl (nebo
  je nový), má při řazení bonus 6 px (`LABEL_STICKY_PX`), posunutý se řadí podle spodní hrany,
  na kterou byl minule umístěn (bonus = minus minulý posun). Dvě jmenovky naskládané nad sebou
  (typicky dva moby nad vlastní jmenovkou v boji zblízka, oba posunuté) se tak řadí s rozdílem
  aspoň výšky obdélníku a pár pixelů kolísání je neprohodí; role si vymění, až horní přestane
  potřebovat stoupat. Složitost O(n log n) řazení + O(n² log n) v nejhorším případě, n je
  omezené AOI (desítky).
- Posun se kreslí plynule (`easeShift`: nahoru rychlostí 22/s, zpět 9/s, pod 0,5 px skok)
  vlastností CSS `translate` na prvku jmenovky (`LabelLayer` vlastní `transform`, obě se
  skládají). Bublina dostane stejnou hodnotu jako jmenovka svého vlastníka, takže zůstává nad ní.
  Jmenovka, která z rozmístění vypadne (skrytá, mimo AOI), se vrátí na své místo.
- Platí na všech úrovních kvality (`low` včetně), je levné a nemá vlastní nastavení; viditelnost
  jmenovek podle vzdálenosti (40 m) a vypnutí bublin v nastavení chatu se respektují.

## Orientační HUD, cíl a odezva (M4.5)

- `App.enterWorld` vytvoří `createNavHud` (kompas, minimapa, mapa zóny, oznámení oblasti;
  implementace v `ui/nav/`, viz [client-nav.md](client-nav.md)) s `NavSource`: vykreslená poloha
  a natočení vlastní postavy (`WorldView.selfPose()`, natočení jako ve stavu `atan2(dx, dz)`),
  úroveň z `progress`, směr kamery `wrapAngle(-rig.currentYaw)`, ostatní viditelní hráči a moby
  (jen z AOI stavu) a vybraný cíl. Prvek se vloží přes `WorldHud.mountNav`, `setZone` se volá
  po `welcome` a po načtení scény zóny, `setActive(false)` při otevřené herní nabídce nebo
  skryté kartě, `destroy()` při odchodu ze světa. Klik do minimapy otevře atlas
  (`App.toggleMap`, od M4.17 se podle map nechodí). Průvodce světem (`bakedWorldGuide()`) a úložiště pro
  prozkoumanou mapu předává `main.ts`.
- Jmenovky mobů mají třídu `nameplate--con-<pásmo>` podle `conBand(vlastní úroveň, úroveň
moba, pásma z průvodce)` (bez průvodce neutrální `even`) a značku agresivity; barva i tvar
  (▼ ● ▲ ▲▲ přes CSS `::before`) jsou v `ui/styles/controls.css`. Rámeček cíle ukazuje pásmo,
  agresivitu a cíl cíle (`MobState.targetId`: vlastní postava → `ui.target.of_target_self`,
  viditelná entita → jméno, jinak `of_target_unknown`; čistá funkce `resolveTargetOf`).
- Odezva: od M4.16 součást monitoru výkonu ([client-hud.md](client-hud.md)); Colyseus `room.ping` (protokolový
  ping, ne zpráva místnosti) každé 2 s, jen když je zapnutý. Od R2.1 se cestou k serveru a zpět ptají i plochy na zemi (`fights/round-trip.ts`, po 5 s vždy);
  SDK drží jen jednu odpověď, proto se o jeden ping na cestě dělí (`net/shared-ping.ts`).
- Spodní nápověda ovládání (`.hud__hint`, M4.5–M4.8.1) od M4.9 není.
- Velikost rozhraní: `main.ts` nastaví `--ui-scale` na `document.documentElement` (CSSOM, ne
  inline atribut) a `.hud { zoom: var(--ui-scale, 1) }`; plátno a jmenovky (CSS2D) se nemění.

## Panel „O hře“ (M4.4, od M4.8.1 nové rozložení)

Panel z herní nabídky (`ui/about-panel.ts`, volá ho `game-menu.ts` s `{t, version, close}`).
Pořadí: nadpis `ui.about.title`, dva odstavce příběhu `ui.about.story_1|2`, nadpis
`ui.about.credits_title` („Autoři“) a seznam bez odrážek `ui.about.authors.<role>` v pořadí game,
characters, creatures, buildings, textures, music, sounds, fonts (každý řádek „Role: jména“), pod ním odkazy
`ABOUT_CONTACTS` na autora hry (LinkedIn, GitHub; nové okno, aplikace je předá prohlížeči),
nadpis `ui.credits.title` a věta `ui.credits.intro`, pak vystředěná verze `ui.about.version`
a pod ní s mezerou jednoho řádku věnování `ui.about.ps`; počáteční fokus má nadpis (`tabindex=-1`,
`data-autofocus`), `Tab` vede na odkazy a na Zavřít, které zůstává vidět (viz „Překryvy a `Esc`“).
Texty skládá čistá funkce `aboutPanelModel(t, version)` (bez DOM). Seznam balíčků a odkaz na
`/CREDITS.md` zmizely (M4.8.1); soubor se dál doručuje a hlídají ho `assets:check` a E2E `look`.
Klíče `ui.about.text`, `ui.about.credits_text`, `ui.credits.line` a `ui.credits.file_hint` jsou
smazané, `RenderCatalog.packs` také.

## Nastavení

- `createSettingsStore({storage})` čte `localStorage['ronnage.settings.v1']` přes
  `parseStoredSettings` (nikdy nespadne, zachrání platné hodnoty, zbytek výchozí, novější verze →
  výchozí). `set()` validuje Zodem, uloží a oznámí odběratelům, `reset()` vrátí výchozí,
  `loaded` je stav při načtení stránky (podle něj se hlásí „projeví se po obnovení stránky“).
- **První kvalita** na zařízení, kde ji nikdo nevybral: iPad a jiné tablety a telefony „Střední“, počítače „Vysoká“, i ty s dotykovou
  obrazovkou (`firstQuality` v `settings/quality.ts`, `main.ts` ji dá storu). Uložená volba se nikdy nemění, „Obnovit vše na výchozí“ se vrací na
  první kvalitu zařízení.
- `main.ts` odebírá změny: hlasitosti → `audio.setVolumes`, kvalita → `world.applyQuality`,
  kamera → `scaleDragPixels`/`scaleYawDirection`/`scaleTiltPixels` (náklon jen citlivost, bez obrácení)
  před rigem kamery.
- **Co jde s hráčem (M4.16):** všechno kromě kvality grafiky, celé obrazovky a botů na mapě správců patří k účtu:
  [client-account-settings.md](client-account-settings.md). `main.ts` proto dává modulům `synced.storage` místo
  `localStorage`. Patička okna mlčí, dokud se ukládá k účtu; bez
  přihlášení řekne, že jen do prohlížeče, a při výpadku, že to hra zkusí znovu. Přepíná jen samotný přepínač, klik na text vedle něj nedělá nic (`ui/settings/switch-row.ts`).
- **Celá obrazovka (M4.16):** přepínač v Grafice není uložené nastavení, ukazuje skutečnost
  (`ui/fullscreen.ts`, `ui/settings/fullscreen-row.ts`; pravidla v [desktop.md](desktop.md)). Kde to prohlížeč umí
  (`navigator.keyboard.lock`), zůstane `Esc` hře, jinak celou obrazovku ukončí; nápověda to říká. Když je na celé
  obrazovce celé okno (`fills: 'window'`), `Esc` nic neukončí a nápověda jmenuje klávesu systému. Hned pod
  ním je řádek „Hra ve vlastním okně: …“ s návodem pro Safari nebo Chrome a Edge (`installHint`); jinde,
  v aplikaci a v nainstalované hře chybí (`inOwnWindow`: i ikona na ploše iPadu). Na iPadu přepínač není vůbec (`isPad`, M6.7): v Safari
  celou obrazovku ukončí tažení prstem i klávesnice.
- Kvalita `low|medium|high` (`settings/quality.ts`) mapuje na `RenderQuality` (strop pixel
  ratio, stíny, velikost stínové mapy, mlha, dohled; tabulka v M4.4.md §4.3). Vše se mění za
  běhu. Jen vyhlazování plátna (`usesCanvasAntialias`: `antialias` bez post-processingu) by
  potřebovalo obnovit stránku; od M6.2 ho žádná předvolba nepoužívá (hrany vyhlazuje
  post-processing), takže se poznámka `ui.settings.reload_note` neukazuje. M4.10 přidává `lootBeams` (paprsky nad kořistí, `low`
  ne) a `lootMotion` (pohupování a otáčení kořisti, `low` ne).
- Panel nastavení (`createSettingsPanel`) je stejný na úvodní obrazovce i v herní nabídce; každý
  posuvník zapisuje do store hned a panel se překresluje z `subscribe`, takže kulatá tlačítka
  na úvodní obrazovce i otevřený panel ukazují totéž. Otevírá ho `openShellPanel('settings',
context, variant, { tab? })` (`ShellPanel` = `settings | about`; úvodní obrazovka varianta
  `side`, herní nabídka `center`).
- **Záložky (M4.11, ADR 0043; obsah M4.15):** sloupec záložek vlevo – Grafika (tři karty kvality
  s popisem, poznámka o obnovení stránky, „Šetřit baterii“, celá obrazovka s návodem k instalaci, monitor výkonu), Zvuk (stav zvuku s tlačítkem, šest hlasitostí se
  ztlumením), Rozhraní (velikost rozhraní, stavový panel, kompas, minimapa, otáčení minimapy, skrytá přilba (M6.5)
  | klávesy oken jen ke čtení), Ovládání (pod prsty nejdřív karta „Prsty“, [client-touch.md](client-touch.md#texty), pak Vždy běžet, Automaticky sbírat kořist, Po zabití přejít na dalšího útočníka, Útok levým
  tlačítkem, Průvodce prvními kroky | Výchozí a Původní klávesy, tabulka kláves, pevné ovládání) a Kamera
  (citlivost, obrácení, dotáčení | klávesy kamery jen ke čtení).
  `ui/settings/settings-tabs.ts` je čistý modul: pořadí a popisky (`SETTINGS_TABS`,
  `SETTINGS_TAB_LABEL_KEYS` = dosavadní názvy sekcí, seznam má jméno `ui.settings_tabs.label`),
  navigace klávesami `tabKeyTarget` (šipky obou os dokola, `Home`/`End`) a paměť poslední záložky
  na relaci stránky (`rememberedSettingsTab`, `openingSettingsTab(initialTab)`; nic se neukládá,
  úvodní obrazovka i herní nabídka ji sdílí). DOM (`settings-panel.ts`): `role=tablist`
  s `aria-orientation`, záložky `button[role=tab]` s putujícím `tabindex` a automatickou aktivací
  (`data-testid=settings-tab-<id>`), panely `role=tabpanel` s `tabindex=0` a `aria-labelledby`
  (`data-testid=settings-panel-<id>`). Vybraná záložka má `data-autofocus` (fokus po otevření);
  fokus, který přijde na nevybranou záložku zvenku (zalomení pastičky fokusu), se vrátí na
  vybranou. Panely se postaví jednou a přepíná se jen `hidden`; přepnutí zruší rozběhnuté
  zachytávání klávesy (`ControlsSettingsSection.cancelCapture`, bez přesunu fokusu) a posune panely
  nahoru. Patička (poznámka o ukládání, „Obnovit vše na výchozí“ – druhé kolo doladění pojmenovalo
  rozsah, vrací všechny záložky; klávesy mají vlastní „Výchozí klávesy“ – a Zavřít) je společná.
  **Co se nevejde (M4.15):** panel má vždy viditelný tenký posuvník a na okraji, za kterým je další obsah,
  se prolíná do ztracena (`scrollEdges`, `data-more`). `Enter` a `Esc` jsou v přehledech klávesy jako ostatní.
  **Rozměry a rozvržení (M4.15):** okno má `min(1460px, 92vw)` × `min(700px, 86dvh)` (děleno
  `--ui-scale`), pro všechny záložky stejně, takže při přepnutí neskáče; posouvají se jen panely.
  Na úvodní obrazovce (varianta `side`) nechává od šířky 1500 px místo hlavní nabídce a 100 px nahoře
  a dole (kulatá tlačítka vpravo nahoře), pod 1500 px nabídku zakryje a kulatá tlačítka se skryjí.
  Záložka je sloupec karet (`settingsCard`) nebo dva sloupce (`settingsColumns`, vedle sebe od 1000 px
  šířky panelu, container query `settings`); žádná záložka nemá víc než asi 35 % prázdné plochy.
  Zaškrtávátka jsou přepínače na konci řádku (přepíná jen samotný přepínač, řádek je vysoký aspoň 44 px), nápověda
  je pod nimi. Klávesy jen ke čtení (`createKeyOverview`, model `keyOverviewModel`) mají tlačítko
  „Změnit klávesy“, které přejde na Ovládání. Pod 620 px je seznam záložek jedna vodorovná řada
  posouvaná do strany (`ResizeObserver` přepne `aria-orientation`, `select` vybranou záložku posune do
  zorného pole), pod 440 px se řádky skládají pod sebe. Vybraná záložka je zlatá značka na okraji a tón
  pozadí; obrys (1 px) jen při fokusu z klávesnice. Nadpis sekce (`legend`) je jen pro čtečky, viditelný
  nadpis panelu (`h3.settings__tab-heading`) naopak jen pro oči.
  Pruh nápovědy kláves úvodní obrazovky (`.hintbar`) se pod otevřeným nastavením skryje (popisuje
  hlavní nabídku, ne záložky). Styly `ui/styles/settings-tabs.css`.
- **Pole `interface.showStatus` (M4.11, nastavení dál v6):** „Zobrazovat stavový panel“ jako první
  přepínač záložky Rozhraní s nápovědou (`ui.status_box.setting_hint`, `aria-describedby`,
  `data-testid=setting-showStatus`). Výchozí `true`; `salvageInterface` doplní chybějící nebo
  nesmyslnou hodnotu výchozí, takže uložený záznam v6 bez pole se načte se zobrazeným panelem
  a verze se nezvyšuje. HUD ho čte v `App` (viz [client-hud](client-hud.md)).
- **Nastavení v7 (M4.16, aktuální):** stejný klíč, `version` 7. `migrateBindingsToV7` přesune jen akce, které jsou
  přesně na staré výchozí klávese (`PRE_M416_DEFAULTS`): `pickup` na `F` a mezerník, `attack` bez klávesy,
  `inventory` přidá `B`, `run_hold` bez klávesy; klávesu, kterou používá jiná akce, přeskočí. Kdo měl „Vždy běžet“
  zapnuté sám, tomu `Shift` zůstane. `alwaysRun` se zapne, `controls.keysNotice` si pamatuje, co se změnilo, dokud to hráč nedostane řečeno, a záznam se hned
  uloží. **Dvě karty (M4.16):** `reread()` převezme zápis jiné karty (událost `storage`) a `set()` zapíše jen to, co
  se liší od toho, co stránka znala, takže stará karta nevrátí staré hodnoty. `interface.monitor` nahrazuje `graphics.showFps` a `interface.showPing`; zapne se jen tomu, kdo měl FPS
  (odezva byla výchozí, takže o přání nic neříká).
  **M4.18, bez nové verze:** `giveAttackItsKey` dá útoku `E` (kameře jen šipky) hráči, který má pořád přesně klávesy prvního vydání
  s v7 (útok bez klávesy, kamera na `Q` a `E`); platí při načtení i pro klávesy z účtu, nic ručně změněného nepřepíše. Oznámení má
  řádek o útoku (`attack_key`, bez „dřív F“) i o kameře (`camera`: „dřív Q a E“) ([ADR 0072](../adr/0072-basic-actions-default-bar.md)).
- **Nastavení v6 (M4.10, předchozí; sdílené se souběžným M4.9):** stejný klíč `ronnage.settings.v1`,
  `version` 6, nové pole `controls.autoLoot` („Automaticky sbírat kořist“ v sekci Ovládání, výchozí
  zapnuto, nápověda s poloměrem z katalogu předmětů) a akce `admin_menu` (sekce Rozhraní, výchozí
  `F10`, štítek `ui.keybind.action.admin_menu`, na konci `KEY_ACTION_IDS`). Migrace je samostatná
  funkce `migrateM410ToV6` (běží v `salvageControls` jako poslední): `autoLoot` = uložená hodnota,
  jinak zapnuto; `admin_menu` dostane `F10`, jen když ji nepoužívá jiná akce. Po sloučení s M4.9
  (jeho krok přidává `hotbar_6`…`hotbar_10`) poběží oba kroky v jedné migraci v5 → v6 (nejdřív
  M4.9), `SETTINGS_VERSION` zůstává 6 (poznámka v `settings-schema.ts`).
- **Nastavení v5 (M7, předchozí verze):** stejný klíč `ronnage.settings.v1`, `version` 5, nové akce
  `hotbar_1`…`hotbar_5` (1–5), `target_attacker` (T) a `skill_book` (K). Migrace
  (`migrateBindingsToV5`): záznam s klávesami dostane každou novou klávesu, jen když ji
  nepoužívá jiná akce (jinak zůstane prázdná, žádný konflikt). Podrobnosti v
  [client-skills](client-skills.md).
- **Nastavení v4 (M4.8, předchozí verze):** stejný klíč `ronnage.settings.v1`, `version` 4, nové pole
  `controls.clickAttack` (`instant` výchozí = levé tlačítko na tvora hned útočí, `second_click` =
  první kliknutí vybere, útočí až kliknutí na vybraného tvora; volba „Útok levým tlačítkem“
  v sekci Ovládání) a akce `sit` (výchozí `V`). Migrace (`migrateBindingsToV4` v
  `settings-store.ts`): záznam v1–v3 s klávesami dostane `V` pro `sit`, jen když `V` nepoužívá
  jiná akce (jinak zůstane prázdná, žádný konflikt); záznam v1/v2 projde nejdřív migrací na v3.
  Neplatné `clickAttack` → výchozí. Podrobnosti v [client-mouse](client-mouse.md).
- **Nastavení v3 (M4.6, předchozí verze):** stejný klíč `ronnage.settings.v1`, `version` 3, nové pole
  `camera.autoFollow` (dotáčení kamery za postavou, výchozí ano) a migrace kláves z v2
  (`migrateBindingsToV3`: výchozí `S` = zastavit se přesune na `X`, WASD dostanou výchozí
  klávesy, jen když je nepoužívá jiná akce). Podrobnosti v [client-steer](client-steer.md).
- **Nastavení v2 (M4.5, předchozí verze):** sekce `controls` (`bindings` – dvě klávesy na akci z registru,
  `alwaysRun`) a `interface` (`uiScale` 0,8–1,4 po 0,05, `showCompass`, `showMinimap`,
  `minimapRotate`, `minimapZoom` – index do `MINIMAP_ZOOM_RADII_M`, `showPing`). Klíč úložiště
  zůstává `ronnage.settings.v1`; záznam v1 si ponechá zvuk, grafiku a kameru a nové sekce dostane
  výchozí (migrace v `parseStoredSettings`). Neplatná dvojice kláves jedné akce → výchozí klávesy
  té akce.
- **Ovládání v panelu nastavení** (`controls-section.ts`): „Vždy běžet“, tabulka kláves po
  sekcích (pevné ovládání jen ke čtení), u každé akce dvě tlačítka. Klik spustí zachytávání
  (`ui.keybind.press_key`): další stisk (posluchač v capture fázi, událost se spotřebuje) se
  přiřadí; `Esc` zruší, `Backspace` klávesu odebere, rezervovaná klávesa nebo Ctrl/Alt ukáže
  `ui.keybind.reserved`, klávesa jiné akce nabídne „Prohodit“ / „Zrušit“
  (`ui.keybind.conflict`). Stisky s Ctrl/Alt/Meta jdou dál prohlížeči. „Výchozí klávesy“ a „Původní klávesy“
  nastaví celou sadu i způsob běhu (`withKeySet`). Pravidla jsou čistý automat `idle → capturing → conflict → idle`
  (`startCapture`, `captureKey`, `resolveConflict`) v `settings-model.ts`.
- **Rozhraní:** posuvník velikosti rozhraní (projeví se po puštění, protože se zvětšuje i panel)
  a přepínače stavového panelu (M4.11, s nápovědou), kompasu, minimapy a otáčení minimapy. Přepínače jsou v `INTERFACE_TOGGLES` (`settings-model.ts`, volitelné `hintKey`).

### Když počítač nestíhá

Počítač začíná na „Vysoké“. Když ji neutáhne, hra mu nabídne nižší kvalitu jednou větou, jedním tlačítkem a malým × (`features/quality-offer`,
`ui/quality-offer/`). **Sama nikdy nic nepřepne.** Prsty mají vlastní nabídku s jinými pravidly i slovy ([client-touch.md](client-touch.md#rychlost)).

- **Kdy je počítač pomalý** (`render/slow-picture.ts`, čistá třída, krmí ji `renderer.ts`, čte se `WorldView.picture.slowRate`): měří se po sekundách a jen skutečná hra. Načítání, clona, atlas, klid
  a nabídka se nepočítají, sekunda se zásekem nad 0,2 s také ne. Rozhoduje se až na nejmenší velikosti obrazu (0,75), kde už pomůže jen kvalita.
  Pod 42 snímky se sekundy sčítají, pod 33 platí každá 2,5×, sekunda se 42 a víc ubere dvojnásobek. Dvacet nasčítaných = pomalý. Kdo má do 30 snímků, uvidí nabídku asi po 12 až 20 s hry,
  kdo má kolem 35, asi po 25 s, kdo má kolem 45 a víc, nikdy. Změna kvality, skok na mapě i nový vstup začínají od nuly.
  Se zapnutým „Šetřit baterii“ platí poloviční hranice, 21 a 16,5.
- **Bez grafické karty** má každý snímek přes 0,1 s. To není zásek, ale rychlost hry, a počítá se při každé velikosti obrazu.
- **Držené snímky** (obrazovka 24 až 30 Hz, prohlížeč nebo ovladač, který šetří baterii) mají stejně dlouhé kroky a žádný kratší. Takové sekundy ubírají, protože nižší kvalita by nic nepřinesla.
  Počítač, který jen nestíhá, má každou sekundu nebo dvě i krátký krok. Když je stránka sama zaneprázdněná déle než 1/60 s na snímek, drží snímky ona, a pomalý je. Počítač, který drží přesně 30
  a nikdy neuhne, nabídku nedostane: od drženého ho poznat nejde.
- **Kterou kvalitu** (`offeredQuality` v `settings/quality.ts`): o stupeň nižší, a když by ani ta nedala 30 snímků, rovnou „Nízkou“. Počítá se ze změřených poměrů (`PICTURE_COST`) a z počtu bodů:
  na hustém displeji kreslí „Vysoká“ až 2,25× víc bodů, takže tam stupeň pomůže víc. S jedním bodem na bod stránky je hranice asi 23 snímků, s 1,5 a víc asi 12. Po přijetí se měří znovu, takže i „Střední“ se může zeptat.
- **Kdy se neukáže:** v boji, po smrti, pod nabídkou, s otevřeným velkým oknem a pod věncem úkolu čeká. Nebere fokus ani klávesu.
  Pod prsty se nová neukáže, ale ta, která už stojí, zůstane: na notebooku s dotykovou obrazovkou může být první ťuknutí právě na její tlačítko.
- **Jednou pro každou kvalitu a zařízení** (`ronnage.slow.v1`, seznam kvalit s čárkami, `settings/quality-answers.ts`). Na kvalitu, kterou si hráč vybral sám, se neptá: `rememberChosenQuality` obaluje
  store v `main.ts` a zapíše každou změnu, kterou neudělalo tlačítko nabídky, ať přišla odkudkoli. Uložená kvalita jiná než první kvalita zařízení platí také za vybranou. Nový kód, který kvalitu mění sám, proto
  volá `takeOfferedQuality`, jinak by se zapsala jako volba hráče.
- **Místo** je místo krátkých oznámení (`.hud__toast`), posouvají ji tytéž bannery i rámeček cíle a oznámení jdou pod ni. Šířka nechá volnou kartu prvních kroků; v úzkém HUD má tlačítko vlastní řádek.

### Šetřit baterii

Přepínač v záložce Grafika pod kvalitou (`graphics.saveBattery`, `data-testid=setting-saving`), výchozí vypnutý, zůstává v zařízení jako kvalita. Vypnutý nemění nic. Zapnutý
(`renderQualityOf` v `settings/quality.ts`):

- **30 snímků za sekundu** (`RenderQuality.maxFps` → `util/frame-pace.ts`): obraz, lišty, minimapa i atlas odpovídají na tatáž volání obrazovky, takže prohlížeč nemá mezi nimi co skládat. Kroky
  jsou stejně dlouhé: na 60 Hz každé druhé volání, na 120 Hz každé čtvrté, s úsporným režimem iPadu (30 Hz) všechna. Rytmus se řídí skutečnými
  voláními, protože obrazovka nemá přesně 60 Hz: s vlastními hodinami by se kroky každých pár vteřin rozešly. Kdo ve světě kreslí vlastní smyčkou, ptá se `isFrameDue(timestamp)`.
- **nejvýš jeden bod obrazu na bod stránky** (tablet jinak smí 1,25, „Vysoká“ 1,5) a **bez stínů mraků**,
- bez rozmazání pod panely HUD a bez houpání značek nad lidmi (`html.saves-battery`): nekonečná animace by držela stránku vzhůru i mezi snímky.

Pohyb, předpověď kláves, plochy na zemi a boj se počítají z času, ne ze snímků, proto se nemění. `DynamicResolution` měří proti polovičnímu cíli: 30 snímků není
pomalý obraz, takže se nezmenší ani nenabídne nižší kvalita; zmenší se až pod 25. „Monitor výkonu“ u obrazu píše „šetří baterii“. Text nikdy neslibuje hodiny.

### Klid

Když se nic neděje, kreslí se méně často, i bez přepínače a na každém zařízení (`features/calm`, pravidla v čistém `calm.ts`). Čísla jsou v `RenderQuality`:
po `calmAfterS` (3 s) stačí `calmFps` 30 snímků, se „Šetřit baterii“ 15.

- **Klid** = stojí postava i kamera, nikdo se ničeho nedotkl (prst, myš, kolečko, klávesa; co je stisknuté, platí, dokud se nepustí), nikdo na dohled nebojuje (tvor bez cíle,
  nikdo nesesílá), na zemi neleží žádná plocha, neběží vlastní souboj, nestojí načítací obrazovka ani clona (svět se staví po snímcích) a nepřišla rána, cesta ani jiný vlastní záměr. Vybraný cíl jiného hráče nic neznamená.
- **Zpátky hned:** dotek, klávesa, rána, plocha i sesílání volají `easeFrames(null)` přímo v události, takže už příští volání obrazovky je obraz. Změřeno 24 doteků: do 29 ms
  a žádný krok nebyl delší než kroky v klidu. V boji se nevynechá nic (931 z 931 volání).
- **Pod nabídkou, panelem a vedle velkého okna** stačí `coveredFps` 30 hned, i když postava jde nebo hráč kliká; v boji a 3 s po něm nikdy. Které okno to je, funkce neví
  (`Windows.largeOpen`, `ready()`). Atlas má dál vlastní pravidlo (`world-occlusion.ts`, svět 5 snímků, mapa naplno).
- Mění se jen takt. Voda, oheň i mraky se počítají z času. `DynamicResolution` v klidu neměří (`hold`), „Monitor výkonu“ píše „klid: 30 FPS“ a nejhorší snímky nečervená.
- Takt má dva hlasy, nižší platí: nastavení (`setFrameCap`) a klid (`easeFrames`, volá ho jen tato funkce). Nová věc, na které je pomalejší obraz vidět, patří do `calm.ts`;
  funkce, která ukazuje něco běžícího, zatímco postava jen stojí, si plný počet vezme sama: `ctx.find(PACE)?.keep(ms)` (`features/calm/public.ts`, dnes kruh před svezením proudem).

## Zvuk

- Aplikace mluví se zvukem jen přes rozhraní `GameAudio` (`audio/types.ts`); bez Web Audio
  a v testech je to tichá `createNullGameAudio()`.
- Graf: `destination ← master ← {music, sfx, ui, ambient, voice}` (GainNode; `music` a `ambient` jdou přes vlastní uzel ztlumení, který
  je stáhne, když někdo mluví: [client-voice.md](client-voice.md)); hlasitost v procentech se
  převádí kvadraticky, ztlumení = 0, změny s krátkým náběhem (bez lupnutí).
- **Odemčení a návrat zvuku (M4.15, ověřeno ve WebKitu i Chrome):** `AudioContext` vzniká až v události
  s aktivací uživatele (`isTrusted`, `navigator.userActivation.isActive`; `Esc` se nepočítá nikdy).
  Posluchače `pointerdown`, `pointerup`, `click`, `touchend` a `keydown` zůstávají na `window` po celou
  dobu stránky a obnoví kontext v **každém** stavu kromě `running` a `closed`: Safari má navíc stav
  `interrupted` (odmítnuté spuštění, spánek, zvuk jiné aplikace). Po prvním odemčení zkouší klient
  obnovu i sám (změna stavu, `visibilitychange`, `pageshow`, `focus`; nejvýš jednou za sekundu a jen
  ve viditelné stránce). Kontext, který po gestu do 1,5 s neběží nebo mu 2 s stojí hodiny, nahradí
  další gesto novým (nejvýš jednou za 10 s; dekódované soubory zůstávají). Dokud zvuk nejde, krátké
  zvuky se zahazují, aby se po návratu nepřehrály najednou.
- `GameAudio.state` (`locked` | `running` | `unavailable`) a `onStateChange` říkají, co dělá prohlížeč.
  Spolu s hlavní hlasitostí z toho `soundButtonState` skládá stav tlačítka zvuku: vypnutý, čeká na
  kliknutí (reproduktor bez vln se značkou přehrání, zlatý pulz), zapnutý, nedostupný. Jedno tlačítko (`createSoundButton`) je ve světě vpravo
  od „Herní nabídka“ (`WorldHud.mountTopRow`, `data-testid=hud-sound`), na úvodní obrazovce
  (kulaté) a v záložce Zvuk. Klik přepíná `audio.master.muted` (při hlasitosti 0 vrátí výchozí 80);
  ve stavu „čeká“ nastavení nemění, odemkne samotné kliknutí.
- Hudba: kontexty `title`, `lobby`, `town`, `field`, `combat` s prolínáním (`crossfade_s`). Ve
  světě rozhoduje `music-director.ts`: město = kterékoli sídlo z `townSpots` (`town-bounds.ts`): startovní město = obdélník kolem
  zdí a bran mapy (půdorys otočený podle `rot`; bez nich kruh `town_fallback_radius_m` kolem spawnu),
  ostatní sídla (M6.3) = obdélník své oblasti `town` s hysterezí `town_padding_m`; sídlo s nábřežím má
  kontext `port` (bez něj v manifestu hraje `town`); jinak pole;
  boj = auto-útok nebo vlastní zásah v posledních `combat_linger_s` sekundách; smrt boj ukončí.
  Okolí (ambient) hraje podle místa.
- Krátké zvuky: `combat_events` → `hit`, `crit`, `miss`, při zabití navíc `death`, žhavá země `burn` (M4.18: nejvýš jeden na zprávu, nespustí
  bojovou hudbu; je to zpomalený `miss`, nepovinné `rate` položky v `content/audio.yaml`); tlumí se
  vzdáleností od vlastní postavy (plně do `sfx_ref_distance_m`, ticho od `sfx_max_distance_m`),
  vlastní boj hraje vždy naplno. Cizí boj se navíc posouvá do stran podle natočení kamery
  (`listenerYaw` z `main.ts` = `world.rig.currentYaw`, ±0,8). Nejvýš `max_voices_per_sfx` hlasů
  jednoho zvuku najednou. Vlastní smrt hraje jen `player_death` (ne `death`). Krátký zvuk, jehož
  soubor se teprve načítá, se zahodí (efekty se načítají hned po odemčení, ty s `late: true` až `late_load_s` po vstupu do zóny).
  R2.1: `skills` v `content/audio.yaml` říká, jak zní která dovednost: `hit` místo obyčejného zásahu (jednou za rozmach, i když zasáhne víc tvorů),
  `lay` když se objeví její plocha nebo past, `land` když udeří, `gain` když se zavře vlastní štít (`GameAudio.skillSound`, na místě tlumené jako rána).
  `cast_broken` hraje `soundAt`, ránu, kterou celou vzal štít, `absorb`.
  P1: `setSurf(podíl | null)` mění hlasitost smyčky přístavu podle vody a `seaTone(bell|clank|creak, místo)` hraje zvon, řetěz a loď spočítané v kódu (`audio/sea-tones.ts`, bez souborů, [client-tide.md](client-tide.md#zvuky)).
  M6.1: `quest_accept|progress|complete|chapter`; `levelUp()` čeká na konec melodie splněného úkolu.
  UI: klik, najetí na velké položky nabídky, otevření a zavření nabídky; `level_up`,
  `player_death`.
- Tvorové mají vlastní hlasy pod obyčejnou ránou: `creatures` v `content/audio.yaml`, `GameAudio.loadFiles` a `fileAt` ([client-creatures.md](client-creatures.md)).
- Soubory: `content/audio.yaml` (id → cesta pod `apps/client/public/audio/`, hlasitost 0–1,
  pravidla v sekundách a metrech) → nepovinná část bundlu `audio` → Vite define
  `__AUDIO_MANIFEST__`. Chybějící (404, HTML) nebo nedekódovatelný soubor se jednou zaloguje
  (`console.debug`, `[audio] missing <cesta>`) a už se nezkouší; stažení, které selhalo (síť, 5xx), se
  zkusí znovu po 30 s. Hra bez zvuků funguje.

## Jak přidat zvuk

1. Nové id přidej do `SFX_IDS` (nebo kontext do `MUSIC_CONTEXTS` / `AMBIENT_IDS`)
   v `packages/content-schema/src/audio.ts`. Schéma vyžaduje přesně tyto klíče, takže je doplň
   i do `content/audio.yaml` (soubor, hlasitost, u efektu sběrnici `sfx` nebo `ui`).
2. Soubor ulož pod `apps/client/public/audio/` (malá písmena, `_`/`-`, přípona
   `ogg|opus|mp3|m4a|wav|webm`); bez souboru zůstane zvuk tichý.
3. Spouštěč přidej do implementace `GameAudio` (`audio/sfx.ts` nebo `game-audio.ts`), případně
   novou metodu do rozhraní a volání do `app.ts`. Tichá implementace (`null-audio.ts`) dostane
   prázdnou metodu.
4. Testy s falešným `AudioContext` (`audio/testing/`) a `pnpm content:check`.

Přidání zvuku je aditivní změna nepovinné části bundlu; `CONTENT_FORMAT_VERSION` se kvůli ní
nezvyšuje (změnu zapiš do `docs/CONTRACTS.md`).

## Jak přidat nastavení

1. Pole přidej do `ClientSettingsSchema` a `DEFAULT_SETTINGS` (`settings/settings-schema.ts`).
   Změna tvaru znamená novou `version` s migrací ze staré verze v `settings-store.ts`
   (`parseStoredSettings`), aby hráči o uložené nastavení nepřišli.
2. Záchranu hodnoty (rozsah, výčet) doplň do `parseStoredSettings` a testů.
3. Ovládací prvek a čistý pomocník (`withXxx`) přidej do `ui/settings/settings-panel.ts`
   (nebo `controls-section.ts`) a `settings-model.ts`, do sekce té záložky, kam patří (od M4.11
   každá sekce = záložka; nová záložka = položka v `SETTINGS_TABS` a jejích popiscích, test
   v `settings-tabs.test.ts`). Texty patří do nového bloku `content/i18n/cs.yaml` a klíče do
   seznamu povinných klíčů milníku (dříve `SHELL_I18N_KEYS` v
   `tools/content-build/src/shell-i18n-keys.ts`).
4. Projevení změny zapoj v `main.ts` přes `settings.subscribe`.
5. Rozhodni, jestli pole patří k účtu (`controls`, `camera`, `audio`, skoro celé `interface`). Pak zvyš číslo jeho části v
   `SECTION_FORMATS` ([client-account-settings.md](client-account-settings.md)).

## Jak přidat obrazovku nebo panel

1. Obrazovku napiš jako funkci `createXxxScreen(options) → Screen` v `ui/screens/` (DOM přes
   `ui/dom.ts`, nikdy `innerHTML` ani inline atribut `style`; prvek s `data-autofocus` dostane
   fokus). Uvolni prostředky v `destroy()`.
2. Přidej jméno do `ScreenName` v `app.ts`, prezentaci (pozadí, hudba, kreslení světa) do
   `screenPresentation` s testem a navigaci do `App`.
3. Panel přes celou obrazovku otevírej přes `openOverlay`; `Esc` ho zavře sám. Okno ve
   světě, které není překryv, dá hostiteli `WindowPart` a krok `Esc` ([client-host.md](client-host.md)). Sdílený panel úvodní obrazovky a herní nabídky přidej do
   `ShellPanel` a `openShellPanel` v `ui/game-menu.ts`.
4. Texty jen přes i18n klíče v nových blocích `cs.yaml` (česky, genderově neutrálně, tři
   plurálové tvary), styly ve vlastním souboru `ui/styles/*.css` s tokeny z `hud.css`
   a viditelným `:focus-visible`.

## Testy

Čisté moduly mají testy vedle kódu (`*.test.ts`, projekt `client`): `lobby-model`,
`character-preview` (otáčení, tažení, pixel ratio, kamera), `character-model` (primitiva,
barva, uvolnění), `escape`, `screen-presentation`, `controls-model`, `settings-store`, `quality`,
`camera-input`, `settings-model`, `escape-key` a zvuk (`game-audio`, `speech`,
`music-director`, `sfx`, `town-bounds`). M4.3: `asset-registry` (falešný loader), `anim-state`,
`animator`, `appearance-render`, `character-figure`, `creature-figure`, `terrain-material`
(váhy povrchů), `prop-placement`/`prop-layer`, `appearance-model`, `about-panel`, `quality`.
M4.5: `keymap` (konflikty, mapa kódů, popisky kláves), `world-keys` (stisk/držení, překryv,
modifikátory, XOR běhu), `run-intent` (slučování `set_run`), `keybind-model` (zachytávání,
konflikt, prohození, výchozí), `controls-model` (generovaný seznam, klíče existují v `cs.yaml`),
`target-model` (cíl cíle, pásma), `run-pill`, `anim-state` (rychlost klipu běhu),
`escape` (mapa), `escape-key` (zachytávání), `connection` (`run_state`, `retimed`, ping).
M4.3.1: `lighting` (tónování, směr slunce, přichycení stínu, poloměr PCF), `sky` (barva oblohy,
kopule), `terrain-material` (plán detailu, počet vzorků ≤ 16, hladké normály), `terrain`
(detail a shaderová voda podle kvality), `water-material` (hloubka u břehu, geometrie, brod),
`ground-cover` (determinismus, druhy povrchu, odstup, prořídnutí, instancování),
`world-scene` (světla, mlha, kopule, stíny, porost jen s hustotou > 0); pomocné
`world/fake-environment.ts`. Jmenovky: `label-layout` (překryv, priorita vlastní jmenovky a cíle,
volná mezera, strop posunu, horní okraj, nezávislost na pořadí, hystereze včetně dvou
posunutých jmenovek s kolísající výškou, plynulý posun, opakované použití výsledku) a
`nameplate-declutter` (three.js kamera bez DOM s falešnými prvky: posun moba u postavy, bublina
s vlastníkem, bublina zvedne cizí jmenovku, návrat skrytých, čekání na velikost, dva kolísající
moby nad postavou se neprohazují, horní okraj, nová bublina bez velikosti, nové měření po změně
`sizeKey`, šířka značky agresivity, žádné odkazy mezi snímky).
`shell-panel` (Novinky: nejvýš jedno otevřené vydání, tlačítko mimo posouvaný seznam, klávesy posouvání).
M4.8.1: `about-panel` (pořadí textů, žádné zrušené klíče, klíče v `cs.yaml`, řádky autorů
z katalogu), `combat-hud` (od M4.9 runové krystaly místo koulí, lišta akcí, model nízkých životů, styl útoku podle třídy),
`chat-collapse`, `anim-state` (strop 1,8).
M4.9: `lobby-model` (0–3 postavy, `lobbyCreateEntry`, počítadlo), `title-screen`
(`titleAccountLine`, pravidlo `.title__account` v `shell.css`), `rest-model` (štítek sezení,
nápověda „Nejdřív vstaň“, `StandFirstHintGate`).
M4.14: `lobby-model` (dvě obrazovky, volná místa, název zóny), `appearance-model` (skupiny a sloupce
voleb), `character-preview` (záběr lobby). Rozvržení, pořadí fokusu a chybové stavy se ověřily
v headless Chrome (M4.14.md §5).
M4.11: `settings-tabs` (pořadí a povinné popisky, šipky obou os dokola, `Home`/`End`, paměť na
relaci stránky, `initialTab` přebije paměť), `settings-model` (stavový panel jako první přepínač
s nápovědou), `settings-store` (`showStatus`: chybí → `true`, `false` zůstane, nesmysl → `true`,
starší záznam), `controls-model` (texty tabulky kláves, žádné klíče zrušeného panelu, klíče
v `cs.yaml`), `title-screen` (bez položky Ovládání), `lobby-model` (dostupnost mazání, poznámka
plného účtu). Záložky (klávesnice, paměť, zrušení zachytávání, úzký pás) se ověřily v headless
Chrome (M4.11.md §14).
M4.16: `account-settings`, `fullscreen` (skutečný stav, zámek `Esc`, okno aplikace, návod k instalaci),
`keyboard-focus`, `keys-notice`, `inventory-keys` (držený mezerník, tlačítko z klávesnice), `dialogue-window` (odpověď
klávesou). Klávesy a rozhovor se ověřily ve hře v Chrome i v systémovém WebKitu.
M4.15: `game-audio` (aktivace, `Esc`, `interrupted`, životnost posluchačů, obnova bez gesta, výměna
mrtvého kontextu, opakování stažení), `sound-model`, `sound-button` (stisk, který zvuk odemkne,
neztlumí), `game-menu` (nabídka zůstává pod dialogy, změna role), `settings-model`
(`keyOverviewModel`), `heading-font-css` (rodina nadpisů je registrovaná a přednačtená). Zvuk se navíc
ověřil v systémovém WebKitu a v Chrome, šířky nadpisů při 1024, 1280 a 1920 px a měřítku 0,8 / 1 / 1,3.
Vzhled a WebGL se ověřují v prohlížeči podle M4.4.md §14.2 a M4.3.md §13.2.
Dotyk: `browser-gestures` (dva prsty, návrat stránky po psaní, označování v `hud.css`), `icon-sign-in` (token ze Safari se nepoužije, manifest),
`quality` a `settings-store` (první kvalita). Skutečné Safari iPadu ukáže jen simulátor nebo iPad.

## Omezení

- Myš a `Esc` přenastavit nejde,
  kombinace s Ctrl/Alt/Meta také ne. Samostatný klip sprintu není (běh = zrychlený klip `run`).
- Dva WebGL kontexty současně jen v lobby (náhled); svět se mezitím nekreslí.
- Od M4.11 jde postavu smazat (měkce, bez obnovení pro hráče, ADR 0042); přejmenovat ji nejde.
  Dvě postavy jednoho účtu mohou být ve světě zároveň (dvě karty).
- M4.11: poslední záložka nastavení se pamatuje jen do obnovení stránky. Chat nemá záložku
  (jeho nastavení zůstává v ozubeném kolečku panelu chatu).
- Vzhled jde zvolit jen při založení postavy. Modely mají vlk, pavouk (lesní snovač) a krysa
  (polní ušák); kanec, brouci a kamenný krunýř jsou procedurální.
- Bez WebGL náhled v lobby nefunguje (jen text).
- Rozmístění jmenovek posouvá jen nahoru (ne do stran), plovoucí čísla poškození se
  nerozestupují (krátce překryjí jmenovku). V davu nad strop 240 px a u horního okraje
  obrazovky se jmenovky překrývají. Změna velikosti bubliny (např. text zalomený jinak po
  změně měřítka) se projeví nejpozději do 500 ms.
- M4.3.1: měkké stíny jsou jen širší PCF (three r187 nemá PCFSoft ani levné VSM bez dalšího
  průchodu), bez ambient occlusion. Pobřeží potoka kopíruje mřížku 1 m (schodovité hrany),
  pěna je zakrývá jen částečně. Porost se přestavuje po půl buňce, okraj okna se proto posouvá
  skokem (zmenšování na okraji ho skrývá). Akvarelové textury trávy a hlíny jsou samy o sobě
  měkké; detail je přidává jen zrnem a porostem.
