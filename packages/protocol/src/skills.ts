/**
 * M7 (ADR 0031, ADR 0032, docs/milestones/M7.md §3): skills, casting, effects and the
 * server-side hotbar. Kept in its own file like steer.ts / rest.ts; the lists in
 * client-messages.ts / server-messages.ts only reference these exports at their end.
 *
 * FINAL CONTRACT (designer). Shapes are frozen; changes go through the integrator.
 */
import { z } from 'zod';
import {
  HOTBAR_ITEM_REJECT_REASONS,
  HotbarDraughtEntrySchema,
  HotbarItemEntrySchema,
} from './hotbar-items';

/** Wire limits of the M7 messages. Gameplay numbers live in content/balance.yaml `skills`. */
export const SKILL_PROTOCOL_LIMITS = {
  /** Most slots of a hotbar (`balance.skills.hotbar_slots` must fit; content-build checks it). */
  maxHotbarSlots: 20,
  /** Max length of a skill id (`skill.<snake_case>`). */
  maxSkillIdLength: 64,
} as const;

const EntityId = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
/** Same counter as `move_to.seq` / `attack.seq` (wraps at 2^32). */
const Seq = z.number().int().nonnegative().max(0xffff_ffff);
/** A skill content id; existence and ownership are checked by the server / sim. */
export const SkillRefSchema = z
  .string()
  .max(SKILL_PROTOCOL_LIMITS.maxSkillIdLength)
  .regex(/^skill\.[a-z0-9]+(?:_[a-z0-9]+)*$/, 'must be a skill id like "skill.some_name"');

// --- C->S -----------------------------------------------------------------------------------

/**
 * C->S `skill_use {skillId, targetId?, seq?}` (M7): use a skill. `targetId` is required for
 * `enemy` skills, optional for `ally` skills (absent = the caster) and ignored for `self` skills.
 * M4.16: an `enemy` skill out of range walks the character there first (`skill_approach`, the `path`
 * carries this `seq`) and starts then; too far or unreachable = `skill_rejected out_of_range`.
 * Answered by `skill_rejected` or, on success, by `cast` (cast time > 0) / the effects themselves
 * (`combat_events`, `effects`, `cooldowns`). Replaced the never-handled legacy `use_skill`
 * (M0 placeholder, removed from the protocol in v9).
 */
export const SkillUseSchema = z.strictObject({
  skillId: SkillRefSchema,
  targetId: EntityId.optional(),
  seq: Seq.optional(),
});
export type SkillUseMessage = z.output<typeof SkillUseSchema>;
/** Per-client rate limit of `skill_use` (key presses; the GCD is the real bound). */
export const SKILL_USE_RATE_LIMIT = 5;

/** Built-in actions (not skills). M4.18: they have their own buttons; only bars stored before still hold them. */
export const HOTBAR_ACTIONS = ['attack', 'sit'] as const;
export type HotbarAction = (typeof HOTBAR_ACTIONS)[number];

/**
 * One hotbar slot's content: a built-in action, a skill of the character's class or (M4.10,
 * protocol v10, hotbar-items.ts) a usable item template.
 */
export const HotbarEntrySchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('action'), id: z.enum(HOTBAR_ACTIONS) }),
  z.strictObject({ type: z.literal('skill'), id: SkillRefSchema }),
  // M4.10 (hotbar-items.ts); keep at the END.
  HotbarItemEntrySchema,
  // M4.18 (additive).
  HotbarDraughtEntrySchema,
]);
export type HotbarEntry = z.output<typeof HotbarEntrySchema>;

/**
 * C->S `hotbar_set {slot, entry | null}` (M7, ADR 0032): put an action or a class skill into a
 * slot (0-based: slot 0 = key 1), `null` clears it. The same entry may sit in several slots. The
 * server validates (slot < `balance.skills.hotbar_slots`, skill in the class's `skills`, a skill
 * not learned yet is allowed and shown locked), stores the whole bar in `character_hotbar` and
 * answers with the full `hotbar` (or `hotbar_rejected`).
 */
export const HotbarSetSchema = z.strictObject({
  slot: z
    .number()
    .int()
    .min(0)
    .max(SKILL_PROTOCOL_LIMITS.maxHotbarSlots - 1),
  entry: HotbarEntrySchema.nullable(),
});
export type HotbarSetMessage = z.output<typeof HotbarSetSchema>;
/** Per-client rate limit of `hotbar_set` (drag and drop, clearing). */
export const HOTBAR_SET_RATE_LIMIT = 4;

// --- S->C -----------------------------------------------------------------------------------

/**
 * S->C `skills {known}` (owner only): ids of the skills the character knows now (class `skills`
 * with `level_required <= level`, class order). Sent after spawn, takeover and reconnection and
 * whenever the list changed (level-up).
 */
export interface SkillsMessage {
  known: string[];
}

/** One running cooldown, relative to the moment the message was sent. */
export interface CooldownEntry {
  skillId: string;
  /** Milliseconds until the skill is ready again (> 0). */
  remainingMs: number;
  /** Full length of this cooldown (ms), for the sweep overlay. */
  totalMs: number;
}

/**
 * S->C `cooldowns` (owner only): every running cooldown of the own character (a full snapshot,
 * ready skills are absent) plus the global cooldown. Times are relative (`remainingMs` from the
 * moment of sending), so no clock sync is needed. Sent after spawn, takeover and reconnection and
 * after every step in which a cooldown or the GCD started.
 */
export interface CooldownsMessage {
  /** Global cooldown left (ms), 0 = none. */
  gcdMs: number;
  /** Full length of the running GCD (ms), 0 = none. */
  gcdTotalMs: number;
  entries: CooldownEntry[];
}

/**
 * Why a `skill_use` was refused (the sim reasons map 1:1, unknown ones -> `invalid`):
 * - `invalid`: malformed payload or no controllable character
 * - `unknown_skill`: no such skill or not a skill of the character's class
 * - `level_too_low`: the class has it, but `level_required` is higher than the character's level
 * - `dead`: the own character is dead
 * - `casting`: another cast is running
 * - `cooldown`: the skill's own cooldown or the global cooldown is running
 * - `no_mana`: not enough MP
 * - `no_target`: an `enemy` skill without `targetId`
 * - `not_found`: the target does not exist (any more) or is in another zone
 * - `invalid_target`: wrong kind of target (an ally skill on a mob, an enemy skill on a player), or not yet
 *   (`NOT_RISEN_I18N_KEY`), or somebody who has to fight alone (`FIGHTS_ALONE_I18N_KEY`)
 * - `target_dead`: the target is dead
 * - `out_of_range`: farther than `range_m + balance.skills.range_tolerance_m`; M4.16: for an `enemy`
 *   skill only when walking there is not possible (too far, no way, seated: then with `i18nKey` =
 *   `SIT_STAND_FIRST_I18N_KEY`; R2.2: a run without a straight way there, with `SKILL_NO_RUN_I18N_KEY`)
 * - `too_close` (R2.2): a run (`dash`) towards somebody nearer than its `min_m`
 * - `not_yet` (R2.2): the target is not weak enough (`only_if` of the skill)
 */
export const SKILL_REJECT_REASONS = {
  invalid: { i18nKey: 'error.invalid_message' },
  unknown_skill: { i18nKey: 'error.skill_unknown' },
  level_too_low: { i18nKey: 'error.skill_level' },
  dead: { i18nKey: 'error.you_are_dead' },
  casting: { i18nKey: 'error.skill_casting' },
  cooldown: { i18nKey: 'error.skill_cooldown' },
  no_mana: { i18nKey: 'error.skill_no_mana' },
  no_target: { i18nKey: 'error.skill_no_target' },
  not_found: { i18nKey: 'error.target_not_found' },
  invalid_target: { i18nKey: 'error.skill_invalid_target' },
  target_dead: { i18nKey: 'error.target_dead' },
  out_of_range: { i18nKey: 'error.skill_out_of_range' },
  // R2.2 (additive).
  too_close: { i18nKey: 'error.skill_too_close' },
  not_yet: { i18nKey: 'error.skill_not_yet' },
} as const satisfies Record<string, { i18nKey: string }>;
export type SkillRejectReason = keyof typeof SKILL_REJECT_REASONS;

/** R2.2: `skill_rejected out_of_range` of a run (`dash`) whose straight way is closed, or whose character is held by a root. */
export const SKILL_NO_RUN_I18N_KEY = 'error.skill_no_run';

/** S->C `skill_rejected` (owner only): a `skill_use` of this client was refused. */
export interface SkillRejectedMessage {
  skillId: string;
  reason: SkillRejectReason;
  i18nKey: string;
  /** `seq` of the refused `skill_use` (absent when the client sent none). */
  seq?: number;
}

/**
 * S->C `cast` (owner only): a cast of the own character started (`cast_time_s > 0`). Others see
 * casts in the state (`PlayerStateView.casting` / `castMs`).
 */
export interface CastMessage {
  skillId: string;
  /** Resolved target entity (the caster for self skills), null when none. */
  targetId: number | null;
  /** Cast length (ms). */
  castMs: number;
  /** `seq` of the `skill_use` that started it (absent when none). */
  seq?: number;
}

/**
 * Why a cast ended without effect:
 * - `moved`: own movement (path, steering, stop) or a new attack intent
 * - `target_lost`: the target died, vanished or left the zone
 * - `out_of_range`: the target was out of range when the cast completed
 * - `no_mana`: not enough MP when the cast completed
 * - `died`: the caster died
 * - `damaged`: the caster took damage (only with `balance.skills.interrupt_on_damage`)
 * - `interrupted` (R2.1): a blow with an `interrupt` effect; today only creatures suffer it, whose casts are in the state
 */
export const CAST_INTERRUPT_REASONS = [
  'moved',
  'target_lost',
  'out_of_range',
  'no_mana',
  'died',
  'damaged',
  'interrupted',
] as const;
export type CastInterruptReason = (typeof CAST_INTERRUPT_REASONS)[number];

/** S->C `cast_end` (owner only): the running cast completed or was interrupted. */
export interface CastEndMessage {
  skillId: string;
  result: 'completed' | 'interrupted';
  /** Present when interrupted. */
  reason?: CastInterruptReason;
}

/**
 * S->C `skill_approach` (owner only; M4.16, additive): the character walks into range of `targetId` to
 * use `skillId`. Sent before the `path` of the same step; `null` when it is over in any way (the skill
 * started, a new intent, the target is gone). A refusal on arrival comes as `skill_rejected` with the
 * same `seq`. A new room starts with none; after `self` the server repeats a running one.
 * R2.2: a run (`dash`) in reach is announced the same way, around its `path`: `null` follows at once.
 */
export interface SkillApproachMessage {
  approach: {
    skillId: string;
    targetId: number;
    /** `seq` of the `skill_use` (0 when it had none). */
    seq: number;
  } | null;
}

/** Kinds of active effects shown as icons. */
export const EFFECT_KINDS = ['buff', 'debuff', 'dot', 'hot'] as const;
export type EffectKind = (typeof EFFECT_KINDS)[number];

/** One active effect (icon row of the own character or the target frame). */
export interface EffectView {
  /** Skill that applied it (icon, name and tooltip from the skill catalog). */
  skillId: string;
  kind: EffectKind;
  /** Milliseconds left when the message was sent. */
  remainingMs: number;
  /** Full duration (ms). */
  totalMs: number;
  /** The effect roots its bearer (cannot walk). */
  root?: boolean;
  /** R2.1: the bearer is staggered: no walking, blows or skills. */
  stagger?: boolean;
}

/**
 * S->C `effects` (owner only): the active effects of one entity, a full list (empty = none).
 * Sent for the own character and for its current target (`combat.Target`): after spawn,
 * takeover and reconnection, when the target changes, and whenever the set of effects of either
 * entity changed (applied, refreshed, expired, removed). Not sent every tick: the client counts
 * `remainingMs` down itself.
 */
export interface EffectsMessage {
  entity: number;
  list: EffectView[];
  /**
   * Own character only: the composed movement speed factor of all effects (`move_speed`
   * modifiers, 1 = none; a root shows as `root` in the list). The client's steering prediction
   * uses `playerSpeedMps * (moveFactor * runFactor)` while running and
   * `playerSpeedMps * moveFactor` while walking (the server composes factors in this order).
   */
  moveFactor?: number;
}

/**
 * S->C `hotbar {slots}` (owner only, ADR 0032): the character's whole action bar, exactly
 * `balance.skills.hotbar_slots` entries (null = empty slot). Sent after spawn, takeover and
 * reconnection and as the answer to every accepted `hotbar_set`. A character without a stored bar
 * gets the default (`defaultBar` of @ronnage/shared). R2.1: twenty entries, two pages of ten (place = page × 10 + key);
 * also sent without a question when new skills were put on the bar.
 */
export interface HotbarMessage {
  slots: (HotbarEntry | null)[];
}

/**
 * Why a `hotbar_set` was refused (the bar stays as it was):
 * - `invalid`: malformed payload or no controllable character
 * - `slot_out_of_range`: slot >= `balance.skills.hotbar_slots`
 * - `not_class_skill`: the skill does not exist or is not in the class's `skills`
 * - `unavailable`: the database write failed
 * - `not_usable` (M4.10): an item without a `use` effect; an unknown item id is `invalid`
 */
export const HOTBAR_REJECT_REASONS = {
  invalid: { i18nKey: 'error.invalid_message' },
  slot_out_of_range: { i18nKey: 'error.hotbar_invalid' },
  not_class_skill: { i18nKey: 'error.hotbar_invalid' },
  unavailable: { i18nKey: 'error.hotbar_unavailable' },
  // M4.10, M4.18 (hotbar-items.ts): `not_usable`, `basic_action`.
  ...HOTBAR_ITEM_REJECT_REASONS,
} as const satisfies Record<string, { i18nKey: string }>;
export type HotbarRejectReason = keyof typeof HOTBAR_REJECT_REASONS;

/** S->C `hotbar_rejected` (owner only). */
export interface HotbarRejectedMessage {
  slot: number;
  reason: HotbarRejectReason;
  i18nKey: string;
}
