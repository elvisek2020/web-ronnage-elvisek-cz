/**
 * R2.4 (docs/milestones/R2.md, part "R2.4"): the shapes of a private fight, portals and sets over a copy of the real content, with every rule of
 * encounters.ts, portals.ts and gear-sets.ts broken once. The fight below is the one of the design, on free ground of the ash waste: a
 * good start for `content/encounters/kept_flame.yaml`.
 */
import { cp, mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  ENCOUNTER_LIMITS,
  encounterGuideOf,
  encounterSkillsOf,
  questCatalogOf,
  worldGuideOf,
  type Portal,
  type Zone,
  type ZoneMap,
} from '@ronnage/content-schema';
import { ENCOUNTER_WIRE_LIMITS } from '@ronnage/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkContent } from './index';
import { checkPortals } from './portals';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');
const FIGHT = 'encounters/test_flame.yaml';
const MOB = 'mobs/test_flame.yaml';
const SETS = 'sets.yaml';
const BOARD = 'quests/test_alone.yaml';
const SPARK = 'skills/test_spark.yaml';
const BREATH = 'skills/test_breath.yaml';
const STOKE = 'skills/test_stoke.yaml';

const skill = (name: string, body: string) => `
id: skill.test_${name}
name_key: skill.ash_pillar.name
desc_key: skill.ash_pillar.desc
icon: embers
vfx: arcane
level_required: 1
mp_cost: 0
cooldown_s: 0
target: enemy
range_m: 40
${body}`;

const FILES: Record<string, string> = {
  [SPARK]: skill(
    'spark',
    `cast_time_s: 1.8
ground: { shape: { kind: circle, r: 3 }, at: target }
effects: [{ kind: damage, school: magic, power: 0, scaling: 0, hp_share: 0.22 }]
`,
  ),
  [BREATH]: skill(
    'breath',
    `cast_time_s: 3.4
ground: { shape: { kind: ring, inner: 4, r: 36 }, at: near, near_m: 9 }
effects: [{ kind: damage, school: magic, power: 0, scaling: 0, hp_share: 0.45 }]
`,
  ),
  [STOKE]: skill(
    'stoke',
    `cast_time_s: 3
interruptible: true
effects: [{ kind: heal, on: self, power: 390, scaling: 0 }]
`,
  ),
  [MOB]: `
id: mob.test_flame
name_key: mob.ash_master.name
level: 20
appearance: { model: boar, color: '#4a4440' }
stats: { hp: 6500, mp: 0, patk: 70, pdef: 75, matk: 53, mdef: 12, atk_speed: 0.7, move_speed: 3, attack_range: 2.4 }
ai: { type: passive, aggro_range: 0, leash_range: 40, leash_reset: true }
xp: 0
sp: 0
respawn_s: 35
`,
  [FIGHT]: `
id: encounter.test_flame
name_key: mob.ash_master.name
zone: zone.greenhollow
mob: mob.test_flame
arena: { center: { x: 801, z: 655 }, radius: 17 }
spawn: { at: { x: 801, z: 650 }, face: { x: 801, z: 660 } }
object: { model: fire_bowl, at: { x: 801, z: 654 }, use_radius_m: 3 }
prelude_s: 4
phases:
  - id: memory
    name_key: mob.ash_master.name
    until_hp: 0.35
    every_s: 9
    moves: [{ skills: [skill.test_spark] }, { skills: [skill.test_spark, skill.test_spark], gap_s: 0.6 }]
    special: { skill: skill.test_stoke, first_s: 12, every_s: 24, broken: { kneel_s: 3, takes: 1.25 } }
  - id: last_breath
    name_key: mob.ash_master.name
    until_hp: 0
    every_s: 6.5
    moves: [{ skills: [skill.test_spark] }]
    special: { skill: skill.test_breath, first_s: 8, every_s: 26 }
hurry: { after_s: 360, factor: 0.67 }
limit_s: 480
absent_s: 20
max_running: 8
`,
  [BOARD]: `
boards:
  - id: test_alone_board
    npc: npc.hermit_ignac
    per_day: 1
    max_level: 20
    contracts:
      - id: contract.test_alone
        min_level: 20
        objective: { id: a, kind: encounter, encounter: encounter.test_flame }
        rewards: { xp: 0, sp: 0, currency: 100, items: [{ item: item.turquoise_ember, qty: 3 }] }
`,
  'i18n/cs.test-alone.yaml': `
contract.test_alone.name: Test
contract.test_alone.summary: Test
contract.test_alone.obj.a: Test
`,
  [SETS]: `
- id: set.test
  name_key: mob.ash_master.name
  pieces:
    class.warden: [item.test_helm, item.ashen_boots_of_test]
    class.rune_mage: [item.test_cowl, item.ashen_boots_of_test]
  bonus:
    - { worn: 2, stats: { max_hp: 20 } }
`,
  'items/test_helm.yaml': '',
  'items/test_cowl.yaml': '',
  'items/ashen_boots_of_test.yaml': '',
};

let dir: string;
const base = new Map<string, string>();

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ronnage-r24-'));
  await cp(REAL_CONTENT, dir, { recursive: true, filter: (src) => !src.includes('/dist') });
  await mkdir(join(dir, 'encounters'), { recursive: true });
  for (const [file, text] of Object.entries(FILES)) base.set(file, text);
  const copies = {
    test_helm: 'ashen_helm',
    test_cowl: 'ashen_cowl',
    ashen_boots_of_test: 'ashen_boots',
  };
  for (const [own, from] of Object.entries(copies)) {
    const text = await readFile(join(REAL_CONTENT, `items/${from}.yaml`), 'utf8');
    base.set(`items/${own}.yaml`, text.replace(`id: item.${from}`, `id: item.${own}`));
  }
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

type Edit = readonly [file: string, from: string, to: string];
async function check(edits: readonly Edit[] = []) {
  const files = new Map(base);
  for (const [file, from, to] of edits) {
    const text = files.get(file)!;
    expect(text, file).toContain(from);
    files.set(
      file,
      text.replace(from, () => to),
    );
  }
  for (const [file, text] of files) await writeFile(join(dir, file), text, 'utf8');
  return checkContent(dir);
}
const issuesOf = async (...edits: Edit[]) =>
  (await check(edits)).issues.map(({ file, path, message }) => `${file} ${path}: ${message}`);

describe('a fight of one character alone', () => {
  it('is one more file; the client gets its places and names, never when what comes', async () => {
    const result = await check();
    expect(result.issues).toEqual([]);
    if (!result.ok) return;
    const { encounters, sets } = result.bundle;
    expect(encounterSkillsOf(encounters!['encounter.test_flame']!)).toEqual([
      'skill.test_spark',
      'skill.test_stoke',
      'skill.test_breath',
    ]);
    const guide = encounterGuideOf(encounters).filter(({ id }) => id === 'encounter.test_flame');
    expect(guide).toEqual([
      {
        id: 'encounter.test_flame',
        nameKey: 'mob.ash_master.name',
        zone: 'zone.greenhollow',
        mob: 'mob.test_flame',
        arena: { x: 801, z: 655, radius: 17 },
        object: { model: 'fire_bowl', x: 801, z: 654, useRadiusM: 3 },
        phases: [
          { id: 'memory', nameKey: 'mob.ash_master.name' },
          { id: 'last_breath', nameKey: 'mob.ash_master.name' },
        ],
      },
    ]);
    expect(questCatalogOf(result.bundle)!.hints['contract.test_alone']!.a).toEqual([
      { shape: 'point', zone: 'zone.greenhollow', x: 801, z: 654 },
    ]);
    expect(sets!.map(({ id }) => id)).toEqual(['set.test']);
  }, 60_000);

  it('whoever sees a mark can leave it, and only here it takes a share of the health', async () => {
    const at = `${FIGHT} phases.`;
    expect(
      await issuesOf(
        [SPARK, 'cast_time_s: 1.8', 'cast_time_s: 1.5'],
        [BREATH, 'cast_time_s: 3.4', 'cast_time_s: 2'],
        [STOKE, 'interruptible: true', 'ground: { shape: { kind: circle, r: 2 }, at: self }'],
        [MOB, 'xp: 0', 'skills: [skill.test_spark]\nxp: 0'],
      ),
    ).toEqual([
      `${FIGHT} mob: skills of "mob.test_flame" stand in the encounter`,
      `${at}0.moves.0.skills.0: skill "skill.test_spark" must warn for at least 1.64 s (cast_time_s 1.5)`,
      `${at}0.moves.1.skills.0: skill "skill.test_spark" must warn for at least 1.64 s (cast_time_s 1.5)`,
      `${at}0.moves.1.skills.1: skill "skill.test_spark" must warn for at least 1.64 s (cast_time_s 1.5)`,
      `${at}0.special.broken: "skill.test_stoke" is not interruptible`,
      `${at}1.moves.0.skills.0: skill "skill.test_spark" must warn for at least 1.64 s (cast_time_s 1.5)`,
      `${at}1.special.skill: skill "skill.test_breath" must warn for at least 2.04 s (cast_time_s 2)`,
      `${MOB} skills.0: mob skill "skill.test_spark" must warn for at least 1.64 s (cast_time_s 1.5), takes a share of the health, only an encounter may`,
    ]);
  }, 60_000);

  it('stands where somebody gets to, alone in its arena', async () => {
    expect(
      await issuesOf(
        [FIGHT, 'spawn: { at: { x: 801, z: 650 }', 'spawn: { at: { x: 746, z: 626 }'],
        [
          FIGHT,
          'object: { model: fire_bowl, at: { x: 801, z: 654 }',
          'object: { model: fire_bowl, at: { x: 746, z: 626 }',
        ],
        [
          FIGHT,
          'moves: [{ skills: [skill.test_spark] }]',
          'moves: [{ skills: [skill.test_stoke] }]',
        ],
        [BOARD, 'encounter: encounter.test_flame', 'encounter: encounter.nobody'],
      ),
    ).toEqual([
      `${FIGHT} spawn.at: is not walkable or not reachable`,
      `${FIGHT} spawn.at: lies outside of the arena`,
      `${FIGHT} object.at: nobody can stand at it inside of the arena`,
      `${FIGHT} phases.1.moves.0.skills.0: "skill.test_stoke" is no mark on the ground`,
      `${BOARD} boards.0.contracts.0.objective.encounter: unknown encounter "encounter.nobody"`,
    ]);
  }, 60_000);

  it('embers of a daily contract may be asked for, though nothing drops or sells them', async () => {
    const at = 'objective: { id: a, kind: encounter, encounter: encounter.test_flame }';
    const deliver = (item: string) =>
      `objective: { id: a, kind: deliver, item: ${item}, count: 6 }`;
    expect(await issuesOf([BOARD, at, deliver('item.turquoise_ember')])).toEqual([]);
    expect(await issuesOf([BOARD, at, deliver('item.ninth_voice_mace')])).toHaveLength(2);
  }, 60_000);

  it('its bounds are those of the wire', () => {
    expect(ENCOUNTER_WIRE_LIMITS.maxPhases).toBe(ENCOUNTER_LIMITS.maxPhases);
    expect(ENCOUNTER_WIRE_LIMITS.maxIdLength).toBe(ENCOUNTER_LIMITS.maxIdLength);
  });
});

it('a set is worn by its class, one piece a slot, and nobody sells or drops it', async () => {
  const sold = await readFile(join(REAL_CONTENT, 'shops/beacon_arms.yaml'), 'utf8');
  base.set('shops/beacon_arms.yaml', `${sold.trimEnd()}\n  - { item: item.test_helm }\n`);
  const issues = await issuesOf(
    [SETS, 'item.test_cowl', 'item.test_helm'],
    [SETS, 'class.warden: [item.test_helm, ', 'class.warden: [item.ashen_helm, item.test_helm, '],
  );
  base.set('shops/beacon_arms.yaml', sold);
  const never = 'belongs to a set: never';
  expect(issues.filter((issue) => !issue.includes('never dropped'))).toEqual([
    `${SETS} 0.pieces.class.warden.1: two pieces for head`,
    `${SETS} 0.pieces.class.rune_mage.0: class.rune_mage cannot wear item.test_helm`,
    expect.stringMatching(new RegExp(`^shops/beacon_arms.yaml .*item.test_helm ${never} sold`)),
    // The older rule: nothing epic is for sale.
    expect.stringContaining('item.test_helm is epic'),
  ]);
  // The helm of the ashen gear falls in the ash waste.
  expect(issues.join('\n')).toContain(`item.ashen_helm ${never} dropped`);
}, 60_000);

describe('portals', () => {
  // Two yards with a wall between them (columns 10 and 11), an arch in each.
  const cols = 24;
  const rows = 8;
  const runs: number[] = [];
  for (let row = 0; row < rows; row++) runs.push(10, 2, 12);
  const joined = runs.reduce<number[]>((all, run, i) => {
    if (i > 0 && i % 3 === 0) all[all.length - 1]! += run;
    else all.push(run);
    return all;
  }, []);
  const props = [
    { model: 'ruin_arch', x: 2, z: 2 },
    { model: 'ruin_arch', x: 10, z: 2 },
  ];
  const map = {
    ...{ id: 'map.test', width_m: 12, depth_m: 4, props },
    nav: { cols, rows, cell_size_m: 0.5, blocked_runs: joined },
  } as unknown as ZoneMap;
  const up: Portal = {
    id: 'up',
    name_key: 'portal.up.name',
    at: { x: 2, z: 2 },
    use_radius_m: 1.5,
    arrive: { x: 8, z: 2 },
    channel_s: 3,
    requires: { quest: 'quest.test' },
  };
  const down: Portal = {
    ...{ id: 'down', name_key: 'portal.down.name', at: { x: 10, z: 2 } },
    ...{ use_radius_m: 1.5, arrive: { x: 3, z: 2 }, channel_s: 3 },
  };
  const problems = (...portals: Portal[]) => {
    const zone = {
      ...{ id: 'zone.test', map: 'map.test', size: { width: 12, depth: 4 } },
      ...{ spawn_point: { x: 1, z: 1 }, portals },
    } as unknown as Zone;
    const source = { file: 'zones/test.yaml', data: null, lineOf: () => undefined };
    return checkPortals({
      zones: new Map([[zone.id, { value: zone, source }]]),
      maps: new Map([['map.test', map]]),
      quests: new Set(['quest.test']),
    }).map(({ path, message }) => `${path}: ${message}`);
  };

  it('open land no feet reach, and always lead back', () => {
    expect(problems(up, down)).toEqual([]);
    const back = 'portals.0.arrive: no portal without "requires" leads back from where "up" ends';
    expect(problems(up)).toEqual([back]);
    expect(problems(up, { ...down, requires: { quest: 'quest.test' } })).toEqual([back]);
  });

  it('stand under an arch, end on open ground and know their quest', () => {
    expect(
      problems(
        { ...up, at: { x: 4, z: 2 }, requires: { quest: 'quest.other' } },
        { ...down, arrive: { x: 5.25, z: 2 } },
      ),
    ).toEqual([
      'portals.0.requires.quest: unknown quest reference "quest.other"',
      'portals.0.at: no "ruin_arch" within 1 m of "up" in map.test',
      'portals.0.arrive: no portal without "requires" leads back from where "up" ends',
      'portals.1.arrive: "down" ends on closed ground',
    ]);
  });

  it('the guide of the client names them, and says nothing in a zone without', async () => {
    const result = await checkContent(REAL_CONTENT);
    if (!result.ok) throw new Error('the real content is broken');
    const { zones, balance } = result.bundle;
    const zone = zones['zone.greenhollow']!;
    const portalsOf = (portals: Portal[] | undefined) =>
      worldGuideOf({ zones: { [zone.id]: { ...zone, portals } }, balance }).zones[zone.id];
    expect(portalsOf(undefined)).not.toHaveProperty('portals');
    expect(portalsOf([up])!.portals).toEqual([
      {
        ...{ id: 'up', nameKey: 'portal.up.name', x: 2, z: 2, useRadiusM: 1.5 },
        ...{ arrive: { x: 8, z: 2 }, quest: 'quest.test' },
      },
    ]);
  });
});
