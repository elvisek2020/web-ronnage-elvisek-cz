/**
 * How a new character stands in front of its player (`presence.ts`): by what it holds and by its body. Space of the
 * figure: x to its left, y up, z ahead; metres and degrees. Only the lobby and the window „Postava“ use it.
 */
type Point = readonly [number, number, number];
/** Pitch (forward), yaw (to its left), roll (to its left). */
type Turn = readonly [number, number, number];

export interface StanceLeg {
  /** Ankle over the ground plan: x, z. */
  readonly at: readonly [number, number];
  /** Toes to its left (deg). */
  readonly toes: number;
  /** Heel off the ground (m). */
  readonly heel?: number;
}

interface ArmPlace {
  readonly wrist: Point;
  readonly elbow: Point;
  readonly held?: Point;
}

export interface StanceArm {
  /** From the shoulder joint; `planted` = from the ground under the figure (a staff stands on it). */
  readonly wrist: Point;
  readonly planted?: boolean;
  readonly elbow: Point;
  /** Absent = the hand goes on from the forearm. */
  readonly fingers?: Point;
  readonly palm: Point;
  /**
   * Direction of the long axis of what the hand holds; then `palm` does not matter. The hand of a `planted` arm bends for
   * it, another one goes on straight from the forearm and only turns towards it.
   */
  readonly held?: Point;
  /** It lies across the palm: where (space of the hand) and how far it is turned about its long axis (deg). */
  readonly grip?: { readonly at: Point; readonly spin: number };
  /** What it holds has a point that belongs down (a shield): turned upright about its own face. */
  readonly upright?: boolean;
  /** Where the hand is while somebody looks at the face from close by: what it holds sinks out of the picture. */
  readonly near?: ArmPlace;
  /** Where it is in a narrow picture (the window „Postava“): a long weapon would leave it. */
  readonly slim?: ArmPlace;
  /** Close by, a staff also slips down through the hand (m): its head would stand behind the title and before the face. */
  readonly slips?: number;
  /** Bend of the three joints of every finger (deg). */
  readonly curl: Point;
  /** Shoulder down (deg). */
  readonly drop: number;
}

const between = (from: Point, to: Point, share: number): Point => [
  from[0] + (to[0] - from[0]) * share,
  from[1] + (to[1] - from[1]) * share,
  from[2] + (to[2] - from[2]) * share,
];

/** The arm on its way (`share` 0–1) to where it rests for a portrait. Pure. */
export function armNear(arm: StanceArm, share: number): StanceArm {
  const { near } = arm;
  if (!near || share <= 0) return arm;
  return {
    ...arm,
    wrist: between(arm.wrist, near.wrist, share),
    elbow: between(arm.elbow, near.elbow, share),
    ...(arm.held && near.held ? { held: between(arm.held, near.held, share) } : {}),
  };
}

/** The stance for a narrow picture. Pure. */
export function slimmer(stance: Stance): Stance {
  const { r } = stance.arms;
  return r.slim ? { ...stance, arms: { ...stance.arms, r: { ...r, ...r.slim } } } : stance;
}

export interface Stance {
  /** Middle of the hips from the middle of the feet (m), and how much lower than straight legs. */
  readonly hips: readonly [number, number];
  readonly low: number;
  readonly pelvis: Turn;
  readonly chest: Turn;
  readonly legs: { readonly l: StanceLeg; readonly r: StanceLeg };
  readonly arms: { readonly l: StanceArm; readonly r: StanceArm };
}

const GRIP: Point = [62, 78, 48];
const LOOSE: Point = [16, 26, 18];

/** Weight on the right leg, the shield low at the left thigh, the weapon raised beside the shoulder and well away from the face. */
const WARDEN: Stance = {
  hips: [-0.042, -0.01],
  low: 0.012,
  pelvis: [-2, -8, 4.2],
  chest: [-5.5, 5, -4],
  legs: { l: { at: [0.155, 0.1], toes: 27 }, r: { at: [-0.12, -0.07], toes: -20 } },
  arms: {
    l: {
      wrist: [0.2, -0.44, 0.13],
      elbow: [0.8, 0, -0.8],
      palm: [-0.2, 0, -1],
      upright: true,
      near: { wrist: [0.2, -0.5, 0.06], elbow: [0.8, 0, -0.8] },
      curl: GRIP,
      drop: 5,
    },
    r: {
      wrist: [-0.22, -0.2, 0.2],
      elbow: [-0.7, -1, -0.25],
      palm: [1, 0, 0],
      held: [-0.55, 0.75, -0.35],
      slim: { wrist: [-0.14, -0.18, 0.25], elbow: [-0.7, -1, -0.25], held: [-0.18, 0.85, -0.5] },
      near: { wrist: [-0.16, -0.47, 0.1], elbow: [-0.7, 0, -0.7], held: [-0.3, -0.1, 0.9] },
      curl: GRIP,
      drop: 3,
    },
  },
};

/** Weight on the left leg, one hand on the staff that stands on the ground, the other one free. */
const MAGE: Stance = {
  hips: [0.038, 0.012],
  low: 0.01,
  pelvis: [-1, 6, -4],
  chest: [-4.5, -6, 3],
  legs: { l: { at: [0.1, -0.02], toes: 14 }, r: { at: [-0.14, 0.035], toes: -26 } },
  arms: {
    l: {
      wrist: [0.11, -0.47, 0.06],
      elbow: [0.5, 0, -1],
      palm: [-0.9, 0, -0.35],
      curl: LOOSE,
      drop: 7,
    },
    r: {
      wrist: [-0.39, 1.17, 0.19],
      planted: true,
      elbow: [-0.35, -1, -0.5],
      palm: [1, 0, 0],
      held: [-0.06, 1, -0.02],
      grip: { at: [-0.032, 0.085, 0.01], spin: 200 },
      near: { wrist: [-0.37, 0.95, 0.16], elbow: [-0.5, -0.6, -0.8], held: [-0.12, 1, -0.02] },
      slips: 0.75,
      curl: GRIP,
      drop: 4,
    },
  },
};

const closer = (leg: StanceLeg, share: number): StanceLeg => ({
  ...leg,
  at: [leg.at[0] * share, leg.at[1]],
});

/** The woman of the pack has narrower hips and shoulders: the same stance with the feet nearer together. */
const narrower = (stance: Stance): Stance => ({
  ...stance,
  legs: { l: closer(stance.legs.l, 0.86), r: closer(stance.legs.r, 0.86) },
  arms: { ...stance.arms, r: shorterHand(stance.arms.r) },
});

const shorterHand = (arm: StanceArm): StanceArm =>
  arm.grip
    ? { ...arm, grip: { ...arm.grip, at: [arm.grip.at[0], arm.grip.at[1] * 0.7, arm.grip.at[2]] } }
    : arm;

export const STANCES: Readonly<
  Record<'attack_melee' | 'attack_cast', Readonly<Record<string, Stance>>>
> = {
  attack_melee: { sturdy: WARDEN, slender: narrower(WARDEN) },
  attack_cast: { sturdy: MAGE, slender: narrower(MAGE) },
};
