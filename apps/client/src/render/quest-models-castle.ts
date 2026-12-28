/**
 * H1 (docs/modules/client-castle-life.md): what one uses in the castle Strážov. The same rules as in `quest-models.ts`: one merged geometry,
 * vertex colours, own light by vertex. The front is +z.
 */
import {
  BoxGeometry,
  ConeGeometry,
  Euler,
  Matrix4,
  OctahedronGeometry,
  PlaneGeometry,
  SphereGeometry,
  TorusGeometry,
} from 'three';
import {
  deg,
  IRON,
  placed,
  tube,
  WOOD,
  WOOD_DARK,
  type Part,
  type QuestAnchor,
  type QuestModelLook,
} from './quest-model-parts';

const SILVER = '#d9dfe4';
const FEATHER = '#23232b';
const PAGE = '#efe0b8';
const INK = '#4a382a';
const CLOTH = '#8c2f2a';
const GOLD = '#e6c46f';

export const CASTLE_LOOKS = {
  castle_spoon: { light: '#e8f2ff', haloM: 1, haloY: 0.25, halo: 0.55, height: 0.9, scale: 1.5 },
  // The basket and its fire belong to the castle (`castle-life`): here is only the kindling one brings to it.
  bastion_fire: {
    light: '#ffb060',
    haloM: 0.9,
    haloY: 0.5,
    halo: 0.35,
    height: 1.4,
    ringM: 1.3,
    shadow: true,
  },
  service_book: {
    light: '#ffe0a0',
    haloM: 0.7,
    haloY: 1.15,
    halo: 0.45,
    height: 1.6,
    shadow: true,
  },
  banner_hook: { light: '#ffe0a0', haloY: 0.5, halo: 0.35, height: 1.3, shadow: true },
} as const satisfies Record<string, Partial<QuestModelLook>>;
export type CastleShape = keyof typeof CASTLE_LOOKS;

export const isCastleShape = (shape: string): shape is CastleShape =>
  Object.hasOwn(CASTLE_LOOKS, shape);

/**
 * Where each spoon is drawn, in the order of its points (content/quests/castle.yaml): the words say pillow, hay, water, parapet and nest, and there it
 * lies; the character stands on the point beside it. Metres, `up` over the floor of the point.
 */
export const SPOON_PLACES: readonly QuestAnchor[] = [
  { dx: 0.62, dz: 1.3, up: 0.66, level: true }, // under the pillow of the bed nobody made
  { dx: 0.85, dz: -1.7, up: 1.3, level: true }, // in the hay
  { dx: 0.85, dz: 2.35, up: 0.66, level: true }, // in the trough of the spring
  { dx: 0, dz: -0.75, up: 0.12, level: true }, // at the edge of the bed of herbs
  { dx: -2.1, dz: 0, up: 1.02, level: true }, // on the parapet that looks at Hláska
  { dx: -1.5, dz: -0.4, up: 0, level: true }, // in the cookery book, by the shelves
  { dx: 2.1, dz: -1, up: 1.02, level: true }, // on the parapet, in the wind from the falls
  { dx: 1.98, dz: -0.5, up: 1.1, level: true }, // in the nest
];

const moved = (parts: readonly Part[], matrix: Matrix4): Part[] =>
  parts.map((part) => {
    const { scale = 1 } = part;
    if (typeof scale !== 'number') part.geometry.scale(...scale);
    return placed({ ...part, scale: 1 }, matrix);
  });
/** Turned by degrees about x, y and z, then moved. */
const pose = (
  [x, y, z]: readonly [number, number, number],
  at: readonly [number, number, number],
): Matrix4 =>
  new Matrix4().makeRotationFromEuler(new Euler(deg(x), deg(y), deg(z))).setPosition(...at);

/** Larger than life. The bowl looks up and lies towards +z. */
const spoon = (): Part[] => [
  // Hollow side up: the inside of a flat half sphere.
  {
    geometry: new SphereGeometry(0.085, 12, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
    color: SILVER,
    at: [0, 0.02, 0.2],
    scale: [0.85, 0.42, 1.3],
    glow: 0.22,
  },
  {
    geometry: tube(0.072, 0.072, 0.008, 14),
    color: '#aeb8c2',
    at: [0, 0.012, 0.2],
    scale: [0.92, 1, 1.42],
    glow: 0.1,
  },
  {
    geometry: tube(0.012, 0.017, 0.3, 6),
    color: SILVER,
    at: [0, 0.022, -0.05],
    turn: [90, 0, 0],
    glow: 0.18,
  },
  {
    geometry: new OctahedronGeometry(0.032, 0),
    color: SILVER,
    at: [0, 0.024, -0.215],
    scale: [1, 0.5, 1.4],
    glow: 0.25,
  },
];

/** Of whoever carried it here. */
const feather = (yaw: number, x: number, z: number, y = 0.03): Part[] =>
  moved(
    [
      { geometry: tube(0.004, 0.008, 0.42, 4), color: '#6b6b74', turn: [90, 0, 0] as const },
      ...[-1, 1].map((side): Part => ({
        geometry: new OctahedronGeometry(1, 0),
        color: FEATHER,
        at: [side * 0.02, 0.004, 0.03],
        turn: [0, side * 7, side * -14],
        scale: [0.035, 0.006, 0.17],
      })),
    ],
    pose([0, yaw, 0], [x, y, z]),
  );

/** The spoon and what lies with it at its place: a note, an egg, leaves, a cookery book, a button and a telescope. */
function castleSpoon(place: number): Part[] {
  switch (place) {
    case 0:
      return [
        ...moved(spoon(), pose([-8, 62, 0], [0, 0.03, 0.02])),
        // Sheep number 11 402.
        ...moved(
          [
            { geometry: new BoxGeometry(0.15, 0.004, 0.1), color: PAGE, glow: 0.12 },
            { geometry: new BoxGeometry(0.09, 0.005, 0.012), color: INK, at: [0, 0.002, -0.01] },
          ],
          pose([0, 24, 0], [0.2, 0.035, 0.12]),
        ),
        ...feather(-30, -0.2, 0.06),
      ];
    case 1:
      return [
        // Stuck in the hay by its handle; an egg beside it, still warm.
        ...moved(spoon(), pose([-52, 0, 8], [-0.06, 0.12, 0.08])),
        {
          geometry: new SphereGeometry(0.055, 9, 7),
          color: '#f0e2cc',
          at: [0.17, 0.03, 0.16],
          scale: [1, 0.85, 1.25],
        },
        ...feather(50, 0.04, 0.2, 0.05),
      ];
    case 2:
      // Like a little fish.
      return moved(spoon(), pose([4, 74, 5], [0, 0.012, 0])).map((part) => ({
        ...part,
        glow: 0.4,
      }));
    case 3:
      return [
        // It has taken root: upright in the soil, two leaves at the handle.
        ...moved(spoon(), pose([-76, 16, 0], [0, 0.2, 0])),
        ...[-1, 1].map((side): Part => ({
          geometry: new OctahedronGeometry(1, 0),
          color: '#7fa04a',
          at: [side * 0.06, 0.09, 0.02],
          turn: [0, side * 20, side * 38],
          scale: [0.075, 0.012, 0.035],
        })),
        { geometry: new ConeGeometry(0.12, 0.07, 8), color: '#4d3a2c', at: [0, 0.02, 0] },
      ];
    case 5:
      return [
        ...moved(spoon(), pose([0, 78, 0], [0.02, 0.335, 0.02])),
        // A stool and the cookery book on it, open at the soups.
        { geometry: tube(0.2, 0.2, 0.03, 12), color: WOOD, at: [0, 0.26, 0], grain: 0.1 },
        ...[0, 120, 240].map((a): Part => ({
          geometry: tube(0.018, 0.024, 0.26, 6),
          color: WOOD_DARK,
          at: [0.13 * Math.sin(deg(a)), 0.13, 0.13 * Math.cos(deg(a))],
        })),
        { geometry: new BoxGeometry(0.42, 0.014, 0.28), color: '#6b3626', at: [0, 0.284, 0] },
        ...[-1, 1].flatMap((side): Part[] => [
          {
            geometry: new BoxGeometry(0.19, 0.022, 0.26),
            color: PAGE,
            at: [side * 0.1, 0.302, 0],
            turn: [0, 0, side * 3],
            glow: 0.08,
          },
          ...[0, 1, 2, 3].map((i): Part => ({
            geometry: new BoxGeometry(0.12 - (i % 2) * 0.03, 0.004, 0.009),
            color: INK,
            at: [side * 0.1, 0.316, -0.09 + i * 0.05],
            turn: [0, 0, side * 3],
          })),
        ]),
      ];
    case 7:
      return [
        ...moved(spoon(), pose([-24, -36, 0], [-0.03, 0.09, 0.02])),
        // „Dalekohled s vyrytým R“.
        ...moved(
          [
            { geometry: tube(0.034, 0.034, 0.2, 9), color: '#5b3a26', turn: [90, 0, 0] as const },
            {
              geometry: tube(0.028, 0.028, 0.16, 9),
              color: GOLD,
              at: [0, 0, 0.16],
              turn: [90, 0, 0] as const,
              glow: 0.1,
            },
            {
              geometry: tube(0.04, 0.04, 0.03, 9),
              color: GOLD,
              at: [0, 0, -0.1],
              turn: [90, 0, 0] as const,
              glow: 0.1,
            },
          ],
          pose([-18, 64, 0], [0.05, 0.1, -0.07]),
        ),
        {
          geometry: tube(0.032, 0.032, 0.012, 10),
          color: '#8c2f2a',
          at: [0.1, 0.06, 0.13],
          turn: [14, 0, 8],
          glow: 0.1,
        },
      ];
    default:
      // On a parapet.
      return [
        ...moved(spoon(), pose([0, 28, 0], [0, 0.012, 0])),
        ...feather(62, 0.02, 0.06),
        ...feather(-38, -0.06, -0.08),
      ];
  }
}

/** Dry wood in a bundle and a torch leant to it. */
function kindling(): Part[] {
  const sticks = Array.from({ length: 7 }, (_, i): Part => {
    const a = deg(i * 60);
    const r = i === 6 ? 0 : 0.085;
    return {
      geometry: tube(0.034, 0.04, 0.78 + (i % 3) * 0.05, 6),
      color: i % 2 ? WOOD : WOOD_DARK,
      at: [r * Math.cos(a), 0.12 + r * Math.sin(a), 0],
      turn: [90, 0, 0],
      grain: 0.2,
    };
  });
  return [
    ...sticks,
    ...[-0.2, 0.2].map((z): Part => ({
      geometry: new TorusGeometry(0.135, 0.014, 4, 12),
      color: '#cdb98d',
      at: [0, 0.12, z],
    })),
    {
      geometry: tube(0.03, 0.022, 0.95, 6),
      color: WOOD,
      at: [0.3, 0.46, 0.05],
      turn: [0, 0, 22],
      grain: 0.12,
    },
    {
      geometry: tube(0.055, 0.045, 0.16, 7),
      color: IRON,
      at: [0.11, 0.94, 0.05],
      turn: [0, 0, 22],
    },
    {
      geometry: new ConeGeometry(0.07, 0.26, 6, 1),
      color: '#ff9a34',
      at: [0.06, 1.12, 0.05],
      turn: [0, 0, 6],
      glow: 1.5,
      float: 0.015,
    },
    {
      geometry: new ConeGeometry(0.035, 0.16, 5, 1),
      color: '#ffe0a0',
      at: [0.065, 1.09, 0.08],
      glow: 1.9,
      float: 0.015,
    },
  ];
}

/** The great book of service, open near its end, on a stand of oak; nine ribbons hang from it, the last page is almost empty. */
function serviceBook(): Part[] {
  const slant = new Matrix4().makeRotationX(deg(28)).setPosition(0, 1.06, 0.02);
  const ribbons = Array.from({ length: 9 }, (_, i): Part => ({
    geometry: new BoxGeometry(0.018, 0.16 + (i % 3) * 0.035, 0.006),
    color: i % 2 ? '#8c2f2a' : '#2c4a78',
    at: [-0.27 + i * 0.0675, -0.09 - (i % 3) * 0.017, 0.262],
    turn: [-28, 0, (i % 3) * 4 - 4],
  }));
  const line = (x: number, z: number, long: number): Part => ({
    geometry: new BoxGeometry(long, 0.004, 0.011),
    color: INK,
    at: [x, 0.079, z],
  });
  const open: Part[] = [
    { geometry: new BoxGeometry(0.86, 0.035, 0.56), color: WOOD, at: [0, 0, 0], grain: 0.08 },
    { geometry: new BoxGeometry(0.86, 0.05, 0.035), color: WOOD_DARK, at: [0, 0.035, 0.265] },
    { geometry: new BoxGeometry(0.72, 0.02, 0.48), color: '#5b2f22', at: [0, 0.028, 0] },
    // Thick on the left, a few leaves on the right.
    { geometry: new BoxGeometry(0.33, 0.045, 0.44), color: '#dcc894', at: [-0.17, 0.05, 0] },
    { geometry: new BoxGeometry(0.33, 0.03, 0.44), color: '#dcc894', at: [0.17, 0.05, 0] },
    {
      geometry: new BoxGeometry(0.32, 0.006, 0.43),
      color: PAGE,
      at: [-0.17, 0.074, 0],
      glow: 0.08,
    },
    { geometry: new BoxGeometry(0.32, 0.006, 0.43), color: PAGE, at: [0.17, 0.07, 0], glow: 0.08 },
    ...Array.from({ length: 8 }, (_, i) => line(-0.18, -0.17 + i * 0.045, 0.25 - (i % 3) * 0.03)),
    ...[0, 1, 2].map((i) => line(0.16, -0.17 + i * 0.045, 0.24 - i * 0.03)),
    // „Únavou“, in another hand.
    line(0.2, 0.02, 0.1),
    ...ribbons,
  ];
  return [
    { geometry: new BoxGeometry(0.62, 0.07, 0.5), color: WOOD_DARK, at: [0, 0.035, 0], grain: 0.1 },
    { geometry: tube(0.07, 0.1, 0.94, 8), color: WOOD, at: [0, 0.53, 0], grain: 0.12 },
    ...open.map((part) => placed(part, slant)),
  ];
}

/** The banner of the first watch, rolled up on its pole, over two blocks; the hooks for it lie on top. */
function rolledBanner(): Part[] {
  const roll = new Matrix4().makeRotationY(deg(8)).setPosition(0, 0.46, 0);
  const cloth = new PlaneGeometry(0.62, 0.34, 6, 3);
  const at = cloth.getAttribute('position');
  for (let i = 0; i < at.count; i += 1)
    at.setZ(i, 0.12 + Math.sin(at.getX(i) * 13) * 0.018 * (0.6 - at.getY(i)));
  cloth.computeVertexNormals();
  return [
    ...[-0.5, 0.5].map((x): Part => ({
      geometry: new BoxGeometry(0.24, 0.34, 0.42),
      color: WOOD_DARK,
      at: [x, 0.17, 0],
      grain: 0.12,
    })),
    ...(
      [
        { geometry: tube(0.035, 0.035, 2, 7), color: WOOD, turn: [0, 0, 90], grain: 0.1 },
        { geometry: tube(0.115, 0.125, 1.15, 10), color: CLOTH, turn: [0, 0, 90], grain: 0.08 },
        {
          geometry: new ConeGeometry(0.06, 0.2, 4, 1),
          color: GOLD,
          at: [1.08, 0, 0],
          turn: [0, 0, -90],
        },
        ...[-0.38, 0.38].map((x): Part => ({
          geometry: new TorusGeometry(0.128, 0.018, 4, 12),
          color: GOLD,
          at: [x, 0, 0],
          turn: [0, 90, 0],
          glow: 0.15,
        })),
        // The end of the cloth hangs down in front.
        { geometry: cloth, color: '#9a3630', at: [0, -0.16, 0], grain: 0.05 },
        {
          geometry: new BoxGeometry(0.62, 0.03, 0.02),
          color: GOLD,
          at: [0, -0.33, 0.135],
          glow: 0.15,
        },
      ] satisfies Part[]
    ).map((part) => placed(part, roll)),
    ...[-0.12, 0.14].map((x): Part => ({
      geometry: new TorusGeometry(0.055, 0.014, 5, 10, 4.4),
      color: IRON,
      at: [x, 0.62, 0.02],
      turn: [70, x * 200, 0],
    })),
  ];
}

export function castleParts(shape: CastleShape, variant = 0): Part[] {
  switch (shape) {
    case 'castle_spoon':
      return castleSpoon(variant);
    case 'bastion_fire':
      return kindling();
    case 'service_book':
      return serviceBook();
    case 'banner_hook':
      return rolledBanner();
  }
}
