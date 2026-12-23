/**
 * M6: a small iron lantern with a burning glass (no pack ships one without a wall bracket). People with
 * the idle `lantern` carry it, everybody else has one on a post at chest height; at night it is what makes their
 * faces visible (`registerNightLight` in render/npcs.ts).
 */
import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshLambertMaterial,
  type BufferGeometry,
  type Material,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Height of the ring (origin) of a lantern on a post above the ground (m). */
export const LANTERN_POST_M = 1.55;
/** From the ring to the post (m). */
const ARM_M = 0.17;
/** Warm light of the flame. */
export const LANTERN_LIGHT = 0xffa54f;

let parts: { frame: BufferGeometry; post: BufferGeometry; glass: BufferGeometry } | null = null;

function geometry(): NonNullable<typeof parts> {
  if (parts) return parts;
  const at = (piece: BufferGeometry, x: number, y: number, z: number) => piece.translate(x, y, z);
  const posts = [-1, 1].flatMap((x) =>
    [-1, 1].map((z) => at(new BoxGeometry(0.014, 0.17, 0.014), x * 0.052, -0.2, z * 0.052)),
  );
  const frame = mergeGeometries([
    ...posts,
    at(new BoxGeometry(0.135, 0.018, 0.135), 0, -0.29, 0),
    at(new BoxGeometry(0.135, 0.014, 0.135), 0, -0.115, 0),
    at(new CylinderGeometry(0.012, 0.085, 0.055, 4, 1).rotateY(Math.PI / 4), 0, -0.08, 0),
    at(new CylinderGeometry(0.005, 0.005, 0.06, 5), 0, -0.03, 0),
  ]);
  // The same frame with its post: one draw call. The foot reaches into sloping ground.
  const post = mergeGeometries([
    frame,
    at(new CylinderGeometry(0.02, 0.026, LANTERN_POST_M + 0.2, 6), -ARM_M, -LANTERN_POST_M / 2, 0),
    at(new BoxGeometry(ARM_M + 0.06, 0.022, 0.022), -ARM_M / 2, 0.01, 0),
  ]);
  parts = { frame, post, glass: at(new BoxGeometry(0.088, 0.15, 0.088), 0, -0.2, 0) };
  return parts;
}

/** Hangs from its origin. The caller owns the materials; the geometry is shared. */
export function buildLantern(onPost = false): { object: Group; materials: Material[] } {
  const { frame, post, glass } = geometry();
  const iron = new MeshLambertMaterial({ name: 'lantern_iron', color: '#3a3733' });
  const light = new MeshLambertMaterial({
    name: 'lantern_glass',
    color: '#ffcf7a',
    emissive: '#ffb84a',
    emissiveIntensity: 1.6,
  });
  const object = new Group();
  object.name = 'person-lantern';
  object.add(new Mesh(onPost ? post : frame, iron), new Mesh(glass, light));
  return { object, materials: [iron, light] };
}
