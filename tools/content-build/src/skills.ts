/**
 * M7 (ADR 0031, docs/milestones/M7.md §7.1): cross checks of skills, class skill lists and mob
 * skills: references and bounds, plus the semantic rules of M7.md §7.1 (`checkSkillRules`):
 * no duplicate ids in a class skill list; mob skills are aimed at an enemy and never taunt, a cast of a
 * mob announces itself on the ground or can be interrupted (R2.1); every skill is used by at least one
 * class, mob or encounter (R2.4) (an orphan skill is dead content and usually a typo in a list). Content-build has
 * no warnings, these are errors. The "new class purely from YAML" acceptance test lives in
 * tools/sim-runner/src/new-class.test.ts.
 */
import {
  HOTBAR_SLOT_BOUNDS,
  type Balance,
  type BranchesContent,
  encounterSkillsOf,
  type CharacterClass,
  type Encounter,
  ENCOUNTER_LIMITS,
  type Mob,
  type Skill,
} from '@ronnage/content-schema';
import { SKILL_PROTOCOL_LIMITS } from '@ronnage/protocol';
import { fairWarnMs, FIRST_SKILLS } from '@ronnage/shared';
import { branchFormsOf } from './branches';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

export interface SkillCheckInput {
  skills: ReadonlyMap<string, Loaded<Skill>>;
  classes: ReadonlyMap<string, Loaded<CharacterClass>>;
  mobs: ReadonlyMap<string, Loaded<Mob>>;
  balance?: Loaded<Balance> | undefined;
  /** R2.4: their skills are listed by phases; the rest of them is checked in encounters.ts. */
  encounters?: ReadonlyMap<string, Loaded<Encounter>> | undefined;
  /** R3: the forms of the branches are listed by nobody else (branches.ts). */
  branches?: Loaded<BranchesContent> | undefined;
  /** Ids of files that failed to load (references to them are not reported again). */
  invalidIds: ReadonlySet<string>;
}

export function checkSkills(input: SkillCheckInput): ContentIssue[] {
  const { skills, classes, mobs, balance, invalidIds } = input;
  const issues: ContentIssue[] = [];
  const known = (id: string) => skills.has(id) || invalidIds.has(id);

  for (const { value, source } of classes.values()) {
    value.skills.forEach((id, i) => {
      if (!known(id))
        issues.push(issueAt(source, ['skills', i], `unknown skills reference "${id}"`));
    });
    // The round buttons of a touch screen: own skills, each wanted by one place only.
    const wanted = new Set<string>();
    value.thumb?.forEach((ids, place) => {
      ids.forEach((id, i) => {
        if (!value.skills.includes(id))
          issues.push(issueAt(source, ['thumb', place, i], `"${id}" is no skill of the class`));
        else if (wanted.has(id))
          issues.push(issueAt(source, ['thumb', place, i], `"${id}" is wanted twice`));
        wanted.add(id);
      });
    });
  }
  for (const { value, source } of mobs.values()) {
    value.skills.forEach((id, i) => {
      if (!known(id))
        issues.push(issueAt(source, ['skills', i], `unknown skills reference "${id}"`));
    });
  }
  if (balance) {
    const maxLevel = balance.value.xp_curve.max_level;
    for (const { value, source } of skills.values()) {
      if (value.level_required > maxLevel) {
        issues.push(
          issueAt(
            source,
            ['level_required'],
            `${value.level_required} exceeds balance xp_curve.max_level (${maxLevel})`,
          ),
        );
      }
    }
    const slots = balance.value.skills.hotbar_slots;
    // The schema bounds it too; this also guards bundles checked without a fresh parse.
    const maxSlots = Math.min(HOTBAR_SLOT_BOUNDS.max, SKILL_PROTOCOL_LIMITS.maxHotbarSlots);
    if (slots > maxSlots) {
      issues.push(
        issueAt(
          balance.source,
          ['skills', 'hotbar_slots'],
          `${slots} exceeds the hotbar limit ${maxSlots} (client slot keys HOTBAR_SLOT_BOUNDS.max = ${HOTBAR_SLOT_BOUNDS.max}, protocol SKILL_PROTOCOL_LIMITS.maxHotbarSlots = ${SKILL_PROTOCOL_LIMITS.maxHotbarSlots})`,
        ),
      );
    }
  }
  issues.push(...checkSkillRules(input));
  return issues;
}

const slows = (effect: Skill['effects'][number]): boolean =>
  effect.kind === 'debuff' && effect.modifiers.some(({ stat }) => stat === 'move_speed');

/** R2.1 (docs/milestones/R2.md §2): whoever sees a mark can leave it. */
function warningProblems(skill: Skill, mob: Mob, balance: Balance | undefined): string[] {
  const { ground, cast_time_s } = skill;
  if (!ground || !balance?.marks || cast_time_s === 0) return [];
  const isPlain = mob.rank === 'normal' && mob.ai.leash_reset !== true;
  const leastMs = fairWarnMs(
    ground.shape,
    balance.marks,
    balance.movement.player_speed_mps,
    isPlain,
    // V1: out of a flood leads the way to a crust; where none is so near, a clod falls.
    ground.shape.kind === 'flood' ? balance.marks.crusts?.clods.near_m : ground.near_m,
  );
  if (Math.round(cast_time_s * 1000) >= leastMs) return [];
  return [`must warn for at least ${leastMs / 1000} s (cast_time_s ${cast_time_s})`];
}

/** R3 (docs/milestones/R3.md §4): what looks back at the own blows, clears cooldowns or helps by itself is made for the hands of a player. */
const isOfBranch = ({ ally, effects, ground }: Skill): boolean =>
  ally !== undefined ||
  ground?.friends === true ||
  effects.some(
    (effect) =>
      effect.kind === 'ready' ||
      effect.kind === 'exposed' ||
      effect.kind === 'mana' ||
      (effect.kind === 'shield' && (effect.area ?? effect.holds) !== undefined) ||
      (effect.kind === 'dot' && effect.on_end !== undefined) ||
      (effect.kind === 'damage' && (effect.per_absorbed ?? effect.per_rune) !== undefined),
  );

/**
 * Why a creature may not use a skill (empty = it may): it aims at an enemy and does nothing nobody could see coming. For the
 * skills of a template and those of an encounter alike.
 */
export function creatureSkillProblems(
  skill: Skill,
  mob: Mob,
  balance: Balance | undefined,
): string[] {
  const problems: string[] = [];
  const { ground, interruptible, cast_time_s } = skill;
  if (cast_time_s > 0 && !ground && interruptible !== true) {
    problems.push('must be instant (cast_time_s 0), have ground or be interruptible');
  }
  if (ground?.arm_s !== undefined) problems.push('must not lay a trap, it warns nobody');
  if (skill.target !== 'enemy') problems.push('must target an enemy');
  if (skill.effects.some((effect) => effect.kind === 'taunt')) {
    problems.push('must not taunt');
  }
  if (skill.effects.some(slows)) {
    problems.push(
      'must not slow a player: the time to leave a mark counts with full walking speed',
    );
  }
  // R2.2: what nobody could see coming, or only a player aims.
  if (ground?.pulses !== undefined || ground?.max_targets !== undefined) {
    problems.push('must strike once and everybody inside: whoever left the mark is out of it');
  }
  if (skill.effects.some((e) => e.kind === 'blink')) problems.push('must not blink');
  if (skill.effects.some((e) => e.kind === 'damage' && e.jump)) {
    problems.push('must not jump to players who had no warning');
  }
  problems.push(...(isOfBranch(skill) ? ['has something only a branch of a class has'] : []));
  problems.push(...warningProblems(skill, mob, balance));
  problems.push(...floodProblems(skill));
  return problems;
}

/** V1 (ADR 0096): whoever does not understand a flood is badly hurt, never dead: two of anything in a row are not the end. */
function floodProblems({ effects, ground }: Skill): string[] {
  const { glow } = ground ?? {};
  if (!glow) return [];
  const blow = effects.reduce(
    (sum, effect) => sum + (effect.kind === 'damage' ? (effect.hp_share ?? 0) : 0),
    0,
  );
  const share = blow + glow.hp_pct_per_s * glow.s;
  const { maxFloodShare } = ENCOUNTER_LIMITS;
  return [
    ...(blow > 0 ? [] : ['is a flood and has to take a share of the health (hp_share)']),
    ...(share <= maxFloodShare + 1e-9
      ? []
      : [
          `takes ${Math.round(share * 100)} % of the health in one flood (at most ${maxFloodShare * 100})`,
        ]),
  ];
}

/** V1: leaves a crust or floods the ground: only in an arena, for whoever came for it. */
const isOfCrusts = ({ ground }: Skill): boolean => (ground?.hardens ?? ground?.glow) !== undefined;

/**
 * R2.4: what only an encounter may do, where the player came for it and stands in an arena. P3: a mark that takes a share of the health is also for an
 * open creature with `fighters`, which everybody has to be able to meet alone.
 */
function encounterOnlyProblems(skill: Skill, mob?: Mob): string[] {
  const { effects, ground } = skill;
  return [
    ...(!(mob?.fighters && ground) &&
    effects.some((effect) => effect.kind === 'damage' && effect.hp_share !== undefined)
      ? ['takes a share of the health, only an encounter may']
      : []),
    ...(ground?.at === 'near' ? ['lies near its target, only a mark of an encounter may'] : []),
    ...(isOfCrusts(skill)
      ? ['leaves a crust or floods the ground, only a mark of an encounter may']
      : []),
  ];
}

/**
 * M7.md §7.1 semantic rules. Skills that failed to load are skipped (their schema issue is
 * reported already); references to unknown skills are reported by `checkSkills` itself.
 */
function checkSkillRules(input: SkillCheckInput): ContentIssue[] {
  const { skills, classes, mobs } = input;
  const issues: ContentIssue[] = [];
  const forms = new Set<string>(input.branches ? branchFormsOf(input.branches.value) : []);
  const used = new Set<string>([
    ...forms,
    ...[...(input.encounters?.values() ?? [])].flatMap(({ value }) => encounterSkillsOf(value)),
  ]);

  for (const { value, source } of classes.values()) {
    const seen = new Set<string>();
    value.skills.forEach((id, i) => {
      used.add(id);
      if (seen.has(id)) {
        issues.push(issueAt(source, ['skills', i], `duplicate skill "${id}" in the class list`));
      }
      seen.add(id);
      const skill = skills.get(id)?.value;
      for (const problem of skill ? encounterOnlyProblems(skill) : []) {
        issues.push(issueAt(source, ['skills', i], `"${id}" ${problem}`));
      }
      // R2.1: they go to the bars in this order, a later one would wait for all before it.
      const level = (skill: string | undefined) =>
        skills.get(skill ?? '')?.value.level_required ?? 0;
      if (i > FIRST_SKILLS && level(id) > 0 && level(id) < level(value.skills[i - 1])) {
        issues.push(
          issueAt(
            source,
            ['skills', i],
            `"${id}" is learned before the skill in front of it: new skills stand by level at the end`,
          ),
        );
      }
    });
  }

  for (const { value, source } of mobs.values()) {
    const seen = new Set<string>();
    value.skills.forEach((id, i) => {
      used.add(id);
      if (seen.has(id)) {
        issues.push(issueAt(source, ['skills', i], `duplicate skill "${id}" in the mob list`));
      }
      seen.add(id);
      const skill = skills.get(id);
      if (!skill) return;
      const problems = creatureSkillProblems(skill.value, value, input.balance?.value);
      problems.push(...encounterOnlyProblems(skill.value, value));
      if (problems.length > 0) {
        issues.push(issueAt(source, ['skills', i], `mob skill "${id}" ${problems.join(', ')}`));
      }
    });
    // R2.1: whoever is held in a mark could not leave it.
    const own = value.skills.flatMap((id) => skills.get(id)?.value ?? []);
    const mark = own.find(({ ground }) => ground);
    const web = own.find(({ effects }) => effects.some((e) => e.kind === 'debuff' && e.root));
    if (mark && web) {
      issues.push(
        issueAt(
          source,
          ['skills'],
          `"${web.id}" roots and "${mark.id}" is a mark on the ground: never both in one creature`,
        ),
      );
    }
  }

  const grounds = input.balance?.value.hazards?.grounds ?? {};
  for (const { value, source } of skills.values()) {
    // `balance.hazards` keeps whoever has just arrived safe, from marks too.
    if (value.ground && input.balance) {
      for (const part of ['marks', 'hazards'] as const) {
        if (input.balance.value[part]) continue;
        issues.push(issueAt(source, ['ground'], `ground needs balance.${part}`));
      }
      // V1 (ADR 0096)
      const { marks } = input.balance.value;
      if (isOfCrusts(value) && marks && !marks.crusts) {
        issues.push(issueAt(source, ['ground'], 'crusts and floods need balance.marks.crusts'));
      }
      if (isOfCrusts(value) && forms.has(value.id)) {
        issues.push(issueAt(source, ['ground'], 'only a mark of an encounter leaves a crust'));
      }
    }
    if (
      value.ground?.leaves &&
      (forms.has(value.id) || [...classes.values()].some((c) => c.value.skills.includes(value.id)))
    ) {
      issues.push(
        issueAt(
          source,
          ['ground', 'leaves'],
          'burning ground hurts players only: not for the skill of a class',
        ),
      );
    }
    for (const part of ['leaves', 'glow'] as const) {
      const hazard = value.ground?.[part]?.hazard;
      if (hazard === undefined || !input.balance || Object.hasOwn(grounds, hazard)) continue;
      issues.push(
        issueAt(source, ['ground', part, 'hazard'], `unknown ground "${hazard}" (balance.hazards)`),
      );
    }
    if (!used.has(value.id)) {
      issues.push(issueAt(source, ['id'], `skill "${value.id}" is used by no class and no mob`));
    }
  }
  return issues;
}
