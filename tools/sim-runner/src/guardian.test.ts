/**
 * R2.4 (docs/milestones/R2.md §25): is the guardian on Černá Hláska a good fight? Real content, GAME_MODULES and hands, on the top of the
 * mountain, level 20 in the best gear of the shops with five grand draughts, nobody else around. Whoever reads the
 * ground wins it alone with both classes, whoever does not look has no chance. When the numbers move out of the bands, change the
 * content, never the bands.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import { encounterSkillsOf, type ContentBundle } from '@ronnage/content-schema';
import {
  ENCOUNTERS_COMMANDS,
  encounterFighters,
  findPlayerEntity,
  GAME_MODULES,
  HazardShelter,
  Health,
  PRESENCE_COMMANDS,
  registerEncounterNeed,
  type EntityId,
} from '@ronnage/sim';
import { createTestSimulation } from '@ronnage/sim/testing';
import type { AnswerNow } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { HANDS } from './duel';
import { createEncounterInvariants } from './encounter-invariants';
import { guardianFight, type GuardianFight } from './guardian';

const ENCOUNTER = 'encounter.kept_flame';
const SEEDS = Array.from({ length: 50 }, (_, i) => i + 1);
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
});

const fights = (classId: string, dodge: number, answer?: AnswerNow): GuardianFight[] =>
  SEEDS.map((seed) =>
    guardianFight({
      ...{ content, encounterId: ENCOUNTER, classId, seed, dodge },
      ...(answer ? { answer } : {}),
      ...{ level: 20, gear: 'beacon', draughts: 5 },
    }),
  );
const wonOf = (all: GuardianFight[]) => all.filter(({ result }) => result === 'won');
const lineOf = (all: GuardianFight[]) =>
  JSON.stringify({
    won: wonOf(all).length,
    seconds: Math.round(mean(all.map(({ seconds }) => seconds))),
    phase: mean(all.map(({ phase }) => phase)),
    drunk: mean(all.map(({ drunk }) => drunk)),
    marked: mean(all.map(({ marked }) => marked)),
    marks: mean(all.map(({ marks }) => marks)),
    broken: mean(all.map(({ broken }) => broken)),
  });

// The upper two were 0.7 and 0.15 with 5 300 health; the owner of the game wanted him to last less (note 57431180, 27 December).
const BANDS = [
  { dodge: 0.8, atLeast: 0.8, atMost: 1 },
  { dodge: 0.65, atLeast: 0, atMost: 0.92 },
  { dodge: 0.4, atLeast: 0, atMost: 0.36 },
];

describe.each(Object.keys(HANDS))('the guardian against %s', (classId) => {
  it.each(BANDS)(
    'leaves $dodge of the marks: wins $atLeast to $atMost',
    ({ dodge, atLeast, atMost }) => {
      const all = fights(classId, dodge);
      const share = wonOf(all).length / all.length;
      expect(share, lineOf(all)).toBeGreaterThanOrEqual(atLeast);
      expect(share, lineOf(all)).toBeLessThanOrEqual(atMost);
    },
  );

  it('nothing hits whoever leaves every mark in time: none of them is unfair, and it is no long evening', () => {
    const all = fights(classId, 1);
    expect(all.map(({ marked }) => marked)).toEqual(all.map(() => 0));
    expect(wonOf(all).length, lineOf(all)).toBe(all.length);
    // Sees all three phases with every blow, and nobody needs the hurry after six minutes.
    for (const { phase, seconds, stokes, marks } of all) {
      expect(phase).toBe(3);
      expect(stokes).toBeGreaterThan(0);
      expect(marks).toBeGreaterThan(10);
      expect(seconds).toBeGreaterThan(80);
      expect(seconds).toBeLessThan(330);
    }
  });
});

// R3: an answer changes the hands, not the fight. With the first button and with all three, in the same bands; the closest one is Blesk, who
// wins 86 of a hundred leaving 0.65.
describe.each(
  Object.keys(HANDS).flatMap((classId) =>
    (['stay', 'go'] as const).flatMap((answer) =>
      [1, 3].map((rank) => ({ classId, answer, rank })),
    ),
  ),
)('R3: the guardian against $classId who answers $answer, rank $rank', ({ classId, ...answer }) => {
  it.each(BANDS)('leaves $dodge of the marks: wins $atLeast to $atMost', (band) => {
    const all = fights(classId, band.dodge, answer);
    const share = wonOf(all).length / all.length;
    expect(share, lineOf(all)).toBeGreaterThanOrEqual(band.atLeast);
    expect(share, lineOf(all)).toBeLessThanOrEqual(band.atMost);
  });

  it('no mark takes any health from whoever answers all of them, and it is no long evening', () => {
    const all = fights(classId, 1, answer);
    // Hradba stands in some of them on purpose, so the health counts, not the marks.
    expect(all.map(({ taken }) => taken.marks)).toEqual(all.map(() => 0));
    expect(wonOf(all).length, lineOf(all)).toBe(all.length);
    for (const { phase, seconds, marked } of all) {
      expect(phase).toBe(3);
      expect(seconds).toBeGreaterThan(80);
      expect(seconds).toBeLessThan(330);
      if (classId !== 'class.warden' || answer.answer !== 'stay') expect(marked).toBe(0);
    }
  });
});

it('three draughts are enough for a warden who leaves every mark; the five of Ignác (`quest.last_ember`) are for all others', () => {
  const all = SEEDS.slice(0, 15).map((seed) =>
    guardianFight({
      ...{ content, encounterId: ENCOUNTER, classId: 'class.warden', seed, dodge: 1 },
      ...{ level: 20, gear: 'beacon', draughts: 3 },
    }),
  );
  expect(wonOf(all).length, lineOf(all)).toBe(all.length);
});

it('nobody falls from full health by two marks in a row, not even with the last breath', () => {
  const shares = encounterSkillsOf(content.encounters![ENCOUNTER]!)
    .flatMap((id) => content.skills[id]!.effects)
    .flatMap((effect) => (effect.kind === 'damage' ? [effect.hp_share ?? 1] : []))
    .sort((a, b) => b - a);
  expect(shares.length).toBeGreaterThan(3);
  expect(shares[0]! + shares[1]!).toBeLessThan(0.8);
});

it('eight fight on the same ground at once, each his own, and the ninth waits for a place', () => {
  const encounter = content.encounters![ENCOUNTER]!;
  const zone = { ...content.zones[encounter.zone]!, spawns: [] };
  const sim = createTestSimulation({
    modules: GAME_MODULES,
    content: { ...content, zones: { ...content.zones, [zone.id]: zone } },
  });
  const { world } = sim;
  registerEncounterNeed(world, () => true);
  const { x, z } = encounter.object.at;
  const people = Array.from({ length: encounter.max_running + 1 }, (_, i): EntityId => {
    const characterId = `hero-${i}`;
    const position = { x: x + 2.5 * Math.sin(i * 0.7), z: z + 2.5 * Math.cos(i * 0.7), heading: 0 };
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        ...{ characterId, name: characterId, classId: 'class.warden', zoneId: zone.id, position },
        progress: { level: 20, xp: 0, sp: 0 },
      },
    });
    sim.step();
    const entity = findPlayerEntity(world, characterId)!;
    world.remove(entity, HazardShelter);
    return entity;
  });
  const start = (actor: EntityId) => {
    sim.enqueue({ type: ENCOUNTERS_COMMANDS.start, actor, payload: { id: ENCOUNTER } });
    const { result } = sim.step().commands[0]!;
    return result.ok ? 'ok' : result.reason;
  };
  expect(people.map(start)).toEqual([...people.slice(1).map(() => 'ok'), 'busy']);
  const own = new Map(encounterFighters(world).map(({ fighter, mob }) => [mob, fighter]));
  const strangers: string[] = [];
  const struck = new Set<EntityId>();
  sim.bus.on('vitals.damaged', ({ entity, source }) => {
    struck.add(entity);
    if (source === null || own.get(source) !== entity) strangers.push(`#${entity} by ${source}`);
  });
  sim.bus.on('marks.ended', ({ source, hit }) => {
    for (const entity of hit) {
      if (own.get(source) !== entity) strangers.push(`#${entity} in a mark of #${source}`);
    }
  });
  const invariants = createEncounterInvariants(sim.content);
  // They only stand there, one over the other in every mark.
  for (let i = 0; i < 300; i++) {
    for (const entity of people) {
      const health = world.require(entity, Health);
      world.add(entity, Health, { ...health, hp: health.maxHp });
    }
    const report = sim.step();
    for (const invariant of invariants) expect(invariant.check(sim, report)).toBeNull();
  }
  expect(strangers).toEqual([]);
  expect([...struck].sort((a, b) => a - b)).toEqual(people.slice(0, -1));
  sim.enqueue({ type: ENCOUNTERS_COMMANDS.cancel, actor: null, payload: { entity: people[0] } });
  sim.step();
  expect(start(people.at(-1)!)).toBe('ok');
});
