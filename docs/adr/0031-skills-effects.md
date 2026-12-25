# ADR 0031: Dovednosti řízené daty, časové účinky a skládání násobičů (M7)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Upřesňuje:** ADR [0002](0002-sim-isolation-and-module-contract.md) (moduly simulace),
  ADR [0009](0009-mobs-combat-death.md) (boj, smrt), ADR [0010](0010-progression-stats.md)
  (odvozené vlastnosti), ADR [0016](0016-running.md) (`SpeedFactor`), ADR
  [0025](0025-mouse-controls-resting.md) (`RegenFactor`, sezení)
- **Související:** ADR [0032](0032-hotbar-persistence.md) (lišta akcí na serveru),
  [docs/milestones/M7.md](../milestones/M7.md)

## Kontext

PRD (F2) chce aktivní dovednosti tříd (3–5 na třídu), přijetí milníku M7 zní „nová třída jen
přes YAML“. Do M4.8 existoval jediný soubor `content/skills/heavy_blow.yaml` ve tvaru
z kostry M0 (`classes`, `levels` s hodnostmi, `effect {kind, scaling}`), který nic nečetlo.
Protokol měl nikdy neobsloužené `use_skill`. Boj zná jen auto-útok (`combat`), regenerace má
násobič `RegenFactor` (sezení, M4.8) a pohyb `SpeedFactor` (běh, M4.5), oba ale jen s jedním
zdrojem. `derivePlayerStats` počítá vlastnosti z třídy, atributů a úrovně a souběžný milník M5
do ní přidává bonusy výbavy.

## Rozhodnutí

### Datový model

1. **Dovednost je plochý záznam** v `content/skills/<jméno>.yaml` (schéma
   `packages/content-schema/src/skills.ts`): `id`, `name_key`, `desc_key`, `icon` (pevná sada
   vlastních SVG ikon klienta), `vfx` (rodina vizuálu: physical, arcane, frost, nature, guard),
   `level_required`, `mp_cost`, `cooldown_s`, `cast_time_s` (0 = okamžitá), `range_m`
   (0 u `self`), `target` (`self` | `enemy` | `ally`) a `effects` (1–4 účinky v pořadí).
   **Hodnosti dovedností (úrovně 1, 2, …) ani utrácení SP v M7 nejsou**: nejsou potřeba pro
   přijetí a SP se dál jen sčítají. Starý tvar `classes`/`levels`/`effect` zaniká (obsah formátu
   10, společný bump s M5).
2. **Účinek je diskriminovaná unie podle `kind`:** `damage {school, power, scaling}`,
   `heal {power, scaling}`, `buff {modifiers, duration_s}`, `debuff {modifiers, root,
duration_s}`, `dot {school, power, scaling, ticks, interval_s}`, `hot {…}`,
   `taunt {radius_m, max_targets}`. Každý účinek má `on: target | self` (výchozí `target`), takže
   úder může zároveň posílit útočníka. Schéma hlídá smysl: škodlivé účinky na cíl jen u `enemy`,
   léčivé jen u `self`/`ally`, škodlivé nikdy na sesilatele.
3. **Modifikátory jsou násobky** (`{stat, factor}`) pro `patk`, `pdef`, `matk`, `mdef`,
   `atk_speed`, `move_speed` a `regen`. Násobky se snadno skládají, nezávisí na pořadí a nemají
   problém se zápornými hodnotami. Meze jednoho násobku i složeného výsledku: 0,1–3, `regen`
   1–3 (regenerace nikdy neklesne pod normál), `move_speed` nejvýš 1,5 (malé kroky řízení
   a jednoduchá předpověď v klientovi).
4. **Vazba třída → dovednosti:** třída má seznam `skills` (pořadí = kniha dovedností a výchozí
   plnění lišty), dovednost se třídy neodkazuje. Dovednost je známá od `level_required`. Tvor má
   vlastní seznam `skills` (jen okamžité dovednosti na nepřítele, hlídá content-build) a rozšíření
   `ai.pack_call {radius_m}` a `ai.flee {hp_pct, distance_m, speed_factor}`. **Nová třída
   s vlastními dovednostmi tedy vznikne jen soubory YAML** (třída, dovednosti, texty); ověřuje to
   test, který k reálnému obsahu přidá třídu ze souborů a nechá ji v simulaci použít dovednost.
5. **Čísla v `balance.skills`:** globální cooldown (`gcd_s` 1 s), tolerance dosahu, šance na
   minutí a magický kritický zásah, rozptyl léčení, strop účinků na entitu (12), šance tvora
   použít připravenou dovednost za jedno přemýšlení, přerušení zásahem (vypnuto), počet pozic
   lišty (5).

### Simulace

6. **Dva nové moduly.** `effects` (závisí na `spatial`, `movement`, `vitals`): časové účinky na
   entitě (komponenta `ActiveEffects`), tiky dot/hot, vypršení, skládání modifikátorů a jejich
   předání dál. `skills` (závisí na `spatial`, `movement`, `presence`, `vitals`, `combat`,
   `effects`, `spawn`, `progression`): ověření použití, sesílání, cooldowny, provedení účinků.
   Rozdělení drží pravidlo jednoho vlastníka: lektvary (M5/M6) a aury budou dávat účinky přes
   `effects` bez dovedností. `ai`, `rest` a `locomotion` budou záviset na `skills` (mobí
   dovednosti a provokace, vstávání při použití dovednosti, zámek běhu po zásahu dovedností).
7. **Vzorce** v `packages/shared/src/skills.ts` (ne ve `formulas.ts`, který souběžně mění M5):
   `resolveSkillDamage` (stejné tři hody jako auto-útok: minutí, kritický zásah, rozptyl;
   `(power + útok × scaling) × K / (K + obrana)` podle školy), `skillHealAmount`,
   `periodicAmount` (dot/hot se počítá jednou při nasazení, bez hodů), `composeModifiers`,
   `applyModifiers`. **`derivePlayerStats` se nemění.** Buffy jsou samostatná vrstva nad
   odvozenými (a v M5 výbavou obohacenými) vlastnostmi.
8. **Vlastnosti pro boj čte všechno přes `vitals.effectiveCombatStats`** = `CombatStats`
   (základ z třídy, úrovně, později výbavy) × `StatModifiers` (z `effects`). `CombatStats`
   dostane nepovinné `matk`/`mdef` (hráči z `derivePlayerStats`, tvorové z obsahu).
9. **Skládání násobičů je multiplikativní podle zdroje.** `setSpeedFactor(ctx, e, f, source)`
   a `setRegenFactor(ctx, e, f, source)` si pamatují násobek každého zdroje (`locomotion` = běh,
   `rest` = sezení, `effects` = buffy a zpomalení) a do komponenty zapíšou součin v pořadí podle
   id zdroje, oříznutý na rozsah. Běh 1,8 × zpomalení 0,5 = 0,9; sezení 3 × buff regenerace 1,5 =
   4,5. Výchozí zdroj zachovává dosavadní volání beze změny. **Znehybnění** (`root`) je
   `Immobile` s `by: 'effects'` (zastaví cestu i řízení, nový pohyb odmítne s `immobile`);
   uvolní ho jen `effects` a jen když `by` je jeho (smrt přepíše `by` na `vitals`).
10. **Pravidla použití** (pořadí kontrol = pořadí důvodů odmítnutí): dovednost třídy a úroveň,
    živý sesilatel, neběží jiné sesílání, cooldown dovednosti i globální cooldown, mana, cíl
    (existuje, živý, správná frakce, ve stejné zóně), dosah `range_m + range_tolerance_m`.
    **Mimo dosah se odmítne (`out_of_range`), postava k cíli sama nedojde.** Je to
    předvídatelné, nevyžaduje frontu záměrů a klient umí ukázat, proč dovednost nejde. Přímá
    viditelnost se neověřuje (PRD ji připouští, mapa má jen nízké překážky).
11. **Globální cooldown** začíná při použití (u sesílání při začátku), cooldown dovednosti při
    provedení. **Mana se platí při provedení**: přerušené sesílání nestojí manu ani nespustí
    cooldown dovednosti, globální cooldown ale doběhne. Tvorové manu neplatí.
12. **Sesílání** (`cast_time_s > 0`) zastaví auto-útok i chůzi a po dokončení auto-útok na
    stejný cíl obnoví (pokud je cíl dál platný a hráč mezitím nezrušil výběr: `combat.target
{null}` – Esc, převzetí jiným spojením, combat-logout linger – vydá `combat.target_cleared`
    a `skills` obnovení zahodí, takže server nikdy nebojuje za klienta, který boj nevidí ani
    nemůže zastavit). Přeruší ho vlastní pohyb (cesta, nový směr WASD,
    `stop`), nový útok, smrt sesilatele, ztráta nebo smrt cíle a při dokončení i nedostatek many
    nebo cíl mimo dosah. **Zásah sesílání nepřeruší** (`interrupt_on_damage: false`; omráčení
    v M7 není). Okamžité dovednosti auto-útok neruší, jen posunou další úder (`delaySwing`), aby
    úder a dovednost nepadly do stejného ticku.
13. **Skládání účinků:** jedna instance na dvojici (dovednost, index účinku) na nositeli
    (`key = skillId#index`). Opakované nasazení **obnoví** trvání a čísla (bez stohování),
    různé dovednosti se násobí. Nad stropem `max_effects_per_entity` vypadne nejstarší. Smrt
    nositele smaže všechny jeho účinky. Účinky ani cooldowny se **neukládají do DB**. Účinky
    odchod a návrat smaže (posílení se odhlášením ztratí, žádná výhoda). **Cooldowny odhlášení
    přežijí** (oprava z revize, security-1): původní zdůvodnění „cooldowny jsou nejvýš desítky
    sekund, návrat trvá podobně dlouho“ neplatilo, návrat trvá pár sekund a cooldowny jdou až
    ke 40 s (`second_wind`), takže odhlášení mimo boj by je vynulovalo. Room si proto při odchodu
    postavy zapamatuje běžící cooldowny a globální cooldown v čase simulace (paměť procesu,
    klíč = id postavy, zónová room je singleton) a po dalším spawnu je vrátí důvěryhodným
    příkazem `skills.restore_cooldowns` (zařadí ho spolu se `self`, takže proběhne dřív než první
    `skill_use` nového klienta). Doběhlé záznamy se mažou. Restart serveru cooldowny ztratí
    (vědomé riziko: restart odpojí všechny a trvá déle než nejdelší cooldown).
14. **Kredit za zabití** jde stejnou cestou jako u auto-útoku: `applyDamage` se zdrojem =
    sesilatel (i u tiků dot), takže `spawn.mob_killed` a XP fungují beze změny.
15. **Provokace a mobí chování** řeší `ai` přes události: `skills.taunted {src, mob}` přepne
    boj tvora na provokatéra (`skills` na mozek tvora nesahá). Volání smečky (zasažený vlk
    přivolá nečinné vlky stejné šablony v okruhu), útěk při nízkém HP (tvor přestane bojovat,
    uteče o `distance_m` a vrátí se domů jako po leashi) a použití mobích dovedností
    (`useSkill` s šancí `mob_use_chance`, když je připravená a cíl v dosahu) jsou v `ai`.

### Protokol a klient

16. **Protokol v9** (společný bump s M5 a P1.2): C→S `skill_use {skillId, targetId?, seq?}`
    (5/s); S→C jen vlastníkovi `skills`, `cooldowns` (relativní časy, bez synchronizace hodin),
    `skill_rejected`, `cast`, `cast_end`, `effects` (vlastní postava a aktuální cíl, celý seznam při
    změně, klient odpočítává sám). Zásahy a léčení dovednostmi jdou v existujících
    `combat_events` (pole `skill`, nově `heal`, `periodic`). Stav hráče dostane `casting`,
    `castMs`, `targetId` (asistence, cíl cíle), stav tvora `casting`, `castMs`. Nepoužité
    `use_skill` zůstává jen kvůli čistému sloučení s M5 (integrátor ho může smazat).
17. **Klient zná dovednosti z buildu** (`__SKILL_CATALOG__` = `skillCatalogOf(bundle)`), ze
    serveru dostává jen seznam známých id, cooldowny a účinky. Předpověď řízení použije
    `effects.moveFactor` (rychlost = `playerSpeedMps × (moveFactor × runFactor)`, stejné pořadí
    jako server).

## Důsledky

- Nová třída nebo dovednost = YAML + texty, content-build hlídá odkazy a smysl účinků.
- `derivePlayerStats` zůstává beze změny, M5 a M7 se v ní nepotkají; integrace výbavy a buffů je
  pořadí „odvozené vlastnosti (+ výbava) → `applyModifiers`“. Pravidlo skládání žije jen v sim
  (`vitals.withStatModifiers`, používá ho `effectiveCombatStats` pro údery i
  `progression.effectiveStatSheetOf` pro zprávu `stats`); server čísla jen promítá.
- Server posílá účinky jen pro vlastní postavu a cíl, ne pro celé AOI (ikony nad hlavami ostatních
  v M7 nejsou).
- Hodnosti dovedností, utrácení SP, plošné dovednosti, omráčení, přerušení zásahem a ukládání
  cooldownů do DB (přes restart) jsou otevřené na později (M8+), datový model je umožňuje přidat bez změny tvaru
  stávajících souborů (nová pole, nové členy unie).
- Rozsah `move_speed` ≤ 1,5 a `regen` ≥ 1 jsou vědomá omezení; změna znamená upravit předpověď
  klienta a `REGEN_FACTOR_RANGE`.

## Dodatek M4.16 (2026-12-23): na dosah dovednosti si postava dojde

**Mění bod 10** pro dovednosti hráčů na nepřítele: mimo dosah už nejsou odmítnutí, postava k cíli dojde
a dovednost použije. Připomínka po hraní: odmítnutí „příliš daleko“ nutilo k ručnímu přibližování, zatímco
auto-útok vedle něj chodí sám.

1. **Rozhoduje server**, modul `skills` (komponenta `SkillApproach`, systém `skills.approach`, pořadí 12).
   Plánování cesty je vytažené z auto-útoku do `combat/approach.ts` a sdílené, takže obojí dohání cíle stejně
   a má stejné meze (`max_target_distance_m` 40 m, `max_chase_path_m` 60 m). Navíc platí nejvýš
   `balance.skills.approach_max_s` 15 s.
2. **Cestou se nic neplatí ani neblokuje.** Globální přebíjení a mana se ověří na místě: kdo dojde dřív, počká,
   kdo nemá manu, dostane odmítnutí tam. Vlastní přebíjení dovednosti odmítne hned, jít by nemělo smysl.
3. **Není to fronta záměrů.** Dojití je jediné a ukončí ho tiše každý jiný vlastní záměr (seznam v
   [skills](../modules/skills.md)). Odmítnuté použití jiné dovednosti ho nechá být.
4. **Auto-útok se na dobu cesty zastaví a pak pokračuje**, stejně jako u sesílání (bod 12). Po dovednosti na cíl,
   ke kterému postava došla (jinak by běžela zpátky k předchozímu), po odmítnutí na ten původní: odmítnutí
   nesmí hráče nic stát.
5. `self` a `ally`, moby a sezení se nemění: sedící postava se nezvedne (ADR 0025), moby dovednost mimo dosah
   nepoužijí.
6. **Protokol 11 jen přibyl:** `skill_approach {approach | null}` před `path` se stejným `seq`; odmítnutí na cestě
   přijde jako dosavadní `skill_rejected`. Obsah bez `approach_max_s` se chová jako v M7.

Zamítnuto: přiblížení řízené klientem (posílal by `move_to` a hlídal dosah sám, takže by se rozcházel se
serverem a obcházel limity) a fronta více dovedností (hráč by ztratil přehled, co postava dělá).

## Dodatek R2.1 (2026-12-25): přerušení, štít, uvolnění, rozmach, pasti a rozběh

Dovednosti 10., 12. a 14. úrovně potřebují to, co bod o pozdějším rozšíření nechal otevřené. Tvar souborů se nemění, přibyly jen druhy účinků a nepovinná pole.

1. **Přerušit jde jen sesílání, které to o sobě říká** (`interruptible`). Přerušené stojí celé přebíjení, jinak by ho tvor za vteřinu začal znovu.
2. **Ochromení má odpočinek** (`stagger_immune_s`): pět strážců nesmí držet tvora navždy. Přerušovat jde dál.
3. **Silného tvora znehybnění jen zpomalí.** Hlídač, kterého mág přikove z dálky, by žádný nebyl.
4. **Štít je vlastní vrstva nad zdravím** v `vitals`, ne účinek ani dočasné zdraví: všechna zranění už jdou jedním místem, `applyDamage`. Slabší nenahradí silnější a nesčítají se.
5. **I rána, kterou štít vzal celou, je rána.** Jinak by štít tiše vypnul boj, zámek běhu i konec rozhovoru.
6. **Plošná rána hráče nebudí spáče:** jen kdo už bojuje, a vybraný cíl. Skupiny zvěře stojí po šesti až osmi a jeden rozmach by je zvedl všechny.
7. **Rozběh je cesta, ne přesun:** klient ji umí kreslit, zdi platí a kdo se chce hnout, ten ji ukončí.

Zamítnuto: ruční míření na zem (na dotyku a klávesách by byla další režim), přerušení hráčů tvory (trefilo by jen mága a není na ně odpověď), ochromení uložené v
`combat` (modul by musel znát účinky, stačí jeho časovač úderu).
