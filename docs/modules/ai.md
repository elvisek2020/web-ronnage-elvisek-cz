# Modul `ai`

Kód: `packages/sim/src/modules/ai/`. Rozhodnutí: [ADR 0009](../adr/0009-mobs-combat-death.md),
specifikace: [M3 §5.6](../milestones/M3.md), běh hráčů (M4.5): [ADR 0016](../adr/0016-running.md),
[M4.5 §6.4](../milestones/M4.5.md), zranění tvorové (M4.13):
[ADR 0046](../adr/0046-wounded-mobs.md), [M4.13 §2](../milestones/M4.13.md).

## Účel

Chování mobů: procházky kolem domova, aggro agresivních mobů na blízké hráče, oplácení útoku
(pasivní i agresivní), leknutí zraněné zvěře, leash (mob, který se příliš vzdálí od domova, boj
vzdá a vrátí se; naráz se přitom vyléčí jen silný mob, M4.13) a návrat do klidu. Mob chodí přes `planMove` z `movement` a bojuje přes `startAutoAttack`
z `combat`; vlastní pohyb ani údery nepočítá. Neřeší tabulku ohrožení, pomoc mezi moby ani LOS
(jen vzdálenost, viz M3 §13).

## Závislosti

- `dependsOn`: `['spatial', 'presence', 'movement', 'vitals', 'combat', 'spawn', 'effects', 'progression', 'skills']` (M7
  přidal `effects` a `skills`; vše jen přes `index.ts`: `Position`, `InZone`; `planMove`,
  `stopMoving`, `isMoving`, `MovePath`; `isAlive`, `healFull`, `Faction`, `Health`;
  `startAutoAttack`, `stopAutoAttack`, `autoAttackTargetOf`; `mobTemplateOf`, `Mob` a událost
  `spawn.mob_spawned`; `Level` z `progression` (M4.13); M7: `useSkill`, `isSkillReady` a události `skills.taunted`,
  `effects.applied`).
- Obsah (`contentSchemas`): `mobs` (`ai {type, aggro_range, leash_range, leash_reset?, pack_call?,
flee?}`, `rank`, `stats.move_speed`, `skills`), `skills`, `balance.ai`, `balance.skills` (`mob_use_chance`).

## Veřejné rozhraní (`index.ts`)

| Export                | Popis                                                                         |
| --------------------- | ----------------------------------------------------------------------------- |
| `aiModule`            | Definice modulu pro `modules/registry.ts`.                                    |
| `Brain`, `BrainState` | Komponenta `ai.brain` (mimo modul jen ke čtení) a typ stavu.                  |
| `AI_THINK_SECTION`    | Sekce profileru `ai.think` (server: histogram `ronnage_ai_tick_duration_ms`). |

## Komponenty

| Komponenta (`defineComponent`) | Pole                                                                                                                                                                                                               | Popis                                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `ai.brain`                     | `state: 'idle' \| 'engaged' \| 'returning' \| 'fleeing'`, `homeX`, `homeZ`, `nextThinkMs`, `nextWanderMs`, `enemy`, `fleeUntilMs` (M7), `scared`, `provokedAtMs`, `struckAtMs`, `evading` (M4.13), `others` (M6.4) | Mozek moba. Domov = bod spawnu. `nextThinkMs` je rozložené náhodně, aby moby nemyslely všechny v jednom ticku. |

## Příkazy

Žádné.

## Události

Modul žádné vlastní události nemá; jeho účinky jsou vidět v událostech jiných modulů
(`movement.started/stopped` s `MovePath.by = 'ai'`, `combat.auto_attack_started/stopped` s důvodem
`leash`).

## Odběry (`subscribe`)

- `spawn.mob_spawned` → `Brain { state: 'idle', home = bod spawnu, nextThinkMs = now +
rng.int(0, think_interval_ms − 1), nextWanderMs = now + rng.float(min, max)·1000, enemy: null }`.
- `vitals.damaged` moba ve stavu `idle` (živý, zásah ho nezabil) od živého zdroje →
  `startAutoAttack(mob, zdroj)`; při úspěchu zastaví procházku (`stopMoving` jen u cesty `by 'ai'`),
  stav `engaged`, `enemy = zdroj`. Zásah ve stavech `returning` a `fleeing` viz M4.13 níže.
- Smrt moba nebo konec jeho auto-útoku se řeší při nejbližším přemýšlení (kontrola stavu).

## Systémy

| Systém     | Fáze         | Pořadí | Co dělá                                                                                                                                                                                       |
| ---------- | ------------ | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ai.think` | `pre_update` | 10     | Celý běh v `profiled(ctx, AI_THINK_SECTION, …)`. Moby s `Brain` vzestupně; mrtvé a ty s `now < nextThinkMs` přeskočí, jinak `nextThinkMs = now + think_interval_ms` a rozhodnutí podle stavu. |

Rozhodnutí podle stavu:

- **`engaged`**: za vodítkem (silný mob hned za `leash_range`, obyčejný podle `balance.ai.chase`,
  viz M4.13 níže) → `stopAutoAttack('leash')`, silný mob navíc `healFull`, cesta domů (`planMove`
  s `by 'ai'`, `maxPathLengthM = 2·leash_range·max_leash_factor + 10`), stav `returning`,
  `enemy = null`. Jinak když nepřítel umřel nebo zmizel ze světa a do `chase.provoked_s`
  zasáhl moba i někdo jiný (`Brain.others`, nejvýš 5 od posledního, `nextAttackers`, M6.4), pustí se do prvního, na koho dosáhne, a **neléčí se**: smrt
  jednoho ani dvou ze skupiny boj nezruší.
  Padlého hráče mob zapomene hned při `vitals.died`, takže na tom nic nezmění ani okamžité „Oživit“.
  Když už neútočí a nikdo takový není → cesta domů, `returning` (silný mob, jehož nepřítel žije, hluchý: `evading`).
- **`returning`**: dokud jde, nic. Stojí-li do 1 m od domova → stav `idle`, nová pauza před
  procházkou (silný mob navíc `healFull`, obyčejný je doma s tím zdravím, které má). Jinak (cesta selhala) nové naplánování cesty domů – nikdy teleport.
- **`idle`**: agresivní mob hledá nejbližšího živého hráče (`Faction player`) ve stejné zóně do
  `aggro_range` (shoda vzdáleností → nižší id); úspěšný `startAutoAttack` → zastaví procházku,
  `engaged`. Jinak když `now ≥ nextWanderMs` a mob nejde: cíl = domov + náhodný posun (`r =
wander_radius_m·√rng.next()`, `a = rng.float(0, 2π)`), `planMove` s `by 'ai'`, rychlostí
  `move_speed·wander_speed_factor` a `maxPathLengthM = 3·wander_radius_m` (selhání se ignoruje);
  nová pauza `rng.float(min, max)` s.

Konstanty modulu (`constants.ts`, dané specifikací, ne balancem): dosažení domova 1 m, rezerva
cesty domů 10 m, délka procházky nejvýš 3 poloměry.

## Data a balanc

- `content/mobs/*.yaml`: `ai.type` (`passive` / `aggressive`), `ai.aggro_range`, `ai.leash_range`
  (≥ `aggro_range`), `ai.leash_reset`, `rank`, `ai.flee`, `stats.move_speed`.
- `balance.ai`: `think_interval_ms` (500), `wander_radius_m` (6), `wander_pause_s {4, 10}`,
  `wander_speed_factor` (0,4), od M4.13 `chase {provoked_s 4, max_leash_factor 1.5,
evade_after_s 4, evade_level_gap 3}`.
- Regenerace HP mimo boj je ve `vitals` (`balance.regen.mob_hp_pct_per_s`).

## Testy

`ai/ai.test.ts` – křížové scénáře se skutečnými moduly spatial, presence, movement, vitals, combat,
spawn a ai (seed 42, otevřená testovací zóna, `createTestMob` / `createTestClass`):

- Brain po spawnu (domov, rozložené časy) a měření přes sekci profileru `ai.think`;
- **aggro vlka** (hráč 5 m → `engaged` do jednoho intervalu, údery dopadají), hráč mimo dosah,
  nejbližší hráč;
- **pasivní mob** ignoruje hráče, ale oplatí zásah;
- **leash** (silný mob za `leash_range` → `auto_attack_stopped leash`, plné HP, zásahy ho cestou
  nezastaví, `idle` do 1 m od domova; obyčejný mob viz M4.13 níže);
- **zabití a respawn** (`spawn.mob_killed` s vrahem, mrtvola po `corpse_s`, nový mob s novým id
  po `respawn_s`);
- **smrt hráče** (silný mob zabije hráče, vrátí se domů, mrtvého hráče neaggruje, `vitals.respawn`
  → město s plným HP); **ve skupině** jde silný mob po dalším útočníkovi a vyléčí se, až když nezbude nikdo;
- **procházky** zůstávají v `wander_radius_m` a mají zpomalenou rychlost;
- **determinismus** (dva běhy, stejný log událostí);
- **běžící hráči (M4.5, s modulem `locomotion`)**: odemčený běžící hráč (v testech 7 m/s, ve hře od M4.8.1 9 m/s) uteče vlkovi
  s rychlostí 6 m/s dřív, než vlk poprvé sekne (celý útěk nezamčený, `auto_attack_stopped leash`,
  vlk se vrátí domů s plnými HP); kontrola: stejný útěk chůzí vlk dožene a sekne; hráč zasažený
  mobem je zamčený a jde 5 m/s, mob s rychlostí 5,5 m/s ho dožene a seká dál.

## Běh hráčů (M4.5)

AI se kvůli běhu nemění: aggro, pronásledování (`startAutoAttack` z `combat`) i leash počítají se
vzdáleností, ne s rychlostí. Procházky mobů mají explicitní rychlost (`planMove` se `speed`), jsou
tedy `fixedSpeed` a násobič rychlosti je nemění; cesty domů a pronásledování mobů žádný násobič
nemají (moby nemají komponentu `Run`).

Scénářový test odhalil skutečný problém v pronásledování (`combat`, ne `ai`): mob mířil na
odstupový bod za starou pozicí hráče, který šel rovně pryč, docházel do něj, ztrácel tick
příchodu a na dosah se nedostal nikdy, ať byl jakkoli rychlý (zastavil se 2,1–2,5 m za hráčem
při dosahu 2 m). Od M4.5 útočník míří na bod na cestě cíle, kde cíl bude za jeden interval
přepočtu cesty (viz [combat](combat.md)). Rychlejší mob tedy hráče v boji (který jen chodí)
dožene, běžící hráč mimo boj uteče, jak předpokládá ADR 0016.

Známé omezení: agresivní mob u hráče, na kterého nedojde (jiná oblast mřížky), se v cyklu
aggro → `target_lost` → návrat opakuje; každý pokus je omezený rozpočty hledání cest (ADR 0008)
a intervalem přemýšlení.

## Řízení hráčů klávesami (M4.6)

AI se kvůli WASD nemění ([ADR 0022](../adr/0022-wasd-steering.md)): aggro i leash počítají se
vzdáleností, pronásledování dělá `combat`, který u řízeného hráče (bez `MovePath`) míří na bod
podle jeho rychlosti ze `steerVelocityOf` (viz [combat](combat.md)). Moby nikdy neřídí. Testy
v `ai.test.ts` (`steering players`): agresivní mob s 5,5 m/s udrží krok s hráčem, který řízením
utíká chůzí (5 m/s), a dál seká; odemčený běžec (řízení + `set_run`, testovacích 7 m/s, ve hře 9 m/s) uteče vlkovi s 6 m/s
bez jediného zásahu, vlk se za `leash_range` vzdá a vrátí domů; kontrola: stejný útěk
chůzí vlk s 6 m/s dožene.

## M7 (ADR 0031 §15, [M7 §6.3](../milestones/M7.md))

`Brain.state` má nový stav `fleeing` a `Brain` pole `fleeUntilMs` (0 mimo leknutí).

| Pravidlo              | Spouštěč                                                                              | Co se stane                                                                                                                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provokace             | `skills.taunted {src, mob}`                                                           | Živý tvor s mozkem zaútočí (ukončí i leknutí, vracející se tvor podle M4.13) na provokatéra (`startAutoAttack` ok → `haltWander`, `engaged`, `enemy = src`), i když už bojoval s někým jiným.                                   |
| Volání smečky         | `vitals.damaged` tvora se šablonou s `ai.pack_call` a živým zdrojem (i smrtelná rána) | Každý jiný živý tvor téže šablony ve stejné zóně do `radius_m` od zasaženého, ve stavu `idle`, vzestupně podle id, zaútočí na zdroj.                                                                                            |
| Oslabení zapojí tvora | `effects.applied` druhu `debuff`/`dot` od jiné entity                                 | Nečinný (od M4.13 i vracející se obyčejný) tvor zaútočí na zdroj (jako po zásahu).                                                                                                                                              |
| Dovednosti tvora      | `decide` ve stavu `engaged`, šablona má `skills`, cíl auto-útoku žije                 | Právě jeden hod `rng.next()`; pod `balance.skills.mob_use_chance` zkusí dovednosti šablony v pořadí (`isSkillReady`, pak `useSkill(…, {targetId: cíl})`) a skončí u první přijaté (mimo dosah nebo cooldown propadne na další). |
| Leknutí               | viz „M4.13“ níže                                                                      | Do M4.13 útěk 14–18 m a návrat domů s vyléčením, dnes krátké leknutí.                                                                                                                                                           |

Pořadí v `decide` (`engaged`): leash → bez cíle domů → leknutí → dovednost. Konstanty
`FLEE_PATH_FACTOR` (2) a `FLEE_EXTRA_S` (1) v `constants.ts` nejsou balanc (jen pojistky délky cesty
a času).

Testy (`ai.test.ts`, část M7): volání smečky (jen nečinní v okruhu, bez `pack_call` nikdo),
provokace (nejbližší `max_targets`), oslabení zapojí nečinného tvora, pavoučí síť znehybní hráče
a dodrží cooldown, `mob_use_chance` 0 = nikdy.

## M5.1 – pochod (ADR 0033, [M5.1 §6.3](../milestones/M5.1.md))

- **`setMarchGoal(ctx, mob, goal | null)`** (veřejné API): přidá nebo odebere komponentu
  `ai.march {x, z}` (interní); `false` pro entity bez Brain. Používá ji modul `events` pro útočníky
  invaze.
- Nečinný (`idle`) mob s pochodem nejdřív hledá nepřítele jako dřív (útočníci jsou agresivní);
  když žádného nenajde, místo procházky pochoduje: jeho domov se při každém myšlení posune na
  aktuální pozici, a když nejde, naplánuje cestu k cíli (`planMove`, `by: 'ai'`, rychlost šablony,
  výchozí limit délky; odmítnutí zkusí znovu při dalším myšlení). Do `MARCH_ARRIVED_M` (3 m,
  `constants.ts`, technická konstanta) od cíle pochod skončí: domov = cíl a dál se prochází kolem
  něj jako každý mob.
- Boj, vodítko a návrat domů používají domov z okamžiku, kdy boj začal (posouvá se s pochodem),
  takže mob po boji pokračuje tam, kde přestal, a vodítko ho netáhne zpět k bráně.
- Pochodující mob v pochodové větvi nebere nic z generátoru náhody; moby bez pochodu se chovají
  přesně jako dřív (stávající testy a proudy beze změny).
- Testy: `ai.test.ts` (`ai: march (M5.1)`): dojde do cíle a skončí pochod, cestou bojuje (domov se
  posunul) a po odchodu hráče pochod dokončí.

## M6.2 – uspávání mobů (ADR 0038, [M6.2 §7.2](../milestones/M6.2.md))

- Nepovinné `balance.ai.dormancy {radius_m, think_interval_ms}` (obsah: 64 m, 2000 ms). Na začátku
  každého běhu `ai.think` se z hráčských kandidátů (živí hráči) sestaví mřížka bdělých buněk
  AOI (`balance.aoi.cell_size_m`, 32 m) po zónách (`players.ts`, `awakeAround`): každý hráč jednou označí buňky kolem sebe a mob se podívá jen na tu svou.
- Mob, který má myslet a je `idle`, nepochoduje (`ai.march`), nejde (žádná cesta) a nemá cíl
  auto-útoku, a v jehož okolí `ceil(radius_m / cell_size_m)` buněk (Čebyšev, tedy 2 buňky) žádný
  hráč není, přeskočí rozhodnutí: nečerpá z generátoru náhody, nehledá cestu ani
  nepřítele, `nextThinkMs = now + dormancy.think_interval_ms` a dostane interní značku `ai.dormant
{sinceMs}`. Moby v boji, při návratu, útěku a pochodu myslí vždy; časovače respawnu (spawn)
  a regenerace běží dál.
- Každý zápis Brain mimo spawn jde přes interní `writeBrain`: značku odebere a další myšlení
  posune nejpozději na běžný `think_interval_ms` (zásah, taunt, svolání smečky i debuff probudí
  spícího moba hned a zapojí ho do boje). Spící mob tak nikdy nemá cíl ani cestu (invariant
  sim-runneru `dormant_mob_idle`).
- Dotazy `isDormant(world, mob)` a `dormantMobCount(world)` (živí spící moby, metrika serveru
  `ronnage_mobs_dormant`). Bez `balance.ai.dormancy` se AI chová přesně jako dřív (stávající testy
  i proudy náhody beze změny; testovací obsah `createTestContent` uspávání nemá).
- Moby se dál vytvářejí všechny při `spawn.populate` (líné vytváření po oblastech M6.2 zamítá:
  uspávání dává stejnou úsporu bez změny determinismu spawnu).
- Testy: `ai/dormancy.test.ts` (bez hráče žádný tah z Rng ani procházka, kontrola bez konfigurace,
  hráč v okolí, probuzení přiblížením a zásahem, pochodující mob nespí, spící mob bez cíle a cesty).

## M4.13 – zranění tvorové (ADR 0046, [M4.13 §2](../milestones/M4.13.md))

Boj, který hráč začne a neopustí, musí jít dokončit. `Brain` má dvě nová pole: `scared` (leknutí
tohoto boje už proběhlo) a `provokedAtMs` (poslední `vitals.damaged` od jiné živé entity, po spawnu
−∞). Nový boj začíná zásahem tvora s plným zdravím (`hp + amount >= maxHp` → `scared = false`),
bez časovače, takže ho nezmešká ani uspaný tvor.

**Obyčejný tvor** (všichni kromě silných):

| Stav        | Pravidlo                                                                                                                                                                                                                                                        |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `engaged`   | Za `leash_range` bojuje dál, dokud ho někdo zasáhl v posledních `chase.provoked_s` (4 s) a je nejvýš `leash_range × chase.max_leash_factor` od domova. Jinak `stopAutoAttack('leash')` a domů, **bez léčení**. Ztracený nebo mrtvý nepřítel: stejná cesta domů. |
| leknutí     | `ai.flee`, `hp / maxHp <= hp_pct` a `scared === false` → `scared = true`, cesta `distance_m` (8 m) přímo od útočníka rychlostí `move_speed × speed_factor × SpeedFactor` (zpomalený tvor se leká pomalu), stav `fleeing`, `enemy` zůstává.                      |
| bez leknutí | Cesta nejde naplánovat (zeď, znehybnění) nebo cíl leží za hranicí pronásledování: `scared = true` a bojuje dál.                                                                                                                                                 |
| `fleeing`   | Zásahy platí, poslední živý útočník je nový `enemy`. Konec, když tvor nejde nebo vyprší `fleeUntilMs`: `startAutoAttack(enemy)` → `engaged`, jinak domů. Provokace leknutí ukončí hned, oslabení ne.                                                            |
| `returning` | Zásah, provokace nebo oslabení do `leash_range` od domova → `engaged` se zdrojem. Dál od domova zásah jen ubírá zdraví. Volání smečky budí jen `idle` tvory.                                                                                                    |
| doma        | `idle` s tím zdravím, které má. Léčí jen `vitals.regen` (8 s bez zásahu, pak 5 %/s).                                                                                                                                                                            |

**Silný tvor** (`resetsOnLeash(template)`: `rank === 'rare'` nebo `ai.leash_reset`) se vzdá hned za
`leash_range`, vyléčí se naplno (tam i doma) a cestou domů ignoruje zásahy, provokace i oslabení,
takže bosse nejde uvodit k smrti (`Brain.evading`; hluchý, ale až doma vyléčený je i ten, kdo se vzdal živého nepřítele, ke kterému se nedostane).
Jde-li domů, protože nepřítel **padl** a nikdo další tu není, vyléčený ještě není: zásah, provokace nebo oslabení do `leash_range` ho vrátí do boje. V obsahu: vzácní tvorové, `ash_foreman`, `ancient_stoneshell`
a útočníci invaze. Pochod (M5.1) se nemění. Nová elita s `rank: normal` musí `leash_reset` dostat.

**Vyhnutí se slabšímu střelci** (`shouldEvade`, `startEvade`): obyčejný tvor, který je aspoň o
`chase.evade_level_gap` (3) úrovně výš než jeho nepřítel (D1: než jeho tělo, `bodyLevelOf`) a `chase.evade_after_s` (4 s) ho sám
neudeřil, se při konci boje zachová jako silný: vyléčí se naplno a do návratu domů (`Brain.evading`)
ignoruje zásahy, provokace i oslabení. Konec boje je tu buď `combat.auto_attack_stopped`
s `unreachable: true` (k nepříteli nevede cesta do `max_chase_path_m`), nebo vodítko. `Brain.struckAtMs` je
čas posledního vlastního úderu nebo začátku boje (zásah či aggro při plném zdraví). Bez toho mág
úrovně 4 ustřílel z bezpečného místa vlka úrovně 15 (913 XP). U tvorů blízké úrovně se nic neděje:
kolem Lipovce má pětina zvěře v dosahu run místo za potokem nebo zdí a vyléčení by tam vrátilo F6.

Přijaté omezení: tvora do dvou úrovní nad hráčem jde ustřílet přes vodu, kam nedojde.

Testy: `ai.test.ts` (`ai: leash`, `ai: evading a much weaker enemy`, `ai: the scare of a wounded mob`) a nad skutečným obsahem
`tools/sim-runner/src/hunt.test.ts`: obě třídy ve startovní výbavě na úrovních 1–8 proti každému
tvorovi `rank: normal` do ±2 úrovní (jen auto-útok i s jednoduchými dovednostmi, také začátek runou
ze 17,5 m) – zdraví tvora během boje nikdy nestoupne, nejvýš jedno leknutí, do 6 s zpět na dosah,
auto-útok hráče se neztratí; vodění všech obyčejných i silných tvorů po rovině. Test měří i spodní
mez vyhratelnosti: s dovednostmi do úrovně 6 padne každý obyčejný tvor nejvýš stejné úrovně.

## R2.1 – tvor, který sesílá ([ADR 0088](../adr/0088-marks-on-the-ground.md), [marks](marks.md))

Sesílání zastaví auto-útok. Ve stavu `engaged` to dřív znamenalo ztraceného nepřítele a cestu domů, proto se `decide` nejdřív ptá `castingOf`:

- **Vodítko platí dál** a sesílání ukončí (`cancelCast`, plocha zmizí). Vyhnutí slabšímu střelci se ptá na `Brain.enemy`, cíl auto-útoku teď není.
- **Jinak tvor čeká:** žádný hod, žádná cesta, žádné leknutí. Po dokončení obnoví auto-útok `skills` samo. Když první nepřítel mezitím padl, další myšlení
  jde po jiném útočníkovi, nebo domů.
- **Provokace sesílání nepřeruší**, jen určí, koho tvor bije po něm (`attackAfterCast`). Přeruší ho jen účinek `interrupt`: tvor pak jde dál po svém nepříteli.
- **Cíl sesílání odešel z dosahu nebo padl** (sesílání bez plochy): boj tím nekončí, `skills` hned obnoví auto-útok na toho, koho by tvor bil po něm.
- **Leknutí počká** na myšlení po dokončení. Totéž platí pro ochromeného (`isStaggered`) a toho, kdo běží rozběhem dovednosti (`isDashing`).
- Plochu, ze které by někdo nemohl odejít, `useSkill` odmítne (`no_way_out`) a tvor zkusí další dovednost, nebo bije dál.

Testy: `casting.test.ts`.

## R2.2 – tlupa, místo u ohně, pauza mezi dovednostmi

Všechno nepovinné v `ai` šablony; tvor bez nich se chová i losuje přesně jako dřív (otisky `sim:run` se nezměnily).

- **`pack_call.band`**: zasažený zavolá každého nečinného do `radius_m`, jehož šablona má tutéž tlupu. Bez `band` jen vlastní šablonu. Kdo ke komu patří, říká jediná funkce `isSameBand`
  (`spawn`), táž jako u dovednosti, která pomáhá svým (zvon Zvoníka).
- **`wander_m`** nahrazuje `balance.ai.wander_radius_m`, i v nejdelší cestě procházky; 0 = stojí na místě.
- **`skill_gap_s`**: od konce jedné vlastní dovednosti (i přerušené, i okamžité) nezačne tak dlouho žádnou další (komponenta `ai.skill_rest`). Hod na použití se táhne i během pauzy. Odmítnuté použití (`no_way_out`)
  pauzu nespustí.

Testy: `band.test.ts`; celé tábory nad skutečným obsahem `camps.test.ts` v `tools/sim-runner`.

## R2.4 – tvor bez mozku ([ADR 0090](../adr/0090-private-fights.md))

- `letGoOf(world, mob)` vezme tvorovi mozek (`Brain`, `March`, `Dormant`, `SkillRest`): od té chvíle ho vede jiný modul. Netoulá se, neoplácí, nemá vodítko, neléčí se
  doma a sám nic nesesílá. Volá ji jen [`encounters`](encounters.md).
- Vyhlížení i volání tlupy se ptají `mayMeet`: tvor si nevšimne postavy, se kterou se nesmí potkat, a nikdo mu nepřijde na pomoc proti ní.

## P3 – dovednost, kterou tvor vynechá

`useMobSkill` se před každou dovedností zeptá `isQuieted` ([lamps.md](lamps.md)). Tichá propadne na další v pořadí stejně jako ta, která se ještě nabíjí; hod `mob_use_chance` proběhne vždy.
