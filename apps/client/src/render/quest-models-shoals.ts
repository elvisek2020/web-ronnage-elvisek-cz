/**
 * P2 to P5 (docs/milestones/T2.md §7.4): what one uses on the shoals. The same rules as in `quest-models.ts`: one merged geometry, vertex colours, own light by
 * vertex. The front is +z.
 */
import {
  BoxGeometry,
  ConeGeometry,
  Euler,
  IcosahedronGeometry,
  LatheGeometry,
  Matrix4,
  OctahedronGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector2,
} from 'three';
import {
  deg,
  IRON,
  placed,
  rock,
  STONE,
  STONE_DARK,
  tube,
  TURQUOISE,
  WOOD,
  WOOD_DARK,
  type Part,
  type QuestModelLook,
} from './quest-model-parts';

const BLEACHED = '#a89a82';
const BLEACHED_DARK = '#857860';
const RED = '#b23a2c';
const WHITE = '#ece6d8';
const FLAME = '#ffc46a';
const DARK_GLASS = '#4d5a5c';
const PEARL = '#f3efe6';
const WEED = '#4c6a4a';
const SAND = '#c4b08a';

const lamp = { light: FLAME, stays: true, shadow: true } as const;

export const SHOAL_LOOKS = {
  lookout_lamp: { ...lamp, haloM: 0.7, haloY: 1.5, halo: 0.45, height: 1.9 },
  survey_pole: {
    light: '#ffe0a0',
    haloM: 0.8,
    haloY: 0.5,
    halo: 0.3,
    height: 2.5,
    stays: true,
    shadow: true,
  },
  oyster: { light: '#dff6ff', haloM: 0.9, haloY: 0.3, halo: 0.7, height: 0.8, ring: 'ripple' },
  // The slab stands there already (`tide/landmarks.ts`): only what lights up at its foot.
  word_stone: { haloM: 2.6, haloY: 1.6, halo: 0.6, height: 2.4, ringM: 2.3 },
  shrine_lantern: { ...lamp, haloM: 0.6, haloY: 0.62, halo: 0.6, height: 1.1 },
  shore_stick: { light: '#ffe0a0', haloY: 0.6, halo: 0.35, height: 1.5, shadow: true },
  fish_trap: {
    light: '#ffe0a0',
    haloY: 0.4,
    halo: 0.3,
    height: 0.9,
    ringM: 1.2,
    lies: true,
    shadow: true,
  },
  dam_stones: {
    light: '#ffe0a0',
    haloY: 0.4,
    halo: 0.3,
    height: 0.9,
    ringM: 1.4,
    stays: true,
    shadow: true,
  },
  sunk_coach: {
    light: '#ffd58a',
    haloM: 1.4,
    haloY: 0.8,
    halo: 0.25,
    height: 1.7,
    ringM: 2,
    shadow: true,
  },
  patrol_boat: {
    light: '#ffd58a',
    haloM: 1.4,
    haloY: 0.6,
    halo: 0.25,
    height: 1.2,
    ringM: 2.2,
    shadow: true,
  },
  oil_jar: { light: '#ffcf8a', haloY: 0.5, halo: 0.4, height: 1, shadow: true, scale: 1.25 },
  tide_lamp: { ...lamp, haloM: 0.9, haloY: 1.86, halo: 0.35, height: 2.4, ringM: 1.1 },
} as const satisfies Record<string, Partial<QuestModelLook>>;
export type ShoalShape = keyof typeof SHOAL_LOOKS;

export const isShoalShape = (shape: string): shape is ShoalShape =>
  Object.hasOwn(SHOAL_LOOKS, shape);

/** A storm lantern hanging from (x, y, z): tin cap, glass in a cage, ring. `size` 1 = 0.42 m high. */
export function stormLantern(
  [x, y, z]: readonly [number, number, number],
  size: number,
  lit: boolean,
): Part[] {
  const s = size;
  const wires = [0, 1, 2, 3].map((i): Part => {
    const a = deg(i * 90 + 45);
    return {
      geometry: tube(0.008 * s, 0.008 * s, 0.24 * s, 4),
      color: IRON,
      at: [x + 0.1 * s * Math.cos(a), y - 0.25 * s, z + 0.1 * s * Math.sin(a)],
    };
  });
  return [
    { geometry: new TorusGeometry(0.05 * s, 0.008 * s, 4, 10), color: IRON, at: [x, y, z] },
    { geometry: new ConeGeometry(0.12 * s, 0.09 * s, 8), color: IRON, at: [x, y - 0.09 * s, z] },
    {
      geometry: tube(0.075 * s, 0.09 * s, 0.22 * s, 8),
      color: lit ? FLAME : DARK_GLASS,
      at: [x, y - 0.25 * s, z],
      glow: lit ? 1.7 : 0,
    },
    { geometry: tube(0.1 * s, 0.12 * s, 0.07 * s, 8), color: IRON, at: [x, y - 0.4 * s, z] },
    ...wires,
  ];
}

/** Height of the glass of `tide_lamp` above the ground (m). */
export const TIDE_LAMP_GLASS_M = 1.86;
/** The glass hangs so far beside the middle (m). */
export const TIDE_LAMP_GLASS_X = 0.06;

/** The post of 2 m; what stands in the water has weed at its foot. */
function tideLamp(lit: boolean): Part[] {
  return [
    { geometry: tube(0.06, 0.085, 2.5, 7), color: BLEACHED_DARK, at: [-0.3, 1.05, 0], grain: 0.14 },
    { geometry: tube(0.092, 0.1, 0.45, 7), color: WEED, at: [-0.3, 0.2, 0], grain: 0.2 },
    { geometry: new BoxGeometry(0.52, 0.06, 0.06), color: BLEACHED_DARK, at: [-0.1, 2.2, 0] },
    {
      geometry: new BoxGeometry(0.34, 0.045, 0.045),
      color: BLEACHED_DARK,
      at: [-0.17, 2.06, 0],
      turn: [0, 0, 45],
    },
    ...stormLantern([TIDE_LAMP_GLASS_X, 2.16, 0], 1.25, lit),
    ...[0, 1, 2, 3].map((i): Part => ({
      geometry: rock(0.12 + (i % 2) * 0.04),
      color: STONE,
      at: [-0.3 + 0.2 * Math.cos(i * 1.6), 0.03, 0.2 * Math.sin(i * 1.6)],
      turn: [i * 50, i * 70, 0],
    })),
  ];
}

/** A tripod of driftwood with a big lamp and a tin mirror behind it. */
function lookoutLamp(lit: boolean): Part[] {
  const legs = [30, 150, 270].map((a): Part =>
    placed(
      {
        geometry: tube(0.03, 0.045, 1.7, 6),
        color: BLEACHED,
        at: [0, 0.8, 0.32],
        turn: [-20, 0, 0],
        grain: 0.12,
      },
      new Matrix4().makeRotationY(deg(a)),
    ),
  );
  return [
    ...legs,
    { geometry: tube(0.13, 0.15, 0.06, 8), color: WOOD_DARK, at: [0, 1.62, 0] },
    ...stormLantern([0, 1.72, 0.1], 1.1, lit),
    {
      geometry: new SphereGeometry(0.24, 10, 5, 0, Math.PI * 2, 0, 1.1),
      color: '#c9cfd0',
      at: [0, 1.42, -0.18],
      turn: [90, 0, 0],
      glow: lit ? 0.35 : 0.05,
    },
  ];
}

/** Red and white by feet; once it was read a rag of Čeněk flies from it. */
function surveyPole(used: boolean): Part[] {
  return [
    ...Array.from({ length: 8 }, (_, i): Part => ({
      geometry: tube(0.035, 0.035, 0.3, 7),
      color: i % 2 ? RED : WHITE,
      at: [0, 0.12 + i * 0.3, 0],
      grain: 0.06,
    })),
    { geometry: new ConeGeometry(0.05, 0.12, 7), color: IRON, at: [0, 2.43, 0] },
    ...[0, 1, 2].map((i): Part => ({
      geometry: rock(0.13),
      color: STONE_DARK,
      at: [0.14 * Math.cos(i * 2.1), 0.03, 0.14 * Math.sin(i * 2.1)],
      turn: [i * 60, i * 45, 0],
    })),
    ...(used
      ? [
          {
            geometry: new BoxGeometry(0.42, 0.22, 0.015),
            color: '#e2b23c',
            at: [0.24, 2.15, 0] as const,
            turn: [0, 12, -6] as const,
          },
        ]
      : []),
  ];
}

/** Open, the pearl in it. */
function oyster(): Part[] {
  const shell = (lower: boolean): Part => ({
    geometry: new SphereGeometry(0.27, 9, 4, 0, Math.PI * 2, 0, 1.15),
    color: lower ? '#6d6a66' : '#7f7b74',
    at: lower ? [0, 0.17, 0] : [0, 0.3, -0.17],
    turn: lower ? [180, 0, 0] : [-52, 0, 0],
    scale: [1.1, 0.6, 1],
    grain: 0.2,
  });
  return [
    shell(true),
    shell(false),
    {
      geometry: tube(0.23, 0.2, 0.03, 9),
      color: '#d9d2cc',
      at: [0, 0.15, 0.01],
      glow: 0.08,
    },
    {
      geometry: new IcosahedronGeometry(0.075, 1),
      color: PEARL,
      at: [0.02, 0.22, 0.03],
      glow: 0.6,
    },
    { geometry: rock(0.2), color: STONE_DARK, at: [-0.22, 0.02, -0.14] },
    { geometry: rock(0.14), color: STONE, at: [0.24, 0.02, -0.1], turn: [30, 60, 0] },
  ];
}

/** A ring of wet pebbles with a rune light between them. */
const wordStone = (): Part[] =>
  Array.from({ length: 12 }, (_, i): Part => {
    const a = deg(i * 30);
    const light = i % 3 === 0;
    return {
      geometry: light ? new OctahedronGeometry(0.09, 0) : rock(0.12 + (i % 2) * 0.05),
      color: light ? TURQUOISE : STONE_DARK,
      at: [2.05 * Math.cos(a), light ? 0.32 : 0.04, 2.05 * Math.sin(a)],
      turn: [i * 40, i * 65, 0],
      glow: light ? 1 : 0,
      float: light ? 0.06 : 0,
      grain: light ? 0 : 0.14,
    };
  });

/** A small house of stone for one light. */
function shrineLantern(lit: boolean): Part[] {
  return [
    { geometry: new BoxGeometry(0.5, 0.16, 0.5), color: STONE_DARK, at: [0, 0.08, 0], grain: 0.1 },
    { geometry: tube(0.13, 0.17, 0.26, 6), color: STONE, at: [0, 0.29, 0], grain: 0.1 },
    { geometry: new BoxGeometry(0.42, 0.06, 0.42), color: STONE, at: [0, 0.45, 0], grain: 0.1 },
    ...[-1, 1].flatMap((sx) =>
      [-1, 1].map((sz): Part => ({
        geometry: new BoxGeometry(0.06, 0.28, 0.06),
        color: STONE,
        at: [sx * 0.15, 0.62, sz * 0.15],
      })),
    ),
    {
      geometry: new BoxGeometry(0.2, 0.24, 0.2),
      color: lit ? FLAME : DARK_GLASS,
      at: [0, 0.61, 0],
      glow: lit ? 1.7 : 0,
    },
    {
      geometry: new ConeGeometry(0.4, 0.22, 4).rotateY(Math.PI / 4),
      color: STONE_DARK,
      at: [0, 0.87, 0],
      grain: 0.1,
    },
  ];
}

/** Marks of an old shore: a crooked stick with notches and a rag. */
const shoreStick = (): Part[] => [
  {
    geometry: tube(0.035, 0.055, 1.5, 6),
    color: BLEACHED,
    at: [0, 0.68, 0],
    turn: [4, 0, 7],
    grain: 0.16,
  },
  ...[0.7, 0.82, 0.94, 1.14].map((y): Part => ({
    geometry: tube(0.052, 0.052, 0.025, 6),
    color: WOOD_DARK,
    at: [-y * 0.12 + 0.08, y, y * 0.07 - 0.05],
    turn: [4, 0, 7],
  })),
  {
    geometry: new BoxGeometry(0.2, 0.13, 0.015),
    color: '#5f86a0',
    at: [0, 1.28, 0.05],
    turn: [0, 20, -14],
  },
  { geometry: tube(0.12, 0.26, 0.1, 8), color: SAND, at: [0, 0.03, 0], grain: 0.1 },
];

/** A basket of willow on its side: hoops, rods, a dark mouth. */
function fishTrap(): Part[] {
  const lying = new Matrix4().makeRotationZ(deg(90)).setPosition(0, 0.31, 0);
  const radius = (t: number) => 0.3 - 0.16 * t * t;
  const hoops = [0, 0.35, 0.7, 1].map((t): Part => ({
    geometry: new TorusGeometry(radius(t), 0.022, 4, 12),
    color: WOOD,
    at: [0, 0.45 - t * 0.95, 0],
    turn: [90, 0, 0],
  }));
  const rods = Array.from({ length: 10 }, (_, i): Part[] => {
    const a = deg(i * 36);
    return [0, 1].map((half): Part => {
      const [t0, t1] = [half * 0.5, half * 0.5 + 0.5];
      const [r0, r1] = [radius(t0), radius(t1)];
      const r = (r0 + r1) / 2;
      const lean = Math.atan2(r0 - r1, 0.475);
      return placed(
        {
          geometry: tube(0.012, 0.012, 0.49, 3),
          color: i % 2 ? BLEACHED_DARK : WOOD,
          at: [0, 0.45 - ((t0 + t1) / 2) * 0.95, r],
          turn: [(lean * 180) / Math.PI, 0, 0],
        },
        new Matrix4().makeRotationY(a),
      );
    });
  }).flat();
  return [
    ...[...hoops, ...rods].map((part) => placed(part, lying)),
    { geometry: tube(0.02, 0.02, 0.7, 5), color: BLEACHED, at: [0.55, 0.25, 0.32], grain: 0.1 },
    ...[0, 1, 2].map((i): Part => ({
      geometry: new BoxGeometry(0.2, 0.05, 0.08),
      color: '#9fb4bd',
      at: [-0.12 + i * 0.16, 0.12, 0.04 * (i - 1)],
      turn: [0, i * 24, 12],
      glow: 0.06,
    })),
  ];
}

/** Two pegs and a cord where a stone is missing; then the stones lie there. */
function damStones(used: boolean): Part[] {
  const pegs = [-0.75, 0.75].flatMap((x): Part[] => [
    { geometry: tube(0.03, 0.045, 0.7, 5), color: BLEACHED, at: [x, 0.3, 0], grain: 0.12 },
  ]);
  const cord: Part = {
    geometry: new BoxGeometry(1.5, 0.014, 0.014),
    color: '#cdb98d',
    at: [0, 0.56, 0],
  };
  const stones: readonly (readonly [number, number, number, number])[] = used
    ? [
        [-0.5, 0.14, 0.05, 0.27],
        [0, 0.15, -0.04, 0.3],
        [0.5, 0.14, 0.03, 0.26],
        [-0.26, 0.42, 0, 0.22],
        [0.25, 0.43, 0.02, 0.23],
      ]
    : [
        [-0.42, 0.06, 0.08, 0.17],
        [0.36, 0.05, -0.06, 0.15],
      ];
  return [
    ...pegs,
    cord,
    ...stones.map(([x, y, z, r], i): Part => ({
      geometry: rock(r),
      color: i % 2 ? STONE : STONE_DARK,
      at: [x, y, z],
      turn: [i * 47, i * 71, i * 23],
      scale: [1.15, 0.85, 1],
      grain: 0.12,
    })),
  ];
}

const wheel = (r: number): Part[] => [
  { geometry: new TorusGeometry(r, 0.045, 5, 16), color: WOOD_DARK },
  { geometry: tube(0.08, 0.08, 0.14, 8), color: IRON, turn: [90, 0, 0] },
  ...[0, 60, 120].map((a): Part => ({
    geometry: new BoxGeometry(r * 2, 0.05, 0.035),
    color: WOOD,
    turn: [0, 0, a],
  })),
];

/** The front half of the coach whose back half walks about on a crab: up to the door in the sand. */
function sunkCoach(): Part[] {
  const lean = new Matrix4().makeRotationZ(deg(-13)).setPosition(0, -0.1, 0);
  const at = (parts: readonly Part[], matrix: Matrix4) =>
    parts.map((part) => placed(placed(part, matrix), lean));
  const body: Part[] = [
    { geometry: new BoxGeometry(1.5, 1.1, 1.25), color: '#5a2f33', at: [0, 0.75, 0], grain: 0.06 },
    { geometry: new BoxGeometry(1.66, 0.09, 1.42), color: '#2f2226', at: [0, 1.34, 0] },
    { geometry: new BoxGeometry(0.62, 0.42, 1.3), color: '#22282c', at: [0.08, 0.95, 0] },
    ...[-1, 1].map((side): Part => ({
      geometry: new BoxGeometry(1.54, 0.05, 0.03),
      color: '#c79a4a',
      at: [0, 0.62, side * 0.64],
    })),
    { geometry: new BoxGeometry(0.5, 0.08, 1.1), color: WOOD_DARK, at: [1, 0.72, 0] },
    { geometry: tube(0.035, 0.05, 1.6, 6), color: WOOD, at: [1.7, 0.42, 0.1], turn: [0, 0, 70] },
  ];
  return [
    ...at(body, new Matrix4()),
    ...at(wheel(0.46), new Matrix4().makeTranslation(0.62, 0.3, 0.75)),
    ...[
      [-0.6, 0.6, 0.75],
      [0.2, -0.75, 0.7],
      [-0.9, -0.3, 0.6],
    ].map(([x, z, r]): Part => ({
      geometry: tube(r! * 0.35, r!, 0.36, 9),
      color: SAND,
      at: [x!, 0.05, z!],
      grain: 0.08,
    })),
  ];
}

/** The boat of the patrol of Kotvín, blue and white, stranded on its side, with an oar. */
function patrolBoat(): Part[] {
  const lean = new Matrix4().makeRotationZ(deg(24)).setPosition(0, 0.12, 0);
  const ribs = 7;
  const wide = (t: number) => 0.62 * Math.sin(Math.PI * (0.14 + t * 0.83)) ** 0.7;
  const planks = Array.from({ length: ribs }, (_, i): Part[] => {
    const t = (i + 0.5) / ribs;
    const z = (t - 0.5) * 3;
    // Every plank follows the curve of the side and reaches a little into the next one.
    const out = wide((i + 1) / ribs) - wide(i / ribs);
    const long = Math.hypot(out, 3 / ribs) + 0.09;
    const yaw = (Math.atan2(out, 3 / ribs) * 180) / Math.PI;
    return [-1, 1].flatMap((side): Part[] => [
      {
        geometry: new BoxGeometry(0.05, 0.42, long),
        color: '#2f5f88',
        at: [side * wide(t), 0.46, z],
        turn: [0, side * yaw, side * -16],
      },
      {
        geometry: new BoxGeometry(0.07, 0.07, long),
        color: WHITE,
        at: [side * (wide(t) + 0.06), 0.68, z],
        turn: [0, side * yaw, 0],
      },
      {
        geometry: new BoxGeometry(wide(t) + 0.04, 0.05, 3 / ribs + 0.05),
        color: BLEACHED,
        at: [(side * wide(t)) / 2, 0.21, z],
        turn: [0, 0, side * 14],
        grain: 0.1,
      },
    ]);
  }).flat();
  return [
    ...[
      ...planks,
      { geometry: new BoxGeometry(1.1, 0.05, 0.26), color: WOOD, at: [0, 0.52, -0.3] as const },
      { geometry: new BoxGeometry(1, 0.05, 0.26), color: WOOD, at: [0, 0.52, 0.6] as const },
      {
        geometry: new BoxGeometry(0.62, 0.5, 0.05),
        color: '#2f5f88',
        at: [0, 0.45, -1.5] as const,
      },
    ].map((part) => placed(part, lean)),
    {
      geometry: tube(0.025, 0.025, 1.9, 6),
      color: BLEACHED,
      at: [1.05, 0.12, 0.2],
      turn: [86, 14, 0],
    },
    {
      geometry: new BoxGeometry(0.17, 0.03, 0.5),
      color: BLEACHED,
      at: [1.28, 0.1, 1.2],
      turn: [0, 14, 0],
    },
    { geometry: tube(0.4, 1, 0.24, 10), color: SAND, at: [-0.4, 0.02, -0.7], grain: 0.08 },
  ];
}

/** Clay with a wax lid and a cord; a second one lies behind it. */
function oilJar(): Part[] {
  const profile = [
    [0.001, 0],
    [0.15, 0],
    [0.25, 0.2],
    [0.24, 0.38],
    [0.12, 0.54],
    [0.12, 0.6],
    [0.16, 0.64],
  ].map(([r, y]) => new Vector2(r, y));
  const jar = (color: string): Part[] => [
    { geometry: new LatheGeometry(profile, 10), color, grain: 0.06 },
    { geometry: tube(0.12, 0.13, 0.06, 9), color: '#d9b25a', at: [0, 0.65, 0] },
    {
      geometry: new TorusGeometry(0.13, 0.018, 4, 10),
      color: '#cdb98d',
      at: [0, 0.56, 0],
      turn: [90, 0, 0],
    },
    { geometry: tube(0.252, 0.252, 0.05, 10), color: '#8a4a2c', at: [0, 0.28, 0] },
  ];
  const lies = new Matrix4()
    .makeRotationFromEuler(new Euler(deg(78), deg(40), 0))
    .setPosition(-0.42, 0.2, -0.3);
  return [...jar('#a8623c'), ...jar('#99583a').map((part) => placed(part, lies))];
}

export function shoalParts(shape: ShoalShape, used: boolean): Part[] {
  switch (shape) {
    case 'lookout_lamp':
      return lookoutLamp(used);
    case 'survey_pole':
      return surveyPole(used);
    case 'oyster':
      return oyster();
    case 'word_stone':
      return wordStone();
    case 'shrine_lantern':
      return shrineLantern(used);
    case 'shore_stick':
      return shoreStick();
    case 'fish_trap':
      return fishTrap();
    case 'dam_stones':
      return damStones(used);
    case 'sunk_coach':
      return sunkCoach();
    case 'patrol_boat':
      return patrolBoat();
    case 'oil_jar':
      return oilJar();
    case 'tide_lamp':
      return tideLamp(used);
  }
}
