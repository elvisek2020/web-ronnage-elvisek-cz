/**
 * M4.20 (ADR 0082, docs/modules/client-host.md): what a feature of the world may tell the host about itself. Everything
 * is optional. A new hook needs two features that use it.
 */
import type { ZoneInfo } from '@ronnage/protocol';
import type { MobSnapshot, PlayerSnapshot } from '../net';
import type { IntentKind } from './intents';
import type { HeardMessages, MessageRoutes } from './messages';

/** Client px. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface WindowPart {
  readonly id: string;
  /** Two windows of `large` are never open together; one of `none` stands on its own. */
  readonly group: 'large' | 'none';
  isOpen(): boolean;
  /** Another window comes. No question, and nothing when it is closed. */
  close(): void;
  /** Rectangle of the open window in client px, null = closed: the picture moves the own figure beside it. */
  rect?(): DOMRect | null;
  /** Left edge of the open window in local px (inside the HUD zoom), null = closed: the chat ends there. */
  left?(): number | null;
  /** A picture of its own instead of the one for `rect`, null = not now. */
  picture?(): { readonly shift: Point; readonly lit: Point } | null;
  /** The world behind it is dimmed. */
  readonly dims?: true;
  /** No names of people and layers (`render/world-layer.ts`) beside it. */
  readonly hidesPlates?: true;
  /** Of the chat only the line for writing stays; `when_narrow` = only where the window lies over it. */
  readonly coversChat?: 'always' | 'when_narrow' | undefined;
  /** `F` and Space do not reach what stands around the character. */
  readonly takesKey?: true;
  /** The focus is inside. For a window with a text field, where `Esc` still closes the window. */
  hasFocus?(): boolean;
}

/**
 * One step of `Esc`: the first active one runs, by `order`, then as the features stand. After them comes the target,
 * before them whatever lies over the world (`ui/escape.ts`).
 */
export interface EscapePart {
  readonly order: number;
  active(): boolean;
  run(): void;
}
export const ESCAPE_ORDER = {
  /** Something is asked. */
  question: 100,
  /** A page or a list inside a window. */
  inside: 200,
  window: 300,
} as const;

/** A place in the world, metres. */
export interface Ground {
  readonly x: number;
  readonly z: number;
}

/** Things in the world with pick ids of their own (negative, never sent): a click with either button is a use. */
export interface PickPart {
  owns(pickId: number): boolean;
  interact(pickId: number): void;
}

/** What `F` and Space may take instead of a drop: the first by `order` that offers something gets the key. */
export interface KeyPart {
  readonly order: number;
  /** Null = nothing now. Asked every frame too, by whoever shows the key at its own thing: it only looks. */
  readonly offer: () => KeyOffer | null;
}
export interface KeyOffer {
  take(): void;
  /** Where it is, for somebody before it who gives way to the nearer thing (`Keys.nextAt`). */
  readonly at?: Ground;
  /** What the round button of the thumb says instead of the word of its order (a suit of armour is not read), with one of its pictures. */
  readonly says?: { readonly key: string; readonly picture: 'read' | 'sight' | 'talk' | 'use' };
}
export const KEY_ORDER = {
  /** At hand: a quest object in reach. */
  object: 100,
  /** R2.4: what begins a private fight, in reach. The bowl of the quest lies in it and goes first. */
  encounter: 120,
  /** R2.4: a portal in reach. Before a person: whoever stands under the arch means the arch, Ignác waits six metres beside it. */
  portal: 140,
  person: 200,
  /** Something to read or to open where the character stands. */
  place: 300,
  /** Only its label shows: the character walks there first. */
  in_sight: 400,
} as const;

/** The key `F` as seen from one place of its order (`KEY_ORDER`). */
export interface Keys {
  /** Somebody before `order` would take it now. */
  taken(order: number): boolean;
  /** Where the first offer behind `order` is. */
  nextAt(order: number): Ground | null;
  /** Own words of whoever would take it now. */
  says?(): KeyOffer['says'] | null;
}

export interface ClientFeaturePart {
  /** Messages the feature reads itself; the connection needs no line for them. */
  readonly messages?: MessageRoutes;
  /** Messages of the core it wants to hear, too. */
  readonly hears?: HeardMessages;
  readonly windows?: readonly WindowPart[];
  readonly escape?: readonly EscapePart[];
  readonly picks?: PickPart;
  readonly keys?: readonly KeyPart[];
  /** The player did something else (`endsWalk`: he is not on the way to anything any more). */
  otherIntent?(kind: IntentKind): void;
  /** `self`: the server knows this connection now and nothing that was open or under way before it. */
  selfReady?(): void;
  /** Another room, or none (`connected` false): whatever still counts comes again after its `self`. */
  roomChanged?(connected: boolean): void;
  /** `welcome`: the zone the character is in, also when it is the same one again. */
  zoneChanged?(zone: ZoneInfo): void;
  /** The own character died. Once, whether the message or the state says it first. */
  died?(): void;
  /**
   * The state says something about the own character, also when nothing is drawn (a hidden tab). Its `dead` may come a
   * moment after `died`.
   */
  selfChanged?(self: PlayerSnapshot): void;
  /** Somebody in sight, also the own character: he came, or the state says something else about him now. */
  bodyChanged?(body: PlayerSnapshot | MobSnapshot): void;
  /** He is gone, or out of sight. */
  bodyGone?(id: number): void;
  /** The player selected somebody else, null = nobody. */
  targetChanged?(id: number | null): void;
  /** The own level is another one (`progress`), also the first time it is known. */
  levelChanged?(level: number): void;
  /** Every rendered frame in the world, before the own figure moves (`performance.now()`). */
  frame?(nowMs: number): void;
  /** The world is being left. Whoever came last goes first; nothing goes to the server any more. */
  dispose?(): void;
}

/** One window that `Esc` closes. `leave` = how, when that is more than closing it. */
export function oneWindow(
  window: WindowPart,
  leave: () => void = () => window.close(),
): ClientFeaturePart {
  return {
    windows: [window],
    escape: [{ order: ESCAPE_ORDER.window, active: () => window.isOpen(), run: leave }],
  };
}
