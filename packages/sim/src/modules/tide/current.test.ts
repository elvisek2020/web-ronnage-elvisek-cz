/** P1 (docs/milestones/T1.md §7.2): the four seconds, the ride, what ends it and who is never carried. */
import { steerAngleOfHeading } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import type { EntityId, World } from '../../core';
import { contextOf, TEST_TRADER_ID, withTestPeople } from '../../testing';
import { autoCommitInventory } from '../../testing/inventory';
import { AutoAttack } from '../combat';
import { HAZARDS_COMMANDS, HazardShelter } from '../hazards';
import { Loot, LOOT_COMMANDS, LootApproach } from '../loot';
import { dash, MovePath, MOVEMENT_COMMANDS, setImmobile, setMoveHold, Steer } from '../movement';
import { NPC_COMMANDS, NpcApproach, NpcSession } from '../npc';
import { QuestUse } from '../quests';
import { REST_COMMANDS } from '../rest';
import { Casting, SkillApproach } from '../skills';
import { InZone, Position } from '../spatial';
import { TravelChannel } from '../travel';
import { CombatClock, Dead, markInCombat } from '../vitals';
import { isRiding, tideCarryOf, TideWait } from './index';
import { waterSystem } from './systems';
import {
  events,
  FLOOD,
  isCarried,
  tideOf,
  walkerAt,
  waterContent,
  type Walker,
  ZONE,
} from './water-testing';

/** The flood of the test tide runs to z 10, i.e. north: heading π. */
const NORTH = Math.PI;
const angle = (heading: number) => steerAngleOfHeading(heading);
const degrees = (d: number) => (d * Math.PI) / 180;

const rides = ({ entity, sim }: Walker): boolean => isRiding(sim.world, entity);
/** Stands in the gully until the current has it. */
function carried(options?: Parameters<typeof walkerAt>[2]): Walker {
  const walker = walkerAt(52, 80, options);
  walker.run(45);
  expect([rides(walker), isCarried(walker)]).toEqual([true, true]);
  return walker;
}

describe('four seconds and a ride', () => {
  it('says once when it begins, takes the character after 4 s and brings it to the end', () => {
    const walker = walkerAt(52, 80);
    const { entity, sim } = walker;
    // The ring began with the tick he came in, and it is said once.
    expect(events(walker.run(1), 'tide.carry_changed')).toEqual([]);
    expect(tideCarryOf(sim, entity)).toEqual({ remainingMs: 3900, dir: NORTH });
    expect(events(walker.run(38), 'movement.started')).toEqual([]);
    const [report] = walker.run(1);
    const [started] = events([report!], 'movement.started');
    expect(started!.payload).toMatchObject({ ride: true, speed: 12, seq: 0 });
    expect(events([report!], 'tide.carry_changed')[0]!.payload.carry).toBeNull();
    expect(events([report!], 'tide.ride_changed')[0]!.payload).toEqual({ entity, riding: true });
    expect(walker.speed()).toBeCloseTo(12);
    // From the side it joins the line some metres ahead, never straight across.
    const [from, to] = started!.payload.points;
    expect(Math.abs(to!.x - from!.x)).toBeLessThan(from!.z - to!.z);
    const rest = walker.run(70);
    expect(events(rest, 'movement.stopped').map(({ payload }) => payload.reason)).toEqual([
      'arrived',
    ]);
    expect(events(rest, 'tide.ride_changed').map(({ payload }) => payload.riding)).toEqual([false]);
    expect(walker.at()).toMatchObject({ x: 50, z: 10 });
    // At the end of the line nothing is left to ride: no ring, no second ride.
    expect(tideCarryOf(sim, entity)).toBeNull();
    expect(events(walker.run(100), 'tide.carry_changed')).toEqual([]);
  });

  it('with the ebb it goes out to sea', () => {
    const walker = walkerAt(48, 20, { content: waterContent(tideOf({ falling: 228 })) });
    walker.run(2);
    expect(tideCarryOf(walker.sim, walker.entity)!.dir).toBeCloseTo(0);
    walker.run(100);
    expect(walker.at()).toMatchObject({ x: 50, z: 90 });
  });

  it('four seconds without a break: a step on the shoal begins them anew', () => {
    const walker = walkerAt(50, 60);
    walker.run(30);
    walker.moveTo(56.5, 60);
    const out = walker.run(14);
    expect(events(out, 'tide.carry_changed').map(({ payload }) => payload.carry)).toEqual([null]);
    walker.moveTo(50, 60, 2);
    walker.run(38);
    expect(rides(walker)).toBe(false);
    walker.run(15);
    expect(rides(walker)).toBe(true);
  });

  it('an own way that leaves the gully within two more seconds goes on, one that stays in it does not', () => {
    // Along the gully (x 45 to 55) and out of it at its side: at 4 s he is 7 m from the shoal, with 5 m/s.
    const out = walkerAt(52, 80, { runs: false });
    out.moveTo(52, 55);
    out.run(1);
    out.moveTo(52, 61.5, 2);
    out.run(37);
    out.moveTo(58, 61.5, 3);
    const crossing = out.run(16);
    expect(events(crossing, 'tide.ride_changed')).toEqual([]);
    expect(events(crossing, 'tide.carry_changed').map(({ payload }) => payload.carry)).toEqual([
      null,
    ]);
    expect(out.at()).toMatchObject({ x: 58, z: 61.5 });

    // The same click again and again buys nobody more than those two seconds.
    const dodger = walkerAt(52, 80, { runs: false });
    dodger.run(38);
    let ticks = 38;
    for (; !rides(dodger) && ticks < 100; ticks++) {
      dodger.moveTo(ticks % 2 === 0 ? 58 : 42, 80, ticks);
      dodger.run(1);
    }
    expect(ticks).toBeGreaterThan(42);
    expect(ticks).toBeLessThanOrEqual(61);

    // A way that ends in the gully (a long one along it would go round by itself, `price.ts`).
    const along = walkerAt(50, 80, { runs: false });
    along.run(35);
    along.moveTo(50, 75);
    along.run(7);
    expect(rides(along)).toBe(true);
    // The current is as strong for whoever holds the stick.
    const stick = walkerAt(46, 80, { runs: false });
    stick.run(35);
    for (let i = 0; i < 8; i++) {
      stick.steer(angle(Math.PI / 2), 1);
      stick.run(1);
    }
    expect(rides(stick)).toBe(true);
  });

  it('a gully that stands takes nobody, and one that stops lets him go', () => {
    const still = walkerAt(50, 60, { content: waterContent(tideOf({ ebb: 7200 })) });
    still.run(80);
    expect(tideCarryOf(still.sim, still.entity)).toBeNull();
    const walker = walkerAt(50, 85, { content: waterContent(tideOf({ flood: 7, falling: 60 })) });
    walker.run(60);
    expect(rides(walker)).toBe(true);
    // The current turns in the middle of the ride: he steps off, waits, and goes back with it.
    const reports = walker.run(15);
    expect(events(reports, 'tide.ride_changed').map(({ payload }) => payload.riding)).toEqual([
      false,
    ]);
    walker.run(100);
    expect(walker.at()).toMatchObject({ x: 50, z: 90 });
  });

  it('a jump of the clock ends a ride over a dry bottom', () => {
    const walker = carried();
    const content = waterContent(tideOf({ ebb: 7200 }));
    const ebb = { ...contextOf(walker.sim), content };
    waterSystem.run(ebb);
    expect([rides(walker), isCarried(walker)]).toEqual([false, false]);
  });
});

describe('what ends a ride', () => {
  it.each<[string, (walker: Walker) => void]>([
    ['a click', (w) => w.moveTo(w.at().x + 20, w.at().z, 2)],
    ['a stop', (w) => w.send(MOVEMENT_COMMANDS.stop, {})],
    ['sitting down', (w) => w.send(REST_COMMANDS.sit, { sit: true })],
    ['a stick turned away', (w) => w.steer(angle(NORTH + degrees(61)), 7)],
    ['a blow', (w) => markInCombat(contextOf(w.sim), w.entity)],
    ['a skill without a cast', (w) => w.sim.bus.emit('skills.used', used(w))],
    [
      'a lost connection',
      ({ entity, sim }) =>
        sim.enqueue({
          ...{ type: HAZARDS_COMMANDS.shelter, actor: null },
          payload: { entity, away: true },
        }),
    ],
  ])('%s', (_name, act) => {
    const walker = carried();
    act(walker);
    const reports = walker.run(1);
    expect([rides(walker), isCarried(walker)]).toEqual([false, false]);
    expect(events(reports, 'tide.ride_changed').map(({ payload }) => payload.riding)).toEqual([
      false,
    ]);
    // Nobody goes on at 12 m/s, not even for one tick.
    expect(walker.speed()).toBeLessThanOrEqual(9.01);
  });
  const used = ({ entity }: Walker) => ({ entity, skillId: 'skill.x', target: entity, seq: 1 });

  it('a stick that trembles along the current does not, whatever it sends', () => {
    const walker = carried();
    for (let seq = 1; seq <= 30; seq++) {
      walker.steer(angle(NORTH + degrees(20 * Math.sin(seq))), seq);
      const [report] = walker.run(1);
      expect(report!.commands[0]!.result).toEqual({ ok: true });
      expect(events([report!], 'movement.steer_intent')).toEqual([]);
      expect(walker.speed()).toBeCloseTo(12, 6);
      // Ended at once: its heartbeat never revives it.
      expect(walker.sim.world.get(walker.entity, Steer)).toMatchObject({
        ...{ seq, active: false, steps: 0, ended: 'superseded' },
      });
    }
    walker.steer(null, 31);
    walker.run(1);
    expect(rides(walker)).toBe(true);
    walker.steer(angle(NORTH + degrees(75)), 32);
    walker.run(1);
    expect([rides(walker), walker.speed()]).toEqual([false, expect.closeTo(5, 1)]);
  });

  it('a stick held before the ride is over when it begins, and counts anew afterwards', () => {
    const walker = walkerAt(52, 90);
    const reports = [];
    for (let tick = 0; tick < 45; tick++) {
      walker.steer(angle(NORTH), 1);
      reports.push(...walker.run(1));
    }
    expect(events(reports, 'movement.steer_ended')[0]!.payload).toMatchObject({
      ...{ seq: 1, reason: 'superseded' },
    });
    expect(events(reports, 'movement.started')[0]!.payload).toMatchObject({ ride: true, seq: 1 });
    walker.run(80);
    expect(rides(walker)).toBe(false);
    walker.steer(angle(Math.PI / 2), 2);
    walker.run(3);
    expect(walker.at().x).toBeGreaterThan(51);
  });
});

/** Everything a character may be at when the current comes, written straight into the world. */
const BUSY: [string, (world: World, entity: EntityId, nowMs: number) => void][] = [
  ['fights', (w, e, lastMs) => w.add(e, CombatClock, { lastMs })],
  ['attacks', (w, e) => w.add(e, AutoAttack, { target: e } as never)],
  ['is dead', (w, e) => w.add(e, Dead, {} as never)],
  ['is rooted', (w, e) => setImmobile(w, e, true, 'effects')],
  ['sits', (w, e) => setMoveHold(w, e, 'rest', true)],
  ['is away', (w, e) => w.add(e, HazardShelter, { ...{ away: true, x: 0, z: 0 }, untilMs: 0 })],
  ['talks', (w, e) => w.add(e, NpcSession, { npcId: 'npc.x', node: 'root', shop: false })],
  ['walks to a talk', (w, e) => w.add(e, NpcApproach, { npcId: 'npc.x' } as never)],
  ['casts', (w, e) => w.add(e, Casting, { skillId: 'skill.x', target: e } as never)],
  ['walks to use a skill', (w, e) => w.add(e, SkillApproach, { skillId: 'skill.x' } as never)],
  ['walks to its loot', (w, e) => w.add(e, LootApproach, { lootId: 1, seq: 1 })],
  ['travels', (w, e) => w.add(e, TravelChannel, { to: 'x' } as never)],
  ['digs', (w, e) => w.add(e, QuestUse, { objectId: 'x' } as never)],
];

describe('never carried', () => {
  it.each(BUSY)('whoever %s: no ring, no ride, and a ride is over', (_name, begin) => {
    const waiting = walkerAt(52, 80);
    waiting.run(20);
    const { entity, sim } = waiting;
    expect(tideCarryOf(sim, entity)).not.toBeNull();
    begin(sim.world, entity, sim.clock.nowMs);
    waterSystem.run(contextOf(sim));
    expect(sim.world.has(entity, TideWait)).toBe(false);
    waterSystem.run(contextOf(sim));
    expect(tideCarryOf(sim, entity)).toBeNull();

    const rider = carried();
    begin(rider.sim.world, rider.entity, rider.sim.clock.nowMs);
    waterSystem.run(contextOf(rider.sim));
    expect([rides(rider), isCarried(rider)]).toEqual([false, false]);
  });

  it('nobody in the middle of a run of a skill', () => {
    const walker = walkerAt(52, 80);
    walker.run(20);
    dash(contextOf(walker.sim), walker.entity, { x: 52, z: 60 }, { speedMps: 20, by: 'skills' });
    waterSystem.run(contextOf(walker.sim));
    expect(tideCarryOf(walker.sim, walker.entity)).toBeNull();
    expect(walker.sim.world.get(walker.entity, MovePath)).toMatchObject({ dash: true });
  });

  it('nobody on his way to a drop across a running gully: he gets it, and the current has him afterwards', () => {
    const walker = walkerAt(46, 60, { level: 20 });
    const { entity, sim } = walker;
    autoCommitInventory(sim);
    const drop = (x: number, z: number): EntityId => {
      const { nowMs, tick } = sim.clock;
      const loot = sim.world.createEntity();
      sim.world.add(loot, Position, { x, z, heading: 0 });
      sim.world.add(loot, InZone, { zoneId: ZONE });
      sim.world.add(loot, Loot, {
        ...{ itemId: contextOf(sim).content.balance.currency.id, qty: 3 },
        ...{ ownerCharacterId: 'c1', ownerEntity: entity, mobTemplateId: 'mob.x' },
        ...{ protectUntilMs: nowMs + 10_000, protectionEnded: false },
        ...{ despawnAtMs: nowMs + 15_000, expiryWarned: false, droppedTick: tick },
        ...{ claimMutationId: null, claimAuto: false },
      });
      return loot;
    };
    // The ring is three quarters full when he goes, and he would still be in the gully when it closes.
    walker.run(30);
    expect(tideCarryOf(sim, entity)).not.toBeNull();
    const beside = drop(57, 60);
    walker.send(LOOT_COMMANDS.pickupNearest, { seq: 5 });
    const [first, ...rest] = walker.run(30);
    expect(first!.commands[0]!.result).toEqual({ ok: true });
    expect(events([first!], 'tide.carry_changed').map(({ payload }) => payload.carry)).toEqual([
      null,
    ]);
    expect(events(rest, 'tide.ride_changed')).toEqual([]);
    expect(events(rest, 'loot.picked_up').map(({ payload }) => payload.entity)).toEqual([beside]);
    expect(sim.world.exists(beside)).toBe(false);

    // One that lies in the gully saves nobody from the four seconds that begin once he has it.
    const within = drop(50, 60);
    walker.send(LOOT_COMMANDS.pickupNearest, { seq: 6 });
    walker.run(20);
    expect(sim.world.exists(within)).toBe(false);
    expect(rides(walker)).toBe(false);
    walker.run(45);
    expect(rides(walker)).toBe(true);
  });

  it('no bot', () => {
    const bot = walkerAt(52, 80, { bot: true });
    expect(events(bot.run(100), 'tide.carry_changed')).toEqual([]);
    expect(bot.at()).toMatchObject({ x: 52, z: 80 });
  });

  it('a talk in the middle of a gully lasts as long as it lasts, and one ends a ride', () => {
    const content = withTestPeople(waterContent(), ZONE, { trader: { x: 51, z: 40 } });
    const walker = walkerAt(52, 80, { content });
    walker.run(60);
    expect(rides(walker)).toBe(true);
    walker.send(NPC_COMMANDS.interact, { npcId: TEST_TRADER_ID, seq: 5 });
    walker.run(1);
    expect(rides(walker)).toBe(false);
    walker.run(60);
    expect(walker.sim.world.has(walker.entity, NpcSession)).toBe(true);
    const at = walker.at();
    // A minute of talk, no ring and no step.
    const talk = walker.run(600);
    expect(events(talk, 'tide.carry_changed')).toEqual([]);
    expect(walker.at()).toEqual(at);
    walker.send(NPC_COMMANDS.close, {});
    walker.run(39);
    expect(rides(walker)).toBe(false);
    walker.run(3);
    expect(rides(walker)).toBe(true);
  });

  it('two riders of one gully are where the state says, one behind the other', () => {
    const first = walkerAt(52, 80, { content: waterContent(FLOOD) });
    const second = walkerAt(48, 60, { sim: first.sim, id: 'c2' });
    first.run(60);
    expect([rides(first), rides(second)]).toEqual([true, true]);
    expect(first.at().z - second.at().z).toBeGreaterThan(15);
  });
});
