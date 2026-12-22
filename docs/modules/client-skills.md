# Dovednosti v klientovi: kniha dovedností, lišta, sesílání, účinky, assist (`apps/client`, M7)

> Nejde o herní modul simulace (dovednosti počítá `packages/sim`, moduly `skills` a `effects`,
> viz [skills.md](skills.md) a [effects.md](effects.md)), ale o část klienta. Specifikace:
> [docs/milestones/M7.md](../milestones/M7.md) §9, rozhodnutí
> [ADR 0031](../adr/0031-skills-effects.md) (dovednosti a účinky) a
> [ADR 0032](../adr/0032-hotbar-persistence.md) (lišta na serveru), kontrakty v
> [docs/CONTRACTS.md](../CONTRACTS.md) (protokol v9). Lišta akcí a koule:
> [client-hud.md](client-hud.md).

## Účel

Klient jen ukazuje a posílá záměry: `skill_use {skillId, targetId?}` z lišty a `hotbar_set
{slot, entry}` z knihy dovedností a lišty. Výsledky (poškození, uzdravení, účinky, obnovení,
sesílání, uložená lišta) přicházejí ze serveru. Klient nic nepředpovídá kromě odpočtu časů,
které server posílá relativně (`remainingMs`).

## Soubory

| Oblast                 | Soubor (`apps/client/src/`)                                                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Katalog                | `skills/catalog.ts` – `bakedSkillCatalog()` (Vite define `__SKILL_CATALOG__` = `skillCatalogOf(bundle)`), `defaultHotbar`, `classSkillIds`, `skillOf`, `knownAtLevel`, `TEST_SKILL_CATALOG` |
| Stav návštěvy světa    | `skills/skill-state.ts` – `SkillClientState` (známé dovednosti, lišta, obnovení, GCD, vlastní sesílání, účinky), `effectRowModel`, `remainingLabel`, `timerFraction`, `predictedSpeedMps`   |
| Texty dovedností       | `skills/skill-text.ts` – řádky tooltipu a knihy (`skillTooltipLines`, `skillStatsLines`, `effectLines`, `modifierValueText`)                                                                |
| Assist                 | `skills/assist.ts` – `nearestAttacker` (`T`), `assistTarget` (`/assist`)                                                                                                                    |
| Zprávy                 | `net/skill-messages.ts` – kontroly tvaru 8 nových S→C zpráv; `net/connection.ts` (`onSkills` … `onHotbarRejected`); `net/combat-messages.ts` (`heal`, `periodic`)                           |
| Kniha dovedností       | `ui/skill-book.ts` (panel), `ui/skill-book-model.ts` (čistý model, `firstEmptySlot`)                                                                                                        |
| Lišta, přetahování     | `ui/action-bar.ts`, `ui/hotbar-drag.ts` (viz [client-hud.md](client-hud.md))                                                                                                                |
| Lišty sesílání, účinky | `ui/skill-hud.ts`, napojení v `ui/combat-hud.ts` (`SkillHudSource`)                                                                                                                         |
| Efekty ve 3D           | `render/skill-fx.ts` – `SkillEffects` (záře sesílání, záblesk zásahu, kruh znehybnění), `WorldView.setCasting/showSkillImpact/setRooted`                                                    |
| Plovoucí čísla         | `render/combat-fx.ts` (`floatingTextFor`: zelené `+N` u uzdravení, menší čísla tiků), styly v `ui/hud.css`                                                                                  |
| Klávesy, nastavení     | `input/keymap.ts` (`hotbar_1`…`hotbar_5`, `target_attacker`, `skill_book`), `settings/settings-store.ts` (`migrateBindingsToV5`)                                                            |
| Chat                   | `chat/slash-commands.ts` (`/assist`), `chat/chat-controller.ts` (volba `assist`)                                                                                                            |
| Napojení               | `app.ts` (`useHotbarSlot`, `useSkill`, `toggleSkillBook`, `targetAttacker`, `assist`, obsluha zpráv), `main.ts`                                                                             |

## Katalog

Build peče do klienta `__SKILL_CATALOG__` (tvar `SkillCatalog` z `@ronnage/content-schema`):
jméno a popis (i18n klíče), ikona (`SKILL_ICONS`), rodina efektu (`vfx`), úroveň, mana, obnovení,
sesílání, dosah, cíl, účinky pro tooltip, seznam dovedností každé třídy, `gcdS` a `hotbarSlots`.
Starší bundle bez dovedností = `null`: lišta zůstane jako v M4.8.1 a kniha je prázdná. Nová
třída nebo dovednost tak v klientovi nepotřebuje kód, jen YAML (ikona musí být z pevné sady
vlastních kreseb `ui/icons.ts`, test hlídá, že každé id má kresbu).

## Lišta a dovednosti

- Výchozí lišta (`defaultHotbar`, stejné pravidlo jako server): útok, sednout, první
  `hotbar_slots − 2` dovednosti třídy. Ukazuje se, než po spawnu, převzetí nebo obnovení spojení
  dorazí `hotbar`.
- Aktivace slotu (klávesa 1–5 nebo klik, `App.useHotbarSlot`): útok → stejný záměr jako `F`,
  sednout → jako `V`, dovednost → `App.useSkill`.
- `useSkill` odmítne lokálně (stejnými texty jako server) nenaučenou dovednost
  (`error.skill_level`), běžící sesílání (`error.skill_casting`), běžící obnovení nebo GCD
  (`error.skill_cooldown`, s tolerancí 150 ms) a u dovednosti na nepřítele chybějící
  (`error.skill_no_target`), nevhodný (`error.skill_invalid_target`) nebo mrtvý cíl. Jinak pošle
  `skill_use`: nepřítel = vybraný živý mob, spojenec = vybraný živý hráč (jinak bez `targetId` →
  na sebe), na sebe = bez cíle. Nejvýš 4 za sekundu (server 5/s). Dovednost se sesíláním nejdřív
  uvolní držené klávesy pohybu (server postavu na sesílání zastaví). Ostatní odmítnutí přijdou ve
  `skill_rejected` a ukážou se jako krátké upozornění.
- `skills {known}` mění zámky na liště a v knize; nově naučené dovednosti (rozdíl proti předchozímu
  seznamu v téže místnosti, typicky po zvýšení úrovně) ukáže upozornění `ui.skills.learned {name}`.
  Před prvním `skills` platí `levelRequired <= úroveň` z `progress`.
- `cooldowns` (úplný snímek) se ukotví k času přijetí a odpočítává lokálně (`SkillClientState`).

## Kniha dovedností (`K`)

- Neblokující panel HUD vpravo, vlevo od sloupce minimapy (`.hud__skills`, `data-testid=skill-book`),
  svět běží dál a lišta zůstává dosažitelná. Rozložení po sloučení s M5 a P1.2 (ověřeno při
  1280 × 720, `ui/styles/skills.css`): panel začíná pod bannerem údržby (52 px +
  `--maintenance-banner-h` + 6 px), šířka (260–340 px) se zúží, aby nezasahoval do rámečku cíle
  uprostřed, a končí nad spodním shlukem (koule, lišta, lišta sesílání, ~220 px rezerva), jinak
  se posouvá uvnitř. Když vedle rámečku cíle nezbývá ani 260 px (HUD užší než asi 1190 px po
  vydělení `--ui-scale`, např. 1024 × 768 nebo 1280 × 720 se škálou 1,2), panel sjede pod
  nejvyšší rámeček cíle (cíl cíle, lišta sesílání, dvě řady účinků): začíná na 200 px, s bannerem
  údržby na 254 px (skok v CSS přes `--skills-narrow`; ověřeno v Chromiu i se škálou 1,4). Panel postavy (`C`) je od M4.5 vlevo, s knihou se nepřekrývá. `Esc` ho zavře v pořadí překryv → herní nabídka →
  kniha dovedností → panel postavy → cíl (`ui/escape.ts`, akce `close_skill_book`).
- Sekce „Základní akce“ (útok, sednout) a „Dovednosti povolání“ v pořadí obsahu: ikona (táhne se na
  lištu), jméno, sloty, na kterých už je (`ui.skills.on_slots`), úroveň (`level_required`, u
  nenaučené ztlumený řádek a `locked`), mana · obnovení · sesílání nebo okamžité · dosah · cíl,
  popis a řádky účinků. Tlačítko „Na lištu“ dá řádek do prvního prázdného slotu (bez myši),
  plná lišta → `ui.skills.bar_full`.
- Nenaučené dovednosti jdou na lištu taky (server to dovolí), na liště mají zámek.

## Lišty sesílání

- Vlastní: z `cast` (start = příchod zprávy, délka `castMs`), konec z `cast_end`; po přerušení
  (`interrupted`) asi 0,9 s „Přerušeno“ červeně. Smrt sesílání zruší. Oprava z revize
  (correctness-2): každé `self` (spawn, převzetí, obnovení spojení) vlastní sesílání zahodí,
  běžící sesílání server pošle hned po `self` znovu (`cast` se zbývajícím časem). `cast_end`
  ztracený během výpadku spojení tak skilly nezablokuje; navíc se sesílání víc než
  `CAST_STALE_SLACK_MS` (2 s) po plánovaném konci bere jako skončené (`castAt`).
- Cíl: ze stavu (`PlayerState`/`MobState.casting` a `castMs`), začátek = kdy klient změnu uviděl;
  po uplynutí délky ještě 300 ms plná, pak se skryje.

## Účinky

- `effects {entity, list, moveFactor?}` pro vlastní postavu a aktuální cíl. Zbývající čas se
  odpočítává lokálně, nová úplná zpráva přijde při každé změně množiny. Při změně cíle klient
  zahodí seznam starého cíle (server pošle seznam nového). Účinky cíle server posílá jen, dokud
  je cíl v AOI klienta (po návratu do AOI pošle seznam znovu), aby výběr nesledoval cizí
  postavu po celé zóně.
- Vlastní řada stojí nad koulí zdraví a je široká jako koule (tři ikony na řádek); další řádky
  přibývají nahoru (`wrap-reverse`), takže řada nikdy nezajede pod vlastní lištu sesílání nad
  akční lištou (ověřeno při 1280 × 720 s 12 účinky).
- Řada ikon: posílení a léčení v čase kulatě se zeleným okrajem, oslabení a poškození v čase
  hranatě s červeným okrajem (tvar i barva), znehybnění s čárkovaným obrysem; zbývající čas
  (`ui.buffs.remaining_s`, od 2 minut `remaining_min`), uplynulá část ztmavne shora, tooltip
  jméno, druh (`ui.buffs.kind_*`), `ui.buffs.rooted` a čas.
- Predikce řízení klávesami (§9.10): rychlost = `playerSpeedMps × (moveFactor × runFactor)` při
  běhu, `playerSpeedMps × moveFactor` při chůzi (`predictedSpeedMps`, stejné pořadí jako server).
  Změna `moveFactor` za chůze přepočte rychlost běžícího záměru. Když server ukončí záměr řízení
  `steer_ack.ended = immobile` kvůli znehybnění, klient po zrušení znehybnění (vlastní `effects`
  bez `root`) při stále držených klávesách pošle nový záměr s novým `seq` (`SteerController.resume`).

## Efekty ve 3D a čísla

- Záře sesílání (barevný pulzující prstenec kolem postavy) u každé entity, která podle stavu
  sesílá; záblesk zásahu (rozpínající se kruh a jiskry) u zásahu dovedností a uzdravení v barvě
  rodiny (`physical`, `arcane`, `frost`, `nature`, `guard`); kruh na zemi pod znehybněnou vlastní
  postavou nebo cílem. Kvalita `low` kreslí jen kruhy bez jisker. Vše procedurální, nic se
  nestahuje.
- `combat_events`: zásah dovedností má `skill` (výpad útočníka a čísla jako u útoku, kritický zásah
  stejným stylem), uzdravení `heal: true` (zelené `+N`, `ui.skills.float_heal`, bez výpadu a bez
  zvuku), tiky poškození/léčení v čase `periodic: true` (menší čísla, bez výpadu). Zvuky jen
  stávající `hit` / `crit` / `miss`.

## Assist a „kdo na mě útočí“

- `T` (`target_attacker`): nejbližší živý mob v AOI, jehož `targetId` je vlastní postava; nikdo →
  `ui.skills.target_attacker_none`.
- `/assist Jméno` (nápověda `ui.skills.assist_help` v `/help`): vezme `targetId` viditelného hráče
  (jméno bez ohledu na velikost písmen) a vybere ho jako cíl (`target`); hráč není poblíž →
  `assist_not_found`, nemá viditelný cíl → `assist_no_target`. Bez jména se ukáže nápověda a text
  v poli zůstane.

## Klávesy a nastavení

Nové akce registru: `hotbar_1`…`hotbar_5` (boj, 1–5), `target_attacker` (boj, T), `skill_book`
(rozhraní, K). Nastavení `version` 5 (stejný klíč `ronnage.settings.v1`): uložený záznam v4 dostane
každou novou klávesu jen tehdy, když ji nepoužívá jiná akce (`migrateBindingsToV5`), jinak zůstane
slot prázdný. `F` (útok) a `V` (sednout) zůstávají. Verze 5 je společná s M5: jedna migrace
v4 → v5 dá nejdřív akcím M5 `pickup` (G) a `inventory` (I) jejich klávesy (`ADDITIVE_ACTIONS`)
a pak akcím M7 (`migrateBindingsToV5`), vždy jen volnou klávesu.

## Texty

Bloky `ui.skills`, `ui.cast`, `ui.buffs`, `error.skill_*`, `error.hotbar_*` a `skill.<id>` v
`content/i18n/cs.yaml` (před `ui.credits`), povinné klíče v
`tools/content-build/src/skills-i18n-keys.ts`. Genderově neutrální čeština. Čísla, která mohou
být desetinná (sekundy, metry, síla, škálování), jsou ICU čísla `{seconds, number}` (česká
desetinná čárka „0,9 s“); content-build holé `{seconds}` v těchto blocích odmítne
(`findBareNumberArgument`, oprava z revize architecture-1).

## Testy

`net/skill-messages.test.ts`, `net/combat-messages.test.ts` (M7 pole), `net/connection.test.ts`
(předávání a odesílání), `skills/catalog.test.ts`, `skills/skill-state.test.ts`,
`skills/skill-text.test.ts`, `skills/assist.test.ts`, `ui/skill-book-model.test.ts`,
`ui/action-bar.test.ts`, `ui/hotbar-drag.test.ts`, `ui/icons.test.ts`, `ui/escape.test.ts`,
`render/skill-fx.test.ts`, `render/combat-fx.test.ts`, `input/keymap.test.ts`,
`settings/settings-store.test.ts` (migrace v4 → v5), `chat/slash-commands.test.ts`,
`chat/chat-controller.test.ts` (`/assist`). Vzhled se ověřuje v prohlížeči (M7.md §16).

## Omezení

- Žádné ikony účinků nad hlavami jiných hráčů, jen vlastní a cíl.
- Lišta sesílání cíle začíná, když klient změnu uvidí (zpoždění interpolace ~1 tik).
- Přetahování na dotyku jen náhradou přes ukazatel (podržet, táhnout, pustit nad slotem).
- Žádné nové zvuky, jen stávající `hit` / `crit` / `miss`.
- Předměty z inventáře (M5) zatím nejdou dát na lištu: slot je jen `action` (`attack`, `sit`)
  nebo `skill`. Lektvar se pije z inventáře (`I`, dvojklik). Sloty předmětů by byly nový typ
  položky v `HotbarEntry`, ve sloupci `character_hotbar.type` a v protokolu (budoucí milník).
- Hlavní chunk klienta má s M5 + M7 asi 920 kB; `chunkSizeWarningLimit` ve `vite.config.ts` je
  proto 1000 kB.
