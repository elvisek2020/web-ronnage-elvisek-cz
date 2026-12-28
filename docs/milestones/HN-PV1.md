# HN and PV1: „Nikdo“ and „Naslouchač“, two trials that sleep

Two fights the owner tries before their places exist: the suit of armour of the castle Strážov (HN) and the stone stag of Podvěží (PV1). Each has **one new sentence**: „Proběhni pod lustrem a zatáhni.“ and „Ruce pryč.“ Both stand on the top of Hláska,
sleep (`asleep: true`) and are there for staff alone; for everybody else nothing changes, not by one line of a trace. Decision: [ADR 0103](../adr/0103-a-skin-that-opens.md).
Designs, local and never committed: `_docs/design-2026-12-28/hrad/design.md` §8 („castle §n“) and `_docs/design-2026-12-28/podvezi/design.md` §6 („stag §n“). **Where this file and a design differ, this file counts** (§2); between the two designs the castle's wins about the shared engine.

**The gate is the owner:** five fights each on the iPad. Does he lead Nikdo under the lamp in the fourth without the words? Does he take his hands off by himself, and does it please him? If not, the rule goes and the place stays.

Protocol **11**, content format **13**, settings **8** stay, only optional fields, no migration, no map. `app.ts` and `ZoneRoom.ts` are not opened.

## 1. State

| Step | Lane         | What                                                                                       | State         |
| ---- | ------------ | ------------------------------------------------------------------------------------------ | ------------- |
| T.0  | one hand     | the verbs in the simulation, wire, checks, fixture, private test, traces, tick, this file  | **done**, §8  |
| T.1  | **NOBODY**   | the fight of Nikdo as content, its hands and bands                                         | **done**, §9  |
| T.2  | **LISTENER** | the fight of the stag as content, its hands and bands, fairness of the silence under delay | **done**, §10 |
| T.3  | **PICTURE**  | everything the client draws, says and sounds for both                                      | **done**, §11 |
| T.4  | one hand     | an attack on both fights and a judge at both screens, what they found repaired, documents  | **done**, §12 |

## 2. Decided here, and where it differs from the designs

| Decided                                                                                                                                                                    | Reason                                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Six **verbs**, not two fights: `skin`, `drops`, `special.hush`, `special.from`, `draughts`, `level: caller`. Any encounter may use any of them                             | Výheň wants some of them, too; the fixture `testTrial` has all in one fight                                                                                                                               |
| What hurts is always a **skill**: the wave of a hush (`hush.wave`), the fall of a lamp (`drops.skill`), the halberds                                                       | name, look, sound, the number over the head and the words of a death hang on a skill id. Both blows are instant, without `ground`, one `hp_share`; nobody casts them (`content:check`)                    |
| A rope is pulled with **`quest_use {objectId}`**, answered by `quest_use_state` and `quest_rejected`                                                                       | fires, lamps and the find of the ebb do the same; no new message, the bar of the channel, the key and the tap exist. In a fight only a rope is allowed                                                    |
| Everything else comes in **`encounter_state`**: optional fields and `news`                                                                                                 | one message for the owner of the fight, told again after every `self`                                                                                                                                     |
| A plain blow does not break a pull, a step does, a **mark that hits** does                                                                                                 | castle §8; the ordinary channel ends with every blow                                                                                                                                                      |
| After a pull, or when the rope slipped, **the attack goes on by itself** while the creature is still selected, but nobody walks by himself into a mark that still fills up | the walk to the rope had ended it; the lab pressed „attack“ at once. One tap less on the iPad                                                                                                             |
| A lamp that hits **breaks his cast**, its mark is gone                                                                                                                     | he kneels. In the lab the cast ran on and struck from his knees                                                                                                                                           |
| Marks out of the walls count as marks: whoever they hit loses the rope and an open skin that shuts                                                                         | „a mark that hits you“ has no exception. The lab did not count them                                                                                                                                       |
| They have no cast: he walks and strikes on, but begins no other mark until they have struck; whoever stands in two is struck once                                          | as in the lab                                                                                                                                                                                             |
| `loud` is told **at once**, the wave comes at the end of the silence                                                                                                       | he may see it in the moment he did it; the length stays that of the measurement                                                                                                                           |
| Whoever is loud already may walk on; attacks rest to the end all the same                                                                                                  | nothing more to lose, and nobody should think that an attack is free then                                                                                                                                 |
| A walk to loot or to a person is stopped every step and never counts                                                                                                       | the server walks there, he does not                                                                                                                                                                       |
| Pressing a skill out of range **is** noise, one pressed before the silence waits and comes after it                                                                        | „a new skill“ is what the hand does, not when it lands                                                                                                                                                    |
| `forgive_s` is at least 0.1                                                                                                                                                | the first step of the server in which it listens has to sweep the walks of before                                                                                                                         |
| **Every** draught counts, mana too; one drunk before the fight does not                                                                                                    | they share one cooldown and one word. A mage gains more from mana than from healing (§10), so the bands are asked of her with tonics, too                                                                 |
| **Whoever fights with counted draughts fights alone:** heals, shields and buffs of others do not reach him. The six fights of the game stay as they are                    | a mage who only healed won both trials for hands that left no mark or never touched a rope (§12)                                                                                                          |
| `level: caller` needs a row for each level up to the highest of the game, without a gap; the template is one of the rows; below the first row the start is `too_low`       | stag §15: between two measured levels a warden fell to 54 %. A tool that reads the template must see a creature that is there. Raising the cap of the game asks for new rows                              |
| `closes on a mark` is a switch of the skin (`shuts_on_mark`)                                                                                                               | the stag has it, Nikdo has not                                                                                                                                                                            |
| Fights on the same ground **do** both lie in the content                                                                                                                   | a character has one fight at a time and nobody sees another's. What belongs to a fight (ropes, poles, lamps, hairs) is drawn only while it runs, and while one runs no other place to begin is shown (§5) |
| `ENCOUNTER_LIMITS.maxRunning` 16, `maxEncounters` 16, `PICK_IDS.encounter` −980 … −995. The six fights of the game **keep `max_running: 8`**                               | what a player may meet does not change here. Free for the ropes −947 … −954, for more arches of the castle −955 … −979                                                                                    |
| Not built: wool, contracts, `free_after`, helpers, the arena of the armoury                                                                                                | trials                                                                                                                                                                                                    |

## 3. Content

All optional. `packages/content-schema/src/encounters.ts`, checks in `tools/content-build/src/encounters.ts`.

```yaml
draughts: 3
level: caller
levels: # one row a level, everything else is the template's
  - { level: 16, hp: 2369, patk: 31, pdef: 58, mdef: 28 }
skin: { takes: 0.08, opened: { s: 10, takes: 1, kneel_s: 3, shuts_on_mark: true } }
drops:
  model: chandelier
  skill: skill.nobody_lamp # instant, no ground, one hp_share of HIS health
  r: 3
  use_radius_m: 1
  pull_s: 0.8
  fall_s: 0.6
  again_s: 30
  slips_s: 8
  places: [{ id: nobody_west, at: { x: 738.5, z: 599.5 }, rope: { x: 738.5, z: 603.7 } }]
phases:
  - special: # one of the two
      first_s: 6
      every_s: 20
      hush: { fade_s: 2, listen_s: 2.5, forgive_s: 0.3, rest_s: 2, wave: skill.stag_wave } # rest_s: after the wave no move for so long
  - special:
      first_s: 3
      every_s: 21
      skill: skill.nobody_halberds # a mark with at: self; cast_time_s is its warning
      from: [{ at: { x: 732, z: 589.5 }, face: { x: 746, z: 589.5 } }]
```

- A skin needs a hush or drops and the other way round; without drops every phase needs a hush. `every_s` is longer than the hush. In a fight with a hush no skill leaves burning ground.
- The ids of ropes are snake_case, at most 32 characters, unlike every object of a quest, lamp and other rope. The model of what begins the fight: `armour_stand`, `stone_stag`.
- `EncounterGuide` got `draughts`, `skin {opensMs, kneelsMs, shutsOnMark}`, `drops {model, r, useRadiusM, pullMs, places[{id, x, z, rope}]}`, `hush {fadeMs, listenMs, forgiveMs}`.

**Complete files with the numbers of both designs, green against the real map,** stand in `tools/content-build/src/trials.test.ts` (`NOBODY`, `LISTENER`, rows computed from the formulas): copy them, drop `test_`, give them texts. The numbers that count stand in `content/encounters`.

**Ids, final:** `encounter.nobody`, `mob.nobody`, `skill.nobody_{sweep,thrust,stamp,halberds,lamp}`, ropes `nobody_{west,middle,east}`; `encounter.listener`, `mob.listener`, `skill.stag_{stomp,antlers,echo,wave}`. „Nikdo“ always with a capital N.

**Places:** Nikdo in 24 × 14 m from (734, 590.5), arena (746, 597.5) with 14 m, his stand at (742.2, 598.1), between the rings. The stag at (757, 600), arena (746, 604) with 17 m. The bowl of the fire is at (746, 603), the old lamp at (733.5, 600.5): the reach of what begins a fight meets neither.
**On the open top there is no wall behind the halberds:** they are drawn 8 m wide, 4 m into the hall and 4 m out of it (§9).

## 4. Wire (additive, no new message)

`encounter_state` (`packages/protocol/src/encounters.ts`), times from the sending, each message says everything anew:

| Field          | When                         | Means                                                                                                 |
| -------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------- |
| `draughtsLeft` | the fight counts them        | the next one at 0 is `inventory_rejected draughts_spent`                                              |
| `openMs`       | it has a skin                | every blow counts for so long, 0 = shut. The end by time is not told                                  |
| `hush`         | only during one              | `{fadeMs, endMs, loud?}`: until it listens, until it is over, what was loud (`stick`, `tap`, `skill`) |
| `drops`        | it has ropes, in their order | `{readyMs, fallMs?}`: until it can be pulled, and while it falls until it is down                     |
| `slippedMs`    | it has ropes                 | no rope for so long                                                                                   |
| `news`         | something has just happened  | see below; the start, a phase, the end and a state after `self` have none                             |

`news`: `fades` → (`loud`) → `quiet` (kneels, open) or `wave` (the blow follows); `pulled` → `hit` (kneels, open) or `missed`; `slipped`, `shut` (both with the same mark possible, two messages); `drank`.

- Refusals: `skill_rejected invalid_target` with `error.target_fights_alone` for whoever would help; `encounter_rejected too_low`; `quest_rejected` `slipped`, `still_down`, `not_needed` (no such rope in his fight, still rising), `too_far`, `busy` (casting, pulling); `inventory_rejected draughts_spent`. Texts `content/i18n/cs.trials.yaml`.
- Marks out of the walls are ordinary `ground_mark`s with their `skillId`, no `casting` of the creature. A lamp and a wave come in `combat_events` with their skill; `src` of a lamp is the character.
- A connection lost ends a silence (`hush` is gone, nothing follows) and the marks of the walls; ropes, the falling lamp, the open skin wait.

## 5. For the client: what the server promises

- **The silence:** it stops every walk of an earlier click by itself (`movement` tells it like every other halt) and holds every attack, and lets go of nothing the player holds: a **stick or a key is let go by the client one measured round trip before `fadeMs` is over** (`FIGHTS` knows it),
  a new tap on the ground in the silence is sent like ever: it is the noise he makes. Show the silence so long before its beginning and so long after its end. A tap on the stag, „Útok“ and a draught are no noise.
- **A rope:** walk with an ordinary `move_to` (`SpotVisit`), then `quest_use {objectId, seq}` with a number of its own. **Do not send `stop` before it**, the server halts him; the path of the attack that goes on carries that `seq`, so it holds after a takeover and after a refused click, too.
  `F` takes the rope one stands at also in a fight (as with a fire of an event), only while `readyMs` and `slippedMs` are 0.
- The bar of the pull is that of every `quest_use_state` (`QUEST_CASTING.name(id, …)`).
- While an own fight runs no other place that begins one may be shown or taken (`calls` does that today). Ropes, poles and lamps exist only between the first `encounter_state` and its end.
- Whoever comes back hears the whole state without `news`: draw it without a sound.

## 6. Lanes

**The engine is frozen:** `packages/**`, `apps/server/src/**`, `tools/content-build/src/{encounters,skills}.ts`, `tools/sim-runner/src/{guardian,encounter-invariants,invariants,dodge}.ts`. Whoever finds a fault there repairs it in a commit of its own with a test and tells the other two. `content/balance.yaml`, `content/maps`, zones, `render/town` and all of Sedlo: nobody here
(the castle builds beside us).

| Lane         | Owns                                                                                                                                                                                                                                                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **NOBODY**   | `content/{encounters,mobs}/nobody.yaml`, `content/skills/nobody_*.yaml`, `content/i18n/cs.nobody.yaml`, `tools/sim-runner/src/nobody.ts`, `nobody.test.ts`, the halberds in `marks-fair.test.ts`; §9 of this file, one paragraph in `encounters.md`                                                                                                    |
| **LISTENER** | `content/{encounters,mobs}/listener.yaml`, `content/skills/stag_*.yaml`, `content/i18n/cs.listener.yaml`, `tools/sim-runner/src/listener.ts`, `listener.test.ts` (bands and the silence with 300 ms of delay); §10 of this file, one paragraph in `encounters.md`                                                                                      |
| **PICTURE**  | `apps/client/**`, `content/visuals/effects.yaml`, `content/audio.yaml`, `content/i18n/cs.trials-ui.yaml` with `tools/content-build/src/trials-ui-i18n-keys.ts` and its line in `i18n.ts`, a new model in the list of creatures (`appearance.model`) when it needs one (say so), `docs/modules/{client-encounters,client-effects,client-touch}.md`; §11 |

- NOBODY and LISTENER **commit their content with texts first**, numbers later: rows of `effects.yaml` and `audio.yaml` name its skills, and a skill without a row fails a test. Until PICTURE has them, that test is red: say so, do not touch the file. `PEOPLE_WITHOUT_ART` and the voices: PICTURE.
- Texts of the content: names of the fight, its phases, the creature and the skills, shouts. Texts of the rules on the screen („Ruce pryč.“, „Do prázdného plechu se buší dlouho.“, „Slyší tě.“, what a place answers `error.encounter_*.<model>`): PICTURE, words of the designs.

## 7. Gates

- **Both:** 100 fights a cell, every level that has a row, both classes, three draughts. Change numbers, never bands. Hands: `guardianFight` with `hands: {first, then}` (`Hand` gets the simulation once a step and says `walks`, `rests` or false) and `draught`; gear `boughtSet` or `tierSet`.
- **Nikdo** (castle §14.8): plays 80 % → at least 75 % won; 65 % → 25 to 90 %; 40 % → at most 25 %; 60 to 200 s; never a rope → 0 %; dodges nothing → at most 25 %; straight to the rope without a look at the ring → at least 55 %. The length is that of whoever plays, not of the clumsy hand: she pays with time, that is what the ring is for. A mage is asked twice, with healing and with tonics of mana. Halberds fair from the corners.
- **The stag** (stag §11): reads 80 % → at least 80 %; 65 % → at most 90 %; 40 % → at most 20 %; 60 to 200 s; never quiet → at most 20 %; quiet but leaves no mark → at most 25 %; quiet half the time, marks 80 % → at least 30 %; twenty draughts in the bag change none of it.
  With 300 ms of delay nobody is loud who let go before the fade ended; a tapped walk and the attack never count; no mark lies while he listens (`encounter_rules`).
- **PICTURE:** the silence is seen without sound, on `low` too, and under both thumbs; no word under the bar; ropes, rings and halberds told apart by shape. Traces of the client: a new scene, all others unchanged. After a fight staff can read what broke each silence.

## 8. What was built and measured in T.0

**Simulation:** `encounters/{skin,hush,drops}.ts`, new fields of `encounters.run`, event `encounters.told {entity, mob, encounterId, news}`; `strikeFrom` and `applySkill` (`skills`), `GroundMark.loose`, `hasLooseMarks`, `cancelLooseMarks` (`marks`), `registerAttackHold`, and `registerApproachHold` is a list now (`combat`),
`registerUseGate` (`inventory`), `spawnMobAt … own`, `Mob.level`, `mobLevelOf` (`spawn`). Module: [encounters.md](../modules/encounters.md).

**From inside the engine**, ten fights a cell only (a smoke, not the gate), won / length; in brackets what the designs measured from outside:

| Fight, class, level | reads 80 %              | reads 40 % | never the rope / never quiet | leaves no mark |
| ------------------- | ----------------------- | ---------- | ---------------------------- | -------------- |
| Nikdo, warden 16    | 100 %, 98 s (90, 99)    | 0 (0)      | 0 (0)                        | 0 (0)          |
| Nikdo, mage 16      | 90 %, 181 s (90, 125)   | 0 (0)      | 0 (0)                        | 0 (0)          |
| Nikdo, warden 20    | 90 %, 88 s (95, 98)     | 0 (0)      | 0 (0)                        | 0 (0)          |
| Nikdo, mage 20      | 100 %, 146 s (93, 125)  | 0 (10)     | 0 (0)                        | 0 (20)         |
| stag, warden 8      | 100 %, 78 s (88, 78)    | 0 (8)      | 0 (0)                        | 0 (0)          |
| stag, mage 14       | 100 %, 135 s (100, 136) | 0          | 0                            | 0              |
| stag, mage 23       | 100 %, 136 s (100, 148) | 10 (25)    | 0 (0)                        | 20 (13)        |

Nikdo's mage needs longer than in the lab, near the upper edge of the band.

**The tick** of the real zone with all creatures and 24 characters on the top of Hláska, on the owner's Mac, simulation alone, milliseconds, range of three runs:

|                              | mean        | p99         |
| ---------------------------- | ----------- | ----------- |
| nobody fights                | 0.29 – 0.31 | 0.48 – 0.83 |
| 8 private fights             | 0.36 – 0.42 | 0.75 – 1.05 |
| 16 private fights (guardian) | 0.41 – 0.48 | 0.96 – 1.39 |
| 16: eight of each trial      | 0.38 – 0.42 | 0.79 – 1.03 |
| 16 dreams                    | 0.45 – 0.54 | 1.62 – 2.21 |

The same script on the code before this milestone gives the same numbers for 0 and 8 fights. Messages of the room are not in it.

**Nothing else changed:** the digests of `combat`, `skills`, `quests`, `invasion`, `loot`, `chest`, `shop` and every event of forty real private fights (guardian, stone, landlord, dream, shadow) are equal to those of the code before.

**Checked:** the whole `pnpm test` (12,481 tests, 328 of them wait for PostgreSQL), typecheck, ESLint, boundaries, `content:check`, both builds. All traces of server and client are unchanged, two scenes are new (`server-trial`, `server-trial-away`). One golden list moved: the ids of private fights (`pick-ids.txt`), because
there are sixteen now.

**Did not run:** a browser, an iPad, a hand, the bands, anything against PostgreSQL.

## 9. Nikdo: what was built and measured (T.1)

**Content:** `encounter.nobody` „Kdo tu velí“, phases „Na stráži“, „Zbraň ven!“, „Bez hlavy“, asleep. The creature is „Zbroj jménem Nikdo“, a person of 1.8 in the plates of `highland` with a spear in the content (there is no halberd among the weapons, the client draws one, §11), four shouts without a recording, `defeat: fade`.
**Hands:** `nobodyFights` in `tools/sim-runner/src/nobody.ts`: he runs under the lamp, a step past it and to the rope, and pulls when Nikdo stands in the ring; the clumsy one goes straight to the rope and pulls when he is near. At the rope he waits and strikes from there, he does not run away.
He never walks back into a mark he has understood, and a mage plays it a second time with tonics of mana (`manaHand`). Without these two things the mage needed 146 to 181 s in the smoke, and whoever left every mark was hit all the same: that was the hands, not the fight.

A hundred fights a cell, best gear of the shops, three grand draughts or tonics. Won **warden / mage who only heals / mage who drinks mana**, and mean length:

| Level | plays 80 %                         | 65 %           | 40 %         | clumsy hand                       | never a rope | leaves no mark |
| ----: | ---------------------------------- | -------------- | ------------ | --------------------------------- | ------------ | -------------- |
|    16 | 95 / 95 / 100 %, 86 / 160 / 152 s  | 54 / 44 / 86 % | 0 / 0 / 9 %  | 90 / 66 / 93 %, 95 / 223 / 211 s  | 0 / 0 / 0 %  | 0 / 0 / 0 %    |
|    17 | 97 / 96 / 98 %, 85 / 156 / 150 s   | 54 / 44 / 85 % | 0 / 0 / 14 % | 87 / 60 / 92 %, 96 / 229 / 214 s  | 0 / 0 / 0 %  | 0 / 0 / 0 %    |
|    18 | 98 / 99 / 99 %, 86 / 158 / 152 s   | 49 / 52 / 86 % | 2 / 1 / 14 % | 94 / 64 / 90 %, 94 / 234 / 217 s  | 0 / 0 / 0 %  | 0 / 0 / 0 %    |
|    19 | 94 / 96 / 99 %, 87 / 159 / 154 s   | 47 / 56 / 81 % | 2 / 0 / 16 % | 85 / 66 / 96 %, 96 / 241 / 216 s  | 0 / 0 / 0 %  | 0 / 0 / 0 %    |
|    20 | 100 / 99 / 99 %, 77 / 158 / 158 s  | 54 / 53 / 84 % | 4 / 3 / 16 % | 100 / 70 / 88 %, 80 / 224 / 215 s | 0 / 0 / 0 %  | 0 / 0 / 0 %    |
|    21 | 100 / 98 / 99 %, 75 / 157 / 154 s  | 55 / 64 / 87 % | 5 / 2 / 15 % | 98 / 80 / 93 %, 79 / 228 / 216 s  | 0 / 0 / 0 %  | 0 / 0 / 0 %    |
|    22 | 98 / 100 / 100 %, 77 / 159 / 155 s | 54 / 62 / 87 % | 3 / 3 / 14 % | 96 / 72 / 90 %, 80 / 235 / 230 s  | 0 / 0 / 0 %  | 0 / 0 / 0 %    |
|    23 | 99 / 99 / 100 %, 76 / 156 / 154 s  | 52 / 66 / 87 % | 4 / 1 / 10 % | 98 / 76 / 91 %, 78 / 234 / 225 s  | 0 / 0 / 0 %  | 0 / 0 / 0 %    |

- **Every cell is inside its band** (§7), all 144 of them, and with every button of „Zůstaň“ and tonics a mage of 20 and 23 who leaves no mark wins none of a hundred.
- **Changed against the design** after the attack (§12), because three tonics gave a mage who leaves 40 % up to 62 % of the fights: the shut tin lets 8 % through, not 20, so what she gets through without a lamp hardly counts; a mark every 6.5 / 6.5 / 5.7 s, not 7.5 / 7.5 / 6.5; the rope slips for 8 s, not 6;
  about a fifth less health and an eighth less attack in return, magic defence for each level by itself.
- **The ring** is 3 m, not 3.3, and the same lamp hangs again after 30 s, not 20. With 2.4 m, as the judge wished, whoever leads him wins as before, but a mage who runs straight to the rope falls to 17 to 70 %, below her band of 55. With 3 m she still misses about every second time and pays with 60 to 80 s.
  A warden comes through the ring with him at his heels and loses 2 to 11 s: his victory does not show that he understood.
- Nine draughts in the bag give the very same fights as three.
- Who leaves every mark is never hit, sees all three phases and needs more than one lamp.
- **The suite** stops a cell as soon as its band is out of doubt, mostly after twenty fights (five minutes on a busy Mac, all hundred of each took half an hour on two cores). After a change of a number set `FIRST_LOOK` to `FIGHTS` in `nobody.test.ts` once and write the table anew.

**Halberds** (`marks-fair.test.ts`): stripes are 8 m wide, not 10 as in the seed: 4 m into the hall and 4 m behind the wall. So they are never left out, wherever in the arena one stands, and from the four corners, the ropes and everywhere else in the hall nobody is hit with a click or a key up to 200 ms of round trip and 600 ms of reaction; with 300 ms at most one in ten.
On the open top whoever stands far behind the wall and flees outward with a key may leave the arena, which ends the fight and costs nothing. In the armoury there is a wall.

**Did not run:** a hand, a browser, doors of the real armoury, buckles.

## 10. The stag: what was built and measured (T.2)

**Content:** `encounter.listener` and `mob.listener` „Naslouchač“, phases „Poslouchá“, „Opakuje“, „Odpovídá“, blows „Dupnutí“, „Paroží“, „Ozvěna“ and what comes back after a noise, „Rámus zpátky“; asleep. A stag of 2.2 in grey, he says nothing. Texts `cs.listener.yaml`.
**Hands:** `listenerFights` in `tools/sim-runner/src/listener.ts`: he keeps a silence or takes one step in it for certain, because whoever just stands there and strikes would be quiet without knowing it; `lateHand` holds a stick, taps or presses until the silence has begun on his screen.

A hundred fights a cell, gear of the shops, from 20 on the set of the keeper, three draughts of any kind. Won **warden / mage who only heals / mage who drinks mana**, and mean length:

| Level | reads 80 %                        | 65 %           | 40 %         | never quiet | leaves no mark | quiet half the time |
| ----: | --------------------------------- | -------------- | ------------ | ----------- | -------------- | ------------------- |
|     8 | 87 / 93 / 96 %, 76 / 148 / 121 s  | 44 / 33 / 60 % | 2 / 0 / 5 %  | 0 / 0 / 0 % | 0 / 0 / 2 %    | 45 / 37 / 58 %      |
|     9 | 84 / 93 / 97 %, 73 / 154 / 128 s  | 45 / 32 / 61 % | 3 / 0 / 5 %  | 0 / 0 / 0 % | 0 / 0 / 0 %    | 44 / 36 / 53 %      |
|    10 | 88 / 98 / 99 %, 69 / 147 / 131 s  | 49 / 47 / 61 % | 3 / 3 / 5 %  | 0 / 0 / 0 % | 0 / 0 / 3 %    | 51 / 53 / 58 %      |
|    11 | 88 / 99 / 95 %, 67 / 145 / 131 s  | 50 / 49 / 60 % | 6 / 2 / 5 %  | 0 / 0 / 0 % | 0 / 0 / 3 %    | 52 / 56 / 54 %      |
|    12 | 87 / 100 / 97 %, 67 / 147 / 136 s | 48 / 50 / 64 % | 8 / 3 / 8 %  | 0 / 0 / 0 % | 0 / 0 / 1 %    | 50 / 61 / 54 %      |
|    13 | 83 / 99 / 100 %, 68 / 154 / 139 s | 43 / 52 / 60 % | 5 / 1 / 4 %  | 0 / 0 / 0 % | 0 / 0 / 0 %    | 46 / 51 / 49 %      |
|    14 | 91 / 95 / 99 %, 79 / 178 / 170 s  | 52 / 33 / 76 % | 7 / 0 / 10 % | 0 / 0 / 0 % | 0 / 0 / 3 %    | 56 / 41 / 63 %      |
|    15 | 89 / 93 / 99 %, 77 / 178 / 168 s  | 51 / 31 / 78 % | 5 / 2 / 12 % | 0 / 0 / 0 % | 0 / 0 / 17 %   | 52 / 40 / 69 %      |
|    16 | 90 / 97 / 98 %, 78 / 181 / 170 s  | 51 / 31 / 76 % | 6 / 1 / 9 %  | 0 / 0 / 0 % | 0 / 0 / 1 %    | 54 / 40 / 75 %      |
|    17 | 87 / 96 / 98 %, 78 / 182 / 171 s  | 51 / 41 / 75 % | 3 / 1 / 10 % | 0 / 0 / 0 % | 0 / 0 / 0 %    | 54 / 38 / 70 %      |
|    18 | 87 / 93 / 99 %, 75 / 182 / 174 s  | 45 / 42 / 83 % | 8 / 0 / 8 %  | 0 / 0 / 0 % | 0 / 0 / 1 %    | 50 / 37 / 68 %      |
|    19 | 86 / 92 / 100 %, 73 / 179 / 173 s | 46 / 45 / 77 % | 7 / 0 / 8 %  | 0 / 0 / 0 % | 0 / 0 / 3 %    | 50 / 46 / 73 %      |
|    20 | 89 / 97 / 98 %, 67 / 186 / 174 s  | 47 / 45 / 88 % | 4 / 0 / 7 %  | 0 / 0 / 0 % | 0 / 0 / 8 %    | 51 / 45 / 71 %      |
|    21 | 92 / 96 / 100 %, 68 / 184 / 174 s | 45 / 47 / 86 % | 6 / 0 / 11 % | 0 / 0 / 0 % | 0 / 0 / 9 %    | 51 / 53 / 71 %      |
|    22 | 91 / 97 / 100 %, 66 / 184 / 173 s | 48 / 51 / 80 % | 5 / 0 / 10 % | 0 / 0 / 0 % | 0 / 0 / 4 %    | 52 / 50 / 73 %      |
|    23 | 91 / 97 / 100 %, 67 / 185 / 171 s | 49 / 47 / 81 % | 5 / 0 / 8 %  | 0 / 0 / 0 % | 0 / 0 / 5 %    | 51 / 50 / 76 %      |

- **Every cell is inside its band** (§7), all 288 of them.
- **Mana is the best draught of a mage, not a loss.** The question of §2 has the opposite answer: with nearly the design's numbers and three tonics (60 fights a cell) whoever left **no mark at all** won 90 to 100 % and whoever read 40 % up to 87 %, because she heals and shields herself with them. So the bands are asked of both mages.
- **Changed against the design,** all numbers of the content: the shut skin lets 6 % through, not 45, the cracked one 125 %, not 115 (so the two skills count for more than the time); he kneels 2.2 s, not 3: **that is the only time in which somebody who leaves no mark gets at him**; marks take 37 %, not 33; a move comes every
  7 / 6.5 / 5.5 s, not 8 / 8 / 7, and none for 2 s after a wave; less health, armour and attack, and more magic defence, because the fight has to outlast her mana. Silence, wave, crack of 12 s and three draughts are the design's.
  The price: a mage fights more than twice as long as a warden, about three minutes from level 14 on (200 s are allowed).
- **The silence is fair:** with 0, 100, 200 and 300 ms of round trip nobody is loud whose stick, taps or skill end when it begins on his screen, without any help of the client; 300 ms later he is, and `loud` names the right one of the three. A walk of an earlier tap and the attack never counted in any fight.
  No mark ever lay while he listened (`encounter_rules`, asked in every step of every fight).
- Twenty draughts in the bag give the very same fights as three. Who leaves every mark and keeps every silence is never hit and sees all three phases.
- **What broke each silence** comes to the client as `hush.loud` with the news `loud`; staff reads it in the diary after the fight (§11).
- **An answer of R3** no longer makes a hole: a mage with all three buttons of „Zůstaň“ and tonics who leaves no mark won 83 % at 23 before, now 17 / 23 / 11 % at 14 / 20 / 23, and the suite asks it.
- **The suite** asks 80 % at every level, the other hands at 8, 13, 14 and 20, and stops as soon as a band is out of doubt: five minutes alone on the Mac. After a change of a number set `WHOLE_GATE` in `listener.test.ts` once and write the table anew.

**Did not run:** a hand. A script is perfectly quiet or perfectly loud, nobody is. If it is too strict, first `listen_s` 2.5 → 2 and `forgive_s` 0.3 → 0.5, then the bands again. Buckles, wool, a fight of three.

## 11. The picture: what was built and looked at (T.3)

Modules: [client-encounters.md](../modules/client-encounters.md) „Zkoušky“, [client-effects.md](../modules/client-effects.md), [client-touch.md](../modules/client-touch.md) „Páčka“, [client-photo-mode.md](../modules/client-photo-mode.md) `trial=`.

A feature of its own, `features/trials`, follows the store of the private fights (`OwnEncounter.rules`, `ENCOUNTERS.happened`); the fight, its banner and its end stay with `encounters` (kinds `armour`, `stag`). `app.ts` is not opened. New files: `encounters/trial-mobs.ts`, `input/hands-off.ts`,
`ui/trials/{silence,banner}.ts`, `render/trials/*`, `render/figures/{tin-suit,stone-stag,skin-state}.ts`. No new model, picture or recording. Beside the files of §6: `content/visuals/characters.yaml` (which clip Nikdo strikes with).

| Decided here                                                                                               | Reason                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The frame of the silence lies **over** the HUD, slabs of stone with one pale line inside                   | what lies under it is not wanted now; its upper half is never under a thumb. A line that runs out says how long he still listens                                                                         |
| Whoever is loud sees the line **break into pieces** at once                                                | shape, not only colour; the wave comes later and he knows why                                                                                                                                            |
| The client takes off **keys and stick** itself, one round trip and one tick before; keys count again after | a stick has to come down anew. Lifting one of two held keys in the silence is quiet, only a new direction is a step (`handsOff`)                                                                         |
| The sentence of Nikdo stands on the banner in the **first three fights**, „Ruce pryč.“ in three silences   | the fourth fight is the question to the owner (gate). Counted for each character on the device; §12 says when exactly; „Zatáhni!“ while he stands under a lamp that can be pulled counts as the sentence |
| One tap or one `F` from **7 m** runs to the rope and pulls                                                 | he has two metres to a rope at the best and the attack pulls him back: with `F` only at one metre the key said „nothing to pick up“ in the first played fight                                            |
| The ring under a lamp is cold white, dashed, its arrows stand still and point inwards                      | an attack is orange, whole and runs outwards. Under Nikdo the dashes close: now                                                                                                                          |
| Halberds stand up along their line and lie flat in the moment of the blow; the mark fills from the wall    | an arrow down the line said that something runs along it. There is no wall here: whatever hall comes needs nothing more                                                                                  |
| Light in the seams is turquoise at both                                                                    | one meaning: every blow counts. It flickers in its last seconds, the lower edge of the banner runs out with it                                                                                           |
| Nikdo carries one of his halberds, not the spear of the content                                            | the spear of the guards looked like a walking stick on him; the content needs a weapon for his clips all the same                                                                                        |
| The masts are a picture only, one walks through them                                                       | the top of Hláska has no ceiling and no new collision. The armoury of the castle has a ceiling                                                                                                           |
| While one trial runs nothing of the other is there                                                         | they stand 11 m apart on the same ground                                                                                                                                                                 |
| The stag is silent (`creatures.silent`), Nikdo has words but no recording                                  | in his silence nothing may sound                                                                                                                                                                         |

**Looked at:** the real client against the real server code (`tools/touch-check/lab`), Chrome without a window, both fights from the hand on the stand to „Střídání… přišlo?“ and the notice, at 1373 × 889 and 1210 × 702 with touch and at 1440 × 900 with mouse and keys, `medium`; bodies, lamps, halberds and marks in the photo mode by day, at night and on `low`.
Held through a whole silence, W with D and the stick were quiet, a key and a stick pressed anew were loud, each also with 250 ms of delay (`?lag=250`). One tap on the plate of a rope from nearly 6 m brought the lamp down on him.

**Found on the way and repaired:** the plate named the stag to whoever stood at the armour (the first place within 12 m, not the nearest); the other place stood in the arena of a running fight; a thick mast hid the character at its rope; tests that took `mob.nobody` for a creature that does not exist.

**In real Safari** (iPadOS in the simulator, iPad 11, `medium`): the same frame, the stick held through a whole silence was quiet, one put down in it was loud, one tap on the plate of a rope pulled it. The simulator says nothing about speed.

**Cost:** while a fight with ropes runs 16 more draw calls (masts one, each of three lamps five) and one for the halberds while they stand; the photo of the whole arena with them has 146 at `medium`, 96 on `low`. Out of the fight only the two bodies, for staff alone. The silence is a part of the page and moves by `transform`.

**Checked:** the projects `client`, `content-build` and `server` whole on the Linux server (7,730 passed, 325 wait for PostgreSQL, one red before this milestone: `news.test.ts`), what came after that run again by its own tests, all 62 traces of the client; typecheck, ESLint, boundaries, `content:check`, the build of the client.
One new trace (`client-trials`), every other unchanged. The golden list of pick ids has one new line, the ropes −963 … −968 (their plates −969, −970; −947 … −954 went to Toník and to the castle at the join).

**Did not run:** a hand; the real iPad; the sounds by ear (all are recordings that exist); a fight won by a script that sees only the picture; the frame time on a tablet.

## 12. The last hand: what an attack and a judge found, and what became of it (T.4)

Two readers who had built none of it: one attacked both fights with scripts, one played them as somebody with an iPad 11, an iPad 13 and a mouse and looked at the pictures.

| Found                                                                                                                     | Now                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a friend who only heals wins both fights for hands that leave no mark or never touch a rope                               | in a fight that counts draughts nobody else helps: refused with „Tenhle souboj musí každý zvládnout bez cizí pomoci.“, a song or a light leaves him out (`mayHelp`)                                                                             |
| after a pull the character walked back into a mark by himself                                                             | the attack waits as after every step aside (`attackOnceClear`)                                                                                                                                                                                  |
| after F5 or a refused click the way after a pull had an old number and the client dropped it                              | `quest_use` of a rope has a number of its own (`seq`)                                                                                                                                                                                           |
| Nikdo: tonics of mana broke three bands; the stag: with every button of „Zůstaň“ a mage won 83 % without leaving one mark | both asked in the suites, numbers of both moved (§9, §10)                                                                                                                                                                                       |
| Nikdo got up under the middle lamp: „Zatáhni!“ before anything had been done, the rule itself never read                  | his stand is between the rings. The rule stands until a lamp has hit, only such a fight counts as one of the three with words, „Zatáhni!“ comes only once he was outside of every ring, „Provaz ti vyklouzl“ only at a rope                     |
| one rope won the whole fight, nobody had to lead him                                                                      | ring 3 m instead of 3.3, the same lamp is up again after 30 s instead of 20. **A mage who only runs to the rope misses about every second time.** A warden has Nikdo at his heels and mostly hits: his victory does not show that he understood |
| banner, plate, button and key called into the halberds                                                                    | while they are out the banner says only „Doprostřed! Dál od provazů“, and a rope an announced attack lies over is not offered                                                                                                                   |
| the panel of the target covered lamp, ring and Nikdo on the iPad 11                                                       | his name and health stand on the banner of the fight, the panel is away meanwhile                                                                                                                                                               |
| „Ruce pryč.“ and „Slyší tě.“ lay over the stag, at night he was hardly seen                                               | the words stand under the feet, the first one goes 0.4 s after he begins to listen; he lifts his head, has a pale edge while he listens and a little light of his own always                                                                    |
| „Nejdřív vyber cíl.“ after the hand on the stand                                                                          | his creature is chosen by itself when nothing living is. Only in the two trials: the older private fights would change for players                                                                                                              |
| legs of a mast before the character; the lamp fell beside him and he knelt                                                | one mast beside the way, outside of the ring; the lamp swings onto the head of whoever stands in it                                                                                                                                             |
| after a broken silence the next mark came within 0.3 s                                                                    | `hush.rest_s` 2: no move so long, and the word goes as soon as a mark lies                                                                                                                                                                      |
| both fights were missing in the test of privacy over real sockets                                                         | `private-shoals.test.ts` plays both with a rope in every phase, silences and halberds; the neighbour hears nothing                                                                                                                              |

**Left as it is, for the owner:**

- **Pulling the plug before every mark wins, here and at the fire of Hláska today** (20 of 20 without leaving one, 14 to 20 lost connections). No hand does it, a script could. A cheap brake would end a fight after a few of them; it would also hit whoever has a bad line.
- **The length differs between the classes:** a warden needs a good minute, a mage two and a half against Nikdo and three against the stag. Ask him after the mage whether the second half is dull. If so, take health away, not magic defence.
- „Další cíl“ can still choose a creature that lives far below the edge of the rock; one more press or a tap on the creature comes back.
- `news.test.ts` is red in this branch as it was before it (texts of 1200 one level too deep); `wip/r30` has it repaired, so it is gone with the join.

**Looked at again** (the real client against the real server code, Chrome without a window, `medium`, hands of a script): Nikdo with a warden of 20 at 1210 × 702 (150 s, not finished) and at 1373 × 889 with touch (won after 69 s), with a mage and the mouse at 1440 × 900 for 70 s;
the stag with a mage at 1210 × 702 for 75 s and with a warden at 1373 × 889 (won after 55 s); no error of the page. The masts, the lamp on his head and the stag by day, at night and on `low` in the photo mode. **Not looked at:** a hand, a real iPad, sound.

**Checked:** the whole `pnpm check` step by step on the Linux server (typecheck, ESLint, boundaries, format, `content:check`, `assets:check`, both builds, `sim:run`, the tests of the desktop app; 12,518 tests passed, red was only `news.test.ts` and a count of people in the bots, repaired since and run again), the server with PostgreSQL (2,452 passed).
Traces: `server-trial` (the number of the pull) and `client-trials` (this section) changed, every other is the same. **Did not run:** E2E, the tick measured anew.

## 13. Jak si to majitel zkusí

**Kdy:** až bude větev spojená a vydaná. Oba souboje pak ve hře spí: vidí je jen účet s rolí `gm` nebo `admin`, nikdo jiný na vrcholu Hlásky nic nenajde.

**S kým:** s postavou správcovského účtu na **úrovni 20 a výš, která už od Ignáce přijala úkol „Poslední uhlík“** (jinak ji oblouk nahoru nepustí). Pro první pokus ber **strážného**, má souboje kratší (Nikdo i jelen asi minutu a čtvrt), pak totéž s runovým mágem (Nikdo asi dvě a půl minuty, jelen tři).
Oba souboje mají sílu podle tvé úrovně. Slabší postavou to nahoře vyzkoušet nejde, dokud nestojí hrad a Podvěží.

**Co s sebou:** tři **Velké léčivé odvary** na liště (víc jich v souboji stejně vypít nejde; prodává je třeba lektvarník Oldřich v táboře U Hlásky), běžnou výzbroj své úrovně. **Vypni tři přepínače super režimu** v horní liště, jinak to nic neřekne. Vlastní odpověď ze staré lampy nech, jak ji máš.

**Kudy:** mapa → kámen **U Hlásky** (správce se tam přesune hned) → k oblouku pod skálou, „Na vrchol Hlásky“ (707, 600) → „Použít“ nebo `F` → tři vteřiny a jsi nahoře. Zpátky vede oblouk „Dolů k Ignácovi“.

**Nikdo (brnění na nízkém stupínku, kousek na západ od ohniště uprostřed):**

1. Ťukni na jmenovku **„Polož ruku na zbroj“**, nebo přijď blíž a stiskni **„Použít“** (na počítači `F`). Zbroj čtyři vteřiny vstává, tvora máš vybraného sám.
2. Nahoře čteš jedinou větu: **„Proběhni pod lustrem a zatáhni.“** Bílé kruhy na zemi jsou místa, kam lustry spadnou. Proběhni kruhem k provazu, který za ním visí, počkej, až Nikdo v kruhu stojí (kruh se spojí a pruh řekne „Zatáhni!“), a ťukni na provaz nebo stiskni „Použít“. Dál tahá postava sama, jen se nehni.
3. Když lustr dopadne na něj, klekne a deset vteřin platí každá rána: teď dej všechno. Tentýž lustr je zpátky až za půl minuty, běž k jinému.
4. Z oranžových ploch uhýbej, zásah ti vezme provaz z rukou na osm vteřin. Když ze stran vyjedou halapartny, běž doprostřed.

**Naslouchač (kamenný jelen u východního kraje):**

1. Ťukni na **„Polož ruku na jelena“**, nebo „Použít“, `F`.
2. Rány skoro nic nedělají. Asi každých dvacet vteřin se kolem obrazu zavře kamenný rám, hudba ztichne a stojí tam **„Ruce pryč.“** Sundej ruce: žádný krok, žádná dovednost. Hra za tebe pustí páčku i klávesy a útok počká sám.
3. Bylo-li ticho, řekne „Slyší tě.“, praskne a dvanáct vteřin platí každá rána. Zásah plochou praskliny hned zavře. Byl-li hluk, přijde rána a „Zase jen rámus.“
4. Po souboji je v chatu v záložce **Deník** napsáno, kolikrát ticho vydrželo a co ho přerušilo.

**Kolikrát:** každý pětkrát. První tři souboje s Nikdem a první tři ticha mají slova, pak už ne, a právě na to se ptáme: vedeš ho **ve čtvrtém** pod lustr sám od sebe? Dáš ruce pryč bez napovězení a baví tě to? Nepočítá se souboj, ve kterém lustr ani jednou nezasáhl. Slova se pamatují pro postavu v tom kterém prohlížeči, s jinou postavou začnou znovu.
Prohra ani odchod nic nestojí (jen vypité lektvary), odejít jde kdykoli z kruhu ohně kolem arény.

**Který tam stojí:** stojí tam oba a vybereš si ho rukou. Jakmile jeden začne, druhý i s jmenovkou zmizí a vrátí se po konci, takže si nikdy nepřekážejí. Kdyby měl na vrcholu zůstat jen jeden, odlož z obsahu ten druhý soubor (`content/encounters/nobody.yaml` nebo `listener.yaml`) a vydej novou verzi. Zapnout je pro všechny znamená smazat řádek `asleep: true`: **to nedělej**, patří do hradu a do Podvěží.

**Co mi pak stačí říct:** u každého ano, nebo ne, a kde ses zasekl. Je-li ticho moc přísné, nejdřív se zkrátí `listen_s` z 2,5 na 2 a odpuštění se zvedne z 0,3 na 0,5 vteřiny.
