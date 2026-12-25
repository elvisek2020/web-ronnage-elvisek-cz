/**
 * The way to a totem of the hall of fame (docs/modules/client-fame.md): a click or the key opens the window at
 * once when it is within reach, from farther the character first walks up beside it, exactly like to a quest object
 * (`input/quest-use-intent.ts`): any other own intent forgets the walk. The rules of the key and of leaving are those
 * of talking to a person. No DOM, no messages of its own.
 */
import type { CollisionGrid } from '@ronnage/shared';
import type { CombatEventMessage } from '@ronnage/protocol';
import type { IntentKind } from '../host/intents';
import { QuestUseIntent } from '../input/quest-use-intent';
import type { GroundPoint } from '../npc/contracts';
import { mapWalkPoint } from '../npc/map-walk';
import { nearestTotem, type FameTotem } from './totems';

/** Ranges of the people (`balance.npc`), for a build without their guide. */
export const TOTEM_RANGES = { talkRangeM: 2.5, promptRangeM: 5, leaveRangeM: 6 } as const;
/** How far from the middle of the post the character stops (m): before the foot, well inside the reach. */
export const BESIDE_M = 1.5;

export interface TotemVisitDeps {
  readonly ranges: {
    readonly talkRangeM: number;
    readonly promptRangeM: number;
    readonly leaveRangeM: number;
  };
  totems(): readonly FameTotem[];
  self(): GroundPoint | null;
  grid(): CollisionGrid | null;
  /** The key may mean more than picking up: alive, no window, no own drop at hand. */
  keyFree(): boolean;
  /** Blows fell a moment ago: the key belongs to the fight, a click says why nothing opens. */
  fighting(): boolean;
  /** A quest object in reach or a person at hand: the key belongs to them. */
  taken(): boolean;
  /** The nearest quest object whose label shows; the nearer thing of the two gets the key. */
  objectInSight(): GroundPoint | null;
  /** Any drop the pickup key could go for. */
  dropNear(): boolean;
  /** Ordinary `move_to`; false = refused locally (seated: „Nejdřív vstaň“ was shown). */
  moveTo(x: number, z: number): boolean;
  /** Opens the window; `walked` = the character came here for it. */
  open(totem: FameTotem, walked: boolean): void;
  /** The window at the totem is open; `close` when the character left. */
  isOpen(): boolean;
  close(): void;
}

/** Own intents that close the window at once: a fight and a journey. Whoever only walks a few steps reads on. */
export const ENDS_READING: ReadonlySet<IntentKind> = new Set([
  'attack',
  'skill',
  'skill_walk',
  'travel',
]);

const metres = (a: GroundPoint, b: GroundPoint) => Math.hypot(a.x - b.x, a.z - b.z);

/**
 * Whether these blows end the reading, like a talk (`packages/sim/src/modules/npc/subscriptions.ts`): `attacked` = the
 * character was struck, also by a miss (never whoever cannot be hurt, the test mode of the staff), `action` = its own
 * blow on somebody; the ticks of its older spells and healing do not count. Pure.
 */
export function readingEnds(
  events: readonly Pick<CombatEventMessage, 'src' | 'dst' | 'heal' | 'periodic'>[],
  selfId: number | null,
  unhurt: boolean,
): 'attacked' | 'action' | null {
  if (selfId === null) return null;
  const blows = events.filter(({ heal }) => heal !== true);
  if (!unhurt && blows.some(({ dst }) => dst === selfId)) return 'attacked';
  const own = blows.some(
    ({ src, dst, periodic }) => src === selfId && dst !== selfId && periodic !== true,
  );
  return own ? 'action' : null;
}

/** Where to stand at a totem: on the side the character comes from, else the nearest open ground. Pure. */
export function besideTotem(
  totem: FameTotem,
  from: GroundPoint,
  grid: CollisionGrid | null,
): GroundPoint {
  const away = metres(totem, from) || 1;
  const at = {
    x: totem.x + ((from.x - totem.x) / away) * BESIDE_M,
    z: totem.z + ((from.z - totem.z) / away) * BESIDE_M,
  };
  if (!grid) return at;
  const cell = Math.floor(at.z / grid.cellSize) * grid.cols + Math.floor(at.x / grid.cellSize);
  return grid.blocked[cell] === 0 ? at : mapWalkPoint(totem, [], grid, from);
}

export class TotemVisit {
  private readonly intent: QuestUseIntent;
  private openAt: FameTotem | null = null;
  /** `moveTo` is an own intent like any other: it must not cancel the walk it starts. */
  private starting = false;

  constructor(private readonly deps: TotemVisitDeps) {
    this.intent = new QuestUseIntent(deps.ranges.talkRangeM);
  }

  /** The totem the key would open now (its name shows the key), null = none. */
  atHand(): FameTotem | null {
    const { deps } = this;
    const self = deps.self();
    const totem = self && nearestTotem(deps.totems(), self, deps.ranges.promptRangeM);
    if (!self || !totem || !deps.keyFree() || deps.fighting() || deps.taken()) return null;
    const object = deps.objectInSight();
    return object && metres(object, self) < metres(totem, self) ? null : totem;
  }

  /** The key pressed at a totem in a fight: it says why nothing opens, unless there is something to pick up. */
  refusedInFight(): boolean {
    const { deps } = this;
    const self = deps.self();
    return (
      self !== null &&
      deps.fighting() &&
      deps.keyFree() &&
      !deps.taken() &&
      deps.objectInSight() === null &&
      !deps.dropNear() &&
      nearestTotem(deps.totems(), self, deps.ranges.talkRangeM) !== null
    );
  }

  /** Click or key: opens it within reach, else walks up beside it first. */
  interact(totem: FameTotem): void {
    const { deps } = this;
    const self = deps.self();
    if (!self || (deps.isOpen() && this.openAt?.index === totem.index)) return;
    const plan = this.intent.plan(pointOf(totem), self, performance.now());
    if (plan === 'use') this.arrive(totem, false);
    if (plan !== 'walk') return;
    const { x, z } = besideTotem(totem, self, deps.grid());
    this.starting = true;
    const sent = deps.moveTo(x, z);
    this.starting = false;
    if (sent) this.intent.walk(pointOf(totem));
  }

  /** Every frame: the walk arrived, or the character went away from the open window. */
  update(): void {
    const { deps } = this;
    const self = deps.self();
    if (!self) return;
    if (this.openAt && !deps.isOpen()) this.openAt = null;
    if (this.openAt && metres(this.openAt, self) > deps.ranges.leaveRangeM) deps.close();
    const point = this.intent.arrived(self, performance.now());
    const totem = point && deps.totems().find(({ index }) => index === point.index);
    if (totem) this.arrive(totem, true);
  }

  /** Any other own intent (walk, steer, attack, stop, cast, talk): the walk to a totem is over. */
  cancelIntent(): void {
    if (!this.starting) this.intent.cancel();
  }

  private arrive(totem: FameTotem, walked: boolean): void {
    this.intent.sent(performance.now());
    this.openAt = totem;
    this.deps.open(totem, walked);
  }
}

const pointOf = ({ index, x, z }: FameTotem) => ({ objectId: 'fame_totem', index, x, z });
