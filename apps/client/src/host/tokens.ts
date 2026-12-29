/**
 * M4.20 (ADR 0082 §3): services the app itself provides, each for one feature so far (`ServiceToken` of
 * `@ronnage/shared`). What two features need is a member of `WorldContext`; what a feature provides stands in its
 * `public.ts`.
 */
import type { GmCommandPayload } from '@ronnage/protocol';
import { serviceToken } from '@ronnage/shared';
import type { PlayerActions } from '../input/player-actions';
import type { InventoryModel } from '../inventory/inventory-model';
import type { InventoryNet } from '../inventory/inventory-net';
import type { ItemCooldown } from '../inventory/item-cooldown';
import type { MutationBudget } from '../inventory/mutation-budget';
import type { NpcWorld } from '../render/npc-world';
import type { Buyer } from '../shop/shop-model';
import type { CastBarView } from '../ui/skill-hud';
import type { QuestGoal } from '../ui/nav/quest-map';
import type { WorldClock } from './clock';
import type { Ground } from './parts';

/** The map (`M`), the first-steps guide and the window buttons follow. */
export const MAP = serviceToken<{ toggle(): void }>('app.map');

/** The veil over the world closes now, because the character will stand somewhere else in a moment. */
export const VEIL = serviceToken<{ close(): void }>('app.veil');

/** Commands of staff; the chat writes the answer down. */
export const STAFF_COMMANDS = serviceToken<{ send(payload: GmCommandPayload): void }>('app.staff');

/** What the quests (still a part of the app) do for the discoveries, the waystones and the skills. */
export interface QuestGuide {
  /** A discovered place waits for its turn at the top of the screen; `TRAVEL.showDiscovery` when it has come. */
  announceDiscovery(name: string): void;
  /** Where the tracked quests go on. */
  goalFrom(from: Ground): QuestGoal | null;
  /** Once nothing stands at the top of the screen: a notice would lie under it. */
  afterMoment(run: () => void): void;
}
export const QUEST_GUIDE = serviceToken<QuestGuide>('app.quest_guide');

/**
 * The work at an object (`quest_use_state`) in the place of the own cast bar, null = none; for `skills`. P1: the message itself has one reader
 * among the features (`event-chains`), whoever else sends `quest_use` for an object of its own (`finds`) asks here.
 */
export interface QuestCasting {
  viewAt(nowMs: number): CastBarView | null;
  /** The object the own character works at now. */
  objectAt(nowMs: number): string | null;
  /** The word in the bar for an object no quest knows; once, while the feature is created. */
  name(objectId: string, label: () => string): void;
}
export const QUEST_CASTING = serviceToken<QuestCasting>('app.quest_casting');

/** Drops on the ground: any of them, or one the own character may pick up. */
export const DROPS = serviceToken<{
  near(from: Ground, radiusM: number): boolean;
  mine(from: Ground, radiusM: number): boolean;
}>('app.drops');

/** What the keys do, for buttons under a finger and old places of the bar; `touch` and `skills`. */
export const PLAYER_ACTIONS = serviceToken<PlayerActions>('app.player_actions');

/** What this device remembers (never `localStorage` directly; records of a section go to the account as well); null = nothing. Only `touch`. */
export const DEVICE_STORAGE = serviceToken<Pick<Storage, 'getItem' | 'setItem'> | null>(
  'app.device_storage',
);

/** The way to the server and back (the ping of the protocol, no message of the game); only `fights`. */
export const LINE = serviceToken<{ ping(answer: (ms: number) => void): void }>('app.line');

/** Colour of a class (`GET /api/meta`), undefined = the server has no such class any more. */
export const CLASS_COLORS = serviceToken<{ of(classId: string): string | undefined }>(
  'app.class_colors',
);

/** The own bag, and the character as merchants see it. Every change and trade draws from one budget. */
export interface Bag {
  readonly model: InventoryModel;
  readonly net: InventoryNet;
  readonly budget: MutationBudget;
  /** Things that are used share one. */
  readonly cooldown: ItemCooldown;
  buyer(): Buyer;
}
export const BAG = serviceToken<Bag>('app.bag');

/** The people in the picture: who is at hand, who talks. */
export const PEOPLE = serviceToken<NpcWorld>('app.people');

/** Sets `WorldContext.clock` and the sky. Only for `walkers`: its messages carry the time of the server. */
export const WORLD_CLOCK = serviceToken<Pick<WorldClock, 'sync'>>('app.world_clock');

/** The first-steps guide waits for a talk, and for an attack of the player's own. */
export const FIRST_STEPS = serviceToken<{ talked(): void; attacked(): void }>('app.first_steps');

/** What the own character aims at (`features/combat/next-target.ts`). */
export interface Aim {
  target(): number | null;
  /** The movement keys lead the character (as the server knows it). */
  steering(): boolean;
  /** He casts something for himself or a friend: an attack would break it off. */
  helping(): boolean;
  /** `target`, not chosen by the player himself. */
  select(id: number): void;
  /** `attack`, like the key. */
  attack(id: number): void;
}
export const AIM = serviceToken<Aim>('app.aim');

/** The movement keys and the stick (`SteerController`); only `skills`. */
export interface Steering {
  /** They lead the character, as the server knows it. */
  readonly active: boolean;
  /** Lets go of them for another intent; they count again once they change. */
  release(): void;
  /** Keys that are still held count again. */
  resume(): void;
  /** Effects changed how fast the character walks. */
  speedChanged(): void;
}
export const STEERING = serviceToken<Steering>('app.steering');
