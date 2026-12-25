import type { ContentBundle } from '@ronnage/content-schema';
import type { GroundMarkMessage } from '@ronnage/protocol';
import { insideMark } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { hurtingGroundOf, hurtsAt, StepOff, wayOff } from './hazards';
import { isReachable, type BotGrid } from './nav';

/** 10 × 10 m, a crack over x 4–6 m; column 0–0.5 m is a wall. */
const grid: BotGrid = {
  zoneId: 'zone.test',
  cols: 20,
  rows: 20,
  cellSize: 0.5,
  width: 10,
  depth: 10,
  spawn: { x: 1, z: 1 },
  reachable: Uint8Array.from({ length: 400 }, (_, i) => (i % 20 === 0 ? 0 : 1)),
};
const content = (grounds: Record<string, unknown> | undefined) =>
  ({
    zones: { 'zone.test': { map: 'map.test' } },
    maps: {
      'map.test': {
        ground: {
          cols: 10,
          rows: 10,
          cell_size_m: 1,
          palette: ['grass', 'ember'],
          runs: Array.from({ length: 10 }, () => [4, 0, 2, 1, 4, 0]).flat(),
        },
      },
    },
    balance: { hazards: grounds && { grounds } },
  }) as unknown as ContentBundle;
const ground = hurtingGroundOf(content({ ember: {} }), grid)!;

describe('ground that hurts', () => {
  it('is known from the map and the rules', () => {
    expect(hurtingGroundOf(content(undefined), grid)).toBeNull();
    expect(hurtingGroundOf(content({}), grid)).toBeNull();
    expect([3.9, 4.1, 5.9, 6.1].map((x) => hurtsAt(ground, x, 5))).toEqual([
      false,
      true,
      true,
      false,
    ]);
    expect(hurtsAt(ground, -1, 5)).toBe(false);
  });

  it('is no destination, neither is its edge; the grid of the zone stays as it was', () => {
    expect([3.4, 3.6, 5, 6.4, 6.6].map((x) => isReachable(ground.grid, x, 5))).toEqual([
      true,
      false,
      false,
      false,
      true,
    ]);
    expect(isReachable(ground.grid, 0.2, 5)).toBe(false);
    expect(isReachable(grid, 5, 5)).toBe(true);
  });

  it('is left on the shorter side', () => {
    expect(wayOff(ground, { x: 4.4, z: 5.2 })).toEqual({ x: 3.25, z: 5.25 });
    expect(wayOff(ground, { x: 5.6, z: 5.2 })).toEqual({ x: 6.75, z: 5.25 });
    expect(wayOff(ground, { x: 3.2, z: 5.2 })).toEqual({ x: 3.25, z: 5.25 });
    const lava = { ...ground, grid: { ...ground.grid, reachable: new Uint8Array(400) } };
    expect(wayOff(lava, { x: 5, z: 5 })).toBeNull();
  });
});

describe('StepOff', () => {
  const on = { x: 4.4, z: 5.2, moving: false };
  const edge = { x: 3.98, z: 5.2, moving: false };

  it('leaves at once, waits for the few steps and asks again when it still stands there', () => {
    const reflex = new StepOff(ground);
    expect(reflex.tick(1000, on)).toEqual({ x: 3.25, z: 5.25 });
    expect(reflex.tick(1250, on)).toBe('wait');
    expect(reflex.tick(1800, on)).toBe('wait');
    expect(reflex.tick(2000, on)).toEqual({ x: 3.25, z: 5.25 });
    expect(reflex.tick(3000, { x: 3.25, z: 5.25, moving: false })).toBeNull();
  });

  it('lets a walk over a crack go on', () => {
    const reflex = new StepOff(ground);
    reflex.onState('ember');
    expect(reflex.tick(0, { ...on, moving: true })).toBeNull();
  });

  it('beside a crack it moves only while it burns', () => {
    const reflex = new StepOff(ground);
    expect(reflex.tick(0, edge)).toBeNull();
    reflex.onState('ember');
    expect(reflex.tick(0, edge)).toEqual({ x: 3.25, z: 5.25 });
    reflex.onState(null);
    expect(reflex.tick(5000, edge)).toBeNull();
  });

  it('does nothing where nothing hurts', () => {
    const reflex = new StepOff();
    reflex.onState('ember');
    expect(reflex.tick(0, on)).toBeNull();
  });
});

describe('StepOff out of a mark', () => {
  /** 40 × 40 m, open. */
  const field: BotGrid = {
    ...grid,
    cols: 80,
    rows: 80,
    width: 40,
    depth: 40,
    reachable: new Uint8Array(6400).fill(1),
  };
  const mark = (more: Partial<GroundMarkMessage> = {}): GroundMarkMessage => ({
    id: 7,
    source: 3,
    skillId: 'skill.stomp',
    side: 'mob',
    shape: { kind: 'circle', r: 3 },
    x: 20,
    z: 20,
    heading: 0,
    remainingMs: 2000,
    totalMs: 2000,
    ...more,
  });
  const at = (x: number, z: number, moving = false) => ({ x, z, moving });
  const near = (x: number, z: number) => ({
    x: expect.closeTo(x) as number,
    z: expect.closeTo(z) as number,
  });
  const reflexOf = (random = 0.5, on: BotGrid | null = field) =>
    new StepOff(null, on, () => random);

  it('goes by the shortest way after it has noticed it, 0.4 to 0.9 s, also out of a walk', () => {
    for (const [random, noticedMs] of [
      [0, 400],
      [0.999, 899],
    ] as const) {
      const reflex = reflexOf(random);
      reflex.onMark(1000, mark());
      expect(reflex.tick(1000 + noticedMs - 1, at(22, 20))).toBeNull();
      const to = reflex.tick(1000 + noticedMs + 1, at(22, 20, true));
      expect(to).toEqual(near(23.05, 20));
      expect(reflex.tick(1000 + noticedMs + 200, at(22.5, 20, true))).toBe('wait');
    }
  });

  it('stays out until the mark is over, however far the fight has gone on without it', () => {
    const reflex = reflexOf();
    reflex.onMark(0, mark());
    expect(reflex.tick(700, at(22, 20))).toEqual(near(23.05, 20));
    expect(reflex.tick(1500, at(23.05, 20))).toBe('wait');
    reflex.onMarkEnd(7);
    expect(reflex.tick(1600, at(23.05, 20))).toBeNull();
    // The end was never heard (out of sight).
    reflex.onMark(5000, mark({ id: 8 }));
    expect(reflex.tick(5700, at(22, 20))).not.toBeNull();
    expect(reflex.tick(6900, at(23.05, 20))).toBe('wait');
    expect(reflex.tick(7001, at(23.05, 20))).toBeNull();
  });

  it('minds neither marks of players nor those it does not stand in', () => {
    const reflex = reflexOf();
    reflex.onMark(0, mark({ side: 'player' }));
    reflex.onMark(0, mark({ id: 9, x: 30 }));
    expect(reflex.tick(1000, at(22, 20))).toBeNull();
  });

  it('never steps into another one, onto burning ground or into a wall', () => {
    const reflex = reflexOf();
    const other = mark({ id: 8, x: 25 });
    reflex.onMark(0, mark());
    reflex.onMark(0, other);
    const to = reflex.tick(1000, at(22, 20)) as { x: number; z: number };
    for (const place of [mark(), other]) expect(insideMark(place, to.x, to.z, 0)).toBe(false);
    const walled = { ...field, reachable: field.reachable.slice() };
    for (let row = 0; row < 80; row++) walled.reachable[row * 80 + 45] = 0;
    const beside = reflexOf(0.5, walled);
    beside.onMark(0, mark());
    expect((beside.tick(1000, at(22, 20)) as { x: number }).x).toBeLessThan(22.5);
  });

  it('walks round another one: it could land on whoever crosses it', () => {
    const reflex = reflexOf();
    reflex.onMark(0, mark());
    // A narrow one right on the shortest way, open ground behind it.
    const other = mark({ id: 8, x: 22.6, shape: { kind: 'circle', r: 0.3 }, remainingMs: 1100 });
    reflex.onMark(0, other);
    const from = at(22, 20);
    const to = reflex.tick(700, from) as { x: number; z: number };
    for (let i = 0; i <= 50; i++) {
      const [x, z] = [from.x + ((to.x - from.x) * i) / 50, from.z + ((to.z - from.z) * i) / 50];
      expect(insideMark(other, x, z, 0), `${x} ${z}`).toBe(false);
    }
    expect(insideMark(mark(), to.x, to.z, 0)).toBe(false);
  });

  it('comes before the wait of a step off burning ground', () => {
    const reflex = new StepOff(ground, { ...grid, reachable: ground.grid.reachable }, () => 0);
    expect(reflex.tick(0, at(4.4, 5.2))).toEqual({ x: 3.25, z: 5.25 });
    reflex.onMark(0, mark({ x: 3.25, z: 5.25, shape: { kind: 'circle', r: 1.5 } }));
    expect(reflex.tick(100, at(3.25, 5.25))).toBe('wait');
    const to = reflex.tick(401, at(3.25, 5.25)) as { x: number; z: number };
    expect(Math.hypot(to.x - 3.25, to.z - 5.25)).toBeGreaterThan(1.5);
    expect(isReachable(ground.grid, to.x, to.z)).toBe(true);
  });

  it('hears the same mark again after a `self` without noticing it anew', () => {
    const reflex = reflexOf();
    reflex.onMark(0, mark());
    reflex.onMark(600, mark({ remainingMs: 1400 }));
    expect(reflex.tick(700, at(22, 20))).not.toBeNull();
  });

  it('a bot of the load tool stands still', () => {
    const reflex = new StepOff();
    reflex.onMark(0, mark());
    expect(reflex.tick(1000, at(22, 20))).toBeNull();
  });
});
