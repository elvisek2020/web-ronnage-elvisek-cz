/**
 * M7 (ADR 0031, docs/milestones/M7.md §7.1): cross checks of skills, class skill lists and mob
 * skills: references and bounds, plus the semantic rules of M7.md §7.1 (`checkSkillRules`):
 * no duplicate ids in a class skill list; mob skills are instant, aimed at an enemy and never
 * taunt (the mob AI has no cast bar and no friendly targets); every skill is used by at least one
 * class or mob (an orphan skill is dead content and usually a typo in a list). Content-build has
 * no warnings, these are errors. The "new class purely from YAML" acceptance test lives in
 * tools/sim-runner/src/new-class.test.ts.
 */
import {
  HOTBAR_SLOT_BOUNDS,
  type Balance,
  type CharacterClass,
  type Mob,
  type Skill,
} from '@ronnage/content-schema';
import { SKILL_PROTOCOL_LIMITS } from '@ronnage/protocol';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

export interface SkillCheckInput {
  skills: ReadonlyMap<string, Loaded<Skill>>;
  classes: ReadonlyMap<string, Loaded<CharacterClass>>;
  mobs: ReadonlyMap<string, Loaded<Mob>>;
  balance?: Loaded<Balance> | undefined;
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

/**
 * M7.md §7.1 semantic rules. Skills that failed to load are skipped (their schema issue is
 * reported already); references to unknown skills are reported by `checkSkills` itself.
 */
function checkSkillRules(input: SkillCheckInput): ContentIssue[] {
  const { skills, classes, mobs } = input;
  const issues: ContentIssue[] = [];
  const used = new Set<string>();

  for (const { value, source } of classes.values()) {
    const seen = new Set<string>();
    value.skills.forEach((id, i) => {
      used.add(id);
      if (seen.has(id)) {
        issues.push(issueAt(source, ['skills', i], `duplicate skill "${id}" in the class list`));
      }
      seen.add(id);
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
      const problems: string[] = [];
      if (skill.value.cast_time_s > 0) problems.push('must be instant (cast_time_s 0)');
      if (skill.value.target !== 'enemy') problems.push('must target an enemy');
      if (skill.value.effects.some((effect) => effect.kind === 'taunt')) {
        problems.push('must not taunt');
      }
      if (problems.length > 0) {
        issues.push(issueAt(source, ['skills', i], `mob skill "${id}" ${problems.join(', ')}`));
      }
    });
  }

  for (const { value, source } of skills.values()) {
    if (!used.has(value.id)) {
      issues.push(issueAt(source, ['id'], `skill "${value.id}" is used by no class and no mob`));
    }
  }
  return issues;
}
