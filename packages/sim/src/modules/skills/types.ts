/**
 * M7 (ADR 0031, docs/milestones/M7.md §6.1): types of the `skills` module.
 * FINAL CONTRACT (designer): ids, payloads, reasons. Bodies of commands/systems/subscriptions and
 * of the STUB API functions are W1's.
 */
import type { Crust } from '@ronnage/shared';
import type { EntityId } from '../../core';

/** Module id. */
export const SKILLS_MODULE_ID = 'skills';

/** Command types of the skills module (client intent: `actor` = the player's entity). */
export const SKILLS_COMMANDS = {
  /** `skill_use {skillId, targetId?, seq?}` from the client. */
  use: 'skills.use',
  /**
   * M7 review fix (security-1), trusted: only the room enqueues it, right after the spawn of a
   * character that left with running cooldowns (no client message maps to it).
   */
  restoreCooldowns: 'skills.restore_cooldowns',
} as const;

/** Payload of `skills.use` = the validated `skill_use` protocol message. */
export interface UseSkillPayload {
  skillId: string;
  targetId?: EntityId;
  seq?: number;
}

/**
 * `CommandResult.reason` codes of `skills.use` / `useSkill`, in check order (M7.md §6.1.2). The
 * server maps them 1:1 to protocol `SKILL_REJECT_REASONS` (`invalid_actor` / `invalid_payload`
 * and unknown codes -> `invalid`).
 */
export const SKILLS_ERRORS = {
  /** No actor, or the actor has no Position/InZone/Health/CombatStats. */
  invalid_actor: 'invalid_actor',
  /** Payload is not `{skillId: string, targetId?: int >= 0, seq?: uint32}`. */
  invalid_payload: 'invalid_payload',
  /** No such skill, or not in the player's class `skills` / the mob's template `skills`. */
  unknown_skill: 'unknown_skill',
  /** Player level below `level_required`. */
  level_too_low: 'level_too_low',
  /** The caster is dead. */
  dead: 'dead',
  /** A cast is already running. */
  casting: 'casting',
  /** R2.1: staggered by an interrupt. */
  staggered: 'staggered',
  /** The skill's cooldown or the global cooldown is running. */
  cooldown: 'cooldown',
  /** Not enough MP (players only). */
  no_mana: 'no_mana',
  /** An `enemy` skill without a target. */
  no_target: 'no_target',
  /** The target entity does not exist, has no Health/Position or is in another zone. */
  not_found: 'not_found',
  /** Wrong kind of target (enemy skill on the own faction / oneself, ally skill on a mob). */
  invalid_target: 'invalid_target',
  /** An enemy skill on one that is attackable in a moment (`Rising`): `invalid_target` with `NOT_RISEN_I18N_KEY`. */
  not_risen: 'not_risen',
  /** HN, PV1: an `ally` skill on somebody who has to do without help now (`vitals.mayHelp`): `invalid_target` with `FIGHTS_ALONE_I18N_KEY`. */
  fights_alone: 'fights_alone',
  /** The target is dead. */
  target_dead: 'target_dead',
  /**
   * Farther than `range_m + balance.skills.range_tolerance_m`. M4.16: a player's `enemy` skill walks
   * into range instead (`SkillApproach`); then this means too far, no way or too long.
   */
  out_of_range: 'out_of_range',
  /** M4.16: out of range while held in place (seated): stand up first. */
  held: 'held',
  /** R2.1: a `dash` towards somebody nearer than its `min_m`. */
  too_close: 'too_close',
  /** R2.2: a `dash` towards somebody no straight way leads to: a wall between them, or the caster is rooted. */
  no_run: 'no_run',
  /** R2.2: the target is not weak enough for the skill (`only_if`). */
  not_yet: 'not_yet',
  /** R2.1: a creature lays no mark that somebody inside could not leave (`isFairMark`). Never for players. */
  no_way_out: 'no_way_out',
} as const;
export type SkillsError = (typeof SKILLS_ERRORS)[keyof typeof SKILLS_ERRORS];

/** Why a cast ended without effect (protocol `CAST_INTERRUPT_REASONS`). */
export type CastEndReason =
  'moved' | 'target_lost' | 'out_of_range' | 'no_mana' | 'died' | 'damaged' | 'interrupted';

/** M4.16: how a walk into range ended. `refused` = with `error` (the client gets `skill_rejected`). */
export type SkillApproachEnd = 'used' | 'cancelled' | 'refused';

/** M4.16: a running walk into range (query `skillApproachOf`). */
export interface SkillApproachState {
  skillId: string;
  target: EntityId;
  seq: number;
}

/** A running cast (query `castingOf`). */
export interface CastState {
  skillId: string;
  /** Resolved target (the caster for self skills). */
  target: EntityId;
  startedMs: number;
  endsMs: number;
  seq: number;
}

/** Cooldowns of one entity relative to `nowMs` (query `cooldownsOf`, protocol `cooldowns`). */
export interface CooldownSnapshot {
  gcdMs: number;
  gcdTotalMs: number;
  /** Running cooldowns only (remainingMs > 0), sorted by skill id. */
  entries: { skillId: string; remainingMs: number; totalMs: number }[];
}

/** Payload of `skills.restore_cooldowns` (relative times, like `cooldownsOf`). */
export type RestoreCooldownsPayload = CooldownSnapshot;

/** Options of `useSkill`. */
export interface UseSkillOptions {
  targetId?: EntityId;
  /** Movement-intent counter of the client (echoed in `cast` / `skill_rejected`); 0 when absent. */
  seq?: number;
  /**
   * M4.16: a player's `enemy` skill out of range walks there first (`SkillApproach`) instead of being
   * refused (only the command `skills.use`, and only with `balance.skills.approach_max_s`).
   */
  approach?: boolean;
  /**
   * R2.4: another module leads the caster (`encounters`) and answers for what it knows: the skill need not be in the list of its
   * template. Never from a command.
   */
  led?: true;
  /** R2.4: the origin of a mark with `at: near`, chosen by whoever leads the caster; absent = where the target stands. */
  near?: { x: number; z: number };
  /** V1: the clods that fall when this flood is announced (`clodPlaces`), chosen the same way. */
  clods?: readonly Crust[];
}
