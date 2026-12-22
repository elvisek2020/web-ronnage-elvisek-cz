import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  BalanceSchema,
  ClassSchema,
  HOTBAR_SLOT_BOUNDS,
  MobSchema,
  SkillSchema,
  type Balance,
  type CharacterClass,
  type Mob,
  type Skill,
} from '@ronnage/content-schema';
import { SKILL_PROTOCOL_LIMITS } from '@ronnage/protocol';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Loaded } from './loaded';
import { DECIMAL_ARGUMENT_BLOCKS, findBareNumberArgument, flattenCatalog } from './i18n';
import { checkSkills, type SkillCheckInput } from './skills';
import { loadYamlFile, type YamlFile } from './yaml-file';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');

async function load(file: string): Promise<YamlFile> {
  const result = await loadYamlFile(join(REAL_CONTENT, file), file);
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.yaml;
}

async function loadDir(dir: string): Promise<Map<string, YamlFile>> {
  const out = new Map<string, YamlFile>();
  for (const name of (await readdir(join(REAL_CONTENT, dir))).sort()) {
    if (!name.endsWith('.yaml')) continue;
    const source = await load(`${dir}/${name}`);
    out.set((source.data as { id: string }).id, source);
  }
  return out;
}

let skillSources: Map<string, YamlFile>;
let classSources: Map<string, YamlFile>;
let mobSources: Map<string, YamlFile>;
let balanceSource: YamlFile;

beforeAll(async () => {
  skillSources = await loadDir('skills');
  classSources = await loadDir('classes');
  mobSources = await loadDir('mobs');
  balanceSource = await load('balance.yaml');
});

interface Draft {
  skills: Map<string, Skill>;
  classes: Map<string, CharacterClass>;
  mobs: Map<string, Mob>;
  balance: Balance;
  invalidIds: Set<string>;
}

/** Fresh input from the real content; `edit` mutates the parsed copies before the check. */
function input(edit: (draft: Draft) => void = () => {}): SkillCheckInput {
  const parseAll = <T>(sources: Map<string, YamlFile>, parse: (data: unknown) => T) =>
    new Map([...sources].map(([id, source]) => [id, parse(structuredClone(source.data))]));
  const draft: Draft = {
    skills: parseAll(skillSources, (d) => SkillSchema.parse(d)),
    classes: parseAll(classSources, (d) => ClassSchema.parse(d)),
    mobs: parseAll(mobSources, (d) => MobSchema.parse(d)),
    balance: BalanceSchema.parse(structuredClone(balanceSource.data)),
    invalidIds: new Set(),
  };
  edit(draft);
  const wrap = <T>(values: Map<string, T>, sources: Map<string, YamlFile>) =>
    new Map(
      [...values].map(([id, value]): [string, Loaded<T>] => [
        id,
        { value, source: sources.get(id) ?? balanceSource },
      ]),
    );
  return {
    skills: wrap(draft.skills, skillSources),
    classes: wrap(draft.classes, classSources),
    mobs: wrap(draft.mobs, mobSources),
    balance: { value: draft.balance, source: balanceSource },
    invalidIds: draft.invalidIds,
  };
}

const messages = (edit: (draft: Draft) => void) =>
  checkSkills(input(edit)).map((issue) => `${issue.file} @ ${issue.path}: ${issue.message}`);

function mustGet<K, V>(map: ReadonlyMap<K, V>, key: K): V {
  const value = map.get(key);
  if (value === undefined) throw new Error(`missing ${String(key)}`);
  return value;
}

describe('checkSkills on the real content', () => {
  it('passes', () => {
    expect(checkSkills(input())).toEqual([]);
  });

  it('every class has its own skills and every skill is used', () => {
    const draft = input();
    const used = new Set<string>();
    for (const { value } of [...draft.classes.values(), ...draft.mobs.values()]) {
      for (const id of value.skills) used.add(id);
    }
    expect([...draft.skills.keys()].filter((id) => !used.has(id))).toEqual([]);
    for (const { value } of draft.classes.values()) {
      expect(value.skills.length).toBeGreaterThanOrEqual(4);
    }
  });

  // docs/milestones/M7.md §7.2: the E2E `skills` scenario relies on these properties.
  it('keeps the E2E assumptions of the level 1 skills', () => {
    const draft = input();
    const level1 = (classId: string) =>
      (draft.classes.get(classId)?.value.skills ?? [])
        .map((id) => mustGet(draft.skills, id).value)
        .filter((skill) => skill.level_required === 1);
    const warden = level1('class.warden');
    expect(
      warden.some(
        (s) =>
          s.target === 'enemy' &&
          s.range_m >= 2.5 &&
          s.effects.some((effect) => effect.kind === 'damage'),
      ),
    ).toBe(true);
    expect(
      warden.some(
        (s) =>
          s.target === 'self' &&
          s.cooldown_s > 1 &&
          s.effects.some((effect) => effect.kind === 'buff' && effect.duration_s <= 10),
      ),
    ).toBe(true);
    const mage = level1('class.rune_mage');
    expect(
      mage.some(
        (s) =>
          s.target === 'enemy' &&
          s.cast_time_s > 0 &&
          s.effects.some((effect) => effect.kind === 'damage'),
      ),
    ).toBe(true);
  });
});

describe('checkSkills references and bounds', () => {
  it('reports unknown class and mob skill references, but not invalid files again', () => {
    expect(
      messages((d) => {
        mustGet(d.classes, 'class.warden').skills.push('skill.nowhere');
        mustGet(d.mobs, 'mob.grey_wolf').skills.push('skill.broken_file');
        d.invalidIds.add('skill.broken_file');
      }),
    ).toEqual(['classes/warden.yaml @ skills.5: unknown skills reference "skill.nowhere"']);
  });

  it('reports level_required above the level cap', () => {
    let maxLevel = 0;
    const result = messages((d) => {
      maxLevel = d.balance.xp_curve.max_level;
      mustGet(d.skills, 'skill.rune_burst').level_required = maxLevel + 1;
    });
    expect(result).toEqual([
      `skills/rune_burst.yaml @ level_required: ${maxLevel + 1} exceeds balance xp_curve.max_level (${maxLevel})`,
    ]);
  });

  it('reports a hotbar larger than the client slot keys (and the protocol) allow', () => {
    expect(HOTBAR_SLOT_BOUNDS.max).toBeLessThanOrEqual(SKILL_PROTOCOL_LIMITS.maxHotbarSlots);
    for (const slots of [HOTBAR_SLOT_BOUNDS.max + 1, SKILL_PROTOCOL_LIMITS.maxHotbarSlots + 1]) {
      const result = messages((d) => {
        d.balance.skills.hotbar_slots = slots;
      });
      expect(result).toHaveLength(1);
      expect(result[0]).toContain('balance.yaml @ skills.hotbar_slots');
    }
    expect(BalanceSchema.shape.skills.shape.hotbar_slots.safeParse(11).success).toBe(false);
    expect(BalanceSchema.shape.skills.shape.hotbar_slots.safeParse(10).success).toBe(true);
  });
});

describe('checkSkills rules (M7.md §7.1)', () => {
  it('rejects duplicate ids in a class skill list', () => {
    expect(
      messages((d) => {
        mustGet(d.classes, 'class.rune_mage').skills.push('skill.spark_rune');
      }),
    ).toEqual([
      'classes/rune_mage.yaml @ skills.5: duplicate skill "skill.spark_rune" in the class list',
    ]);
  });

  it('rejects duplicate ids in a mob skill list', () => {
    expect(
      messages((d) => {
        mustGet(d.mobs, 'mob.forest_weaver').skills.push('skill.weaver_web');
      }),
    ).toEqual([
      'mobs/forest_weaver.yaml @ skills.1: duplicate skill "skill.weaver_web" in the mob list',
    ]);
  });

  it('rejects mob skills with a cast time', () => {
    expect(
      messages((d) => {
        mustGet(d.skills, 'skill.weaver_web').cast_time_s = 1;
      }).filter((m) => m.startsWith('mobs/forest_weaver.yaml')),
    ).toEqual([
      'mobs/forest_weaver.yaml @ skills.0: mob skill "skill.weaver_web" must be instant (cast_time_s 0)',
    ]);
  });

  it('rejects mob skills that do not target an enemy or that taunt', () => {
    expect(
      messages((d) => {
        // A self skill with a taunt (battle cry) given to a wolf: both problems in one issue.
        mustGet(d.mobs, 'mob.grey_wolf').skills.push('skill.battle_cry');
        mustGet(d.mobs, 'mob.moss_beetle').skills.push('skill.ward_rune');
      }),
    ).toEqual([
      'mobs/grey_wolf.yaml @ skills.0: mob skill "skill.battle_cry" must target an enemy, must not taunt',
      'mobs/moss_beetle.yaml @ skills.0: mob skill "skill.ward_rune" must target an enemy',
    ]);
  });

  it('accepts a class skill shared with a mob when it is instant and hostile', () => {
    expect(
      messages((d) => {
        mustGet(d.mobs, 'mob.grey_wolf').skills.push('skill.heavy_blow');
      }),
    ).toEqual([]);
  });

  it('rejects a skill used by no class and no mob', () => {
    expect(
      messages((d) => {
        // M6.2: every spider of the content shares the web; take it from all of them.
        for (const mob of d.mobs.values()) {
          mob.skills = mob.skills.filter((id) => id !== 'skill.weaver_web');
        }
      }),
    ).toEqual([
      'skills/weaver_web.yaml @ id: skill "skill.weaver_web" is used by no class and no mob',
    ]);
  });

  it('counts a skill as used even when its user failed other checks', () => {
    // The orphan rule looks at lists only; a rule violation is reported once, not twice.
    const result = messages((d) => {
      mustGet(d.skills, 'skill.weaver_web').target = 'self';
      mustGet(d.skills, 'skill.weaver_web').range_m = 0;
    }).filter((m) => m.startsWith('mobs/forest_weaver.yaml'));
    expect(result).toEqual([
      'mobs/forest_weaver.yaml @ skills.0: mob skill "skill.weaver_web" must target an enemy',
    ]);
  });
});

describe('M7 i18n numbers (review fix architecture-1)', () => {
  it('finds plain fractional arguments, also inside plural branches', () => {
    expect(findBareNumberArgument("'{seconds} s'")).toBeUndefined(); // quoted literal
    expect(findBareNumberArgument('{seconds} s')).toBe('seconds');
    expect(findBareNumberArgument('{seconds, number} s')).toBeUndefined();
    expect(
      findBareNumberArgument('{count, plural, one {# do {meters} m} other {# do {meters} m}}'),
    ).toBe('meters');
    expect(findBareNumberArgument('Od úrovně {level}')).toBeUndefined();
  });

  it('the real ui.skills / ui.cast / ui.buffs messages format numbers as ICU numbers', async () => {
    const source = await load('i18n/cs.yaml');
    const offenders = flattenCatalog(source.data)
      .filter(({ key }) => DECIMAL_ARGUMENT_BLOCKS.some((block) => key.startsWith(block)))
      .flatMap(({ key, value }) =>
        typeof value === 'string' && findBareNumberArgument(value) !== undefined ? [key] : [],
      );
    expect(offenders).toEqual([]);
  });
});
