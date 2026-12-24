/**
 * M6 step 0 (docs/milestones/M6.md §11, §12.6, §17): FROZEN interfaces between the world layer of the
 * people (W4, `render/npcs.ts`), the dialogue and trade windows (W5, `ui/npc`, `ui/shop`) and the
 * quests of M6.1. Types and tiny pure helpers only; changes go through the integrator.
 *
 * There is no figure stage: the arch of both windows shows the painted portrait
 * (`npc/portraits.ts`), or the role emblem when a person has none.
 */
import type { PickCandidate } from '../util/targeting';

// --- world layer (W4) ---------------------------------------------------------------------------

/**
 * Mark above a head (M6-UI.md §6): new story / side / daily quest, hand in here, running, not
 * available yet. M6 accepts the call and draws nothing; M6.1 draws.
 */
export type NpcMark =
  'main' | 'main_run' | 'side' | 'daily' | 'daily_run' | 'ready' | 'active' | 'soon';

export interface GroundPoint {
  readonly x: number;
  readonly z: number;
}

/** The people of the zone in the 3D world, addressed by content id. Unknown ids are ignored. */
export interface NpcLayer {
  /**
   * Pick volumes with the ids of `npcPickId`, for the existing hit order of `WorldView.pick` (a
   * nearer mob, player or drop wins).
   */
  pickCandidates(): Iterable<PickCandidate>;
  /** Ground position (from the NPC guide), null for an unknown id. */
  positionOf(npcId: string): GroundPoint | null;
  /** Nearest NPC within `radius` metres of a point (key `G`, prompt), ties by content order. */
  nearest(x: number, z: number, radius: number): string | null;
  /** Turns the figure to a point in 0.35 s; null = back to its home heading. */
  face(npcId: string, target: GroundPoint | null): void;
  /** One-shot gesture (`npc_yes` after a purchase, `npc_interact`). */
  gesture(npcId: string, gesture: 'yes' | 'interact'): void;
  /** Talking loop while the own dialogue with the NPC is open. */
  setTalking(npcId: string, on: boolean): void;
  setMarker(npcId: string, mark: NpcMark | 'none'): void;
  /** Plate „Jdeš k: …“ while the own character walks to the NPC; null = nobody. */
  setWalkingTo(npcId: string | null): void;
  /** Lit plate of the NPC under the pointer; null = none. */
  setHovered(npcId: string | null): void;
  /**
   * True while a dialogue or trade window is open: plates and the talk prompt are hidden
   * (`visibility`, the nodes stay).
   */
  setPlatesHidden(hidden: boolean): void;
}

/**
 * Pick ids of people next to the positive entity ids: `-1000 - index` in `NpcGuide.zones[zone]`
 * (the waystone labels use -1 … -n in the declutter).
 */
export const NPC_PICK_ID_BASE = -1000;
export function npcPickId(index: number): number {
  return NPC_PICK_ID_BASE - index;
}
/** Index in the guide of a pick id, null for any other entity id. */
export function npcIndexOfPickId(id: number): number | null {
  return Number.isInteger(id) && id <= NPC_PICK_ID_BASE ? NPC_PICK_ID_BASE - id : null;
}

// --- extension points of the windows for M6.1 (W5) ------------------------------------------------

/**
 * M4.17 (docs/milestones/M4.17.md §D): the groups of the list of a person, in the order on screen. Each
 * has the heading `ui.npc.group.<id>`; an empty one is not drawn. The goodbye stands under all of them.
 */
export const DIALOGUE_GROUPS = ['story', 'side', 'contracts', 'shop', 'ask'] as const;
export type DialogueGroup = (typeof DIALOGUE_GROUPS)[number];
/** Groups of the quests; `story` is the main one (gold). */
export type QuestGroup = Extract<DialogueGroup, 'story' | 'side' | 'contracts'>;

/** A row an extension adds to the greeting. */
export interface DialogueRow {
  /** M4.17: where the row stands; rows of one group keep the order of the extension. */
  group: QuestGroup;
  /** Unique within the extension; handed back to `open`. */
  id: string;
  /** Localised words of the row. */
  text: string;
  /** Localised state at the right end („Odevzdat“, „Nový úkol · úr. 5“), null = none. */
  state: string | null;
  mark: NpcMark | null;
  /** Bold on a gold ground (ready and new quests). */
  strong: boolean;
  /** False = dashed, without a number, not usable (`soon`). */
  enabled: boolean;
}

/** The dialogue window as an extension page sees it. */
export interface DialogueHost {
  /**
   * Shows `element` as the body of the window in place of the greeting (same frame, same size).
   * `keys` gets every key press of the window first; true = handled. `Esc` closes the page.
   */
  openPage(element: HTMLElement, keys: (event: KeyboardEvent) => boolean): void;
  /**
   * Back to the greeting with fresh rows (no-op without a page). M6.1: `say` = localised words the
   * person says instead of the greeting (works without a page, too).
   */
  closePage(say?: string): void;
  /** M6.1: the rows of the extension changed; a page or the focus stays as it is. */
  refresh(): void;
  /** M6.1: the talk is over, like the last row („Měj se“). */
  leave(): void;
  /** M6.1: focus on a control of the page, but never out of a text the player is writing. */
  focus(element: HTMLElement | null | undefined): void;
}

export interface DialogueExtension {
  /** Asked whenever the greeting is drawn; order = order on screen. */
  rows(npcId: string): DialogueRow[];
  open(rowId: string, host: DialogueHost): void;
  /** M6.1: the window of a person opened; returns what to do when it closes. */
  attach?(npcId: string, host: DialogueHost): () => void;
}

/** Items a running quest needs: badge, kept back in the sale list, a question before a single sale. */
export interface NeededItems {
  /** Localised quest title, null = free to sell. */
  questFor(itemId: string): string | null;
  /** M4.18: pieces the running quests still need together (absent = every one). */
  pieces?(itemId: string): number;
  /** M4.18: some quest or contract of the game asks for it, running or not (absent = none). */
  asked?(itemId: string): boolean;
}

/** Defaults of M6 (no quests). */
export const NO_DIALOGUE_EXTENSION: DialogueExtension = { rows: () => [], open: () => {} };
export const NO_NEEDED_ITEMS: NeededItems = { questFor: () => null };
