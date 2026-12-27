/** P1 (docs/milestones/T1.md §7.2): wading and what flooded ground costs a clicked way. */
import { steerAngleOfHeading } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { contextOf, createTestSimulation } from '../../testing';
import { GM_COMMANDS } from '../gm';
import { LOCOMOTION_COMMANDS, Run, setWadeStep } from '../locomotion';
import { MovePath, MoveSpeed, planMove } from '../movement';
import { GAME_MODULES } from '../registry';
import { InZone, Position } from '../spatial';
import {
  events,
  FLOOD,
  tideOf,
  walkerAt,
  waterContent,
  type Walker,
  type WalkerOptions,
  ZONE,
} from './water-testing';

const EAST = steerAngleOfHeading(Math.PI / 2);
/** Metres a second on every metre a walker crosses eastwards with the keys. */
function pace(walker: Walker, ticks: number): number[] {
  const out: number[] = [];
  for (let tick = 0; tick < ticks; tick++) {
    // The same intent again and again is the heartbeat.
    walker.steer(EAST, 1);
    walker.run(1);
    out.push(Math.round(walker.speed() * 10) / 10);
  }
  return out;
}

describe('wading', () => {
  it.each([
    [1, 5],
    [20, 5],
    [21, 6],
    [22, 7.2],
    [23, 9],
    [25, 9],
  ])('level %i makes %d m/s through the water and 9 beside it', (level, step) => {
    const walker = walkerAt(15, 20, { level });
    const speeds = pace(walker, 30);
    expect([speeds[0], speeds.at(-1)]).toEqual([9, step]);
    // The step slows down where it begins in the water, not a tick later.
    expect(new Set(speeds)).toEqual(new Set([9, step]));
    expect(walker.at().x).toBeGreaterThan(25);
  });

  it('whoever walks notices nothing, neither does anybody at low water', () => {
    expect(new Set(pace(walkerAt(15, 20, { runs: false }), 40))).toEqual(new Set([5]));
    const ebb = walkerAt(15, 20, { content: waterContent(tideOf({ ebb: 7200 })) });
    expect(new Set(pace(ebb, 30))).toEqual(new Set([9]));
    expect(ebb.sim.world.require(ebb.entity, Run)).not.toHaveProperty('wadeStep');
  });

  it('water that comes and goes under the feet slows and lets go', () => {
    const walker = walkerAt(35, 20, { content: waterContent(tideOf({ rising: 20, falling: 20 })) });
    const factors: number[] = [];
    for (let tick = 0; tick < 560; tick++) {
      walker.run(1);
      factors.push(walker.factor());
    }
    const changes = factors.filter((factor, i) => factor !== factors[i - 1]);
    expect(changes).toEqual([1.8, 1, 1.8, 1]);
    // 20 cm of water stand there at 71 % of the tide: slow at first, quick in the middle.
    expect(factors.indexOf(1)).toBeGreaterThan(110);
    expect(factors.indexOf(1)).toBeLessThan(140);
  });

  it('a running path is re-timed, nothing else is said', () => {
    const walker = walkerAt(15, 20);
    walker.moveTo(85, 20);
    const reports = walker.run(140);
    expect(events(reports, 'movement.started')).toHaveLength(1);
    expect(events(reports, 'movement.retimed').map(({ payload }) => payload.speed)).toEqual([5, 9]);
    expect(events(reports, 'locomotion.run_changed')).toHaveLength(1);
    expect(walker.at().x).toBeCloseTo(85);
  });

  it('the lock of a fight and the intent count as on land, the water stays its own reason', () => {
    const walker = walkerAt(35, 20, { level: 22 });
    walker.run(2);
    expect(walker.factor()).toBeCloseTo(1.44, 12);
    walker.send(LOCOMOTION_COMMANDS.setRun, { run: false });
    walker.run(1);
    expect(walker.factor()).toBe(1);
    walker.send(LOCOMOTION_COMMANDS.setRun, { run: true });
    walker.run(1);
    expect(walker.factor()).toBeCloseTo(1.44, 12);
    walker.sim.bus.emit('combat.attack_resolved', {
      ...{ src: walker.entity, dst: walker.entity, damage: 0, crit: false, miss: true },
      ...{ killed: false },
    } as never);
    expect(walker.factor()).toBe(1);
    expect(walker.sim.world.require(walker.entity, Run)).toMatchObject({ wadeStep: 7.2 });
    // `locomotion.unlock` runs right behind the water: one factor per tick, never 9 for one of them.
    const factors = Array.from({ length: 50 }, () => (walker.run(1), walker.factor()));
    expect([...new Set(factors)].map((f) => Math.round(f * 100) / 100)).toEqual([1, 1.44]);
  });

  it('the test mode of staff is as fast as ever, bots wade like everybody', () => {
    const walker = walkerAt(35, 20);
    walker.sim.enqueue({
      ...{ type: GM_COMMANDS.super, actor: null },
      payload: { entity: walker.entity, speedFactor: 3, health: false, oneHit: false },
    });
    walker.run(2);
    expect(walker.factor()).toBeCloseTo(5.4, 12);
    const bot = walkerAt(35, 20, { bot: true });
    bot.run(2);
    expect(bot.factor()).toBe(1);
  });

  it('means nothing for whoever has no legs of a player', () => {
    const sim = createTestSimulation({ modules: GAME_MODULES, content: waterContent() });
    const stone = sim.world.createEntity();
    expect(() => setWadeStep(contextOf(sim), stone, 5)).not.toThrow();
    expect(() => setWadeStep(contextOf(sim), 999, 5)).not.toThrow();
  });
});

describe('the price of flooded ground', () => {
  /** How far a way through the shoals from the west to a goal north of them stays in the water (m). */
  const wet = (options: WalkerOptions) => {
    const walker = walkerAt(20, 5, options);
    walker.run(1);
    planMove(contextOf(walker.sim), walker.entity, { x: 26, z: 60 });
    let metres = 0;
    for (let tick = 0; tick < 200; tick++) {
      const { x } = walker.at();
      walker.run(1);
      if (x >= 25) metres += walker.speed() / 10;
    }
    expect(walker.at().x).toBeCloseTo(26, 0);
    return metres;
  };

  it('a click goes round what takes longer, by the level of whoever clicks', () => {
    const dry = wet({ content: waterContent(null) });
    expect(dry).toBeGreaterThan(5);
    expect(wet({ level: 20 })).toBeLessThan(3);
    expect(wet({ level: 23 })).toBeCloseTo(dry, 0);
    expect(wet({ runs: false })).toBeCloseTo(dry, 0);
    expect(wet({ content: waterContent(tideOf({ ebb: 7200 })) })).toBeCloseTo(dry, 0);
  });

  it('a creature takes the way it always took', () => {
    const way = (tide: Parameters<typeof waterContent>[0]) => {
      const { sim } = walkerAt(5, 5, { content: waterContent(tide) });
      const mob = sim.world.createEntity();
      sim.world.add(mob, Position, { x: 20, z: 5, heading: 0 });
      sim.world.add(mob, InZone, { zoneId: ZONE });
      sim.world.add(mob, MoveSpeed, { mps: 3 });
      planMove(contextOf(sim), mob, { x: 26, z: 60 });
      return sim.world.require(mob, MovePath);
    };
    expect(way(FLOOD)).toEqual(way(null));
  });
});
