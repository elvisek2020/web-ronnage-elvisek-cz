/**
 * P1 (docs/milestones/T1.md §7.2, design §14 „Water“, „Rides“, „Planner“): the water on the real land with the real `move_to` and the real modules. The rules
 * themselves are in packages/sim/src/modules/tide.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle, ZoneTide } from '@ronnage/content-schema';
import {
  floodedKindAt,
  steerAngleOfHeading,
  tideAt,
  tideKindAt,
  type TideGround,
  type TidePhase,
} from '@ronnage/shared';
import {
  GAME_MODULES,
  isRiding,
  LOCOMOTION_COMMANDS,
  MovePath,
  MOVEMENT_COMMANDS,
  navGridFor,
  Position,
  Run,
  SKILLS_COMMANDS,
  COMBAT_COMMANDS,
  Dead,
  Mob,
  SPAWN_COMMANDS,
  TideWait,
  tideCarryOf,
  tideGroundFor,
  tideNowIn,
  type TickReport,
} from '@ronnage/sim';
import { contextOf } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { duel } from './duel';
import { DEFAULT_INVARIANTS, runSimulation } from './index';
import { createSteerScenario, STEER_DEFAULTS } from './steer-scenario';
import { hourOf } from './tide-hour';
import {
  gulliesOf,
  setHour,
  SHOALS_ZONE,
  tideOfZone,
  visitorAt,
  walkTo,
  withoutCreatures,
  type Visitor,
  type VisitorOptions,
} from './tide-testing';

let real: ContentBundle;
let content: ContentBundle;
let clock: ZoneTide;
let ground: TideGround;

beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  real = result.bundle;
  content = withoutCreatures(real);
  clock = tideOfZone(content);
  ground = tideGroundFor(content, SHOALS_ZONE)!;
});

const visit = (
  x: number,
  z: number,
  phase: TidePhase,
  intoS = 5,
  more: Partial<VisitorOptions> = {},
): Visitor => visitorAt({ content, x, z, worldMs: hourOf(clock, phase, intoS), ...more });

/** One click, measured, the table of T1 §7.2: seconds at low water, and at high water on level 20, 22 and 23. */
const BRODEC = [452, 1666] as const;
const END = [326, 1970] as const;
const WAYS = [
  ['Solná brána of Kotvín → Brodec', [430, 1302], BRODEC, [50, 56, 54, 50]],
  ['Solničky → Brodec', [180, 1240], BRODEC, [58, 59, 59, 58]],
  ['Brodec → Konec světa', BRODEC, END, [39, 40, 40, 38]],
  ['Brodec → Dlouhá kosa', BRODEC, [100, 1764], [41, 42, 42, 42]],
  ['Brodec → Východní lavice', BRODEC, [656, 1758], [25, 29, 29, 25]],
  ['Lipovec → Konec světa', [60, 140], END, [213, 219, 220, 213]],
] as const;
/** 2 100 were played for T1 §12; the first of the eight the current used to carry off are among these. */
const CLICKS = 700;
const HOURS = [
  ['ebb', 20],
  ['flood', 20],
  ['flood', 22],
  ['flood', 23],
] as const;

describe('one click across the shoals', () => {
  it.each(WAYS)('%s', (_name, from, to, seconds) => {
    const walks = HOURS.map(([phase, level]) =>
      walkTo(visit(from[0], from[1], phase, 5, { level }), to[0], to[1]),
    );
    for (const [i, walk] of walks.entries()) {
      expect(walk.missM).toBeLessThan(0.5);
      // Not even whom the water does not slow is led along a gully that runs.
      expect(walk.carried).toBe(false);
      expect(Math.abs(walk.seconds - seconds[i]!)).toBeLessThanOrEqual(2);
    }
    const [ebb, flood20, flood22, flood23] = walks.map((walk) => walk.seconds);
    expect(Math.abs(flood23! - ebb!)).toBeLessThanOrEqual(2);
    expect(flood20).toBeGreaterThan(ebb!);
    expect(flood22).toBeLessThanOrEqual(flood20! + 0.5);
  });

  it('from ninety random places everybody comes home at high water, whoever he is', () => {
    let seed = 11;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const seconds: number[] = [];
    const { bounds } = ground;
    while (seconds.length < 90) {
      const x = bounds.c0 + random() * (bounds.c1 - bounds.c0);
      const z = bounds.r0 + random() * (bounds.r1 - bounds.r0);
      if (tideKindAt(ground, x, z) === 'none') continue;
      const { blocked, cols } = navGridFor(content, SHOALS_ZONE);
      if (blocked[Math.floor(z * 2) * cols + Math.floor(x * 2)]) continue;
      const [toX, toZ] = [BRODEC, END, [236, 1440] as const][seconds.length % 3]!;
      const level = [1, 20, 22, 23][seconds.length % 4]!;
      const walk = walkTo(visit(x, z, 'flood', 5, { level }), toX, toZ);
      expect([walk.missM < 0.5, walk.carried]).toEqual([true, false]);
      seconds.push(walk.seconds);
    }
    expect(Math.max(...seconds)).toBeLessThan(90);
  });

  it('one click from any place of the land to any other is never carried off while the gullies run', () => {
    const places = [
      ...[BRODEC, END, [100, 1764], [90, 1860], [198, 1811], [656, 1758], [357, 1822]],
      ...[
        [220, 1441],
        [430, 1302],
        [180, 1240],
      ],
    ] as const;
    const visitor = visit(...BRODEC, 'flood');
    const { entity, sim } = visitor;
    for (const from of places) {
      for (const to of places) {
        if (from === to) continue;
        for (const [phase, intoS] of [
          ['rising', 100],
          ['flood', 5],
          ['falling', 40],
        ] as const) {
          setHour(sim, hourOf(clock, phase, intoS));
          sim.world.remove(entity, MovePath);
          sim.world.remove(entity, TideWait);
          sim.world.add(entity, Position, { x: from[0], z: from[1], heading: 0 });
          sim.step();
          const { carried, missM } = walkTo(visitor, to[0], to[1]);
          expect([from, to, phase, carried, missM < 0.6]).toEqual([from, to, phase, false, true]);
        }
      }
    }
  });

  it('random clicks while the gullies run: whoever is on his way out is let go, at the meeting of two gullies too', () => {
    const { blocked, cols } = navGridFor(content, SHOALS_ZONE);
    let seed = 29;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const { bounds } = ground;
    const place = (): readonly [number, number] => {
      for (;;) {
        const x = bounds.c0 + random() * (bounds.c1 - bounds.c0);
        const z = bounds.r0 + random() * (bounds.r1 - bounds.r0);
        if (blocked[Math.floor(z * 2) * cols + Math.floor(x * 2)]) continue;
        // Who clicks into a gully or begins in one wants to be there.
        if (tideKindAt(ground, x, z) === 'shoal') return [x, z];
      }
    };
    const visitor = visit(...BRODEC, 'flood');
    const { entity, sim } = visitor;
    const carried: string[] = [];
    for (let n = 0; n < CLICKS; n++) {
      const [from, to] = [place(), place()];
      setHour(sim, hourOf(clock, n % 3 === 2 ? 'falling' : 'flood', 5));
      sim.world.remove(entity, MovePath);
      sim.world.remove(entity, TideWait);
      sim.world.add(entity, Position, { x: from[0], z: from[1], heading: 0 });
      sim.step();
      if (walkTo(visitor, to[0], to[1]).carried) carried.push(`${from.join()} → ${to.join()}`);
    }
    expect(carried).toEqual([]);
  });

  it('a way that begins dry and is overtaken by the water arrives all the same', () => {
    for (const intoS of [0, 60, 90, 120]) {
      const walk = walkTo(visit(...BRODEC, 'rising', intoS, { level: 12 }), ...END);
      expect([intoS, walk.missM < 0.5, walk.carried]).toEqual([intoS, true, false]);
      expect(walk.seconds).toBeLessThan(62);
    }
  });
});

describe('rides', () => {
  /** Stands in a gully near the end the current comes from, until it has carried him. */
  function rideOf(id: string, flow: 1 | -1) {
    const { line } = gulliesOf(content).find((gully) => gully.id === id)!;
    const from = flow === 1 ? line : [...line].reverse();
    const [x, z] = from.find(
      ([px, pz], i) => i >= 1 && tideKindAt(ground, px, pz) === 'gully',
    ) as readonly [number, number];
    const visitor = visit(x, z, flow === 1 ? 'flood' : 'falling');
    const { at, entity, sim } = visitor;
    const waitedFrom = sim.clock.nowMs;
    while (!isRiding(sim.world, entity)) {
      sim.step();
      if (sim.clock.nowMs - waitedFrom > 6000) throw new Error(`${id}: nothing took him`);
    }
    const waitedS = (sim.clock.nowMs - waitedFrom) / 1000;
    let ticks = 0;
    let longestStepM = 0;
    const { blocked, cols } = navGridFor(content, SHOALS_ZONE);
    let closed = 0;
    while (isRiding(sim.world, entity) && ticks < 600) {
      const before = at();
      sim.step();
      ticks++;
      longestStepM = Math.max(longestStepM, Math.hypot(at().x - before.x, at().z - before.z));
      if (blocked[Math.floor(at().z * 2) * cols + Math.floor(at().x * 2)]) closed++;
    }
    const [endX, endZ] = from.at(-1)!;
    const missM = Math.hypot(at().x - endX, at().z - endZ);
    return { waitedS, seconds: ticks / 10, longestStepM, missM, closed };
  }

  // The whole line; T1 §7.2 counts 34, 37, 24, 25, 16, 17, 11 and 13 s from places some way in.
  it.each([
    ['slaniska', 1, 37],
    ['slaniska', -1, 37],
    ['brodec', 1, 26],
    ['brodec', -1, 26],
    ['kosa', 1, 18],
    ['kosa', -1, 18],
    ['lavice', 1, 13],
    ['lavice', -1, 13],
  ] as const)('%s, flow %i: arrives after about %i s', (id, flow, seconds) => {
    const ride = rideOf(id, flow);
    expect(ride.missM).toBeLessThan(0.01);
    expect(ride.waitedS).toBeCloseTo(4, 0);
    expect(ride.longestStepM).toBeLessThanOrEqual(1.2 + 1e-9);
    // Wherever a restart or a lost connection ends it, he stands on open ground.
    expect(ride.closed).toBe(0);
    expect(Math.abs(ride.seconds - seconds)).toBeLessThanOrEqual(1);
  });

  it('from every place of every gully the way to the line is open', () => {
    const { at, entity, sim } = visit(...BRODEC, 'flood');
    const { blocked, cols } = navGridFor(content, SHOALS_ZONE);
    let taken = 0;
    let tooNear = 0;
    let caught: TickReport | null = null;
    for (const phase of ['flood', 'falling'] as const) {
      const before = { taken, tooNear };
      setHour(sim, hourOf(clock, phase, 1));
      sim.step();
      const { bounds } = ground;
      for (let row = bounds.r0; row <= bounds.r1; row++) {
        for (let col = bounds.c0; col <= bounds.c1; col++) {
          // Every ninth cell, another ninth in every row and phase.
          if ((col + 3 * (row % 3) + row) % 9 !== 0) continue;
          const [x, z] = [col + 0.5, row + 0.5];
          if (tideKindAt(ground, x, z) !== 'gully') continue;
          if (blocked[Math.floor(z * 2) * cols + Math.floor(x * 2)]) continue;
          // The hour stands still for this one: a thousand rides are longer than a tide.
          setHour(sim, hourOf(clock, phase, 1));
          sim.world.remove(entity, MovePath);
          sim.world.add(entity, Position, { x, z, heading: 0 });
          caught = sim.step();
          if (!tideCarryOf(sim, entity)) {
            tooNear++;
            continue;
          }
          const wait = sim.world.require(entity, TideWait);
          sim.world.add(entity, TideWait, { ...wait, sinceMs: sim.clock.nowMs - 5000 });
          sim.step();
          expect([x, z, isRiding(sim.world, entity)]).toEqual([x, z, true]);
          taken++;
        }
      }
      expect(taken - before.taken).toBeGreaterThan(1000);
      // Only the last fifteen metres of a line take nobody.
      expect(tooNear - before.tooNear).toBeLessThan((taken - before.taken) / 5);
    }
    expect([caught !== null, at() !== undefined]).toEqual([true, true]);
  });

  it('nobody who only crosses is caught: 1 000 crossings up to 40° aslant, on every level', () => {
    const gullies = gulliesOf(content);
    let seed = 5;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const { blocked, cols } = navGridFor(content, SHOALS_ZONE);
    const isOpen = (x: number, z: number) => !blocked[Math.floor(z * 2) * cols + Math.floor(x * 2)];
    const { at, entity, send, sim } = visit(...BRODEC, 'flood', 1, { level: 20 });
    let crossed = 0;
    let longestS = 0;
    let seq = 1;
    while (crossed < 1000) {
      const { halfM, line } = gullies[crossed % gullies.length]!;
      const i = 1 + Math.floor(random() * (line.length - 3));
      const [a, b] = [line[i]!, line[i + 1]!];
      const along = Math.atan2(b[0] - a[0], b[1] - a[1]);
      const side = random() < 0.5 ? 1 : -1;
      const dir = along + side * (Math.PI / 2 + (random() - 0.5) * ((80 * Math.PI) / 180));
      const point = (d: number) => [a[0] + Math.sin(dir) * d, a[1] + Math.cos(dir) * d] as const;
      const reach = halfM / Math.cos((40 * Math.PI) / 180) + 3;
      const [x, z] = point(-reach);
      const steps = Array.from({ length: 80 }, (_, k) => point(-reach + (2 * reach * k) / 79));
      if (!steps.every(([px, pz]) => isOpen(px, pz))) continue;
      if (floodedKindAt(ground, { share: 1 }, x, z) === 'gully') continue;
      setHour(sim, hourOf(clock, random() < 0.7 ? 'flood' : 'falling', 2));
      sim.world.add(entity, Position, { x, z, heading: 0 });
      sim.step();
      const angle = steerAngleOfHeading(dir);
      let inGully = 0;
      for (let tick = 0; tick < (2 * reach) / 0.5; tick++) {
        send(MOVEMENT_COMMANDS.steer, { angle, seq });
        sim.step();
        if (floodedKindAt(ground, { share: 1 }, at().x, at().z) === 'gully') inGully++;
        expect(isRiding(sim.world, entity)).toBe(false);
      }
      seq++;
      longestS = Math.max(longestS, inGully / 10);
      crossed++;
    }
    expect(longestS).toBeLessThan(4);
    // They really waded through: not a second less than the narrowest gully takes.
    expect(longestS).toBeGreaterThan(2);
  });

  it('an hour of high water: bots cross the gullies all the time and none is ever carried', () => {
    const { sim } = visit(...BRODEC, 'flood', 1);
    const beside = gulliesOf(content).flatMap(({ line }) => line.filter((_, i) => i % 6 === 3));
    const bots = Array.from({ length: 6 }, (_, i) => {
      const [x, z] = beside[i]!;
      return visitorAt({
        content,
        sim,
        id: `bot-${i}`,
        bot: true,
        x,
        z,
        worldMs: hourOf(clock, 'flood', 1),
      });
    });
    const carried = { rides: 0, rings: 0 };
    sim.bus.on('tide.ride_changed', () => void carried.rides++);
    sim.bus.on('tide.carry_changed', ({ entity }) => {
      if (bots.some((bot) => bot.entity === entity)) carried.rings++;
    });
    let crossed = 0;
    for (let tick = 0; tick < 36_000; tick++) {
      if (tick % 3000 === 0) setHour(sim, hourOf(clock, 'flood', 1));
      for (const [i, bot] of bots.entries()) {
        // Half a minute to go somewhere and to stand there, in the middle of a gully every time.
        if ((tick + 50 * i) % 300 !== 0) continue;
        const [x, z] = beside[(i + Math.floor(tick / 300)) % beside.length]!;
        bot.send(MOVEMENT_COMMANDS.moveTo, { x, z, seq: tick });
      }
      sim.step();
      if (tick % 300 === 299) {
        crossed += bots.filter(({ at }) => tideKindAt(ground, at().x, at().z) === 'gully').length;
      }
    }
    expect(crossed).toBeGreaterThan(200);
    // The visitor stands in the village.
    expect(carried).toEqual({ rides: 0, rings: 0 });
  });

  it('the clock of the world jumps: a ride over what is dry now ends where it is', () => {
    const [x, z] = gulliesOf(content)[0]!.line[10]!;
    const visitor = visit(x, z, 'flood');
    const { at, entity, sim } = visitor;
    for (let i = 0; i < 60; i++) sim.step();
    expect(isRiding(sim.world, entity)).toBe(true);
    for (const [phase, carries] of [
      ['ebb', false],
      ['flood', true],
      ['ebb', false],
      ['falling', true],
    ] as const) {
      setHour(sim, hourOf(clock, phase, 5));
      sim.step();
      if (!carries) expect([phase, isRiding(sim.world, entity)]).toEqual([phase, false]);
      const from = at();
      for (let i = 0; i < 60; i++) sim.step();
      const moved = Math.hypot(at().x - from.x, at().z - from.z) > 1;
      expect([phase, moved]).toEqual([phase, carries]);
    }
  });

  it('a restart in the middle of a ride: he wakes up where he was, and the same sea is around him', () => {
    for (const { id, line } of gulliesOf(content)) {
      const start = line.findIndex(([x, z], i) => i > 0 && tideKindAt(ground, x, z) === 'gully');
      const rider = visit(...line[start]!, 'flood', 100);
      for (let i = 0; i < 41; i++) rider.sim.step();
      for (let part = 0; part < 6; part++) {
        for (let i = 0; i < 18; i++) rider.sim.step();
        const { x, z } = rider.at();
        const worldMs = hourOf(clock, 'flood', 100 + rider.sim.clock.nowMs / 1000);
        const back = visitorAt({ content, x, z, worldMs });
        expect([id, back.at().x, back.at().z]).toEqual([id, x, z]);
        // Nothing of the ride was kept: the four seconds begin anew, or he stands at the end.
        expect(isRiding(back.sim.world, back.entity)).toBe(false);
        expect(tideNowIn(contextOf(back.sim), SHOALS_ZONE)).toMatchObject({ flow: 1 });
        const carry = tideCarryOf(back.sim, back.entity);
        if (carry) expect(carry.remainingMs).toBeGreaterThan(3800);
      }
    }
  });
});

it('the same hour gives the same sea at every tick, on whatever side one asks', () => {
  const { sim } = visit(...BRODEC, 'rising', 0);
  const from = hourOf(clock, 'rising', 0);
  for (let i = 1; i <= 1600; i++) {
    sim.step();
    expect(tideNowIn(contextOf(sim), SHOALS_ZONE)).toEqual(tideAt(clock, from + i * sim.tickMs));
  }
});

describe('keys over the shoals with 150 ms', () => {
  it.each([
    ['flood', 0, 1],
    ['flood', 0, 22],
    ['rising', 60, 1],
    ['rising', 60, 22],
    ['falling', 60, 1],
    // P2: the levels of the shoals, reached in the middle of the run: 6, 7.2 and 9 m/s through the water, and the client hears of it a moment late.
    ['flood', 0, 20, 600],
    ['flood', 0, 21, 600],
    ['flood', 0, 22, 600],
    ['rising', 60, 21, 600],
  ] as const)(
    '%s after %i s, level %i: the client is where the server is',
    (tide, tideIntoS, level, levelUpTick?: number) => {
      const scenario = createSteerScenario({
        ...{ content, seed: 7, walkers: 20, tide, tideIntoS, level },
        ...(levelUpTick === undefined ? {} : { levelUpTick }),
      });
      const { violations } = runSimulation({
        ...{ ticks: 1200, seed: 7, tickMs: 100, content, modules: GAME_MODULES },
        invariants: [...DEFAULT_INVARIANTS, ...scenario.invariants],
        beforeTick: (sim, tick) => scenario.beforeTick(sim, tick),
        afterTick: (sim, report) => scenario.afterTick(sim, report),
      });
      // `tide_valid` among them: nobody is quicker than his step.
      expect(violations).toEqual([]);
      const { desync } = scenario.summary();
      expect(desync!.count).toBeGreaterThan(3000);
      expect(desync!.p95).toBeLessThan(STEER_DEFAULTS.maxDesyncM);
      // Hardly ever a step apart, never two of them for longer than an answer takes.
      expect(desync!.nonZero / desync!.count).toBeLessThan(0.06);
      expect(desync!.snaps).toBe(0);
    },
    60_000,
  );
});

describe('a fight in the water is the same fight on land', () => {
  /** Sixteen metres of open shoal to every side, forty centimetres under water at high tide. */
  const RING = { name: 'shoal_ring', x: 258, z: 1568, width: 4, depth: 4 };
  const lasting = (phases: Partial<ZoneTide['phases_s']>): ContentBundle => {
    const zone = real.zones[SHOALS_ZONE]!;
    const map = real.maps[zone.map!]!;
    const moment = 0.001;
    const tide: ZoneTide = {
      ...clock,
      warning_s: moment / 2,
      phases_s: { ebb: moment, rising: moment, flood: moment, falling: moment, ...phases },
    };
    return {
      ...real,
      maps: {
        ...real.maps,
        [map.id]: { ...map, areas: [...map.areas, { kind: 'mob_area', ...RING }] },
      },
      zones: { ...real.zones, [zone.id]: { ...zone, tide, spawns: [] } },
    };
  };
  const with_ = (bundle: ContentBundle, mob: string): ContentBundle => ({
    ...bundle,
    zones: {
      ...bundle.zones,
      [SHOALS_ZONE]: {
        ...bundle.zones[SHOALS_ZONE]!,
        spawns: [{ mob, count: 1, area: RING.name }],
      },
    } as ContentBundle['zones'],
  });

  it('to the last number: both classes, with marks on the ground, dodged and not', () => {
    const [low, high] = [lasting({ ebb: 7200 }), lasting({ flood: 7200 })];
    expect(floodedKindAt(ground, { share: 1 }, RING.x + 2, RING.z + 2)).toBe('shoal');
    const seen = new Set<string>();
    for (const classId of ['class.warden', 'class.rune_mage']) {
      for (const mob of [
        'mob.ash_foreman',
        'mob.brine_boar',
        'mob.brine_matriarch',
        'mob.ember_hound',
      ]) {
        const template = real.mobs[mob]!;
        for (const seed of [1, 2, 3]) {
          const [land, water] = [low, high].map((bundle) =>
            duel({
              ...{ content: with_(bundle, mob), classId, mob: template, seed, area: RING.name },
              ...{ level: Math.min(20, template.level + 1), gear: 'ashen', draughts: 1 },
              ...(seed === 3 ? {} : { dodge: 0.6 }),
            }),
          );
          expect(water).toEqual(land);
          expect(water!.taken).toBeGreaterThan(0);
          seen.add(`${water!.won}`);
        }
      }
    }
    expect(seen.has('true')).toBe(true);
  });

  it('blow by blow and step by step, also for somebody who wants to run', () => {
    const play = (bundle: ContentBundle) => {
      const mob = 'mob.brine_boar';
      const fight = with_(bundle, mob);
      const at = { x: RING.x + 2, z: RING.z + 2 };
      const {
        entity,
        send,
        sim,
        at: where,
      } = visitorAt({
        ...{ content: fight, x: at.x + 1.5, z: at.z, worldMs: 0, level: 20 },
      });
      sim.enqueue({
        ...{ type: SPAWN_COMMANDS.populate, actor: null },
        payload: { zoneId: SHOALS_ZONE },
      });
      const log: unknown[] = [];
      // He walks up to it and begins to run after the first blows: before a fight water slows him, that is what it is for.
      send(LOCOMOTION_COMMANDS.setRun, { run: false });
      sim.step();
      const [foe] = sim.world.query(Mob);
      const { skills } = fight.classes['class.warden']!;
      for (let tick = 0; tick < 600 && !sim.world.has(foe!, Dead); tick++) {
        if (tick === 0 || tick % 40 === 12)
          send(COMBAT_COMMANDS.attack, { entityId: foe, seq: tick });
        if (tick % 17 === 3) {
          const skillId = skills[Math.floor(tick / 17) % skills.length] ?? skills[0]!;
          send(SKILLS_COMMANDS.use, { skillId, targetId: foe, seq: tick });
        }
        if (tick === 15) send(LOCOMOTION_COMMANDS.setRun, { run: true });
        // A step aside in the middle of it, with the keys and with a click.
        if (tick % 40 === 8) send(MOVEMENT_COMMANDS.steer, { angle: 1000 * tick, seq: tick });
        if (tick % 40 === 28) {
          send(MOVEMENT_COMMANDS.moveTo, { x: where().x + 1, z: where().z - 1, seq: tick });
        }
        const { events } = sim.step();
        log.push(
          where(),
          sim.world.get(foe!, Position),
          events.filter(({ type }) => /^(combat|skills|vitals|marks|effects)\./.test(type)),
        );
      }
      return { log, step: sim.world.get(entity, Run)?.wadeStep };
    };
    const [land, water] = [lasting({ ebb: 7200 }), lasting({ flood: 7200 })].map(play);
    expect(land!.log.length).toBeGreaterThan(60);
    expect([land!.step, water!.step]).toEqual([undefined, 5]);
    expect(water!.log).toEqual(land!.log);
  });
});
