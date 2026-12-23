/**
 * M6: goods no pack has: bottles one can see from the game camera, an open chronicle, scrolls, ingots, a
 * painted shield, folded leather. Few triangles, vertex colours, no texture, so they merge into the
 * workplace of a person (`npc-kits.ts`) and stand on the market stalls beside a smith.
 *
 * A piece names them `shape:<name>`; the origin is the middle of the foot, one unit = 1 m.
 */
import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  LatheGeometry,
  Matrix4,
  MeshLambertMaterial,
  Vector2,
  type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TemplatePart } from './world/model-instances';

const PREFIX = 'shape:';

/** Colours a part of a shape; `glow` > 1 = a little light of its own in the dark. */
function paint(geometry: BufferGeometry, color: string, glow = 1): BufferGeometry {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  const { r, g, b } = new Color(color).multiplyScalar(glow);
  const count = flat.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) colors.set([r, g, b], i * 3);
  flat.setAttribute('color', new Float32BufferAttribute(colors, 3));
  flat.deleteAttribute('uv');
  return flat;
}

const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0, turnZ = 0) =>
  new BoxGeometry(w, h, d).rotateZ(turnZ).translate(x, y + h / 2, z);

function bottle(color: string, round: boolean): BufferGeometry {
  const outline = round
    ? [0, 0, 0.09, 0, 0.16, 0.07, 0.165, 0.14, 0.12, 0.22, 0.05, 0.27, 0.05, 0.36, 0.065, 0.37]
    : [0, 0, 0.11, 0, 0.12, 0.03, 0.12, 0.24, 0.05, 0.32, 0.05, 0.42, 0.065, 0.43];
  const points: Vector2[] = [];
  for (let i = 0; i < outline.length; i += 2) {
    points.push(new Vector2(outline[i], outline[i + 1]));
  }
  const top = points.at(-1)!.y;
  return mergeGeometries([
    paint(new LatheGeometry(points, 9), color, 1.25),
    paint(new CylinderGeometry(0.045, 0.04, 0.07, 6).translate(0, top + 0.03, 0), '#b98d56'),
  ]);
}

const scroll = (length: number, z: number, y: number) => [
  paint(
    new CylinderGeometry(0.055, 0.055, length, 8).rotateZ(Math.PI / 2).translate(0, y + 0.055, z),
    '#e9dcb4',
  ),
  paint(
    new CylinderGeometry(0.06, 0.06, 0.05, 8).rotateZ(Math.PI / 2).translate(0, y + 0.055, z),
    '#a3342a',
  ),
];

const ingot = (x: number, y: number, z: number, color: string, turn = 0) =>
  paint(
    new CylinderGeometry(0.1, 0.14, 0.09, 4)
      .rotateY(Math.PI / 4)
      .scale(1.9, 1, 0.75)
      .rotateY(turn)
      .translate(x, y + 0.045, z),
    color,
  );

const SHAPES: Readonly<Record<string, () => BufferGeometry>> = {
  bottle_red: () => bottle('#b81f22', true),
  bottle_blue: () => bottle('#2558b8', false),
  bottle_green: () => bottle('#3a8a35', true),
  bottle_amber: () => bottle('#d08522', false),
  // The chronicle lies open: two leaning halves of pages on a dark red cover.
  book_open: () =>
    mergeGeometries([
      paint(box(0.78, 0.03, 0.56), '#6b2320'),
      paint(box(0.35, 0.05, 0.5, -0.18, 0.04, 0, 0.12), '#f0e6c8'),
      paint(box(0.35, 0.05, 0.5, 0.18, 0.04, 0, -0.12), '#f0e6c8'),
      paint(box(0.05, 0.012, 0.6, 0.02, 0.1, 0.02), '#a3342a'),
    ]),
  scrolls: () =>
    mergeGeometries([...scroll(0.5, -0.06, 0), ...scroll(0.46, 0.06, 0), ...scroll(0.48, 0, 0.1)]),
  ingots: () =>
    mergeGeometries([
      ingot(-0.02, 0, -0.17, '#9fb0bd'),
      ingot(0.02, 0, 0.03, '#b3c2cc'),
      ingot(0, 0, 0.23, '#8fa1af'),
      ingot(-0.03, 0.09, -0.06, '#c98a4b', 0.12),
      ingot(0.03, 0.09, 0.14, '#b3c2cc', -0.1),
      ingot(0, 0.18, 0.04, '#d49a58', 0.25),
    ]),
  // Leans back: a blue field with a bronze rim and boss, the colours of the armourers' cloth.
  shield: () =>
    mergeGeometries([
      paint(new CylinderGeometry(0.4, 0.4, 0.05, 18), '#c08a3c'),
      paint(new CylinderGeometry(0.34, 0.34, 0.07, 18), '#2f62a8'),
      paint(box(0.68, 0.075, 0.15, 0, -0.0375), '#d9cfb4'),
      paint(new CylinderGeometry(0.06, 0.1, 0.14, 10), '#d9a64e'),
    ])
      .rotateX(Math.PI / 2 - 0.3)
      .translate(0, 0.4, 0),
  leather: () =>
    mergeGeometries([
      paint(box(0.62, 0.09, 0.44), '#8a4f28'),
      paint(box(0.58, 0.08, 0.42, 0.02, 0.09, 0.01), '#41668f'),
      paint(box(0.6, 0.09, 0.4, -0.02, 0.17), '#a9713c'),
    ]),
};

export const isShape = (asset: string): boolean => asset.startsWith(PREFIX);

let material: MeshLambertMaterial | null = null;
const built = new Map<string, readonly TemplatePart[]>();

/** A shape as the parts of a model; empty for an unknown name. Shared: never disposed by a user. */
export function shapeParts(asset: string): readonly TemplatePart[] {
  const known = built.get(asset);
  if (known) return known;
  const make = SHAPES[asset.slice(PREFIX.length)];
  if (!isShape(asset) || !make) return [];
  material ??= new MeshLambertMaterial({ name: 'npc_goods', vertexColors: true });
  const parts = [{ geometry: make(), material, matrix: new Matrix4() }];
  built.set(asset, parts);
  return parts;
}
