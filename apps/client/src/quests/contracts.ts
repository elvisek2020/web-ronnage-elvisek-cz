/**
 * M6.1 step 0 (docs/milestones/M6.1.md §9, §14): FROZEN interfaces between the quest store and windows
 * (W4: `quests/**`, `ui/quests/**`, `app.ts`) and everything that draws quests in the world and on the
 * maps (W5: `render/quest-*.ts`, minimap, compass, atlas). Types and tiny pure helpers only; changes go
 * through the integrator. The people, the dialogue window and the trade window are extended through
 * `npc/contracts.ts` of M6 (`NpcLayer.setMarker`, `DialogueExtension`, `NeededItems`).
 */
import type { QuestCatalog, QuestObjectModel } from '@ronnage/content-schema';
import type { QuestCompletedMessage, QuestUseStateMessage } from '@ronnage/protocol';
import type { QuestMarkKind, QuestNpcMark, QuestWho } from '@ronnage/shared';
import type { GroundPoint } from '../npc/contracts';

// --- store (W4, `quests/quest-store.ts`) ----------------------------------------------------------

/**
 * Where a quest goes on (`quests/quest-target.ts`): the hand-in person when it is ready, else
 * `hintToward` (`@ronnage/content-schema`) of the first unfinished objective, for `use` among the points
 * not used yet. Null = nothing to point at.
 */
export interface QuestTarget {
  questId: string;
  /** Centre of the circle or rectangle, or the point itself. */
  x: number;
  z: number;
  /** Shape on the maps; a point has none. */
  area:
    | { shape: 'circle'; radius: number }
    | { shape: 'rect'; x: number; z: number; width: number; depth: number }
    | null;
  /** Localised words of the place or person. */
  label: string;
  /** Localised words of what to do there („Natrhej mateřídoušku“, „Vrať se: …“). */
  goal: string;
  ready: boolean;
  /** M4.18: the rare creature of a hunt stands there now (star on the maps, moves on). */
  rare?: true;
}

/** M4.18 (docs/milestones/M4.18.md §4): a running quest that waits for a rare creature. */
export interface QuestHuntView {
  questId: string;
  objectiveId: string;
  mobId: string;
  /** Localised name of the creature. */
  name: string;
  /** Ordinary creatures of its ground beaten since it came last. */
  kills: number;
  /** After so many it comes at the latest. */
  after: number;
  /** Where it is now, null = it has not come yet. */
  at: GroundPoint | null;
}

/** One line of the tracker: a tracked quest, or the next step of the story when nothing is tracked. */
export interface QuestLead {
  readonly questId: string;
  /** The same drawing as in the tracker, the list and above the person. */
  readonly kind: QuestMarkKind;
  /** Where it goes on: like `targetOf`, for a quest nobody took yet its giver. */
  target(from: GroundPoint): QuestTarget | null;
}

/** One object the character needs right now (current stage, still open). */
export interface OpenQuestObject {
  questId: string;
  objectiveId: string;
  objectId: string;
  model: QuestObjectModel;
  /** Localised words of the objective („Natrhej mateřídoušku“). */
  label: string;
  /** Points not used yet, with their index in the content. */
  points: readonly (GroundPoint & { readonly index: number })[];
}

/**
 * The own quest log joined with the catalog, bag, level and class. All views are recomputed on a change
 * and cached (never per frame); the returned objects are the same until the next notification.
 */
export interface QuestStore {
  /** Null for a build without quests: every view is empty then. */
  readonly catalog: QuestCatalog | null;
  /** Null until the first `quest_log` with `available`, and while the log is closed. */
  who(): QuestWho | null;
  /** Pieces in the bag (`bag:*` places only). */
  bagCount(itemId: string): number;
  /** Mark of a person; null = none. The world skips `trivial` ones, the atlas has a switch. */
  markOf(npcId: string): QuestNpcMark | null;
  /** Tracked quests, at most `MAX_TRACKED`, in the order of the tracker. */
  tracked(): readonly string[];
  /**
   * What the tracker lists, in its order: the maps and the compass point at the first one the character
   * does not stand at. Without a tracked quest the next step of the story, when it can be done now.
   */
  leads(): readonly QuestLead[];
  /** From the own position, so ask when it moved noticeably (at most twice a second). */
  targetOf(questId: string, from: GroundPoint): QuestTarget | null;
  /** Objects of all running quests, tracked or not. */
  openObjects(): readonly OpenQuestObject[];
  /** Mob templates a tracked quest still wants (lozenge before the name). */
  wantedMobs(): ReadonlySet<string>;
  isDone(questId: string): boolean;
  /** M4.18: rare hunts of all running quests, tracked or not; `at` is the place of this moment. */
  hunts?(): readonly QuestHuntView[];
  /** After every change of any view; returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

// --- world (W5, `render/quest-world.ts`) ----------------------------------------------------------

/** One point the character can use, under the pointer or near by. */
export interface QuestObjectRef {
  objectId: string;
  index: number;
  x: number;
  z: number;
}

/** What `app.ts` gives to `attachQuestWorld`. */
export interface QuestWorldDeps {
  store: QuestStore;
  /** Own ground position, null outside the world. */
  self(): GroundPoint | null;
  /** Ordinary `move_to`; false = refused locally (seated: „Nejdřív vstaň“ was shown). */
  moveTo(x: number, z: number): boolean;
  /** Sends `quest_use`; false = not connected or over the rate limit. */
  sendUse(objectId: string): boolean;
}

/**
 * Marks above heads, quest objects, use intent, camera moments and celebration. Created when the world
 * is entered, disposed when it is left.
 */
export interface QuestWorld {
  /** Every frame (distances at most 4× per second). */
  update(dtS: number): void;
  /** Nearest usable object within `rules.use_radius_m` (key `G`, after the own drop and before NPCs). */
  nearest(): QuestObjectRef | null;
  /** The same as far as its label shows: `G` walks there when nobody and nothing is nearer. */
  inSight(): QuestObjectRef | null;
  /** The object behind a pick id of `questObjectPickId`, null when it is gone. */
  refOfPickId(id: number): QuestObjectRef | null;
  /** Click or `G`: uses it at once within reach, else walks there first and then sends `quest_use`. */
  interact(ref: QuestObjectRef): void;
  /** Any other own intent (walk, steer, attack, stop, cast, talk): forgets the walk to an object. */
  cancelIntent(): void;
  onUseState(message: QuestUseStateMessage): void;
  /**
   * A new `self` or room: no walk and no channel is known any more. The server says nothing about a
   * channel that ended during a drop; one that still runs comes again right after `self`.
   */
  reset(): void;
  /** Ring around the own character; beacon and camera moments follow the store. */
  onCompleted(message: QuestCompletedMessage): void;
  dispose(): void;
}

/** Signature of `attachQuestWorld` in `render/quest-world.ts`; `Host` = the parts of `WorldView` it needs. */
export type AttachQuestWorld<Host> = (host: Host, deps: QuestWorldDeps) => QuestWorld;

/**
 * Pick ids of the drawn object points for the existing hit order of `WorldView.pick`: `-500 - n`, between
 * the waystone labels (-1 …) and the people (`NPC_PICK_ID_BASE` -1000).
 */
export const QUEST_OBJECT_PICK_ID_BASE = -500;
export const QUEST_OBJECT_PICK_ID_COUNT = 400;
export function questObjectPickId(n: number): number {
  return QUEST_OBJECT_PICK_ID_BASE - n;
}
/** Running number of a pick id, null for any other entity id. */
export function questObjectOfPickId(id: number): number | null {
  const n = QUEST_OBJECT_PICK_ID_BASE - id;
  return Number.isInteger(n) && n >= 0 && n < QUEST_OBJECT_PICK_ID_COUNT ? n : null;
}

// --- atlas picture (W5, `ui/atlas/atlas-thumbnail.ts`) ---------------------------------------------

/**
 * The painted atlas once drawn down to at most 1024 px (M6.3 raises the cap), as a `blob:` URL for the
 * one `<img>` of the window „Úkoly“. Null = not painted yet (only the caption shows). The size in metres
 * is the real one of the zone, never a constant. Revoked when the world is left.
 */
export interface AtlasThumbnail {
  url: string;
  widthM: number;
  depthM: number;
}
export type AtlasThumbnailSource = () => AtlasThumbnail | null;

// --- defaults --------------------------------------------------------------------------------------

/** Store of a build or test without quests. */
export const NO_QUESTS: QuestStore = {
  catalog: null,
  who: () => null,
  bagCount: () => 0,
  markOf: () => null,
  tracked: () => [],
  leads: () => [],
  targetOf: () => null,
  openObjects: () => [],
  wantedMobs: () => new Set(),
  isDone: () => false,
  subscribe: () => () => {},
};
