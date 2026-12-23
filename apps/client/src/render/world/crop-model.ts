/**
 * M6.3 fields (docs/milestones/M6.3.md §3.1, ground type `field`): colours of the crops for the terrain
 * and the standing rows (`crop-rows.ts`), and the procedural tuft of ripe grain the ground cover draws
 * on `field` layers. The strip layout (wheat, cabbage, ploughed land, stubble) is `cropAt` of
 * `@ronnage/shared`: the generator puts the hay stacks on the same stubble. Presentation only; pure.
 */
import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  MeshLambertMaterial,
  DoubleSide,
} from 'three';
import { CROP_BALK_M, cropAt, type CropKind } from '@ronnage/shared';
import { hash01 } from './ground-palette';

/** Distance of the drilled rows of grain (m). */
export const CROP_ROW_M = 0.62;
/** Flat colour of every crop (sRGB): `low`, the far terrain and the tint of the textured tiles. */
export const CROP_COLORS: Readonly<Record<CropKind, number>> = {
  wheat: 0xd2a63e,
  cabbage: 0x5c7c3c,
  plough: 0x6b4a31,
  stubble: 0xbfae7c,
};

/** Whether grain stands at a world point: a furlong of wheat, off its balks. */
export function cropStands(x: number, z: number): boolean {
  const { kind, inset } = cropAt(x, z);
  return kind === 'wheat' && inset > CROP_BALK_M;
}

/** Stalks of one tuft, its radius and height (m). */
const STALKS = 7;
const TUFT_RADIUS_M = 0.34;
const STALK_M = 0.78;
const EAR_M = 0.2;

/**
 * One tuft of ripe grain: leaning stalks with a nodding ear each (4 triangles per stalk), vertex
 * colours from straw at the foot to gold at the ear. Pure.
 */
export function cropGeometry(): BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const foot = new Color(0x8d7a3c);
  const straw = new Color(0xcdb263);
  const ear = new Color(0xe9cf86);
  const put = (x: number, y: number, z: number, color: Color) => {
    positions.push(x, y, z);
    // Up-facing normals: the tufts take the light of the field, not of their own thin faces.
    normals.push(0, 1, 0);
    colors.push(color.r, color.g, color.b);
  };
  for (let i = 0; i < STALKS; i++) {
    const angle = (i / STALKS) * Math.PI * 2 + hash01(i, 1, 81) * 0.8;
    const r = TUFT_RADIUS_M * (0.35 + 0.65 * hash01(i, 2, 81));
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    const lean = 0.1 + 0.12 * hash01(i, 3, 81);
    const height = STALK_M * (0.86 + 0.28 * hash01(i, 4, 81));
    const tx = x + Math.cos(angle) * lean;
    const tz = z + Math.sin(angle) * lean;
    // Blade across a direction of its own, so a tuft never vanishes edge-on.
    const face = hash01(i, 5, 81) * Math.PI;
    const sx = Math.cos(face);
    const sz = Math.sin(face);
    const w = 0.026;
    put(x - sx * w, 0, z - sz * w, foot);
    put(x + sx * w, 0, z + sz * w, foot);
    put(tx, height, tz, straw);
    // A second, shorter leaf.
    put(x + sz * w, 0, z - sx * w, foot);
    put(x - sz * w, 0, z + sx * w, foot);
    put(x - Math.cos(angle) * lean, height * 0.62, z - Math.sin(angle) * lean, straw);
    // The ear: a diamond nodding outwards.
    const nod = 0.07;
    const ex = tx + Math.cos(angle) * nod;
    const ez = tz + Math.sin(angle) * nod;
    const b = 0.042;
    const my = height + EAR_M * 0.35;
    put(tx, height - 0.03, tz, straw);
    put(tx + sx * b, my, tz + sz * b, ear);
    put(tx - sx * b, my, tz - sz * b, ear);
    put(tx + sx * b, my, tz + sz * b, ear);
    put(ex, height + EAR_M, ez, ear);
    put(tx - sx * b, my, tz - sz * b, ear);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return geometry;
}

export function cropMaterial(): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide });
  material.name = 'cover:crop';
  return material;
}
