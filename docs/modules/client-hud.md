# Bojový HUD: ukazatele životů a many, lišta akcí, okna a horní rozložení (`apps/client`, M4.8.1, M7, M4.9, M4.10, M4.11, M4.13, M4.14)

> Nejde o herní modul simulace (`packages/sim`), ale o část klienta: vlastní životy a mana,
> úroveň a lišta akcí dole uprostřed obrazovky. Popis a akceptace:
> [docs/milestones/M4.8.md](../milestones/M4.8.md) §M4.8.1, M4.9 (runové ukazatele, lišta s 10
> sloty, kniha dovedností) v [docs/milestones/M4.9.md](../milestones/M4.9.md) §5.4–§5.6,
> kontrakty v [docs/CONTRACTS.md](../CONTRACTS.md), sezení v [client-mouse.md](client-mouse.md),
> ostatní HUD v [client-shell.md](client-shell.md). M7 (nastavitelná lišta, dovednosti, lišty
> sesílání, ikony účinků): [docs/milestones/M7.md](../milestones/M7.md) §9, kniha dovedností,
> assist a ostatní části dovedností v [client-skills.md](client-skills.md). M4.11 (vodorovné
> ukazatele, tlačítka oken u lišty, nabídka vlevo nahoře, minimapa v rohu, vypínatelný stavový
> panel): [docs/milestones/M4.11.md](../milestones/M4.11.md) §2–§5, ADR
> [0043](../adr/0043-hud-layout-settings-tabs.md). M4.13 (řada ukazatelů přes celý celek, větší
> chat): [docs/milestones/M4.13.md](../milestones/M4.13.md) §4.

## Účel

Pruhy životů a many z M3 a samostatná tlačítka „Útok“ a „Sednout si“ (M4.8) nahradil jeden
celek: ukazatel životů vlevo, lišta akcí uprostřed a ukazatel many vpravo. V M4.8.1 šlo jen
o klienta (hodnoty ve `vitals`, `progress`, `auto_attack` a `sit_state`).

**M7:** lišta je nastavitelná a uložená na serveru (ADR 0032, zprávy `hotbar` / `hotbar_set`).
Každý slot drží akci (`attack`, `sit`), dovednost povolání, nebo nic. Nad lištou je vlastní lišta
sesílání, nad ukazatelem životů řada ikon účinků a rámeček cíle má lištu sesílání a ikony účinků
cíle.

**M4.9:** kulaté skleněné koule z M4.8.1 připomínaly Diablo, proto je nahradily vlastní **runové
krystaly**: vysoký broušený šestiúhelník (špička nahoře, delší zúžení dole) v rytém bronzovém
rámu s malou runou nahoře, tekutina stoupá zdola, uprostřed hodnota jako krátký zlomek (aktuální
nad maximem). Lišta má **10 slotů** (klávesy 1–9 a 0), výchozí lišta je útok, sednout a pak
dovednosti povolání v pořadí knihy. Čip odpočinku („Odpočíváš (regenerace ×3)“) zmizel: sedící
postava má štítek nad jménem ([client-mouse.md](client-mouse.md)). Spodní řádek s nápovědou
ovládání („Levé tlačítko: chůze…“) zmizel úplně, přehled kláves zůstává v Nastavení → Ovládání.

**M4.11 (zpětná vazba hráče po M4.9 a M4.10):** ukazatele životů a many jsou **vodorovné**: jedna
řada nad lištou, vlevo červený pruh životů, uprostřed kulatý bronzový medailon úrovně, vpravo modrý
pruh many, zrcadlově (oba se vyprazdňují k medailonu). Lištu na pravém konci pokračuje rám se
čtyřmi **tlačítky oken** velikosti slotu (Inventář zvýrazněný a s naplněním batohu, Postava,
Dovednosti, Mapa; v rohu odznak klávesy jako u slotů). Tlačítko „Herní nabídka“ se přesunulo
**vlevo nahoru** nad stavový panel (Připojeno, jméno a úroveň, oblast, hráči), minimapa je **v pravém horním
rohu** (8 px od okrajů, jméno oblasti a tlačítka na bronzovém podstavci pod kruhem) a stavový panel
jde **vypnout** v Nastavení → Rozhraní (`interface.showStatus`). Jmenovky a popisky ve světě pod
kusem HUD zmizí (M4.13, viz níže).

**M4.11, první kolo doladění (po revizi screenshotů):** tlačítka oken z bloku 2 × 2 do jedné řady
v rámu lišty s odznaky kláves a vlastním tooltipem; matná paleta pruhů (mořenová červená, runová
modrozelená) s rytinou po 10 % místo lesklé červené a modré, výplň začíná až za runovou čepičkou
(poslední procenta životů nejsou schovaná pod ní), mezera 7 px mezi pruhy a lištou; nízké zdraví od
30 % s pomalým pulzem výplně a runy a červeným okrajem obrazovky; inventář vpravo dole u tlačítka;
zeslabení popisků pod HUD.

**M4.11, druhé kolo doladění:** tlačítka oken jsou **samostatná skupina** (tmavá železná „pilulka“
10 px vpravo od lišty, kulatá tlačítka o 13 % menší než slot, Inventář se zlatým lemem, Mapa
s ikonou kompasu `compass` místo složené mapy), takže se nečtou jako sloty 11–14; tooltip se
otevírá nad skupinou a nikdy nezakryje pruh many. Nízké zdraví: rám pruhu a runová čepička
zčervenají, okraj obrazovky je výraznější (`.low-hp-vignette` silnější gradient a vnitřní záře).
Na velkých obrazovkách (od 1600 a 1900 px šířky okna) jsou sloty, pruhy a medailon větší
a čísla v pruzích tučnější; mezi chatem a celkem je 24 px. Pravý okraj celku (tlačítka oken)
se nikdy nedostane mimo obrazovku ani ve složeném rozložení. Karta průvodce je nahoře v levém
sloupci (hned pod nabídkou, i se skrytým stavovým panelem), od M4.14 i s otevřeným oknem
postavy, které je vpravo dole. Minimapa a ostatní prvky obrazovky jsou pod překryvem nabídek
(`.hud__screen` je vlastní kontext vrstvení, `shell.css`).

**M4.11, třetí kolo doladění:** tlačítka oken nosí **vzhled lišty** – stejný bronzový rám
(`border-radius` 8 px) a čtvercová lůžka (`--menu-btn`, uvnitř tmavé železo, bronzový lem),
klávesa vpravo nahoře přesně jako čísla slotů, zaplnění batohu („1/40“) pod ikonou váčku; rám
skupiny je 2 px užší (`--menu-block` + 2 px, `--cluster-full` tehdy 718, od M4.14 se třemi tlačítky 673, od M6.1 se čtvrtým zase 718) a celek drží od pravého okraje
14 px (dřív 8 px, při měřítku 1,2 působil přilepeně). **Nízké zdraví:** okraj obrazovky jen
v pásu asi 12 % u krajů (střed zůstává čistý, terén a moby jsou čitelné), nejvýš 40 % krytí
s pomalým pulzem 2,4 s mezi 22 a 40 %; silnější signál nese pruh (červený rám, pulzující výplň
a nově žhavý vnitřní lem skla `.gauge--low .gauge__core`). **Medailon úrovně** je o něco větší
(`--medal` 30–42/44/46 px) s malým nápisem `ui.hud_level.short` („Úr.“) nad číslem, aby „1“ nad
slotem 1 nevypadala jako klávesa; tooltip a přístupné jméno říkají úroveň i zkušenosti
(`levelMedallionTooltip`: `ui.hud_level.tooltip` „Úroveň 3 · zkušenosti 120 / 400“, na stropu
`ui.hud_level.tooltip_max`; `setLevel(level, {xp, xpToNext})` z `progress`). **Jmenovky pod HUD**
zmizí okamžitě (bez přechodu, `.labels > .label--under-hud`), zpět se vrací plynule, takže
jmenovka pohybujícího se moba nikdy nebliká přes kompas ani rámeček cíle. (Ping vlevo dole
z téhož kola nahradil v M4.16 monitor výkonu.) **Minimapa:**
podstavec se jménem oblasti a tlačítky je zasunutý 22 px pod prstenec a má jeho bronzový lem,
roh tak působí jako jeden kus. Celek lišty zůstává posunutý doprava od středu tam, kde by jinak
zasáhl do sloupce chatu (vědomé rozhodnutí; menší sloty kvůli symetrii by zhoršily ovládání);
výchozí měřítko rozhraní pro 1080p se nemění (nastavení v6 beze změny, hráč si ho zvětší v Rozhraní).

**M4.13 (zpětná vazba hráče po M4.11):** řada životů a many vede **přes celý spodní celek**, tedy
nad lištou i nad tlačítky oken (`--row-width` = `--bar-width + --menu-block`), a medailon úrovně je
přesně uprostřed této šířky. Lišta ani tlačítka se nepohnuly a nezměnily velikost. Vlastní lišta
sesílání je uprostřed nad medailonem (44 % řady), řada vlastních účinků nad pruhem životů (28 %
řady, asi sedm ikon při plné velikosti). Tooltip tlačítek oken se otevírá až **nad řadou
ukazatelů**, nikdy přes pruh many. Chat je zhruba dvakrát vyšší a na širokých oknech i širší
(viz Velikost chatu).

**M4.18** ([ADR 0072](../adr/0072-basic-actions-default-bar.md)): útok a sednutí odešly z lišty do vlastní skupiny dvou
tlačítek **vlevo od ní**, lišta je jen na dovednosti a věci. Řada ukazatelů vede přes všechny tři skupiny.

**R2.1:** lišta má dvě stránky po deseti pozicích, viz [Dvě stránky](#dvě-stránky-r21).

## Soubory

| Oblast                 | Soubor (`apps/client/src/`)                                                                                                                                                                                                                                                                  |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sestavení              | `ui/combat-hud.ts` – `createCombatHud` (řada ukazatelů s medailonem, lišta, tlačítka oken, rámeček cíle, překryv smrti), `barPercent`; M4.11 volba `openWindow`, vlastnost `hudMenu`                                                                                                         |
| Ukazatele (M4.9/M4.11) | `ui/vital-gauge.ts` – `createVitalGauge('hp' \| 'mp', t)`, čisté `gaugeModel`, `lowHpNotice`, `gaugeDigits`, `LOW_HP_PCT` (30); M4.11 vodorovné pruhy                                                                                                                                        |
| Tlačítka oken (M4.11)  | `ui/hud-menu.ts` – `createHudMenu`, `HUD_MENU_ITEMS`, `HUD_MENU_KEY_ACTIONS`, `HUD_MENU_ICONS`, čisté `hudMenuTooltip`, `hudMenuLabelKey`, `ariaKeyShortcut`, `bagFillText`                                                                                                                  |
| Základní akce (M4.18)  | `ui/basic-actions.ts` – `createBasicActions`, čisté `basicActionModel`, `basicActionTooltip`; stavy sdílí se starými pozicemi lišty (`basicSlotModel` v `ui/action-bar.ts`); `ui/styles/basic-actions.css`                                                                                   |
| Horní rozložení        | `ui/screens/world-hud.ts` – sloupec `.hud__topleft` (nabídka + stavový panel), `setStatusBoxVisible`, `hudMenu`; styly `ui/styles/hud-layout.css` (M4.11, importují ho `world-hud.ts` a `hud-menu.ts`)                                                                                       |
| Lišta akcí             | `ui/action-bar.ts` – `createActionBar`, čisté `actionBarModel`, `initialActionBarState(styl, sloty)`, `attackStyleOf`, `boundKeyText`, `ACTION_BAR_SLOTS` (10); M7 `slotTooltipText`, `skillKnown`, `fallbackEntries`                                                                        |
| Dvě stránky (R2.1)     | `ui/hotbar-pages.ts` – přepínač `1 \| 2`, tečky druhé stránky (`dotState`), jak se pozici říká (`placeText`), `ui/styles/hotbar-pages.css`; pravidla `skills/bar-pages.ts` (`BarPages`), klávesa `input/page-key.ts`                                                                         |
| Přetahování (M4.16)    | `ui/drag/` – `createDragLayer` (jediné přetahování v HUD, jen pointer events, `drag.css`), čisté `ui/hotbar-drag.ts` (`hotbarPayload`, `dropMessages`, `applyHotbarSets`, `awayFrom`), `skills/hotbar-outbox.ts` (fronta `hotbar_set`)                                                       |
| Monitor výkonu (M4.16) | `ui/perf-monitor/` – `monitor.ts` (panel, časovače), `world-monitor.ts` (na co se ptá světa), `recorder.ts` (snímky a odezva), čisté `perf-text.ts`, `browser-name.ts`; `RenderView.setFrameMeter`, `renderStats`                                                                            |
| Lišty sesílání, účinky | `ui/skill-hud.ts` (M7) – `createCastBar('own' \| 'target')`, `createEffectRow('self' \| 'target')`                                                                                                                                                                                           |
| Ikony                  | `ui/icons.ts` – vlastní SVG `sword`, `staff`, `sit`, M7 `lock` a `SKILL_ICON_PATHS`, M4.9 runy `rune_life` a `rune_mind`, M4.11 `bag`, `person`, `book`, `map`, `compass` a `iconPaths`                                                                                                      |
| Styly                  | `ui/styles/gauges.css` (M4.9, nahradil `orbs.css`) a M7 `ui/styles/skills.css` (oba importuje `combat-hud.ts`), zbytek rámečku cíle v `ui/hud.css`                                                                                                                                           |
| Napojení               | `ui/screens/world-hud.ts` (`classId` → `attackStyle`, M7 `activateSlot`/`clearSlot`/`dropOnSlot`/`slots`, `mountSkillBook`, M4.11 `openWindow`), `app.ts` (`setAttackKey`, `setSitKey`, M7 `setSkillContext`, `setSkillSource`, M4.11 `openHudWindow`, `syncHudMenu`, `setStatusBoxVisible`) |
| Testy                  | `ui/vital-gauge.test.ts`, `ui/combat-hud.test.ts` (M4.11 `levelMedallionTooltip`), M7 `ui/action-bar.test.ts`, `ui/hotbar-drag.test.ts`, `ui/icons.test.ts`, `ui/hud-scale-css.test.ts`, M4.11 `ui/hud-menu.test.ts`                                                                         |

## Vodorovné ukazatele životů a many (M4.11)

M4.9 měl vysoké runové krystaly po stranách lišty; hráč chtěl ukazatele vodorovně, proto je M4.11
přestavěl na dva pruhy v jedné řadě nad lištou (`.vitals`, `data-testid=vitals`): pruh životů,
medailon úrovně, pruh many. Pořád vlastní vzhled, žádné koule.

- Struktura: `.gauge.gauge--hp|mp` (`role="meter"`, `data-testid=gauge-hp|gauge-mp`) → bronzový
  rám `.gauge__frame` s ostrou špičkou na vnitřním konci (k medailonu; `clip-path: polygon`) →
  tmavé kouřové sklo `.gauge__core` (dvoupixelový bronzový pás a tmavá linka) s vrstvami
  `.gauge__trail` (stopa ztráty), `.gauge__fill` (tekutina) a `.gauge__shine` (odlesk nahoře),
  nad nimi jemné rytiny po desetinách (`.gauge__core::after`). Na vnějším konci kulatá bronzová
  čepička `.gauge__cap` s runou (`svg.gauge__rune`, `rune_life` / `rune_mind`), uprostřed skla
  hodnota `.gauge__text` „180 / 240“ (`ui.combat.bar_value`, tabulkové číslice).
- Zrcadlení: životy se ořezávají zprava (`clip-path: inset(0 calc((1 − level) × 100 %) 0 0)`),
  mana zleva, takže oba pruhy se vyprazdňují k medailonu. Hladina je CSS proměnná `--gauge-level`
  (0–1) přes `style.setProperty`, žádný inline atribut `style` (CSP). Ořez místo `scaleX`, aby
  přechod barvy stál a hýbal se jen okraj (0,3 s).
- Stopa ztráty: stejný ořez se zpožděním (0,6 s po 0,25 s), světlá barva (pro životy teplá, pro
  manu bledě modrá); je pod tekutinou, takže při léčení není vidět.
- M4.13: řada je široká `--row-width` (lišta + blok oken, plně 718 px, v M4.14–M6 se třemi tlačítky 673 px): `.combat-hud__center` má
  tuto šířku a záporný pravý okraj `--menu-block`, takže tlačítka oken stojí pod jejím pravým
  koncem; lišta je v něm zarovnaná vlevo, řada a lišta sesílání na střed.
- Rozměry: výška `--vital-h` (16 px až `--vital-max`: 24 px, od šířky okna 1600 px 26 px, od
  1900 px 28 px), medailon `--medal` (26 px až `--medal-max` 36/38/40 px), mezera `--vital-gap`
  (= mezera slotů), pruhy si dělí zbytek šířky řady (`flex: 1 1 0`). Ve stejných schodech roste
  i `--slot-max` (46/50/52 px), takže celek drží svůj podíl velké obrazovky. Písmo tučné,
  `0,55 × --vital-h` (11–15 px), od 5 číslic (`data-digits`, `gaugeDigits`) 11 px; podle vlastní
  šířky pruhu (container queries v místních px) pod 150 px 11 px, pod 110 px 10 px.
- `aria-label` `ui.combat.hp` / `ui.combat.mp`, `aria-valuemin/max/now`, `aria-valuetext`
  `ui.orbs.hp_valuetext|mp_valuetext {value, max}` (klíče si nechaly jméno z M4.8.1), `title`
  `Zdraví: 180 / 240`. `gaugeModel` ořízne špatné vstupy (nikdy NaN); `low` = ukazatel životů,
  živá postava a méně než `LOW_HP_PCT` (30) procent. Nízké zdraví: bronzový rám a lem runové
  čepičky zčervenají (druhé kolo: stav je vidět i mezi pulzy), rám červeně září a pulzuje,
  výplň a runová čepička pomalu pulzují (1,6 s) a okraje obrazovky zčervenají
  (`.low-hp-vignette`, prvek `CombatHud.elements[0]`, `z-index: -1` uvnitř kontextu vrstvení
  `.hud__screen`, tedy pod všemi panely HUD, bez vstupu; druhé kolo: gradient od 60 % poloměru
  do 58 % neprůhlednosti a vnitřní záře `box-shadow`, přes světlou trávu byl okraj skoro
  neviditelný); při omezeném pohybu jen statická záře a tón a bez přechodů. Skrytá živá poznámka
  `.gauge__sr` jednou za každý pokles řekne `ui.orbs.hp_low` (`lowHpNotice`). Prázdný pruh má
  šedou runu, po smrti jsou ukazatele odbarvené (`combat-hud--dead`).
- Medailon úrovně `.action-bar__level` (`role="img"`, `aria-label` a `title`
  `ui.action_bar.level_label {level}`) je kulatý bronzový kroužek mezi pruhy s číslem úrovně
  (celé slovo „Úroveň“ se do kroužku nevejde, je v tooltipu a jménu); do první zprávy `progress`
  skrytý.

## Tlačítka oken u lišty (M4.11)

> **M4.14:** tlačítka jsou **tři**: Postava (okno postavy s batohem, zlatý lem, naplnění batohu,
> tooltip „Postava a inventář (C, I)“ s oběma klávesami, odznak podle `character`), Dovednosti a Mapa.

- `nav.hud-menu` (`aria-label` `ui.hud_menu.label` „Okna“, `data-testid=hud-menu`) vpravo od
  lišty uvnitř `.combat-hud`, takže se s celkem posouvá i skládá. Od druhého kola doladění
  samostatná skupina `--menu-gap` (6–10 px) vpravo od lišty; od třetího kola ve vzhledu lišty:
  stejný bronzový rám (`border-radius: 8px`) vysoký jako lišta se čtvercovými lůžky
  (`border-radius: 5px`, uvnitř tmavé železo, bronzový lem; menší a tmavší než sloty, takže se
  nečtou jako sloty 11–13): **Postava** (zlatý lem), Dovednosti, Mapa.
- Každé je `button.hud-menu__button` (`data-testid=hud-menu-<id>`, `aria-pressed`,
  `aria-keyshortcuts` jen pro písmena, číslice a F1–F24, `ariaKeyShortcut`) s vlastní ikonou
  (`person`, `book`, od druhého kola `compass` = kruh s ryskami a šikmou střelkou,
  složená mapa `map` byla knize moc podobná), skrytým popiskem `ui.hud_menu.<id>` (Postava `ui.character_window.menu_label`; `aria-label`),
  klávesou vpravo nahoře (`.hud-menu__key`, od třetího kola bez destičky, na stejném místě
  a stejným písmem jako `1`–`0` slotů; M4.18: menší s tlačítkem, 10 až 8,5 px, a pod 36 px obrázek ustoupí doleva dolů; bez klávesy skrytá) a vlastním tooltipem `.hud-menu__tip` (`ui.hud_menu.tooltip {label, key}`,
  „Mapa (M)“, při najetí i fokusu z klávesnice; M4.13: nad řadou ukazatelů, která vede i nad
  tlačítky, takže nezakryje pruh many; u prvního tlačítka se rozbalí doprava, u posledních
  dvou doleva, takže nesahá mimo obrazovku a je i nad panelem cestovního kamene;
  nativní `title` už není). Postava má navíc
  naplnění batohu „12/40“ pod zvednutou ikonou (od třetího kola uvnitř lůžka u spodního okraje) (`setBagFill`, čisté `bagFillText`, z `InventoryModel.usedBagSlots`
  a `bagSlots` v `syncHudMenu`; plný batoh červeně, bez načteného inventáře skryté).
  `setKeys(bindings)` volá `App` při vstupu do světa a při změně kláves v nastavení, takže odznak
  i tooltip sledují přemapování.
- R2.1: mezi lištou a touto skupinou stojí přepínač stránek (`--page-switch`), patří do `--menu-block`.
- Velikost (třetí kolo): `--menu-btn = --slot-size × 0,87` (40 px při plné velikosti), mezera
  `--slot-gap`, rám vysoký jako lišta (`--bar-h`) s jejím odsazením; šířka
  `--menu-block` = `--menu-gap` + 4 tlačítka + 3 mezery + 2 × `--bar-pad` + 2 px (199 px při
  plné velikosti; v M4.14–M6 tři, 154 px). Celek = lišta 519 + 199 = `--cluster-full` 718, na podlaze
  30 px slotů `--cluster-min` 476 px. M6.1: čtvrté je „Úkoly“ (`J`, svitek) se zlatým počtem úkolů
  k odevzdání (`setReadyQuests`), viz [client-quests.md](client-quests.md); pravý okraj celku drží 14 px od kraje obrazovky. Otevřený panel: zlatý lem, světlo uvnitř a značka nad tlačítkem.
- Klik volá stejné metody `App` jako klávesy (`openHudWindow` → `toggleCharacterWindow('button')`,
  `toggleSkillBook`, `toggleMap`), takže kroky průvodce `open_panel` fungují. Klik myší tlačítku
  fokus nenechá (mezerník by ho stiskl znovu a herní klávesy musí jít dál), z klávesnice fokus
  zůstává. Okno postavy má vlastní zvuky otevření, proto `data-ui-sound="off"`.
- Stav `aria-pressed` a `.hud-menu__button--open` nastavuje `App.syncHudMenu` po každém přepnutí
  a v každém snímku světa (`worldFrame`), takže sedí i po zavření přes `Esc`, vlastní tlačítko
  okna nebo překryv (mapa); `setOpen` sahá do DOM jen při změně.

## Základní akce vlevo od lišty (M4.18)

- `div.hud-menu.basics` (`role="group"`, `ui.basics.label`, `data-testid=basic-actions`): **Útok** (`basic-attack`) a **Sednout si /
  Vstát** (`basic-sit`). Rám, lůžka, klávesa a tooltip jsou z tlačítek oken (`.hud-menu`), malovaný obrázek vyplní celé lůžko.
- Klávesa v rohu je ta, která je opravdu přiřazená akcím `attack` a `sit` (`CombatHud.setActionKeys(bindings)`, volá se při vstupu a při
  změně kláves; nastaví i `aria-keyshortcuts` a nápovědu starých pozic). Bez klávesy roh zmizí.
- Stavy počítá `basicSlotModel` z téhož stavu jako lišta: běžící útok červený prstenec s pulzem, sezení zelený a `aria-pressed`, bez cíle,
  mrtvý cíl, hráč v cíli a vlastní smrt ztlumené s `aria-disabled` a důvodem na druhém řádku tooltipu i v `aria-description`.
- Klik dělá totéž co klávesa (`App.attack`, `App.toggleSit`), myší fokus nenechá. Skupina není zdroj ani cíl přetahování.
- Tooltipy se otevírají nad řadou ukazatelů a oba doprava, takže neutečou pod chat.
- **Místo:** tokeny `--basics-count` 2, `--basics-block` (109 px při plné velikosti) a `--basics-block-max` v `gauges.css`;
  `--cluster-full` 849 (R2.1 i s přepínačem stránek). Kotva celku zůstává **střed lišty**, `--cluster-left` má navíc skupinu. O její šířku ustoupil jen chat nad 400 px.
  `--slot-min` je `clamp(24px, 34px / --ui-scale, 29px)` a `--cluster-min` se z něj počítá, takže celek se kvůli skupině ani přepínači neskládá.

  | Okno × měřítko    | pozice lišty | řada ukazatelů | složeno |
  | ----------------- | ------------ | -------------- | ------- |
  | 1280 × 720 × 1,0  | 45 px        | 436–1266       | ne      |
  | 1024 × 600 × 1,0  | 31,1 px      | 431–1010       | ne      |
  | 1280 × 720 × 1,4  | 35,2 px      | 596–1260       | ne      |
  | 1280 × 720 × 0,8  | 36,8 px      | 349–1028       | ne      |
  | 1000 × 700 × 1,0  | 29,8 px      | 430–986        | ne      |
  | 1920 × 1080 × 1,0 | 52 px        | 543–1502       | ne      |
  | 2150 × 1328 × 1,0 | 52 px        | 658–1617       | ne      |

  Naměřeno v běžící hře (px obrazovky), R2.1.

**Další tlačítka se stejným stavem (M6.7):** `CombatHud.addView({ render })` dostane po každé změně tentýž `ActionBarState` jako lišta a tahle dvě
tlačítka. Co tlačítko nařídí, jde přes `PlayerActions` (`WorldHudOptions.actions`), viz [client-touch.md](client-touch.md#kde-co-přidat).

**Rozložení pro prsty** má vlastní velikosti a jen přepisuje tokeny (`html.is-touch .screen--world` na konci `gauges.css`): pozice lišty 78 px na 13″, lišta s přepínačem
přesně uprostřed stránky (`left` u `.combat-hud`), tlačítka oken dvě a dvě vedle ní, otevřený chat nad lištou, proužek zkušeností 14 px i na tabletu ([client-touch.md](client-touch.md#velikost-lišty)). Kvůli tomu počítají styly s těmito tokeny místo s čísly; na počítači mají hodnotu, která platila vždy:
`--row-tail` (kam vpravo od lišty sahá řada životů, `--menu-block`), `--left-lift` (o kolik stojí levý sloupec nad spodkem,
`--cluster-lift` + `--perf-h`) a `--channel-air` (pravý konec pruhu cestování, 200 px).

## Horní rozložení a stavový panel (M4.11)

- `createWorldHud` dává tlačítko „Herní nabídka“ a stavový panel do jednoho sloupce
  `.hud__topleft` (vlevo nahoře 12/12 px, mezera 6 px): nahoře řádek `.hud__toprow` (M4.15, 34 px;
  vedle nabídky do něj přes `WorldHud.mountTopRow` patří tlačítko zvuku, vchod do Družiny ([client-party.md](client-party.md), jen když není v obsahu uspaná) a u správců tři přepínače super režimu)
  a v něm `.hud__menu` (34 px vysoké, při
  zobrazeném popisku stejně široké jako panel, 180 px), pod ním `.hud__info`. Minimapa je
  v pravém horním rohu (`styles/nav.css`, `top: 8px; right: 8px`, bronzový kruh), pod ní
  bronzový podstavec `.nav-minimap__plinth` (zasunutý 22 px pod kruh; prvek vytváří
  `ui/nav/minimap-view.ts`, vzhled `styles/nav.css`) s názvem oblasti a tlačítky
  přiblížení a otáčení.
- Druhý řádek stavového panelu (`.hud__identity`) je jméno a hned za ním úroveň vlastní postavy: „Miki · úroveň 3“
  (`ui.status_box.level`). Úroveň píše `ProgressHud.setProgress` (`ui/progress-hud.ts`) z každé zprávy `progress`, do první zprávy je
  skrytá a stojí tam jen jméno. Dlouhé jméno se zkrátí třemi tečkami, úroveň nikdy; řádek je nejvýš tak široký, aby panel nedosáhl na kompas
  ani na pruh invaze a údržby pod ním (440 px uprostřed).
- Token `--topleft-bottom` na `.screen--world` (`styles/hud-layout.css`) = spodní okraj sloupce +
  vzduch: 184 px (12 + 34 + 6 + panel s pěti řádky 115 + 16, zaokrouhleno; druhé kolo přidalo
  4 px, aby pod panelem zůstalo aspoň 8 px i s vyšším systémovým písmem) a 58 px
  s `data-status-box="off"`. Karta průvodce je od druhého kola nahoře v levém sloupci
  (`.hud__left > .hud__tutorial { margin-bottom: auto }`, sloupec je zarovnaný dolů), takže skrytý
  panel nenechá díru nad kartou (okno postavy je od M4.14 vpravo dole, kartě nepřekáží). Od něj
  začíná levý sloupec `.hud__left` (průvodce a chat, `hud.css`), náhradní umístění průvodce
  (`tutorial.css`) a výška chatu (M4.13: volná výška sloupce, viz Velikost chatu).
- **Toníkův rámeček** stojí vpravo pod sledovanými úkoly (`ui/companion/companion-place.ts`), jen na nízké stránce tabletu vlevo pod družinou. Kdo přidá do pravého sloupce něco dalšího pod úkoly, dá tomu
  atribut `data-under-quests`, jinak by seznam úkolů přeskočil na konec.
- **Rámečky družiny** (`ui/friends/friend-column.ts`, `.hud__friends`, D1 a D2) stojí úplně nahoře v levém sloupci, 236 × 52 px, nad kartou průvodce a chatem; ty ustoupí samy. Bez družiny (a Toníka na nízké stránce) sloupec
  neexistuje a nic se neposune. Na nízké stránce tabletu je kvůli nim stavový panel jeden řádek (`--friends-fold`, `friend-column.css`): s družinou pod 780 px, se samotným společníkem pod 660 px. Rozměry a obrázky: [client-companions.md](client-companions.md#rámeček), [client-party.md](client-party.md#rámečky).
- Úzká okna: pod místní šířkou 640 px (`--hud-width` = `100vw / --ui-scale`; media query by
  viděla skutečnou šířku okna, ne zvětšenou) se popisek nabídky schová na nulovou šířku a zbude
  ikona (stejný schod `clamp(0px, (šířka − 640px) × 1000, 1px)` jako u spodního celku; do
  prvního kola doladění 1100 px, ale ikona nad 180 px širokým panelem při 1024 px působila
  nevyváženě a kompas si místo po stranách hlídá sám);
  `aria-label` tlačítka zůstává. Kompas (`nav.css`) je navíc nejvýš `--hud-width − 416 px` široký
  (aspoň 160 px), aby se při velkém měřítku nepřekryl s minimapou v rohu ani se sloupcem vlevo.
  Karta průvodce je na úzkých šířkách nejvýš `--hud-width / 2 − 140 px` široká (aspoň 220 px), aby
  nesahala pod rámeček cíle, který pruhy údržby a invaze posunou dolů.
- **Velikost chatu (M4.13):** pevná, hráč ji nemění (žádné tažení ani nastavení, výslovné přání).
  Tokeny na `.screen--world`:
  - Šířka `--chat-w` (`gauges.css`) = dosavadní šířka `--chat-w-legacy`
    `max(260px, min(400px, 40vw))`, nebo až 640 px, dokud se vedle chatu vejde lišta plné velikosti
    (`--bar-width-max` z tokenů `*-max` zlomu) uprostřed obrazovky: 400 px při 1280, 425 při 1440,
    479 při 1600 a 629 při 1920. Lišta se proto kvůli chatu nikdy nepohne. Skládání celku se počítá
    dál ze staré šířky, takže širší chat rozložení nepřeklopí.
  - Výška `--chat-h` (`hud-layout.css`) je 480 px pro celý panel (dřív asi 237 px), nejvýš volná
    výška levého sloupce. Slot `.hud__chat` ji má jako `flex-basis` s obrovským `flex-shrink`, takže
    při nedostatku místa ustoupí první (nejméně 118 px, s cílem a nápisy 74 px); karta průvodce
    nad ním drží až 190 px obsahu, teprve pak se smrskne i ona.
  - Otevřené okno postavy (M4.14): chat drží výšku a zúží se, aby končil 8 px vlevo od okna
    (`--character-window-left` v místních px z `ui/window-stage.ts`, pravidlo v `chat.css`), nejméně
    na 232 px; pod tím (okna užší než asi 1024 px, 1280 × 720 při měřítku 1,4) okno zakryje jeho
    okraj. Token `--chat-w` se nemění, takže se lišta akcí nepohne.
  - Okno do 720 px: dosavadní šířka i výška (174 px).
  - Rámeček cíle a nápisy údržby a událostí: když chat na úzké místní šířce sahá pod ně
    (`--chat-meets-target`, `--chat-meets-banner`), začíná až 6 px pod nimi.
- **Nejvyšší měřítko (oprava 4. kola M4.11):** v příliš nízkém levém sloupci se karta průvodce
  smrskne (`min-height: 0`, obsah se posouvá uvnitř) místo toho, aby sloupec zarovnaný dolů
  přetekl nahoru přes stavový panel; když horní střední pás (údržba, invaze, odměna) sahá pod
  sloupec vlevo nahoře, karta začne 6 px pod ním. S viditelným rámečkem cíle chat začíná až pod
  rámečkem, ale jen když sahá pod něj (úzká místní šířka, M4.13 viz Velikost chatu). Nápis údržby
  (`maintenance.css`) má šířku v místních px (`100vw / --ui-scale − 440px`, jako nápis události)
  a pod místní šířkou 830 px rezervuje druhý řádek podrobností (`--maintenance-banner-h` 72 px
  místo 54 px). Ověřeno v prohlížeči: 1024 × 768, 1280 × 720, 1600 × 900 a 1920 × 1080 při
  měřítku 1, 1,2 a 1,4, s nápisy i bez nich a se skrytým stavovým panelem, bez překryvů.
- **Pravý sloupec a okna při velkém měřítku (živá zkouška sloučeného vydání):** token
  `--topright-bottom` = spodní okraj minimapy s podstavcem + 9 px (250 px, se skrytou mapou
  44 px), od něj začíná panel cestovního kamene ([client-travel.md](client-travel.md)). P1: s řádkem přílivu v podstavci je to 267 px, na dotyku 273 místo 256, bez mapy 61 (`hud-layout.css`); nic
  jiného se kvůli němu nehýbe, panel kamene i sledované úkoly token čtou samy. Okno
  postavy (M4.14) má vlastní vrstvu nad ukazateli a místní jednotky kontejneru
  ([client-inventory.md](client-inventory.md)). `--ui-scale` se dělí `vw`/`vh` všech
  překryvných oken (`shell.css`, `settings.css`, `settings-tabs.css`, `nav.css`, `lobby.css`,
  `admin.css`): nedělené jednotky při měřítku 1,4 posílaly „Zavřít“ mimo obrazovku. Upozornění
  a hlášky (`.hud__notice`, `.hud__toast`) se s viditelným rámečkem cíle posunou o 50 px pod něj
  (M4.13: o 28 nebo 53 px víc s jednou nebo dvěma řadami účinků; R2.1: pruh sesílání cíle nic nepřidá). V nízkém okně (do 800 px) stojí na tomtéž místě název oblasti:
  dokud svítí, jsou hlášky pod ním (`--under-area`, `nav.css`).
- `WorldHud.setStatusBoxVisible(visible)` (`settings.interface.showStatus`, výchozí zapnuto; `App`
  ho volá při vstupu do světa a v odběru nastavení, stejně jako `showPing`): nastaví
  `data-status-box="on"|"off"` na obrazovce světa; vypnutý panel dostane `.hud__info--off` (vizuálně
  skrytý ořezem, ne `display: none`, takže živá oblast `role=status` dál hlásí změny připojení).
  Dokud je panel vypnutý a spojení není `connected`, ukáže tlačítko nabídky tečku
  `.hud__menu-status[data-state]` v barvách stavu a `title` `ui.status_box.menu_status {status}`.

## Lišta akcí

**M4.18 – jen dovednosti a věci:** výchozí lišta je 1–5 dovednosti v pořadí knihy, 6 prázdná, 7 a 8 nejlepší léčivý lektvar a lektvar many,
9 a 0 prázdné (`defaultBar` v `@ronnage/shared`). Položka `{type: 'draught'}` má na pozici hvězdičku vlevo dole (`.action-slot__best`), jméno
`ui.draught.*` a kreslí lektvar, který by teď vypila (`draughtItemId`); bez něj je šedá. Útok a sednutí se zobrazí jen na liště uložené
dřív: fungují, jdou přesunout i odebrat, ale ne vrátit (`error.hotbar_basic_action`).

**M7 – nastavitelná lišta** (podrobnosti [client-skills.md](client-skills.md)):

- Počet slotů = `balance.skills.hotbar_slots` z katalogu dovedností (M4.9: **10**, meze
  `HOTBAR_SLOT_BOUNDS` 2–10; bez katalogu `FALLBACK_HOTBAR_SLOTS` 10). Obsah slotů je
  `ActionBarState.entries` (`hotbar` ze serveru; než dorazí, výchozí lišta třídy z katalogu
  `defaultHotbar`). Druhy slotů: `skill`, `item`, `empty` (neznámá dovednost = prázdný), na starších lištách
  i `attack` a `sit`.
- Klávesy `hotbar_1`…`hotbar_10` (výchozí 1–9 a 0, nastavení v6) aktivují sloty, nápověda v rohu
  je jejich klávesa (u útoku a sednutí při nepřiřazené klávese slotu klávesa akce `attack` / `sit`; M4.9 ji
  ukazuje tlumeně i prázdný slot, takže deset pozic čte jako 1–9, 0). Od M4.16 útok vlastní výchozí
  klávesu nemá: tooltip proto jmenuje klávesu slotu, na kterém leží.
- Slot dovednosti: ikona dovednosti, tooltip (`slot_skill_hint {key, name}`, úroveň, čísla, popis,
  účinky, pak stav), vypnutý (`aria-disabled`) před naučením (zámek, `slot_locked`), po smrti,
  při sesílání jiné dovednosti a u dovednosti na nepřítele bez živého moba v cíli
  (`error.skill_no_target` / `error.skill_invalid_target`). Odpočet obnovení je kuželový přechod
  `--sweep` přes slot se zbývajícími sekundami, globální obnovení (GCD) světlejší stín všech
  připravených slotů dovedností, nedostatek many modrý nádech (`slot_no_mana`), sesílaná dovednost
  fialově zvýrazněná. Všechno platí pro všech 10 slotů. Obnovení slot nevypíná, rozhoduje server.
- Pravé tlačítko na slotu (ne dlouhé podržení prstu) ho vyprázdní (`hotbar_set {slot, entry: null}`), přetažení položky
  knihy dovedností na slot ho nastaví, přetažení slotu na slot je prohodí (dvě `hotbar_set`), od M4.16
  tažení víc než 24 px mimo lištu slot vyprázdní (viz Přetahování). Změna
  se ukáže hned (optimisticky), `hotbar` ji potvrdí, `hotbar_rejected` vrátí jen tu odmítnutou
  a ukáže důvod. Server bere čtyři `hotbar_set` za sekundu a zbytek zahodí, proto je `HotbarOutbox`
  posílá sám pomaleji (nárazově 4, pak 3/s) a zbytek počká: dvě rychlá prohození jdou hned, třetí se
  neztratí. Lišta na obrazovce = poslední potvrzená + všechny změny bez odpovědi, takže první odpověď
  prohození nikdy neukáže jeho půlku. Změna bez odpovědi do 4 s se vzdá. Uložená vlastní lišta z doby pěti slotů se nedoplňuje: sloty 6–10 začnou
  prázdné (rozhodnutí M4.9.md §12).
- Prázdný slot: čárkovaný rámeček, tooltip `ui.skills.slot_empty_hint {key}` (klávesa knihy
  dovedností); bez katalogu (starší bundle) `ui.action_bar.empty_hint`.
- **Cesta na dosah (M4.16):** slot dovednosti, za kterou postava jde (`skill_approach`), má otáčející se
  čárkovaný rámeček (`action-slot--approach`, s omezeným pohybem stojí), řádek tooltipu
  a `aria-description` `ui.skill_approach.walking` ([client-skills.md](client-skills.md)).
- Časové části (obnovení, GCD, sesílání, účinky) čte `CombatHud` ze `SkillHudSource`: lišty
  sesílání každý snímek, lištu a řady účinků desetkrát za sekundu (jen když něco běží); tooltip se
  přepočítává jen při změně.

**M4.10 – předměty na liště** ([ADR 0036](../adr/0036-hotbar-items.md), podrobnosti
[client-inventory.md](client-inventory.md)):

- Nový druh slotu `item` (`{type: 'item', id}` = šablona použitelného předmětu). `action-bar.ts`
  se změnil jen minimálně: stav má
  nepovinné `ActionBarState.items` (`{items: InventoryModel.entries(), catalog}`, `app.ts` ho
  posílá přes `setSkillContext({items})` při každé změně inventáře), slot dostane pohled z
  `itemSlotModel` (`ActionSlotModel.item`), vykreslí ikonu předmětu (`itemArt`, M4.15), odznak počtu
  vpravo dole, barvu vzácnosti (`--rarity-color`) a při 0 kusech třídu `action-slot--none-left`
  (zašedlá ikona, záznam zůstává). Odpočet je stejný kuželový přechod jako u dovedností
  (`SlotSweep` druhu `cooldown`); sdílené přebíjení předmětů jde v `cooldowns` pod klíčem
  `ITEM_COOLDOWN_KEY`. Tooltip: `ui.hotbar_item.tooltip_use {item}`, `count_title {count}`,
  `none_left`, odpočet, `slot_clear_hint`.
- Kód nepředpokládá počet slotů (testy pro 5 i 10 slotů); rozložení, velikosti a počet slotů
  zůstávají na M4.9.

**Útok a sednutí na liště uložené před M4.18 (z M4.8.1):**

- Skupina s popiskem `ui.action_bar.label`:
  1. **útok** – ikona meče, nebo hole, když má třída `appearance.attack_anim: cast`
     (`attackStyleOf(classId, renderCatalog().classes)`, neznámá třída = meč); nápověda klávesy,
     červené zvýraznění při běžícím auto-útoku; vypnutý bez živého vybraného moba nebo po smrti;
  2. **sednout si / vstát** – `aria-pressed`, zelené zvýraznění vsedě (`restButtonModel`
     z `ui/rest-model.ts`); vypnutý po smrti.
- Vypnutý slot má `aria-disabled` (klik se ignoruje) místo atributu `disabled`, takže tooltip se
  ukáže i tak. Po kliknutí myší fokus na slotu nezůstane, `Tab` se na něj dostane.
- Tooltipy: `ui.action_bar.attack_hint {key}` / `attack_hint_unbound`, `attack_no_target`,
  u vybraného cíle, na který zaútočit nejde, důvod `attack_target_dead` (mrtvý mob,
  `ActionBarState.targetDead`) nebo `attack_not_attackable` (hráč), `attack_active`,
  `disabled_dead`, `ui.rest.sit` / `ui.rest.stand`, `ui.rest.button_hint {key}` /
  `ui.action_bar.sit_hint_unbound`.
- Klávesy: pozice ukazuje svou (`hotbar_N`), bez ní klávesu akce (`CombatHud.setActionKeys(bindings)`).

## Dvě stránky (R2.1)

Zadání a důvody: [R2](../milestones/R2.md) §6.3. Lišta má dvacet pozic, **pozice = stránka × 10 + klávesa**. Na obrazovce je pořád týchž deset slotů, druhá stránka jen
změní, co v nich leží: velikost, místo ani nic kolem se přitom nehne (hlídá `hud-scale-css.test.ts`, ověřeno ve hře po obdélnících).

- **Která stránka platí,** ví `BarPages` (`skills/bar-pages.ts`): přepínač ji drží, klávesa `hotbar_page` (výchozí oba `Shift`) ukazuje tu druhou, jen dokud je dole, a tažení ji
  otočí do svého konce. Stránka se neukládá, každý vstup do světa začíná na první. Klik na přepínač při drženém `Shift` stránku nechá, i když se klávesa pustí.
- **Klávesa** (`input/page-key.ts`) má vlastní posluchače v capture fázi: stránka musí být otočená dřív, než se přečte číslo. Zapomene se se ztrátou okna, skrytím stránky,
  fokusem textového pole, puštěním `Cmd`, nabídkou nebo mapou (ptá se `ctx.ready()` každý snímek) a `Shift` také hned, jak kterákoli klávesa nebo klik myší řekne, že dole není. Prstu se
  neptá, o klávesnici vedle tabletu nemusí vědět. Psaní s `Shift` je psaní. `Esc` platí i s drženým `Shift`.
- **Přepínač `1 | 2`** je jedno tlačítko na pravém konci lišty (`.bar-page`): ťuknutí stránku otočí. Klik myší na polovinu, která už svítí, nechá stránku, kterou je vidět, i při drženém `Shift` (myš se pozná podle `pointerdown`: `click` v Safari říká „mouse“ i o prstu, změřeno v simulátoru). Kreslí se jen u lišty s více než deseti pozicemi. Druhá stránka
  má studenější rám.
- **Deset teček** nad sloty ukazuje druhou stránku: prázdná pozice nemá tečku, světlá jde použít, šedá se obnovuje (nebo chybí mana, úroveň, kusy), zářící je dovednost, jejíž chvíle právě
  je (přerušení, `calls`): místo tečky je dvakrát větší kosočtverec, aby stačil tvar i bez barvy. **Tentýž kosočtverec** má na horní hraně slot, který volá na zobrazené stránce; tečka nad ním po tu dobu zmizí. Leží-li přerušení na obou stránkách, volá jen ta, kterou je vidět. S ní svítí přepínač a číslo té stránky, kterou je potřeba stisknout (prstům i s kosočtvercem). Společné přebíjení a chybějící cíl tečku nezmění, jinak by blikala celá řada.
- **Co hráč stiskl, to platí:** když se `Shift` pustí mezi stiskem a kliknutím, použije se pozice, na které stisk začal. Totéž platí pro pravé tlačítko (Windows ho hlásí až po puštění) a pro věc, kterou prst zvedne po půl vteřině.
- **Přetahování:** věc podržená 0,4 s nad přepínačem (`CARRY_MS`) otočí stránku; po puštění je ještě 0,9 s vidět, kam padla, a vrátí se ta předchozí; dokud je ruka na liště pro další věc, stránka počká, jinak by ta věc spadla na druhou. Puštění přímo na přepínači nezmění nic. Konec tažení řekne vrstva všem
  cílům (`DropTarget.ended`).
- **Vyměněné obrázky** slotů si lišta drží pro obě stránky, otočení nic nestaví ani nestahuje: obrázky druhé stránky se načtou předem.
- Nová pole `ActionBarState`: `page`, `turnPage`, `pageKey`, `fresh`. Jdou přes `setSkillContext`, `combat-hud.ts` ani `app.ts` o nich nevědí.

## Střed a stavy

- M4.11: odznak úrovně nad lištou nahradil medailon v řadě ukazatelů (viz výše), řádek
  `.action-bar__top` zmizel. M4.9: čip odpočinku `.hud__rest` už není.
- Kontejner `.combat-hud` (`data-testid=combat-hud`) nese třídy `combat-hud--attacking`,
  `--sitting`, `--dead`, `--low-hp` a CSS proměnnou `--bar-slots` (skutečný počet slotů pro šířku
  středu). `CombatHud.elements` zůstává `[vlastní, cíl, smrt]`.
- M7: nad řadou ukazatelů vlastní lišta sesílání (`.cast-bar--own`, `ui.cast.casting {name}`,
  zbývající sekundy `ui.cast.remaining`, po přerušení krátce `ui.cast.interrupted`; M4.11:
  uprostřed, 44 % šířky řady; M4.13: nad medailonem celé řady), nad pruhem životů řada vlastních účinků (`.effect-row--self`,
  `data-testid=effects-self`; M4.11: hned nad řadou ukazatelů vlevo, 28 % šířky řady, od M4.13
  asi sedm ikon vedle lišty sesílání, další řady rostou nahoru), v rámečku cíle pod pruhem života lišta sesílání cíle a řada jeho
  účinků (`effects-target`). U hráče v cíli ukazuje rámeček i cíl cíle (`PlayerState.targetId`).
- **R2.1** (`styles/fights.css`, [client-skills.md](client-skills.md) „Boj na obrazovce“): zlatá nebo šedá lišta sesílání cíle, volající slot (`action-slot--calls`), slot, který ještě čeká na slabší cíl (`action-slot--waits`, R2.2, i jako tečka druhé stránky), štít na ukazateli
  životů (`.gauge__shield`, `--shield-from`, `--shield-to`; číslo `+N` stojí u pravého konce, hodnota uprostřed se nehne, pod 150 px šířky pruhu zmizí) a slovo `.dodge-word`: visí na řadě
  ukazatelů (`.vitals`) nad místem vlastní lišty sesílání, ať tam lišta je, nebo ne, takže nic neposune a začátek vlastního sesílání neposune je; s `data-hud-solid` pod ním zmizí jmenovky.
- **Rámeček cíle v boji neposkočí** (R2.1, `.target__now`): „Cílí na tebe!“ a pruh sesílání mají jeden společný řádek, který v rámečku zůstává, i když v něm nic není; sesílání řádek překryje. Rámeček je
  široký 240 px, s dlouhým jménem až 300 px („Prastarý kamenokrunýř“ se lámal na dva řádky a hlášky ležely přes něj); co v boji přichází a odchází, šířku nemění (`contain: inline-size`).

## Přetahování (M4.16)

Do M4.15 přetahování mezi sloty nefungovalo myší v žádném prohlížeči: slot na `mousedown` volá
`preventDefault()` (klik mu nesmí nechat fokus) a tím se HTML5 tažení nikdy nezačne. `ui/drag/` proto
používá jen pointer events, stejně pro myš, prst i pero, a v HUD žádné HTML5 tažení nezůstalo. Nativní tažení
by navíc spolklo puštění kláves chůze a „pustit mimo“ by nešlo odlišit od `Esc`.

- Jedna vrstva na návštěvu světa (`WorldHud.drag`) pro lištu, knihu dovedností i okno Postava. Stisk levým
  tlačítkem zdroj připraví, po 6 px začne tažení: kopie obrázku jde za ukazatelem, zdroj zesvětlá a místo,
  kam věc jde pustit, se rozsvítí. Kratší pohyb zůstává klikem, klik po tažení se zahodí.
- **Prst** (`pointerType` `touch`) začíná jinak, myš a pero beze změny. Zdroj to říká sám (`DragSource.finger`):
  - `hold` (sloty lišty): prst musí na slotu 0,4 s klidně ležet (`HOLD_MS`, do 10 px pohybu), pak se slot zvedne a obrázek je hned pod
    prstem. Dřív se nezvedne nic: ťuknutí, i když o pár px ujede, dovednost použije, švihnutí neudělá nic. Prst zvednutý po podržení na
    místě také neudělá nic, ani když se u kraje slotu o pár px zachvěje. Důvod: prst, který při boji ujel nahoru, dřív dovednost z lišty natrvalo odebral.
  - `move` (výchozí: batoh, kniha dovedností): tažení začne po 12 px (`FINGER_DRAG_START_PX`), bez čekání.
  - `aside` (mřížka truhly vyšší než okno, `touch-action: pan-y`): totéž, ale jen do strany. Pohyb nahoru nebo dolů patří seznamu a tenhle
    dotyk už nic nezvedne. Zdroj se ptá při každém stisku, protože mřížka se do okna může zase vejít.
  - Od chvíle, kdy prst něco nese, vrstva ruší `touchmove`. Safari by jinak prst vzalo zpátky seznamu pod ním i po zvednutí věci:
    20 px do strany, pak nahoru, a tažení skončilo (`pointercancel`).
  - Klik po tažení prstem přijde v Safari na iPadu až 10–25 ms po `pointerup` (myš ho pošle hned). Vrstva na něj čeká do dalšího
    stisku, nejdéle 0,5 s (`LATE_CLICK_MS`), jinak by podržený slot při zvednutí prstu dovednost použil.
  - Na zaseknuté stránce může časovač přijít dřív než to, co prst stihl udělat; rozhoduje proto čas události, ne časovač.
- Dlouhé podržení prstu není pravé tlačítko: `contextmenu` s `pointerType` `touch` slot nevyprázdní a věc v batohu nenasadí ani nevypije,
  jen se neotevře nabídka prohlížeče.
- Cíl je nejvnitřnější registrované místo pod ukazatelem, které věc přijme. Jinde rozhoduje zdroj:
  slot lišty se víc než 24 px od ní (`REMOVE_DISTANCE_PX`) vyprázdní a u obrázku je předem napsáno
  „Odebrat z lišty“; v mezeře nebo těsně vedle se nestane nic.
- Bez změny ho ukončí `Esc` (`App.escape` se vrstvy ptá první, okna zůstanou otevřená), pravé tlačítko, ztráta
  ukazatele nebo okna prohlížeče, zavření okna, ze kterého se táhne, otevření okna přes HUD (`M`, `F10`), smrt a nová místnost.
- Z knihy nebo batohu na plný slot: co v něm bylo, jde na první prázdný (když žádný není, zmizí). Co už na liště
  je, se přesune, nikdy tam není dvakrát (`dropMessages`).
- Útok nemá vlastní klávesu. Když z lišty zmizí poslední a akce `attack` žádnou nemá, hláška řekne, že ho vrátí
  kniha dovedností (`attackLeft`, `ui.bar_drag.attack_gone`).
- Posluchače visí na `window` jen po dobu stisku. Chůze při tažení běží dál a puštění klávesy ji zastaví.

## Žhavá země (M4.18)

- **Žhavá země (`ui/hazard-hud.ts`, `ui/styles/hazard.css`):** dokud platí `hazard_state`, stojí první v řadě vlastních účinků hranatý štítek
  s plamenem (tooltip `ui.hazard.hint`, procenta z `__WORLD_GUIDE__.hazards`) a okraj obrazovky slabě žhne; každé popálení ho na 250 ms
  rozsvítí. S omezeným pohybem okraj jen klidně svítí. Čtečka dostane jednu větu na dotek. Štítek vkládá zvenku `update()` v každém snímku,
  protože řada účinků se při změně staví znovu. Nová místnost a smrt stav smažou, server ho po `self` pošle znovu.
- „Zobrazit polohu“ (kód místa u chatu a v atlasu, M4.18) už není: pozici postavy nese každá zpráva ze „Zpětné vazby“. Uložené
  `interface.showLocation` starších verzí se při načtení zahodí, ostatní nastavení zůstanou.

## Monitor výkonu (M4.16)

Jeden přepínač „Monitor výkonu“ (Nastavení → Grafika, `interface.monitor`) místo ukazatele FPS a odezvy.
Zapnutý ukáže celý panel (`.perf`) vlevo dole mezi pilulkou běhu a chatem, bez dalších úrovní:

| Řádek | Obsah                                                                                                             |
| ----- | ----------------------------------------------------------------------------------------------------------------- |
| 1     | FPS za poslední sekundu, nejhorší 1 % (průměr nejpomalejšího 1 % z 600 snímků), čas snímku a z toho podíl skriptu |
| 2     | odezva (medián 5) a kolísání (průměrný rozdíl sousedních, 10 vzorků), velikost obrazu a kvalita                   |
| 3     | volání vykreslení, trojúhelníky, textury (celý snímek se všemi průchody)                                          |
| 4     | hráči, tvorové a lidé v okolí, M4.19 i boti (kreslí se jako hráči), „Zkopírovat měření“                           |
| 5     | jen `gm` a `admin`: tick serveru (`server_perf` každé 2 s; hráči ho server neposílá)                              |
| 6     | M4.19, jen `gm` a `admin`: procesor a paměť procesu serveru (100 % = jedno jádro), počet botů v zóně              |

- **Barva** patří jen číslu, které je problém: nejhorší 1 % pod 20 FPS, odezva přes 150 ms, tick od 80 % svého
  času, procesor serveru od 80 % jednoho jádra (`PerfLine.bad`). Druhé sloupce prvních dvou řádků začínají na stejném místě.
- **Podíl skriptu** = čas uvnitř našeho snímku kreslicí smyčky ku času mezi snímky. Vytížení procesoru
  a grafiky prohlížeč neprozradí, proto tu není. Neznámá hodnota je „–“, mezera přes 1 s (skrytá záložka)
  není pomalý snímek a měření začne znovu.
- **Místo:** šířka chatu (vedle okna Postava končí se stejným okrajem), výška `--perf-h`
  (`styles/hud-layout.css`, 0 = vypnuto) zvedá levý sloupec a ubírá chatu, takže se nic nepřekrývá. Písmo
  má aspoň 11 skutečných px i při měřítku 0,8. Pod rozhovorem a obchodem zbývají dva řádky, aby se vešel
  řádek pro psaní do chatu; „Zkopírovat měření“ je tam jako ikona na konci druhého. V úzkém panelu zmizí vedlejší čísla, kopie má vždy všechno.
- **Cena:** vypnutý neběží vůbec (žádný háček snímku, časovač ani ping). Zapnutý zapíše za snímek dvě čísla
  do pevných polí, texty se mění jednou za sekundu a jen tam, kde se liší (`contain: strict`).
- **Kopie a hlášení:** `perfText` = panel, verze, čas, zóna a pozice, prohlížeč a okno, nejvýš 1200 znaků, nikdy
  jméno ani e-mail. Totéž (z chvíle otevření dialogu) jde se zapnutým monitorem do „Zpětné vazby“
  jako `context.performance`; dialog to říká a správci to uvidí v detailu hlášení i v `reports show`.

## Znak pocestného (M4.19)

Bota serveru (`PlayerSnapshot.bot`) pozná každý: na jmenovce má malou postavu s holí a tlumenější jméno
(`nameplate--bot`, `render/players.ts`), v rámečku cíle řádek „Pocestný. Postavu řídí hra.“ (vysvětlení ustoupí, když má bot cíl). Kresba je
jedna, `ui/bot-sign.ts` se `styles/bot-sign.css`. Vypnout to nejde. „Ve hře je N postav“ (`characterCount`) i „V okolí“ boty počítají (přání majitele 24. 12., proto „postav“, ne „hráčů“); „Správa hry“ dál rozlišuje hráče a boty (`playerCount`). Na minimapě
a mapách jsou menší a šedozelení (`BOT_COLOR`), pod skutečnými hráči. Nová úroveň bota ukáže jen kruh, bez nápisu přes obrazovku. Test
`ui/bot-sign.test.ts`.

## Rozmístění (`ui/styles/gauges.css`)

- Dole uprostřed, `bottom: 40px` (M4.9; dřív 64 px nad řádkem nápovědy ovládání, který zmizel),
  nad lištou zkušeností a štítkem verze. Pilulka běhu (`.hud__meta`,
  `styles/controls.css`) sjela na `bottom: 22px` a levý sloupec `.hud__left` (průvodce a chat)
  končí 50 px nad spodkem místo 66 px.
- Rozměry jsou sdílené tokeny na `.screen--world`, aby je viděl i levý sloupec a seznam chatu:
  `--hud-width = 100vw / --ui-scale` (místní šířka zvětšeného `.hud`; `vw` uvnitř zoomu se
  měřítkem nedělí a media queries vidí skutečnou šířku okna), `--chat-edge` (pravý okraj chatu
  `12px + --chat-w` a od druhého kola M4.11 24 px vzduchu), místo vpravo od
  chatu `--cluster-room` a `--fit` (místo na 1 px plné velikosti celku, od druhého kola M4.11
  724 px = lišta 519 + skupina tlačítek oken 205 včetně mezery 10; R2.1 849 i se základními akcemi a přepínačem stránek).
  Každý rozměr je `max(spodní mez, min(hodnota zlomu, plná hodnota × --fit))`: slot plně 46 px,
  spodní mez `--slot-min` 30 px; M4.11 výška lišty `--bar-h`, řada ukazatelů `--vital-h` a
  `--medal`, tlačítka oken `--menu-btn` a `--menu-block` (M4.9 `--gauge-h`/`--gauge-w` zmizely).
- **Tokeny pro prsty (M6.7):** plná velikost slotu a mezery je `--slot-full` a `--slot-gap-full` (46 a 5), spodek celku `--cluster-floor` (40 px), spodek
  levého sloupce `--left-floor` (50 px), spodek pravého `--topright-floor` (0). Kdo potřebuje výšku HUD, vezme `--hud-height`, ne `100vh`. Na počítači mají
  stejné hodnoty jako dřív, celá tabulka je v [client-touch.md](client-touch.md#tokeny-rozložení).
- Kotvou je střed lišty (M4.11): `left = min(max(50 %, --cluster-edge + polovina lišty), 100 % −
(polovina lišty + blok oken) − 8 px)` a `translateX(−polovina lišty)`, takže lišta je při
  dostatku místa přesně uprostřed, blok oken visí vpravo, celek nevleze pod chat a pravým okrajem
  nikdy neuteče z obrazovky (druhé kolo: mez pravého okraje platí poslední; s `max(50 %, …)`
  navrch utíkala tlačítka oken ve složeném rozložení, např. 1024 × 768 při měřítku 1,4, za pravý
  okraj).
- **Skládání (M4.9):** deset slotů se vedle chatu nevejde všude (např. 1024 × 768 při měřítku
  1,4: místní šířka ~731 px, chat zabere 428 px). Když je místo vpravo od chatu (oprava 4. kola:
  šířka − pravý okraj chatu − 8 px vzduchu − 14 px od kraje, `--chat-air` 24 px se jinak drží pro
  umístění; dřív se počítalo s plnými 24 px a 1280 × 720 při 1,4 se zbytečně skládalo) menší než
  `--cluster-min` (M4.14: 448 px = celek se sloty 30 px), přepne se schod
  `--cluster-stacked` z 0 na 1 px: celek se vycentruje přes celou šířku (`--cluster-edge` 8 px,
  o 8 px výš, aby pod pruhem životů zůstala pilulka běhu) a levý sloupec se zvedne o
  `--cluster-lift` (M4.11: lišta + řada ukazatelů + jedna řada ikon účinků, `--bar-h + --medal +
40px`), takže chat je nad celkem, ne pod ním. Výška chatu (`--chat-h`) odečte stejné
  zvednutí. M4.13: místo vpravo od chatu se počítá ze staré šířky (`--chat-w-legacy`). Schod je `clamp` obrovského násobku, vypnutí délky `max(a, b − schod ×
100000)`.
- ≤ 960 px menší sloty a mezery, ≤ 720 px ještě menší (chat je tam `min(300px, 60vw)`,
  `--chat-edge` to bere v úvahu, celek je pak vždy složený), ≤ 600 px sloty až 22 px, aby se deset
  vešlo do jedné řady.
- M5.1: pruh invaze a karta odměny ([client-events.md](client-events.md)) jsou nahoře pod
  kompasem (pod pruhem údržby, když je vidět) ve vlastním slotu `.hud__events`
  (`WorldHud.mountEvents`); rámeček cíle a hlášky jdou níž o jejich výšku. Odznak `XP ×N` je
  pilulka uvnitř lišty zkušeností za popiskem (`ProgressHud.mountBoostBadge`), ukazatelům ani liště
  akcí nepřekáží.
- **Vrstvy a horní střed (revize sloučení):** `.nav-minimap` má `isolation: isolate`, takže
  `z-index` jejího kruhu neprosákne ven, a `.hud__maintenance` má `z-index` 10, nad vrstvami
  cestování (4 a 5): obrazovka „Probíhá údržba“ kryje celý HUD. Nápis oblasti začíná na
  `--area-banner-top` (20 % výšky okna v místních px, ale vždy pod nápisy údržby a událostí a pod
  rámečkem cíle), oznámení objevu až pod ním. Hlídá to `ui/hud-scale-css.test.ts`.
- Pruh s odpočtem údržby (P1.2, [client-maintenance.md](client-maintenance.md)) je nahoře pod
  kompasem a celku nepřekáží; obrazovka „Probíhá údržba“ je poslední vrstva HUD a celek zakryje
  (`.combat-hud` má `transform` a sklo ukazatele `isolation: isolate`, takže vnitřní vrstvy z nich
  nevylezou).
- Okno postavy s batohem (M4.14, `C`/`I`, [client-inventory.md](client-inventory.md)) končí 8 px nad
  řadou ukazatelů (ta vede od M4.13 i nad tlačítky oken), takže ukazatele, lišta i tlačítka zůstanou
  při otevřeném okně vidět a použitelné; od místní velikosti 1600 × 740 px sedí okno vpravo pod
  minimapou; hlášky (`.hud__notice`, `.hud__toast`) a panel smrti jsou nad ním. Krátká hláška stojí 2,5 s, celá věta, než se dá přečíst (60 ms na znak, nejvýš 10 s, `ui/notice-time.ts`). Oznámení o sebrané
  kořisti (`.loot-toasts`) jsou nad celkem (`bottom: 212px`, místní px), s otevřeným oknem postavy na
  jeho horní hraně. Od M4.10 jdou na lištu dát
  použitelné předměty (viz výše).
- Kniha dovedností (`K`) se otevírá nad celkem s rezervou 190 px dole (viz
  [client-skills.md](client-skills.md)).

## Testy

`ui/vital-gauge.test.ts`: `gaugeModel` (ořez, NaN, nízké zdraví jen živé), `lowHpNotice`,
`gaugeDigits`. M4.11 `ui/hud-menu.test.ts`: pořadí tlačítek, výchozí klávesy C a I, K, M, ikony,
tooltip s klávesou i bez ní, `ariaKeyShortcut`. M7: `ui/action-bar.test.ts` (rozložení podle
`hotbar` s 10 sloty a klávesami 1–9, 0, zámek, vypnutí bez cíle, sesílání, odpočet a GCD, nádech
many, tooltip), `ui/hotbar-drag.test.ts`, M4.16 `ui/drag/drag-layer.test.ts`, `skills/hotbar-outbox.test.ts`,
`ui/perf-monitor/perf-monitor.test.ts`, `ui/icons.test.ts` (každé `SKILL_ICONS` id má kresbu,
M4.11 ikony oken mají čistá data cest). `ui/combat-hud.test.ts`: `actionBarModel` (10 slotů,
vypnutí, tooltipy včetně důvodu u cíle, na který zaútočit nejde, zvýraznění), `attackStyleOf`,
`boundKeyText`, `barPercent`. `ui/hud-scale-css.test.ts` staticky hlídá sdílené tokeny celku
(dělení `vw` měřítkem, `--fit`, meze, `--bar-h`, `--vital-h`, `--medal`, `--menu-btn`,
`--cluster-full` 718 a `--cluster-min` 476 px (M6.1), `--menu-gap`, schody velkých obrazovek), kotvu ve
středu lišty s mezí pravého okraje navrch, skládání pod chat
(`--cluster-stacked`, `--cluster-edge`, zvednutí `.hud__left` a seznamu chatu), vodorovné
zrcadlené pruhy (ořez zprava a zleva, zpožděná stopa, bez kulatých tvarů na pruhu), container
queries textu, statickou záři a vypnuté přechody při omezeném pohybu, horní sloupec
(`--topleft-bottom` 184 / 58 px, karta průvodce nahoře v levém sloupci, schod úzkého okna, vizuálně skrytý panel bez `display: none`,
odvozená umístění `.hud__left`, průvodce, okno postavy a jeho vrstvy, minimapa v rohu), samostatnou kulatou
skupinu tlačítek oken vysokou jako lišta a tooltip, který nesahá přes pruhy, umístění řady účinků a lišty sesílání, posun `.hud__meta` a šířku a umístění
knihy dovedností. Vzhled se ověřuje v prohlížeči: M4.11 ve skutečném HUD (bez serveru, přes CDP)
při 1920 × 1080, 1600 × 900, 1280 × 720 a 1024 × 768, měřítko 1 a 1,2, stavový panel zapnutý
i vypnutý, nízké zdraví, průvodce, chat, cíl, pruh údržby a invaze, navíc složený celek při
1024 × 768 a měřítku 1,4 a omezený pohyb; automatická kontrola překryvů obdélníků. M4.13 přidává
statické hlídání řady přes celý celek, tooltipů, šířky a výšky chatu (a toho, že se nedá měnit)
a stejnou kontrolu v prohlížeči při osmi velikostech okna (600 × 900 až 2560 × 1440) a měřítku 0,8,
1, 1,2 a 1,4: hrany řady a střed medailonu do 1 px, lišta proti M4.12 do 1 px.

R2.1: `ui/hotbar-pages.test.ts` (deset slotů pro dvacet pozic, tečky, přepínač, tažení, skutečné texty), `skills/bar-pages.test.ts`, `input/page-key.test.ts` (každý způsob, jak se klávesa ztratí),
záznam klienta `client-bar-pages`.

## Omezení

- Lišta má dvě stránky po 10 slotech, kód předpokládá nejvýš dvě. M4.10: předměty na liště jen použitelné
  (lektvary, tonika).
- Velmi úzké okno nebo velké měřítko: celek je složený pod zvednutým chatem, chat má pak méně
  řádků (panel aspoň 118 px) a průvodce se posouvá uvnitř; skrytý chat (`H`,
  [client-chat.md](client-chat.md)) místo uvolní. Zvednutí počítá s jednou řadou ikon účinků;
  druhá a další řada (na těchto šířkách víc než tři až čtyři účinky) zasáhne do spodku chatu (stejně jako v M4.9).
- M4.11: tlačítka oken jsou při spodní mezi slotů (30 px) jen ~18 px velká; celek se ale v tu chvíli
  složí a zase zvětší. Mapa je celoobrazovkový překryv, takže její tlačítko během otevřené mapy
  není vidět (stav se srovná po zavření). Bez stavového panelu se jméno postavy, oblast a počty
  hráčů na obrazovce neukazují (oblast dál ukazuje minimapa).

- M4.13: oznámení objevu místa ([client-travel.md](client-travel.md)) je uprostřed obrazovky;
  při velkém měřítku na malém okně (1280 × 720 při 1,4) přes chat krátce přejde jeho nápis.

## Popisky ve světě pod HUD (M4.11, první kolo doladění)

HUD leží nad vrstvou jmenovek (CSS2D, `#viewport .labels`) a je částečně průhledný (kompas, chat,
okraje rámečku cíle), takže jmenovka pod ním byla nečitelná a rušila i HUD („Mech 13 m rouk“).
`ui/hud-occluders.ts` (`collectHudOccluders`, `HUD_OCCLUDER_SELECTOR`, čisté `rectsOverlap`) čte
obdélníky pevných kusů HUD (panely, kompas a od M4.13 i vzdálenosti pod ním, kruh a podstavec minimapy, chat, průvodce, ukazatele,
lišta a tlačítka oken, sesílání, lišta XP, chůze, monitor výkonu, verze, pruhy událostí a údržby, okno postavy, panel cestovního kamene;
skrytý stavový panel ne) v pixelech klienta. `App.syncLabelOccluders` je čte ve snímku světa nejvýš
každých 200 ms a předá `WorldView.setLabelOccluders`; `NameplateDeclutter.setOccluders` pak každé
jmenovce, popisku kořisti a bublině, jejíž vykreslený (posunutý) obdélník některý překrývá, dá třídu
`label--under-hud` (`hud.css`: od M4.13 úplně zmizí a nebere myš, dřív
průhlednost 0,12 – s víc moby a větším chatem působily stíny jmen jako špína; zpět se vrací za 0,15 s
mimo omezený pohyb). Mob zůstává vidět přes průhledný HUD a na minimapě. Test
`render/nameplate-declutter.test.ts`, `ui/hud-occluders.test.ts`.
