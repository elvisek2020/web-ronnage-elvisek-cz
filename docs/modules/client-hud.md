# Bojový HUD: koule životů a many a lišta akcí (`apps/client`, M4.8.1, M7)

> Nejde o herní modul simulace (`packages/sim`), ale o část klienta: vlastní životy a mana,
> úroveň, indikátor odpočinku a lišta akcí dole uprostřed obrazovky. Popis a akceptace:
> [docs/milestones/M4.8.md](../milestones/M4.8.md) §M4.8.1, kontrakty v
> [docs/CONTRACTS.md](../CONTRACTS.md) (M4.8.1), sezení v [client-mouse.md](client-mouse.md),
> ostatní HUD v [client-shell.md](client-shell.md). M7 (nastavitelná lišta, dovednosti, lišty
> sesílání, ikony účinků): [docs/milestones/M7.md](../milestones/M7.md) §9, kniha dovedností,
> assist a ostatní části dovedností v [client-skills.md](client-skills.md).

## Účel

Pruhy životů a many z M3 a samostatná tlačítka „Útok“ a „Sednout si“ (M4.8) nahradil jeden
celek: červená koule životů vlevo, lišta akcí s pěti sloty uprostřed a modrá koule many vpravo.
V M4.8.1 šlo jen o klienta (hodnoty ve `vitals`, `progress`, `auto_attack` a `sit_state`).

**M7:** lišta je nastavitelná a uložená na serveru (ADR 0032, zprávy `hotbar` / `hotbar_set`).
Každý slot drží akci (`attack`, `sit`), dovednost povolání, nebo nic; výchozí lišta je útok,
sednout a první tři dovednosti třídy. Nad lištou je vlastní lišta sesílání, nad koulí životů
řada ikon účinků a rámeček cíle má lištu sesílání a ikony účinků cíle.

## Soubory

| Oblast                 | Soubor (`apps/client/src/`)                                                                                                                                                                                 |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sestavení              | `ui/combat-hud.ts` – `createCombatHud` (koule, střed, lišta, rámeček cíle, překryv smrti), `barPercent`                                                                                                     |
| Koule                  | `ui/orbs.ts` – `createOrb('hp' \| 'mp', t)`, čisté `orbModel`, `lowHpNotice`, `LOW_HP_PCT` (25)                                                                                                             |
| Lišta akcí             | `ui/action-bar.ts` – `createActionBar`, čisté `actionBarModel`, `initialActionBarState`, `attackStyleOf`, `boundKeyText`; M7 `slotTooltipText`, `skillKnown`, `fallbackEntries`                             |
| Přetahování            | `ui/hotbar-drag.ts` (M7) – HTML5 drag and drop + náhrada pro dotyk/pero, čisté `decodeDragPayload`, `dropMessages`, `applyHotbarSets`                                                                       |
| Lišty sesílání, účinky | `ui/skill-hud.ts` (M7) – `createCastBar('own' \| 'target')`, `createEffectRow('self' \| 'target')`                                                                                                          |
| Ikony                  | `ui/icons.ts` – vlastní SVG `sword`, `staff`, `sit`, M7 `lock` a `SKILL_ICON_PATHS` (ikona pro každé `SKILL_ICONS` id obsahu, `skillIcon(id)`)                                                              |
| Styly                  | `ui/styles/orbs.css` a M7 `ui/styles/skills.css` (oba importuje `combat-hud.ts`), zbytek rámečku cíle v `ui/hud.css`                                                                                        |
| Napojení               | `ui/screens/world-hud.ts` (`classId` → `attackStyle`, M7 `activateSlot`/`clearSlot`/`dropOnSlot`/`slots`, `mountSkillBook`), `app.ts` (`setAttackKey`, `setSitKey`, M7 `setSkillContext`, `setSkillSource`) |
| Testy                  | `ui/combat-hud.test.ts` (čisté modely M4.8.1), M7 `ui/action-bar.test.ts`, `ui/hotbar-drag.test.ts`, `ui/icons.test.ts`                                                                                     |

## Koule

- `role="meter"`, `aria-label` `ui.combat.hp` / `ui.combat.mp`, `aria-valuemin/max/now`
  a `aria-valuetext` `ui.orbs.hp_valuetext|mp_valuetext {value, max}`. Uvnitř popisek a hodnota
  `ui.combat.bar_value`.
- Hladina tekutiny je CSS proměnná `--orb-level` (0–1) nastavená přes `style.setProperty`, žádný
  inline atribut `style` (CSP).
- `orbModel` ořízne špatné vstupy (nikdy NaN); `low` = koule životů, živá postava a méně než
  `LOW_HP_PCT` procent. Nízké zdraví pulzuje (při omezeném pohybu jen statická červená záře)
  a skrytá živá poznámka `.orb__sr` jednou za každý pokles řekne `ui.orbs.hp_low`
  (`lowHpNotice`: `announce` / `clear` / `keep`).

## Lišta akcí

**M7 – nastavitelná lišta** (podrobnosti [client-skills.md](client-skills.md)):

- Počet slotů = `balance.skills.hotbar_slots` (5) z katalogu dovedností. Obsah slotů je
  `ActionBarState.entries` (`hotbar` ze serveru; než dorazí, výchozí lišta třídy z katalogu
  `defaultHotbar`). Druhy slotů: `attack`, `sit`, `skill`, `empty` (neznámá dovednost = prázdný).
- Klávesy `hotbar_1`…`hotbar_5` (výchozí 1–5) aktivují sloty, nápověda v rohu je jejich klávesa
  (u útoku a sednutí při nepřiřazené klávese slotu dál `F` / `V`). `F` a `V` fungují dál.
- Slot dovednosti: ikona dovednosti, tooltip (`slot_skill_hint {key, name}`, úroveň, čísla, popis,
  účinky, pak stav), vypnutý (`aria-disabled`) před naučením (zámek, `slot_locked`), po smrti,
  při sesílání jiné dovednosti a u dovednosti na nepřítele bez živého moba v cíli
  (`error.skill_no_target` / `error.skill_invalid_target`). Odpočet obnovení je kuželový přechod
  `--sweep` přes slot se zbývajícími sekundami, globální obnovení (GCD) světlejší stín všech
  připravených slotů dovedností, nedostatek many modrý nádech (`slot_no_mana`), sesílaná dovednost
  fialově zvýrazněná. Obnovení slot nevypíná, rozhoduje server.
- Pravé tlačítko na slotu ho vyprázdní (`hotbar_set {slot, entry: null}`), přetažení řádku knihy
  dovedností na slot ho nastaví, přetažení slotu na slot je prohodí (dvě `hotbar_set`). Změna se
  ukáže hned (optimisticky), `hotbar` ji potvrdí, `hotbar_rejected` vrátí poslední potvrzenou lištu
  a ukáže důvod.
- Prázdný slot: čárkovaný rámeček, tooltip `ui.skills.slot_empty_hint {key}` (klávesa knihy
  dovedností); bez katalogu (starší bundle) zůstává M4.8.1 lišta s `ui.action_bar.empty_hint`.
- Časové části (obnovení, GCD, sesílání, účinky) čte `CombatHud` ze `SkillHudSource`: lišty
  sesílání každý snímek, lištu a řady účinků desetkrát za sekundu (jen když něco běží); tooltip se
  přepočítává jen při změně.

**M4.8.1 (výchozí rozložení):**

- Skupina s popiskem `ui.action_bar.label`, přesně `ACTION_BAR_SLOTS` (5) slotů:
  1. **útok** – ikona meče, nebo hole, když má třída `appearance.attack_anim: cast`
     (`attackStyleOf(classId, renderCatalog().classes)`, neznámá třída = meč); nápověda klávesy,
     červené zvýraznění při běžícím auto-útoku; vypnutý bez živého vybraného moba nebo po smrti;
  2. **sednout si / vstát** – `aria-pressed`, zelené zvýraznění vsedě (`restButtonModel`
     z `ui/rest-model.ts`); vypnutý po smrti;
  3. – 5. prázdné čárkované rámečky (`ui.action_bar.slot_empty`, tooltip
     `ui.action_bar.empty_hint`; v M7 první tři dovednosti třídy).
- Vypnutý slot má `aria-disabled` (klik se ignoruje) místo atributu `disabled`, takže tooltip se
  ukáže i tak. Po kliknutí myší fokus na slotu nezůstane, `Tab` se na něj dostane.
- Tooltipy: `ui.action_bar.attack_hint {key}` / `attack_hint_unbound`, `attack_no_target`,
  u vybraného cíle, na který zaútočit nejde, důvod `attack_target_dead` (mrtvý mob,
  `ActionBarState.targetDead`) nebo `attack_not_attackable` (hráč), `attack_active`, `disabled_dead`, `ui.rest.sit` / `ui.rest.stand`, `ui.rest.button_hint {key}` /
  `ui.action_bar.sit_hint_unbound`.
- Klávesy: `CombatHud.setAttackKey(text | null)` a `setSitKey(text | null)` dostávají
  `primaryKeyText(bindings, 'attack' | 'sit', t)`; `App.enterWorld` je volá při vstupu a odběr
  nastavení při každé změně kláves. Text „nepřiřazeno“ nebo null = bez nápovědy (`boundKeyText`).

## Střed a stavy

- Nad lištou čip odpočinku (`.hud__rest`, `role="status"`, `data-testid=rest-indicator`,
  `ui.rest.indicator {factor}`) a odznak úrovně (viditelně `ui.progress.level`, `aria-label`
  a `title` `ui.action_bar.level_label {level}`).
- Kontejner `.combat-hud` (`data-testid=combat-hud`) nese třídy `combat-hud--attacking`,
  `--sitting`, `--dead`, `--low-hp`. `CombatHud.elements` zůstává `[vlastní, cíl, smrt]`.
- M7: nad odznakem úrovně vlastní lišta sesílání (`.cast-bar--own`, `ui.cast.casting {name}`,
  zbývající sekundy `ui.cast.remaining`, po přerušení krátce `ui.cast.interrupted`), nad koulí
  životů řada vlastních účinků (`.effect-row--self`, `data-testid=effects-self`), v rámečku cíle
  pod pruhem života lišta sesílání cíle a řada jeho účinků (`effects-target`). U hráče v cíli
  ukazuje rámeček i cíl cíle (`PlayerState.targetId`).

## Rozmístění (`ui/styles/orbs.css`)

- Dole uprostřed, `bottom: 64px` (nad nápovědou ovládání, pilulkou běhu a odezvou jako dřív
  panel). Levý okraj je `max(50 %, min(pravý okraj chatu + polovina celku, 100 % − polovina celku
− 8 px))` se stejným vzorcem šířky jako chat (`max(260px, min(400px, 40vw))`), takže celek
  nevleze pod sloupec `.hud__left` a pravým okrajem nikdy neuteče z obrazovky.
  Minimapa a panel postavy vpravo nahoře zůstávají volné.
- Měřítko rozhraní (`--ui-scale`, zoom `.hud`): `vw` uvnitř zvětšeného `.hud` se zoomem nedělí
  a media queries vidí skutečnou šířku okna. Celek proto počítá místní šířku
  `--hud-width = 100vw / --ui-scale` a místo vpravo od chatu `--fit` (na 1 px plné velikosti
  466 px); každý rozměr (koule, slot, mezery) je `max(spodní mez, min(hodnota zlomu, plná
hodnota × --fit))`, takže se celek při velkém měřítku na úzkém okně zmenší a vejde se vedle
  chatu (oprava M4.8.1 F1).
- ≤ 960 px menší koule a sloty, ≤ 720 px se celek přesune k pravému okraji (chat je tam
  `min(300px, 60vw)`, `--chat-edge` to bere v úvahu), ≤ 600 px ještě menší. Text v koulích se řídí
  vnitřní šířkou koule (container queries, místní px): pod 70 px menší písmo, pod 60 px bez
  popisku a hodnota se zalomí („180 /“ nad „240“), pod 46 px ještě menší písmo.
- Pod asi 560 px šířky (s měřítkem nad 1 i na trochu širších oknech) se chat (min. 260 px) a celek
  vedle sebe nevejdou ani se spodními mezemi a mírně se překrývají, na obrazovce ale celek zůstane
  celý; skrytý chat (`H`, [client-chat.md](client-chat.md)) místo uvolní.
- M5.1: pruh invaze a karta odměny ([client-events.md](client-events.md)) jsou nahoře pod
  kompasem (pod pruhem údržby, když je vidět) ve vlastním slotu `.hud__events`
  (`WorldHud.mountEvents`); rámeček cíle a hlášky jdou níž o jejich výšku. Odznak `XP ×N` je
  pilulka uvnitř lišty zkušeností za popiskem (`ProgressHud.mountBoostBadge`), koulím ani liště
  akcí nepřekáží.
- Pruh s odpočtem údržby (P1.2, [client-maintenance.md](client-maintenance.md)) je nahoře pod
  kompasem a koulím ani liště nepřekáží; obrazovka „Probíhá údržba“ je poslední vrstva HUD
  a celek zakryje (`.combat-hud` má `transform` a sklo koule `isolation: isolate`, takže vnitřní
  `z-index` koulí z nich nevyleze).
- Inventář (M5, `I`, [client-inventory.md](client-inventory.md)) se otevírá jako překryv nahoře
  (`align-self: start`, 16 px od horního okraje) s výškou nejvýš místní výška okna − 230 px, takže
  koule, lišta a čip odpočinku zůstanou při otevřené tašce vidět (při 1280 × 720 a měřítku 1 končí
  panel kolem 460 px, celek začíná kolem 530 px). Všechny `vw`/`vh` panelu jsou dělené
  `--ui-scale`; na velmi malém okně vyhraje spodní mez 16em a panel se posouvá. Oznámení
  o sebrané kořisti (`.loot-toasts`) jsou nad celkem (`bottom: 212px`, místní px). Do slotů 3–5
  lišty se lektvar zatím nedává.

## Testy

M7: `ui/action-bar.test.ts` (rozložení podle `hotbar`, klávesy slotů, zámek, vypnutí bez cíle,
sesílání, odpočet a GCD, nádech many, tooltip), `ui/hotbar-drag.test.ts`, `ui/icons.test.ts`
(každé `SKILL_ICONS` id má kresbu). `ui/combat-hud.test.ts`: `orbModel` (ořez, NaN, nízké zdraví jen živé), `lowHpNotice`,
`actionBarModel` (5 slotů, vypnutí, tooltipy včetně důvodu u cíle, na který zaútočit nejde,
zvýraznění), `attackStyleOf` (meč/hůl, neznámá třída), `boundKeyText`, `barPercent`.
`ui/hud-scale-css.test.ts` staticky hlídá dělení `vw` měřítkem u `.hud__hint` a `.combat-hud`,
ořez pravého okraje a container queries koulí. Vzhled se ověřuje v prohlížeči (M4.8.md §M4.8.1, snímky
1280 × 720 a 800 × 450).

## Omezení

- M7: lišta má jen 5 slotů (12 + 12 z roadmapy později), žádné předměty na liště (M5 přidá druh
  slotu později), přetahování na dotykových zařízeních jen přes náhradní ovládání ukazatelem.
- Velmi úzké okno (pod ~560 px): mírný překryv s chatem (viz výše).
