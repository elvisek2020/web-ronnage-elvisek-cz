import { expect, it } from 'vitest';
import {
  contextOf,
  createTestSimulation,
  createTestSkill,
  createWorldTestContent,
  createWorldTestSimulation,
  runTicks,
  spawnWorldPlayer,
  TEST_MARK_RULES,
  WORLD_TEST_CLASS_ID,
  WORLD_TEST_MODULES,
} from '../../testing';
import { autoAttackTargetOf, startAutoAttack } from '../combat';
import { letGoOf } from '../ai';
import { Private } from '../presence';
import { useSkill } from '../skills';
import { Position } from '../spatial';
import { spawnMobAt } from '../spawn';
import { isPortalOpen, registerPortalGate } from '../travel';
import { applyDamage, Health } from '../vitals';
import { aoiModule, mayMeet, visibleTo } from './index';
import { hiddenByCharacter } from './queries';

it('R2.4: whoever is private meets its characters and what is theirs, nobody else', () => {
  const sim = createWorldTestSimulation();
  const { world } = sim;
  const alfa = spawnWorldPlayer(sim, 'char-a', { x: 50, z: 50 });
  const beta = spawnWorldPlayer(sim, 'char-b', { x: 51, z: 50 });
  const boar = world.createEntity();
  const own = (characterId: string) => {
    const entity = world.createEntity();
    world.add(entity, Private, { characterIds: [characterId] });
    return entity;
  };
  const [guardian, mark, other] = [own('char-a'), own('char-a'), own('char-b')];
  const pairs: [a: number, b: number, meet: boolean][] = [
    [alfa, beta, true],
    [alfa, boar, true],
    [alfa, guardian, true],
    [guardian, mark, true],
    [guardian, guardian, true],
    [beta, guardian, false],
    [boar, guardian, false],
    [guardian, other, false],
    [beta, other, true],
  ];
  for (const [a, b, meet] of pairs)
    expect([mayMeet(world, a, b), mayMeet(world, b, a)], `${a} ${b}`).toEqual([meet, meet]);
  // The same question for the whole picture of a tick at once.
  const hiddenOf = hiddenByCharacter(world, [guardian, mark, other]);
  expect([alfa, beta, boar].map(hiddenOf)).toEqual([[guardian, mark], [other], []]);
});

it('R2.4: a portal with a quest stays shut until somebody answers for it', () => {
  const sim = createWorldTestSimulation();
  const player = spawnWorldPlayer(sim, 'char-a', { x: 50, z: 50 });
  const up = { requires: { quest: 'quest.last_ember' } } as const;
  const ctx = contextOf(sim);
  expect([isPortalOpen(ctx, player, {}), isPortalOpen(ctx, player, up)]).toEqual([true, false]);
  registerPortalGate(
    sim.world,
    (_ctx, entity, quest) => entity === player && quest === 'quest.last_ember',
  );
  expect(isPortalOpen(ctx, player, up)).toBe(true);
  expect(isPortalOpen(ctx, player, { requires: { quest: 'quest.other' } })).toBe(false);
});

const WORLD = { modules: [aoiModule, ...WORLD_TEST_MODULES] };
const MOB = 'mob.test_brute';

it('R2.4: only its characters have it in sight, as far as anything else, and it is gone for them like anything else', () => {
  const sim = createTestSimulation({ ...WORLD, content: createWorldTestContent() });
  const { world } = sim;
  const alfa = spawnWorldPlayer(sim, 'char-a', { x: 50, z: 50 });
  const beta = spawnWorldPlayer(sim, 'char-b', { x: 51, z: 50 });
  const place = { zoneId: 'zone.test_world', x: 53, z: 50 };
  const mob = spawnMobAt(contextOf(sim), { templateId: MOB, ...place })!;
  world.add(mob, Private, { characterIds: ['char-a'] });
  const entered: number[] = [];
  const left: number[] = [];
  sim.bus.on('aoi.entered', ({ observer, entity }) => {
    if (entity === mob) entered.push(observer);
  });
  sim.bus.on('aoi.left', ({ observer, entity }) => {
    if (entity === mob) left.push(observer);
  });
  runTicks(sim, 2);
  expect(visibleTo(world, alfa)).toEqual([alfa, beta, mob]);
  expect(visibleTo(world, beta)).toEqual([alfa, beta]);
  world.add(alfa, Position, { x: 180, z: 180, heading: 0 });
  runTicks(sim, 1);
  expect(visibleTo(world, alfa)).toEqual([alfa]);
  expect([entered, left]).toEqual([[alfa], [alfa]]);
});

it('R2.4: no blow, jump, shout, trap or call to arms finds a private creature of somebody else', () => {
  const content = createWorldTestContent();
  const area = { kind: 'circle', r: 6, max_targets: 5 } as const;
  const damage = {
    kind: 'damage',
    school: 'physical',
    power: 1,
    scaling: 0,
    on: 'target',
  } as const;
  const skills = [
    createTestSkill({ id: 'skill.test_all', target: 'self', effects: [{ ...damage, area }] }),
    createTestSkill({
      id: 'skill.test_jump',
      rangeM: 20,
      effects: [{ ...damage, jump: { range_m: 10, shares: [1, 1] } }],
    }),
    createTestSkill({
      id: 'skill.test_shout',
      target: 'self',
      effects: [{ kind: 'taunt', on: 'target', radius_m: 10, max_targets: 5 }],
    }),
    createTestSkill({
      id: 'skill.test_trap',
      target: 'self',
      ground: { shape: { kind: 'circle', r: 6 }, at: 'self', arm_s: 0.1, wait_s: 1 },
      effects: [damage],
    }),
  ];
  const cls = content.classes[WORLD_TEST_CLASS_ID]!;
  const brute = content.mobs[MOB]!;
  const sim = createTestSimulation({
    ...WORLD,
    content: {
      ...content,
      balance: { ...content.balance, marks: TEST_MARK_RULES },
      skills: Object.fromEntries(skills.map((skill) => [skill.id, skill])),
      classes: { [cls.id]: { ...cls, skills: skills.map(({ id }) => id) } },
      mobs: {
        [MOB]: {
          ...brute,
          stats: { ...brute.stats, patk: 1 },
          ai: { ...brute.ai, type: 'passive', pack_call: { radius_m: 10 } },
        },
      },
    },
  });
  const { world } = sim;
  const ctx = contextOf(sim);
  const alfa = spawnWorldPlayer(sim, 'char-a', { x: 50, z: 50 });
  const beta = spawnWorldPlayer(sim, 'char-b', { x: 52, z: 50 });
  const at = (x: number) =>
    spawnMobAt(ctx, { templateId: MOB, zoneId: 'zone.test_world', x, z: 51 })!;
  const [common, guardian] = [at(51), at(53)];
  world.add(guardian, Private, { characterIds: ['char-a'] });
  letGoOf(world, guardian);
  // Both fight already, so nothing is spared as „asleep“.
  startAutoAttack(ctx, guardian, alfa);
  applyDamage(ctx, common, 1, beta);
  const taunted: number[] = [];
  const hit: number[] = [];
  sim.bus.on('skills.taunted', ({ mob }) => taunted.push(mob));
  sim.bus.on('skills.hit', ({ src, dst }) => {
    if (src === beta) hit.push(dst);
  });
  for (const { id } of skills) {
    runTicks(sim, 25);
    expect(useSkill(ctx, beta, id, { targetId: common }).ok, id).toBe(true);
  }
  runTicks(sim, 25);
  expect(new Set(hit)).toEqual(new Set([common]));
  expect(hit.length).toBeGreaterThanOrEqual(3);
  expect(taunted).toEqual([common]);
  expect(autoAttackTargetOf(world, guardian)).toBe(alfa);
  const { hp, maxHp } = world.require(guardian, Health);
  expect(hp).toBe(maxHp);
  expect(useSkill(ctx, beta, 'skill.test_jump', { targetId: guardian })).toEqual({
    ok: false,
    reason: 'not_found',
  });
});
