/**
 * HN „Nikdo“ and PV1 „Naslouchač“ (ADR 0103, docs/milestones/HN-PV1.md): a skin, a hush, ropes, marks out of the walls, counted draughts and the level of the
 * caller, over a copy of the real content. `NOBODY` and `LISTENER` are the two fights as the designs measured them (§8 of the castle, §6 of Podvěží) at
 * their places on the top of Hláska: their lanes start from these files, with the ids of the milestone and texts of their own.
 */
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ENCOUNTER_LIMITS, encounterGuideOf, encounterSkillsOf } from '@ronnage/content-schema';
import { ENCOUNTER_WIRE_LIMITS, QUEST_LIMITS } from '@ronnage/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkContent } from './index';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');
const HN = 'encounters/test_nobody.yaml';
const PV = 'encounters/test_listener.yaml';
const HALBERDS = 'skills/test_nobody_halberds.yaml';
const WAVE = 'skills/test_stag_wave.yaml';
const STOMP = 'skills/test_stag_stomp.yaml';
const LAMP = 'skills/test_nobody_lamp.yaml';
const STAG = 'mobs/test_listener.yaml';

const skill = (id: string, castS: number, ground: string | null, share: number) => `
id: skill.${id}
name_key: skill.ash_pillar.name
desc_key: skill.ash_pillar.desc
icon: embers
vfx: arcane
level_required: 1
mp_cost: 0
cooldown_s: 0
cast_time_s: ${castS}
range_m: 40
target: enemy
${ground === null ? '' : `ground: ${ground}\n`}effects: [{ kind: damage, school: physical, power: 0, scaling: 0, hp_share: ${share} }]
`;

interface Row {
  level: number;
  hp: number;
  patk: number;
  pdef: number;
  mdef: number;
}
const mob = (id: string, row: Row, speed: number, reach: number) => `
id: mob.${id}
name_key: mob.ash_master.name
level: ${row.level}
appearance: { model: boar, color: '#8a8f94', scale: 2 }
stats: { hp: ${row.hp}, mp: 0, patk: ${row.patk}, pdef: ${row.pdef}, matk: 0, mdef: ${row.mdef}, atk_speed: 0.7, move_speed: ${speed}, attack_range: ${reach} }
ai: { type: passive, aggro_range: 0, leash_range: 40, leash_reset: true }
xp: 0
sp: 0
respawn_s: 60
`;
const rowsOf = (rows: readonly Row[]) =>
  rows
    .map(
      ({ level, hp, patk, pdef, mdef }) =>
        `  - { level: ${level}, hp: ${hp}, patk: ${patk}, pdef: ${pdef}, mdef: ${mdef} }`,
    )
    .join('\n');
const levels = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** Castle §8: health 42 × (34 + 1.4 L), from 20 on 0.92 of it (gear of the shops), magic defence by level. */
const NOBODY_ROWS: Row[] = levels(16, 23).map((level) => ({
  level,
  hp: Math.round(42 * (34 + 1.4 * level) * (level >= 20 ? 0.92 : 1)),
  patk: Math.round(0.7 * (3.1 * level - 6)),
  pdef: Math.round(1.4 * (3 + 2.4 * level)),
  mdef: Math.round((level <= 17 ? 0.8 : level <= 20 ? 0.95 : 1.15) * (3 + 2 * level)),
}));
/** Podvěží §6.3: the row of health follows the gear of the shops, every level has its own number. */
const STAG_HP = [
  2000, 2000, 2250, 2250, 2200, 2250, 3050, 3050, 3000, 3200, 3800, 3700, 4150, 4150, 4150, 4000,
];
const LISTENER_ROWS: Row[] = levels(8, 23).map((level, i) => ({
  level,
  hp: STAG_HP[i]!,
  patk: Math.round(0.95 * (5 + 2.4 * level)),
  pdef: Math.round(1.1 * (3 + 2.4 * level)),
  mdef: Math.round((0.4 + 0.007 * (level - 8)) * (3 + 2.4 * level)),
}));
const at20 = (rows: readonly Row[]) => rows.find(({ level }) => level === 20)!;

const NOBODY: Record<string, string> = {
  'skills/test_nobody_sweep.yaml': skill(
    'test_nobody_sweep',
    2,
    '{ shape: { kind: cone, r: 7, deg: 110 }, at: self }',
    0.36,
  ),
  'skills/test_nobody_thrust.yaml': skill(
    'test_nobody_thrust',
    1.9,
    '{ shape: { kind: line, len: 20, w: 3 }, at: self }',
    0.36,
  ),
  'skills/test_nobody_stamp.yaml': skill(
    'test_nobody_stamp',
    1.8,
    '{ shape: { kind: circle, r: 3 }, at: target }',
    0.34,
  ),
  // Four metres into the room. On the open top there is no wall behind them, so they are wider to the outside than a room would show.
  [HALBERDS]: skill(
    'test_nobody_halberds',
    2.4,
    '{ shape: { kind: line, len: 28, w: 10 }, at: self }',
    0.42,
  ),
  [LAMP]: skill('test_nobody_lamp', 0, null, 0.03),
  'mobs/test_nobody.yaml': mob('test_nobody', at20(NOBODY_ROWS), 4, 2.4),
  [HN]: `
id: encounter.test_nobody
name_key: mob.ash_master.name
zone: zone.greenhollow
mob: mob.test_nobody
arena: { center: { x: 746, z: 597.5 }, radius: 14 }
spawn: { at: { x: 746, z: 596.5 }, face: { x: 746, z: 601.5 } }
object: { model: armour_stand, at: { x: 746, z: 597 }, use_radius_m: 2.5 }
asleep: true
draughts: 3
level: caller
levels:
${rowsOf(NOBODY_ROWS)}
skin: { takes: 0.2, opened: { s: 10, takes: 1, kneel_s: 3 } }
drops:
  model: chandelier
  skill: skill.test_nobody_lamp
  r: 3.3
  use_radius_m: 1
  pull_s: 0.8
  fall_s: 0.6
  again_s: 20
  slips_s: 6
  places:
    - { id: test_nobody_west, at: { x: 738.5, z: 599.5 }, rope: { x: 738.5, z: 603.7 } }
    - { id: test_nobody_middle, at: { x: 746, z: 595.5 }, rope: { x: 746, z: 591.3 } }
    - { id: test_nobody_east, at: { x: 753.5, z: 599.5 }, rope: { x: 753.5, z: 603.7 } }
prelude_s: 4
phases:
  - id: guards
    name_key: mob.ash_master.name
    until_hp: 0.65
    every_s: 7.5
    moves: [{ skills: [skill.test_nobody_sweep] }, { skills: [skill.test_nobody_thrust] }]
  - id: calls
    name_key: mob.ash_master.name
    until_hp: 0.3
    every_s: 7.5
    moves:
      [
        { skills: [skill.test_nobody_stamp, skill.test_nobody_stamp], gap_s: 0.3 },
        { skills: [skill.test_nobody_sweep] },
        { skills: [skill.test_nobody_thrust] },
      ]
    special: &walls
      skill: skill.test_nobody_halberds
      first_s: 3
      every_s: 21
      from:
        - { at: { x: 732, z: 589.5 }, face: { x: 746, z: 589.5 } }
        - { at: { x: 732, z: 605.5 }, face: { x: 746, z: 605.5 } }
  - id: gropes
    name_key: mob.ash_master.name
    until_hp: 0
    every_s: 6.5
    moves:
      [
        { skills: [skill.test_nobody_thrust] },
        { skills: [skill.test_nobody_stamp, skill.test_nobody_stamp], gap_s: 0.3 },
        { skills: [skill.test_nobody_sweep] },
      ]
    special: *walls
limit_s: 480
absent_s: 20
max_running: 8
`,
};

const hush = (firstS: number) =>
  `{ first_s: ${firstS}, every_s: 20, hush: { fade_s: 2, listen_s: 2.5, forgive_s: 0.3, wave: skill.test_stag_wave } }`;
const LISTENER: Record<string, string> = {
  [STOMP]: skill('test_stag_stomp', 2, '{ shape: { kind: circle, r: 3.5 }, at: target }', 0.33),
  'skills/test_stag_antlers.yaml': skill(
    'test_stag_antlers',
    2,
    '{ shape: { kind: cone, r: 8, deg: 100 }, at: self }',
    0.33,
  ),
  'skills/test_stag_echo.yaml': skill(
    'test_stag_echo',
    1.9,
    '{ shape: { kind: circle, r: 3 }, at: target }',
    0.33,
  ),
  [WAVE]: skill('test_stag_wave', 0, null, 0.36),
  [STAG]: mob('test_listener', at20(LISTENER_ROWS), 3.6, 2.6),
  [PV]: `
id: encounter.test_listener
name_key: mob.ash_master.name
zone: zone.greenhollow
mob: mob.test_listener
arena: { center: { x: 746, z: 604 }, radius: 17 }
spawn: { at: { x: 757, z: 600 }, face: { x: 746, z: 604 } }
object: { model: stone_stag, at: { x: 757, z: 600 }, use_radius_m: 3 }
asleep: true
draughts: 3
level: caller
levels:
${rowsOf(LISTENER_ROWS)}
skin: { takes: 0.45, opened: { s: 12, takes: 1.15, kneel_s: 3, shuts_on_mark: true } }
prelude_s: 4
phases:
  - id: listens
    name_key: mob.ash_master.name
    until_hp: 0.7
    every_s: 8
    moves: [{ skills: [skill.test_stag_stomp] }]
    special: ${hush(6)}
  - id: repeats
    name_key: mob.ash_master.name
    until_hp: 0.35
    every_s: 8
    moves:
      [
        { skills: [skill.test_stag_antlers] },
        { skills: [skill.test_stag_echo, skill.test_stag_echo], gap_s: 0.4 },
      ]
    special: ${hush(8)}
  - id: answers
    name_key: mob.ash_master.name
    until_hp: 0
    every_s: 7
    moves:
      [
        { skills: [skill.test_stag_echo, skill.test_stag_echo], gap_s: 0.4 },
        { skills: [skill.test_stag_antlers] },
        { skills: [skill.test_stag_stomp] },
      ]
    special: ${hush(5)}
limit_s: 480
absent_s: 20
max_running: 8
`,
};

let dir: string;
const files = new Map<string, string>(Object.entries({ ...NOBODY, ...LISTENER }));

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ronnage-trials-'));
  await cp(REAL_CONTENT, dir, { recursive: true, filter: (src) => !src.includes('/dist') });
});
afterAll(() => rm(dir, { recursive: true, force: true }));

type Edit = readonly [file: string, from: string, to: string];
async function check(edits: readonly Edit[] = []) {
  const now = new Map(files);
  for (const [file, from, to] of edits) {
    const text = now.get(file) ?? (await readFile(join(REAL_CONTENT, file), 'utf8'));
    expect(text, file).toContain(from);
    now.set(file, text.replace(from, to));
  }
  for (const [file, text] of now) await writeFile(join(dir, file), text, 'utf8');
  const result = await checkContent(dir);
  for (const [file] of edits)
    if (!files.has(file)) await cp(join(REAL_CONTENT, file), join(dir, file));
  return result;
}
const issuesOf = async (...edits: Edit[]) =>
  (await check(edits)).issues.map(({ file, path, message }) => `${file} ${path}: ${message}`);

/** Of a fight that does not load its skills are orphans too: only what is said of the fight itself. */
const fightIssuesOf = async (...edits: Edit[]) =>
  (await issuesOf(...edits)).filter((issue) => issue.startsWith('encounters/'));

describe('the two trials on the top of Hláska', () => {
  it('stand on free ground of the real map, and the client hears what their rules need', async () => {
    const result = await check();
    expect(result.issues).toEqual([]);
    if (!result.ok) return;
    const { encounters } = result.bundle;
    const guide = encounterGuideOf(encounters);
    const nobody = guide.find(({ id }) => id === 'encounter.test_nobody')!;
    expect(nobody).toMatchObject({
      ...{ asleep: true, draughts: 3 },
      skin: { opensMs: 10_000, kneelsMs: 3000, shutsOnMark: false },
      drops: { model: 'chandelier', r: 3.3, useRadiusM: 1, pullMs: 800 },
    });
    expect(nobody.drops!.places[0]).toEqual({
      ...{ id: 'test_nobody_west', x: 738.5, z: 599.5 },
      rope: { x: 738.5, z: 603.7 },
    });
    expect(nobody).not.toHaveProperty('hush');
    expect(guide.find(({ id }) => id === 'encounter.test_listener')).toMatchObject({
      hush: { fadeMs: 2000, listenMs: 2500, forgiveMs: 300 },
      skin: { opensMs: 12_000, kneelsMs: 3000, shutsOnMark: true },
    });
    // Nothing new about a fight without such rules.
    for (const key of ['draughts', 'skin', 'drops', 'hush'])
      expect(guide.find(({ id }) => id === 'encounter.kept_flame')).not.toHaveProperty(key);
    expect(encounterSkillsOf(encounters!['encounter.test_nobody']!)).toContain(
      'skill.test_nobody_lamp',
    );
    expect(encounterSkillsOf(encounters!['encounter.test_listener']!)).toContain(
      'skill.test_stag_wave',
    );
  });

  it('a blow nobody casts is instant, one, and a share of the health', async () => {
    const cast = await issuesOf([WAVE, 'cast_time_s: 0', 'cast_time_s: 1\ninterruptible: true']);
    expect(cast.length).toBeGreaterThan(0);
    const plain = await issuesOf([
      LAMP,
      'power: 0, scaling: 0, hp_share: 0.03',
      'power: 50, scaling: 0',
    ]);
    expect(plain).toEqual([
      `${HN} drops.skill: skill "skill.test_nobody_lamp" must be one blow at an enemy that takes a share of the health (hp_share)`,
    ]);
    // Nobody lists it but an encounter.
    const open = await issuesOf([
      'mobs/ash_master.yaml',
      'skills: [',
      'skills: [skill.test_stag_wave, ',
    ]);
    expect(open.join('\n')).toContain('takes a share of the health, only an encounter may');
  });

  it('nobody has to stand still on burning ground', async () => {
    const burns = 'at: target, leaves: { hazard: ember, s: 3 } }';
    expect(await issuesOf([STOMP, 'at: target }', burns])).toEqual([
      `${PV} phases: "skill.test_stag_stomp" leaves burning ground, and there is a hush: nobody can stand still`,
    ]);
  });

  it('ropes hang where one can stand, with ids of their own; marks out of a wall are plain ones', async () => {
    expect(
      await issuesOf(
        [HN, 'rope: { x: 738.5, z: 603.7 }', 'rope: { x: 720, z: 580 }'],
        [HN, 'at: { x: 746, z: 595.5 }', 'at: { x: 746, z: 580 }'],
        [HN, 'test_nobody_east', 'dvorek_lamps'],
        [HALBERDS, 'at: self', 'at: self, hardens: { r: 3, s: 5, most: 2 }'],
      ),
    ).toEqual(
      expect.arrayContaining([
        `${HN} drops.places.0.rope: nobody can stand at it inside of the arena`,
        `${HN} drops.places.1.at: lies outside of the arena`,
        `${HN} drops.places.2.id: "dvorek_lamps" is an object of a quest or a lamp already`,
        `${HN} phases.1.special.from: "skill.test_nobody_halberds" has to be a mark with at: self that leaves no crust`,
      ]),
    );
    const twice = await fightIssuesOf([HN, 'test_nobody_east', 'test_nobody_west']);
    expect(twice).toEqual([`${HN} drops.places.2.id: duplicate place "test_nobody_west"`]);
  });

  it('every level up to the highest has a row, and the template is one of them', async () => {
    const row = rowsOf([LISTENER_ROWS.at(-1)!]);
    expect(await issuesOf([PV, `${row}\n`, ''])).toEqual([
      `${PV} levels: end at level 22, the game goes to 23`,
    ]);
    const gap = await fightIssuesOf([PV, `${rowsOf([LISTENER_ROWS[3]!])}\n`, '']);
    expect(gap[0]).toBe(`${PV} levels.3.level: must be 11, one row for each level`);
    expect(await issuesOf([STAG, 'hp: 4150', 'hp: 4151'])).toEqual([
      `${PV} levels: "mob.test_listener" has to be one of the rows, level and numbers`,
    ]);
    expect(await fightIssuesOf([PV, 'level: caller\n', ''])).toEqual([
      `${PV} levels: belongs to level: caller`,
    ]);
  });

  it('a skin has something that opens it, a hush a skin, a special one thing', async () => {
    const skin =
      'skin: { takes: 0.45, opened: { s: 12, takes: 1.15, kneel_s: 3, shuts_on_mark: true } }\n';
    expect(await fightIssuesOf([PV, skin, ''])).toEqual([
      `${PV} skin: a hush and a drop open a skin, there is none`,
    ]);
    expect(await fightIssuesOf([PV, `    special: ${hush(8)}\n`, ''])).toEqual([
      `${PV} phases.1.special: nothing opens the skin here`,
    ]);
    expect(
      await fightIssuesOf([PV, 'first_s: 8,', 'first_s: 8, skill: skill.test_stag_stomp,']),
    ).toEqual([`${PV} phases.1.special.skill: needs a skill or a hush`]);
  });
});

it('the wire has room for what the content may have', () => {
  expect(ENCOUNTER_WIRE_LIMITS.maxDrops).toBe(ENCOUNTER_LIMITS.maxDrops);
  expect(QUEST_LIMITS.maxObjectIdLength).toBe(ENCOUNTER_LIMITS.maxDropIdLength);
});
