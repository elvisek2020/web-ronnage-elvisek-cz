import { NPC_ROLES } from '@ronnage/content-schema';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FOLLOW_LEAD_S, SNAP_ERROR_M } from '../../render/self-motion';
import { MINIMAP_ZOOM_RADII_M } from '../../settings/settings-schema';
import { TEST_WORLD_GUIDE } from '../../world-guide';
import type { CircleView } from './geometry';
import {
  circleMarks,
  entityMarkStyle,
  minimapRadiusM,
  stepMinimapZoom,
  type CircleMark,
  type MarkEntity,
} from './marks';
import { ROLE_COLORS, ROLE_ICON_PATHS } from './role-icons';
import { CON_COLORS, BOT_COLOR, PLAYER_COLOR } from './palette';

const bands = TEST_WORLD_GUIDE.conBands;

const mob = (over: Partial<MarkEntity> = {}): MarkEntity => ({
  id: 7,
  kind: 'mob',
  x: 100,
  z: 100,
  dead: false,
  level: 3,
  aggressive: false,
  ...over,
});

describe('entityMarkStyle', () => {
  it('players are blue diamonds', () => {
    expect(entityMarkStyle(mob({ kind: 'player' }), 3, bands, null)).toEqual({
      shape: 'diamond',
      color: PLAYER_COLOR,
      faded: false,
      ring: false,
    });
  });

  it('a bot of the server never looks like a player (M4.19)', () => {
    const style = entityMarkStyle(mob({ kind: 'player', bot: true }), 3, bands, 7);
    expect(style).toEqual({
      shape: 'diamond',
      color: BOT_COLOR,
      faded: false,
      ring: true,
      small: true,
    });
  });

  it('mobs take the difficulty colour, aggressive ones are triangles, dead ones fade', () => {
    expect(entityMarkStyle(mob({ level: 3 }), 3, bands, null).color).toBe(CON_COLORS.even);
    expect(entityMarkStyle(mob({ level: 10 }), 3, bands, null).color).toBe(CON_COLORS.deadly);
    expect(entityMarkStyle(mob({ level: 1 }), 6, bands, null).color).toBe(CON_COLORS.trivial);
    expect(entityMarkStyle(mob({ aggressive: true }), 3, bands, null).shape).toBe('triangle');
    expect(entityMarkStyle(mob({ dead: true }), 3, bands, null).faded).toBe(true);
    expect(entityMarkStyle(mob(), 3, null, null).color).toBe(CON_COLORS.even);
  });

  it('rings the target', () => {
    expect(entityMarkStyle(mob(), 3, bands, 7).ring).toBe(true);
    expect(entityMarkStyle(mob(), 3, bands, 8).ring).toBe(false);
  });
});

describe('circleMarks', () => {
  const view: CircleView = { centerX: 100, centerZ: 100, bearing: 0, radiusM: 40, radiusPx: 90 };
  const options = { selfLevel: 3, conBands: bands, targetId: null, town: null };

  it('keeps only entities inside the circle', () => {
    const marks = circleMarks(
      view,
      [mob({ id: 1, x: 120 }), mob({ id: 2, x: 150 }), mob({ id: 3, kind: 'player', z: 80 })],
      options,
    );
    expect(marks.map((mark) => mark.key)).toEqual(['mob:1', 'player:3']);
    expect(marks[0]).toMatchObject({ sx: 45, sy: 0, clamped: false });
  });

  it('clamps the town to the rim and draws the target last', () => {
    const marks = circleMarks(view, [mob({ id: 1 }), mob({ id: 2, x: 110 })], {
      ...options,
      targetId: 1,
      town: { x: 100, z: 300 },
    });
    expect(marks.map((mark) => mark.key)).toEqual(['town', 'mob:2', 'mob:1']);
    expect(marks[0]).toMatchObject({ shape: 'town', clamped: true, sx: 0 });
    expect(marks[0]?.sy).toBeCloseTo(84, 9); // rim 90 − 6 px inset
    expect(marks[2]?.ring).toBe(true);
  });
});

describe('minimap zoom', () => {
  it('steps through the radii and clamps', () => {
    expect(MINIMAP_ZOOM_RADII_M).toEqual([24, 40, 60, 72]);
    expect(stepMinimapZoom(1, 1)).toBe(0); // zoom in = smaller radius
    expect(stepMinimapZoom(0, 1)).toBe(0);
    expect(stepMinimapZoom(1, -1)).toBe(2);
    expect(stepMinimapZoom(3, -5)).toBe(3);
    expect(stepMinimapZoom(2.5, 0)).toBe(1);
    expect(minimapRadiusM(0)).toBe(24);
    expect(minimapRadiusM(3)).toBe(72);
    expect(minimapRadiusM(9)).toBe(72);
  });

  it('keeps a click anywhere in the widest circle inside the server move limit', () => {
    // balance.yaml is read as text (the client must not import the content tools).
    const balance = readFileSync(
      new URL('../../../../../content/balance.yaml', import.meta.url),
      'utf8',
    );
    const movement = balance.slice(balance.indexOf('\nmovement:'));
    const number = (key: string): number => {
      const match = new RegExp(`\\n  ${key}: ([0-9.]+)`).exec(movement);
      if (!match?.[1]) throw new Error(`balance.movement.${key} missing`);
      return Number(match[1]);
    };
    const runSpeed = number('player_speed_mps') * number('run_factor');
    const widest = Math.max(...MINIMAP_ZOOM_RADII_M);
    // Drawn vs server position: the lead band while running plus the snap threshold, + 1 m slack.
    const drift = runSpeed * FOLLOW_LEAD_S + SNAP_ERROR_M + 1;
    expect(widest + drift).toBeLessThanOrEqual(number('max_target_distance_m'));
  });
});

describe('waystone marks (M6.2)', () => {
  it('adds stones inside the circle only, coloured by known state, under the entities', () => {
    const view = { centerX: 100, centerZ: 100, bearing: 0, radiusM: 40, radiusPx: 80 };
    const marks = circleMarks(view, [], {
      selfLevel: 1,
      conBands: null,
      targetId: null,
      town: null,
      waystones: [
        { id: 'near', x: 110, z: 100, known: true },
        { id: 'far', x: 300, z: 100, known: true },
        { id: 'grey', x: 100, z: 120, known: false },
      ],
    });
    expect(marks.map((mark) => mark.key)).toEqual(['waystone:near', 'waystone:grey']);
    expect(marks[0]?.shape).toBe('waystone');
    expect(marks[0]?.color).not.toBe(marks[1]?.color);
  });
});

describe('destination flag (M4.15)', () => {
  const view = { centerX: 100, centerZ: 100, bearing: 0, radiusM: 50, radiusPx: 90 };
  const options = { selfLevel: 1, conBands: null, targetId: null, town: null };

  it('a far destination sticks to the rim with its distance, drawn last', () => {
    const marks = circleMarks(view, [], {
      ...options,
      destination: { x: 100, z: 900 },
    });
    const flag = marks.at(-1);
    expect(flag).toMatchObject({ key: 'destination', shape: 'flag', clamped: true });
    expect(flag?.distanceM).toBe(800);
    expect(Math.hypot(flag?.sx ?? 0, flag?.sy ?? 0)).toBeLessThan(80);
  });

  it('a near one stands where it is; none without a walk', () => {
    const near = circleMarks(view, [], { ...options, destination: { x: 110, z: 100 } }).at(-1);
    expect(near).toMatchObject({ clamped: false, sx: 18, sy: 0 });
    expect(circleMarks(view, [], { ...options, destination: null })).toHaveLength(0);
  });
});

describe('people on the minimap (M6)', () => {
  const view = { centerX: 100, centerZ: 100, bearing: 0, radiusM: 50, radiusPx: 80 };
  const options = { selfLevel: 1, conBands: null, targetId: null, town: null };

  it('marks people inside the circle with their role, never on the rim, under the mobs', () => {
    const people = [
      { id: 'npc.smith', x: 110, z: 100, role: 'weaponsmith' as const },
      { id: 'npc.far', x: 200, z: 100, role: 'trader' as const },
    ];
    const mob = {
      id: 5,
      kind: 'mob' as const,
      x: 110,
      z: 100,
      dead: false,
      level: 1,
      aggressive: false,
    };
    const marks = circleMarks(view, [mob], { ...options, people });
    expect(marks.map(({ key }) => key)).toEqual(['npc.smith', 'mob:5']);
    expect(marks[0]).toMatchObject({ shape: 'person', role: 'weaponsmith', clamped: false });
    expect(marks[0]?.sx).toBeCloseTo(16);
    // M6.1: a quest mark is never covered.
    const questMarks = new Map([['npc.smith', 'ready' as const]]);
    const marked = circleMarks(view, [mob], { ...options, people, questMarks });
    expect(marked.map(({ key }) => key)).toEqual(['mob:5', 'npc.smith']);
  });

  it('keeps every drawing readable: off the own arrow, the stone and each other', () => {
    const people = [
      { id: 'npc.a', x: 103, z: 100, role: 'weaponsmith' as const },
      { id: 'npc.b', x: 100, z: 100, role: 'armourer' as const },
      { id: 'npc.c', x: 118, z: 100, role: 'keeper' as const },
      { id: 'npc.d', x: 80, z: 80, role: 'trader' as const },
    ];
    const waystones = [{ id: 'w', x: 118, z: 101, known: true }];
    const marks = circleMarks(view, [], { ...options, people, waystones });
    const of = (key: string) => marks.find((mark) => mark.key === key)!;
    const persons = people.map(({ id }) => of(id));
    for (const [index, mark] of persons.entries()) {
      expect(Math.hypot(mark.sx, mark.sy), mark.key).toBeGreaterThanOrEqual(14.9);
      for (const other of persons.slice(index + 1)) {
        expect(Math.hypot(mark.sx - other.sx, mark.sy - other.sy)).toBeGreaterThan(15);
      }
    }
    const stone = of('waystone:w');
    expect(Math.hypot(of('npc.c').sx - stone.sx, of('npc.c').sy - stone.sy)).toBeGreaterThan(12);
    // Somebody with room around stays where he is.
    expect([of('npc.d').sx, of('npc.d').sy]).toEqual([-32, -32]);
  });

  it('marks the totems of the hall of fame among them, inside the circle and beside each other (ADR 0065)', () => {
    const people = [{ id: 'npc.d', x: 80, z: 80, role: 'trader' as const }];
    const totems = [
      { index: 0, x: 81, z: 80 },
      { index: 1, x: 200, z: 100 },
    ];
    const marks = circleMarks(view, [], { ...options, people, totems });
    expect(marks.map(({ key }) => key).sort()).toEqual(['npc.d', 'totem:0']);
    const [a, b] = marks as [CircleMark, CircleMark];
    expect(Math.hypot(a.sx - b.sx, a.sy - b.sy)).toBeGreaterThan(15);
    expect(marks.find(({ key }) => key === 'totem:0')).toMatchObject({ shape: 'totem' });
  });

  it('has an own drawing and cloth for every role', () => {
    const drawings = NPC_ROLES.map((role) => ROLE_ICON_PATHS[role].join());
    expect(new Set(drawings).size).toBe(NPC_ROLES.length);
    expect(new Set(NPC_ROLES.map((role) => ROLE_COLORS[role])).size).toBe(NPC_ROLES.length);
  });
});

describe('quests on the minimap (M6.1)', () => {
  const view: CircleView = { centerX: 100, centerZ: 100, bearing: 0, radiusM: 40, radiusPx: 90 };
  const options = { selfLevel: 3, conBands: bands, targetId: null, town: null };
  const people = [
    { id: 'npc.a', x: 110, z: 100, role: 'keeper' as const },
    { id: 'npc.b', x: 90, z: 100, role: 'trader' as const },
  ];

  it('a quest mark stands in place of the role', () => {
    const marks = circleMarks(view, [], {
      ...options,
      people,
      questMarks: new Map([['npc.a', 'main']]),
    });
    expect(marks.map(({ key, shape, quest, role }) => [key, shape, quest ?? role])).toEqual([
      ['npc.b', 'person', 'trader'],
      ['npc.a', 'quest', 'main'],
    ]);
  });

  const goalOf = (goal: { x: number; z: number; metres: number }, more = {}) =>
    circleMarks(view, [], { ...options, ...more, goal: { kind: 'side', ...goal } }).find(
      ({ key }) => key === 'goal',
    );

  it('the goal sits on the rim with its distance, inside its area there is none', () => {
    const far = goalOf({ x: 300, z: 100, metres: 170 });
    expect(far).toMatchObject({ clamped: true, quest: 'side', distanceM: 170 });
    expect(goalOf({ x: 105, z: 100, metres: 5 })).toMatchObject({ clamped: false });
    expect(goalOf({ x: 105, z: 100, metres: 0 })).toBeUndefined();
  });

  it('one distance on the rim is enough, and a marked person is no second goal', () => {
    const destination = { x: 300, z: 100 };
    expect(goalOf({ x: 300, z: 100, metres: 170 }, { destination })?.distanceM).toBeUndefined();
    const marked = { people, questMarks: new Map([['npc.a', 'ready' as const]]) };
    expect(goalOf({ x: 110, z: 100, metres: 10 }, marked)).toBeUndefined();
  });
});

describe('the step of an event (R2.3)', () => {
  const view: CircleView = { centerX: 100, centerZ: 100, bearing: 0, radiusM: 50, radiusPx: 100 };
  const options = { selfLevel: 5, conBands: bands, targetId: null, town: null };
  const step = { key: 'event', kind: 'step' as const, x: 200, z: 100, radius: 20, label: '' };
  const fire = { key: 'fire:0', kind: 'fire' as const, x: 110, z: 100, radius: 0, label: '' };
  const keys = (events: (typeof step | typeof fire)[], over = {}) =>
    circleMarks(view, [], { ...options, events, ...over }).map(({ key }) => key);

  it('stands on the rim with its distance, its fires only inside the circle', () => {
    const [mark] = circleMarks(view, [], { ...options, events: [step] });
    expect(mark).toMatchObject({ shape: 'event', clamped: true, distanceM: 80 });
    expect(keys([step, fire])).toEqual(['event', 'fire:0']);
    expect(keys([{ ...fire, x: 180 }])).toEqual([]);
  });

  it('leaves the metres to the goal of a quest that lies the same way: two numbers would lie over each other', () => {
    const metres = (z: number) => {
      const goal = { x: 220, z, kind: 'daily' as const, metres: 100 };
      const marks = circleMarks(view, [], { ...options, events: [step], goal });
      return marks.map(({ key, distanceM }) => [key, distanceM]);
    };
    expect(metres(110)).toEqual([
      ['goal', 100],
      ['event', undefined],
    ]);
    expect(metres(220)).toEqual([
      ['goal', 100],
      ['event', 80],
    ]);
  });

  it('no number of a goal on the rim under a flame inside the circle: it would be read as the way to the fire', () => {
    const goal = { x: 220, z: 100, kind: 'main' as const, metres: 100 };
    const numbers = (events: (typeof step | typeof fire)[]) =>
      circleMarks(view, [], { ...options, events, goal })
        .filter(({ clamped }) => clamped)
        .map(({ key, distanceM }) => [key, distanceM]);
    expect(numbers([{ ...step, x: 135 }])).toEqual([['goal', undefined]]);
    expect(numbers([{ ...fire, x: 135 }])).toEqual([['goal', undefined]]);
    // Far enough from it the number stays.
    expect(numbers([{ ...step, x: 122 }])).toEqual([['goal', 100]]);
  });

  it('does not point at the ground one stands on, nor where the goal of a quest leads', () => {
    expect(keys([{ ...step, x: 110 }, fire])).toEqual(['fire:0']);
    const goal = { x: 200, z: 100, kind: 'daily' as const, metres: 80 };
    expect(keys([step], { goal })).toEqual(['goal']);
  });
});
