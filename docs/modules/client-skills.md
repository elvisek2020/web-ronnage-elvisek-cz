# Dovednosti v klientovi: kniha dovedností, lišta, sesílání, účinky, assist (`apps/client`, M7, M4.9)

> Nejde o herní modul simulace (dovednosti počítá `packages/sim`, moduly `skills` a `effects`,
> viz [skills.md](skills.md) a [effects.md](effects.md)), ale o část klienta. Specifikace:
> [docs/milestones/M7.md](../milestones/M7.md) §9, rozhodnutí
> [ADR 0031](../adr/0031-skills-effects.md) (dovednosti a účinky) a
> [ADR 0032](../adr/0032-hotbar-persistence.md) (lišta na serveru), kontrakty v
> [docs/CONTRACTS.md](../CONTRACTS.md) (protokol v9 z M7; M4.9 žádný tvar nepřidává a vydává se
> v protokolu v10 společně s M4.10, který přidal předměty na liště, viz
> [ADR 0036](../adr/0036-hotbar-items.md)). Lišta akcí a runové ukazatele:
> [client-hud.md](client-hud.md). M4.9 (lišta s 10 sloty, široká kniha dovedností, nastavení v6):
> [docs/milestones/M4.9.md](../milestones/M4.9.md) §5.5–§5.6.

## Účel

Klient jen ukazuje a posílá záměry: `skill_use {skillId, targetId?, seq?}` z lišty a `hotbar_set
{slot, entry}` z knihy dovedností a lišty. Výsledky (poškození, uzdravení, účinky, obnovení,
sesílání, uložená lišta) přicházejí ze serveru. Klient nic nepředpovídá kromě odpočtu časů,
které server posílá relativně (`remainingMs`).

## Soubory

| Oblast                 | Soubor (`apps/client/src/`)                                                                                                                                                                                 |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Katalog                | `skills/catalog.ts` – `bakedSkillCatalog()` (Vite define `__SKILL_CATALOG__` = `skillCatalogOf(bundle)`), `defaultHotbar`, `classSkillIds`, `skillOf`, `knownAtLevel`, `TEST_SKILL_CATALOG`                 |
| Stav návštěvy světa    | `skills/skill-state.ts` – `SkillClientState` (známé dovednosti, lišta, obnovení, GCD, vlastní sesílání, účinky), `effectRowModel`, `remainingLabel`, `timerFraction`, `predictedSpeedMps`                   |
| Texty dovedností       | `skills/skill-text.ts` – řádky tooltipu a knihy (`skillTooltipLines`, `skillStatsLines`, `effectLines`, `modifierValueText`)                                                                                |
| Assist, výběr cíle     | `skills/assist.ts` – `nearestAttacker` (`T`), `assistTarget` (`/assist`); M4.16 `util/tab-target.ts` – `tabOrder`, `TabCycle`, `inPicture` (`Tab`)                                                          |
| Zprávy                 | `net/skill-messages.ts` – kontroly tvaru 8 nových S→C zpráv, čte je funkce `skills` (`effects` slyší i jiné funkce); `net/combat-messages.ts` (`heal`, `periodic`)                                          |
| Kniha dovedností       | `ui/skill-book.ts` (panel), `ui/skill-book-model.ts` (čistý model, `firstEmptySlot`, M4.9 `skillCardText`, `slotsText`)                                                                                     |
| Lišta, přetahování     | `ui/action-bar.ts`, `ui/drag/`, `ui/hotbar-drag.ts`, `skills/hotbar-outbox.ts` (viz [client-hud.md](client-hud.md))                                                                                         |
| Dvě stránky (R2.1)     | `skills/bar-pages.ts`, `ui/hotbar-pages.ts`, `input/page-key.ts` ([client-hud.md](client-hud.md#dvě-stránky-r21)); `features/skills/new-skills.ts` (co přišlo na lištu samo)                                |
| Lišty sesílání, účinky | `ui/skill-hud.ts`, napojení v `ui/combat-hud.ts` (`SkillHudSource`)                                                                                                                                         |
| Efekty ve 3D           | `render/fx/` – samostatná kapitola [client-effects.md](client-effects.md); `WorldView.setCasting/showSkillImpact/setRooted/showEffects`                                                                     |
| Boj (R2.1)             | `fights/` (plochy, sesílání, štít, „Uhni!“), `features/fights/`, `render/cast-plate.ts`, `ui/styles/fights.css`, viz „Boj na obrazovce“                                                                     |
| Plovoucí čísla         | `render/combat-fx.ts` (`floatingTextFor`: zelené `+N` u uzdravení, menší čísla tiků), styly v `ui/hud.css`                                                                                                  |
| Klávesy, nastavení     | `input/keymap.ts` (`hotbar_1`…`hotbar_10`, `target_attacker`, `skill_book`), `settings/settings-store.ts` (`migrateBindingsToV5`, M4.9 `migrateBindingsToV6`)                                               |
| Chat                   | `chat/slash-commands.ts` (`/assist`), `chat/chat-controller.ts` (volba `assist`)                                                                                                                            |
| Napojení (R2.1)        | `features/skills/`: `feature.ts` (zprávy, kniha, klávesy pod sloty), `bar.ts` (co slot udělá, změny lišty), `use-skill.ts` (`skill_use`), `hud-source.ts` (co HUD čte každý snímek), `public.ts` (`SKILLS`) |
| Rány a čísla           | `features/strikes/feature.ts` (rozmach, zásah, plovoucí číslo, „Nepřítel poražen“)                                                                                                                          |
| V jádru zůstalo        | `app.ts` (`useHotbarSlot` a `toggleSkillBook` jen předají klávesu, `targetAttacker`, `assist`)                                                                                                              |

## Katalog

Build peče do klienta `__SKILL_CATALOG__` (tvar `SkillCatalog` z `@ronnage/content-schema`):
jméno a popis (i18n klíče), ikona (`SKILL_ICONS`), rodina efektu (`vfx`), úroveň, mana, obnovení,
sesílání, dosah, cíl, účinky pro tooltip, seznam dovedností každé třídy, `gcdS` a `hotbarSlots`.
Starší bundle bez dovedností = `null`: lišta zůstane jako v M4.8.1 a kniha je prázdná. Nová
třída nebo dovednost tak v klientovi nepotřebuje kód, jen YAML (ikona musí být z pevné sady
vlastních kreseb `ui/icons.ts`, test hlídá, že každé id má kresbu).

## Lišta a dovednosti

- Výchozí lišta (`defaultHotbar` = `defaultBar` z `@ronnage/shared`, stejná jako na serveru; M4.18, [ADR 0072](../adr/0072-basic-actions-default-bar.md)):
  dovednosti třídy v pořadí knihy na 1–5, nejlepší léčivý lektvar na 7, nejlepší lektvar many na 8. Ukazuje se, než po spawnu, převzetí nebo
  obnovení spojení dorazí `hotbar`. Bez katalogu (starší bundle) má lišta
  `FALLBACK_HOTBAR_SLOTS` (10) slotů. R2.1: dovednosti za pátou se na ní ukážou, až přijde `skills` a postava je zná (`HotbarOutbox.assume`).
- Aktivace slotu (`SkillBar.press` u kláves 1–9 a 0, `SkillBar.use` u kliknutí): dovednost → `skill_use`, věc a nejlepší lektvar →
  `item_use`, na starší liště útok → záměr `attack` a sednout → jako `V`.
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
- **Nová dovednost, která přišla na lištu sama (R2.1, `features/skills/new-skills.ts`):** server dá dovednosti za pátou na první volné místo a pošle `hotbar` bez dotazu. `SkillClientState.setHotbar` vrátí ty,
  které na liště v této místnosti ještě neležely a hráč je tam nedal (první `hotbar` místnosti nic neoznamuje). Hráč dostane na 6 s jedno oznámení i s místem („Úder štítem (Shift + 1)“, prstům „1. místo na 2. stránce“) a místo na liště svítí, dokud dovednost nepoužije, nejdéle 12 s.
  Víc dovedností naráz je jedno oznámení. Čeká na konec načítací obrazovky, na cedule nahoře i na název oblasti (v nízkém okně stojí na tomtéž místě). Bez místa na liště do 1,5 s řekne, že je dovednost v knize. Prvních pět dovedností třídy má dosavadní `ui.skills.learned`.
- **Proměněné tlačítko (R3):** lišta, kniha i `useSkill` mají v ruce místo a na to, co tlačítko teď je, se ptají `buttonOf` ([client-answers.md](client-answers.md)). `SKILLS.use(místo)` je totéž co stisk
  místa na liště, i když dovednost na žádném neleží. Půjčené světlo (`ally: weakest`) se posílá bez cíle, i když je někdo vybraný.
- `cooldowns` (úplný snímek) se ukotví k času přijetí a odpočítává lokálně (`SkillClientState`).

## Kniha dovedností (`K`)

- Neblokující panel HUD vpravo, vlevo od sloupce minimapy (`.hud__skills`, `data-testid=skill-book`),
  svět běží dál a lišta zůstává dosažitelná. `Esc` ho zavře v pořadí překryv → herní nabídka →
  kniha dovedností → okno postavy → cíl (`ui/escape.ts`, akce `close_skill_book`). Okno postavy
  (`C`, `I`, M4.14) a kniha se navzájem zavírají, otevřené je jen jedno.
- **Rozložení (M4.9, `ui/styles/skills.css`):** nahoře hlavička a krátká nápověda, pak **Základní
  akce** jako jedna řada kompaktních dlaždic (M4.18: jen popis a odkud se použijí, „Vlevo od lišty nebo klávesa E“,
  `ui.basics.book_*`; bez „Na lištu“ a bez přetahování), na konci **Lektvary na lištu** (dvě dlaždice „nejlepší lektvar“ s „Na
  lištu“ a přetažením, obrázek = který by se teď vypil) a **Dovednosti povolání** jako mřížka kompaktních karet: ikona (úchyt), jméno,
  jeden řádek údajů (`Od úrovně N` nebo u nenaučené zvýrazněné `Dostupné od úrovně N`, pak mana,
  obnovení, sesílání nebo okamžité, dosah, cíl; části oddělené tečkou, tečka na začátku
  zalomeného řádku se ořízne), popis oříznutý na dva řádky, dole `Na liště: 3, 7` a „Na lištu“.
  Úplné údaje včetně řádků účinků jsou v tooltipu karty (`skillCardText`). Nenaučená karta je
  ztlumená. Dva sloupce karet, když má panel aspoň 540 px (container query `skill-book` na obsah
  ≥ 516 px, ne na okno), jinak jeden.
- **Umístění:** dvě polohy. Vedle rámečku cíle (240 px uprostřed nahoře), pokud tam je místo na
  dva sloupce (`--skills-fit` ≥ 540 px, např. 1920 × 1080 při měřítku 1: 624 px), šířka nejvýš
  680 px. Jinak, když je místo pod rámečkem cíle širší (`--skills-wide` = místní šířka − sloupec
  minimapy − sloupec chatu, takže kniha nezakryje chat ani průvodce), sjede pod nejvyšší rámeček
  cíle (200 px, s bannerem údržby 254 px) a vezme tuto šířku (do 680 px): 1280 × 720 → 648 px
  a 1440 × 900 → 680 px, oba dva sloupce, 1024 × 768 → 392 px, jeden sloupec. Pod rámeček sjede
  i vždy, když vedle něj nezbývá ani 260 px (pravidlo M7). Skok je v CSS přes schod
  `--skills-narrow` (0 nebo 1 px), spodní mez šířky 260 px (na velmi malém okně pak panel může
  zasahovat do chatu). Pruh invaze a karta odměny (M5.1) posunou `--skills-top` níž
  (`styles/events.css`, kontrakt hlídá `ui/events-css.test.ts`). Dole končí 190 px nad spodkem
  (spodní celek: ukazatele, lišta, lišta sesílání, řada účinků), jinak se posouvá uvnitř.
- Tlačítko „Na lištu“ dá položku do prvního prázdného slotu (bez myši, nejdřív první stránka), plná lišta →
  `ui.skills.bar_full`; přetáhnout jde na kterýkoli slot, i na druhou stránku přes přepínač. Místo na ní má číslo své klávesy: „Na liště: 3, 1 na 2. stránce“.
- **Tooltipy nových druhů (R2.1, `skills/skill-text.ts`, texty `ui.skillbar.*`):** řádek mají `interrupt`, `shield`, `cleanse` a `dash`, `damage` s `area` říká, koho zasáhne, `ground` jaká je to past nebo plocha, `interruptible` že
  sesílání jde přerušit. Dovednost na sebe, která bije kolem nebo klade past, má místo „Na sebe“ „Před sebe“, „Kolem sebe“ nebo „Na zem“.
- Nenaučené dovednosti jdou na lištu taky (server to dovolí), na liště mají zámek.

## Popisky s výsledkem

Popisek dovednosti na liště, v knize, na kartě pod palcem, v záložce „Odpověď“ i u staré lampy začíná tím, co udělá v rukou téhle postavy: „Asi 97 zranění běžnému tvorovi tvé úrovně“, „Uzdraví asi 380 zdraví“, „Štít zachytí 108 zranění“
(`skills/skill-results.ts`, slova `ui.skill_result.*` v `cs.skillbar.yaml`). Dosavadní řádky se sílou a procenty zůstávají pod tím.

- **Počítá se vzorci serveru** (`resolveSkillDamage`, `periodicAmount`, `skillHealAmount`, `shieldAmount`) z vlastních čísel ze zprávy `stats`, tedy i s výbavou a posílením. Bez kritické rány, uprostřed rozptylu.
- **Proti komu:** obrana běžného tvora té úrovně je medián těch, kteří v zóně žijí, o úroveň níž a výš (`SkillCatalog.foes`, počítá `skillCatalogOf` při buildu; silní tvorové se nepočítají). Při srovnaném kroku platí úroveň těla (`conLevel`).
  Proti konkrétnímu cíli číslo neplatí a popisek to říká.
- **Co záleží na boji** (runy na cíli, rány zachycené štítem, další cíle), v čísle není, říkají to řádky účinků.
- Na počítači je to v popisku; viditelný řádek na kartě v knize mají jen prsty, vzhled počítače se nemění. Otevřená kniha se kvůli samotné změně čísel nepřestavuje, mohla by zrušit tažení.

## Dovednost mimo dosah (M4.16)

Dovednost na nepřítele mimo dosah postavu k cíli dovede a pak ji použije, stejně jako auto-útok. Rozhoduje
server ([skills.md](skills.md), dodatek ADR 0031); klient jen ukazuje.

- `skill_use` na nepřítele nese vždy `seq` ze společného čítače pohybu. V dosahu ale nikoho nehýbe, proto do
  `skill_approach` rozhoduje o cestách dál předchozí záměr (`DecidingSeq`, druh `skill` v `host/intents.ts`): odpověď na klik
  do země těsně před dovedností se neztratí.
- `skill_approach {approach}` s nejnovějším `seq` (`App.skillApproachChanged`): postava půjde po `path` s tímto
  `seq`, čekající útok a cesta k postavě nebo věci končí a držené klávesy pohybu odpočívají, dokud je hráč
  nezmění. Starší `seq` se ignoruje. Než přijde `null`, sesílání, smrt nebo nová
  místnost, je ikona slotu ztlumená pod dvěma světlými oblouky, které obíhají po tmavém rámečku (čárkovaný
  rámeček znamená prázdný slot), a na místě lišty sesílání stojí „Drtivý úder: jdeš na dosah“ s ikonou
  (`CastBarView.walking`), která plynule přejde do sesílání. Další stisk téže dovednosti na týž cíl cestou nic neposílá.
- Místní odmítnutí zůstávají (nenaučená, bez cíle, mrtvý cíl, sesílání, vlastní obnovení dovednosti). Jen
  globální obnovení se u cíle zjevně mimo dosah (o víc než `SKILL_WALK_SLACK_M` 1,5 m) nehlídá: počítá se až
  na místě, stejně jako mana.
- Cestu zruší vlastní pohyb, stop, `Esc`, jiný cíl a jiná dovednost, a to potichu. Když dojít nejde, přijde
  `skill_rejected`; vsedě nápověda „Nejdřív vstaň“ s klávesou sednutí.

## Lišty sesílání

- Vlastní: z `cast` (start = příchod zprávy, délka `castMs`), konec z `cast_end`; po přerušení
  (`interrupted`) asi 0,9 s „Přerušeno“ červeně. Smrt sesílání zruší. Oprava z revize
  (correctness-2): každé `self` (spawn, převzetí, obnovení spojení) vlastní sesílání zahodí,
  běžící sesílání server pošle hned po `self` znovu (`cast` se zbývajícím časem). `cast_end`
  ztracený během výpadku spojení tak skilly nezablokuje; navíc se sesílání víc než
  `CAST_STALE_SLACK_MS` (2 s) po plánovaném konci bere jako skončené (`castAt`).
- Cíl: ze stavu (`PlayerState`/`MobState.casting` a `castMs`), začátek = kdy klient změnu uviděl;
  po uplynutí délky ještě 300 ms plná, pak se skryje.

## Boj na obrazovce (R2.1)

Zadání a rozhraní: [R2 §6](../milestones/R2.md), plochy na zemi: [client-effects.md](client-effects.md#plochy-na-zemi-r21). Vzhled: `ui/styles/fights.css`.
Nic z toho nezabírá místo v rozložení, takže uprostřed boje nic neposkočí.

- **Jde to přerušit?** Lišta sesílání cíle a lišta pod jménem každého tvora, který sesílá do 25 m (`signs.cast_plate_m`, `render/cast-plate.ts`): **zlatá se zářezem**
  uprostřed = jde, **šedá se zámkem** = nejde. Rozhoduje `interruptible` v katalogu; sesílání jiného hráče má v rámečku cíle dosavadní lištu bez zámku. Lišta visí pod jmenovkou, jméno se nehne. Čtečka slyší „Jde přerušit“ nebo „Nejde přerušit“.
- **Tlačítko přerušení volá** (`action-slot--calls`), dokud cíl sesílá něco zlatého a dovednost je připravená: zlatý rám a na jeho horní hraně světlý kosočtverec, stejné znamení jako tečka druhé stránky ([client-hud.md](client-hud.md#dvě-stránky-r21); pravidlo má tři třídy, stejné `::after` kreslí okraj malované ikony).
- **Ještě ne (R2.2, `action-slot--waits`):** dovednost s `onlyIf` a rozběh blíž než `minM` jsou na liště ztlumené, dokud na ně cíl není připravený (`hud-source.ts` `asked`); stisk projde a odpoví server
  („Na tohle má cíl ještě moc sil.“). Jakmile je cíl slabý (`hpPct` ze stavu, zaokrouhlené nahoru, proto platí i rovnost) nebo se potácí, dovednost s `onlyIf` volá stejně jako přerušení.
- **Přerušeno:** lišta v rámečku i nad tvorem se v zářezu rozlomí, zazní suché křupnutí. Vlastní přerušení na šedé sesílání řekne nad tvorem i v pruhu rámečku cíle „Nejde přerušit“ (`CastsView.held`, 0,9 s; v nízkém okně slovo nad tvorem zajede pod rámeček), server o tom neposílá nic.
  Že ho někdo přerušil, pozná klient ze dvou zpráv téhož kroku: rána přerušením a buď plocha `cancelled` (`Casts.markEnded`, platí až do posledního okamžiku), nebo sesílání o víc než 150 ms kratší, než mělo být. Plocha `landed` říká jistě, že přerušené nebylo.
  Slova stojí 1,5 s nad jmenovkou tvora i nad číslem téže rány, při každém přiblížení kamery (odsazení je v pixelech, ne v metrech).
- **„Uhni!“** nad vlastní lištou sesílání, dokud postava stojí v ohlášeném útoku. Jen u prvních pěti (`signs.dodge_words`) na postavu, počítá se v zařízení
  (`ronnage.dodge.v1.<id postavy>`), pak už jen tepe okraj plochy.
- **Štít:** perleťový kus na ukazateli životů a `+N` (`VitalGauge.setShield`), ikona v řadě vlastních účinků, bledé číslo se znakem štítu místo rány, kterou vzal. Server neříká,
  z které dovednosti je: `Shield` vezme tu z třídy, která může trvat tak dlouho.
- **Zvuky dovedností** jsou v `content/audio.yaml` ve `skills`, viz [client-shell.md](client-shell.md).

## Účinky

- `effects {entity, list, moveFactor?}` pro vlastní postavu a aktuální cíl. Zbývající čas se
  odpočítává lokálně, nová úplná zpráva přijde při každé změně množiny. Při změně cíle klient
  zahodí seznam starého cíle (server pošle seznam nového). Účinky cíle server posílá jen, dokud
  je cíl v AOI klienta (po návratu do AOI pošle seznam znovu), aby výběr nesledoval cizí
  postavu po celé zóně.
- Vlastní řada stojí nad ukazatelem životů. M4.9: začíná nad špičkou krystalu, která je výš než
  vlastní lišta sesílání nad akční lištou, takže je široká na pět ikon (`2,4 × --gauge-w`); další
  řádky přibývají nahoru (`wrap-reverse`) a pod lištu sesílání nikdy nezajedou.
- Řada ikon: posílení a léčení v čase kulatě se zeleným okrajem, oslabení a poškození v čase
  hranatě s červeným okrajem (tvar i barva), znehybnění s čárkovaným obrysem; zbývající čas
  (`ui.buffs.remaining_s`, od 2 minut `remaining_min`), uplynulá část ztmavne shora, tooltip
  jméno, druh (`ui.buffs.kind_*`), `ui.buffs.rooted` a čas.
- **Malované ikony (M4.15):** lišta, kniha, obě lišty sesílání a řady účinků kreslí `skillArt` a `actionArt`
  (`ui/art-icon.ts`; pravidla náhrady popisuje [client-inventory.md](client-inventory.md) „Malované ikony“).
  Obrázek vyplní celý slot, stavy se proto kreslí na něm nebo nad ním: přebíjení a čísla nad obrázkem,
  útok, sezení a sesílání jako barevný prstenec (`--slot-ring`, `::after`), málo many jako modrý závoj
  (filtr patří jen obrázku, jinak by ubral barvu i závoji),
  nenaučená dovednost, smrt a 0 kusů šedě (`grayscale(1) brightness(.55)`). Slot, kterému chybí jen cíl,
  se pouze ztlumí a barvy si nechá, jinak by většina lišty byla mimo boj šedá. Klávesa má
  tmavý štítek a neztlumí ji žádný stav. Lišta sesílání má ikonu
  dovednosti na levém konci (24 px, u cíle 18 px).
- Predikce řízení klávesami (§9.10): rychlost = `playerSpeedMps × (moveFactor × runFactor)` při
  běhu, `playerSpeedMps × moveFactor` při chůzi (`predictedSpeedMps`, stejné pořadí jako server).
  Změna `moveFactor` za chůze přepočte rychlost běžícího záměru. Když server ukončí záměr řízení
  `steer_ack.ended = immobile` kvůli znehybnění, klient po zrušení znehybnění (vlastní `effects`
  bez `root`) při stále držených klávesách pošle nový záměr s novým `seq` (`SteerController.resume`).

## Efekty ve 3D a čísla

- Sesílání, zásah, léčení, účinky a pavučina ve 3D světě: co kdy hraje, říká [client-effects.md](client-effects.md).
- `combat_events`: zásah dovedností má `skill` (výpad útočníka a čísla jako u útoku, kritický zásah
  stejným stylem), uzdravení `heal: true` (zelené `+N`, `ui.skills.float_heal`, bez výpadu a bez
  zvuku), tiky poškození/léčení v čase `periodic: true` (menší čísla, bez výpadu). Co vzal štít (`absorbed`), má vlastní číslo
  (`floatingTextsFor`), rána bez zranění není „minul“ ani nula.

## Assist a „kdo na mě útočí“

- `T` (`target_attacker`): nejbližší živý mob v AOI, jehož `targetId` je vlastní postava; nikdo →
  `ui.skills.target_attacker_none`.
- **`Tab` (M4.16)** vybírá z tvorů do 40 m, kteří jsou **v obraze**: střed těla je před kamerou, uvnitř plátna
  a nezakrývá ho žádný kus HUD (`collectHudOccluders` čtené při stisku). První je ten, kdo na postavu
  útočí, pak nejbližší s předností směru, kterým se kamera dívá (vzdálenost × (1 + odchylka), z boku
  tedy platí dvojnásobek). Mimo obraz se vybírá, jen když v obraze nikdo není; útočníka odkudkoli najde `T`.
  Další stisk do 3 s jde na dalšího podle pořadí v tu chvíli, takže pohyb tvorů nikoho nepřeskočí ani
  nezopakuje; po pauze začíná zase u nejlepšího. Tvor za kopcem nebo za domem se počítá jako viditelný.
- **Po smrti cíle** vybere dalšího útočníka klient sám a pokračuje v útoku ([client-mouse.md](client-mouse.md#další-útočník-featurescombatnext-targetts)).
  Útok by přerušil sesílání na sebe nebo na spojence, proto na ně čeká (`SkillClientState.helping`: běží, nebo o ně hráč před chvílí požádal).
- `/assist Jméno` (nápověda `ui.skills.assist_help` v `/help`): vezme `targetId` viditelného hráče
  (jméno bez ohledu na velikost písmen) a vybere ho jako cíl (`target`); hráč není poblíž →
  `assist_not_found`, nemá viditelný cíl → `assist_no_target`. Bez jména se ukáže nápověda a text
  v poli zůstane.

## Klávesy a nastavení

Nové akce registru: `hotbar_1`…`hotbar_5` (boj, 1–5), `target_attacker` (boj, T), `skill_book`
(rozhraní, K); M4.9 `hotbar_6`…`hotbar_10` (boj, 6–9 a 0, popisky `ui.skills.action_hotbar_6…10`,
v Nastavení → Ovládání je tedy 10 řádků pozic lišty). Nastavení `version` 5 (stejný klíč `ronnage.settings.v1`): uložený záznam v4 dostane
každou novou klávesu jen tehdy, když ji nepoužívá jiná akce (`migrateBindingsToV5`), jinak zůstane
slot prázdný. `F` (útok) a `V` (sednout) zůstávají. Verze 5 je společná s M5: jedna migrace
v4 → v5 dá nejdřív akcím M5 `pickup` (G) a `inventory` (I) jejich klávesy (`ADDITIVE_ACTIONS`)
a pak akcím M7 (`migrateBindingsToV5`), vždy jen volnou klávesu.

**Nastavení v6 (M4.9):** uložený záznam v5 (nebo starší) dostane pro `hotbar_6`…`hotbar_10` výchozí
klávesu 6–9, 0 jen tehdy, když ji nepoužívá jiná akce (`migrateBindingsToV6`, po všech starších
krocích, takže záznam v4 projde v5 i v6); jinak slot zůstane bez klávesy. Uložená položka, i
prázdná, je volba hráče a zůstává. Záznam novější verze dostane výchozí nastavení. Bez upozornění,
klávesy jsou v přehledu ovládání.

**Nastavení v8 (R2.1):** nová akce `hotbar_page` (boj, podržet, oba `Shift`). Uložený záznam v7 a starší dostane každý `Shift` jen tehdy, když ho nepoužívá jiná akce (`migrateBindingsToV8`, po všech starších krocích: v7 ho mohla vzít běhu).
Sada „Původní klávesy“ běží se `Shift`, akci tam nechává bez klávesy a stránka se otáčí na liště. Klávesy z účtu z doby před v8 dostanou totéž (`bindingsFrom`), část `controls` má formát 3. Komu migrace na v7 vzala `Shift` běhu, tomu
oznámení řekne, co dělá teď (`ui.keys.changed_page`).

## Texty

R2.1: `ui.skillbar.*` v `content/i18n/cs.skillbar.yaml`, povinné klíče `skillbar-i18n-keys.ts`, podoby pro prsty `touch.ui.skillbar.*`. O druhé stránce mluví první kroky (krok „Postava“) a „Prsty“ jen postavě od úrovně první dovednosti za pátou
(`secondPageLevel`, dnes 10; `secondPageNeeded`).

Bloky `ui.skills`, `ui.cast`, `ui.buffs`, `error.skill_*`, `error.hotbar_*` a `skill.<id>` v
`content/i18n/cs.yaml` (před `ui.credits`), povinné klíče v
`tools/content-build/src/skills-i18n-keys.ts`. Genderově neutrální čeština. Čísla, která mohou
být desetinná (sekundy, metry, síla, škálování), jsou ICU čísla `{seconds, number}` (česká
desetinná čárka „0,9 s“); content-build holé `{seconds}` v těchto blocích odmítne
(`findBareNumberArgument`, oprava z revize architecture-1).

## Testy

`net/skill-messages.test.ts`, `net/combat-messages.test.ts` (M7 pole), `net/connection.test.ts`
(předávání a odesílání), `skills/catalog.test.ts`, `skills/skill-state.test.ts`,
`skills/skill-text.test.ts`, `skills/assist.test.ts`, `ui/skill-book-model.test.ts` (M4.9 karty: řádek údajů, zamčená karta, tooltip, 10 slotů),
`ui/action-bar.test.ts`, `ui/hotbar-drag.test.ts`, `ui/icons.test.ts`, `ui/escape.test.ts`,
`render/fx/*.test.ts`, `render/combat-fx.test.ts`, `render/cast-plate.test.ts`, `ui/skill-hud.test.ts`, `fights/*.test.ts`, `features/fights/feature.test.ts`, `input/keymap.test.ts` (10 kláves lišty),
`settings/settings-store.test.ts` (migrace v4 → v5, M4.9 v5 → v6: volné klávesy, obsazená
klávesa nechá slot prázdný, v4 → v6 projde všemi kroky, novější verze = výchozí),
`ui/controls-model.test.ts` (10 řádků pozic lišty), `ui/hud-scale-css.test.ts` (šířka, poloha
a dva sloupce knihy), `chat/slash-commands.test.ts`,
`chat/chat-controller.test.ts` (`/assist`). Vzhled se ověřuje v prohlížeči (M7.md §16).

## Omezení

- Žádné ikony účinků nad hlavami jiných hráčů, jen vlastní a cíl.
- Lišta sesílání cíle začíná, když klient změnu uvidí (zpoždění interpolace ~1 tik).
- Lištu sesílání pod jménem mají jen tvorové, hráči ne.
- Vlastní zvuk mají jen dovednosti z R2.1 a R2.2, ostatní `hit` / `crit` / `miss`.
- Kdo skočí vzduchem o míň než 3,5 m (za ním je zeď), ten se ostatním posune, nezmizí (`INTERP_STEP_M`).
- Od M4.10 jde na lištu dát i použitelný předmět (`{type: 'item', id}`, protokol v10, migrace
  `0011`); viz [client-inventory.md](client-inventory.md) a [client-hud.md](client-hud.md).
- Hlavní chunk klienta má s M5 + M7 asi 920 kB; `chunkSizeWarningLimit` ve `vite.config.ts` je
  proto 1000 kB.
