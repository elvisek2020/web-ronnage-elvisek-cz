/**
 * M4.16 (docs/milestones/M4.16.md §T): what Tab selects. Pure: the world view gives the creatures with
 * their place on the screen, `App.tabTarget` the time.
 */

/** A creature Tab may choose. */
export interface TabCandidate {
  id: number;
  x: number;
  z: number;
  dead: boolean;
  /** Its auto-attack target is the own character (`MobState.targetId`). */
  attacksMe: boolean;
  /** D1: a friend of the own bond in sight has it for a target: together they strike the same one. */
  hunted?: boolean;
  /**
   * It is in the picture and no HUD window covers its body (centre of the body inside the canvas, in
   * front of the camera, outside every `OccluderRect`).
   */
  visible: boolean;
}

/** Tab only considers creatures within this distance (m) of the own character. */
export const TAB_RANGE_M = 40;
/** A press this soon (ms) after the last one goes on to the next creature. */
export const TAB_CYCLE_MS = 3000;
/**
 * What the direction is worth: a creature at the side of the view (90° from the camera's forward) counts
 * as this much farther, in between with (1 − cos) of the angle.
 */
export const TAB_SIDE_FACTOR = 1;

/** A rectangle over the picture in the same pixels (`OccluderRect` of ui/hud-occluders.ts). */
export interface CoverRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * Is a projected point (normalised device coordinates; `z` > 1 = behind the camera) in the picture and
 * under none of the HUD rectangles?
 */
export function inPicture(
  ndc: { readonly x: number; readonly y: number; readonly z: number },
  width: number,
  height: number,
  covers: readonly CoverRect[],
): boolean {
  if (!(ndc.z <= 1 && Math.abs(ndc.x) <= 1 && Math.abs(ndc.y) <= 1)) return false;
  const x = ((ndc.x + 1) / 2) * width;
  const y = ((1 - ndc.y) / 2) * height;
  return !covers.some((c) => x >= c.left && x <= c.right && y >= c.top && y <= c.bottom);
}

export interface TabView {
  self: { x: number; z: number };
  /** Camera forward on the ground, unit length. */
  forward: { x: number; z: number };
}

/**
 * All candidates in the order Tab takes them: visible attackers, those a friend is after, visible others, then (only when nothing
 * is visible) the same three out of the picture. Inside a group: distance × (1 + side), ties by id.
 * Dead ones and those beyond `TAB_RANGE_M` are left out.
 */
export function tabOrder(candidates: Iterable<TabCandidate>, view: TabView): number[] {
  const near: { id: number; group: number; score: number }[] = [];
  for (const { id, x, z, dead, attacksMe, hunted, visible } of candidates) {
    const dx = x - view.self.x;
    const dz = z - view.self.z;
    const distance = Math.hypot(dx, dz);
    if (dead || !(distance <= TAB_RANGE_M)) continue;
    const cos = distance > 0 ? (dx * view.forward.x + dz * view.forward.z) / distance : 1;
    near.push({
      id,
      group: (visible ? 0 : 3) + (attacksMe ? 0 : hunted ? 1 : 2),
      score: distance * (1 + TAB_SIDE_FACTOR * (1 - cos)),
    });
  }
  const seen = near.some(({ group }) => group < 3);
  return near
    .filter(({ group }) => !seen || group < 3)
    .sort((a, b) => a.group - b.group || a.score - b.score || a.id - b.id)
    .map(({ id }) => id);
}

/** Who attacks the own character, in the order of `tabOrder`; `without` = dead already, whatever the state says. */
export function attackerOrder(
  candidates: Iterable<TabCandidate>,
  view: TabView,
  without: { has(id: number): boolean },
): number[] {
  return tabOrder(
    [...candidates].filter(({ id, attacksMe }) => attacksMe && !without.has(id)),
    view,
  );
}

/** Tab pressed this soon (ms) after the game has chosen the next attacker itself was meant for just that one. */
export const TAB_PICKED_MS = 600;
/** The answer to the attack on him is surely here by then (ms). */
const PICK_LATE_MS = 2000;

/** The presses of one player: which creatures this round has already shown. */
export class TabCycle {
  private lastMs = Number.NEGATIVE_INFINITY;
  /** Chosen for the player (`features/combat/next-target.ts`), until his next press. */
  private pick: { readonly id: number; readonly atMs: number } | null = null;
  private pickedAtMs = Number.NEGATIVE_INFINITY;
  private readonly shown = new Set<number>();

  /**
   * The creature to select, null = nothing to choose. The first press takes the best one that is not
   * selected already; quick further presses go down the order of NOW, so creatures that move, come or
   * die never make it skip or repeat one; after the last it starts again.
   */
  next(
    candidates: Iterable<TabCandidate>,
    view: TabView,
    current: number | null,
    nowMs: number,
  ): number | null {
    const { pick } = this;
    this.pick = null;
    if (nowMs - this.lastMs > TAB_CYCLE_MS) this.shown.clear();
    this.lastMs = nowMs;
    if (pick && pick.id === current && nowMs - pick.atMs < TAB_PICKED_MS) {
      this.shown.add(current);
      return current;
    }
    if (current !== null) this.shown.add(current);
    const order = tabOrder(candidates, view);
    let id = order.find((entry) => !this.shown.has(entry));
    if (id === undefined) {
      this.shown.clear();
      id = order.find((entry) => entry !== current) ?? order[0];
    }
    if (id === undefined) return null;
    this.shown.add(id);
    return id;
  }

  /** The game has selected `id` itself. */
  picked(id: number, nowMs: number): void {
    this.pick = { id, atMs: nowMs };
    this.pickedAtMs = nowMs;
  }

  /** The server refuses an attack because its target is dead: the game had begun it itself, a moment too late. */
  missed({ reason }: { readonly reason: string }, nowMs = performance.now()): boolean {
    return reason === 'target_dead' && nowMs - this.pickedAtMs < PICK_LATE_MS;
  }

  /** New world visit. */
  reset(): void {
    this.pick = null;
    this.pickedAtMs = Number.NEGATIVE_INFINITY;
    this.shown.clear();
    this.lastMs = Number.NEGATIVE_INFINITY;
  }
}
