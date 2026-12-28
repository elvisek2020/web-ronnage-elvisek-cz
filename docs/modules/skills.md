# Modul `skills`

Kód: `packages/sim/src/modules/skills/`. Rozhodnutí: [ADR 0031](../adr/0031-skills-effects.md),
specifikace: [M7 §6.1](../milestones/M7.md).

## Účel

Aktivní dovednosti hráčů a mobů řízené daty: ověření použití (dovednost třídy či šablony,
úroveň, smrt, běžící sesílání, cooldown dovednosti a globální cooldown, mana, cíl, dosah),
sesílání s časem a přerušením a provedení účinků dovednosti (poškození a léčení přímo, časové
účinky přes modul `effects`, provokace přes `ai`). Neřeší hodnosti dovedností ani utrácení SP,
omráčení, přímou viditelnost ani ukládání cooldownů (odchod je smaže).
Od M4.16 hráč s dovedností na nepřítele mimo dosah nejdřív dojde na dosah (níže „Dojití na dosah“).
Lištu akcí (hotbar) drží server ([bar.md](bar.md), ADR 0032), simulace o ní neví.

**R2.1 ([R2](../milestones/R2.md) §2, §3):** dovednost s `ground` dopadá na plochu na zemi, nebo je to past; přibylo přerušení, štít, uvolnění, rozmach kolem sebe a rozběh (níže).

## Závislosti

- `dependsOn`: `['spatial', 'movement', 'presence', 'vitals', 'combat', 'effects', 'spawn',
'progression', 'marks', 'branches']` – `Position`, `InZone` (spatial); `stopMoving`, `stopSteering` a události
  `movement.started`, `movement.steer_intent`, `movement.stop_requested` (movement); `Player`
  (presence); `Health`, `Mana`, `Dead`, `Faction`, `CombatStats`, `effectiveCombatStats`,
  `applyDamage`, `applyHeal`, `spendMana`, `markInCombat`, `isAlive` a události `vitals.died`,
  `vitals.damaged` (vitals); `autoAttackTargetOf`, `startAutoAttack`, `stopAutoAttack`,
  `delaySwing` a událost `combat.auto_attack_started` (combat); `applyEffect` (effects);
  `mobTemplateOf` (spawn); `Level` a událost `progression.leveled_up` (progression). Pořadí
  rozlišení v registru: `… combat, effects, spawn, progression, skills, ai, locomotion, rest`.
- Obsah (`contentSchemas`): `skills` (`SkillSchema`, `content/skills/*.yaml`), `classes`
  (`skills`), `mobs` (`skills`), `balance.skills`, `balance.combat`, `balance.stats`.
- `@ronnage/shared` (`packages/shared/src/skills.ts`): `resolveSkillDamage`, `skillHealAmount`,
  `periodicAmount`.

## Veřejné rozhraní (`index.ts`)

| Export                                              | Popis                                                                                                                                                      |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `skillsModule`                                      | Definice modulu pro `modules/registry.ts`.                                                                                                                 |
| `SkillCooldowns`, `Casting`                         | Komponenty (mimo modul jen ke čtení).                                                                                                                      |
| `knownSkillsOf(ctx, entity)`                        | Známé dovednosti: hráč = `skills` třídy s `level_required <= Level` (pořadí třídy), mob = `skills` šablony, jinak `[]`.                                    |
| `cooldownsOf(world, entity, nowMs)`                 | `{gcdMs, gcdTotalMs, entries: [{skillId, remainingMs, totalMs}]}` jen běžící cooldowny, seřazené podle id (server z něj staví zprávu `cooldowns`).         |
| `isSkillReady(world, entity, skillId, nowMs)`       | `true`, když neběží cooldown dovednosti ani globální cooldown.                                                                                             |
| `castingOf(world, entity)`                          | Běžící sesílání `{skillId, target, startedMs, endsMs, seq}` nebo `null`.                                                                                   |
| `useSkill(ctx, caster, skillId, {targetId?, seq?})` | Použití dovednosti (kontroly níže); volá ho příkaz `skills.use` (hráči) a `ai` (moby).                                                                     |
| `skillApproachOf(world, entity)`                    | M4.16: běžící dojití na dosah `{skillId, target, seq}` nebo `null`.                                                                                        |
| `cancelCast(ctx, entity, reason)`                   | Přeruší sesílání (`skills.cast_ended {interrupted, reason}`); `false`, když entita nesesílá. Mana se nezaplatí, cooldown dovednosti nezačne, GCD doběhne.  |
| `restoreCooldowns(ctx, entity, snapshot)`           | Oprava z revize (security-1): znovu spustí přenesené cooldowny a GCD (`CooldownSnapshot`, relativní časy) od `clock.nowMs`; delší běžící cooldown zůstane. |
| `SKILLS_COMMANDS`, `SKILLS_ERRORS`                  | Typy příkazů `skills.use` a `skills.restore_cooldowns` a kódy `reason` (v pořadí kontrol).                                                                 |
| `CastEndReason`, `CastState`, `CooldownSnapshot`, … | Typy.                                                                                                                                                      |

`targetRefusal(ctx, caster, skill, target)` (R2.2) = co má dovednost proti tomuto cíli právě teď.

Interní (neexportuje se): `execute.ts` (`executeSkill`, provedení účinků).

## Komponenty

| Komponenta (`defineComponent`) | Pole                                                                       | Popis                                                                                                                                                                                                                                                                                |
| ------------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `skills.cooldowns`             | `gcdUntilMs`, `gcdTotalMs`, `bySkill: {readyAtMs, totalMs}`                | Globální cooldown a cooldowny dovedností entity. Prošlé záznamy mohou zůstat (čtenáři porovnávají s `clock.nowMs`). Neukládá se.                                                                                                                                                     |
| `skills.casting`               | `skillId`, `target`, `startedMs`, `endsMs`, `seq`, `resumeAttack`, `mark?` | Přítomná, dokud entita sesílá dovednost s `cast_time_s > 0`. `resumeAttack` = cíl auto-útoku, který sesílání zastavilo (po dokončení se obnoví, je-li dál platný; tvorovi i po `target_lost` a `out_of_range`, `loseCastTarget`), jinak `null`; `combat.target_cleared` ho vynuluje. |

`skills.approach` (M4.16, `SkillApproach`: `skillId`, `target`, `seq`, `untilMs`, `repathAtMs`, `goal`,
`resumeAttack`) má hráč, dokud jde na dosah dovednosti. Neukládá se.

## Příkazy

| Typ příkazu                | Payload                                                           | Zdroj (C→S)                                                                                                | Chyby (`reason`), v pořadí kontrol                                                                                                                                                                    |
| -------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `skills.use`               | `{skillId, targetId?, seq?}`                                      | `skill_use` (5/s, M7)                                                                                      | `invalid_payload` → `invalid_actor` → `unknown_skill` → `level_too_low` → `dead` → `casting` → `cooldown` → `no_mana` → `no_target` → `not_found` → `invalid_target` → `target_dead` → `out_of_range` |
| `skills.restore_cooldowns` | `{gcdMs, gcdTotalMs, entries: [{skillId, remainingMs, totalMs}]}` | žádný (důvěryhodný, zařadí ho jen room po spawnu postavy, která odešla s běžícími cooldowny; ADR 0031 §13) | `invalid_payload` → `invalid_actor`                                                                                                                                                                   |

Příkaz nejdřív ověří payload (`z.strictObject`, `targetId` celé ≥ 0, `seq` uint32), pak `actor`
(`null` → `invalid_actor`) a zavolá `useSkill`. Kontroly `useSkill`:

1. sesilatel existuje a má `Position`, `InZone`, `Health`, `CombatStats` → jinak `invalid_actor`;
2. dovednost existuje a je v `skills` třídy hráče / šablony moba → jinak `unknown_skill`;
3. hráč: `Level` (1, chybí-li) ≥ `level_required` → jinak `level_too_low` (moby úroveň nemají);
4. `Dead` → `dead`; 5. běží `Casting` → `casting`; 6. `!isSkillReady` → `cooldown`;
5. hráč: `Mana.mp ≥ mp_cost` → jinak `no_mana` (moby manu neplatí);
6. cíl: `self` = sesilatel. `enemy`: bez `targetId` → `no_target`; neexistuje, nemá `Health`
   nebo `Position` nebo je v jiné zóně → `not_found`; je to sesilatel nebo má stejnou (či žádnou)
   frakci → `invalid_target` (tvor vlastního souboje, který teprve vstává, → `not_risen`, viz [combat](combat.md); spojenec, který teď smí bojovat jen sám, → `fights_alone`, viz [vitals](vitals.md)); `Dead` → `target_dead`. `ally`: bez cíle nebo sesilatel = sesilatel;
   jinak nenalezen → `not_found`; jiná frakce nebo ne-hráč → `invalid_target`; `Dead` →
   `target_dead`;
7. cíl ≠ sesilatel a vzdálenost v XZ > `range_m + balance.skills.range_tolerance_m` →
   `out_of_range` (moby, dovednosti `ally`, obsah bez `approach_max_s`); hráč s dovedností `enemy`
   z příkazu `skills.use` místo toho dojde na dosah (ADR 0031, dodatek M4.16).

Přijaté použití: sesilatel se natočí k cíli, začne globální cooldown (`gcd_s`), pak buď okamžité
provedení (`cast_time_s` 0), nebo začátek sesílání: zapamatuje se cíl auto-útoku, **nejdřív**
`stopAutoAttack(…, 'command')`, `stopMoving(…, 'halted')`, `stopSteering(…, 'superseded')`,
**potom** `Casting` a `skills.cast_started` (tato zastavení tedy sesílání nepřeruší).

## Dojití na dosah (M4.16, `approach.ts`)

`skills.use` volá `useSkill(…, {approach: true})`. Když je cíl mimo dosah a obsah má
`balance.skills.approach_max_s`, platí jen kontroly 1–5, cíl a **vlastní** přebíjení dovednosti (jít
zbytečně nemá smysl); globální přebíjení a mana se ověří až na místě. Pak:

- sedící postava (`isMoveHeld`) → `held` a sedí dál, cíl dál než `balance.combat.max_target_distance_m`
  (40 m) → `out_of_range`, obojí hned a beze změny;
- jinak skončí vlastní řízení a auto-útok (zapamatuje se v `resumeAttack`), vznikne `SkillApproach`
  a `skills.approach_started`. Příkaz odpoví `ok`.
- Stejná dovednost na stejný cíl znovu = totéž dojití s novým `seq` a novým časem (i když postava už jen
  čeká na globální přebíjení); odmítnuté použití jiné dovednosti nic nemění, přijaté dojití ukončí.

Systém `skills.approach` plánuje cestu stejnou funkcí jako auto-útok (`planApproach` modulu
[combat](combat.md): předstih u jdoucího cíle, odstup `range_m − approach_margin_m`, nový pokus na místo cíle,
`busy` a znehybnění počkají), cesta má `by: 'skills'` a `seq` použití. Na dosahu postava zastaví, otočí se,
počká na konec globálního přebíjení a použije dovednost se všemi kontrolami. `skills.approach_ended {end}`:

| `end`       | Kdy                                                                                                                                                                                                                                                                                                                         |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `used`      | dovednost přijata (okamžitá i začátek sesílání); přerušený auto-útok pak pokračuje, a to na cíl dovednosti, u kterého postava stojí (sesílání ho převezme)                                                                                                                                                                  |
| `cancelled` | tiše: jiná vlastní cesta, řízení, `stop`, útok, výběr jiného cíle nebo zrušení výběru (Esc, převzetí, combat-logout linger), jiná přijatá dovednost, sednutí, cestovní kámen, předmět úkolu, rozhovor, teleport, smrt vlastní i cíle, zmizení cíle                                                                          |
| `refused`   | s `error`: `out_of_range` (cesta neexistuje nebo je delší než `max_chase_path_m`, cíl utekl za 40 m, uplynulo `approach_max_s` 15 s), nebo odmítnutí na místě (hlavně `no_mana`). Přerušený auto-útok na původní cíl po každém odmítnutí pokračuje (`refuseApproach`). Server z něj pošle `skill_rejected` se `seq` použití |

## Provedení dovednosti (`execute.ts`)

1. Hráč zaplatí `mp_cost` (`spendMana`); 2. `cooldown_s > 0` → `bySkill[id]`; 3. `delaySwing`
   o jeden tick (úder a dovednost nikdy ve stejném ticku); 4. `skills.used`; 5. účinky v pořadí
   seznamu, příjemce = sesilatel u `on: self` a u provokace, jinak cíl; účinek na příjemce, který
   už nežije, se přeskočí:
   - `damage`: vždy 3 hody (minutí, kritický zásah, rozptyl), `resolveSkillDamage` s
     `effectiveCombatStats` obou (chybějící `matk`/`mdef` = 0, `critChance` útočníka);
     `skills.hit` **před** `applyDamage(příjemce, dmg, sesilatel)`; minutí jen `markInCombat` obou;
   - `heal`: 1 hod, `skillHealAmount`, `applyHeal`, `skills.healed`, obnovilo-li se něco;
   - `buff` / `debuff`: `applyEffect` (trvání `duration_s`, modifikátory, `root`); debuff navíc
     `markInCombat` obou;
   - `dot` / `hot`: velikost tiku `periodicAmount` (z vlastností v okamžiku nasazení), trvání
     `ticks × interval_s`; dot označí oba v boji;
   - `taunt`: živé entity jiné frakce ve stejné zóně do `radius_m` od sesilatele, seřazené podle
     (vzdálenost, id), prvních `max_targets` → `skills.taunted` (tvory přepne `ai`);
     `markInCombat(sesilatel)`.

Kredit za zabití jde stejně jako u auto-útoku přes `applyDamage` se zdrojem = sesilatel, takže
`spawn.mob_killed` a XP fungují beze změny (i u tiků dot).

## Dovednost s plochou na zemi (R2.1, [marks](marks.md))

- `useSkill`: místo se určí při začátku sesílání (`aimMark`). Plochu, ze které by někdo nemohl odejít, tvor nepoloží: `no_way_out` (poslední kontrola, hráč ji
  nikdy nedostane), nic se nezmění. Jinak vznikne plocha a `Casting.mark` na ni ukazuje.
- Dokončení: na cíl ani dosah se neptá. `landMark` řekne, koho plocha zasáhla, a každý účinek `on: target` projde všechny vzestupně podle id, pak teprve další účinek.
  Poškození nemine a není kritické, tři hody na cíl se ale táhnou. `skills.hit` má `mark: true`.
- Smrt nebo zmizení cíle ji nepřeruší (jen zahodí `resumeAttack` na něj), konec sesílání plochu zruší.
- `attackAfterCast(ctx, entity, cíl | null)`: koho bude sesílatel po dokončení bít (provokace uprostřed sesílání).

## Uhnout a bít dál (R2.1, `step-aside.ts`)

Vlastní chůze i klávesy auto-útok ukončí jako vždycky. Když ale **začaly uvnitř plochy tvora**, server si cíl zapamatuje (`StepAside`) a systém `skills.step_aside` (`update` 17, po dopadu ploch) útok
obnoví sám, jakmile postava zase stojí mimo plochu: hned, když je cíl na dosah odsud, jinak až plocha skončí (cesta zpátky vede skrz ni). Kdo došel dál než `balance.marks.max_way_out_m`, utekl
a nic se neobnoví.

- Víc kroků, dokud plocha leží, je jedno uhnutí; nový pohyb po ní je nový záměr. Počítá se i útok, ke kterému by se vrátilo sesílání přerušené tou chůzí.
- Dovednosti čekání neruší, sesílání se nejdřív dokončí. Každý jiný vlastní záměr ho zruší (týž seznam jako u dojití na dosah), stejně tak klávesy, které jen přestaly chodit (`expired`).
- Cesta zpátky jde pod nejnovějším `seq` klienta, i když ho má puštění klávesy; starší by klient zahodil.
- V žáru (V1, [marks.md](marks.md)) je úkrokem každý vlastní krok, i z kůry na kůru, a obnovený útok na kůře čeká (`isOnIsland`). Vzdálenost se tam nepočítá.
- Nový modul s vlastním záměrem hráče přidá svou událost i do `subscribeStepAside`. Ten musí být přihlášený před pravidlem, podle kterého chůze ruší sesílání.

**`attackOnceClear(ctx, entity, target, seq)`** (HN) je pro útok, který se rozjede něčím jiným než kliknutím (po tahu za provaz): bez ohlášené plochy nebo na dosah začne hned, jinak si cíl zapamatuje stejně jako úkrok (`StepAside`) a počká, až všechny plochy, které se teď plní (`marksAgainst`), dopadnou. Kdo přidá další, použije ji.

## Past (R2.1, `ground.arm_s`, `wait_s`)

Dovednost hráče bez sesílání. Zaplatí se při položení (`paySkill`), účinky přijdou až s prvním nepřítelem (`applySkill`). `arm_s` je neškodná, pak `wait_s` čeká.
**`strikeFrom(ctx, source, skillId, places)`** (HN) položí plochu dovednosti na několik míst naráz a bez sesílání, `cast_time_s` je varování; dopadnou samy tamtéž, kde pasti, a kdo stojí ve dvou, dostane jednu ránu. `applySkill` zvenku volá jen `encounters`, pro ránu, kterou nikdo nesesílá.

Systém `skills.traps` (`update` 16, po pohybu i po dopadu sesílání) se ptá `sprungTraps`: stojí-li v ní kdokoli, `landMark` řekne, koho zasáhla, a účinky
dostanou všichni uvnitř. Stačí v ní stát, když se natáhne. Nová past téže dovednosti nahradí starou, smrt nebo odchod majitele ji zruší. Vlastní plocha hráče je přesně tak velká, jak
se kreslí (milost `grace_m` platí jen pro hráče).

## Nové druhy účinků (R2.1)

| Účinek            | Co dělá                                                                                                                                                                                                                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `interrupt`       | Sesílání, které má `interruptible`, skončí (`breakCast`: důvod `interrupted`, plocha zmizí, běží **celé** přebíjení, sesílatel jde dál po svém nepříteli) a cíl je `stagger_s` ochromený ([effects](effects.md)): nejde, nebije, nesesílá (`staggered`). Na čemkoli jiném neudělá nic.       |
| `shield`          | `vitals.setShield`, velikost `shieldAmount` (`power + pdef nebo matk × scaling`, s posílením). Bez hodu.                                                                                                                                                                                     |
| `cleanse`         | `effects.cleanse`, s `immune_s` navíc účinek `buff`, který nové pavučiny a zpomalení nepustí.                                                                                                                                                                                                |
| `dash`            | `movement.dash`: po vlastní čáře na zemi (`ground` tvaru `line`), jinak k cíli, konec `stop_m` před ním. K cíli blíž než `min_m` = `too_close`; po vlastní čáře běží tvor vždycky, i když cíl stojí přímo u něj.                                                                             |
| `damage` + `area` | Rána kolem sesílatele (`area.ts`): zasáhne jen toho, kdo **už bojuje** (`isFoughtOver`), a vybraný cíl, nejvýš `max_targets` (vybraný, pak nejbližší). Sesílatel se k vybranému cíli v dosahu otočí, jinak platí jeho pohled. Tři hody na cíl vzestupně podle id, smí minout i být kritická. |

Od R2.2 běží k cíli i hráč (Zteč), viz níže.

- **Silného tvora nic nepřikove** (`isStrongMob`): znehybnění ho jen zpomalí na `balance.skills.strong_root_factor` (0,5) na stejnou dobu. Jinak by ho mág držel z dálky.
- `skills.hit.dmg` je jen to, co došlo ke zdraví, `absorbed` vzal štít; `killed` počítá s oběma.
- Soubory: `casts.ts` (běžící sesílání a jeho konce), `execute.ts` (`paySkill`, `applySkill`), `area.ts`, `math.ts`.

## Dovednosti od 16. úrovně (R2.2, [R2 §11.1](../milestones/R2.md))

| Pole                       | Co dělá                                                                                                                                                                                                                                                                                                                           |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dash` hráče               | Mimo `range_m` nejdřív dojde (M4.16), pak běží. Musí k cíli vést rovná cesta a postava nesmí být znehybněná, jinak `no_run` (na drátě `out_of_range` s klíčem `error.skill_no_run`), nic se nezaplatí. Rána padne hned na začátku běhu, auto-útok pokračuje na jeho konci.                                                        |
| `only_if`                  | Funguje jen na cíl s podílem zdraví **pod** `hp_below`, s `or_staggered` i na ochromený. Jinak `not_yet`, nic se nezaplatí. Ptá se už před dojitím na dosah a znovu na místě.                                                                                                                                                     |
| `damage.jump`              | `jumpChain` (`area.ts`): z cíle na nejbližšího nepřítele do `range_m` **od posledního**, nikoho dvakrát, jen na toho, kdo už bojuje. Řetěz se určí před prvním hodem, tři hody na každého v pořadí řetězu; minutí ani smrt ho neukončí. `shares` násobí `power` i `scaling`.                                                      |
| `area` u `buff` a `hot`    | `friendsInArea`: sesílatel vždy, k němu nejbližší `max_targets` lidí do `r`: u hráče živé postavy, u tvora jeho tlupa (`isSameBand` ze `spawn`, táž funkce jako volání smečky). Druhý stejný účinek ten první jen obnoví.                                                                                                         |
| `blink`                    | `blink.ts`: rovně pryč od vybraného živého nepřítele, bez něj tam, kam se postava dívá; končí před první zavřenou buňkou (`straightReach`). `movement.teleport` s důvodem `blink`, pak `skills.blinked`. Ukončí chůzi i auto-útok jako vlastní krok, z plochy na zemi platí jako uhnutí. Držené klávesy vedou dál z nového místa. |
| `ground.pulses`, `every_s` | Plocha udeří na konci sesílání a pak znovu, pokaždé na toho, kdo v ní stojí **teď** ([marks](marks.md)). Zaplatí se jednou.                                                                                                                                                                                                       |
| `ground.max_targets`       | Nejvýš tolik zasažených jednou ranou: cíl sesílání a ti, kdo už bojují, nejblíž středu.                                                                                                                                                                                                                                           |

- Co má dovednost proti cíli právě teď, říká jediná funkce `targetRefusal` (`too_close`, `no_run`, `not_yet`, `null`). Ptá se jí `useSkill`, skript souboje i scénář `skills`.
- **Rozběh hráče je jeho cesta k cíli.** I když je cíl na dosah, vydá `useSkill` kolem něj `skills.approach_started` a `skills.approach_ended used` (server `skill_approach` před `path` a `null` po ní): číslo dovednosti klient
  bere jen jako tiché a bez ohlášení by cestu rozběhu zahodil. Auto-útok jde s ním: kdo bil někoho jiného, bije po rozběhu ten cíl, ke kterému doběhl (když ho rána zabila, vrátí se), vždy pod číslem dovednosti. Kdo neútočil, tomu ho nezačne server; pošle ho klient, jakmile rána dopadne ([client-mouse.md](client-mouse.md)).
- Nový druh účinku s vlastním pohybem hráče musí ukončit auto-útok, nebo být označený jako rozběh (`MovePath.dash`).

## Tlačítko, které je jinou dovedností (R3, [ADR 0093](../adr/0093-a-branch-is-a-changed-button.md), [branches](branches.md))

`skillId` v `useSkill`, ve `SkillCooldowns`, `SkillApproach` a ve `skills.approach_*` je **místo** (dovednost povolání). Podle něj se rozhoduje jen to, jestli ho postava zná a od které úrovně, a běží
na něm přebíjení. Všechno ostatní (mana, sesílání, dosah, cíl, účinky, plocha) má **podoba** (`skillAt` v `kit.ts`) a její id nesou `Casting.skillId`, `skills.cast_*`, `skills.used`, `skills.hit`, účinky a plochy.
Bez odpovědi je to totéž id. Kdo pošle id podoby, dostane `unknown_skill`.

- `Casting.place` = tlačítko, na kterém sesílání začalo: přebíjení padne tam, i když je na něm mezitím něco jiného.
- `branches.changed`: dojití na dosah skončí (`cancelled`), když je jeho tlačítko jinou dovedností; sesílání doběhne. Vlastní odpověď (`choose`, `learn`) spustí změněným tlačítkům celé přebíjení
  (delší běžící nechá), půjčená (`trial`, `staff`) ani obnovená s ním nehne.

| Pole (jen dovednosti větví) | Co dělá                                                                                                                                                                                                                                                         |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ready`, `dot.on_end`       | `readySkills` (`kit.ts`): přebíjení těchto dovedností hned skončí a přijde `skills.readied {entity, skillIds}` s **místy**. Co postava teď na tlačítkách nemá nebo co neběží, se přeskočí. `if_turned`: jen když provokace před ním strhla aspoň tolik          |
| `shield.area`, `holds`      | štít i lidem kolem. Když celou ránu **plochy** vezme štít s `holds` (`vitals.shieldHoldOf`), její původce se po všech účincích rány ochromí, s obvyklým odpočinkem 8 s; platí i za zachráněného přítele                                                         |
| `damage.per_absorbed`       | co vlastní štít vzal za posledních `within_s`, se přičte k `power` (tedy ještě před obranou), nejvýš `cap`, každému zasaženému; použitím se spotřebuje                                                                                                          |
| `damage.per_rune`           | `power` i `scaling` × (1 + `share` × počet **jiných** dovedností, které tohoto nepřítele v posledních `within_s` zasáhly magií). Zásah je spotřebuje, minutí ne; rána někomu jinému začne počítat znovu, plocha ne, ani přeskoky řetězu (`jump`) na ty za cílem |
| `exposed`, `mana`           | `vitals.setExposed` na sesílatele (skončí i jeho smrtí), pevný počet many příjemci                                                                                                                                                                              |
| `ground.friends`            | světlo ([marks](marks.md)): účinky každého pulzu dostanou přátelé uvnitř                                                                                                                                                                                        |
| `ally: weakest`             | cíl hledá `weakestFriend` (`area.ts`): živá postava **v boji** do `range_m` s nejmenším podílem zdraví, i sesílatel, nikdy bot; nikdo nebojuje = sesílatel. Vybraný cíl nehraje roli                                                                            |

- Tvor ani souboj `encounters` žádné z těch polí mít nesmí (`creatureSkillProblems`), přesný význam drží i tabulka [R3 §4.1](../milestones/R3.md).
- Paměť pro `per_absorbed` a `per_rune` je komponenta `skills.memory` (`memory.ts`). Má ji jen postava, která takovou dovednost teď má na tlačítku; smrt ji smaže.
- `skills.helped {src, dst, skillId}`: dovednost větve pomohla někomu kolem sebe (štít, runa, každý pulz světla). Podle ní dávají `events` body za podporu. Slib hlídky ji nevydá: není z větve a jeho odměna se nemění.
- `friendsInArea` bere boty serveru až po hráčích (i pro Slib hlídky): když je míst málo, hráč má přednost.

## Hodnosti IV až VI (P6, `deeper.ts`, [P6 §3](../milestones/P6.md))

Hodnost za tlačítky přidá svému tlačítku **jedno pravidlo** (`rule` v `content/branches.yaml`). Každé slovo má v `deeper.ts` jednu funkci, ostatní soubory ji jen volají (`one_rune_is_enough` je řádek v `runesOn`).

- **Pravidlo se ptá, až když na něm záleží** (`ruleOfKind` z [`branches`](branches.md)), a nikdy se nepamatuje: kdo vrátí půjčenou odpověď, od dalšího kroku pravidlo nemá, ani když jeho štít nebo rána ještě leží.
- **Bez hodnosti IV se nehne nic:** žádný hod navíc, žádná událost, žádné pole. Co účinek nebo štít kvůli pravidlu říká (`passes`, `swallows`, `swift`, `Shield.from`), nasadí jen ten, kdo pravidlo má.
- Účinky pravidel nesou id tlačítka a index 10 (`RULE_INDEX`). Výjimka je předaná rána (`fallen_passes`): je to rána tlačítka, index 0, jinak by nevrátila tlačítka a dvě by ležely vedle sebe.
- **Ochromení pravidlem** (`staggerOrdinary`): jen obyčejný tvor. Zlaté sesílání se přeruší i v době odpočinku, šedé běží dál a jeho tvor je ušetřený. Odpočinek 8 s je společný všem ochromením.
- Žádné pravidlo nehne cizí plochou, neschová ji ani nezkrátí; přitažený tvor se šedým sesíláním zůstane stát.

| Slovo               | Kde se volá                                                                                                                                                                                                       |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `held_readies`      | `beginHold` po vlastním štítu začne počítat (`SkillMemory.held`), `countHeld` na `vitals.damaged.shield`; jednou za stisk                                                                                         |
| `turned_pulled`     | `pullTurned` hned po provokaci: `movement.dash` tvora, konec `stop_m` před ní nebo před první zavřenou buňkou; kdo je blíž než o metr dál, zůstane                                                                |
| `returned_staggers` | `staggerReturned` po všech účincích rány                                                                                                                                                                          |
| `fallen_passes`     | `passWound` na `effects.bearer_fell` (jen smrt); nejbližší, kdo už bojují a takovou ránu ještě nemají, ani od nikoho jiného                                                                                       |
| `comes_back`        | `comesBackTo` před prvním hodem; poškození (vlastní tři hody) i přerušení                                                                                                                                         |
| `fallen_renews`     | `renewOnFall` na `vitals.died`: kdo s padlým vyměnil ránu (`hasFought`), tomu `renewEffect` i `setExposed`, nejdéle `most_s` od stisku                                                                            |
| `stays_lit`         | `strikeOf` kolem `landMark` a `strikeAgain` ([marks](marks.md)); osvícený nosí do posledního pulzu prázdné posílení, zhasnuté světlo ho vezme (`putOut`)                                                          |
| `swallows_first`    | `doesSwallow` při nasazení, `swallowBlow` přes `registerBlowSwallower` ([vitals](vitals.md)). Spolknutá rána se počítá do Odvety (`per_absorbed`) jako rána do štítu, do Nabité Opory ne                          |
| `broken_staggers`   | `staggerBreaker` na `vitals.shield_broken`; pravidlo se hledá na kterémkoli jejím tlačítku                                                                                                                        |
| `full_jumps`        | `boltGoesOn` před prvním hodem; přeskok má podíl z celé rány i s runami a cizí runy nebere                                                                                                                        |
| `next_cast_at_once` | `promiseSwift` po účincích, `takeSwift` v `useSkill`: sesílání začne jako vždy a `skills.cast` ho dokončí v témže kroku se všemi kontrolami (`skills.cast_started.castMs` 0). Odmítnuté použití slib nespotřebuje |

## Události

| Událost (`SimEvents`)     | Payload                                               | Kdo ji emituje                                              | Kdo poslouchá (známé moduly)                                                                    |
| ------------------------- | ----------------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `skills.cast_started`     | `{entity, skillId, target, castMs, seq}`              | `useSkill` (sesílání)                                       | `rest` (vstání), `loot` (tiché zrušení cesty k dropu), server (`cast`, metriky)                 |
| `skills.cast_ended`       | `{entity, skillId, result, reason?}`                  | `skills.cast`, `cancelCast`                                 | server (`cast_end`, metriky)                                                                    |
| `skills.approach_started` | `{entity, skillId, target, seq}`                      | `useSkill` (dojití, i s novým `seq`; rozběh hráče na dosah) | `loot`, `npc`, `travel`, `quests` (konec jejich cesty nebo sesílání), server (`skill_approach`) |
| `skills.approach_ended`   | `{entity, skillId, target, seq, end, error?}`         | konec dojití, rozběhu na dosah                              | server (`skill_approach null`, pozdní `skill_rejected`, metrika)                                |
| `skills.used`             | `{entity, skillId, target, seq}`                      | provedení (před účinky)                                     | `rest` (vstání), server (`cooldowns`), sim-runner                                               |
| `skills.hit`              | `{src, dst, skillId, dmg, crit, miss, killed, mark?}` | účinek `damage` (před `applyDamage`)                        | `rest`, `locomotion`, server (`combat_events`)                                                  |
| `skills.healed`           | `{src, dst, skillId, amount}`                         | účinek `heal` (po `applyHeal`)                              | server (`combat_events` s `heal`)                                                               |
| `skills.taunted`          | `{src, mob, skillId}`                                 | účinek `taunt`                                              | `ai`                                                                                            |
| `skills.blinked`          | `{entity, skillId, from, to}`                         | účinek `blink` (po přesunu)                                 | server (`blinked`)                                                                              |
| `skills.learned`          | `{entity, skillIds, level}`                           | `progression.leveled_up`                                    | server (zprávy `skills`, Deník)                                                                 |
| `skills.readied`          | `{entity, skillIds}` (místa)                          | `ready`, `dot.on_end`, vlastní odpověď (R3)                 | server (`cooldowns`), invariant `cooldown_respected`                                            |
| `skills.helped`           | `{src, dst, skillId}`                                 | dovednost větve s přáteli kolem (R3)                        | `events` (body za podporu)                                                                      |

## Systémy

| Systém        | Fáze     | Pořadí | Co dělá                                                                                                                                                                                                                                                            |
| ------------- | -------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `skills.cast` | `update` | 15     | Dokončí každé sesílání s `endsMs <= now` (vzestupně podle id): cíl zmizel, zemřel nebo je v jiné zóně → `target_lost`; mimo dosah → `out_of_range`; hráč bez many → `no_mana`; jinak `skills.cast_ended {completed}`, provedení a obnovení zastaveného auto-útoku. |

`skills.approach` (M4.16) běží v téže fázi s pořadím 12: vede dojití na dosah (výše).

Obojí mezi `combat.update` (10) a `effects.update` (20). `skills.traps` (R2.1) má pořadí 16 a po pastech nechá udeřit plochy, které bijí víckrát (R2.2), `skills.step_aside` (R2.1) 17.

## Přerušení sesílání (`subscribe`)

Jen když entita sesílá: vlastní `movement.started`, `movement.steer_intent`,
`movement.stop_requested` a `combat.auto_attack_started` → `moved`; `vitals.died` sesilatele →
`died`, cíle → `target_lost`; `entity.destroyed` cíle → `target_lost`; `vitals.damaged` sesilatele
→ `damaged` jen s `balance.skills.interrupt_on_damage` (v M7 vypnuto). Vlastní
`combat.target_cleared` (Esc, převzetí, combat-logout linger) sesílání nepřeruší, jen zahodí
`resumeAttack`, takže se po dokončení auto-útok neobnoví. Usednutí (`rest.sit`)
sesílání přeruší s `moved` (řeší `rest`). Znehybnění (`root`) sesílání nepřeruší.
Když sesílání přijde o cíl (`target_lost`, `out_of_range`), tvor hned pokračuje v auto-útoku na `resumeAttack`, jinak by nepřítele
pokládal za ztraceného a šel domů, silný i s vyléčením. Hráč o dalším rozhoduje sám.
`progression.leveled_up` → `skills.learned` s dovednostmi známými nyní, ale ne na předchozí
úrovni (žádné → žádná událost).

## Data a balanc

- Dovednosti `content/skills/*.yaml` (schéma `packages/content-schema/src/skills.ts`), seznamy
  `skills` tříd a mobů, `ai.pack_call` a `ai.flee` mobů (ty čte `ai`).
- `balance.skills`: `gcd_s`, `range_tolerance_m`, `miss_chance`, `magic_crit_chance`,
  `heal_variance`, `max_effects_per_entity` (čte `effects`), `mob_use_chance` (čte `ai`),
  `interrupt_on_damage`, `approach_max_s` (M4.16, nepovinné: bez něj se mimo dosah hned odmítá),
  `hotbar_slots` (čte server, meze `HOTBAR_SLOT_BOUNDS` 2–20), `stagger_immune_s` (R2.1, čte `effects`), `strong_root_factor` (R2.1, nepovinné). Sekundy obsahu se převádějí na celé ms
  (`Math.round(s × 1000)`).
- Texty `skill.<id>.name|desc` a chybové klíče `error.skill_*` v `content/i18n/cs.yaml`.

## Testy

`packages/sim/src/modules/skills/skills.test.ts` (seed 42, `ManualClock` přes
`createTestSimulation`): každý důvod odmítnutí v pořadí, okamžité poškození (vzorec, právě 3
hody, minutí, kredit za zabití, `delaySwing`), GCD a cooldown na tick přesně, sesílání (dokončení
přesně po `cast_time_s`, mana až při dokončení), každé přerušení (move_to, řízení, stop, útok,
usednutí, smrt sesilatele, smrt a zmizení cíle, mimo dosah a bez many při dokončení), zásah
nepřeruší (a s `interrupt_on_damage` přeruší), obnovení auto-útoku (a žádné po zrušení výběru),
`skills.restore_cooldowns`, léčení bez cíle na sebe,
vstání ze sedu, zámek běhu, `skills.learned`, mobí `useSkill`. Pomocníci `createTestSkill`
a `testEffect` v `@ronnage/sim/testing`. `approach.test.ts` (M4.16): dojití obou druhů dovedností, stojící,
jdoucí i řízený cíl, čekání na globální přebíjení, `seq`, auto-útok, každé zrušení a každé odmítnutí. Invarianty scénáře `skills` sim-runneru (`mp_non_negative`,
`cooldown_respected`, `effects_capped`, `cast_not_moving`, `skill_approach_valid`, `mark_still`, `shield_non_negative`, `stagger_bounded`) jsou v `tools/sim-runner`.
`branch-skills.test.ts` (R3, všechny moduly): místo a podoba, každé pole větví. `deeper.test.ts` (P6, všechny moduly): každé z dvanácti pravidel, kdy se nestane, a že bez hodnosti IV nic nezbude; souboje s nimi hlídají `answers-deeper.test.ts` a `answers-deeper-strong.test.ts` v `tools/sim-runner`. `step-aside.test.ts` (R2.1, všechny moduly): uhnutí a obnovený útok. `fights.test.ts` (R2.1, všechny moduly): každý nový druh účinku, pasti, silný tvor, shoda dvou běhů. `late-skills.test.ts` (R2.2, všechny moduly): totéž pro dovednosti od 16. úrovně. `skills-balance.test.ts` v `tools/sim-runner`: souboj na 10.–20. úrovni se starými pěti dovednostmi a se všemi.

## R2.4 (souboj z obsahu, [encounters](encounters.md))

- `damage.hp_share`: rána bere podíl nejvyššího zdraví zasaženého (`resolveSkillDamage`), nemine a není kritická; tři hody se táhnou dál. Štít ji bere první.
- `useSkill(…, {led: true, near?})`: tvora vede jiný modul, dovednost nemusí být v seznamu jeho šablony; `near` je střed plochy s `at: near`. Příkaz klienta ani jedno
  neumí.
- Cíl, plošná rána, přeskok, výkřik i přátelé kolem se ptají `mayMeet`: cizí soukromý tvor je `not_found` a žádná rána ho nenajde.
