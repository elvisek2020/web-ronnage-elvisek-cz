/**
 * How a character sits on the ground (ADR 0025 §12, docs/modules/client-mouse.md): no animation set has it, so the
 * figure plays `idle` and this module turns the bones of the shared skeleton on top of it. The content says where the
 * limbs point (`rules.sitting`, directions in the space of the model), which fits both bodies; the angles come from the
 * rest pose of the bones, whatever axes the export gave them.
 *
 * - The pose is solved once per model (`solveSeat`): pelvis and back straight, legs along their directions with the
 *   knee as a hinge, the wrists on the knees by two bones and an elbow (so no pose needs numbers per body).
 * - Every frame the bones go from the running clip to the pose by the weight. While that lasts the feet and the seat
 *   stay on the ground (`contact`): the legs fold under a body that sinks, nothing dips into the earth.
 * - At rest only the breath is left, the same for every class whatever its idle clip does.
 * - On a slope the seat leans with the ground and the back takes most of it back.
 *
 * `stretched` (legs out ahead, M4.8) stays for whoever sits on something that moves.
 */
import {
  SIT_POSES,
  type FigureRules,
  type SeatedArm,
  type SitPose,
  type SitPoseName,
  type Sitting,
} from '@ronnage/content-schema';
import { MathUtils, Matrix4, Quaternion, Vector3, type Object3D } from 'three';

/** What the figure of quality `low` needs when the build has no rules (tests). */
const NO_RULES = { downS: 0.45, upS: 0.3, dropM: 0.9, skirt: false };

export interface SitRules {
  readonly downS: number;
  readonly upS: number;
  /** The head comes down by this much (m). */
  readonly dropM: number;
  /** Kneeling: the figure of quality `low` spreads its skirt instead of crossing its legs. */
  readonly skirt: boolean;
  readonly sitting: Sitting | null;
  readonly pose: SitPose | null;
}

/** How this class sits; `name` = another pose than the one it rests in. */
export function sitRulesOf(
  rules: Pick<FigureRules, 'sitting'> | null | undefined,
  classId: string,
  name?: SitPoseName,
): SitRules {
  const sitting = rules?.sitting;
  if (!sitting) return { ...NO_RULES, sitting: null, pose: null };
  const classes: Readonly<Record<string, SitPoseName>> = sitting.classes;
  const used = name ?? classes[classId] ?? SIT_POSES[0];
  const pose = sitting.poses[used];
  return {
    downS: sitting.down_s,
    upS: sitting.up_s,
    dropM: pose.drop_m,
    skirt: used === 'kneeling',
    sitting,
    pose,
  };
}

/**
 * Next blend weight (0 = standing, 1 = seated): moves linearly towards the target by `dtS / blendS`; `blendS` 0 jumps
 * at once. Non-finite input keeps the weight in 0..1.
 */
export function sitBlend(
  prevWeight: number,
  sitting: boolean,
  dtS: number,
  blendS: number,
): number {
  const prev = Number.isFinite(prevWeight) ? Math.min(Math.max(prevWeight, 0), 1) : 0;
  const target = sitting ? 1 : 0;
  if (!(blendS > 0)) return target;
  const step = Number.isFinite(dtS) ? Math.max(dtS, 0) / blendS : 0;
  return prev < target ? Math.min(target, prev + step) : Math.max(target, prev - step);
}

/** Starts and ends softly. */
export const eased = (w: number): number => w * w * (3 - 2 * w);

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const AHEAD = new Vector3(0, 0, 1);
const BEHIND = new Vector3(0, 0, -1);

/** Share of the head that still follows the running clip: it looks about. */
const HEAD_ALIVE = 0.35;
/** Ground under the joints of somebody seated (m): the knee, the ankle and the ball of the foot are this thick. */
const SEATED_CLEARANCE = { calf: 0.07, foot: 0.06, ball: 0.03 } as const;
/** The seat comes to the ground within this share of the way, before that the feet carry the clip. */
const CONTACT_FROM = 0.25;

interface Rest {
  readonly bone: Object3D;
  /** Orientation and place in the space of the model. */
  readonly turn: Quaternion;
  readonly at: Vector3;
}

export function perpendicular(v: Vector3, to: Vector3): Vector3 {
  return v.clone().addScaledVector(to, -v.dot(to) / to.lengthSq());
}

/** The rotation that takes direction `a` to `b` and, as near as it goes, `up` (about `a`) to `upTo`. */
export function turnOf(a: Vector3, up: Vector3, b: Vector3, upTo: Vector3): Quaternion {
  const frame = (along: Vector3, side: Vector3) => {
    const y = along.clone().normalize();
    let z = perpendicular(side, y);
    if (z.lengthSq() < 1e-8) z = perpendicular(Math.abs(y.y) < 0.9 ? Y : AHEAD, y);
    z.normalize();
    return new Matrix4().makeBasis(new Vector3().crossVectors(y, z), y, z);
  };
  return new Quaternion().setFromRotationMatrix(frame(b, upTo).multiply(frame(a, up).transpose()));
}

/** Where every bone of the pose stands in its parent (local rotations), and how deep the figure sinks. */
export interface Seat {
  readonly turns: ReadonlyMap<Object3D, Quaternion>;
  /** Where the pelvis stands in its parent. */
  readonly pelvisAt: Vector3 | null;
  readonly dropM: number;
}

/** Solves `pose` for a model whose bones hold their rest pose (`object` = root, feet at y = 0, facing +Z). */
export function solveSeat(object: Object3D, pose: SitPose): Seat {
  const rests = new Map<string, Rest>();
  const restOf = (name: string): Rest | null => {
    const known = rests.get(name);
    if (known) return known;
    const bone = object.getObjectByName(name);
    if (!bone || bone === object) return null;
    const turn = new Quaternion();
    const at = new Vector3();
    for (let node: Object3D | null = bone; node && node !== object; node = node.parent) {
      turn.premultiply(node.quaternion);
      at.multiply(node.scale).applyQuaternion(node.quaternion).add(node.position);
    }
    const rest = { bone, turn, at };
    rests.set(name, rest);
    return rest;
  };
  const turns = new Map<Object3D, Quaternion>();
  const pelvis = restOf('pelvis');
  if (!pelvis) return { turns, pelvisAt: null, dropM: pose.drop_m };

  // Seated orientation (model space) of what is solved already; everything else follows its parent at rest.
  const seated = new Map<Object3D, Quaternion>();
  const seatedTurn = (bone: Object3D | null): Quaternion => {
    if (!bone || bone === object) return new Quaternion();
    const known = seated.get(bone);
    if (known) return known;
    return seatedTurn(bone.parent).clone().multiply(bone.quaternion);
  };
  const put = (rest: Rest, turn: Quaternion) => {
    seated.set(rest.bone, turn);
    turns.set(rest.bone, seatedTurn(rest.bone.parent).clone().invert().multiply(turn));
  };
  /** Place of a bone with the solved bones above it (the pelvis stays over the feet). */
  const placeOf = (bone: Object3D): Vector3 => {
    if (bone === pelvis.bone || !bone.parent) return pelvis.at.clone();
    return bone.position.clone().applyQuaternion(seatedTurn(bone.parent)).add(placeOf(bone.parent));
  };
  const pitch = (deg: number) => new Quaternion().setFromAxisAngle(X, MathUtils.degToRad(deg));

  put(pelvis, pitch(pose.lean_deg).multiply(pelvis.turn));
  const back = ['spine_01', 'spine_02', 'spine_03'].flatMap((name) => restOf(name) ?? []);
  back.forEach((rest, i) => {
    const share = pose.lean_deg - (pose.back_deg * (i + 1)) / back.length;
    put(rest, pitch(share).multiply(rest.turn));
  });
  for (const name of ['neck_01', 'Head']) {
    const rest = restOf(name);
    if (rest) put(rest, rest.turn.clone());
  }

  for (const side of ['l', 'r'] as const) {
    const [thigh, calf, foot, ball] = [
      `thigh_${side}`,
      `calf_${side}`,
      `foot_${side}`,
      `ball_${side}`,
    ].map(restOf);
    if (thigh && calf) {
      const down = new Vector3(...pose.legs[`thigh_${side}`]).normalize();
      const shin = new Vector3(...pose.legs[`calf_${side}`]).normalize();
      // The knee is a hinge: its cap faces away from the calf, the shin the way the thigh goes.
      const cap = perpendicular(shin, down).negate();
      if (cap.lengthSq() < 1e-6) cap.copy(perpendicular(AHEAD.clone().add(Y), down));
      const front = perpendicular(down, shin);
      if (front.lengthSq() < 1e-6) front.copy(cap);
      put(
        thigh,
        turnOf(Y.clone().applyQuaternion(thigh.turn), AHEAD, down, cap).multiply(thigh.turn),
      );
      put(
        calf,
        turnOf(Y.clone().applyQuaternion(calf.turn), AHEAD, shin, front).multiply(calf.turn),
      );
      if (foot) {
        const toes = new Vector3(...pose.legs[`foot_${side}`]);
        put(foot, turnOf(Y.clone().applyQuaternion(foot.turn), Y, toes, front).multiply(foot.turn));
      }
      if (ball) turns.set(ball.bone, ball.bone.quaternion.clone());
    }
    const arm = pose.arms?.[side];
    if (arm && calf) solveArm(side, arm, placeOf(calf.bone));
  }

  function solveArm(side: 'l' | 'r', arm: SeatedArm, knee: Vector3): void {
    const [clavicle, upper, lower, hand] = [
      `clavicle_${side}`,
      `upperarm_${side}`,
      `lowerarm_${side}`,
      `hand_${side}`,
    ].map(restOf);
    if (!clavicle || !upper || !lower || !hand) return;
    turns.set(clavicle.bone, clavicle.bone.quaternion.clone());
    const shoulder = placeOf(upper.bone);
    const wrist = knee.clone().add(new Vector3(...arm.wrist));
    const reach = wrist.clone().sub(shoulder);
    const [a, b] = [lower.bone.position.length(), hand.bone.position.length()];
    const far = Math.min(Math.max(reach.length(), Math.abs(a - b) + 0.01), a + b - 0.005);
    reach.normalize();
    // The triangle shoulder, elbow, wrist; the elbow on the side it is asked to point to.
    const along = (a * a - b * b + far * far) / (2 * far);
    const out = perpendicular(new Vector3(...arm.elbow), reach).normalize();
    const elbow = reach
      .clone()
      .multiplyScalar(along)
      .addScaledVector(out, Math.sqrt(Math.max(0, a * a - along * along)));
    const forearm = reach.clone().multiplyScalar(far).sub(elbow);
    put(
      upper,
      turnOf(
        Y.clone().applyQuaternion(upper.turn),
        BEHIND,
        elbow,
        perpendicular(forearm, elbow).negate(),
      ).multiply(upper.turn),
    );
    put(
      lower,
      turnOf(
        Y.clone().applyQuaternion(lower.turn),
        BEHIND,
        forearm,
        perpendicular(elbow, forearm),
      ).multiply(lower.turn),
    );

    const held = arm.held && hand.bone.children.find((child) => child.userData.held === true);
    const fingers = Y.clone().applyQuaternion(hand.turn);
    if (held) {
      const long = Y.clone().applyQuaternion(held.quaternion).applyQuaternion(hand.turn);
      put(
        hand,
        turnOf(long, fingers, new Vector3(...arm.held!), new Vector3(...arm.fingers)).multiply(
          hand.turn,
        ),
      );
      return;
    }
    // The palm at rest: across the fingers and the way from the little finger to the index.
    const [index, pinky] = [restOf(`index_01_${side}`), restOf(`pinky_01_${side}`)];
    const thumbwards = index && pinky ? index.at.clone().sub(pinky.at) : AHEAD.clone();
    const palm = new Vector3().crossVectors(fingers, thumbwards);
    if (side === 'r') palm.negate();
    put(
      hand,
      turnOf(fingers, palm, new Vector3(...arm.fingers), new Vector3(...arm.palm)).multiply(
        hand.turn,
      ),
    );
  }

  const hip = ['thigh_l', 'thigh_r'].map((name) => restOf(name));
  const hipY = hip[0] ? placeOf(hip[0].bone).y : pelvis.at.y;
  return { turns, pelvisAt: pelvis.bone.position.clone(), dropM: hipY - pose.hip_m };
}

interface BoneState {
  readonly bone: Object3D;
  readonly seat: Quaternion;
  /** How much of the way to the seat the bone goes. */
  readonly share: number;
  /** Turn of the breath about the left-right axis (deg at its height). */
  readonly breath: number;
  /** The slope is taken back here. */
  readonly upright: boolean;
  /** The pose of the clip under it (restored when the mixer did not write the bone). */
  readonly base: Quaternion;
  /** What was written last frame; null = nothing applied. */
  written: Quaternion | null;
}

/** A joint that may not go into the ground: how high it stands and how high it lies (m). */
interface Contact {
  readonly bone: Object3D;
  readonly standing: number;
  readonly seated: number;
}

/** Slope of the ground under somebody seated, in the space of the model (rise per metre to its left and ahead). */
export interface GroundSlope {
  readonly left: number;
  readonly ahead: number;
}

/** Share of the slope the back takes back. */
const UPRIGHT_SHARE = 0.8;

/**
 * Applies a seated pose to an assembled model. Construct it before the first mixer update (the bones still hold their
 * rest pose), after the hands hold their things; call `apply` every frame after the mixer. Idempotent per frame: a bone
 * the mixer did not write since the last call gets its previous pose back first, so nothing adds up. The pose itself is
 * solved when somebody first sits down.
 */
export class SitPoseApplier {
  private bones: BoneState[] = [];
  private contacts: Contact[] = [];
  private readonly rest: readonly (readonly [Object3D, Quaternion, Vector3])[];
  private readonly baseAt: Vector3;
  private readonly baseTurn: Quaternion;
  private readonly pelvisBase = new Vector3();
  private readonly pelvisWritten = new Vector3(Number.NaN, 0, 0);
  private pelvis: Object3D | null = null;
  private pelvisAt: Vector3 | null = null;
  private solved: SitPose | null = null;
  private readonly lean = new Quaternion();
  private readonly turn = new Quaternion();
  private readonly chain = new Quaternion();
  private readonly axis = new Vector3();
  private readonly point = new Vector3();
  /** How far the figure is down when seated (m). */
  dropM = 0;

  constructor(
    private readonly object: Object3D,
    private readonly rules: Pick<Sitting, 'breath_deg' | 'breath_s' | 'slope_max_deg'>,
  ) {
    this.baseAt = object.position.clone();
    this.baseTurn = object.quaternion.clone();
    const rest: [Object3D, Quaternion, Vector3][] = [];
    object.traverse((node) => {
      if (node !== object) rest.push([node, node.quaternion.clone(), node.position.clone()]);
    });
    this.rest = rest;
  }

  /** The pose of the next `apply`; a figure that sits already goes over to it at once. */
  use(pose: SitPose): void {
    if (pose === this.solved) return;
    this.apply(0);
    const now = this.rest.map(
      ([node]) => [node.quaternion.clone(), node.position.clone()] as const,
    );
    for (const [node, turn, at] of this.rest) {
      node.quaternion.copy(turn);
      node.position.copy(at);
    }
    this.solve(pose);
    this.rest.forEach(([node], i) => {
      node.quaternion.copy(now[i]![0]);
      node.position.copy(now[i]![1]);
    });
  }

  private solve(pose: SitPose): void {
    const { object, rules } = this;
    this.solved = pose;
    this.bones = [];
    this.contacts = [];
    const { turns, pelvisAt, dropM } = solveSeat(object, pose);
    this.dropM = dropM;
    this.pelvisAt = pelvisAt;
    this.pelvis = pelvisAt ? (object.getObjectByName('pelvis') ?? null) : null;
    const breath: Readonly<Record<string, number>> = { spine_02: -0.6, spine_03: -1, neck_01: 1.2 };
    // Parents first: the breath asks for the chain above a bone.
    object.traverse((bone) => {
      const seat = turns.get(bone);
      if (!seat) return;
      this.bones.push({
        bone,
        seat,
        share: bone.name === 'Head' || bone.name === 'neck_01' ? 1 - HEAD_ALIVE : 1,
        breath: (breath[bone.name] ?? 0) * rules.breath_deg,
        upright: bone.name === 'spine_01',
        base: new Quaternion(),
        written: null,
      });
    });
    if (!this.pelvis) return;
    for (const [part, seated] of Object.entries(SEATED_CLEARANCE)) {
      for (const side of ['l', 'r']) {
        const bone = object.getObjectByName(`${part}_${side}`);
        if (bone) this.contacts.push({ bone, standing: this.heightOf(bone), seated });
      }
    }
    const hip = object.getObjectByName('thigh_l');
    if (hip) this.contacts.push({ bone: hip, standing: 0, seated: pose.hip_m });
  }

  /** Number of bones found (tests, debug). */
  get boneCount(): number {
    return this.bones.length;
  }

  /** `weight` 0 = the running clip … 1 = seated, `timeS` = clock of the breath, `slope` = the ground under it. */
  apply(weight: number, timeS = 0, slope: GroundSlope | null = null): void {
    const linear = Number.isFinite(weight) ? Math.min(Math.max(weight, 0), 1) : 0;
    const w = eased(linear);
    for (const state of this.bones) {
      const current = state.bone.quaternion;
      if (state.written === null || !current.equals(state.written)) state.base.copy(current);
      else current.copy(state.base);
    }
    if (this.pelvis) {
      if (this.pelvis.position.equals(this.pelvisWritten))
        this.pelvis.position.copy(this.pelvisBase);
      else this.pelvisBase.copy(this.pelvis.position);
    }
    if (w === 0) {
      for (const state of this.bones) state.written = null;
      this.pelvisWritten.setX(Number.NaN);
      this.object.position.copy(this.baseAt);
      this.object.quaternion.copy(this.baseTurn);
      return;
    }
    if (this.pelvis && this.pelvisAt) {
      this.pelvis.position.lerp(this.pelvisAt, w);
      this.pelvisWritten.copy(this.pelvis.position);
    }
    const leans = this.leanOf(slope, w);
    const breath = Math.sin((timeS * Math.PI * 2) / this.rules.breath_s);
    for (const state of this.bones) {
      const { bone, share } = state;
      bone.quaternion.slerp(state.seat, w * share);
      if (state.breath !== 0) this.pitch(bone, state.breath * breath * w);
      if (state.upright && leans) {
        this.turn.identity().slerp(this.lean, UPRIGHT_SHARE).invert();
        this.chainOf(bone.parent);
        // World turn T before the bone: chain⁻¹ · T · chain · local.
        bone.quaternion
          .premultiply(this.chain)
          .premultiply(this.turn)
          .premultiply(this.chain.invert());
      }
      state.written = (state.written ?? new Quaternion()).copy(bone.quaternion);
    }
    this.object.quaternion.copy(this.baseTurn);
    if (leans) this.object.quaternion.multiply(this.lean);
    // Down along the normal of the ground, so the figure leans about the place it sits on: about its own origin, deep in
    // the ground by then, it would slide down the slope out of its ring and off the earth.
    this.point.set(0, this.sinkOf(linear, w), 0).applyQuaternion(this.object.quaternion);
    this.object.position.copy(this.baseAt).add(this.point);
  }

  /** Back to the plain animated pose and the root height (model swap, dispose). */
  reset(): void {
    this.apply(0);
  }

  /** How deep the figure goes: whatever is lowest touches the ground. */
  private sinkOf(linear: number, w: number): number {
    if (linear === 1 || this.contacts.length === 0) return -this.dropM * w;
    let lowest = Infinity;
    for (const { bone, standing, seated } of this.contacts) {
      lowest = Math.min(lowest, this.heightOf(bone) - MathUtils.lerp(standing, seated, w));
    }
    return -lowest * Math.min(1, linear / CONTACT_FROM);
  }

  /** `this.lean` = the turn of the seat to the ground at this weight; false = level. */
  private leanOf(slope: GroundSlope | null, w: number): boolean {
    if (!slope) return false;
    const { left, ahead } = slope;
    const steep = Math.hypot(left, ahead);
    if (!(steep > 1e-3)) return false;
    const angle = Math.min(Math.atan(steep), MathUtils.degToRad(this.rules.slope_max_deg)) * w;
    // The normal (−left, 1, −ahead) is reached about the horizontal axis up × normal.
    this.lean.setFromAxisAngle(this.axis.set(-ahead, 0, left).normalize(), angle);
    return true;
  }

  /** Turns a bone about the left-right axis of the model (deg), on top of its own rotation. */
  private pitch(bone: Object3D, deg: number): void {
    this.chainOf(bone);
    this.axis.copy(X).applyQuaternion(this.chain.invert()).normalize();
    bone.quaternion.multiply(this.turn.setFromAxisAngle(this.axis, MathUtils.degToRad(deg)));
  }

  /** `this.chain` = rotation of `node` against the model root. */
  private chainOf(node: Object3D | null): void {
    this.chain.identity();
    for (let up = node; up && up !== this.object; up = up.parent)
      this.chain.premultiply(up.quaternion);
  }

  private heightOf(bone: Object3D): number {
    this.point.set(0, 0, 0);
    for (let up: Object3D | null = bone; up && up !== this.object; up = up.parent) {
      this.point.multiply(up.scale).applyQuaternion(up.quaternion).add(up.position);
    }
    return this.point.y;
  }
}
