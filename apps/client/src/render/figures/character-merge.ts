/**
 * M6 (docs/milestones/M6.md §11): one person of the world in at most two skinned draw calls. The
 * assembled character (`assembleCharacter`) is nine meshes with nine skeletons: head, eyes, brows,
 * arms, hair, beard, outfit, hood. A person never changes the look, so everything that belongs to
 * the body is merged once:
 *
 * - the outfit keeps its shared texture (the hood of the same outfit joins it);
 * - all the rest goes into one texture atlas drawn on a canvas, its tints baked into vertex colours.
 *
 * Every vertex keeps the inverse bind matrix of the part it comes from: the merged skeleton holds
 * one entry per used pair of joint and part (parts bind up to 0.35 apart, docs/assets.md), so a bone
 * may be listed more than once. Gear stays a child of its bone. Players are not merged: their look
 * and gear change while they are on screen.
 */
import {
  type Bone,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  type Group,
  type InterleavedBufferAttribute,
  type BufferAttribute,
  Matrix4,
  MeshLambertMaterial,
  Skeleton,
  SkinnedMesh,
  SRGBColorSpace,
  type Texture,
  Uint16BufferAttribute,
  Vector3,
} from 'three';
import { OUTFIT_TINT_ATTRIBUTE } from './outfit-tint';

type Attribute = BufferAttribute | InterleavedBufferAttribute;

/** Untextured parts sample the middle of a small white cell. */
const WHITE_CELL_PX = 8;

/** A cell of the atlas: `tiles` copies of one texture side by side from `(u0, v0)`. */
export interface AtlasCell {
  readonly width: number;
  readonly height: number;
}
export interface PlacedCell extends AtlasCell {
  readonly x: number;
  readonly y: number;
}

/** Shelf packing, tallest first, into the narrowest useful width. Pure, tested. */
export function packCells(cells: readonly AtlasCell[]): {
  width: number;
  height: number;
  placed: PlacedCell[];
} {
  const widest = cells.reduce((max, cell) => Math.max(max, cell.width), 1);
  const area = cells.reduce((sum, cell) => sum + cell.width * cell.height, 0);
  let width = 1;
  while (width < widest || width * width < area) width *= 2;
  const order = cells
    .map((cell, index) => ({ cell, index }))
    .sort((a, b) => b.cell.height - a.cell.height || b.cell.width - a.cell.width);
  const placed: PlacedCell[] = [];
  let x = 0;
  let y = 0;
  let shelf = 0;
  for (const { cell, index } of order) {
    if (x + cell.width > width) {
      x = 0;
      y += shelf;
      shelf = 0;
    }
    placed[index] = { ...cell, x, y };
    x += cell.width;
    shelf = Math.max(shelf, cell.height);
  }
  return { width, height: y + shelf, placed };
}

interface Part {
  readonly mesh: SkinnedMesh;
  readonly material: MeshLambertMaterial;
  readonly map: Texture | null;
}

type DrawTarget = HTMLCanvasElement | null;

export interface MergeOptions {
  /**
   * Colour of a cloth vertex (mask 1) by the bone that moves it most, in place of the colour of the
   * outfit's material; null = that one.
   */
  readonly cloth?: (bone: string) => Color | null;
  /** Leaves out triangles whose three corners are all hidden under a garment. */
  readonly hidden?: (mesh: SkinnedMesh, vertex: number) => boolean;
  /** Default: a DOM canvas; null = no canvas (tests): untextured cells, UVs kept inside them. */
  readonly canvas?: (width: number, height: number) => DrawTarget;
}

function domCanvas(width: number, height: number): DrawTarget {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function imageSize(map: Texture | null): { width: number; height: number } | null {
  const image = map?.image as { width?: number; height?: number } | undefined;
  return image && (image.width ?? 0) > 0 && (image.height ?? 0) > 0
    ? { width: image.width as number, height: image.height as number }
    : null;
}

interface Atlas {
  readonly texture: Texture | null;
  /** Atlas UV of a part's UV. */
  uv(part: Part, u: number, v: number): [number, number];
}

function buildAtlas(parts: readonly Part[], options: MergeOptions): Atlas {
  // One cell per texture: whole tiles that cover every UV used (the eyes run past 1).
  const spans = new Map<Texture, { u0: number; u1: number; v0: number; v1: number }>();
  for (const part of parts) {
    if (!part.map || !imageSize(part.map)) continue;
    const uv = part.mesh.geometry.getAttribute('uv') as Attribute | undefined;
    if (!uv) continue;
    const span = spans.get(part.map) ?? { u0: 0, u1: 1, v0: 0, v1: 1 };
    for (let i = 0; i < uv.count; i += 1) {
      span.u0 = Math.min(span.u0, Math.floor(uv.getX(i) + 1e-4));
      span.u1 = Math.max(span.u1, Math.ceil(uv.getX(i) - 1e-4));
      span.v0 = Math.min(span.v0, Math.floor(uv.getY(i) + 1e-4));
      span.v1 = Math.max(span.v1, Math.ceil(uv.getY(i) - 1e-4));
    }
    spans.set(part.map, span);
  }
  const maps = [...spans.keys()];
  const cells: AtlasCell[] = maps.map((map) => {
    const size = imageSize(map) as { width: number; height: number };
    const span = spans.get(map)!;
    return {
      width: size.width * (span.u1 - span.u0),
      height: size.height * (span.v1 - span.v0),
    };
  });
  cells.push({ width: WHITE_CELL_PX, height: WHITE_CELL_PX });
  const { width, height, placed } = packCells(cells);
  const white = placed.at(-1)!;
  const canvas = (options.canvas ?? domCanvas)(width, height);
  const context = canvas?.getContext('2d') ?? null;
  let texture: Texture | null = null;
  if (canvas && context) {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    maps.forEach((map, index) => {
      const size = imageSize(map)!;
      const cell = placed[index]!;
      for (let x = 0; x < cell.width; x += size.width) {
        for (let y = 0; y < cell.height; y += size.height) {
          context.drawImage(map.image as CanvasImageSource, cell.x + x, cell.y + y);
        }
      }
    });
    texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.flipY = false; // glTF UVs, like the textures of the parts
  }
  return {
    texture,
    uv(part, u, v) {
      const index = part.map ? maps.indexOf(part.map) : -1;
      const cell = placed[index];
      if (!cell || !part.map) {
        return [(white.x + white.width / 2) / width, (white.y + white.height / 2) / height];
      }
      const size = imageSize(part.map)!;
      const span = spans.get(part.map)!;
      return [
        (cell.x + (u - span.u0) * size.width) / width,
        (cell.y + (v - span.v0) * size.height) / height,
      ];
    },
  };
}

function mergeParts(
  name: string,
  parts: readonly Part[],
  material: MeshLambertMaterial,
  uvOf: (part: Part, u: number, v: number) => [number, number],
  options: MergeOptions,
): SkinnedMesh {
  const total = parts.reduce(
    (sum, part) => sum + part.mesh.geometry.getAttribute('position').count,
    0,
  );
  const position = new Float32Array(total * 3);
  const normal = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  const color = new Float32Array(total * 3);
  const mask = new Float32Array(total);
  const skinIndex = new Uint16Array(total * 4);
  const skinWeight = new Float32Array(total * 4);
  const index: number[] = [];
  const bones: Bone[] = [];
  const inverses: Matrix4[] = [];
  const point = new Vector3();
  const tone = new Color();
  const vertexTone = new Color();
  let offset = 0;

  for (const part of parts) {
    const { geometry, skeleton, bindMatrix } = part.mesh;
    const positions = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal') as Attribute | undefined;
    const uvs = geometry.getAttribute('uv') as Attribute | undefined;
    const colors = geometry.getAttribute('color') as BufferAttribute | undefined;
    const masks = geometry.getAttribute(OUTFIT_TINT_ATTRIBUTE) as Attribute | undefined;
    const joints = geometry.getAttribute('skinIndex');
    const weights = geometry.getAttribute('skinWeight');
    const covered = new Uint8Array(positions.count);
    const entryOf = new Map<number, number>();
    const entry = (joint: number): number => {
      let known = entryOf.get(joint);
      if (known === undefined) {
        known = bones.length;
        bones.push(skeleton.bones[joint] as Bone);
        inverses.push((skeleton.boneInverses[joint] as Matrix4).clone());
        entryOf.set(joint, known);
      }
      return known;
    };
    for (let i = 0; i < positions.count; i += 1) {
      const at = offset + i;
      point
        .fromBufferAttribute(positions, i)
        .applyMatrix4(bindMatrix)
        .toArray(position, at * 3);
      if (normals) {
        point.fromBufferAttribute(normals, i).transformDirection(bindMatrix);
        point.toArray(normal, at * 3);
      } else normal[at * 3 + 1] = 1;
      const [u, v] = uvOf(part, uvs?.getX(i) ?? 0, uvs?.getY(i) ?? 0);
      uv[at * 2] = u;
      uv[at * 2 + 1] = v;
      mask[at] = masks?.getX(i) ?? 0;
      let strongest = 0;
      let bone = '';
      for (let k = 0; k < 4; k += 1) {
        const weight = weights.getComponent(i, k);
        if (!(weight > 0)) continue;
        if (weight > strongest) {
          strongest = weight;
          bone = skeleton.bones[joints.getComponent(i, k)]?.name ?? '';
        }
        skinIndex[at * 4 + k] = entry(joints.getComponent(i, k));
        skinWeight[at * 4 + k] = weight;
      }
      const painted = (masks?.getX(i) ?? 0) > 0 ? (options.cloth?.(bone) ?? null) : null;
      tone.copy(painted ?? part.material.color);
      if (colors) tone.multiply(vertexTone.fromBufferAttribute(colors, i));
      tone.toArray(color, at * 3);
      covered[i] = options.hidden?.(part.mesh, i) === true ? 1 : 0;
    }
    const corners = geometry.index?.count ?? positions.count;
    for (let i = 0; i + 2 < corners; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => geometry.index?.getX(i + k) ?? i + k) as [
        number,
        number,
        number,
      ];
      if (covered[a] && covered[b] && covered[c]) continue;
      index.push(offset + a, offset + b, offset + c);
    }
    offset += positions.count;
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new Float32BufferAttribute(color, 3));
  geometry.setAttribute(OUTFIT_TINT_ATTRIBUTE, new Float32BufferAttribute(mask, 1));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(skinWeight, 4));
  geometry.setIndex(index);
  const mesh = new SkinnedMesh(geometry, material);
  mesh.name = name;
  mesh.bind(new Skeleton(bones, inverses), new Matrix4());
  return mesh;
}

export interface MergedCharacter {
  readonly meshes: readonly SkinnedMesh[];
  readonly materials: readonly MeshLambertMaterial[];
  /** Frees the merged geometries, materials and the atlas (the shared outfit texture stays). */
  dispose(): void;
}

/**
 * Replaces the skinned meshes under `object` (tints already set on their materials) by at most two
 * merged ones.
 */
export function mergeCharacter(object: Group, options: MergeOptions = {}): MergedCharacter {
  const parts: Part[] = [];
  object.traverse((node) => {
    if (!(node instanceof SkinnedMesh)) return;
    const mesh = node as SkinnedMesh;
    const material = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as
      MeshLambertMaterial | undefined;
    if (!material) return;
    parts.push({ mesh, material, map: material.map ?? null });
  });
  // The outfit with the most vertices keeps its texture; a hood of the same material joins it.
  const outfits = parts.filter((part) => part.mesh.userData.role === 'outfit' && part.map);
  const vertices = (part: Part) => part.mesh.geometry.getAttribute('position').count;
  const main = outfits.reduce<Part | null>(
    (best, part) => (best === null || vertices(part) > vertices(best) ? part : best),
    null,
  );
  const worn = main ? outfits.filter((part) => part.material.name === main.material.name) : [];
  const rest = parts.filter((part) => !worn.includes(part));

  const meshes: SkinnedMesh[] = [];
  const materials: MeshLambertMaterial[] = [];
  const textures: Texture[] = [];
  const build = (
    name: string,
    group: readonly Part[],
    map: Texture | null,
    uvOf: (part: Part, u: number, v: number) => [number, number],
  ) => {
    const material = new MeshLambertMaterial({ name, map, vertexColors: true, side: DoubleSide });
    const mesh = mergeParts(name, group, material, uvOf, options);
    meshes.push(mesh);
    materials.push(material);
  };
  if (main && worn.length > 0) build('person_outfit', worn, main.map, (_part, u, v) => [u, v]);
  if (rest.length > 0) {
    const atlas = buildAtlas(rest, options);
    if (atlas.texture) textures.push(atlas.texture);
    build('person_body', rest, atlas.texture, (part, u, v) => atlas.uv(part, u, v));
  }
  for (const part of parts) part.mesh.removeFromParent();
  for (const mesh of meshes) object.add(mesh);

  return {
    meshes,
    materials,
    dispose() {
      for (const mesh of meshes) {
        mesh.geometry.dispose();
        mesh.skeleton.dispose();
      }
      for (const material of materials) material.dispose();
      for (const texture of textures) texture.dispose();
    },
  };
}
