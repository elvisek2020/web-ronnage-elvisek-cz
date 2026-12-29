import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  BranchesContentSchema,
  type BranchesContent,
  BalanceSchema,
  ClassSchema,
  EncounterSchema,
  encounterSkillsOf,
  HOTBAR_SLOT_BOUNDS,
  MobSchema,
  SkillSchema,
  type Balance,
  type CharacterClass,
  type Encounter,
  type MarkShape,
  type Mob,
  type Skill,
} from '@ronnage/content-schema';
import { type GroundMarkShape, SKILL_PROTOCOL_LIMITS } from '@ronnage/protocol';
import { beforeAll, describe, expect, expectTypeOf, it } from 'vitest';
import { branchFormsOf } from './branches';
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
let encounters: Map<string, Loaded<Encounter>>;
let branches: Loaded<BranchesContent>;

beforeAll(async () => {
  skillSources = await loadDir('skills');
  classSources = await loadDir('classes');
  mobSources = await loadDir('mobs');
  balanceSource = await load('balance.yaml');
  encounters = new Map(
    [...(await loadDir('encounters'))].map(([id, source]) => [
      id,
      { value: EncounterSchema.parse(source.data), source },
    ]),
  );
  const source = await load('branches.yaml'); // R3
  branches = { value: BranchesContentSchema.parse(source.data), source };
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
    encounters,
    branches,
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
    const used = new Set<string>([
      ...branchFormsOf(branches.value),
      ...[...encounters.values()].flatMap(({ value }) => encounterSkillsOf(value)),
    ]);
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
    ).toEqual(['classes/warden.yaml @ skills.11: unknown skills reference "skill.nowhere"']);
  });

  it('the round buttons of a touch screen hold own skills, each wanted by one place', () => {
    expect(
      messages((d) => {
        mustGet(d.classes, 'class.warden').thumb = [
          ['skill.heavy_blow'],
          ['skill.spark_rune', 'skill.heavy_blow'],
        ];
      }),
    ).toEqual([
      'classes/warden.yaml @ thumb.1.0: "skill.spark_rune" is no skill of the class',
      'classes/warden.yaml @ thumb.1.1: "skill.heavy_blow" is wanted twice',
    ]);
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

  it('reports a hotbar larger than two pages (and the protocol) allow', () => {
    expect(HOTBAR_SLOT_BOUNDS.max).toBeLessThanOrEqual(SKILL_PROTOCOL_LIMITS.maxHotbarSlots);
    for (const slots of [HOTBAR_SLOT_BOUNDS.max + 1, SKILL_PROTOCOL_LIMITS.maxHotbarSlots + 1]) {
      const result = messages((d) => {
        d.balance.skills.hotbar_slots = slots;
      });
      expect(result).toHaveLength(1);
      expect(result[0]).toContain('balance.yaml @ skills.hotbar_slots');
    }
    expect(BalanceSchema.shape.skills.shape.hotbar_slots.safeParse(21).success).toBe(false);
    expect(BalanceSchema.shape.skills.shape.hotbar_slots.safeParse(20).success).toBe(true);
  });
});

describe('checkSkills rules (M7.md §7.1)', () => {
  it('rejects duplicate ids in a class skill list', () => {
    expect(
      messages((d) => {
        mustGet(d.classes, 'class.rune_mage').skills.push('skill.spark_rune');
      }),
    ).toEqual([
      'classes/rune_mage.yaml @ skills.11: duplicate skill "skill.spark_rune" in the class list',
      'classes/rune_mage.yaml @ skills.11: "skill.spark_rune" is learned before the skill in front of it: new skills stand by level at the end',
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
      'mobs/forest_weaver.yaml @ skills.0: mob skill "skill.weaver_web" must be instant (cast_time_s 0), have ground or be interruptible',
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

  it('R2.1: new skills of a class stand by level behind the first five', () => {
    const withNew = (levels: number[]) =>
      messages((d) => {
        const template = mustGet(d.skills, 'skill.second_wind');
        levels.forEach((level_required, i) => {
          const id = `skill.new_${i}` as const;
          d.skills.set(id, { ...template, id, level_required });
          mustGet(d.classes, 'class.warden').skills.push(id);
        });
      });
    expect(withNew([20, 20])).toEqual([]);
    // Behind one of level 20 it would come to the bars four levels late.
    expect(withNew([20, 16])).toEqual([
      'classes/warden.yaml @ skills.12: "skill.new_1" is learned before the skill in front of it: new skills stand by level at the end',
    ]);
  });

  it('R2.1: refuses burning ground nobody knows and what a creature could not announce', () => {
    const shape = { kind: 'circle', r: 3 } as const;
    const found = messages((d) => {
      const burst = mustGet(d.skills, 'skill.rune_burst');
      burst.ground = { shape, at: 'target', leaves: { hazard: 'lava', s: 4 } };
    });
    expect(found).toEqual([
      'skills/rune_burst.yaml @ ground.leaves: burning ground hurts players only: not for the skill of a class',
      'skills/rune_burst.yaml @ ground.leaves.hazard: unknown ground "lava" (balance.hazards)',
    ]);
    let marked: string[] = [];
    let floods: string[] = [];
    const without = messages((d) => {
      delete d.balance.marks;
      delete d.balance.hazards;
      mustGet(d.skills, 'skill.rune_burst').ground = { shape, at: 'target' };
      // The two that leave burning ground, which nobody knows without `hazards`.
      for (const id of ['skill.ash_brand', 'skill.kept_cinder'] as const) {
        delete mustGet(d.skills, id).ground!.leaves;
      }
      const names = (only: (ground: NonNullable<Skill['ground']>) => boolean) =>
        [...d.skills.values()].flatMap(({ id, ground }) =>
          ground && only(ground) ? [id.slice(6)] : [],
        );
      marked = names(() => true);
      floods = names(({ glow }) => glow !== undefined);
    });
    expect(marked).toEqual(expect.arrayContaining(['rune_burst', 'snare_rune', 'foreman_sweep']));
    expect([...without].sort()).toEqual(
      marked
        .flatMap((id) => [
          `skills/${id}.yaml @ ground: ground needs balance.hazards`,
          `skills/${id}.yaml @ ground: ground needs balance.marks`,
          // V1: a flood borrows its words from the ground of the map.
          ...(floods.includes(id)
            ? [`skills/${id}.yaml @ ground.glow.hazard: unknown ground "ember" (balance.hazards)`]
            : []),
        ])
        .sort(),
    );
    const trap = messages((d) => {
      mustGet(d.skills, 'skill.venom_bite').ground = { shape, at: 'self', arm_s: 1, wait_s: 20 };
    });
    expect(trap.length).toBeGreaterThan(0);
    for (const issue of trap) expect(issue).toContain('must not lay a trap, it warns nobody');
  });

  describe('R2.1: a mark of a creature', () => {
    /** The foreman (strong) and the vole (ordinary) get one skill of their own. */
    const withMark = (
      castS: number,
      shape: MarkShape = { kind: 'circle', r: 5 },
      edit: (draft: Draft, id: Skill['id']) => void = () => {},
      mob = 'mob.ash_foreman',
    ) =>
      messages((d) => {
        const id = 'skill.test_mark';
        const template = mustGet(d.skills, 'skill.venom_bite');
        d.skills.set(id, {
          ...template,
          id,
          cast_time_s: castS,
          ground: { shape, at: 'self' },
          effects: [{ kind: 'damage', on: 'target', school: 'physical', power: 100, scaling: 1 }],
        });
        // Its real mark would be left without an owner.
        d.skills.delete('skill.foreman_sweep');
        mustGet(d.mobs, 'mob.ash_foreman').skills = [];
        // R2.2: the Popelmistr has the same sweep, R2.3: and the one of the chain.
        for (const name of ['mob.ash_master', 'mob.raid_master']) {
          const master = mustGet(d.mobs, name);
          master.skills = master.skills.filter((own) => own !== 'skill.foreman_sweep');
        }
        mustGet(d.mobs, mob).skills = [id];
        edit(d, id);
      });

    it('is a cast, and warns as long as its longest way out needs', () => {
      expect(withMark(2.04)).toEqual([]);
      expect(withMark(2.03)).toEqual([
        'mobs/ash_foreman.yaml @ skills.0: mob skill "skill.test_mark" must warn for at least 2.04 s (cast_time_s 2.03)',
      ]);
      expect(withMark(1.4, { kind: 'line', len: 12, w: 3 })[0]).toContain('at least 1.5 s');
      expect(withMark(1.5, { kind: 'line', len: 12, w: 3 })).toEqual([]);
    });

    it('of an ordinary one warns for two seconds', () => {
      const line = { kind: 'line', len: 12, w: 3 } as const;
      expect(withMark(1.9, line, undefined, 'mob.barrow_vole')[0]).toContain('at least 2 s');
      expect(withMark(2, line, undefined, 'mob.barrow_vole')).toEqual([]);
    });

    it('follows the numbers of the balance', () => {
      const slower = (d: Draft) => {
        d.balance.movement.player_speed_mps = 4;
      };
      expect(withMark(2.04, undefined, slower)[0]).toContain('at least 2.275 s');
    });

    it('never stands beside a web, and no creature slows a player', () => {
      expect(
        withMark(2.4, undefined, (d) => {
          mustGet(d.mobs, 'mob.ash_foreman').skills.push('skill.weaver_web');
        }),
      ).toEqual([
        'mobs/ash_foreman.yaml @ skills: "skill.weaver_web" roots and "skill.test_mark" is a mark on the ground: never both in one creature',
      ]);
      const slow = messages((d) => {
        mustGet(d.mobs, 'mob.grey_wolf').skills.push('skill.hamstring');
      });
      expect(slow).toEqual([
        'mobs/grey_wolf.yaml @ skills.0: mob skill "skill.hamstring" must not slow a player: the time to leave a mark counts with full walking speed',
      ]);
    });

    it('R2.2: strikes once and everybody inside, and nothing of it is a surprise', () => {
      const start = 'mobs/ash_foreman.yaml @ skills.0: mob skill "skill.test_mark" ';
      const strikes = (ground: object) =>
        withMark(2.4, undefined, (d, id) => {
          Object.assign(mustGet(d.skills, id).ground!, ground);
        });
      const once = 'must strike once and everybody inside: whoever left the mark is out of it';
      expect(strikes({ pulses: 3, every_s: 1 })).toEqual([start + once]);
      expect(strikes({ max_targets: 2 })).toEqual([start + once]);
      const jumps = withMark(2.4, undefined, (d, id) => {
        const skill = mustGet(d.skills, id);
        delete skill.ground;
        skill.interruptible = true;
        const [blow] = skill.effects;
        if (blow?.kind === 'damage') blow.jump = { range_m: 8, shares: [0.5] };
        skill.effects.push({ kind: 'blink', on: 'target', distance_m: 5 });
      });
      expect(jumps).toEqual([
        `${start}must not blink, must not jump to players who had no warning`,
      ]);
    });

    it('may leave burning ground the content knows', () => {
      const leaves = (hazard: string) =>
        withMark(2.4, undefined, (d, id) => {
          mustGet(d.skills, id).ground!.leaves = { hazard, s: 4 };
        });
      expect(leaves('ember')).toEqual([]);
      expect(leaves('lava')).toHaveLength(1);
    });
  });

  it('R2.1: a mark has the same shape in the content and on the wire', () => {
    expectTypeOf<MarkShape>().toEqualTypeOf<GroundMarkShape>();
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
