/**
 * M6.1 (docs/milestones/M6.1.md §9.6): everything the quests change in the 3D world, one function for
 * the app: marks above heads, lozenges on wanted creatures, the objects with the walk to them, the
 * light of the watch, the celebration and two moments with the camera. It follows the store by
 * itself; the parts live in `WorldView` and end with `dispose`.
 */
import { QuestUseIntent } from '../input/quest-use-intent';
import type { NpcMark } from '../npc/contracts';
import type { AttachQuestWorld, QuestObjectRef, QuestWorld } from '../quests/contracts';
import { LABEL_VIEW_M } from './quest-objects';
import type { WorldView } from './world-view';
import { PICK_IDS } from './pick-ids';

/** Reach before the catalog is there (nothing can be used then anyway). */
const DEFAULT_REACH_M = 3;
/** After this quest the beacon on the watch burns turquoise for the character. */
const BEACON_QUEST = 'quest.black_watch';
/** The store follows the end of the channel in the same tick; a moment waits for it this long (s). */
const MOMENT_DELAY_S = 0.35;
/** A channel this far past its end lost its answer (ms). */
const STALE_MS = 1_500;

/** One framing: the direction the camera looks (0 = +z, 90 = +x), its tilt and distance. */
interface Framing {
  readonly lookDeg: number;
  readonly tiltDeg: number;
  readonly distanceM: number;
}
/** What the camera shows when the last point of an object was used. */
interface Moment {
  readonly seconds: number;
  /** The stones answer with their beams. */
  readonly stones: boolean;
  /** Every point is worth its look, not only the last one. */
  readonly each?: true;
  /** Chosen in the scene, one per point of the object. */
  readonly views: readonly Framing[];
}
export const QUEST_MOMENTS: Readonly<Record<string, Moment>> = {
  // Through the arch to the watch: „řekni mi všechno, co uvidíš“.
  arch_keystone: {
    seconds: 7.5,
    stones: false,
    views: [{ lookDeg: 144, tiltDeg: 3, distanceM: 40 }],
  },
  // Out of the crater, where the way in opens to the watch and the stones behind it.
  cauldron_heart: {
    seconds: 8,
    stones: true,
    views: [
      { lookDeg: 205, tiltDeg: 4, distanceM: 24 },
      { lookDeg: 222, tiltDeg: 4, distanceM: 14 },
      { lookDeg: 210, tiltDeg: 4, distanceM: 30 },
    ],
  },
  // R2.4: the things of Eliáš lie in the fire: the watch over it, the mountains behind, and all the stones of the land answer.
  hlaska_bowl: {
    seconds: 8.5,
    stones: true,
    views: [{ lookDeg: 215, tiltDeg: 6, distanceM: 12.5 }],
  },
  // P2: from each lantern on the mound of Brodec to the south, where a light walks over the sand (`features/lights`).
  brodec_lookout: {
    seconds: 7,
    stones: false,
    each: true,
    views: [
      { lookDeg: 12, tiltDeg: 8, distanceM: 16 },
      { lookDeg: 352, tiltDeg: 8, distanceM: 16 },
      { lookDeg: 338, tiltDeg: 8, distanceM: 14 },
    ],
  },
};

/** The parts of the world view quests work with (tests pass a fake). */
export type QuestWorldHost = Pick<
  WorldView,
  | 'npcs'
  | 'questObjects'
  | 'setQuestSpot'
  | 'questKeyFree'
  | 'setUsing'
  | 'setWantedMobs'
  | 'setBeacon'
  | 'callStones'
  | 'celebrate'
  | 'rig'
>;

const NOTHING: QuestWorld = {
  update: () => {},
  nearest: () => null,
  inSight: () => null,
  refOfPickId: () => null,
  interact: () => {},
  cancelIntent: () => {},
  onUseState: () => {},
  reset: () => {},
  onCompleted: () => {},
  dispose: () => {},
};

function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export const attachQuestWorld: AttachQuestWorld<QuestWorldHost | null> = (world, deps) => {
  if (!world) return NOTHING;
  const { store } = deps;
  const objects = world.questObjects;
  const calm = reducedMotion();
  const reach = store.catalog?.rules.use_radius_m ?? DEFAULT_REACH_M;
  let intent = new QuestUseIntent(reach);
  let reachM = reach;
  let marked = new Set<string>();
  /** The channel that runs, by object. */
  let using: string | null = null;
  /** Which point of it. */
  let usingIndex = 0;
  /** Its end is overdue after this moment (`performance.now()`). */
  let usingUntilMs = 0;
  let moment: { objectId: string; index: number; inS: number } | null = null;
  let walking = false;
  let vista = false;

  const sync = () => {
    // While the log is closed for a moment (a quick return) the last picture stays.
    if (store.who() === null) return;
    const radius = store.catalog?.rules.use_radius_m ?? DEFAULT_REACH_M;
    if (radius !== reachM) {
      reachM = radius;
      intent = new QuestUseIntent(radius);
    }
    const now = new Set<string>();
    for (const npcId of world.npcs.ids()) {
      const mark = store.markOf(npcId);
      // „Later“ is no mark in the world: the row „Od úrovně N“ in the dialogue says it.
      if (!mark || mark.trivial || mark.kind === 'done' || mark.kind === 'soon') continue;
      now.add(npcId);
      world.npcs.setMarker(npcId, mark.kind satisfies NpcMark);
    }
    for (const npcId of marked) if (!now.has(npcId)) world.npcs.setMarker(npcId, 'none');
    marked = now;
    world.setWantedMobs(store.wantedMobs());
    objects.setObjects(store.openObjects());
    world.setBeacon(store.isDone(BEACON_QUEST));
  };
  const unsubscribe = store.subscribe(sync);
  sync();

  const use = (ref: QuestObjectRef) => {
    if (deps.sendUse(ref.objectId)) intent.sent(performance.now());
  };

  /** Any key or click gives the view back. */
  const release = () => {
    if (!vista) return;
    vista = false;
    world.rig.endVista();
  };
  const inputs = ['keydown', 'pointerdown', 'wheel'] as const;
  if (typeof window !== 'undefined') {
    for (const type of inputs)
      window.addEventListener(type, release, { capture: true, passive: true });
  }

  const play = (objectId: string, index: number) => {
    const scene = QUEST_MOMENTS[objectId];
    // Most of the time only the last point of the object is worth a look.
    if (!scene) return;
    if (!scene.each && store.openObjects().some((open) => open.objectId === objectId)) return;
    if (scene.stones) world.callStones();
    const view = scene.views[index] ?? scene.views[0];
    if (calm || !view) return;
    world.rig.playVista(view.lookDeg, view.tiltDeg, view.distanceM, scene.seconds);
    vista = true;
  };

  const stopUsing = () => {
    using = null;
    world.setUsing(false);
    objects.setActive(null, null);
  };

  /** What the key would use now: the nearest object in reach, after an own drop and before people. */
  const within = (radiusM: number): QuestObjectRef | null => {
    const self = deps.self();
    return self && using === null && world.questKeyFree() ? objects.nearest(self, radiusM) : null;
  };
  const atHand = () => within(reachM);
  world.setQuestSpot(atHand);

  return {
    update(dtS) {
      const self = deps.self();
      if (moment) {
        moment.inS -= dtS;
        if (moment.inS <= 0) {
          const { objectId, index } = moment;
          moment = null;
          play(objectId, index);
        }
      }
      if (vista && !world.rig.vistaActive) vista = false;
      if (using !== null && performance.now() > usingUntilMs) stopUsing();
      if (!self || using !== null) return;
      const point = intent.arrived(self, performance.now());
      if (point) use(point);
    },
    nearest: atHand,
    inSight: () => within(LABEL_VIEW_M),
    refOfPickId: (id) => (PICK_IDS.questObject.indexOf(id) === null ? null : objects.refOf(id)),
    interact(ref) {
      const self = deps.self();
      if (!self || using === ref.objectId) return;
      const plan = intent.plan(ref, self, performance.now());
      if (plan === 'use') use(ref);
      if (plan !== 'walk') return;
      // `moveTo` is an own intent like any other: it must not cancel the walk it starts.
      walking = true;
      const sent = deps.moveTo(ref.x, ref.z);
      walking = false;
      if (sent) intent.walk(ref);
    },
    cancelIntent() {
      if (!walking) intent.cancel();
    },
    onUseState({ objectId, reason, remainingMs }) {
      if (reason === 'done' && using !== null) {
        objects.used(using, usingIndex, performance.now());
        if (QUEST_MOMENTS[using])
          moment = { objectId: using, index: usingIndex, inS: MOMENT_DELAY_S };
      }
      if (objectId === null) {
        stopUsing();
        return;
      }
      using = objectId;
      usingUntilMs = performance.now() + remainingMs + STALE_MS;
      intent.cancel();
      const ref = objects.nearestOf(objectId, deps.self());
      usingIndex = ref?.index ?? 0;
      world.setUsing(true, ref && objects.placeOf(ref));
      objects.setActive(objectId, deps.self());
    },
    reset() {
      moment = null;
      intent.cancel();
      stopUsing();
    },
    onCompleted() {
      world.celebrate();
    },
    dispose() {
      unsubscribe();
      world.setQuestSpot(null);
      if (typeof window !== 'undefined') {
        for (const type of inputs) window.removeEventListener(type, release, { capture: true });
      }
      intent.cancel();
      for (const npcId of marked) world.npcs.setMarker(npcId, 'none');
      world.setWantedMobs(new Set());
      world.setBeacon(false);
      objects.leave();
      if (vista) world.rig.cancelVista();
    },
  };
};
