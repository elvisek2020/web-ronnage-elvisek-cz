/** D2 (docs/milestones/D2.md, ADR 0100, docs/modules/companions.md): names, payloads and answers of the module `companions`. */
import type { HelpKind } from '@ronnage/shared';
import type { EntityId, SystemDef } from '../../core';

export const COMPANIONS_MODULE_ID = 'companions';

export const COMPANIONS_COMMANDS = {
  /** = protocol `companion` (`actor` = the player's entity). */
  order: 'companions.order',
  /** Trusted (`actor` null), `CompanionAwayPayload`: nobody is connected to the friend, or somebody is again. */
  away: 'companions.away',
  /** Trusted (`actor` null), `CompanionLeavePayload`: the friend lingers after a fight or the zone closes, so he is gone at once. */
  leave: 'companions.leave',
} as const;

/** = `COMPANION_ORDERS` of the protocol (a server test compares them). */
export type CompanionOrderName = 'whistle' | 'wait' | 'come' | 'home';
export interface CompanionOrderPayload {
  do: CompanionOrderName;
}

export interface CompanionAwayPayload {
  entity: EntityId;
  away: boolean;
}
export interface CompanionLeavePayload {
  entity: EntityId;
}

/** Behind `encounters.lead` (12), before `events.run` (15): he sees the fights of this tick, `movement.advance` walks him in the same one. */
export const COMPANIONS_SYSTEMS = {
  lead: { id: 'companions.lead', phase: 'pre_update', order: 14 },
} as const satisfies Record<string, Pick<SystemDef, 'id' | 'phase' | 'order'>>;

/** `skillId` of the stagger of a pebble. No skill of the content has it, and no message names it (`EffectSpec.untold`). */
export const PEBBLE_SKILL_ID = 'companion.pebble';

/** Refusals in the order of the checks (= `COMPANION_REJECT_REASONS` of the protocol). */
export const COMPANIONS_ERRORS = {
  invalid: 'invalid',
  unavailable: 'unavailable',
  unknown: 'unknown',
  dead: 'dead',
  in_combat: 'in_combat',
  company: 'company',
  full: 'full',
  not_here: 'not_here',
} as const;
export type CompanionsError = (typeof COMPANIONS_ERRORS)[keyof typeof COMPANIONS_ERRORS];

/** = `COMPANION_MOODS` and `COMPANION_REASONS` of the protocol. */
export type CompanionMoodName = 'home' | 'comes' | 'with' | 'waits' | 'stays_out';
/** K1. */
export type CompanionFood = HelpKind;
export type CompanionChange = 'order' | 'on_foot' | 'refuses' | 'back' | 'company';

/** The companion of one character, also while he sits at home. */
export interface CompanionView {
  companionId: string;
  mood: CompanionMoodName;
  /**
   * His own entity (`Position`, `InZone`, `MoveSpeed`, `Private`; no `Mob`, `Health` or `Faction`); null with `home` and `comes`,
   * and with `stays_out` when his friend arrived on such ground without him.
   */
  entity: EntityId | null;
  /** With `comes` (`clock.nowMs`). */
  arrivesAtMs: number | null;
  /** With `stays_out`: `companion.refuses[].id`. */
  refusal: string | null;
  /** From then on he has a pebble (`clock.nowMs`). */
  pebbleAtMs: number;
  /** K1, with `with`: his friend is in a fight of his own, an invasion or a chain, and gets nothing to eat. Always false without `balance.companions.food`. */
  watches: boolean;
}
