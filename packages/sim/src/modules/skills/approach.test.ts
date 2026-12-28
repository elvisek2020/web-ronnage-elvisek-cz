/**
 * M4.16 (ADR 0031 addendum, docs/milestones/M4.16.md §3): a player uses an `enemy` skill out of range
 * and walks there first. Real modules, no `ai` (mobs stand unless a test moves them), never real content.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type {
  Command,
  EntityId,
  SimEvents,
  SimEventType,
  Simulation,
  TickReport,
} from '../../core';
import {
  contextOf,
  createTestClass,
  createTestContent,
  createTestMap,
  createTestMob,
  createTestSimulation,
  createTestSkill,
  createTestZone,
  eventLog,
  runTicks,
  TEST_COMBAT_RULES,
  TEST_SKILL_RULES,
  testEffect,
} from '../../testing';
import { branchesModule } from '../branches';
import { autoAttackTargetOf, COMBAT_COMMANDS, combatModule } from '../combat';
import { effectsModule } from '../effects';
import { GM_COMMANDS, gmModule } from '../gm';
import { locomotionModule } from '../locomotion';
import {
  MovePath,
  MOVEMENT_COMMANDS,
  movementModule,
  planMove,
  setImmobile,
  steerStateOf,
} from '../movement';
import { partyModule } from '../party';
import { findPlayerEntity, PRESENCE_COMMANDS, presenceModule } from '../presence';
import { progressionModule } from '../progression';
import { REST_COMMANDS, restModule } from '../rest';
import { Position, spatialModule } from '../spatial';
import { Mob, SPAWN_COMMANDS, spawnModule } from '../spawn';
import { applyDamage, Dead, Health, Mana, spendMana, vitalsModule } from '../vitals';
import { hazardsModule } from '../hazards';
import { marksModule } from '../marks';
import {
  castingOf,
  skillApproachOf,
  SKILLS_COMMANDS,
  SKILLS_ERRORS,
  skillsModule,
  useSkill,
} from './index';

const MODULES = [
  spatialModule,
  presenceModule,
  movementModule,
  vitalsModule,
  combatModule,
  effectsModule,
  spawnModule,
  progressionModule,
  partyModule, // D1: progression asks it
  branchesModule,
  skillsModule,
  hazardsModule,
  marksModule,
  locomotionModule,
  restModule,
  gmModule,
];

const ZONE_ID = 'zone.test_glade';
const MOB_AT = { x: 60, z: 60 };
const OTHER_AT = { x: 80, z: 60 };
/** 20 m south of the mob. */
const FAR = { x: 60, z: 40 };

const STRIKE = createTestSkill({
  id: 'skill.test_strike',
  mpCost: 5,
  cooldownS: 3,
  rangeM: 2.5,
  effects: [testEffect.damage(10, 1)],
});
const BOLT = createTestSkill({
  id: 'skill.test_bolt',
  mpCost: 10,
  castTimeS: 1.5,
  rangeM: 10,
  effects: [testEffect.damage(20, 1, 'magic')],
});
const GUARD = createTestSkill({
  id: 'skill.test_guard',
  target: 'self',
  mpCost: 4,
  effects: [testEffect.buff([{ stat: 'pdef', factor: 1.5 }], 5)],
});
const MEND = createTestSkill({
  id: 'skill.test_mend',
  target: 'ally',
  mpCost: 3,
  rangeM: 5,
  effects: [testEffect.heal(10)],
});
const SKILLS = [STRIKE, BOLT, GUARD, MEND];

function newSim(
  options: {
    skills?: Partial<ContentBundle['balance']['skills']>;
    /** Closed 20 x 20 m yard around the mob. */
    walled?: boolean;
    mobHp?: number;
  } = {},
): Simulation {
  const mob = createTestMob({
    id: 'mob.test_boar',
    stats: { hp: options.mobHp ?? 500, pdef: 5, mdef: 5 },
    ai: { type: 'passive', aggro_range: 0 },
  });
  const cls = createTestClass({
    id: 'class.test_fighter',
    zoneId: ZONE_ID,
    baseHp: 1000,
    baseMp: 100,
    combat: { patk: 20, pdef: 10, matk: 20, mdef: 10, atk_speed: 1, attack_range: 2 },
    skills: SKILLS.map((skill) => skill.id),
  });
  const map = createTestMap(
    'map.test_glade',
    Array.from({ length: 400 }, (_, row) =>
      Array.from({ length: 400 }, (_unused, col) =>
        Math.max(Math.abs(col - 120), Math.abs(row - 120)) === 20 ? '#' : '.',
      ).join(''),
    ),
  );
  const zone = {
    ...createTestZone({
      id: ZONE_ID,
      spawn: { x: 10, z: 10 },
      ...(options.walled ? { map } : { size: { width: 200, depth: 200 } }),
    }),
    spawns: [
      { mob: mob.id, count: 1, center: MOB_AT, radius: 0 },
      { mob: mob.id, count: 1, center: OTHER_AT, radius: 0 },
    ],
  };
  const base = createTestContent();
  return createTestSimulation({
    modules: MODULES,
    seed: 42,
    content: createTestContent({
      zones: { [zone.id]: zone },
      ...(options.walled ? { maps: { [map.id]: map } } : {}),
      classes: { [cls.id]: cls },
      mobs: { [mob.id]: mob },
      skills: Object.fromEntries(SKILLS.map((skill) => [skill.id, skill])),
      balance: {
        ...base.balance,
        combat: { ...TEST_COMBAT_RULES, miss_chance: 0, crit_chance: 0, damage_variance: 0 },
        skills: {
          ...TEST_SKILL_RULES,
          miss_chance: 0,
          magic_crit_chance: 0,
          approach_max_s: 15,
          ...options.skills,
        },
      },
    }),
  });
}

const spawnPlayer = (at: { x: number; z: number }, characterId: string): Command => ({
  type: PRESENCE_COMMANDS.spawn,
  actor: null,
  payload: {
    characterId,
    name: characterId,
    classId: 'class.test_fighter',
    zoneId: ZONE_ID,
    position: { x: at.x, z: at.z, heading: 0 },
    progress: { level: 1, xp: 0, sp: 0 },
  },
});

function start(sim: Simulation, at: { x: number; z: number } = FAR) {
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE_ID } });
  sim.enqueue(spawnPlayer(at, 'char-hero'));
  sim.step();
  const [mob, other] = sim.world.query(Mob) as [EntityId, EntityId];
  return { mob, other, player: findPlayerEntity(sim.world, 'char-hero') as EntityId };
}

const use = (actor: EntityId, skillId: string, targetId?: EntityId, seq = 7): Command => ({
  type: SKILLS_COMMANDS.use,
  actor,
  payload: { skillId, seq, ...(targetId === undefined ? {} : { targetId }) },
});
const attack = (actor: EntityId, entityId: EntityId, seq = 3): Command => ({
  type: COMBAT_COMMANDS.attack,
  actor,
  payload: { entityId, seq },
});

function step(sim: Simulation, ...commands: Command[]): TickReport {
  for (const command of commands) sim.enqueue(command);
  return sim.step();
}

function events<K extends SimEventType>(reports: TickReport | TickReport[], type: K) {
  return eventLog([reports].flat()).flatMap((event) =>
    event.type === type ? [event.payload as SimEvents[K]] : [],
  );
}

/** Steps until `type` is emitted (included); fails after `max` ticks. */
function until(sim: Simulation, type: SimEventType, max = 200): TickReport[] {
  const reports: TickReport[] = [];
  while (reports.length < max) {
    const report = sim.step();
    reports.push(report);
    if (events(report, type).length > 0) return reports;
  }
  throw new Error(`${type} did not happen within ${max} ticks`);
}

const distance = (sim: Simulation, a: EntityId, b: EntityId): number => {
  const from = sim.world.require(a, Position);
  const to = sim.world.require(b, Position);
  return Math.hypot(from.x - to.x, from.z - to.z);
};
const hpOf = (sim: Simulation, e: EntityId) => sim.world.require(e, Health).hp;
const mpOf = (sim: Simulation, e: EntityId) => sim.world.require(e, Mana).mp;

describe('skills.approach: walks into range and uses the skill', () => {
  for (const [name, skill, reach] of [
    ['a melee blow', STRIKE, 3],
    ['a spell from its range', BOLT, 10.5],
  ] as const) {
    it(`${name}`, () => {
      const sim = newSim();
      const { mob, player } = start(sim);
      const first = step(sim, use(player, skill.id, mob));
      expect(first.commands[0]?.result).toEqual({ ok: true });
      expect(events(first, 'skills.approach_started')).toEqual([
        { entity: player, skillId: skill.id, target: mob, seq: 7 },
      ]);
      // The path of the same tick carries the seq of the use.
      expect(events(first, 'movement.started')).toMatchObject([{ entity: player, seq: 7 }]);
      expect(skillApproachOf(sim.world, player)).toEqual({
        skillId: skill.id,
        target: mob,
        seq: 7,
      });
      expect(mpOf(sim, player)).toBe(100);

      const rest = until(sim, 'skills.approach_ended');
      expect(events(rest, 'skills.approach_ended')).toEqual([
        { entity: player, skillId: skill.id, target: mob, seq: 7, end: 'used' },
      ]);
      expect(distance(sim, player, mob)).toBeLessThanOrEqual(reach);
      expect(distance(sim, player, mob)).toBeGreaterThan(reach - 1);
      expect(skillApproachOf(sim.world, player)).toBeNull();
      expect(sim.world.has(player, MovePath)).toBe(false);
      if (skill.cast_time_s > 0) {
        expect(castingOf(sim.world, player)).toMatchObject({ skillId: skill.id, seq: 7 });
        until(sim, 'skills.used');
      }
      expect(mpOf(sim, player)).toBe(100 - skill.mp_cost);
      expect(hpOf(sim, mob)).toBeLessThan(500);
      // Nothing goes on by itself: no attack was running before.
      expect(autoAttackTargetOf(sim.world, player)).toBeNull();
      expect(events(runTicks(sim, 60), 'skills.used')).toEqual([]);
    });
  }

  it('in range everything stays as it was: no walk', () => {
    const sim = newSim();
    const { mob, player } = start(sim, { x: 60, z: 58 });
    const report = step(sim, use(player, STRIKE.id, mob));
    expect(events(report, 'skills.used')).toHaveLength(1);
    expect(events(report, 'skills.approach_started')).toEqual([]);
  });

  it('replaces a clicked path and own steering', () => {
    const sim = newSim();
    const { mob, player } = start(sim);
    step(sim, { type: MOVEMENT_COMMANDS.moveTo, actor: player, payload: { x: 20, z: 20, seq: 1 } });
    step(sim, use(player, STRIKE.id, mob, 2));
    expect(sim.world.get(player, MovePath)).toMatchObject({ by: 'skills', seq: 2 });
    step(sim, { type: MOVEMENT_COMMANDS.steer, actor: player, payload: { angle: 0, seq: 3 } });
    expect(skillApproachOf(sim.world, player)).toBeNull();
    const report = step(sim, use(player, STRIKE.id, mob, 4));
    expect(events(report, 'movement.steer_ended')).toMatchObject([{ reason: 'superseded' }]);
    // A heartbeat of the ended steering changes nothing.
    step(sim, { type: MOVEMENT_COMMANDS.steer, actor: player, payload: { angle: 0, seq: 3 } });
    expect(steerStateOf(sim.world, player)?.active).toBe(false);
    until(sim, 'skills.used');
  });

  it('catches a target that walks and one that steers away', () => {
    for (const how of ['walk', 'steer'] as const) {
      const sim = newSim();
      const { mob, player } = start(sim, { x: 60, z: 50 });
      sim.enqueue(use(player, STRIKE.id, mob));
      if (how === 'walk') planMove(contextOf(sim), mob, { x: 60, z: 90 }, { speed: 3.5 });
      let used = false;
      for (let tick = 0; tick < 140 && !used; tick++) {
        if (how === 'steer' && tick < 60 && tick % 2 === 0) {
          sim.enqueue({ type: MOVEMENT_COMMANDS.steer, actor: mob, payload: { angle: 0, seq: 1 } });
        }
        used = events(sim.step(), 'skills.used').length > 0;
      }
      expect(used, how).toBe(true);
    }
  });

  it('waits in range for the global cooldown', () => {
    const sim = newSim();
    const { mob, player } = start(sim, { x: 60, z: 56 });
    step(sim, use(player, GUARD.id));
    const report = step(sim, use(player, STRIKE.id, mob));
    expect(report.commands[0]?.result).toEqual({ ok: true });
    const waiting = runTicks(sim, 6);
    expect(distance(sim, player, mob)).toBeLessThanOrEqual(3);
    expect(events(waiting, 'skills.used')).toEqual([]);
    expect(skillApproachOf(sim.world, player)).not.toBeNull();
    // Pressing the key again neither ends the wait nor is refused.
    expect(step(sim, use(player, STRIKE.id, mob, 8)).commands[0]?.result).toEqual({ ok: true });
    const used = until(sim, 'skills.used', 4);
    expect(events(used, 'skills.used')).toMatchObject([{ skillId: STRIKE.id, seq: 8 }]);
  });

  it('the same use again keeps the walk and takes the new seq', () => {
    const sim = newSim();
    const { mob, player } = start(sim);
    step(sim, use(player, STRIKE.id, mob, 7));
    runTicks(sim, 5);
    const again = step(sim, use(player, STRIKE.id, mob, 9));
    expect(events(again, 'skills.approach_ended')).toEqual([]);
    expect(events(again, 'movement.started')).toMatchObject([{ seq: 9 }]);
    expect(events(until(sim, 'skills.used'), 'skills.used')).toMatchObject([{ seq: 9 }]);
  });

  it('two players walk to the same target independently', () => {
    const sim = newSim();
    const { mob, player } = start(sim);
    step(sim, spawnPlayer({ x: 60, z: 85 }, 'char-mage'));
    const second = findPlayerEntity(sim.world, 'char-mage') as EntityId;
    step(sim, use(player, STRIKE.id, mob), use(second, BOLT.id, mob, 1));
    const used = events(runTicks(sim, 70), 'skills.used');
    expect(used.map((event) => event.entity).sort()).toEqual([player, second].sort());
  });
});

describe('skills.approach: the auto-attack', () => {
  it('stops for the walk and goes on after an instant skill and after a cast', () => {
    for (const skill of [STRIKE, BOLT]) {
      const sim = newSim();
      const { mob, player } = start(sim);
      step(sim, attack(player, mob));
      const report = step(sim, use(player, skill.id, mob));
      expect(events(report, 'combat.auto_attack_stopped')).toMatchObject([{ reason: 'command' }]);
      expect(autoAttackTargetOf(sim.world, player)).toBeNull();
      until(sim, 'skills.used');
      expect(autoAttackTargetOf(sim.world, player), skill.id).toBe(mob);
    }
  });

  it('goes on after another skill used on the way, which ends the walk', () => {
    const sim = newSim();
    const { mob, player } = start(sim);
    step(sim, attack(player, mob));
    step(sim, use(player, STRIKE.id, mob));
    const report = step(sim, use(player, GUARD.id, undefined, 8));
    expect(events(report, 'skills.approach_ended')).toMatchObject([
      { skillId: STRIKE.id, end: 'cancelled' },
    ]);
    expect(autoAttackTargetOf(sim.world, player)).toBe(mob);
  });

  it('of another mob: after the skill it goes on against the target of the skill', () => {
    for (const skill of [STRIKE, BOLT]) {
      const sim = newSim();
      const { mob, other, player } = start(sim, { x: OTHER_AT.x - 1, z: OTHER_AT.z });
      step(sim, attack(player, other));
      step(sim, { type: COMBAT_COMMANDS.target, actor: player, payload: { entityId: mob } });
      step(sim, use(player, skill.id, mob));
      until(sim, 'skills.used');
      expect(autoAttackTargetOf(sim.world, player), skill.id).toBe(mob);
      runTicks(sim, 80);
      expect(distance(sim, player, mob), skill.id).toBeLessThan(3);
    }
  });

  it('of another mob goes on when the walk is refused: no way, too far, no mana', () => {
    const near = { x: OTHER_AT.x - 1, z: OTHER_AT.z };
    const cases = ['no way', 'too far', 'no mana'] as const;
    for (const name of cases) {
      const sim = newSim({ walled: name === 'no way' });
      const { mob, other, player } = start(sim, near);
      step(sim, attack(player, other));
      const reports = [step(sim, use(player, BOLT.id, mob))];
      if (name === 'too far') sim.world.add(mob, Position, { x: 20, z: 60, heading: 0 });
      if (name === 'no mana') spendMana(contextOf(sim), player, 100);
      if (events(reports, 'skills.approach_ended').length === 0) {
        reports.push(...until(sim, 'skills.approach_ended'));
      }
      expect(events(reports, 'skills.approach_ended'), name).toMatchObject([{ end: 'refused' }]);
      expect(autoAttackTargetOf(sim.world, player), name).toBe(other);
      runTicks(sim, 60);
      expect(distance(sim, player, other), name).toBeLessThan(3);
    }
  });

  it('stays off when the player gave the walk up', () => {
    const sim = newSim();
    const { mob, player } = start(sim);
    step(sim, attack(player, mob));
    step(sim, use(player, STRIKE.id, mob));
    step(sim, { type: MOVEMENT_COMMANDS.stop, actor: player, payload: {} });
    runTicks(sim, 20);
    expect(autoAttackTargetOf(sim.world, player)).toBeNull();
  });
});

describe('skills.approach: every other intent ends it silently', () => {
  type Do = (sim: Simulation, ids: { mob: EntityId; other: EntityId; player: EntityId }) => void;
  const command = (type: string, payload: unknown): Do => {
    return (sim, { player }) => sim.enqueue({ type, actor: player, payload });
  };
  const emit = <K extends SimEventType>(
    type: K,
    payload: (entity: EntityId) => SimEvents[K],
  ): Do => {
    return (sim, { player }) => contextOf(sim).bus.emit(type, payload(player));
  };
  const cases: Record<string, Do> = {
    'a clicked path': command(MOVEMENT_COMMANDS.moveTo, { x: 20, z: 20, seq: 8 }),
    steering: command(MOVEMENT_COMMANDS.steer, { angle: 0, seq: 8 }),
    stop: command(MOVEMENT_COMMANDS.stop, {}),
    'an attack': (sim, { player, mob }) => sim.enqueue(attack(player, mob, 8)),
    'another target': (sim, { player, other }) =>
      sim.enqueue({
        type: COMBAT_COMMANDS.target,
        actor: player,
        payload: { entityId: other },
      }),
    'no target (Esc, takeover, linger)': command(COMBAT_COMMANDS.target, { entityId: null }),
    'sitting down': command(REST_COMMANDS.sit, { sit: true }),
    'a teleport by staff': (sim, { player }) =>
      sim.enqueue({
        type: GM_COMMANDS.teleport,
        actor: null,
        payload: { entity: player, x: 30, z: 30 },
      }),
    'waystone travel': emit('travel.started', (entity) => ({
      entity,
      from: 'a',
      to: 'b',
      castMs: 1,
      endsAtMs: 1,
    })),
    'a quest object': emit('quests.use_started', (entity) => ({
      entity,
      objectId: 'o',
      castMs: 1,
      endsAtMs: 1,
    })),
    talking: emit('npc.dialogue', (entity) => ({ entity, npcId: 'n', node: 'a', first: true })),
    'opening the chests': emit('npc.chest_opened', (entity) => ({
      entity,
      npcId: 'n',
      first: true,
    })),
    death: (sim, { player }) => void applyDamage(contextOf(sim), player, 5000, null),
    'the death of the target': (sim, { mob }) => void applyDamage(contextOf(sim), mob, 5000, null),
    'a target that is gone': (sim, { mob }) => sim.world.destroyEntity(mob),
  };
  for (const [name, act] of Object.entries(cases)) {
    it(name, () => {
      const sim = newSim();
      const ids = start(sim);
      step(sim, use(ids.player, STRIKE.id, ids.mob));
      runTicks(sim, 3);
      act(sim, ids);
      const reports = [sim.step(), ...runTicks(sim, 2)];
      expect(skillApproachOf(sim.world, ids.player)).toBeNull();
      const path = sim.world.get(ids.player, MovePath);
      expect(path?.by).not.toBe('skills');
      // Direct changes between two steps are not in a report, their silence is.
      expect(events(reports, 'skills.approach_ended').filter((e) => e.end !== 'cancelled')).toEqual(
        [],
      );
      expect(events([...reports, ...runTicks(sim, 80)], 'skills.used')).toEqual([]);
    });
  }

  it('selecting the same target again keeps it', () => {
    const sim = newSim();
    const { mob, player } = start(sim);
    step(sim, use(player, STRIKE.id, mob));
    step(sim, { type: COMBAT_COMMANDS.target, actor: player, payload: { entityId: mob } });
    expect(skillApproachOf(sim.world, player)).not.toBeNull();
  });

  it('a refused skill changes nothing', () => {
    const sim = newSim();
    const { mob, player } = start(sim);
    step(sim, use(player, STRIKE.id, mob));
    expect(step(sim, use(player, 'skill.test_none', mob)).commands[0]?.result.ok).toBe(false);
    expect(skillApproachOf(sim.world, player)).not.toBeNull();
  });
});

describe('skills.approach: refusals', () => {
  it('at once: own cooldown, seated, too far, no walking for allies and mobs', () => {
    const sim = newSim();
    const { mob, player } = start(sim, { x: 60, z: 58 });
    const result = (command: Command) => step(sim, command).commands[0]?.result;
    step(sim, use(player, STRIKE.id, mob));
    sim.world.add(player, Position, { ...FAR, heading: 0 });
    expect(result(use(player, STRIKE.id, mob))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.cooldown,
    });
    sim.world.add(player, Position, { x: 60, z: 19.9, heading: 0 });
    expect(result(use(player, BOLT.id, mob))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.out_of_range,
    });
    // An ally skill never walks.
    step(sim, spawnPlayer({ x: 60, z: 35 }, 'char-friend'));
    const friend = findPlayerEntity(sim.world, 'char-friend') as EntityId;
    runTicks(sim, 12);
    expect(result(use(player, MEND.id, friend))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.out_of_range,
    });
    // Without the option (mobs through `ai`) nothing changes.
    expect(useSkill(contextOf(sim), player, BOLT.id, { targetId: friend }).ok).toBe(false);
    expect(skillApproachOf(sim.world, player)).toBeNull();
  });

  it('seated: stand up first, and the character stays seated', () => {
    const sim = newSim();
    const { mob, player } = start(sim);
    step(sim, { type: REST_COMMANDS.sit, actor: player, payload: { sit: true } });
    const report = step(sim, use(player, BOLT.id, mob));
    expect(report.commands[0]?.result).toEqual({ ok: false, reason: SKILLS_ERRORS.held });
    expect(events(report, 'rest.sit_changed')).toEqual([]);
  });

  it('on the way: no way there', () => {
    const sim = newSim({ walled: true });
    const { mob, player } = start(sim);
    const report = step(sim, use(player, STRIKE.id, mob));
    expect(events(report, 'skills.approach_ended')).toEqual([
      {
        entity: player,
        skillId: STRIKE.id,
        target: mob,
        seq: 7,
        end: 'refused',
        error: SKILLS_ERRORS.out_of_range,
      },
    ]);
    expect(sim.world.has(player, MovePath)).toBe(false);
  });

  it('on the way: the target runs too far, or the walk takes too long', () => {
    const far = newSim();
    const a = start(far);
    step(far, use(a.player, STRIKE.id, a.mob));
    far.world.add(a.mob, Position, { x: 60, z: 120, heading: 0 });
    expect(events(step(far), 'skills.approach_ended')).toMatchObject([
      { end: 'refused', error: SKILLS_ERRORS.out_of_range },
    ]);

    const slow = newSim({ skills: { approach_max_s: 2 } });
    const b = start(slow);
    step(slow, use(b.player, STRIKE.id, b.mob));
    const reports = runTicks(slow, 21);
    expect(events(reports, 'skills.approach_ended')).toMatchObject([
      { end: 'refused', error: SKILLS_ERRORS.out_of_range },
    ]);
    expect(slow.world.has(b.player, MovePath)).toBe(false);
  });

  it('a rooted character waits for its legs until the time is up', () => {
    const sim = newSim();
    const { mob, player } = start(sim);
    setImmobile(sim.world, player, true, 'effects');
    step(sim, use(player, STRIKE.id, mob));
    runTicks(sim, 20);
    expect(skillApproachOf(sim.world, player)).not.toBeNull();
    setImmobile(sim.world, player, false, 'effects');
    until(sim, 'skills.used');
  });

  it('on arrival: no mana; the auto-attack goes on', () => {
    const sim = newSim();
    const { mob, player } = start(sim);
    // Not enough also after the regeneration on the way.
    spendMana(contextOf(sim), player, 100);
    step(sim, attack(player, mob));
    const first = step(sim, use(player, BOLT.id, mob));
    expect(first.commands[0]?.result).toEqual({ ok: true });
    const reports = until(sim, 'skills.approach_ended');
    expect(events(reports, 'skills.approach_ended')).toMatchObject([
      { end: 'refused', error: SKILLS_ERRORS.no_mana, seq: 7 },
    ]);
    expect(autoAttackTargetOf(sim.world, player)).toBe(mob);
    expect(sim.world.has(player, Dead)).toBe(false);
  });
});
