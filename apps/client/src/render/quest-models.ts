/**
 * M6.1 (docs/milestones/M6.1.md §9.6): what the quest objects look like. Every model is one merged
 * geometry for one shared material: vertex colours, a share of own light per vertex (`questGlow`) and
 * a slow turn or float of single parts (`questMove`), so an object is one draw call whatever it is
 * made of. Four of them use a shipped model on `medium` and `high`; all have a procedural look for `low`
 * and for a file that fails.
 */
import type { EventObjectModel, QuestObjectModel } from '@ronnage/content-schema';
import {
  BoxGeometry,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Euler,
  Float32BufferAttribute,
  IcosahedronGeometry,
  LatheGeometry,
  MathUtils,
  Matrix4,
  MeshLambertMaterial,
  OctahedronGeometry,
  PlaneGeometry,
  Quaternion,
  TorusGeometry,
  Vector2,
  Vector3,
  type BufferAttribute,
} from 'three';
import type { LoadedModel } from './assets/asset-registry';
import { templateParts } from './world/model-instances';

const TURQUOISE = '#5ff0dc';
const deg = MathUtils.degToRad;

/** How an object shines: colours of the halo, height of its middle (m), and what it is for the hand. */
export interface QuestModelLook {
  /** Colour of the halo and the rising motes. */
  readonly light: string;
  /** Radius of the halo (m) and height of its middle above the ground (m). */
  readonly haloM: number;
  readonly haloY: number;
  /** Strength of the halo: 1 for what is light itself, less for things one wants to see. */
  readonly halo: number;
  /** Pick volume and place of the label (m). */
  readonly height: number;
  /** Ring on the ground: plain, or the ripples of water. */
  readonly ring: 'ring' | 'ripple';
  readonly ringM: number;
  /** Follows the slope of the ground (flat things), else it stands upright. */
  readonly lies: boolean;
  /** Stays after the use with its other look: a lantern burns, a banner stands again. */
  readonly stays: boolean;
  readonly shadow: boolean;
  /** Size of the procedural model (small things are drawn larger than life to be found). */
  readonly scale: number;
  /** Shipped model with its scale, null = always procedural. */
  readonly asset: { readonly id: string; readonly scale: number } | null;
}

const look = (own: Partial<QuestModelLook>): QuestModelLook => ({
  light: TURQUOISE,
  haloM: 1,
  haloY: 0.6,
  halo: 1,
  height: 1.1,
  ring: 'ring',
  ringM: 0.95,
  lies: false,
  stays: false,
  shadow: false,
  scale: 1,
  asset: null,
  ...own,
});

/** What is drawn: the model of the content, and a lantern that lies where a patrol lost it. */
export type QuestShape =
  | QuestObjectModel
  | EventObjectModel
  | 'lost_lantern'
  | 'rune_wall'
  | 'rune_statue'
  | 'keepers_bowl';

/** Objects that look different from the others of their model. */
const OWN_SHAPES: Readonly<Record<string, QuestShape>> = {
  patrol_lantern: 'lost_lantern',
  tower_rune: 'rune_wall',
  stag_statue: 'rune_statue',
};

/** Where an object is drawn when that is not the point the character stands on. */
export interface QuestAnchor {
  /** From the point of the content (m). */
  readonly dx: number;
  readonly dz: number;
  /** Above the ground there (m). */
  readonly up: number;
}
/** The words send the player to a thing of the scene, so the sign shines on that thing. */
const ANCHORS: Readonly<Record<string, QuestAnchor>> = {
  // The wall of the ruined tower that the usual camera (looking north-west) sees.
  tower_rune: { dx: -1.4, dz: -1.4, up: 1.9 },
  // The pedestal of the stag, on the side of the ford.
  stag_statue: { dx: -5.95, dz: 4.6, up: 0.5 },
};
export const questAnchorOf = (objectId: string): QuestAnchor | null =>
  (Object.hasOwn(ANCHORS, objectId) ? ANCHORS[objectId] : undefined) ?? null;

export const questShapeOf = (objectId: string, model: QuestObjectModel): QuestShape =>
  (Object.hasOwn(OWN_SHAPES, objectId) ? OWN_SHAPES[objectId] : undefined) ?? model;

export const QUEST_SHAPE_LOOKS: Readonly<Record<QuestShape, QuestModelLook>> = {
  herb: look({ light: '#d9b8ff', haloY: 0.5, halo: 0.5, height: 1, scale: 1.6 }),
  rune_shard: look({ haloM: 1.3, haloY: 0.95, height: 1.6 }),
  rune_glow: look({ haloM: 1.2, haloY: 1, height: 1.6, ringM: 1.15, lies: true }),
  rune_wall: look({ haloM: 2.1, haloY: 0.6, height: 1.6, ringM: 0.9 }),
  rune_statue: look({ haloM: 1.9, haloY: 0.6, height: 1.5, ringM: 0.9 }),
  bell: look({ light: '#ffd58a', haloY: 0.5, halo: 0.25, height: 1.2, ringM: 1.3, shadow: true }),
  book: look({
    light: '#ffe0a0',
    haloM: 0.7,
    haloY: 1.1,
    halo: 0.45,
    height: 1.5,
    shadow: true,
    asset: { id: 'asset.kit_book_stand', scale: 1 },
  }),
  chest: look({
    light: '#ffd58a',
    haloY: 0.6,
    halo: 0.25,
    height: 1,
    ringM: 1.2,
    shadow: true,
    asset: { id: 'asset.kit_chest', scale: 1.1 },
  }),
  water_ring: look({
    haloM: 1.2,
    haloY: 0.5,
    halo: 0.7,
    height: 1.1,
    ring: 'ripple',
    ringM: 1.9,
    lies: true,
  }),
  ember_heart: look({ light: '#ff8a3a', haloM: 1.9, haloY: 0.55, height: 1.2, ringM: 1.4 }),
  lantern: look({
    light: '#ffc46a',
    haloM: 0.55,
    haloY: 1.71,
    halo: 0.6,
    height: 2.2,
    stays: true,
    shadow: true,
  }),
  lost_lantern: look({ light: '#ffc46a', haloY: 0.3, halo: 0.9, height: 0.7, scale: 1.4 }),
  resin: look({ light: '#ffb347', haloY: 0.7, halo: 0.45, height: 1.6, shadow: true }),
  wisp: look({ light: '#9fffd0', haloM: 1.5, haloY: 1.25, height: 1.8, ringM: 0.8 }),
  cone: look({ light: '#ffcf8a', haloY: 0.4, halo: 0.45, height: 0.9, scale: 1.6 }),
  candle: look({ light: '#ffc46a', haloY: 0.55, halo: 0.6, height: 1, lies: true, stays: true }),
  banner: look({
    light: '#ffe0a0',
    haloY: 0.4,
    halo: 0.3,
    height: 0.9,
    ringM: 1.3,
    stays: true,
    shadow: true,
  }),
  // R2.2: nothing shines here but the last ember; the halo only says where it lies.
  cold_fire: look({
    light: '#ffb27a',
    haloY: 0.35,
    halo: 0.3,
    height: 0.9,
    ringM: 1.3,
    shadow: true,
  }),
  burnt_letter: look({ light: '#ffb27a', haloY: 0.4, halo: 0.4, height: 0.9, ringM: 1.1 }),
  burnt_toy: look({ light: '#ffb27a', haloY: 0.5, halo: 0.4, height: 1, ringM: 1.1 }),
  burnt_ring: look({ light: '#ffd58a', haloY: 0.4, halo: 0.45, height: 0.9, ringM: 1.1 }),
  burnt_board: look({ light: '#ffb27a', haloY: 0.5, halo: 0.4, height: 1, ringM: 1.1 }),
  // R2.4: what is left of Eliáš, and the bowl on the top of Černá Hláska.
  keeper_mug: look({ light: '#ffd58a', haloY: 0.35, halo: 0.4, height: 0.9, scale: 1.4 }),
  bell_strap: look({ light: '#ffd58a', haloY: 0.3, halo: 0.4, height: 0.8, scale: 1.3 }),
  last_page: look({ light: '#ffe0a0', haloY: 0.3, halo: 0.45, height: 0.8, scale: 1.3 }),
  fire_bowl: look({ haloM: 1.5, haloY: 0.5, height: 1.3, ringM: 1.2 }),
  keepers_bowl: look({ height: 1.5, shadow: true }),
  // R2.3: a fire of a step of an event (`event-fires/`), not of a quest.
  foreign_fire: look({
    light: '#ff8a3a',
    haloM: 2.4,
    haloY: 1.1,
    halo: 1,
    height: 2.1,
    ringM: 2,
    stays: true,
    shadow: true,
    // Larger than life: it is looked for from the road.
    scale: 1.35,
  }),
};

// --- merging --------------------------------------------------------------------------------------

/** One piece of a model. */
interface Part {
  readonly geometry: BufferGeometry;
  readonly color: string;
  readonly at?: readonly [number, number, number];
  /** Degrees around x, y, z. */
  readonly turn?: readonly [number, number, number];
  readonly scale?: number | readonly [number, number, number];
  /** Own light, 1 = as bright as its colour in full daylight. */
  readonly glow?: number;
  /** Turns per minute around the middle of the object, and how far it floats up and down (m). */
  readonly spin?: number;
  readonly float?: number;
  /** Uneven brightness of the faces (hand-made, weathered). */
  readonly grain?: number;
}

/** Deterministic 0–1 value of a corner (weathering). */
function noise(x: number, y: number, z: number): number {
  const value = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return value - Math.floor(value);
}

class Merge {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly color: number[] = [];
  private readonly glow: number[] = [];
  private readonly move: number[] = [];

  add(part: Part): void {
    const { at = [0, 0, 0], turn = [0, 0, 0], scale = 1 } = part;
    const size = typeof scale === 'number' ? ([scale, scale, scale] as const) : scale;
    const matrix = new Matrix4().compose(
      new Vector3(...at),
      new Quaternion().setFromEuler(new Euler(deg(turn[0]), deg(turn[1]), deg(turn[2]))),
      new Vector3(...size),
    );
    this.addGeometry(part.geometry, matrix, new Color(part.color), part);
    part.geometry.dispose();
  }

  addModel(model: LoadedModel, scale: number): void {
    const base = new Matrix4().makeScale(scale, scale, scale);
    for (const { geometry, matrix } of templateParts(model.scene)) {
      this.addGeometry(geometry, matrix.clone().premultiply(base), null, {});
    }
  }

  private addGeometry(
    source: BufferGeometry,
    matrix: Matrix4,
    tone: Color | null,
    { glow = 0, spin = 0, float = 0, grain = 0 }: Partial<Part>,
  ): void {
    const geometry = source.index ? source.toNonIndexed() : source;
    const positions = geometry.getAttribute('position') as BufferAttribute;
    const normals = geometry.getAttribute('normal') as BufferAttribute;
    const colors = geometry.getAttribute('color') as BufferAttribute | undefined;
    const point = new Vector3();
    const shade = new Color();
    for (let i = 0; i < positions.count; i += 1) {
      point.fromBufferAttribute(positions, i).applyMatrix4(matrix);
      this.position.push(point.x, point.y, point.z);
      if (tone) shade.copy(tone);
      else if (colors) shade.fromBufferAttribute(colors, i);
      else shade.set('#8a6a45');
      if (grain > 0) {
        const face = Math.floor(i / 3);
        shade.multiplyScalar(1 + (noise(face, positions.count, spin) - 0.5) * 2 * grain);
      }
      this.color.push(shade.r, shade.g, shade.b);
      point.fromBufferAttribute(normals, i).transformDirection(matrix);
      this.normal.push(point.x, point.y, point.z);
      this.glow.push(glow);
      this.move.push((spin * Math.PI * 2) / 60, float);
    }
    if (geometry !== source) geometry.dispose();
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(this.color, 3));
    geometry.setAttribute('questGlow', new Float32BufferAttribute(this.glow, 1));
    geometry.setAttribute('questMove', new Float32BufferAttribute(this.move, 2));
    geometry.computeBoundingSphere();
    // Parts that turn and float stay inside.
    if (geometry.boundingSphere) geometry.boundingSphere.radius += 0.3;
    return geometry;
  }
}

const placeOf = ({ at = [0, 0, 0], turn = [0, 0, 0] }: Pick<Part, 'at' | 'turn'>): Matrix4 =>
  new Matrix4()
    .makeRotationFromEuler(new Euler(deg(turn[0]), deg(turn[1]), deg(turn[2])))
    .setPosition(...at);

/** The piece moved as a part of something bigger that leans or lies. */
function placed(part: Part, matrix: Matrix4): Part {
  part.geometry.applyMatrix4(placeOf(part).premultiply(matrix));
  return { ...part, at: [0, 0, 0], turn: [0, 0, 0] };
}

function merged(parts: readonly Part[]): BufferGeometry {
  const merge = new Merge();
  for (const part of parts) merge.add(part);
  return merge.build();
}

// --- the runes ------------------------------------------------------------------------------------

type Stroke = readonly [number, number, number, number];
/**
 * Own signs of the builders of the stones: strokes from (x, y) to (x, y) in a square of −1…1. Made
 * up for this world on purpose, not letters of a real alphabet. The ninth is the watch.
 */
export const RUNE_SIGNS: readonly (readonly Stroke[])[] = [
  [
    [0, -1, 0, 0],
    [0, 0, 0.5, 0.5],
    [0.5, 0.5, 0, 1],
    [0, 1, -0.5, 0.5],
    [-0.5, 0.5, 0, 0],
  ],
  [
    [-0.6, -0.1, 0, 0.6],
    [0, 0.6, 0.6, -0.1],
    [-0.6, -0.9, 0, -0.2],
    [0, -0.2, 0.6, -0.9],
  ],
  [
    [-0.65, -0.8, 0, 0.9],
    [0, 0.9, 0.65, -0.8],
    [0.65, -0.8, -0.65, -0.8],
    [0, -0.8, 0, 0],
  ],
  [
    [-0.6, -0.8, -0.6, 0.8],
    [-0.6, 0.8, 0.6, 0.8],
    [0.6, 0.8, 0.6, -0.4],
    [0.6, -0.4, -0.05, -0.4],
    [-0.05, -0.4, -0.05, 0.25],
  ],
  [
    [-0.6, -0.9, 0.6, -0.9],
    [0.6, -0.9, -0.6, 0.9],
    [-0.6, 0.9, 0.6, 0.9],
    [0.6, 0.9, -0.6, -0.9],
  ],
  [
    [-0.55, -1, -0.55, 0.5],
    [0.55, -1, 0.55, 0.5],
    [-0.55, 0.5, 0, 1],
    [0, 1, 0.55, 0.5],
    [0, -1, 0, -0.1],
  ],
  [
    [0, 1, 0.6, 0],
    [0.6, 0, 0, -1],
    [0, -1, -0.6, 0],
    [-0.6, 0, 0, 1],
    [0, -0.35, 0, 0.35],
  ],
  [
    [-0.45, -1, -0.45, 1],
    [0.45, -1, 0.45, 1],
    [-0.45, 0.4, 0.45, 0.4],
    [-0.45, -0.4, 0.45, -0.4],
  ],
  [
    [0, 1, 0.4, 0.55],
    [0.4, 0.55, 0, 0.1],
    [0, 0.1, -0.4, 0.55],
    [-0.4, 0.55, 0, 1],
    [0, 0.1, 0.65, -0.9],
    [0.65, -0.9, -0.65, -0.9],
    [-0.65, -0.9, 0, 0.1],
  ],
];

function runeParts(
  sign: number,
  size: number,
  stroke: number,
  place: Pick<Part, 'at' | 'turn' | 'spin' | 'float'> & { readonly glow: number },
): Part[] {
  const strokes = RUNE_SIGNS[((sign % RUNE_SIGNS.length) + RUNE_SIGNS.length) % RUNE_SIGNS.length];
  const base = placeOf(place);
  return (strokes ?? []).map(([ax, ay, bx, by]) => {
    const length = Math.hypot(bx - ax, by - ay) * size;
    const geometry = new BoxGeometry(stroke, length + stroke, stroke);
    geometry.applyMatrix4(
      new Matrix4()
        .makeRotationZ(Math.atan2(-(bx - ax), by - ay))
        .setPosition(((ax + bx) / 2) * size, ((ay + by) / 2) * size, 0),
    );
    geometry.applyMatrix4(base);
    return {
      geometry,
      color: TURQUOISE,
      glow: place.glow,
      spin: place.spin ?? 0,
      float: place.float ?? 0,
    };
  });
}

// --- the models -----------------------------------------------------------------------------------

const STONE = '#77746c';
const STONE_DARK = '#54524d';
const WOOD = '#6d4a2c';
const WOOD_DARK = '#4a321f';
const IRON = '#3a3733';

const rock = (r: number): BufferGeometry => new DodecahedronGeometry(r, 0);
const tube = (top: number, bottom: number, height: number, sides = 8): BufferGeometry =>
  new CylinderGeometry(top, bottom, height, sides, 1);

function runeStone(sign: number): Part[] {
  return [
    { geometry: tube(0.72, 0.84, 0.16, 9), color: STONE, at: [0, 0.03, 0], grain: 0.1 },
    { geometry: tube(0.56, 0.58, 0.05, 9), color: STONE_DARK, at: [0, 0.115, 0], grain: 0.12 },
    {
      geometry: new TorusGeometry(0.64, 0.018, 4, 36),
      color: TURQUOISE,
      at: [0, 0.12, 0],
      turn: [90, 0, 0],
      glow: 1.1,
    },
    ...runeParts(sign, 0.36, 0.05, { at: [0, 0.145, 0], turn: [-90, 0, 0], glow: 1.1 }),
    // The same sign stands over the stone and turns.
    ...runeParts(sign, 0.3, 0.05, { at: [0, 1.15, 0], spin: 6, float: 0.06, glow: 1.5 }),
    ...[0, 120, 240].map((angle): Part => ({
      geometry: rock(0.1),
      color: STONE_DARK,
      at: [0.95 * Math.cos(deg(angle + 20)), 0.02, 0.95 * Math.sin(deg(angle + 20))],
      turn: [angle, angle * 2, 0],
    })),
  ];
}

/** The sign alone, as tall as a child, with small ones rising out of it; it stands on a wall or turns. */
function runeLight(sign: number, turns: boolean): Part[] {
  const spin = turns ? 7 : 0;
  return [
    ...runeParts(sign, 0.95, 0.09, { at: [0, 0.6, 0], spin, float: 0.05, glow: 2 }),
    ...[0, 1, 2].flatMap((i) =>
      runeParts(sign + i + 1, 0.2, 0.03, {
        at: [[-0.75, 0.7, -0.2][i]!, 0.2 + i * 0.55, turns ? [0.3, -0.3, 0.5][i]! : 0.05],
        spin,
        float: 0.12,
        glow: 1.4,
      }),
    ),
  ];
}

function runeShard(): Part[] {
  return [
    ...[0, 1, 2, 3, 4].map((i): Part => ({
      geometry: rock(0.17 + (i % 3) * 0.05),
      color: i % 2 ? STONE_DARK : STONE,
      at: [0.48 * Math.cos(i * 1.26), 0.05, 0.48 * Math.sin(i * 1.26)],
      turn: [i * 40, i * 71, 0],
      grain: 0.1,
    })),
    {
      geometry: new OctahedronGeometry(1, 0),
      color: '#3f6f74',
      at: [0, 0.95, 0],
      scale: [0.24, 0.56, 0.17],
      turn: [0, 0, 9],
      spin: 7,
      float: 0.07,
      glow: 0.6,
    },
    ...[0, 1, 2].map((i): Part => ({
      geometry: new OctahedronGeometry(1, 0),
      color: TURQUOISE,
      at: [0.42 * Math.cos(i * 2.1), 0.7 + i * 0.22, 0.42 * Math.sin(i * 2.1)],
      scale: [0.05, 0.12, 0.05],
      spin: -11,
      float: 0.09,
      glow: 1,
    })),
  ];
}

function bell(): Part[] {
  const outline = (points: readonly (readonly [number, number])[]) =>
    new LatheGeometry(
      points.map(([x, y]) => new Vector2(x, y)),
      18,
    );
  // From the rim up: the faces look outwards; the inside the other way round.
  const shell = outline([
    [0.62, 0],
    [0.55, 0.1],
    [0.43, 0.32],
    [0.36, 0.6],
    [0.32, 0.86],
    [0.2, 1.0],
    [0, 1.03],
  ]);
  const inside = outline([
    [0, 0.9],
    [0.3, 0.8],
    [0.4, 0.3],
    [0.58, 0],
  ]);
  const band = (radius: number, y: number, color: string): Part => ({
    geometry: new TorusGeometry(radius, 0.022, 5, 24),
    color,
    at: [0, y, 0],
    turn: [90, 0, 0],
  });
  // Fallen on its side, half sunk; the mouth looks at whoever comes.
  const lean = new Matrix4()
    .makeRotationFromEuler(new Euler(deg(62), deg(-20), deg(10)))
    .setPosition(0, 0.34, -0.34);
  return [
    ...[
      { geometry: shell, color: '#8a6d38', grain: 0.14 },
      { geometry: inside, color: '#2c2416' },
      band(0.6, 0.03, '#5f8f76'),
      band(0.45, 0.3, '#b8944c'),
      band(0.355, 0.66, '#5f8f76'),
      { geometry: tube(0.03, 0.03, 0.62, 6), color: IRON, at: [0.05, 0.42, 0] as const },
      { geometry: new IcosahedronGeometry(0.1, 1), color: '#4a3d24', at: [0.05, 0.1, 0] as const },
      {
        geometry: new TorusGeometry(0.11, 0.035, 6, 12),
        color: '#8a6d38',
        at: [0, 1.1, 0] as const,
      },
    ].map((part) => placed(part, lean)),
    // The yoke it broke from.
    {
      geometry: new BoxGeometry(0.17, 0.16, 1.35),
      color: WOOD_DARK,
      at: [-0.78, 0.07, 0.1],
      turn: [4, 24, 8],
      grain: 0.12,
    },
    { geometry: tube(0.03, 0.03, 0.34, 6), color: IRON, at: [-0.68, 0.22, 0.12], turn: [0, 0, 60] },
    ...[0, 1, 2].map((i): Part => ({
      geometry: rock(0.13 + i * 0.03),
      color: STONE_DARK,
      at: [0.6 * Math.cos(i * 1.7 + 0.6), 0.03, 0.66 * Math.sin(i * 1.7 + 2.6)],
      turn: [i * 50, i * 30, 0],
    })),
  ];
}

function book(): Part[] {
  const page = (side: number): Part[] => [
    {
      geometry: new BoxGeometry(0.3, 0.05, 0.42),
      color: '#e9dcb8',
      at: [side * 0.155, 0.79, 0],
      turn: [0, 0, side * 9],
      grain: 0.04,
    },
    {
      geometry: new BoxGeometry(0.34, 0.025, 0.47),
      color: '#7a2a20',
      at: [side * 0.165, 0.755, 0],
      turn: [0, 0, side * 9],
    },
  ];
  return [
    { geometry: tube(0.33, 0.42, 0.72, 9), color: WOOD, at: [0, 0.34, 0], grain: 0.12 },
    { geometry: tube(0.3, 0.3, 0.02, 9), color: '#b98f5c', at: [0, 0.71, 0] },
    ...page(-1),
    ...page(1),
    { geometry: new BoxGeometry(0.03, 0.012, 0.62), color: '#c9a659', at: [0.04, 0.815, 0.06] },
  ];
}

function chest(): Part[] {
  const band = (x: number): Part => ({
    geometry: new BoxGeometry(0.07, 0.52, 0.6),
    color: '#a58a4a',
    at: [x, 0.27, 0],
  });
  return [
    { geometry: new BoxGeometry(0.92, 0.42, 0.56), color: WOOD, at: [0, 0.22, 0], grain: 0.12 },
    {
      geometry: tube(0.28, 0.28, 0.92, 10),
      color: WOOD_DARK,
      at: [0, 0.43, 0],
      turn: [0, 0, 90],
      grain: 0.12,
    },
    band(-0.34),
    band(0.34),
    {
      geometry: new BoxGeometry(0.16, 0.18, 0.05),
      color: '#d9b45a',
      at: [0, 0.4, 0.29],
      glow: 0.35,
    },
  ];
}

function waterRing(): Part[] {
  return [
    // A pool the size of a table: the echo sounds from the mud, the spring from the grass.
    { geometry: tube(1.02, 1.1, 0.05, 14), color: '#1f5f66', at: [0, 0.025, 0], glow: 0.35 },
    ...Array.from({ length: 9 }, (_, i): Part => ({
      geometry: rock(0.12 + (i % 3) * 0.04),
      color: i % 2 ? STONE_DARK : STONE,
      at: [1.08 * Math.cos(i * 0.7), 0.02, 1.08 * Math.sin(i * 0.7)],
      turn: [i * 47, i * 83, 0],
      grain: 0.1,
    })),
    ...[0, 1, 2, 3, 4, 5].map((i): Part => ({
      geometry: new IcosahedronGeometry(1, 1),
      color: i % 2 ? '#d6fff8' : TURQUOISE,
      at: [
        (0.3 + (i % 3) * 0.16) * Math.cos(i * 1.05),
        0.3 + i * 0.13,
        (0.3 + (i % 3) * 0.16) * Math.sin(i * 1.05),
      ],
      scale: [0.04 + (i % 3) * 0.015, 0.06 + (i % 3) * 0.02, 0.04 + (i % 3) * 0.015],
      spin: 8,
      float: 0.1,
      glow: 1.1,
    })),
  ];
}

function emberHeart(): Part[] {
  return [
    ...[0, 1, 2, 3, 4, 5].map((i): Part => ({
      geometry: rock(0.34 + (i % 3) * 0.07),
      color: i % 2 ? '#2a2422' : '#39302c',
      at: [0.62 * Math.cos(i * 1.05), 0.1, 0.62 * Math.sin(i * 1.05)],
      turn: [i * 31, i * 67, i * 12],
      grain: 0.18,
    })),
    { geometry: tube(0.62, 0.7, 0.12, 9), color: '#ff5a1c', at: [0, 0.06, 0], glow: 1 },
    {
      geometry: new IcosahedronGeometry(1, 0),
      color: '#ff7a2a',
      at: [0, 0.68, 0],
      scale: [0.3, 0.36, 0.3],
      spin: 5,
      float: 0.06,
      glow: 1.5,
    },
    ...[0, 1, 2, 3].map((i): Part => ({
      geometry: rock(0.12),
      color: '#2a2422',
      at: [0.31 * Math.cos(i * 1.57), 0.62 + (i % 2) * 0.16, 0.31 * Math.sin(i * 1.57)],
      turn: [i * 80, i * 40, 0],
      spin: 5,
      float: 0.06,
    })),
  ];
}

/** `lit`: after the use the glass burns. */
function lantern(lit: boolean): Part[] {
  const [x, y] = [0, 1.95];
  const corners = [-1, 1].flatMap((sx) => [-1, 1].map((sz) => [sx * 0.105, sz * 0.105] as const));
  return [
    { geometry: tube(0.055, 0.075, 2.35, 7), color: WOOD_DARK, at: [-0.42, 1.1, 0], grain: 0.12 },
    { geometry: new BoxGeometry(0.62, 0.07, 0.07), color: WOOD_DARK, at: [-0.2, 2.13, 0] },
    {
      geometry: new BoxGeometry(0.42, 0.05, 0.05),
      color: WOOD_DARK,
      at: [-0.26, 1.97, 0],
      turn: [0, 0, 45],
    },
    { geometry: tube(0.012, 0.012, 0.14, 5), color: IRON, at: [x, y + 0.13, 0] },
    {
      geometry: new ConeGeometry(0.19, 0.13, 4, 1).rotateY(Math.PI / 4),
      color: IRON,
      at: [x, y, 0],
    },
    { geometry: new BoxGeometry(0.25, 0.03, 0.25), color: IRON, at: [x, y - 0.42, 0] },
    ...corners.map(([cx, cz]): Part => ({
      geometry: new BoxGeometry(0.024, 0.36, 0.024),
      color: IRON,
      at: [x + cx, y - 0.24, cz],
    })),
    {
      geometry: new BoxGeometry(0.18, 0.33, 0.18),
      color: lit ? '#ffc46a' : '#4d5a5c',
      at: [x, y - 0.24, 0],
      glow: lit ? 1.7 : 0,
    },
    ...[0, 1, 2].map((i): Part => ({
      geometry: rock(0.13),
      color: STONE,
      at: [-0.42 + 0.15 * Math.cos(i * 2.1), 0.02, 0.15 * Math.sin(i * 2.1)],
      turn: [i * 60, i * 45, 0],
    })),
  ];
}

/** Dropped in the grass by a patrol in a hurry: it lies on its side and still glimmers. */
function lostLantern(): Part[] {
  const lean = new Matrix4()
    .makeRotationFromEuler(new Euler(deg(6), deg(35), deg(74)))
    .setPosition(0.16, 0.19, 0);
  const corners = [-1, 1].flatMap((x) => [-1, 1].map((z) => [x * 0.12, z * 0.12] as const));
  return [
    { geometry: new BoxGeometry(0.31, 0.04, 0.31), color: IRON, at: [0, 0, 0] as const },
    { geometry: new BoxGeometry(0.31, 0.03, 0.31), color: IRON, at: [0, 0.44, 0] as const },
    {
      geometry: new ConeGeometry(0.2, 0.15, 4, 1).rotateY(Math.PI / 4),
      color: IRON,
      at: [0, 0.52, 0] as const,
    },
    { geometry: new TorusGeometry(0.1, 0.014, 5, 14), color: '#8f7238', at: [0, 0.68, 0] as const },
    {
      geometry: new BoxGeometry(0.21, 0.4, 0.21),
      color: '#ffc46a',
      at: [0, 0.22, 0] as const,
      glow: 0.7,
    },
    ...corners.map(([x, z]): Part => ({
      geometry: new BoxGeometry(0.028, 0.42, 0.028),
      color: IRON,
      at: [x, 0.22, z],
    })),
  ].map((part) => placed(part, lean));
}

function resin(): Part[] {
  return [
    { geometry: tube(0.25, 0.36, 1.05, 9), color: '#5b4331', at: [0, 0.48, 0], grain: 0.2 },
    { geometry: tube(0.225, 0.235, 0.03, 9), color: '#c49a63', at: [0, 1.015, 0], grain: 0.06 },
    // The bark is cut open towards the player's side, the resin runs into a cup.
    ...[0, 1, 2].flatMap((i): Part[] =>
      [-1, 1].map((side) => ({
        geometry: new BoxGeometry(0.24, 0.035, 0.05),
        color: '#d9ad70',
        at: [side * 0.095, 0.86 - i * 0.13, 0.265 + i * 0.012],
        turn: [0, side * 18, side * 28],
      })),
    ),
    { geometry: tube(0.028, 0.045, 0.42, 6), color: '#ff9d1f', at: [0, 0.6, 0.31], glow: 0.55 },
    {
      geometry: new IcosahedronGeometry(0.075, 1),
      color: '#ffb02e',
      at: [0.02, 0.4, 0.34],
      scale: [1, 1.35, 1],
      glow: 0.75,
    },
    {
      geometry: new IcosahedronGeometry(0.05, 1),
      color: '#ffb02e',
      at: [-0.1, 0.62, 0.3],
      scale: [1, 1.5, 1],
      glow: 0.7,
    },
    { geometry: tube(0.13, 0.09, 0.15, 9), color: '#a5623d', at: [0.02, 0.2, 0.36] },
    { geometry: tube(0.11, 0.11, 0.02, 9), color: '#ffa21f', at: [0.02, 0.272, 0.36], glow: 0.7 },
    { geometry: new BoxGeometry(0.1, 0.04, 0.16), color: WOOD_DARK, at: [0.02, 0.12, 0.34] },
  ];
}

function wisp(): Part[] {
  return [
    {
      geometry: new IcosahedronGeometry(0.13, 2),
      color: '#e8fff4',
      at: [0, 1.25, 0],
      float: 0.16,
      glow: 1.9,
    },
    ...[0, 1, 2, 3].map((i): Part => ({
      geometry: new IcosahedronGeometry(0.035 + (i % 2) * 0.018, 1),
      color: '#9fffd0',
      at: [0.34 * Math.cos(i * 1.6), 1.05 + i * 0.13, 0.34 * Math.sin(i * 1.6)],
      spin: 14 + i * 3,
      float: 0.12,
      glow: 1.3,
    })),
  ];
}

/** A cone of the giant fir, as long as a forearm. */
function cone(): Part[] {
  const parts: Part[] = [];
  const rows = 9;
  for (let row = 0; row < rows; row += 1) {
    const share = row / (rows - 1);
    const radius = 0.15 * Math.sin(Math.PI * (0.14 + share * 0.76));
    const count = Math.max(4, Math.round(radius * 58));
    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * Math.PI * 2 + row * 0.4;
      parts.push({
        geometry: new ConeGeometry(0.052, 0.12, 4, 1),
        color: row % 2 ? '#8a5a34' : '#a06c3f',
        at: [radius * Math.cos(angle), share * 0.6, radius * Math.sin(angle)],
        turn: [0, -(angle * 180) / Math.PI, -118],
        grain: 0.14,
      });
    }
  }
  parts.push({ geometry: tube(0.05, 0.13, 0.62, 7), color: '#5a3a22', at: [0, 0.3, 0] });
  const lean = new Matrix4()
    .makeRotationFromEuler(new Euler(deg(8), deg(30), deg(-72)))
    .setPosition(-0.24, 0.16, 0);
  return [
    ...parts.map((part) => placed(part, lean)),
    // A few needles under it.
    ...[0, 1, 2, 3, 4].map((i): Part => ({
      geometry: new ConeGeometry(0.018, 0.5, 4, 1),
      color: '#3f6a3a',
      at: [0.2 * Math.cos(i * 1.3), 0.03, 0.2 * Math.sin(i * 1.3)],
      turn: [90, i * 74, 0],
    })),
  ];
}

const CANDLES = [
  [0, 0, 0.42],
  [0.2, 0.1, 0.28],
  [-0.19, 0.12, 0.33],
  [0.1, -0.2, 0.22],
  [-0.14, -0.17, 0.18],
] as const;

function candle(lit: boolean): Part[] {
  return [
    { geometry: tube(0.42, 0.52, 0.18, 8), color: STONE, at: [0, 0.06, 0], grain: 0.12 },
    ...CANDLES.flatMap(([x, z, h]): Part[] => [
      {
        geometry: tube(0.05, 0.06, h, 8),
        color: '#efe2c2',
        at: [x, 0.15 + h / 2, z],
        glow: lit ? 0.12 : 0,
      },
      { geometry: tube(0.075, 0.09, 0.03, 8), color: '#e0d0aa', at: [x, 0.16, z] },
      { geometry: tube(0.006, 0.006, 0.05, 4), color: '#2a2018', at: [x, 0.17 + h, z] },
      ...(lit
        ? [
            {
              geometry: new OctahedronGeometry(1, 1),
              color: '#ffd27a',
              at: [x, 0.25 + h, z] as const,
              scale: [0.028, 0.075, 0.028] as const,
              glow: 2.2,
            },
          ]
        : []),
    ]),
  ];
}

/** Torn, on the ground across a stone; `raised`: it stands again. */
function banner(raised: boolean): Part[] {
  const cloth = new PlaneGeometry(0.82, 1.15, 8, 10);
  const at = cloth.getAttribute('position') as BufferAttribute;
  for (let i = 0; i < at.count; i += 1) {
    const [x, y] = [at.getX(i), at.getY(i)];
    const down = 0.5 - y / 1.15;
    // Folds grow to the lower edge, which is torn into points.
    at.setZ(i, Math.sin(x * 9 + down * 2) * 0.07 * down + down * 0.12);
    if (down > 0.98) at.setY(i, y + noise(x, 1, 2) * 0.34);
    at.setX(i, x * (1 - down * 0.12));
  }
  cloth.computeVertexNormals();
  const back = cloth.clone().scale(1, 1, -1).rotateY(Math.PI);
  const emblem = runeParts(6, 0.22, 0.05, { at: [0, 0, 0], glow: 0.18 });
  const lean = raised
    ? new Matrix4().makeRotationFromEuler(new Euler(deg(-3), 0, deg(4)))
    : new Matrix4()
        .makeRotationFromEuler(new Euler(deg(-79), deg(8), deg(6)))
        .setPosition(0, 0.12, 1.15);
  const place = (part: Part) => placed(part, lean);
  return [
    place({ geometry: tube(0.035, 0.045, 2.5, 7), color: WOOD, at: [0, 1.15, 0], grain: 0.1 }),
    place({ geometry: new ConeGeometry(0.07, 0.24, 4, 1), color: '#c9a659', at: [0, 2.5, 0] }),
    place({
      geometry: tube(0.025, 0.025, 0.98, 6),
      color: WOOD_DARK,
      at: [0, 2.12, 0.06],
      turn: [0, 0, 90],
    }),
    place({ geometry: cloth, color: '#8c2f2a', at: [0, 1.53, 0.07], grain: 0.05 }),
    place({ geometry: back, color: '#6e2521', at: [0, 1.53, 0.06], grain: 0.05 }),
    ...emblem.map((part) =>
      place({ ...part, color: '#e6c46f', at: [0, 1.62, 0.13], turn: [-6, 0, 0] }),
    ),
    ...[0, 1, 2, 3].map((i): Part => ({
      geometry: rock(0.12 + (i % 2) * 0.06),
      color: i % 2 ? STONE : STONE_DARK,
      at: [
        0.17 * Math.cos(i * 1.6),
        raised ? 0.04 : 0.1,
        0.17 * Math.sin(i * 1.6) - (raised ? 0 : 0.75),
      ],
      turn: [i * 55, i * 35, 0],
    })),
  ];
}

function herb(): Part[] {
  return Array.from({ length: 13 }, (_, i): Part[] => {
    const away = 0.36 * Math.sqrt(i / 12);
    const [x, z] = [away * Math.cos(i * 2.4), away * Math.sin(i * 2.4)];
    const h = 0.46 - away * 0.4 + (i % 3) * 0.05;
    // Outer stems lean away from the middle.
    const lean = new Matrix4()
      .makeRotationFromEuler(new Euler(z * 0.9, 0, -x * 0.9))
      .setPosition(x, 0, z);
    const leaves = [0.28, 0.5, 0.7].map((up, k): Part => ({
      geometry: new OctahedronGeometry(1, 0),
      color: k % 2 ? '#6f9a4e' : '#577f3f',
      at: [0.045 * Math.cos(k * 2.6 + i), h * up, 0.045 * Math.sin(k * 2.6 + i)],
      scale: [0.11, 0.022, 0.05],
      turn: [0, k * 149 + i * 40, 18],
    }));
    const blossoms = [0.8, 0.9, 1].flatMap((up, k): Part[] =>
      [0, 1, 2].map((n) => ({
        geometry: new OctahedronGeometry(0.036 - k * 0.006, 0),
        color: (n + k) % 2 ? '#a566dd' : '#c994f2',
        at: [
          (0.04 - k * 0.01) * Math.cos(n * 2.1 + k),
          h * up,
          (0.04 - k * 0.01) * Math.sin(n * 2.1 + k),
        ],
        glow: 0.28,
      })),
    );
    return [
      { geometry: tube(0.01, 0.014, h, 4), color: '#5d7f45', at: [0, h / 2, 0] as const },
      ...leaves,
      ...blossoms,
    ].map((part) => {
      // `scale` belongs to the piece, not to its place.
      const { scale = 1 } = part;
      const size = typeof scale === 'number' ? ([scale, scale, scale] as const) : scale;
      part.geometry.scale(...size);
      return placed({ ...part, scale: 1 }, lean);
    });
  }).flat();
}

const CHAR = '#2b2624';
const ASH = '#7d7772';
const EMBER = '#ff7a2c';

/** R2.2: a ring of stones around ash and burnt logs. */
function coldFire(): Part[] {
  return [
    { geometry: tube(0.4, 0.52, 0.1, 10), color: ASH, at: [0, 0.03, 0], grain: 0.12 },
    ...Array.from({ length: 8 }, (_, i): Part => ({
      geometry: rock(0.13 + (i % 3) * 0.02),
      color: i % 2 ? STONE : STONE_DARK,
      at: [0.6 * Math.cos(i * 0.785), 0.06, 0.6 * Math.sin(i * 0.785)],
      turn: [i * 50, i * 35, 0],
    })),
    ...[20, 95, 150].map((angle, i): Part => ({
      geometry: tube(0.05, 0.07, 0.8, 7),
      color: CHAR,
      at: [0, 0.13 + i * 0.05, 0],
      turn: [90, 0, angle],
      grain: 0.2,
    })),
    { geometry: rock(0.05), color: EMBER, at: [0.06, 0.14, 0.12], glow: 0.7 },
  ];
}

/**
 * R2.3: a fire of the Popeláři: stolen boards and logs leant together over embers, soot round it; put out it is a wet black heap.
 */
function foreignFire(out: boolean): Part[] {
  const flames = (
    [
      [0, 0.92, 0, 0.36, 1.7, '#ff7a22'],
      [0.26, 0.66, 0.14, 0.24, 1.15, '#ff9a34'],
      [-0.24, 0.62, 0.18, 0.23, 1.05, '#ff6a1c'],
      [0.03, 0.62, -0.28, 0.22, 1, '#ff8a2a'],
      [0.1, 0.72, 0.2, 0.17, 1.15, '#ffd98a'],
    ] as const
  ).map(([x, y, z, r, h, color], i): Part => ({
    geometry: new ConeGeometry(r, h, 6, 1),
    color,
    at: [x, y, z],
    turn: [i * 5 - 8, i * 40, 7 - i * 4],
    glow: 1.5,
    spin: 14 + i * 5,
    float: 0.05,
  }));
  return [
    { geometry: tube(0.7, 1.05, 0.16, 14), color: '#1f1b19', at: [0, 0, 0], grain: 0.2 },
    {
      geometry: tube(0.38, 0.62, 0.14, 11),
      color: out ? CHAR : '#5a3a2c',
      at: [0, 0.08, 0],
      grain: 0.2,
    },
    ...Array.from({ length: 5 }, (_, i): Part => {
      const geometry = i % 3 === 1 ? new BoxGeometry(0.17, 1.05, 0.045) : tube(0.05, 0.075, 1.1, 7);
      const color = i % 2 || out ? CHAR : WOOD_DARK;
      // Leant to the middle while it burns, fallen flat once it is out.
      const part: Part = out
        ? { geometry, color, at: [0, 0.13 + (i % 3) * 0.05, 0.3], turn: [84, 0, i * 9], grain: 0.2 }
        : { geometry, color, at: [0, 0.42, 0.42], turn: [-34, 0, 0], grain: 0.2 };
      return placed(part, new Matrix4().makeRotationY(deg(i * 72 + 8)));
    }),
    ...Array.from({ length: 6 }, (_, i): Part => ({
      geometry: rock(0.07 + (i % 2) * 0.03),
      color: out ? '#3a3330' : EMBER,
      at: [0.4 * Math.cos(i * 1.05), 0.12, 0.4 * Math.sin(i * 1.05)],
      turn: [i * 40, i * 65, 0],
      glow: out ? 0 : 0.9,
    })),
    ...(out ? [] : flames),
  ];
}

/** R2.2: a small heap ready for the fire, with the thing on top. */
const heap = (...things: Part[]): Part[] => [
  { geometry: tube(0.28, 0.55, 0.2, 9), color: ASH, at: [0, 0.07, 0], grain: 0.14 },
  ...[10, 70, 130].map((angle, i): Part => ({
    geometry: tube(0.03, 0.045, 0.75, 6),
    color: i % 2 ? CHAR : WOOD_DARK,
    at: [0, 0.17 + i * 0.02, 0],
    turn: [90, 0, angle],
    grain: 0.2,
  })),
  { geometry: rock(0.045), color: EMBER, at: [-0.2, 0.18, 0.1], glow: 0.7 },
  ...things,
];

const burntLetter = (): Part[] =>
  heap(
    {
      geometry: new BoxGeometry(0.42, 0.02, 0.3),
      color: '#e2cfa2',
      at: [0, 0.29, 0],
      turn: [14, 20, 4],
    },
    {
      geometry: new BoxGeometry(0.1, 0.022, 0.3),
      color: CHAR,
      at: [0.18, 0.275, -0.065],
      turn: [14, 20, 4],
    },
    {
      geometry: tube(0.045, 0.045, 0.02, 9),
      color: '#a5281f',
      at: [-0.01, 0.31, 0.01],
      turn: [14, 20, 4],
    },
  );

/** A wooden horse on wheels. */
const burntToy = (): Part[] =>
  heap(
    { geometry: new BoxGeometry(0.14, 0.15, 0.36), color: WOOD, at: [0, 0.5, 0], grain: 0.15 },
    {
      geometry: new BoxGeometry(0.1, 0.26, 0.11),
      color: WOOD,
      at: [0, 0.64, 0.17],
      turn: [24, 0, 0],
    },
    {
      geometry: new BoxGeometry(0.1, 0.1, 0.2),
      color: CHAR,
      at: [0, 0.75, 0.28],
      turn: [12, 0, 0],
    },
    ...[-1, 1].flatMap((x) =>
      [-1, 1].flatMap((z): Part[] => [
        {
          geometry: new BoxGeometry(0.045, 0.18, 0.05),
          color: WOOD_DARK,
          at: [x * 0.05, 0.36, z * 0.14],
        },
        {
          geometry: tube(0.07, 0.07, 0.03, 10),
          color: CHAR,
          at: [x * 0.09, 0.28, z * 0.14],
          turn: [0, 0, 90],
        },
      ]),
    ),
  );

const burntRing = (): Part[] =>
  heap({
    geometry: new TorusGeometry(0.13, 0.028, 8, 20),
    color: '#d8a640',
    at: [0, 0.36, 0],
    turn: [62, 0, 12],
    glow: 0.15,
  });

/** Names were cut into it. */
const burntBoard = (): Part[] =>
  heap(
    {
      geometry: new BoxGeometry(0.72, 0.36, 0.05),
      color: WOOD,
      at: [0, 0.42, 0],
      turn: [-32, 8, 6],
      grain: 0.15,
    },
    {
      geometry: new BoxGeometry(0.16, 0.3, 0.052),
      color: CHAR,
      at: [0.31, 0.45, -0.045],
      turn: [-32, 8, 6],
    },
    ...[0.06, -0.04].map((up): Part => ({
      geometry: new BoxGeometry(0.36, 0.025, 0.012),
      color: CHAR,
      at: [-0.08, 0.435 + up, 0.03 - up * 0.6],
      turn: [-32, 8, 6],
    })),
  );

/** Baked clay on a flat stone, a crack from the rim down: it held for thirty years. */
const keeperMug = (): Part[] => {
  const wall = new LatheGeometry(
    [
      [0.13, 0],
      [0.16, 0.03],
      [0.15, 0.14],
      [0.17, 0.3],
      [0.185, 0.34],
      [0.165, 0.345],
      [0.14, 0.2],
      [0, 0.18],
    ].map(([x, y]) => new Vector2(x, y)),
    14,
  );
  return [
    { geometry: tube(0.34, 0.4, 0.1, 7), color: STONE, at: [0, 0.03, 0], grain: 0.14 },
    { geometry: wall, color: '#a8683f', at: [0, 0.08, 0], grain: 0.08 },
    { geometry: tube(0.172, 0.168, 0.03, 14), color: '#d9c39a', at: [0, 0.33, 0] },
    {
      geometry: new TorusGeometry(0.095, 0.026, 6, 12, 4.4),
      color: '#8f5534',
      at: [0.2, 0.26, 0],
      turn: [0, 0, -126],
    },
    // The crack.
    ...[0, 1, 2].map((i): Part => ({
      geometry: new BoxGeometry(0.012, 0.11, 0.02),
      color: '#2c1a10',
      at: [-0.02 + (i % 2) * 0.035, 0.4 - i * 0.085, 0.163 - i * 0.004],
      turn: [0, 0, i % 2 ? -22 : 24],
    })),
  ];
};

/** Rolled up as it was hung away, the buckle on top, on a piece of the beam it came from. */
const bellStrap = (): Part[] => [
  {
    geometry: new BoxGeometry(0.2, 0.16, 0.9),
    color: WOOD_DARK,
    at: [0, 0.06, 0],
    turn: [0, 24, 4],
    grain: 0.14,
  },
  ...[0.2, 0.155, 0.11].map((r, i): Part => ({
    geometry: new TorusGeometry(r, 0.03, 5, 18),
    color: i % 2 ? '#7a4a2a' : '#5e3820',
    at: [0, 0.2, 0],
    turn: [90, 0, 0],
    scale: [1, 1, 2.4],
  })),
  {
    geometry: new BoxGeometry(0.07, 0.024, 0.52),
    color: '#6b4126',
    at: [0.2, 0.17, 0.2],
    turn: [24, 14, 0],
  },
  {
    geometry: new TorusGeometry(0.055, 0.014, 4, 4),
    color: '#d9b45a',
    at: [0.245, 0.075, 0.42],
    turn: [64, 14, 45],
    glow: 0.25,
  },
  ...[0, 1, 2].map((i): Part => ({
    geometry: new IcosahedronGeometry(0.016, 0),
    color: '#d9b45a',
    at: [0.19 + i * 0.02, 0.205 - i * 0.045, 0.14 + i * 0.09],
  })),
];

/** One page under a stone, its corner lifted by the wind, the edges yellow; the lines are those of a tired hand. */
const lastPage = (): Part[] => {
  const page = new PlaneGeometry(0.42, 0.56, 6, 8).rotateX(-Math.PI / 2);
  const at = page.getAttribute('position') as BufferAttribute;
  for (let i = 0; i < at.count; i += 1) {
    const [x, z] = [at.getX(i), at.getZ(i)];
    const corner = Math.max(0, (x / 0.21 + z / 0.28) / 2 - 0.1);
    at.setY(i, 0.012 + corner * corner * 0.2 + Math.sin(x * 14) * 0.004);
  }
  page.computeVertexNormals();
  const back = page.clone().translate(0, -0.004, 0).scale(1.03, 1, 1.03);
  const turn = [0, 24, 0] as const;
  return [
    { geometry: tube(0.42, 0.48, 0.12, 8), color: STONE, at: [0, 0.03, 0], grain: 0.14 },
    { geometry: page, color: '#efe0b8', at: [0, 0.095, 0], turn },
    { geometry: back, color: '#b88f52', at: [0, 0.095, 0], turn },
    ...[0, 1, 2, 3, 4, 5].map((i): Part => ({
      geometry: new BoxGeometry(i === 5 ? 0.12 : 0.28 - (i % 3) * 0.03, 0.004, 0.014),
      color: '#3a2a1c',
      at: [
        (-0.19 + i * 0.06) * Math.sin(deg(24)) - 0.02,
        0.118,
        (-0.19 + i * 0.06) * Math.cos(deg(24)),
      ],
      turn,
    })),
    { geometry: rock(0.075), color: STONE_DARK, at: [-0.15, 0.14, -0.14], turn: [20, 40, 0] },
  ];
};

/** What Ignác sent along, on its way into the last ember: the three things go round over the bowl. */
const threeThings = (): Part[] => {
  const round = (parts: readonly Part[], angle: number): Part[] =>
    parts.map((part) => ({
      ...placed(
        part,
        new Matrix4()
          .makeRotationY(deg(angle))
          .setPosition(0.62 * Math.sin(deg(angle)), 0.55, 0.62 * Math.cos(deg(angle))),
      ),
      spin: 5,
      float: 0.06,
      glow: Math.max(part.glow ?? 0, 0.12),
    }));
  // Without the stones they lay on.
  return [
    ...round(keeperMug().slice(1), 0),
    ...round(bellStrap().slice(1), 120),
    ...round(lastPage().slice(1, -1), 240),
    { geometry: rock(0.11), color: TURQUOISE, at: [0, 0.35, 0], glow: 1.6, spin: 9, float: 0.05 },
  ];
};

/**
 * The fire bowl of the keepers on the top of Černá Hláska (`render/encounters`): a basin of black iron on three stones, nine studs on its
 * rim, one for each stone. The fire in it is not a part of it.
 */
const keepersBowl = (): Part[] => {
  const basin = new LatheGeometry(
    [
      [0, 0.26],
      [0.4, 0.28],
      [0.78, 0.5],
      [1.0, 0.86],
      [1.08, 0.92],
      [1.06, 0.98],
      [0.95, 0.96],
      [0.72, 0.68],
      [0, 0.6],
    ].map(([x, y]) => new Vector2(x, y)),
    18,
  );
  return [
    { geometry: tube(1.02, 1.16, 0.16, 12), color: STONE, at: [0, 0.03, 0], grain: 0.12 },
    { geometry: tube(0.42, 0.6, 0.3, 9), color: STONE_DARK, at: [0, 0.22, 0], grain: 0.12 },
    { geometry: basin, color: '#3d3a38', grain: 0.12 },
    // Ash with coals in it.
    { geometry: tube(0.9, 0.84, 0.08, 14), color: '#4a423d', at: [0, 0.83, 0], grain: 0.16 },
    ...Array.from({ length: 9 }, (_, i): Part => ({
      geometry: rock(0.06 + (i % 3) * 0.02),
      color: i % 2 ? '#2a2422' : '#8a3a18',
      at: [
        (0.2 + (i % 4) * 0.15) * Math.cos(i * 2.4),
        0.87,
        (0.2 + (i % 4) * 0.15) * Math.sin(i * 2.4),
      ],
      turn: [i * 40, i * 65, 0],
      glow: i % 2 ? 0 : 0.6,
    })),
    ...[0, 1, 2].flatMap((i): Part[] => [
      placed(
        {
          geometry: new BoxGeometry(0.24, 0.62, 0.34),
          color: STONE_DARK,
          at: [0, 0.32, 0.86],
          turn: [16, 0, 0],
          grain: 0.12,
        },
        new Matrix4().makeRotationY(deg(i * 120 + 30)),
      ),
    ]),
    ...Array.from({ length: 9 }, (_, i): Part => ({
      geometry: new OctahedronGeometry(0.055, 0),
      color: TURQUOISE,
      at: [1.09 * Math.cos(deg(i * 40)), 0.93, 1.09 * Math.sin(deg(i * 40))],
      glow: 0.45,
    })),
  ];
};

function partsOf(shape: QuestShape, variant: number, used: boolean): Part[] {
  switch (shape) {
    case 'herb':
      return herb();
    case 'rune_shard':
      return runeShard();
    case 'rune_glow':
      return runeStone(variant);
    case 'rune_wall':
      return runeLight(variant, false);
    case 'rune_statue':
      return runeLight(variant, true);
    case 'bell':
      return bell();
    case 'book':
      return book();
    case 'chest':
      return chest();
    case 'water_ring':
      return waterRing();
    case 'ember_heart':
      return emberHeart();
    case 'lantern':
      return lantern(used);
    case 'lost_lantern':
      return lostLantern();
    case 'resin':
      return resin();
    case 'wisp':
      return wisp();
    case 'cone':
      return cone();
    case 'candle':
      return candle(used);
    case 'banner':
      return banner(used);
    case 'cold_fire':
      return coldFire();
    case 'burnt_letter':
      return burntLetter();
    case 'burnt_toy':
      return burntToy();
    case 'burnt_ring':
      return burntRing();
    case 'burnt_board':
      return burntBoard();
    case 'keeper_mug':
      return keeperMug();
    case 'bell_strap':
      return bellStrap();
    case 'last_page':
      return lastPage();
    case 'fire_bowl':
      return threeThings();
    case 'keepers_bowl':
      return keepersBowl();
    case 'foreign_fire':
      return foreignFire(used);
  }
}

/**
 * The procedural look; `variant` picks the rune of a stone, `used` the look of what `stays`. The caller
 * disposes it.
 */
export function questModelGeometry(shape: QuestShape, variant = 0, used = false): BufferGeometry {
  const { scale } = QUEST_SHAPE_LOOKS[shape];
  const geometry = merged(partsOf(shape, variant, used));
  return scale === 1 ? geometry : geometry.scale(scale, scale, scale);
}

/** The look of a shipped model. The caller disposes it. */
export function questAssetGeometry(model: LoadedModel, scale: number): BufferGeometry {
  const merge = new Merge();
  merge.addModel(model, scale);
  return merge.build();
}

// --- material -------------------------------------------------------------------------------------

/** The one material of all quest objects; `time` drives turning, floating and the pulse. */
export function questObjectMaterial(): {
  material: MeshLambertMaterial;
  time: { value: number };
} {
  const time = { value: 0 };
  const material = new MeshLambertMaterial({
    name: 'quest_object',
    vertexColors: true,
    flatShading: true,
  });
  material.customProgramCacheKey = () => 'quest-object';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uQuestTime = time;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          'attribute float questGlow;',
          'attribute vec2 questMove;',
          'uniform float uQuestTime;',
          'varying float vQuestGlow;',
        ].join('\n'),
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          'vQuestGlow = questGlow;',
          'float questTurn = uQuestTime * questMove.x;',
          'float questSin = sin( questTurn );',
          'float questCos = cos( questTurn );',
          'transformed.xz = mat2( questCos, - questSin, questSin, questCos ) * transformed.xz;',
          'transformed.y += questMove.y * sin( uQuestTime * 1.7 + modelMatrix[ 3 ].x );',
        ].join('\n'),
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uQuestTime;\nvarying float vQuestGlow;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        [
          '#include <emissivemap_fragment>',
          'totalEmissiveRadiance += vColor.rgb * vQuestGlow * ( 0.85 + 0.25 * sin( uQuestTime * 2.4 ) );',
        ].join('\n'),
      );
  };
  return { material, time };
}
