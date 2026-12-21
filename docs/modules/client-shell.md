# Klientská skořápka (`apps/client`, M4.4, vykreslování a assety M4.3)

> Nejde o herní modul simulace (`packages/sim`), ale o architekturu klienta kolem 3D světa:
> obrazovky, překryvy, klávesa `Esc`, nastavení, kvalita grafiky, zvuk a náhled postavy v lobby.
> Specifikace: [docs/milestones/M4.4.md](../milestones/M4.4.md), rozhodnutí:
> [ADR 0013](../adr/0013-client-shell-settings-audio.md), kontrakty:
> [docs/CONTRACTS.md](../CONTRACTS.md) (oddíl „M4.4 contracts“). M4.3 přidal modely postav,
> mobů a světa, vzhled postavy a titulky: [docs/milestones/M4.3.md](../milestones/M4.3.md),
> [ADR 0014](../adr/0014-asset-pipeline-licensing.md), [ADR 0015](../adr/0015-character-appearance.md),
> oddíl „M4.3 contracts“ v CONTRACTS.md.

## Účel

Klient jen kreslí a posílá záměry (server je autoritativní). Skořápka řeší všechno, co se
serveru netýká: kudy hráč prochází od načtení stránky do světa a zpět, co dělá `Esc`, co si
prohlížeč pamatuje (nastavení) a co je slyšet. Nic z toho nemění protokol (v4 v M4.4), HTTP API,
databázi ani obsah simulace. M4.3 sem přidává načítání assetů, modely postav a světa
a obrazovku nové postavy se vzhledem; vzhled sám je jediná změna protokolu (v5,
`PlayerState.appearance`) a databáze (`character.appearance`).

## Soubory

| Oblast              | Soubory (`apps/client/src/`)                                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Řízení obrazovek    | `app.ts` (třída `App`: navigace, sezení, vstup do světa), `main.ts` (sestavení závislostí)                                                              |
| Obrazovky           | `ui/screens/title-screen.ts`, `auth-screen.ts`, `verify-screen.ts`, `message-screen.ts`, `characters-screen.ts`, `world-hud.ts`                         |
| Pozadí, logo, ikony | `ui/backdrop.ts`, `ui/art.ts` (jediné místo s cestami k ilustracím), `ui/icons.ts`                                                                      |
| Překryvy a `Esc`    | `ui/overlay.ts`, `ui/escape.ts` (čistá funkce `escapeAction`), `input/escape-key.ts`, `ui/game-menu.ts`                                                 |
| Panely              | `ui/settings/settings-panel.ts` (+ `settings-model.ts`), `ui/controls-panel.ts` (+ `controls-model.ts`), `ui/about-panel.ts`                            |
| Lobby               | `ui/screens/characters-screen.ts`, `ui/lobby-model.ts`, `render/character-preview.ts`, `render/character-model.ts`                                      |
| Nastavení           | `settings/settings-schema.ts` (kontrakt), `settings-store.ts`, `quality.ts`, `camera-input.ts`                                                          |
| Kvalita grafiky     | `render/render-quality.ts`, `render/renderer.ts` (`setQuality`, `setPaused`), `render/world-view.ts` (`applyQuality`, `setRendering`)                   |
| Zvuk                | `audio/types.ts` (rozhraní `GameAudio`), `game-audio.ts`, `engine.ts`, `music-director.ts`, `sfx.ts`, `town-bounds.ts`, `manifest.ts`                   |
| FPS                 | `ui/fps-meter.ts`                                                                                                                                       |
| Styly               | `ui/hud.css` (základ a tokeny), `ui/styles/shell.css`, `settings.css`, `lobby.css`                                                                      |
| Assety (M4.3)       | `render/assets/catalog.ts` (`renderCatalog`, `assetUrl`, `assetIdsOfGroup`), `render/assets/asset-registry.ts` (načítání, cache, klony)                 |
| Postavy a moby      | `render/figures/` (`appearance-render`, `character-figure`, `creature-figure`, `anim-state`, `animator`, `figure-lod`), `players.ts`, `mobs.ts`         |
| Svět (M4.3)         | `render/terrain.ts` + `render/world/terrain-material.ts`, `render/props.ts` + `render/world/{prop-layer,prop-placement,house-model,model-instances}.ts` |
| Vzhled postavy      | `ui/appearance-model.ts` (čistý model voleb), `ui/appearance-panel.ts`, `ui/screens/characters-screen.ts`                                               |
| Titulky             | `ui/about-panel.ts` (balíčky z `renderCatalog().packs`, odkaz na `/CREDITS.md`)                                                                         |

Logika patří do čistých modulů bez DOM (testy běží ve Vitestu v prostředí node bez DOM, WebGL
a Web Audio); DOM, WebGL a Web Audio jsou jen tenké lepidlo kolem nich.

## Tok obrazovek

```
start ─▶ úvodní obrazovka ─Hrát (odhlášen)─▶ přihlášení/registrace ─▶ ověření e-mailu | lobby
             │  ▲                               │ Esc / Zpět ─▶ úvodní obrazovka
             │  └── Odhlásit se / Hlavní nabídka ─┐
             └─Pokračovat (přihlášen)─▶ ověření | lobby ─Vstoupit do světa─▶ svět
odkaz /verify-email#token (M4.1) ─▶ výsledek ověření ─▶ lobby | přihlášení
svět ─Herní nabídka: Opustit svět─▶ lobby;  Odhlásit se ─▶ úvodní obrazovka
```

- Po startu (meta + obnovení sezení) se ukáže úvodní obrazovka; nevyřízený ověřovací odkaz
  z M4.1 má přednost. Všechna pravidla M4.1 (brána ověření po přihlášení, 403 a 4007 → obrazovka
  ověření, odpočet „Poslat znovu“) platí beze změny.
- `screenPresentation(screen)` (`ui/screen-presentation.ts`) určuje pro každou obrazovku pozadí
  (`title`, `lobby` nebo žádné), hudební kontext (`title`, `lobby`, `world`) a jestli se má
  kreslit 3D svět. Pozadí je trvalá vrstva HUD pod slotem obrazovky, takže při přepínání
  obrazovek nebliká; obrazovky samy jsou mimo své panely průhledné.
- Ilustrace a logo: `ui/art.ts` → `art/title.webp`, `art/lobby.webp`, `art/logo-wordmark.svg`
  pod `apps/client/public/`. Klient je zkusí načíst jako `Image`; chybějící soubor (i SPA
  fallback, který vrátí `index.html`) skončí chybou a zůstane CSS gradient, resp. textové logo
  `ui.title.wordmark`. URL se skládají z `import.meta.env.BASE_URL`.

## Lobby a náhled postavy

- Levý panel: seznam postav jako `role=listbox` s jedním vybraným `role=option` (roving
  `tabindex`), šipky nahoru/dolů mění výběr dokola (fungují i z tlačítka „Vstoupit do světa“),
  `Home`/`End` na seznamu, `Enter` nebo dvojklik vstoupí do světa. „Nová postava“ (jen když je
  volný slot) vymění seznam za formulář s „Zrušit“ (`Esc` ve formuláři také zruší); bez postav se
  formulář ukáže rovnou. Dole „Hlavní nabídka“ (jen když ji `App` předá) a „Odhlásit se“.
- Po dobu života stránky si lobby pamatuje naposledy vybranou postavu a právě vytvořenou
  postavu vybere (nic se neukládá).
- Pravá strana: `createCharacterPreview({container, label, pixelRatioCap})` – vlastní
  `WebGLRenderer` s průhledným pozadím, podstavec se zlatým prstencem a září, kamera ve 3/4
  pohledu, pomalé otáčení (0,35 rad/s, s `prefers-reduced-motion` ne – pak se kreslí jen na
  požádání) a otáčení tažením (pointer capture, `touch-action: none`). Smyčka běží jen když je
  plátno v dokumentu, na obrazovce (`IntersectionObserver`) a karta je viditelná
  (`visibilitychange`); velikost hlídá `ResizeObserver`. `dispose()` (volá ho `destroy()`
  obrazovky) zastaví smyčku, uvolní geometrie, materiály, renderer a WebGL kontext a odstraní
  plátno i posluchače. Bez WebGL vrátí `null` a lobby ukáže `ui.lobby.preview_unavailable`.
- Od M4.3 náhled používá stejnou stavbu postavy jako svět (`render/figures/character-figure.ts`):
  nejdřív procedurální postava v barvách vzhledu, po načtení GLB modelu se vymění na místě
  (bez skoku), přehrává `idle` (s `prefers-reduced-motion` stojí na prvním snímku). Změna jen
  vzhledu u stejného povolání přebarví nebo vymění díly bez probliknutí. Při otevření lobby se
  přednačte skupina assetů `lobby`. Rozhraní pro UI zůstává `show({classId, color, appearance})`,
  `setLabel`, `dispose`.
- Hlavní renderer světa se mimo svět pozastaví, takže v lobby kreslí jen náhled.

## Vzhled postavy (M4.3)

- Obrazovka nové postavy: pod volbou povolání jeden řádek na slot z `meta.appearance.slots`
  (barvy jako vzorníky – přepínače s `aria-label` `ui.appearance.option_label`, tělo a díly jako
  popsané volby), možnosti filtrované podle povolání (`classes`), „Náhodně“ (náhodná nabízená
  možnost v každém slotu, v klientovi stačí `Math.random`) a „Výchozí vzhled“
  (`classes[].appearanceDefaults`). Změna povolání vrátí výchozí vzhled nového povolání. Každá
  změna volá `preview.show({classId, color, appearance})`, `create(name, classId, appearance)`
  posílá úplný výběr. Ovládání klávesnicí, žádné inline styly (CSP), texty z `ui.appearance.*`
  a `appearance.<slot>.<možnost>`.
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
  procedurální v nové paletě. Každá entita má procedurální náhradu (během načítání, při chybě,
  vždy na kvalitě `low`).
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

## Překryvy a `Esc`

- `openOverlay({element, label, onClose})` otevře panel jako `role=dialog` s `aria-modal`,
  přesune fokus dovnitř (`[data-autofocus]` nebo první ovládací prvek), drží `Tab` uvnitř,
  zbytek označí `inert` a po zavření vrátí fokus. Překryvy tvoří zásobník (panel v herní nabídce).
- Jediný posluchač `Esc` (`input/escape-key.ts`, `keydown` na `window` v capture fázi, bez
  modifikátorů; v textovém poli předá `textEntry`) volá `App.escape()`, které podle čisté funkce
  `escapeAction` provede první platné: zavřít horní překryv → (ve světě) zavřít herní nabídku →
  zavřít panel postavy (`C`) → zrušit cíl → otevřít herní nabídku; na přihlášení zpět na úvodní
  obrazovku. V textovém poli platí jen zavření překryvu a návrat z přihlášení, herní akce ne.
  Během rozpracovaného přihlášení nebo registrace (`authPending`) `Esc` přihlášení neopustí
  a tlačítko Zpět je vypnuté; pokračování požadavku navíc kontroluje navigační token (`nav`),
  takže pozdní odpověď nikdy nepřepne jinou obrazovku. Když akci provede, zastaví událost, takže
  `input/pointer.ts` ji nevidí.
- Otevřená herní nabídka vypne vstup světa (klik, výběr, `Tab`, `F`, `S`, `C`, otáčení kamery),
  ale hra běží dál (MMO bez pauzy): spojení, stav i překryv smrti se dál aktualizují.

## Nastavení

- `createSettingsStore({storage})` čte `localStorage['ronnage.settings.v1']` přes
  `parseStoredSettings` (nikdy nespadne, zachrání platné hodnoty, zbytek výchozí, novější verze →
  výchozí). `set()` validuje Zodem, uloží a oznámí odběratelům, `reset()` vrátí výchozí,
  `loaded` je stav při načtení stránky (podle něj se hlásí „projeví se po obnovení stránky“).
- `main.ts` odebírá změny: hlasitosti → `audio.setVolumes`, kvalita → `world.applyQuality`,
  FPS → `fps-meter` (vpravo dole nad verzí), kamera → `scaleDragPixels`/`scaleYawDirection`/`scaleTiltPixels` (náklon jen citlivost, bez obrácení)
  před rigem kamery.
- Kvalita `low|medium|high` (`settings/quality.ts`) mapuje na `RenderQuality` (strop pixel
  ratio, stíny, velikost stínové mapy, mlha, dohled; tabulka v M4.4.md §4.3). Vše se mění za
  běhu, jen antialias až po obnovení stránky.
- Panel nastavení (`createSettingsPanel`) je stejný na úvodní obrazovce i v herní nabídce; každý
  posuvník zapisuje do store hned a panel se překresluje z `subscribe`, takže kulatá tlačítka
  na úvodní obrazovce i otevřený panel ukazují totéž.

## Zvuk

- Aplikace mluví se zvukem jen přes rozhraní `GameAudio` (`audio/types.ts`); bez Web Audio
  a v testech je to tichá `createNullGameAudio()`.
- Graf: `destination ← master ← {music, sfx, ui, ambient}` (GainNode); hlasitost v procentech se
  převádí kvadraticky, ztlumení = 0, změny s krátkým náběhem (bez lupnutí). `AudioContext` vzniká
  až při prvním `pointerdown`/`keydown` (pravidla autoplay); nastavení z doby předtím se použije.
- Hudba: kontexty `title`, `lobby`, `town`, `field`, `combat` s prolínáním (`crossfade_s`). Ve
  světě rozhoduje `music-director.ts`: město = obdélník kolem zdí a bran mapy (`town-bounds.ts`, půdorys otočený podle `rot`;
  bez nich kruh `town_fallback_radius_m` kolem spawnu) s hysterezí `town_padding_m`, jinak pole;
  boj = auto-útok nebo vlastní zásah v posledních `combat_linger_s` sekundách; smrt boj ukončí.
  Okolí (ambient) hraje podle místa.
- Krátké zvuky: `combat_events` → `hit`, `crit`, `miss`, při zabití navíc `death`; tlumí se
  vzdáleností od vlastní postavy (plně do `sfx_ref_distance_m`, ticho od `sfx_max_distance_m`),
  vlastní boj hraje vždy naplno. Cizí boj se navíc posouvá do stran podle natočení kamery
  (`listenerYaw` z `main.ts` = `world.rig.currentYaw`, ±0,8). Nejvýš `max_voices_per_sfx` hlasů
  jednoho zvuku najednou. Vlastní smrt hraje jen `player_death` (ne `death`). Krátký zvuk, jehož
  soubor se teprve načítá, se zahodí (efekty se načítají hned po odemčení).
  UI: klik, najetí na velké položky nabídky, otevření a zavření nabídky; `level_up`,
  `player_death`.
- Soubory: `content/audio.yaml` (id → cesta pod `apps/client/public/audio/`, hlasitost 0–1,
  pravidla v sekundách a metrech) → nepovinná část bundlu `audio` → Vite define
  `__AUDIO_MANIFEST__`. Chybějící nebo nedekódovatelný soubor se jednou zaloguje
  (`console.debug`, `[audio] missing <cesta>`) a už se nezkouší; hra bez zvuků funguje.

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
   a `settings-model.ts`, texty do bloku `ui.settings` v `content/i18n/cs.yaml` a klíče do
   `SHELL_I18N_KEYS` (`tools/content-build/src/shell-i18n-keys.ts`).
4. Projevení změny zapoj v `main.ts` přes `settings.subscribe`.

## Jak přidat obrazovku nebo panel

1. Obrazovku napiš jako funkci `createXxxScreen(options) → Screen` v `ui/screens/` (DOM přes
   `ui/dom.ts`, nikdy `innerHTML` ani inline atribut `style`; prvek s `data-autofocus` dostane
   fokus). Uvolni prostředky v `destroy()`.
2. Přidej jméno do `ScreenName` v `app.ts`, prezentaci (pozadí, hudba, kreslení světa) do
   `screenPresentation` s testem a navigaci do `App`.
3. Panel přes celou obrazovku otevírej přes `openOverlay`; pokud má reagovat na `Esc`, doplň
   stav do `escapeAction` (a test).
4. Texty jen přes i18n klíče v nových blocích `cs.yaml` (česky, genderově neutrálně, tři
   plurálové tvary), styly ve vlastním souboru `ui/styles/*.css` s tokeny z `hud.css`
   a viditelným `:focus-visible`.

## Testy

Čisté moduly mají testy vedle kódu (`*.test.ts`, projekt `client`): `lobby-model`,
`character-preview` (otáčení, tažení, pixel ratio, kamera), `character-model` (primitiva,
barva, uvolnění), `escape`, `screen-presentation`, `controls-model`, `settings-store`, `quality`,
`camera-input`, `settings-model`, `fps-meter`, `escape-key` a zvuk (`game-audio`,
`music-director`, `sfx`, `town-bounds`). M4.3: `asset-registry` (falešný loader), `anim-state`,
`animator`, `appearance-render`, `character-figure`, `creature-figure`, `terrain-material`
(váhy povrchů), `prop-placement`/`prop-layer`, `appearance-model`, `about-panel`, `quality`.
Vzhled a WebGL se ověřují v prohlížeči podle M4.4.md §14.2 a M4.3.md §13.2.

## Omezení

- Nastavení se nepřenáší mezi zařízeními, klávesy nejde přenastavit.
- Dva WebGL kontexty současně jen v lobby (náhled); svět se mezitím nekreslí.
- Vzhled jde zvolit jen při založení postavy. Modely mají vlk, pavouk (lesní snovač) a krysa
  (polní ušák); kanec, brouci a kamenný krunýř jsou procedurální.
- Bez WebGL náhled v lobby nefunguje (jen text).
