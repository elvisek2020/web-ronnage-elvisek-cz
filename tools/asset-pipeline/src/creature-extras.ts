/**
 * Creature kitbash helpers of M4.3.1 (docs/milestones/M4.3.1.md §3.3.6–7, docs/assets.md):
 * - `dropTrianglesByJoints`: remove limbs by skin weights (the beetle's middle-back legs);
 * - `appendShell` / `appendCones`: extra skinned geometry in the bind pose (beetle shell, boar
 *   tusks and back spines), vertex colours, rigidly weighted to existing joints;
 * - `synthesizeWalk` / `synthesizeDeath`: deterministic keyframed clips on existing bones (the
 *   farm pig has only Idle and Jump). IK-target joints that are not children of the legs
 *   ("followers", e.g. the pig's feet under the root) are moved with their virtual parent by
 *   forward kinematics, so hooves stay on the legs.
 * Everything is pure maths on the document (three.js math classes only); equal input → equal
 * output.
 */
import type { Document, Node, Primitive, Skin } from '@gltf-transform/core';
import { compactPrimitive } from '@gltf-transform/functions';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { dominantJoints } from './skin-filter';

/** Drop every triangle with a vertex dominated by one of `joints`. Returns triangles removed. */
export function dropTrianglesByJoints(
  prim: Primitive,
  skin: Skin,
  joints: ReadonlySet<string>,
): number {
  const dominant = dominantJoints(prim, skin);
  const indices = prim.getIndices();
  if (!indices) throw new Error('dropTrianglesByJoints needs an indexed primitive');
  const kept: number[] = [];
  let removed = 0;
  for (let t = 0; t + 2 < indices.getCount(); t += 3) {
    const tri = [indices.getScalar(t), indices.getScalar(t + 1), indices.getScalar(t + 2)];
    if (tri.some((v) => joints.has(dominant[v] ?? ''))) {
      removed++;
      continue;
    }
    kept.push(...tri);
  }
  const IndexArray = dominant.length > 65535 ? Uint32Array : Uint16Array;
  indices.setArray(new IndexArray(kept));
  compactPrimitive(prim);
  return removed;
}

/** Geometry to append: positions/normals in mesh space, linear colours, one or two joints. */
export interface ExtraGeometry {
  readonly positions: number[];
  readonly normals: number[];
  readonly colors: number[];
  /** Per vertex: [joint index a, joint index b, weight of a]. */
  readonly skinning: number[];
  readonly indices: number[];
}

function emptyGeometry(): ExtraGeometry {
  return { positions: [], normals: [], colors: [], skinning: [], indices: [] };
}

/** Append extra geometry to a skinned primitive with POSITION/NORMAL/COLOR_0/JOINTS_0/WEIGHTS_0. */
export function appendGeometry(doc: Document, prim: Primitive, extra: ExtraGeometry): void {
  const count = extra.positions.length / 3;
  if (count === 0) return;
  const semantics = ['POSITION', 'NORMAL', 'COLOR_0', 'JOINTS_0', 'WEIGHTS_0'] as const;
  const old = prim.getAttribute('POSITION');
  if (!old) throw new Error('appendGeometry: no POSITION');
  const base = old.getCount();
  const el: number[] = [];
  for (const semantic of semantics) {
    const accessor = prim.getAttribute(semantic);
    if (!accessor) throw new Error(`appendGeometry: primitive lacks ${semantic}`);
    const size = accessor.getElementSize();
    const out =
      semantic === 'JOINTS_0'
        ? new Uint16Array((base + count) * size)
        : new Float32Array((base + count) * size);
    for (let i = 0; i < base; i++) {
      accessor.getElement(i, el);
      for (let k = 0; k < size; k++) out[i * size + k] = el[k] ?? 0;
    }
    for (let i = 0; i < count; i++) {
      const o = (base + i) * size;
      const s = extra.skinning.slice(i * 3, i * 3 + 3);
      const values =
        semantic === 'POSITION'
          ? extra.positions.slice(i * 3, i * 3 + 3)
          : semantic === 'NORMAL'
            ? extra.normals.slice(i * 3, i * 3 + 3)
            : semantic === 'COLOR_0'
              ? [...extra.colors.slice(i * 3, i * 3 + 3), 1]
              : semantic === 'JOINTS_0'
                ? [s[0] ?? 0, s[1] ?? 0, 0, 0]
                : [s[2] ?? 1, 1 - (s[2] ?? 1), 0, 0];
      for (let k = 0; k < size; k++) out[o + k] = values[k] ?? 0;
    }
    prim.setAttribute(
      semantic,
      doc
        .createAccessor()
        .setType(accessor.getType())
        .setArray(out)
        .setBuffer(accessor.getBuffer()),
    );
  }
  const indices = prim.getIndices();
  if (!indices) throw new Error('appendGeometry: not indexed');
  const all = new Uint32Array(indices.getCount() + extra.indices.length);
  for (let i = 0; i < indices.getCount(); i++) all[i] = indices.getScalar(i);
  extra.indices.forEach((index, i) => {
    all[indices.getCount() + i] = index + base;
  });
  indices.setArray(base + count > 65535 ? all : new Uint16Array(all));
}

type Axis = 'x' | 'y' | 'z';
const AXIS: Record<Axis, number> = { x: 0, y: 1, z: 2 };

export interface ShellSpec {
  readonly center: readonly [number, number, number];
  readonly radii: readonly [number, number, number];
  /** Mesh-space up axis (the dome rises along +up). */
  readonly up: Axis;
  /** Mesh-space forward axis (the ridge runs along it). */
  readonly forward: Axis;
  readonly segments: number;
  readonly rings: number;
  /** Raise of the centre ridge (fraction of the up radius). */
  readonly ridge: number;
  readonly color: readonly [number, number, number];
  /** Darkening of the seam along the ridge (0–1). */
  readonly seamDarken: number;
  /** Joint indices at the front/back end and the forward coordinates where weights blend. */
  readonly joints: readonly [number, number];
  readonly blend: readonly [number, number];
}

/** Elliptic half-dome with a centre ridge (pure; tested). */
export function shellGeometry(spec: ShellSpec): ExtraGeometry {
  const out = emptyGeometry();
  const up = AXIS[spec.up];
  const fwd = AXIS[spec.forward];
  const lat = 3 - up - fwd;
  const [f0, f1] = spec.blend;
  const vertex = (lonIndex: number, ring: number): number => {
    const lon = (lonIndex / spec.segments) * Math.PI * 2;
    const lat01 = ring / spec.rings;
    const phi = (lat01 * Math.PI) / 2;
    const cf = Math.cos(lon) * Math.cos(phi);
    const cl = Math.sin(lon) * Math.cos(phi);
    // Seam stripe along the forward axis (independent of the latitude).
    const near = Math.max(0, 1 - Math.abs(Math.sin(lon)) * 3);
    const cu = Math.sin(phi) * (1 + spec.ridge * near * Math.sin(phi));
    const p = [0, 0, 0];
    p[fwd] = (spec.center[fwd] ?? 0) + cf * (spec.radii[fwd] ?? 1);
    p[lat] = (spec.center[lat] ?? 0) + cl * (spec.radii[lat] ?? 1);
    p[up] = (spec.center[up] ?? 0) + cu * (spec.radii[up] ?? 1);
    const n = [0, 0, 0];
    n[fwd] = cf / (spec.radii[fwd] ?? 1);
    n[lat] = cl / (spec.radii[lat] ?? 1);
    n[up] = Math.sin(phi) / (spec.radii[up] ?? 1);
    const len = Math.hypot(n[0] ?? 0, n[1] ?? 0, n[2] ?? 0) || 1;
    const shade = 1 - spec.seamDarken * near * (ring > 0 ? 1 : 0);
    const t = Math.min(1, Math.max(0, ((p[fwd] ?? 0) - f0) / (f1 - f0 || 1)));
    out.positions.push(...p.map(round5));
    out.normals.push(...n.map((v) => round5(v / len)));
    out.colors.push(...spec.color.map((c) => round5(c * shade)));
    out.skinning.push(spec.joints[0], spec.joints[1], round5(1 - t));
    return out.positions.length / 3 - 1;
  };
  const grid: number[][] = [];
  for (let ring = 0; ring <= spec.rings; ring++) {
    const row: number[] = [];
    for (let i = 0; i <= spec.segments; i++) row.push(vertex(i, ring));
    grid.push(row);
  }
  // Winding: outward faces for a right-handed (fwd, lat, up) frame.
  const flip = (fwd + 1) % 3 === lat;
  for (let ring = 0; ring < spec.rings; ring++) {
    for (let i = 0; i < spec.segments; i++) {
      const a = grid[ring]?.[i] ?? 0;
      const b = grid[ring]?.[i + 1] ?? 0;
      const c = grid[ring + 1]?.[i + 1] ?? 0;
      const d = grid[ring + 1]?.[i] ?? 0;
      if (flip) out.indices.push(a, b, c, a, c, d);
      else out.indices.push(a, c, b, a, d, c);
    }
  }
  return out;
}

export interface ConeSpec {
  readonly base: readonly [number, number, number];
  readonly tip: readonly [number, number, number];
  readonly radius: number;
  readonly sides: number;
  readonly color: readonly [number, number, number];
  readonly joint: number;
}

/** Closed cones (flat-shaded sides), rigidly weighted (pure; tested). */
export function coneGeometry(cones: readonly ConeSpec[]): ExtraGeometry {
  const out = emptyGeometry();
  for (const cone of cones) {
    const base = new Vector3(...cone.base);
    const tip = new Vector3(...cone.tip);
    const axis = tip.clone().sub(base).normalize();
    const helper = Math.abs(axis.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
    const u = new Vector3().crossVectors(axis, helper).normalize();
    const v = new Vector3().crossVectors(axis, u).normalize();
    const ring = (i: number): Vector3 => {
      const a = (i / cone.sides) * Math.PI * 2;
      return base
        .clone()
        .addScaledVector(u, Math.cos(a) * cone.radius)
        .addScaledVector(v, Math.sin(a) * cone.radius);
    };
    const push = (p: Vector3, n: Vector3): number => {
      out.positions.push(round5(p.x), round5(p.y), round5(p.z));
      out.normals.push(round5(n.x), round5(n.y), round5(n.z));
      out.colors.push(...cone.color.map(round5));
      out.skinning.push(cone.joint, cone.joint, 1);
      return out.positions.length / 3 - 1;
    };
    for (let i = 0; i < cone.sides; i++) {
      const a = ring(i);
      const b = ring(i + 1);
      const n = new Vector3().crossVectors(b.clone().sub(a), tip.clone().sub(a)).normalize();
      out.indices.push(push(a, n), push(b, n), push(tip, n));
      const down = axis.clone().negate();
      out.indices.push(push(base, down), push(b, down), push(a, down));
    }
  }
  return out;
}

function round5(v: number): number {
  return Math.round(v * 1e5) / 1e5;
}

// ---------------------------------------------------------------------------------------------
// Synthetic clips

/** Rest-pose world matrices with optional local overrides (forward kinematics). */
class Pose {
  private readonly overrides = new Map<Node, { r?: Quaternion; t?: Vector3 }>();
  private readonly cache = new Map<Node, Matrix4>();

  set(node: Node, r?: Quaternion, t?: Vector3): void {
    this.overrides.set(node, {
      ...this.overrides.get(node),
      ...(r ? { r } : {}),
      ...(t ? { t } : {}),
    });
    this.cache.clear();
  }

  local(node: Node): { r: Quaternion; t: Vector3; s: Vector3 } {
    const o = this.overrides.get(node);
    return {
      r: o?.r?.clone() ?? new Quaternion(...node.getRotation()),
      t: o?.t?.clone() ?? new Vector3(...node.getTranslation()),
      s: new Vector3(...node.getScale()),
    };
  }

  world(node: Node): Matrix4 {
    const hit = this.cache.get(node);
    if (hit) return hit.clone();
    const { r, t, s } = this.local(node);
    const local = new Matrix4().compose(t, r, s);
    const parent = node.getParentNode();
    const world = parent ? this.world(parent).multiply(local) : local;
    this.cache.set(node, world.clone());
    return world;
  }
}

function worldRotation(m: Matrix4): Quaternion {
  const t = new Vector3();
  const q = new Quaternion();
  const s = new Vector3();
  m.decompose(t, q, s);
  return q;
}

/** Local rotation that turns `node` by `angle` about the world `axis` (through its origin). */
function rotateAboutWorld(
  pose: Pose,
  node: Node,
  axis: Vector3,
  angle: number,
  base?: Quaternion,
): Quaternion {
  const parent = node.getParentNode();
  const qp = parent ? worldRotation(pose.world(parent)) : new Quaternion();
  const qa = new Quaternion().setFromAxisAngle(axis, angle);
  const ql = base ?? pose.local(node).r;
  // L' = qP⁻¹ · qA · qP · L
  return qp.clone().invert().multiply(qa).multiply(qp).multiply(ql).normalize();
}

/** Local TRS of `node` so its world matrix becomes `target`. */
function localFor(pose: Pose, node: Node, target: Matrix4): { r: Quaternion; t: Vector3 } {
  const parent = node.getParentNode();
  const inv = parent ? pose.world(parent).invert() : new Matrix4();
  const local = inv.multiply(target);
  const t = new Vector3();
  const r = new Quaternion();
  const s = new Vector3();
  local.decompose(t, r, s);
  return { r: r.normalize(), t };
}

export interface ClipFrame {
  readonly rotations: Map<Node, Quaternion>;
  readonly translations: Map<Node, Vector3>;
}

/** Write sampled frames into a new animation (LINEAR samplers, rotation + translation). */
export function writeClip(
  doc: Document,
  name: string,
  times: readonly number[],
  frames: readonly ClipFrame[],
): void {
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const animation = doc.createAnimation(name);
  const input = doc
    .createAccessor()
    .setType('SCALAR')
    .setArray(new Float32Array(times.map(round5)))
    .setBuffer(buffer);
  const nodes = new Set<Node>();
  for (const frame of frames) for (const node of frame.rotations.keys()) nodes.add(node);
  const tnodes = new Set<Node>();
  for (const frame of frames) for (const node of frame.translations.keys()) tnodes.add(node);
  const add = (
    node: Node,
    path: 'rotation' | 'translation',
    values: number[],
    type: 'VEC4' | 'VEC3',
  ) => {
    const sampler = doc
      .createAnimationSampler()
      .setInput(input)
      .setOutput(
        doc
          .createAccessor()
          .setType(type)
          .setArray(new Float32Array(values.map(round5)))
          .setBuffer(buffer),
      )
      .setInterpolation('LINEAR');
    const channel = doc
      .createAnimationChannel()
      .setTargetNode(node)
      .setTargetPath(path)
      .setSampler(sampler);
    animation.addSampler(sampler).addChannel(channel);
  };
  for (const node of [...nodes].sort((a, b) => a.getName().localeCompare(b.getName()))) {
    const values: number[] = [];
    let previous: Quaternion | undefined;
    for (const frame of frames) {
      const q = (frame.rotations.get(node) ?? new Quaternion(...node.getRotation())).clone();
      // Keep consecutive keys in the same hemisphere (no flips when interpolating).
      if (previous && previous.dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      values.push(q.x, q.y, q.z, q.w);
      previous = q;
    }
    add(node, 'rotation', values, 'VEC4');
  }
  for (const node of [...tnodes].sort((a, b) => a.getName().localeCompare(b.getName()))) {
    const values: number[] = [];
    for (const frame of frames) {
      const t = frame.translations.get(node) ?? new Vector3(...node.getTranslation());
      values.push(t.x, t.y, t.z);
    }
    add(node, 'translation', values, 'VEC3');
  }
}

export interface QuadrupedRig {
  readonly body: Node;
  readonly head?: Node | undefined;
  /** Upper leg joints with their gait phase (0–1). */
  readonly legs: readonly { readonly joint: Node; readonly phase: number }[];
  /** Joint → virtual parent (IK targets moved with the leg). */
  readonly followers: readonly { readonly joint: Node; readonly parent: Node }[];
}

function axes(rig: QuadrupedRig): { up: Vector3; forward: Vector3; lateral: Vector3 } {
  const pose = new Pose();
  const up = new Vector3(0, 1, 0);
  const bodyPos = new Vector3().setFromMatrixPosition(pose.world(rig.body));
  const headPos = rig.head
    ? new Vector3().setFromMatrixPosition(pose.world(rig.head))
    : bodyPos.clone().add(new Vector3(0, 0, 1));
  const forward = headPos.sub(bodyPos).setY(0).normalize();
  if (forward.lengthSq() === 0) forward.set(0, 0, 1);
  const lateral = new Vector3().crossVectors(up, forward).normalize();
  return { up, forward, lateral };
}

function followerFrames(pose: Pose, rest: Pose, rig: QuadrupedRig, frame: ClipFrame): void {
  for (const { joint, parent } of rig.followers) {
    const offset = rest.world(parent).invert().multiply(rest.world(joint));
    const target = pose.world(parent).multiply(offset);
    const { r, t } = localFor(pose, joint, target);
    frame.rotations.set(joint, r);
    frame.translations.set(joint, t);
  }
}

/** World length of one local unit of `node`'s parent space (for metre amplitudes). */
function unitScale(pose: Pose, node: Node): number {
  const parent = node.getParentNode();
  if (!parent) return 1;
  const s = new Vector3();
  pose.world(parent).decompose(new Vector3(), new Quaternion(), s);
  return s.x || 1;
}

export interface WalkOptions {
  readonly durationS: number;
  readonly keys: number;
  readonly swingDeg: number;
  readonly bobM: number;
  readonly nodDeg: number;
}

/** Diagonal-pair walk loop (legs swing ±swing about the lateral axis, body bob, head nod). */
export function synthesizeWalk(
  doc: Document,
  name: string,
  rig: QuadrupedRig,
  o: WalkOptions,
): void {
  const rest = new Pose();
  const { lateral } = axes(rig);
  const bodyT = new Vector3(...rig.body.getTranslation());
  const bob = o.bobM / unitScale(rest, rig.body);
  const times: number[] = [];
  const frames: ClipFrame[] = [];
  for (let k = 0; k <= o.keys; k++) {
    const t = (k / o.keys) * o.durationS;
    const phase = k / o.keys;
    const pose = new Pose();
    const frame: ClipFrame = { rotations: new Map(), translations: new Map() };
    const bodyPos = bodyT
      .clone()
      .add(new Vector3(0, 1, 0).multiplyScalar(-bob * Math.abs(Math.sin(phase * Math.PI * 2))));
    pose.set(rig.body, undefined, bodyPos);
    frame.translations.set(rig.body, bodyPos);
    for (const leg of rig.legs) {
      const angle = ((o.swingDeg * Math.PI) / 180) * Math.sin((phase + leg.phase) * Math.PI * 2);
      const r = rotateAboutWorld(pose, leg.joint, lateral, angle);
      pose.set(leg.joint, r);
      frame.rotations.set(leg.joint, r);
    }
    if (rig.head) {
      const r = rotateAboutWorld(
        pose,
        rig.head,
        lateral,
        ((o.nodDeg * Math.PI) / 180) * Math.sin(phase * Math.PI * 4),
      );
      pose.set(rig.head, r);
      frame.rotations.set(rig.head, r);
    }
    followerFrames(pose, rest, rig, frame);
    times.push(t);
    frames.push(frame);
  }
  writeClip(doc, name, times, frames);
}

export interface DeathOptions {
  readonly durationS: number;
  readonly keys: number;
  readonly rollDeg: number;
  /** Body sink when lying on its side (m). */
  readonly sinkM: number;
  readonly relaxDeg: number;
}

/** Roll onto the side around the forward axis, sink to the ground, legs relax; last key held. */
export function synthesizeDeath(
  doc: Document,
  name: string,
  rig: QuadrupedRig,
  o: DeathOptions,
): void {
  const rest = new Pose();
  const { forward, lateral } = axes(rig);
  const bodyT = new Vector3(...rig.body.getTranslation());
  const sink = o.sinkM / unitScale(rest, rig.body);
  const times: number[] = [];
  const frames: ClipFrame[] = [];
  for (let k = 0; k <= o.keys; k++) {
    const t = (k / o.keys) * o.durationS;
    const x = k / o.keys;
    // Ease in (falls faster at the end), a small bounce-free settle.
    const e = x * x * (3 - 2 * x);
    const pose = new Pose();
    const frame: ClipFrame = { rotations: new Map(), translations: new Map() };
    const roll = rotateAboutWorld(pose, rig.body, forward, ((o.rollDeg * Math.PI) / 180) * e);
    const bodyPos = bodyT.clone().add(new Vector3(0, -sink * e, 0));
    pose.set(rig.body, roll, bodyPos);
    frame.rotations.set(rig.body, roll);
    frame.translations.set(rig.body, bodyPos);
    for (const leg of rig.legs) {
      const sign = leg.phase < 0.5 ? 1 : -1;
      const r = rotateAboutWorld(
        pose,
        leg.joint,
        lateral,
        ((o.relaxDeg * Math.PI) / 180) * e * sign,
      );
      pose.set(leg.joint, r);
      frame.rotations.set(leg.joint, r);
    }
    followerFrames(pose, rest, rig, frame);
    times.push(t);
    frames.push(frame);
  }
  writeClip(doc, name, times, frames);
}
