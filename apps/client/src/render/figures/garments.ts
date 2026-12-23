/**
 * M6: clothes of the people that no model pack ships (`look.wear` of content/npcs): long skirt or robe,
 * apron with a bib, cloak, shawl, head scarf, hair in a bun. Every piece is a thin sheet laid around the body in
 * its rest pose: the outfit's own vertices give the outline (`BodyOutline`), so a piece fits the slender
 * and the sturdy body and lies over the outfit, whatever that is. It is skinned to the spine or the hip
 * only. That is enough because people stand: they breathe, talk and nod, they never walk.
 *
 * Runs once per person before the merge (`character-merge.ts`); the sheets are vertex coloured and
 * join the body's draw call.
 */
import type { NpcGarment } from '@ronnage/content-schema';
import {
  type Bone,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  type Group,
  IcosahedronGeometry,
  Matrix4,
  MeshLambertMaterial,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  Vector3,
} from 'three';

export interface Garment {
  readonly piece: NpcGarment;
  /** `#rrggbb`. */
  readonly color: string;
}

const ARM = /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/;
/** The body stands around this line (m, the spine lies a little behind the middle). */
const AXIS_Z = -0.02;
const ROW_M = 0.04;
const SECTORS = 24;
const ROWS = 44;
const TAU = Math.PI * 2;

/** Sector of a direction around the body: 0 = front (+Z), a quarter = the left side (+X). */
const angleOf = (x: number, z: number) => Math.atan2(x, z - AXIS_Z);

/**
 * How far the clothed body reaches from its middle line, per height and direction (arms left out).
 * Empty cells take the nearest filled one of their row, empty rows the row below. Pure, tested.
 */
export class BodyOutline {
  private readonly cells = new Float32Array(ROWS * SECTORS);

  constructor(points: Iterable<readonly [number, number, number]>) {
    const { cells } = this;
    for (const [x, y, z] of points) {
      const row = Math.floor(y / ROW_M);
      if (row < 0 || row >= ROWS) continue;
      const sector = Math.floor(((angleOf(x, z) / TAU + 1) % 1) * SECTORS) % SECTORS;
      const at = row * SECTORS + sector;
      cells[at] = Math.max(cells[at] as number, Math.hypot(x, z - AXIS_Z));
    }
    for (let row = 0; row < ROWS; row += 1) this.fill(row);
  }

  /** Reach at a height and direction (radians, 0 = front), smoothed over the neighbouring cells. */
  at(y: number, angle: number): number {
    const v = Math.min(Math.max(y / ROW_M - 0.5, 0), ROWS - 1.001);
    const row = Math.floor(v);
    return this.around(row, angle) * (1 - (v - row)) + this.around(row + 1, angle) * (v - row);
  }

  private around(row: number, angle: number): number {
    const u = (((angle / TAU + 1) % 1) * SECTORS - 0.5 + SECTORS) % SECTORS;
    const sector = Math.floor(u);
    const cell = (s: number) => this.cells[row * SECTORS + ((s + SECTORS) % SECTORS)] as number;
    const near = Math.max(cell(sector), cell(sector + 1));
    const mean = cell(sector) * (1 - (u - sector)) + cell(sector + 1) * (u - sector);
    return (near + mean) / 2;
  }

  private fill(row: number): void {
    const { cells } = this;
    const read = (s: number) => cells[row * SECTORS + ((s + SECTORS) % SECTORS)] as number;
    const filled = Array.from({ length: SECTORS }, (_, s) => read(s));
    for (let s = 0; s < SECTORS; s += 1) {
      if ((filled[s] as number) > 0) continue;
      let value = 0;
      for (let d = 1; d <= SECTORS / 2 && value === 0; d += 1) {
        value = Math.max(
          filled[(s + d) % SECTORS] as number,
          filled[(s - d + SECTORS) % SECTORS] as number,
        );
      }
      if (value === 0 && row > 0) value = cells[(row - 1) * SECTORS + s] as number;
      cells[row * SECTORS + s] = value;
    }
  }
}

/** The rest pose the pieces are cut for. */
interface Tailor {
  readonly outline: BodyOutline;
  readonly outfit: SkinnedMesh;
  /** Height of every outfit vertex, NaN on the arms. */
  readonly heights: Float32Array;
  readonly bones: Bone[];
  readonly inverses: Matrix4[];
  readonly boneIndex: ReadonlyMap<string, number>;
  readonly y: Readonly<
    Record<'pelvis' | 'spine_01' | 'spine_02' | 'spine_03' | 'neck' | 'head', number>
  >;
  /** Half width of the shoulders (m). */
  readonly shoulder: number;
}

type Weights = readonly (readonly [bone: string, weight: number])[];

interface Sheet {
  readonly rows: number;
  readonly cols: number;
  /** The last column joins the first one. */
  readonly closed: boolean;
  point(row: number, col: number): Vector3;
  weights(row: number, col: number, at: Vector3): Weights;
  /** Brightness of the vertex (1 = the colour of the piece). */
  shade(row: number, col: number): number;
}

/**
 * Plain dyed wool and linen: the light of the world is strong and warm, so a colour as written would
 * come out like plastic beside the textured outfits.
 */
export function dyed(hex: string): Color {
  const color = new Color(hex);
  const grey = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
  return color.lerp(new Color(grey, grey, grey), 0.34).multiplyScalar(0.86);
}

const smooth = (t: number) => {
  const c = Math.min(Math.max(t, 0), 1);
  return c * c * (3 - 2 * c);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const around = (angle: number, radius: number, y: number) =>
  new Vector3(Math.sin(angle) * radius, y, AXIS_Z + Math.cos(angle) * radius);
/** Radius of an ellipse with half axes to the side and to front or back. */
const ellipse = (angle: number, side: number, depth: number) =>
  1 / Math.hypot(Math.sin(angle) / side, Math.cos(angle) / depth);

/** Spine weights by height: between two bones both hold the cloth. */
function trunk({ y }: Tailor, height: number): Weights {
  const chain = [
    ['pelvis', y.pelvis],
    ['spine_01', y.spine_01],
    ['spine_02', y.spine_02],
    ['spine_03', y.spine_03],
  ] as const;
  if (height <= chain[0][1]) return [['pelvis', 1]];
  for (let i = 0; i + 1 < chain.length; i += 1) {
    const [low, from] = chain[i]!;
    const [high, to] = chain[i + 1]!;
    if (height > to) continue;
    const t = (height - from) / (to - from);
    return [
      [low, 1 - t],
      [high, t],
    ];
  }
  return [['spine_03', 1]];
}

function sew(tailor: Tailor, sheet: Sheet, hex: string, name: string): SkinnedMesh {
  const { rows, cols, closed } = sheet;
  const base = dyed(hex);
  const position: number[] = [];
  const color: number[] = [];
  const skinIndex: number[] = [];
  const skinWeight: number[] = [];
  const index: number[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const at = sheet.point(row, col);
      position.push(at.x, at.y, at.z);
      const shade = sheet.shade(row, col);
      color.push(base.r * shade, base.g * shade, base.b * shade);
      const weights = sheet.weights(row, col, at);
      for (let k = 0; k < 4; k += 1) {
        const [bone, weight] = weights[k] ?? ['pelvis', 0];
        skinIndex.push(tailor.boneIndex.get(bone) ?? 0);
        skinWeight.push(weight);
      }
    }
  }
  const spans = closed ? cols : cols - 1;
  for (let row = 0; row + 1 < rows; row += 1) {
    for (let col = 0; col < spans; col += 1) {
      const a = row * cols + col;
      const b = row * cols + ((col + 1) % cols);
      index.push(a, a + cols, b, b, a + cols, b + cols);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(color, 3));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(skinWeight, 4));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return bind(tailor, geometry, name);
}

function bind(tailor: Tailor, geometry: BufferGeometry, name: string): SkinnedMesh {
  const mesh = new SkinnedMesh(geometry, new MeshLambertMaterial({ name: 'garment' }));
  mesh.name = `garment:${name}`;
  mesh.userData.role = 'garment';
  mesh.bind(new Skeleton(tailor.bones, tailor.inverses), new Matrix4());
  return mesh;
}

const SKIRT_ROWS = 9;
const SKIRT_COLS = 36;
const SKIRT_FOLDS = 9;
const SKIRT_HEM_M = 0.13;

/**
 * Reach of the skirt at `t` = 0 (waist) … 1 (hem). `crest` = the top of its folds all around, for a piece
 * that lies over it. On the sturdy body it is a robe: straighter, narrower.
 */
function skirtReach(
  tailor: Tailor,
  angle: number,
  t: number,
  crest = false,
): { radius: number; y: number } {
  const waist = tailor.y.spine_01 - 0.005;
  const y = mix(waist, SKIRT_HEM_M, t);
  const body = tailor.outline.at(Math.max(y, 0.8), angle) + mix(0.016, 0.03, smooth(t * 6));
  const robe = tailor.shoulder > 0.25;
  const wide = robe ? 0.27 : 0.31;
  const fall = ellipse(angle, wide + 0.015, wide);
  const fold = 1 + 0.045 * smooth(t * 1.4) * (crest ? 1 : Math.cos(angle * SKIRT_FOLDS));
  return {
    radius: Math.max(body, mix(body, fall, smooth(t * 0.9 + (robe ? 0.2 : 0.08)))) * fold,
    y,
  };
}

/** Outermost reach of the sewn skirt at a height: its rows are straight between the seams. */
function overSkirtAt(tailor: Tailor, angle: number, y: number): number {
  const waist = tailor.y.spine_01 - 0.005;
  const v = Math.min(Math.max((waist - y) / (waist - SKIRT_HEM_M), 0), 1) * (SKIRT_ROWS - 1);
  const row = Math.min(Math.floor(v), SKIRT_ROWS - 2);
  const reach = (r: number) => skirtReach(tailor, angle, r / (SKIRT_ROWS - 1), true).radius;
  return mix(reach(row), reach(row + 1), v - row);
}

function skirt(tailor: Tailor, hex: string): SkinnedMesh {
  const angle = (col: number) => (col / SKIRT_COLS) * TAU;
  return sew(
    tailor,
    {
      rows: SKIRT_ROWS,
      cols: SKIRT_COLS,
      closed: true,
      point(row, col) {
        const { radius, y } = skirtReach(tailor, angle(col), row / (SKIRT_ROWS - 1));
        return around(angle(col), radius, y);
      },
      weights: (_row, _col, at) => trunk(tailor, at.y),
      shade: (row, col) => {
        const t = row / (SKIRT_ROWS - 1);
        const fold = 0.5 + 0.5 * Math.cos(angle(col) * SKIRT_FOLDS);
        const hem = row === SKIRT_ROWS - 1 ? 0.72 : 1;
        return (0.86 + 0.2 * fold * smooth(t * 1.4)) * mix(1.02, 0.9, t) * hem;
      },
    },
    hex,
    'skirt',
  );
}

const APRON_ROWS = 14;
const APRON_COLS = 9;

function apron(tailor: Tailor, hex: string, overSkirt: boolean): SkinnedMesh {
  const waist = tailor.y.spine_01 + 0.01;
  const top = tailor.y.spine_03 + 0.045;
  const hem = 0.5;
  // Row 5 is the waist band: above it the bib, below it the skirt of the apron.
  const heights = Array.from({ length: APRON_ROWS }, (_, row) =>
    row <= 5 ? mix(top, waist, row / 5) : mix(waist, hem, (row - 5) / (APRON_ROWS - 6)),
  );
  const spread = (row: number) =>
    row <= 5 ? mix(0.5, 1.15, smooth(row / 5) ** 2) : mix(1.15, 0.95, (row - 5) / (APRON_ROWS - 6));
  return sew(
    tailor,
    {
      rows: APRON_ROWS,
      cols: APRON_COLS,
      closed: false,
      point(row, col) {
        const y = heights[row]!;
        const angle = (col / (APRON_COLS - 1) - 0.5) * 2 * spread(row);
        let reach = tailor.outline.at(y, angle) + 0.018;
        if (y < waist) {
          reach += 0.012;
          // Hangs straight from the belly, does not follow the legs.
          reach = Math.max(reach, tailor.outline.at(tailor.y.pelvis, angle) + 0.016);
          if (overSkirt) reach = Math.max(reach, overSkirtAt(tailor, angle, y) + 0.02);
          reach += 0.004 * Math.cos(angle * 7);
        }
        return around(angle, reach, y);
      },
      weights: (_row, _col, at) => trunk(tailor, at.y),
      shade: (row, col) => {
        if (row === 5) return 0.55;
        const edge = col === 0 || col === APRON_COLS - 1 || row === 0 || row === APRON_ROWS - 1;
        return (edge ? 0.74 : 1) * (0.94 + 0.08 * Math.cos(col * 2.1 + row * 0.6));
      },
    },
    hex,
    'apron',
  );
}

const SHAWL_ROWS = 7;
const SHAWL_COLS = 32;

/** Over the shoulders: neck, shoulder line, then down the arms. `t` 0–1, `drop` = length (m). */
function overShoulders(tailor: Tailor, angle: number, t: number, drop: number) {
  const { neck } = tailor.y;
  const side = tailor.shoulder;
  const shoulderY = neck - 0.045;
  if (t < 0.4) {
    const k = t / 0.4;
    const inner = ellipse(angle, 0.085, 0.085);
    const outer = ellipse(
      angle,
      side,
      Math.max(0.13, tailor.outline.at(shoulderY - 0.05, 0) + 0.02),
    );
    return { radius: mix(inner, outer, k), y: mix(neck + 0.02, shoulderY, k * k) };
  }
  const k = (t - 0.4) / 0.6;
  const y = shoulderY - drop * k;
  const depth = Math.max(
    tailor.outline.at(Math.max(y, 1), Math.cos(angle) >= 0 ? 0 : Math.PI),
    0.12,
  );
  return { radius: ellipse(angle, side + 0.055 * smooth(k * 1.5), depth + 0.03 + 0.03 * k), y };
}

function shawl(tailor: Tailor, hex: string): SkinnedMesh {
  const angle = (col: number) => (col / SHAWL_COLS) * TAU;
  return sew(
    tailor,
    {
      rows: SHAWL_ROWS,
      cols: SHAWL_COLS,
      closed: true,
      point(row, col) {
        const a = angle(col);
        const t = row / (SHAWL_ROWS - 1);
        const { radius, y } = overShoulders(tailor, a, t, 0.25);
        // Longer in front and behind, a point at the chest, a ragged fringe.
        const point = 0.09 * Math.exp(-((Math.sin(a / 2) / 0.28) ** 2)) * smooth(t);
        const fringe = row === SHAWL_ROWS - 1 && col % 2 === 0 ? 0.022 : 0;
        return around(a, radius * (1 + 0.025 * t * Math.cos(a * 8)), y - point - fringe);
      },
      weights: (_row, _col, at) => trunk(tailor, Math.max(at.y, tailor.y.spine_02 + 0.06)),
      shade: (row, col) =>
        (row === SHAWL_ROWS - 1 ? 0.7 : row === SHAWL_ROWS - 2 ? 0.86 : 1) *
        (0.93 + 0.09 * Math.cos(angle(col) * 8)),
    },
    hex,
    'shawl',
  );
}

const CLOAK_ROWS = 14;
const CLOAK_COLS = 25;

function cloak(tailor: Tailor, hex: string, overSkirt: boolean): SkinnedMesh {
  const { neck } = tailor.y;
  const hem = 0.2;
  const shoulderRows = 4;
  const row01 = (row: number) => row / (CLOAK_ROWS - 1);
  /** Half opening angle: closed at the neck, behind the arms below the shoulders. */
  const half = (row: number) => {
    if (row < shoulderRows) return mix(2.85, 2.0, smooth(row / (shoulderRows - 1)));
    return mix(1.72, 1.12, smooth((row - shoulderRows) / 2.5));
  };
  const back = (angle: number) => Math.PI + angle;
  return sew(
    tailor,
    {
      rows: CLOAK_ROWS,
      cols: CLOAK_COLS,
      closed: false,
      point(row, col) {
        const u = (col / (CLOAK_COLS - 1) - 0.5) * 2;
        const a = back(u * half(row));
        if (row < shoulderRows) {
          const t = (row / (shoulderRows - 1)) * 0.46;
          const { radius, y } = overShoulders(tailor, a, t, 0.25);
          return around(a, radius + 0.012, y + 0.012);
        }
        const t = (row - shoulderRows + 1) / (CLOAK_ROWS - shoulderRows);
        const from = neck - 0.09;
        const y = mix(from, hem, t) + 0.03 * Math.abs(u) ** 3;
        let reach = Math.max(
          tailor.outline.at(Math.max(y, tailor.y.pelvis - 0.03), a) + 0.03,
          mix(0.19, 0.31, smooth(t)),
        );
        if (overSkirt && y < tailor.y.spine_01) {
          reach = Math.max(reach, overSkirtAt(tailor, a, y) + 0.025);
        }
        const fold = 0.02 * smooth(t * 1.6) * Math.cos(u * 14);
        return around(a, reach + fold, y);
      },
      weights: (_row, _col, at) =>
        // The fall of the cloak follows the shoulders more than the hips.
        at.y > tailor.y.spine_02
          ? [['spine_03', 1]]
          : [
              ['spine_03', 0.45],
              ['pelvis', 0.55],
            ],
      shade: (row, col) => {
        const u = (col / (CLOAK_COLS - 1) - 0.5) * 2;
        const edge = col === 0 || col === CLOAK_COLS - 1 || row === CLOAK_ROWS - 1;
        const fold = row < shoulderRows ? 1 : 0.88 + 0.14 * (0.5 + 0.5 * Math.cos(u * 14));
        return fold * mix(1.04, 0.86, row01(row)) * (edge ? 0.74 : 1);
      },
    },
    hex,
    'cloak',
  );
}

function bun(tailor: Tailor, hex: string): SkinnedMesh {
  const geometry = new IcosahedronGeometry(0.058, 1);
  geometry.scale(1.08, 0.92, 0.9).translate(0, tailor.y.head + 0.165, -0.135);
  const { count } = geometry.getAttribute('position');
  const head = tailor.boneIndex.get('Head') ?? 0;
  const base = new Color(hex);
  geometry.setAttribute(
    'color',
    new Float32BufferAttribute(
      Array.from({ length: count }, (_, i) => 0.62 + 0.16 * ((i * 7) % 3)).flatMap((k) => [
        base.r * k,
        base.g * k,
        base.b * k,
      ]),
      3,
    ),
  );
  geometry.setAttribute(
    'skinIndex',
    new Uint16BufferAttribute(Array.from({ length: count }, () => [head, 0, 0, 0]).flat(), 4),
  );
  geometry.setAttribute(
    'skinWeight',
    new Float32BufferAttribute(Array.from({ length: count }, () => [1, 0, 0, 0]).flat(), 4),
  );
  return bind(tailor, geometry, 'bun');
}

const SCARF_ROWS = 7;
const SCARF_COLS = 20;

/** Head scarf tied at the nape: covers the hair from the brow to the neck. */
function scarf(tailor: Tailor, hex: string): SkinnedMesh {
  const middle = new Vector3(0, tailor.y.head + 0.115, -0.018);
  const angle = (col: number) => (col / SCARF_COLS) * TAU;
  return sew(
    tailor,
    {
      rows: SCARF_ROWS,
      cols: SCARF_COLS,
      closed: true,
      point(row, col) {
        const a = angle(col);
        // The brim runs from above the brow down behind the ears to the nape.
        const front = 0.5 + 0.5 * Math.cos(a);
        const reach = mix(1.95, 1.22, front ** 0.8);
        const tilt = (row / (SCARF_ROWS - 1)) * reach;
        const pucker = row === SCARF_ROWS - 1 ? 0.97 : 1;
        return new Vector3(
          Math.sin(a) * Math.sin(tilt) * 0.104 * pucker,
          Math.cos(tilt) * 0.128,
          Math.cos(a) * Math.sin(tilt) * (Math.cos(a) > 0 ? 0.118 : 0.132) * pucker,
        ).add(middle);
      },
      weights: () => [['Head', 1]],
      shade: (row, col) =>
        (row === SCARF_ROWS - 1 ? 0.72 : 1) * (0.93 + 0.08 * Math.cos(angle(col) * 5 + row)),
    },
    hex,
    'scarf',
  );
}

/** Measures an assembled character in its rest pose (before the first mixer step). */
function tailorOf(object: Group): Tailor | null {
  object.updateMatrixWorld(true);
  const toObject = new Matrix4().copy(object.matrixWorld).invert();
  const bones: Bone[] = [];
  const inverses: Matrix4[] = [];
  const boneIndex = new Map<string, number>();
  const heights = new Map<string, Vector3>();
  let outfit: SkinnedMesh | null = null;
  object.traverse((node) => {
    if ((node as Bone).isBone && !boneIndex.has(node.name)) {
      const matrix = new Matrix4().multiplyMatrices(toObject, node.matrixWorld);
      boneIndex.set(node.name, bones.length);
      bones.push(node as Bone);
      inverses.push(matrix.clone().invert());
      heights.set(node.name, new Vector3().setFromMatrixPosition(matrix));
    }
    if (!(node instanceof SkinnedMesh) || node.userData.role !== 'outfit') return;
    const mesh = node as SkinnedMesh;
    const size = (m: SkinnedMesh) => m.geometry.getAttribute('position').count;
    if (!outfit || size(mesh) > size(outfit)) outfit = mesh;
  });
  if (!outfit) return null;
  const worn = outfit as SkinnedMesh;
  const points: [number, number, number][] = [];
  const vertexHeights = new Float32Array(worn.geometry.getAttribute('position').count).fill(NaN);
  const point = new Vector3();
  const joints = worn.geometry.getAttribute('skinIndex');
  const weights = worn.geometry.getAttribute('skinWeight');
  worn.skeleton.update();
  for (let i = 0; i < joints.count; i += 1) {
    let best = 0;
    for (let k = 1; k < 4; k += 1) {
      if (weights.getComponent(i, k) > weights.getComponent(i, best)) best = k;
    }
    if (ARM.test(worn.skeleton.bones[joints.getComponent(i, best)]?.name ?? '')) continue;
    worn.getVertexPosition(i, point).applyMatrix4(worn.matrixWorld).applyMatrix4(toObject);
    points.push([point.x, point.y, point.z]);
    vertexHeights[i] = point.y;
  }
  const heightOf = (bone: string, fallback: number) => heights.get(bone)?.y ?? fallback;
  return {
    outline: new BodyOutline(points),
    outfit: worn,
    heights: vertexHeights,
    bones,
    inverses,
    boneIndex,
    y: {
      pelvis: heightOf('pelvis', 0.94),
      spine_01: heightOf('spine_01', 1.06),
      spine_02: heightOf('spine_02', 1.17),
      spine_03: heightOf('spine_03', 1.3),
      neck: heightOf('neck_01', 1.5),
      head: heightOf('Head', 1.57),
    },
    shoulder: Math.abs(heights.get('upperarm_l')?.x ?? 0.17) + 0.065,
  };
}

export interface Tailored {
  /** The pieces on the bones of the character, not added to it. */
  readonly pieces: readonly SkinnedMesh[];
  /** Outfit vertices a long skirt covers: tunic tails and belts would poke through the cloth. */
  readonly covered: (mesh: SkinnedMesh, vertex: number) => boolean;
}

/**
 * The pieces of a person as skinned meshes. Call it on the freshly assembled character
 * (`assembleCharacter`), still in the rest pose.
 */
export function buildGarments(object: Group, wear: readonly Garment[]): Tailored {
  const nothing: Tailored = { pieces: [], covered: () => false };
  if (wear.length === 0) return nothing;
  const tailor = tailorOf(object);
  if (!tailor) return nothing;
  const overSkirt = wear.some(({ piece }) => piece === 'skirt');
  const from = SKIRT_HEM_M + 0.06;
  const to = tailor.y.spine_01 - 0.03;
  return {
    pieces: wear.map(({ piece, color }) => {
      switch (piece) {
        case 'skirt':
          return skirt(tailor, color);
        case 'apron':
          return apron(tailor, color, overSkirt);
        case 'shawl':
          return shawl(tailor, color);
        case 'cloak':
          return cloak(tailor, color, overSkirt);
        case 'bun':
          return bun(tailor, color);
        case 'scarf':
          return scarf(tailor, color);
      }
    }),
    covered(mesh, vertex) {
      if (!overSkirt || mesh !== tailor.outfit) return false;
      const height = tailor.heights[vertex] ?? Number.NaN;
      return height > from && height < to;
    },
  };
}
