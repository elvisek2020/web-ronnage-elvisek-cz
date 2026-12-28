# Modul `effects`

Kód: `packages/sim/src/modules/effects/`. Rozhodnutí: [ADR 0031](../adr/0031-skills-effects.md),
specifikace: [M7 §6.2](../milestones/M7.md).

## Účel

Časové účinky na entitách: posílení a oslabení (násobky bojových vlastností, rychlosti pohybu
a regenerace), znehybnění (`root`) a poškození či léčení v čase (dot/hot). Účinky vznikají
z dovedností (`skills`), ale modul na dovednostech nezávisí, takže je později mohou dávat
i lektvary nebo aury. Složené násobky předává dál: `vitals` (bojové vlastnosti, regenerace)
a `movement` (rychlost, znehybnění). Neukládá se: odchod i smrt účinky smažou.

## Závislosti

- `dependsOn`: `['spatial', 'movement', 'presence', 'vitals']` – `stopMoving`, `stopSteering`,
  `setImmobile`, `setSpeedFactor`, `Immobile` (movement); `Health`, `isAlive`, `applyDamage`,
  `applyHeal`, `setStatModifiers`, `setRegenFactor` a událost `vitals.died` (vitals). Pořadí
  rozlišení: hned za `combat`.
- Obsah (`contentSchemas`): `balance.skills` (`max_effects_per_entity`).
- `@ronnage/shared`: `composeModifiers` (součin násobků podle vlastnosti, oříznutý na
  `MODIFIER_FACTOR_BOUNDS`).

## Veřejné rozhraní (`index.ts`)

| Export                                                                                                         | Popis                                                                                                                                           |
| -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `effectsModule`                                                                                                | Definice modulu.                                                                                                                                |
| `ActiveEffects`                                                                                                | Komponenta `effects.active` (mimo modul jen ke čtení).                                                                                          |
| `applyEffect(ctx, entity, spec)`                                                                               | Nasadí nebo obnoví účinek (pravidla níže); `false` pro mrtvé a neznámé entity, `durationMs <= 0` a dot/hot bez kladného intervalu a počtu tiků. |
| `removeEffect(ctx, entity, key, reason)`                                                                       | Odebere jeden účinek (`effects.removed`), přepočítá násobky; `false`, když ho entita nemá.                                                      |
| `clearEffects(ctx, entity, reason)`                                                                            | Odebere všechny účinky (jedna událost na účinek, jeden přepočet); vrací počet.                                                                  |
| `effectsOf(world, entity)`                                                                                     | Aktivní účinky (prázdné pole, když žádné).                                                                                                      |
| `effectFactorsOf(world, entity)`                                                                               | Složené násobky `StatFactors` všech účinků (`composeModifiers`); server z nich staví `moveFactor` a panel vlastností.                           |
| `isRooted(world, entity)`                                                                                      | `true`, dokud entitu drží znehybňující oslabení.                                                                                                |
| `effectKey(skillId, index)`                                                                                    | Identita účinku `skillId#index`.                                                                                                                |
| `EffectSpec`, `ActiveEffect`, `EffectRemoveReason`, `ActiveEffectKind`, `EFFECTS_MODULE_ID`, `EFFECTS_SECTION` | Typy a konstanty.                                                                                                                               |

## Komponenty

| Komponenta (`defineComponent`) | Pole                   | Popis                                                                                                                                                                                                                                                         |
| ------------------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `effects.active`               | `list: ActiveEffect[]` | Účinky seřazené podle `appliedAtMs`, pak `key`. Každý nese `EffectSpec` (dovednost, index, druh, zdroj, trvání, modifikátory, `root`, `perTick`, `ticks`, `intervalMs`) a `key`, `appliedAtMs`, `expiresAtMs`, `nextTickMs`, `ticksLeft`. Prázdná se odebere. |

## Pravidla

- **Jedna instance na klíč** (`skillId#index`) a nositele. Opakované nasazení stejného klíče
  (od kohokoli) účinek **obnoví**: nová čísla, `appliedAtMs = now`, `expiresAtMs = now +
durationMs`, u dot/hot `nextTickMs = now + intervalMs` a `ticksLeft = ticks`; v seznamu se tím
  stane nejnovějším. Událost `effects.applied {refreshed: true}`. Žádné stohování.
- **Rána, kterou hráč položí přes běžící ránu jiného hráče, její další tik neodloží** (`nextTickMs` = dřívější z obou): víc hráčů dá dohromady tolik
  jako jeden, nikdy méně. Tik přijde i tak nejvýš jednou za interval. Vlastní obnovení a jed tvorů počítají interval vždy znovu.
- **Rána (`dot`) hráče končí s ním:** když padne, zmizí ze všech, na které ji položil (`cleared`). Jinak by postavu, která se probudila v osadě,
  držela v boji a tvora vracela k někomu, kdo je daleko. Jed tvora jeho smrt přežije.
- **Strop** `balance.skills.max_effects_per_entity` (12): nový klíč na plném seznamu nejdřív
  odebere nejstarší účinek (`capacity`).
- **Přepočet** (jen když se množina změnila): `composeModifiers` všech modifikátorů →
  `vitals.setStatModifiers({patk, pdef, matk, mdef, atkSpeed})` (neutrální = odebrání);
  znehybnění: `isRooted` a entita ještě nemá `Immobile` → `endRoute(…, 'combat')` (M4.15: hráč se dozví, proč dlouhá cesta skončila), `stopMoving(…, 'halted')`,
  `stopSteering(…, 'immobile')`, `setImmobile(…, true, 'effects')`; už ne-znehybněná entita
  s `Immobile.by === 'effects'` → `setImmobile(false)`. **Cizí `Immobile` (smrt, `by: 'vitals'`)
  se nikdy neuvolní.** Pak `movement.setSpeedFactor(…, f.moveSpeed, 'effects')` a u entit
  s `Health` `vitals.setRegenFactor(…, f.regen, 'effects')`.
- **Skládání se zdroji ostatních modulů** (ADR 0031 §9) je násobení: rychlost = základ ×
  `effects` × `locomotion` (běh 1,8 × zpomalení 0,5 = 0,9), regenerace = `effects` × `rest`
  (sezení 3 × buff 1,5 = 4,5, oříznuto na 1–10), bojová čísla = `CombatStats` × `StatModifiers`
  (`vitals.effectiveCombatStats`).
- **Smrt** nositele (`vitals.died`) smaže všechny jeho účinky (`died`).
- Znehybněná entita: `move_to` a nový směr řízení se odmítnou s `immobile`; auto-útok běží dál
  (pronásledování čeká jako při `busy`), sesílání se nepřeruší.

## Události

| Událost (`SimEvents`) | Payload                                                        | Kdo ji emituje                        | Kdo poslouchá (známé moduly)                          |
| --------------------- | -------------------------------------------------------------- | ------------------------------------- | ----------------------------------------------------- |
| `effects.applied`     | `{entity, source, skillId, key, kind, expiresAtMs, refreshed}` | `applyEffect` (před přepočtem)        | `ai` (oslabení zapojí tvora), `rest` (vstání), server |
| `effects.removed`     | `{entity, skillId, key, kind, reason}`                         | vypršení, smrt, strop, `remove/clear` | server (`effects`)                                    |
| `effects.bearer_fell` | `{entity, source, skillId, index}`                             | smrt nositele účinku s `passes` (P6)  | `skills`                                              |
| `effects.ticked`      | `{entity, source, skillId, key, kind, amount, killed}`         | `effects.update`                      | server (`combat_events` s `periodic`)                 |

Dot: `effects.ticked` **před** `applyDamage` (zdroj = sesilatel, pokud ještě existuje, jinak
`null`), `killed` = tik srazí HP na 0. Hot: po `applyHeal`, jen když se něco obnovilo.

## Systémy

| Systém           | Fáze     | Pořadí | Co dělá                                                                                                                                                                                                        |
| ---------------- | -------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `effects.update` | `update` | 20     | Pro entity s účinky (vzestupně): splatné tiky dot/hot v pořadí seznamu (první tik jeden interval po nasazení), pak odebrání prošlých (`expiresAtMs <= now` nebo dot/hot bez tiků, `expired`) a jeden přepočet. |

Za `combat.update` (10) a `skills.cast` (15). Poslední tik dot/hot připadá přesně na
`expiresAtMs` a proběhne před odebráním. Profilovací sekce `effects.update`.

## Testy

`packages/sim/src/modules/effects/effects.test.ts`: buff mění `effectiveCombatStats` a vyprší
přesně po `duration_s`; buffy a oslabení mění auto-útok i interval úderů; obnovení drží jednu
instanci; strop vyhodí nejstarší; dot (počet, časy, kredit za zabití, smrt smaže zbytek) a hot;
znehybnění zastaví cestu i řízení, `move_to` a řízení odmítne s `immobile`, uvolní se při
vypršení, znehybněný útočník útok drží; smrt neuvolní `Immobile` od `vitals` a smaže účinky;
zpomalení × běh (přečasovaná cesta 5 × 1,4 × 0,5 m/s) a buff regenerace × sezení (přesné HP za
tick).

## R2.1: ochromení, uvolnění, odolnost

- **Ochromení** (`EffectSpec.stagger`, `isStaggered`): oslabení, které vezme celou postavu. `Immobile` dá `effects`, rány zdrží `skills` časovačem úderu (`delaySwing`), dovednosti
  odmítne `useSkill` (`staggered`), rozhodnutí i leknutí odloží `ai`. Po jeho konci nikdo tutéž entitu neochromí znovu `balance.skills.stagger_immune_s` (8 s, komponenta
  `effects.stagger_guard`): `applyEffect` vrátí `false`, přerušit její sesílání jde pořád.
- **Uvolnění** `cleanse(ctx, entity, what)`: z oslabení sundá jen `root` nebo zpomalení (`move_speed` pod 1), ostatní část oslabení běží dál; z čeho nic nezbude, to zmizí (`cleared`).
  Ochromení ani jed se netýká.
- **Odolnost** (`EffectSpec.immune`): dokud takové posílení běží, nová oslabení o totéž přijdou, a celé znehybnění `applyEffect` odmítne (`false`).
- Co je zpomalení a co z oslabení zbyde, říká jediné místo, `holds.ts`.

**R3:** `EffectSpec.sure` = ochromení, které přijde i v době odpočinku (strážce si klekne za přerušené sesílání, i když ho právě ochromila Opora); nikdo jiný ho nemá. `EffectSpec.tells` (rána
s `on_end`) = `effects.bearer_down {entity, source, skillId, index, how died|staggered}`, když nositel padne nebo ho někdo ochromí, jednou za každé nasazení a před `effects.removed`.
Co se pak stane, ví [`skills`](skills.md).

**D2:** `EffectSpec.untold` = o tomhle účinku nemluví žádná zpráva `effects` (`skill-messages.ts`); kdo ho dal, řekne to sám tomu, koho se týká. Má ho jen kamínek [společníka](companions.md): na tvora se smí dívat i jiný hráč a ten se o společníkovi nesmí dozvědět.
`EffectSpec.halts` = zastavení, které **není ochromení**: tvor stojí, nebije a nezačne dovednost, ale `isStaggered` je `false` (neotevře `only_if.or_staggered`), `tells` mlčí a `StaggerGuard` se nezapíše, takže skutečné ochromení může přijít hned. Kdo se ptá, jestli někdo
vůbec může jednat (`ai`, `useSkill`, kamínek), ptá se `isStopped`; kdo se ptá, jestli ochromení něco otevírá, `isStaggered`.

**R2.2:** posílení i hojení s `area` nasadí `skills` každému zvlášť (`applyEffect` na postavu); klíč `dovednost#pořadí` zůstává, takže dva stejné sliby od dvou lidí se obnoví, nesčítají.

**P6** (nasazuje je jen `skills/deeper.ts` tomu, kdo má pravidlo): `EffectSpec.passes` = `effects.bearer_fell {entity, source, skillId, index}`, když nositel **zemře**; na rozdíl od `tells` ho ochromení nespotřebuje. `swallows {by, untilMs}` = posílení, které vezme první zásah auto-útokem: kdo to slíbil a do kdy. Totéž posílení od někoho, kdo nic neslibuje, slib nechá, jaký byl;
`spendSwallow(world, entity, key)` tu vlastnost sundá a zbytek posílení nechá. `swift` = další sesílání dopadne hned. `renewEffect(ctx, entity, key, untilMs)` prodlouží běžící posílení nebo oslabení (nikdy nezkrátí): `appliedAtMs` zůstane, takže se dá počítat od stisku,
a přijde `effects.applied {refreshed: true}`.

Testy: `skills/fights.test.ts`, `skills/late-skills.test.ts`, `skills/deeper.test.ts`.
