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

/** What stands over a name: the mark of a quest, or the sign of whoever teaches (R3). */
export type PlateSign = NpcMark | 'lesson';

export interface GroundPoint {
  readonly x: number;
  readonly z: number;
}

/** The people of the zone in the 3D world, addressed by content id. Unknown ids are ignored. */
export interface NpcLayer {
  /**
   * Pick volumes with the ids of `PICK_IDS.person`, for the existing hit order of `WorldView.pick` (a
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
  /** R3: whoever teaches has something the own character can afford now: a sign over the name while no quest mark stands there. */
  setTeaches(npcId: string, on: boolean): void;
  /** Plate „Jdeš k: …“ while the own character walks to the NPC; null = nobody. */
  setWalkingTo(npcId: string | null): void;
  /** Lit plate of the NPC under the pointer; null = none. */
  setHovered(npcId: string | null): void;
  /**
   * True while a dialogue or trade window is open: plates and the talk prompt are hidden
   * (`visibility`, the nodes stay).
   */
  setPlatesHidden(hidden: boolean): void;
  /** Words over the name for `showS` seconds, in place of the ones before; they go with the plate (a talk, out of sight). */
  say(npcId: string, text: string, showS: number): void;
  /** Its plate can be read now, and nobody is on the way to talk to it. */
  maySay(npcId: string): boolean;
}

// --- extension points of the windows for M6.1 (W5) ------------------------------------------------

/**
 * M4.17 (docs/milestones/M4.17.md §D): the groups of what a person offers, in their order. M4.20: the window
 * shows them as tabs (`TAB_OF_GROUP` of `npc/dialogue-model.ts`).
 */
// M6.5: `chest` („Úschova“) is the last one, the fourth tab at a keeper of the chests.
export const DIALOGUE_GROUPS = ['story', 'side', 'contracts', 'shop', 'ask', 'chest'] as const;
export type DialogueGroup = (typeof DIALOGUE_GROUPS)[number];
/** Groups of the quests; `story` is the main one (gold). */
export type QuestGroup = Extract<DialogueGroup, 'story' | 'side' | 'contracts'>;

/**
 * M4.20: what can be done with a quest at this person. The first two are rows to press, a running and a locked
 * one („Od úrovně 8“) are grey lines that only say so.
 */
export type QuestPlace = 'hand_in' | 'take' | 'running' | 'locked';

/** A quest an extension adds to the tab „Úkoly“. */
export interface DialogueRow {
  /** M4.17: rows of one place stand in the order of the groups, inside a group in that of the extension. */
  group: QuestGroup;
  place: QuestPlace;
  /** Unique within the extension; handed back to `open`. */
  id: string;
  /** Localised words of the row. */
  text: string;
  /** Localised state: at the right end of a row („Odevzdat“), before the name in a grey line; null = none. */
  state: string | null;
  mark: NpcMark | null;
}

/** The dialogue window as an extension page sees it. */
export interface DialogueHost {
  /**
   * Shows `element` right of the tabs in place of the greeting and the rows. `keys` gets the key presses of the
   * window first, but never the numbers, which are the tabs (M4.20); true = handled. `Esc` closes the page.
   */
  openPage(element: HTMLElement, keys: (event: KeyboardEvent) => boolean): void;
  /**
   * Back to the greeting and the tab „Úkoly“ with fresh rows (no-op without a page). M6.1: `say` = localised
   * words the person says instead of the greeting (works without a page, too).
   */
  closePage(say?: string): void;
  /** M6.1: the rows of the extension changed; a page or the focus stays as it is. */
  refresh(): void;
  /** M6.1: the talk is over, like the last row („Měj se“). */
  leave(): void;
  /**
   * What stands on the gold button of a page: the key the player talks with (`pickup`, usually „F“), `Enter` only when
   * that action has none. Both press it; the whole talk goes by one key.
   */
  confirmKey(): string;
  /** M6.1: focus on a control of the page, but never out of a text the player is writing. */
  focus(element: HTMLElement | null | undefined): void;
}

export interface DialogueExtension {
  /** Asked whenever the greeting is drawn; order = order on screen. */
  rows(npcId: string): DialogueRow[];
  open(rowId: string, host: DialogueHost): void;
  /** M6.1: the window of a person opened; returns what to do when it closes. */
  attach?(npcId: string, host: DialogueHost): () => void;
  /** R2.2: the person has something else to say first, a page of it follows at once: the greeting waits behind it. */
  speaksFirst?(npcId: string): boolean;
}

/** V3: ids of the tabs other features bring. Whoever they stand at has only one of them, always the fifth (`digitOfTab`). R3: `answer`. */
export const GUEST_TABS = ['buckles', 'answer'] as const;
export type GuestTab = (typeof GUEST_TABS)[number];

/**
 * V3: a tab of the talk that another feature draws (`NpcTalk.registerTab`), beside the tabs the server's node fills. It stands only at the people it
 * is offered at; everywhere else the window is as if nobody had registered it.
 */
export interface TalkTabPart {
  readonly id: GuestTab;
  offers(npcId: string): boolean;
  /** R3: something can be done there now: a light on the tab, and these words for whoever hears the window. Null or absent = nothing. */
  calls?(): string | null;
  /** The tab was chosen: what stands right of the tabs, in place of the greeting and the rows. */
  mount(npcId: string, host: TalkTabHost): TalkTabContent;
}

export interface TalkTabContent {
  readonly element: HTMLElement;
  /**
   * Keys before the window, never the numbers; true = handled. `Enter` comes here also for the key the player talks with, unless a button has the
   * focus (a `radio` is only a choice).
   */
  keys(event: KeyboardEvent): boolean;
  /** `Esc`: true = closed something inside, false = the talk is over. */
  escape(): boolean;
  /** The tab was pressed: the focus goes where the keys are meant for (`TalkTabHost.focus`). */
  focus(): void;
  /** Another tab, a page or the end of the talk. */
  destroy(): void;
}

export interface TalkTabHost extends Pick<DialogueHost, 'confirmKey' | 'focus'> {
  /** Something else lies under the finger now: the next quarter of a second presses nothing. */
  changed(): void;
}

/** Items a running quest needs: badge, kept back in the sale list, a question before a single sale. */
export interface NeededItems {
  /** Localised quest title, null = free to sell. */
  questFor(itemId: string): string | null;
  /** M4.18: pieces the running quests still need together (absent = every one). */
  pieces?(itemId: string): number;
}

/** Defaults of M6 (no quests). */
export const NO_DIALOGUE_EXTENSION: DialogueExtension = { rows: () => [], open: () => {} };
export const NO_NEEDED_ITEMS: NeededItems = { questFor: () => null };
