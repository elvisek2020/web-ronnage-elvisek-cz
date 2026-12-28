/**
 * Somebody who stands there and looks at you: the figure of the lobby and of the window „Postava“. The running idle clips
 * stand with their legs apart like a goalkeeper, look past the viewer and never close an eye, so the whole pose is laid
 * over them: a stance with its weight on one leg (`stances.ts`), solved for hips, legs and arms, and a little life
 * (`life.ts`) in chest, weight, head, eyes and lids. The feet never move.
 *
 * The world keeps the clips. Construct it while the bones hold their rest pose, `apply` it after every mixer update.
 */
import { MathUtils, Mesh, Quaternion, Vector3, type Object3D } from 'three';
import { STILL, type LifeNow } from './life';
import { perpendicular, turnOf } from './sit-pose';
import { armNear, type Stance, type StanceArm } from './stances';
import { EYE_JOINTS, LID_JOINTS } from './wardrobe/eye-joints';
import { LID_CLOSED_DEG, LID_OPEN_DEG } from './wardrobe/eyes';

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const BEHIND = new Vector3(0, 0, -1);
const SIDES = ['l', 'r'] as const;
type Side = (typeof SIDES)[number];

/** Farther round than this nobody looks (rad); the head turns so far, the eyes do the rest. */
const SEES = MathUtils.degToRad(100);
const HEAD_MAX = MathUtils.degToRad(48);
const EYES_MAX = MathUtils.degToRad(24);
/** Share of a look taken by the head once it has followed. */
const HEAD_SHARE = 0.86;
/** How quickly head and eyes go there (1/s). */
const HEAD_RATE = 3.2;
const EYES_RATE = 22;
/** Where the look of a new figure starts (rad). */
const ARRIVES = { yaw: 0.22, pitch: -0.42 } as const;
/** Life in numbers: hips to the side (m), chest and shoulders with the breath (deg). */
const WEIGHT_M = 0.011;
const BREATH_CHEST_DEG = 1.3;
const BREATH_SHOULDER_DEG = 1.1;
/** Lids of somebody at ease (share of the way down), and how they follow a look down. */
const EASE = 0.02;
/** Share of a turn of the hand that is made in the forearm. */
const FOREARM_TWIST = 0.55;
const FINGERS = ['index', 'middle', 'ring', 'pinky'] as const;

interface Rest {
  readonly bone: Object3D;
  /** Space of the figure. */
  readonly turn: Quaternion;
  readonly at: Vector3;
  readonly own: Quaternion;
}

const turned = (pitch: number, yaw: number, roll: number): Quaternion =>
  new Quaternion()
    .setFromAxisAngle(Y, MathUtils.degToRad(yaw))
    .multiply(new Quaternion().setFromAxisAngle(X, MathUtils.degToRad(pitch)))
    .multiply(new Quaternion().setFromAxisAngle(Z, -MathUtils.degToRad(roll)));

export class Presence {
  private readonly rests = new Map<string, Rest>();
  /** Turns of this frame in the space of the figure. */
  private readonly now = new Map<Object3D, Quaternion>();
  private headYaw = 0;
  private headPitch = 0;
  private eyeYaw = 0;
  private eyePitch = 0;
  private started = false;
  private readonly pelvisScale: number;
  /** The staff in the hand and where it is held as a whole figure. */
  private staff: { readonly thing: Object3D; readonly at: Vector3 } | null = null;

  constructor(
    private readonly object: Object3D,
    private readonly stance: Stance,
  ) {
    object.traverse((bone) => {
      if (bone === object || this.rests.has(bone.name)) return;
      const turn = new Quaternion();
      const at = new Vector3();
      for (let node: Object3D | null = bone; node && node !== object; node = node.parent) {
        turn.premultiply(node.quaternion);
        at.multiply(node.scale).applyQuaternion(node.quaternion).add(node.position);
      }
      this.rests.set(bone.name, { bone, turn, at, own: bone.quaternion.clone() });
    });
    this.pelvisScale = this.rests.get('pelvis')?.bone.parent?.scale.x ?? 1;
    this.plantStaff();
  }

  /** A new somebody: looks down and aside at first, then finds you. */
  arrive(): void {
    [this.headYaw, this.headPitch] = [ARRIVES.yaw, ARRIVES.pitch];
    [this.eyeYaw, this.eyePitch] = [0, ARRIVES.pitch * 0.5];
    this.started = true;
  }

  /** `towards` = the viewer from the chest of the figure (rad, positive to its left), `near` (0–1) = how close to the face. */
  apply(dtS: number, towards: number, life: LifeNow = STILL, near = 0): void {
    const pelvis = this.rests.get('pelvis');
    if (!pelvis) return;
    const { stance } = this;
    this.now.clear();
    const breath = life.breath;
    const sway = life.weight * WEIGHT_M;

    // Hips over the leg that stands.
    const hipTurn = turned(
      stance.pelvis[0],
      stance.pelvis[1] + life.weight * 1.2,
      stance.pelvis[2] + life.weight * 0.8,
    );
    const at = pelvis.at
      .clone()
      .add(new Vector3(stance.hips[0] + sway, -stance.low, stance.hips[1]));
    this.placePelvis(pelvis, at);
    this.put(pelvis, hipTurn.clone().multiply(pelvis.turn));

    this.follow(dtS, towards, life);
    // The chest answers the hips and goes a little along with a look.
    const chest = turned(
      stance.chest[0] - breath * BREATH_CHEST_DEG,
      stance.chest[1] + MathUtils.radToDeg(this.headYaw) * 0.14,
      stance.chest[2] - life.weight * 0.6,
    );
    ['spine_01', 'spine_02', 'spine_03'].forEach((name, i) => {
      const rest = this.rests.get(name);
      if (rest)
        this.put(
          rest,
          hipTurn
            .clone()
            .slerp(chest, (i + 1) / 3)
            .multiply(rest.turn),
        );
    });
    const face = new Quaternion()
      .setFromAxisAngle(Y, this.headYaw)
      .multiply(new Quaternion().setFromAxisAngle(X, -this.headPitch))
      .multiply(new Quaternion().setFromAxisAngle(Z, MathUtils.degToRad(stance.chest[2] * -0.6)));
    const neck = this.rests.get('neck_01');
    const head = this.rests.get('Head');
    if (neck) this.put(neck, chest.clone().slerp(face, 0.45).multiply(neck.turn));
    if (head) this.put(head, face.clone().multiply(head.turn));
    this.look(life.lids);

    for (const side of SIDES) this.leg(side);
    for (const side of SIDES) this.arm(side, breath, near);
  }

  /** Head and eyes on the way to the viewer, or to where life looks. */
  private follow(dtS: number, towards: number, life: LifeNow): void {
    const seen = Math.abs(towards) < SEES;
    const yaw =
      (seen ? MathUtils.clamp(towards, -HEAD_MAX - EYES_MAX, HEAD_MAX + EYES_MAX) : 0) + life.yaw;
    const headYaw = MathUtils.clamp(yaw * HEAD_SHARE, -HEAD_MAX, HEAD_MAX);
    const headPitch = life.pitch * 0.6;
    const ease = this.started && life !== STILL ? 1 - Math.exp(-HEAD_RATE * dtS) : 1;
    this.headYaw += (headYaw - this.headYaw) * ease;
    this.headPitch += (headPitch - this.headPitch) * ease;
    // The eyes are there first and stay on it while the head comes after.
    const quick = this.started && life !== STILL ? 1 - Math.exp(-EYES_RATE * dtS) : 1;
    this.eyeYaw += (MathUtils.clamp(yaw - this.headYaw, -EYES_MAX, EYES_MAX) - this.eyeYaw) * quick;
    this.eyePitch +=
      (MathUtils.clamp(life.pitch - this.headPitch, -0.3, 0.3) - this.eyePitch) * quick;
    this.started = true;
  }

  private look(lids: number): void {
    const down = Math.min(EASE + Math.max(-this.eyePitch, 0) * 0.6 + lids, 1);
    const lid = MathUtils.degToRad((LID_OPEN_DEG - LID_CLOSED_DEG) * down);
    for (const name of EYE_JOINTS) {
      const rest = this.rests.get(name);
      rest?.bone.quaternion
        .copy(rest.own)
        .multiply(new Quaternion().setFromAxisAngle(Y, this.eyeYaw))
        .multiply(new Quaternion().setFromAxisAngle(X, -this.eyePitch));
    }
    for (const name of LID_JOINTS) {
      const rest = this.rests.get(name);
      rest?.bone.quaternion.copy(rest.own).multiply(new Quaternion().setFromAxisAngle(X, lid));
    }
  }

  private leg(side: Side): void {
    const [thigh, calf, foot, ball] = ['thigh', 'calf', 'foot', 'ball'].map((name) =>
      this.rests.get(`${name}_${side}`),
    );
    if (!thigh || !calf || !foot) return;
    const { at, toes, heel = 0 } = this.stance.legs[side];
    const hip = this.placeOf(thigh.bone);
    const ankle = new Vector3(at[0], foot.at.y + heel, at[1] + foot.at.z);
    const ahead = new Vector3(
      Math.sin(MathUtils.degToRad(toes)),
      0,
      Math.cos(MathUtils.degToRad(toes)),
    );
    const [knee, shin] = this.bend(hip, ankle, ahead, calf, foot);
    const cap = perpendicular(ahead, knee);
    this.put(
      thigh,
      turnOf(Y.clone().applyQuaternion(thigh.turn), Z, knee, cap).multiply(thigh.turn),
    );
    this.put(
      calf,
      turnOf(Y.clone().applyQuaternion(calf.turn), Z, shin, perpendicular(ahead, shin)).multiply(
        calf.turn,
      ),
    );
    const flat = new Quaternion().setFromAxisAngle(Y, MathUtils.degToRad(toes));
    this.put(foot, flat.clone().multiply(foot.turn));
    if (ball) this.put(ball, flat.multiply(ball.turn));
  }

  /** Two bones from `from` to `to` with the joint between them on the side `pole`. */
  private bend(
    from: Vector3,
    to: Vector3,
    pole: Vector3,
    middle: Rest,
    end: Rest,
  ): [Vector3, Vector3] {
    const reach = to.clone().sub(from);
    const [a, b] = [middle.bone.position.length(), end.bone.position.length()].map(
      (v) => v * this.scaleOf(middle.bone),
    ) as [number, number];
    const far = MathUtils.clamp(reach.length(), Math.abs(a - b) + 0.01, a + b - 0.0015);
    reach.normalize();
    const along = (a * a - b * b + far * far) / (2 * far);
    const out = perpendicular(pole, reach).normalize();
    const first = reach
      .clone()
      .multiplyScalar(along)
      .addScaledVector(out, Math.sqrt(Math.max(a * a - along * along, 0)));
    return [first, reach.multiplyScalar(far).sub(first)];
  }

  private arm(side: Side, breath: number, near: number): void {
    const [clavicle, upper, lower, hand] = ['clavicle', 'upperarm', 'lowerarm', 'hand'].map(
      (name) => this.rests.get(`${name}_${side}`),
    );
    if (!clavicle || !upper || !lower || !hand?.bone.parent) return;
    const arm = armNear(this.stance.arms[side], near);
    const chest = this.turnNow(clavicle.bone.parent);
    if (side === 'r' && this.staff && arm.slips) {
      const { thing, at } = this.staff;
      const along = Y.clone().applyQuaternion(thing.quaternion);
      thing.position.copy(at).addScaledVector(along, -arm.slips * near);
    }
    const sink = MathUtils.degToRad(
      (arm.drop - breath * BREATH_SHOULDER_DEG) * (side === 'l' ? -1 : 1),
    );
    this.put(
      clavicle,
      new Quaternion().setFromAxisAngle(Z, sink).multiply(chest).multiply(clavicle.own),
    );
    const shoulder = this.placeOf(upper.bone);
    const wrist = arm.planted ? new Vector3(...arm.wrist) : new Vector3(...arm.wrist).add(shoulder);
    const [elbow, forearm] = this.bend(shoulder, wrist, new Vector3(...arm.elbow), lower, hand);
    this.put(
      upper,
      turnOf(
        Y.clone().applyQuaternion(upper.turn),
        BEHIND,
        elbow,
        perpendicular(forearm, elbow).negate(),
      ).multiply(upper.turn),
    );
    this.put(
      lower,
      turnOf(
        Y.clone().applyQuaternion(lower.turn),
        BEHIND,
        forearm,
        perpendicular(elbow, forearm),
      ).multiply(lower.turn),
    );
    const straight = arm.fingers ? new Vector3(...arm.fingers) : forearm;
    const fingers = Y.clone().applyQuaternion(hand.turn);
    const palm = this.palmOf(side);
    const held = arm.held ? heldIn(hand.bone) : undefined;
    const long = held && Y.clone().applyQuaternion(held.quaternion).applyQuaternion(hand.turn);
    const hold =
      long && arm.planted
        ? turnOf(long, fingers, new Vector3(...arm.held!), straight)
        : long
          ? turnOf(fingers, long, straight, new Vector3(...arm.held!))
          : turnOf(fingers, palm, straight, new Vector3(...arm.palm));
    hold.multiply(hand.turn);
    this.twist(lower, hand, hold);
    this.put(hand, hold);
    if (arm.upright) this.stand(hand);
    this.curl(side, arm, palm);
  }

  /** Turns a shield about its face (its own z) until its top is up. */
  private stand({ bone }: Rest): void {
    const shield = heldIn(bone);
    if (!shield) return;
    const up = Y.clone().applyQuaternion(
      this.turnNow(bone).clone().multiply(shield.quaternion).invert(),
    );
    const roll = Math.atan2(-up.x, up.y);
    if (Math.abs(roll) < 1e-3) return;
    shield.quaternion.multiply(new Quaternion().setFromAxisAngle(Z, roll));
  }

  /** The forearm takes its part in a turned hand, or the sleeve would be wrung at the wrist. */
  private twist(lower: Rest, hand: Rest, hold: Quaternion): void {
    const forearm = this.now.get(lower.bone)!;
    const turn = forearm.clone().multiply(hand.own).invert().multiply(hold);
    const axis = Y.clone().applyQuaternion(hand.own.clone().invert());
    let angle = 2 * Math.atan2(turn.x * axis.x + turn.y * axis.y + turn.z * axis.z, turn.w);
    if (angle > Math.PI) angle -= 2 * Math.PI;
    if (angle < -Math.PI) angle += 2 * Math.PI;
    const share = new Quaternion().setFromAxisAngle(Y, angle * FOREARM_TWIST);
    this.put(lower, forearm.clone().multiply(share));
  }

  private curl(side: Side, arm: StanceArm, palm: Vector3): void {
    for (const finger of FINGERS) {
      for (const joint of [1, 2, 3] as const) {
        const rest = this.rests.get(`${finger}_0${joint}_${side}`);
        if (!rest) continue;
        const along = Y.clone().applyQuaternion(rest.turn);
        const axis = along.cross(palm).normalize().applyQuaternion(rest.turn.clone().invert());
        rest.bone.quaternion
          .copy(rest.own)
          .multiply(
            new Quaternion().setFromAxisAngle(axis, MathUtils.degToRad(arm.curl[joint - 1]!)),
          );
      }
    }
  }

  /** Out of the palm, in the rest pose. */
  private palmOf(side: Side): Vector3 {
    const hand = this.rests.get(`hand_${side}`)!;
    return new Vector3(side === 'l' ? 1 : -1, 0, 0).applyQuaternion(hand.turn);
  }

  /** A staff stands on the ground: it slides through the hand until its foot is there. */
  private plantStaff(): void {
    const arm = this.stance.arms.r;
    const hand = this.rests.get('hand_r')?.bone;
    const staff = arm.planted && arm.held && hand ? heldIn(hand) : undefined;
    if (!staff) return;
    if (arm.grip) {
      staff.position.set(...arm.grip.at);
      // From the little finger to the thumb, not along the fingers as a hanging arm carries it.
      staff.quaternion
        .setFromAxisAngle(X, Math.PI / 2)
        .multiply(new Quaternion().setFromAxisAngle(Y, MathUtils.degToRad(arm.grip.spin)));
    }
    let foot = Infinity;
    staff.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      const mesh = node as Mesh;
      mesh.geometry.computeBoundingBox();
      foot = Math.min(foot, mesh.geometry.boundingBox?.min.y ?? Infinity);
    });
    if (!Number.isFinite(foot)) return;
    const lift = -foot * staff.scale.y - arm.wrist[1] / new Vector3(...arm.held!).normalize().y;
    staff.position.addScaledVector(Y.clone().applyQuaternion(staff.quaternion), lift);
    this.staff = { thing: staff, at: staff.position.clone() };
  }

  private placePelvis({ bone }: Rest, at: Vector3): void {
    const parent = bone.parent;
    if (!parent) return;
    const [turn, from] = [new Quaternion(), new Vector3()];
    for (let node: Object3D | null = parent; node && node !== this.object; node = node.parent) {
      turn.premultiply(node.quaternion);
      from.multiply(node.scale).applyQuaternion(node.quaternion).add(node.position);
    }
    bone.position.copy(at).sub(from).applyQuaternion(turn.invert()).divideScalar(this.pelvisScale);
  }

  private put({ bone }: Rest, turn: Quaternion): void {
    this.now.set(bone, turn);
    bone.quaternion.copy(this.turnNow(bone.parent).clone().invert().multiply(turn));
  }

  private turnNow(bone: Object3D | null): Quaternion {
    if (!bone || bone === this.object) return new Quaternion();
    return this.now.get(bone) ?? this.turnNow(bone.parent).clone().multiply(bone.quaternion);
  }

  private placeOf(bone: Object3D): Vector3 {
    const at = new Vector3();
    for (let node: Object3D | null = bone; node && node !== this.object; node = node.parent) {
      at.multiply(node.scale).applyQuaternion(node.quaternion).add(node.position);
    }
    return at;
  }

  private scaleOf(bone: Object3D): number {
    let scale = 1;
    for (let node = bone.parent; node && node !== this.object; node = node.parent)
      scale *= node.scale.x;
    return scale;
  }
}

const heldIn = (hand: Object3D): Object3D | undefined =>
  hand.children.find((child) => child.userData.held === true);
