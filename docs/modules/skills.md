# Modul `skills`

Kód: `packages/sim/src/modules/skills/`. Rozhodnutí: [ADR 0031](../adr/0031-skills-effects.md),
specifikace: [M7 §6.1](../milestones/M7.md).

## Účel

Aktivní dovednosti hráčů a mobů řízené daty: ověření použití (dovednost třídy či šablony,
úroveň, smrt, běžící sesílání, cooldown dovednosti a globální cooldown, mana, cíl, dosah),
sesílání s časem a přerušením a provedení účinků dovednosti (poškození a léčení přímo, časové
účinky přes modul `effects`, provokace přes `ai`). Neřeší hodnosti dovedností ani utrácení SP,
plošné dovednosti, omráčení, přímou viditelnost ani ukládání cooldownů (odchod je smaže).
Lištu akcí (hotbar) drží server (ADR 0032), simulace o ní neví.

## Závislosti

- `dependsOn`: `['spatial', 'movement', 'presence', 'vitals', 'combat', 'effects', 'spawn',
'progression']` – `Position`, `InZone` (spatial); `stopMoving`, `stopSteering` a události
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
| `cancelCast(ctx, entity, reason)`                   | Přeruší sesílání (`skills.cast_ended {interrupted, reason}`); `false`, když entita nesesílá. Mana se nezaplatí, cooldown dovednosti nezačne, GCD doběhne.  |
| `restoreCooldowns(ctx, entity, snapshot)`           | Oprava z revize (security-1): znovu spustí přenesené cooldowny a GCD (`CooldownSnapshot`, relativní časy) od `clock.nowMs`; delší běžící cooldown zůstane. |
| `SKILLS_COMMANDS`, `SKILLS_ERRORS`                  | Typy příkazů `skills.use` a `skills.restore_cooldowns` a kódy `reason` (v pořadí kontrol).                                                                 |
| `CastEndReason`, `CastState`, `CooldownSnapshot`, … | Typy.                                                                                                                                                      |

Interní (neexportuje se): `execute.ts` (`executeSkill`, provedení účinků).

## Komponenty

| Komponenta (`defineComponent`) | Pole                                                              | Popis                                                                                                                                                                                                                 |
| ------------------------------ | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `skills.cooldowns`             | `gcdUntilMs`, `gcdTotalMs`, `bySkill: {readyAtMs, totalMs}`       | Globální cooldown a cooldowny dovedností entity. Prošlé záznamy mohou zůstat (čtenáři porovnávají s `clock.nowMs`). Neukládá se.                                                                                      |
| `skills.casting`               | `skillId`, `target`, `startedMs`, `endsMs`, `seq`, `resumeAttack` | Přítomná, dokud entita sesílá dovednost s `cast_time_s > 0`. `resumeAttack` = cíl auto-útoku, který sesílání zastavilo (po dokončení se obnoví, je-li dál platný), jinak `null`; `combat.target_cleared` ho vynuluje. |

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
   frakci → `invalid_target`; `Dead` → `target_dead`. `ally`: bez cíle nebo sesilatel = sesilatel;
   jinak nenalezen → `not_found`; jiná frakce nebo ne-hráč → `invalid_target`; `Dead` →
   `target_dead`;
7. cíl ≠ sesilatel a vzdálenost v XZ > `range_m + balance.skills.range_tolerance_m` →
   `out_of_range`. **Postava k cíli sama nedojde** (ADR 0031 §10).

Přijaté použití: sesilatel se natočí k cíli, začne globální cooldown (`gcd_s`), pak buď okamžité
provedení (`cast_time_s` 0), nebo začátek sesílání: zapamatuje se cíl auto-útoku, **nejdřív**
`stopAutoAttack(…, 'command')`, `stopMoving(…, 'halted')`, `stopSteering(…, 'superseded')`,
**potom** `Casting` a `skills.cast_started` (tato zastavení tedy sesílání nepřeruší).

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

## Události

| Událost (`SimEvents`) | Payload                                        | Kdo ji emituje                       | Kdo poslouchá (známé moduly)                                                    |
| --------------------- | ---------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------- |
| `skills.cast_started` | `{entity, skillId, target, castMs, seq}`       | `useSkill` (sesílání)                | `rest` (vstání), `loot` (tiché zrušení cesty k dropu), server (`cast`, metriky) |
| `skills.cast_ended`   | `{entity, skillId, result, reason?}`           | `skills.cast`, `cancelCast`          | server (`cast_end`, metriky)                                                    |
| `skills.used`         | `{entity, skillId, target, seq}`               | provedení (před účinky)              | `rest` (vstání), server (`cooldowns`), sim-runner                               |
| `skills.hit`          | `{src, dst, skillId, dmg, crit, miss, killed}` | účinek `damage` (před `applyDamage`) | `rest`, `locomotion`, server (`combat_events`)                                  |
| `skills.healed`       | `{src, dst, skillId, amount}`                  | účinek `heal` (po `applyHeal`)       | server (`combat_events` s `heal`)                                               |
| `skills.taunted`      | `{src, mob, skillId}`                          | účinek `taunt`                       | `ai`                                                                            |
| `skills.learned`      | `{entity, skillIds, level}`                    | `progression.leveled_up`             | server (zprávy `skills`, Deník)                                                 |

## Systémy

| Systém        | Fáze     | Pořadí | Co dělá                                                                                                                                                                                                                                                            |
| ------------- | -------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `skills.cast` | `update` | 15     | Dokončí každé sesílání s `endsMs <= now` (vzestupně podle id): cíl zmizel, zemřel nebo je v jiné zóně → `target_lost`; mimo dosah → `out_of_range`; hráč bez many → `no_mana`; jinak `skills.cast_ended {completed}`, provedení a obnovení zastaveného auto-útoku. |

Mezi `combat.update` (10) a `effects.update` (20).

## Přerušení sesílání (`subscribe`)

Jen když entita sesílá: vlastní `movement.started`, `movement.steer_intent`,
`movement.stop_requested` a `combat.auto_attack_started` → `moved`; `vitals.died` sesilatele →
`died`, cíle → `target_lost`; `entity.destroyed` cíle → `target_lost`; `vitals.damaged` sesilatele
→ `damaged` jen s `balance.skills.interrupt_on_damage` (v M7 vypnuto). Vlastní
`combat.target_cleared` (Esc, převzetí, combat-logout linger) sesílání nepřeruší, jen zahodí
`resumeAttack`, takže se po dokončení auto-útok neobnoví. Usednutí (`rest.sit`)
sesílání přeruší s `moved` (řeší `rest`). Znehybnění (`root`) sesílání nepřeruší.
`progression.leveled_up` → `skills.learned` s dovednostmi známými nyní, ale ne na předchozí
úrovni (žádné → žádná událost).

## Data a balanc

- Dovednosti `content/skills/*.yaml` (schéma `packages/content-schema/src/skills.ts`), seznamy
  `skills` tříd a mobů, `ai.pack_call` a `ai.flee` mobů (ty čte `ai`).
- `balance.skills`: `gcd_s`, `range_tolerance_m`, `miss_chance`, `magic_crit_chance`,
  `heal_variance`, `max_effects_per_entity` (čte `effects`), `mob_use_chance` (čte `ai`),
  `interrupt_on_damage`, `hotbar_slots` (čte server, meze `HOTBAR_SLOT_BOUNDS` 2–5). Sekundy obsahu se převádějí na celé ms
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
a `testEffect` v `@ronnage/sim/testing`. Invarianty scénáře `skills` sim-runneru (`mp_non_negative`,
`cooldown_respected`, `effects_capped`, `cast_not_moving`) jsou v `tools/sim-runner`.
