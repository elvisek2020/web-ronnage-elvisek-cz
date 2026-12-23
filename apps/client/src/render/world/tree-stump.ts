/**
 * M6.3 (docs/modules/client-render-world.md, „Průhled k postavě“): the wood in a cut stem. A shipped tree is a
 * hollow shell of bark; when it gives way to the character the shader cuts its stem at `STUMP_M`
 * (`see-through.ts`) and one would look into a paper tube. Every bark mesh therefore carries a flat lid across
 * the stem at that height: nobody sees it in the whole tree, on the stump it is the disc with the rings. Pure.
 */
import { BufferGeometry, Float32BufferAttribute, Matrix4, Vector3 } from 'three';

/** Height of the cut above the lowest root of a tree of scale 1 (m); trees stand 1.15 to 2.2 times that. */
export const STUMP_M = 0.45;
/** Points of the section closer than this are one (m). */
const WELD_M = 1e-3;

/** Outlines of the section of a mesh with the level plane at `y` of the drawn space (closed loops). */
export function sectionLoops(geometry: BufferGeometry, drawn: Matrix4, y: number): Vector3[][] {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const corner = (i: number) =>
    new Vector3().fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(drawn);
  const points: Vector3[] = [];
  const keys = new Map<string, number>();
  const weld = (p: Vector3): number => {
    const key = `${Math.round(p.x / WELD_M)},${Math.round(p.z / WELD_M)}`;
    let at = keys.get(key);
    if (at === undefined) {
      at = points.push(p) - 1;
      keys.set(key, at);
    }
    return at;
  };
  const next = new Map<number, number[]>();
  const link = (a: number, b: number) => {
    const list = next.get(a);
    if (list) list.push(b);
    else next.set(a, [b]);
  };
  for (let i = 0; i < count; i += 3) {
    const tri = [corner(i), corner(i + 1), corner(i + 2)] as const;
    const cut: number[] = [];
    for (let k = 0; k < 3; k++) {
      const [a, b] = [tri[k] as Vector3, tri[(k + 1) % 3] as Vector3];
      if (a.y < y === b.y < y) continue;
      cut.push(weld(a.clone().lerp(b, (y - a.y) / (b.y - a.y))));
    }
    const [a, b] = cut;
    if (a === undefined || b === undefined || a === b) continue;
    link(a, b);
    link(b, a);
  }
  const loops: Vector3[][] = [];
  const seen = new Set<number>();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const loop: number[] = [];
    let at: number | undefined = start;
    while (at !== undefined) {
      seen.add(at);
      loop.push(at);
      at = next.get(at)?.find((n) => !seen.has(n));
    }
    if (loop.length >= 3) loops.push(loop.map((i) => points[i] as Vector3));
  }
  return loops;
}

/**
 * `geometry` with lids across its stem at `y` of the space `drawn` maps to; the same geometry when the plane
 * misses it. The source stays as it is (the asset registry owns it).
 */
export function withStumpLid(geometry: BufferGeometry, drawn: Matrix4, y: number): BufferGeometry {
  const loops = sectionLoops(geometry, drawn, y);
  if (loops.length === 0) return geometry;
  const back = new Matrix4().copy(drawn).invert();
  const up = new Vector3(0, 1, 0).transformDirection(back);
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  const [positions, normals, uvs]: [number[], number[], number[]] = [[], [], []];
  for (let i = 0; i < position.count; i++) {
    positions.push(position.getX(i), position.getY(i), position.getZ(i));
    normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
    uvs.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
  }
  const index = geometry.getIndex();
  const indices = Array.from({ length: index ? index.count : position.count }, (_, i) =>
    index ? index.getX(i) : i,
  );
  // One texel of the bark for the whole lid: its alpha is drawn, its colour the shader replaces.
  const texel = [uvs[0] ?? 0, uvs[1] ?? 0] as const;
  const add = (p: Vector3): number => {
    p.applyMatrix4(back);
    positions.push(p.x, p.y, p.z);
    normals.push(up.x, up.y, up.z);
    uvs.push(...texel);
    return positions.length / 3 - 1;
  };
  for (const loop of loops) {
    const middle = new Vector3();
    for (const p of loop) middle.addScaledVector(p, 1 / loop.length);
    const area = loop.reduce((sum, a, i) => {
      const b = loop[(i + 1) % loop.length] as Vector3;
      return sum + (a.z - middle.z) * (b.x - middle.x) - (a.x - middle.x) * (b.z - middle.z);
    }, 0);
    // Counter-clockwise from above.
    const ring = (area >= 0 ? loop : [...loop].reverse()).map((p) => add(p.clone()));
    const centre = add(middle);
    ring.forEach((a, i) => indices.push(centre, a, ring[(i + 1) % ring.length] as number));
  }
  const out = new BufferGeometry();
  out.setAttribute('position', new Float32BufferAttribute(positions, 3));
  out.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  out.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  out.setIndex(indices);
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}
