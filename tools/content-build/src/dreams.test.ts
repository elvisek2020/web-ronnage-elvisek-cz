/**
 * V1 „První sen“ (ADR 0096, docs/milestones/V1.md): crusts, floods, the warm place and an encounter that sleeps, over a copy of the real content.
 * `DREAM` is the dream of U Hlásky as the design measured it (`_docs/design-2026-12-27/vyhen`, §4 and §5): lane RULES starts from these files.
 */
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { encounterGuideOf } from '@ronnage/content-schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkContent } from './index';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');
const FIGHT = 'encounters/test_dream.yaml';
const MOB = 'mobs/test_dream.yaml';
const FALL = 'skills/test_dream_fall.yaml';
const GLOW = 'skills/test_dream_glow.yaml';
const LONG = 'skills/test_dream_glow_long.yaml';
const BALANCE = 'balance.yaml';
const CRUSTS = '  crusts: { breaks_m: 2.5, clods: { r: 3, near_m: 6, hop_m: 2 } }\n';

const skill = (name: string, castS: number, ground: string, share: number) => `
id: skill.test_dream_${name}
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
ground: ${ground}
effects: [{ kind: damage, school: magic, power: 0, scaling: 0, hp_share: ${share} }]
`;
const flood = (s: number) =>
  `{ shape: { kind: flood, r: 30 }, at: self, glow: { hazard: ember, hp_pct_per_s: 0.04, s: ${s}, carries_s: 4 } }`;

const DREAM: Record<string, string> = {
  [FALL]: skill(
    'fall',
    1.8,
    '{ shape: { kind: circle, r: 3 }, at: target, hardens: { r: 3, s: 45, most: 5 } }',
    0.2,
  ),
  [GLOW]: skill('glow', 3.4, flood(4), 0.18),
  [LONG]: skill('glow_long', 3.4, flood(8), 0.18),
  [MOB]: `
id: mob.test_dream
name_key: mob.ash_master.name
level: 20
appearance: { model: fox, color: '#2a2422', scale: 1.3 }
stats: { hp: 3400, mp: 0, patk: 55, pdef: 75, matk: 53, mdef: 45, atk_speed: 0.7, move_speed: 3.8, attack_range: 2.4 }
ai: { type: passive, aggro_range: 0, leash_range: 40, leash_reset: true }
xp: 0
sp: 0
respawn_s: 60
hazard_proof: [ember]
`,
  [FIGHT]: `
id: encounter.test_dream
name_key: mob.ash_master.name
zone: zone.greenhollow
mob: mob.test_dream
arena: { center: { x: 817, z: 776 }, radius: 13 }
spawn: { at: { x: 817, z: 772 }, face: { x: 817, z: 776 } }
object: { model: warm_ground, at: { x: 817, z: 776 }, use_radius_m: 3 }
asleep: true
prelude_s: 4
phases:
  - id: dozes
    name_key: mob.ash_master.name
    until_hp: 0.6
    every_s: 7
    moves:
      [
        { skills: [skill.test_dream_fall, skill.test_dream_fall], gap_s: 0.4 },
        { skills: [skill.test_dream_fall] },
        { skills: [skill.test_dream_glow] },
      ]
  - id: turns
    name_key: mob.ash_master.name
    until_hp: 0
    every_s: 7
    moves:
      [
        { skills: [skill.test_dream_fall, skill.test_dream_fall], gap_s: 0.4 },
        { skills: [skill.test_dream_fall] },
        { skills: [skill.test_dream_glow_long] },
      ]
limit_s: 420
absent_s: 20
max_running: 8
`,
};

let dir: string;
const files = new Map<string, string>(Object.entries(DREAM));

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ronnage-v1-'));
  await cp(REAL_CONTENT, dir, { recursive: true, filter: (src) => !src.includes('/dist') });
  const balance = await readFile(join(REAL_CONTENT, BALANCE), 'utf8');
  const way = '  max_way_out_m: 8\n';
  expect(balance).toContain(way);
  files.set(BALANCE, balance.includes('  crusts:') ? balance : balance.replace(way, way + CRUSTS));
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

describe('the dream of U Hlásky', () => {
  it('is free ground of the real map; the client hears that it sleeps', async () => {
    const result = await check();
    expect(result.issues).toEqual([]);
    if (!result.ok) return;
    const guide = encounterGuideOf(result.bundle.encounters);
    expect(guide.filter(({ asleep }) => asleep).map(({ id }) => id)).toContain(
      'encounter.test_dream',
    );
    expect(guide.find(({ id }) => id === 'encounter.test_dream')?.object).toEqual({
      ...{ model: 'warm_ground', x: 817, z: 776, useRadiusM: 3 },
    });
    expect(guide.find(({ id }) => id === 'encounter.kept_flame')).not.toHaveProperty('asleep');
  });

  it('warns long enough to reach a crust, and one flood is never the end', async () => {
    const at = `${FIGHT} phases.`;
    expect(
      await issuesOf(
        [GLOW, 'cast_time_s: 3.4', 'cast_time_s: 2.2'],
        [LONG, 'hp_share: 0.18', 'hp_share: 0.2'],
      ),
    ).toEqual([
      `${at}0.moves.2.skills.0: skill "skill.test_dream_glow" must warn for at least 2.24 s (cast_time_s 2.2)`,
      `${at}1.moves.2.skills.0: skill "skill.test_dream_glow_long" takes 52 % of the health in one flood (at most 50)`,
    ]);
  });

  it('needs the rules of crusts, a ground with words, and an encounter', async () => {
    expect(await issuesOf([BALANCE, CRUSTS, ''], [GLOW, 'hazard: ember', 'hazard: lava'])).toEqual(
      expect.arrayContaining([
        `${FALL} ground: crusts and floods need balance.marks.crusts`,
        `${GLOW} ground: crusts and floods need balance.marks.crusts`,
        `${GLOW} ground.glow.hazard: unknown ground "lava" (balance.hazards)`,
      ]),
    );
    const open = await issuesOf([
      'mobs/ash_master.yaml',
      'skills: [',
      'skills: [skill.test_dream_glow, ',
    ]);
    expect(open.join('\n')).toContain(
      'leaves a crust or floods the ground, only a mark of an encounter may',
    );
  });

  it('nobody has to finish what only staff may begin', async () => {
    const quests = 'quests/foreign_fire.yaml';
    const objective = 'encounter: encounter.kept_flame';
    expect(await issuesOf([quests, objective, 'encounter: encounter.test_dream'])).toEqual([
      expect.stringContaining('"encounter.test_dream" is asleep: nobody could finish this'),
    ]);
  });
});
