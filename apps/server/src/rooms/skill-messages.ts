import type { ContentBundle } from '@ronnage/content-schema';
import {
  CAST_INTERRUPT_REASONS,
  FIGHTS_ALONE_I18N_KEY,
  NOT_RISEN_I18N_KEY,
  SIT_STAND_FIRST_I18N_KEY,
  SKILL_NO_RUN_I18N_KEY,
  SKILL_REJECT_REASONS,
  type CastEndMessage,
  type CastInterruptReason,
  type CastMessage,
  type CombatEventMessage,
  type CooldownsMessage,
  type EffectsMessage,
  type EffectView,
  type SkillApproachMessage,
  type SkillRejectedMessage,
  type SkillRejectReason,
  type SkillsMessage,
} from '@ronnage/protocol';
import {
  type ActiveEffect,
  type CastState,
  type CooldownSnapshot,
  SKILLS_ERRORS,
  type SimEvents,
  type SkillApproachState,
} from '@ronnage/sim';

/**
 * M7 (ADR 0031, docs/milestones/M7.md §3.2, §8.2): translation between the sim's `skills` /
 * `effects` state and events and the owner-only protocol messages `skills`, `cooldowns`,
 * `skill_rejected`, `cast`, `cast_end`, `skill_approach` (M4.16), `effects`, plus the skill entries of `combat_events` and
 * the cooldowns a leaving character carries to its next spawn. Pure; `ZoneRoom` keeps the last sent state per binding
 * (`SkillSent`) and decides who receives what after every step.
 */

// --- rejections -------------------------------------------------------------------------------

/** Sim `SKILLS_ERRORS` codes that are protocol reasons of the same name. */
const PASS_THROUGH: ReadonlySet<string> = new Set<string>(
  Object.values(SKILLS_ERRORS).filter((code) => Object.hasOwn(SKILL_REJECT_REASONS, code)),
);

/**
 * Sim `skills.use` reason -> protocol reason: the `SKILLS_ERRORS` codes map 1:1;
 * `invalid_actor`, `invalid_payload` and anything unknown become `invalid`.
 */
export function skillRejectReasonOf(simReason: string): SkillRejectReason {
  return PASS_THROUGH.has(simReason) ? (simReason as SkillRejectReason) : 'invalid';
}

/**
 * Sim reasons without a protocol reason of the same name, which say why in words of their own. M4.16: seated = the refusal of the
 * auto-attack: stand up first.
 */
const OWN_WORDS: Readonly<Record<string, { reason: SkillRejectReason; i18nKey: string }>> = {
  [SKILLS_ERRORS.held]: { reason: 'out_of_range', i18nKey: SIT_STAND_FIRST_I18N_KEY },
  [SKILLS_ERRORS.no_run]: { reason: 'out_of_range', i18nKey: SKILL_NO_RUN_I18N_KEY },
  [SKILLS_ERRORS.not_risen]: { reason: 'invalid_target', i18nKey: NOT_RISEN_I18N_KEY },
  [SKILLS_ERRORS.fights_alone]: { reason: 'invalid_target', i18nKey: FIGHTS_ALONE_I18N_KEY },
};

/** `skill_rejected {skillId, reason, i18nKey, seq?}` for a refused `skill_use`. */
export function skillRejectedMessage(
  skillId: string,
  simReason: string,
  seq?: number,
): SkillRejectedMessage {
  const words = Object.hasOwn(OWN_WORDS, simReason) ? OWN_WORDS[simReason] : undefined;
  const reason = words?.reason ?? skillRejectReasonOf(simReason);
  const message: SkillRejectedMessage = {
    skillId,
    reason,
    i18nKey: words?.i18nKey ?? SKILL_REJECT_REASONS[reason].i18nKey,
  };
  if (seq !== undefined) message.seq = seq;
  return message;
}

/**
 * Metric label for a skill id taken from a client message: content ids pass, anything else is
 * `unknown` (the regex-valid id is client input: unbounded label cardinality otherwise).
 */
export function skillLabelOf(skillId: unknown, content: Pick<ContentBundle, 'skills'>): string {
  return typeof skillId === 'string' && Object.hasOwn(content.skills, skillId)
    ? skillId
    : 'unknown';
}

// --- per-binding diff state -------------------------------------------------------------------

/**
 * What the current client of a binding was last told about skills and effects. `null` / `true` =
 * send on the next step (fresh after spawn, takeover and reconnection: `freshSkillSent()`).
 */
export interface SkillSent {
  /** Last `skills.known` (null = not sent to this client yet). */
  known: string[] | null;
  /** Send `cooldowns` after the step (initial state, or a cooldown / the GCD started). */
  cooldownsDirty: boolean;
  /** Digest of the last own `effects` list (null = not sent yet). */
  effectsSelf: string | null;
  /** Entity and digest of the last target `effects` (null = none sent for the current target). */
  effectsTarget: { entity: number; digest: string } | null;
}

export function freshSkillSent(): SkillSent {
  return { known: null, cooldownsDirty: true, effectsSelf: null, effectsTarget: null };
}

/** True when `known` differs from the last sent list (null = never sent). */
export function knownSkillsChanged(
  last: readonly string[] | null,
  known: readonly string[],
): boolean {
  if (last === null || last.length !== known.length) return true;
  return known.some((id, i) => last[i] !== id);
}

/** `skills {known}` (copied). */
export function skillsMessageOf(known: readonly string[]): SkillsMessage {
  return { known: [...known] };
}

/** `cooldowns {gcdMs, gcdTotalMs, entries}` from `cooldownsOf` (copied). */
export function cooldownsMessageOf(snapshot: CooldownSnapshot): CooldownsMessage {
  return {
    gcdMs: snapshot.gcdMs,
    gcdTotalMs: snapshot.gcdTotalMs,
    entries: snapshot.entries.map(({ skillId, remainingMs, totalMs }) => ({
      skillId,
      remainingMs,
      totalMs,
    })),
  };
}

// --- casts ------------------------------------------------------------------------------------

/**
 * `cast {skillId, targetId, castMs, seq?}` of `skills.cast_started`. The sim stores an absent
 * `seq` as 0, so `seq` 0 is not echoed (the client's counter starts at 1).
 */
export function castMessageOf(event: SimEvents['skills.cast_started']): CastMessage {
  const message: CastMessage = {
    skillId: event.skillId,
    targetId: event.target,
    castMs: event.castMs,
  };
  if (event.seq > 0) message.seq = event.seq;
  return message;
}

/**
 * `cast` re-announced to a new client (takeover, reconnection) while a cast runs: `castMs` = what
 * is left, so the new client's bar ends when the cast does.
 */
export function resumedCastMessageOf(cast: CastState, nowMs: number): CastMessage {
  const message: CastMessage = {
    skillId: cast.skillId,
    targetId: cast.target,
    castMs: Math.max(0, Math.round(cast.endsMs - nowMs)),
  };
  if (cast.seq > 0) message.seq = cast.seq;
  return message;
}

/** `skill_approach` of a walk into range (null = it is over). */
export function skillApproachMessageOf(walk: SkillApproachState | null): SkillApproachMessage {
  if (!walk) return { approach: null };
  const { skillId, target, seq } = walk;
  return { approach: { skillId, targetId: target, seq } };
}

function isInterruptReason(reason: unknown): reason is CastInterruptReason {
  return (CAST_INTERRUPT_REASONS as readonly unknown[]).includes(reason);
}

/** `cast_end {skillId, result, reason?}` of `skills.cast_ended` (reason only when interrupted). */
export function castEndMessageOf(event: SimEvents['skills.cast_ended']): CastEndMessage {
  const message: CastEndMessage = { skillId: event.skillId, result: event.result };
  if (event.result === 'interrupted' && isInterruptReason(event.reason)) {
    message.reason = event.reason;
  }
  return message;
}

/** Projected cast fields of a Player/MobState: skill id ('' = none), full cast length (uint16). */
export function castProjectionOf(cast: CastState | null): { casting: string; castMs: number } {
  if (!cast) return { casting: '', castMs: 0 };
  const castMs = Math.min(0xffff, Math.max(0, Math.round(cast.endsMs - cast.startedMs)));
  return { casting: cast.skillId, castMs };
}

// --- effects ----------------------------------------------------------------------------------

/** D2: whoever put an `untold` one on tells of it himself, or everybody who looks at the creature would learn of it. */
const isTold = ({ untold }: ActiveEffect): boolean => untold !== true;

/**
 * Change detection of an entity's effects: sorted `key:expiresAtMs:appliedAtMs` (a refresh changes
 * the times, an expiry removes the key, a cleanse may take only the root off). Remaining times are not part of it: the
 * client counts them down itself.
 */
export function effectsDigest(effects: readonly ActiveEffect[]): string {
  return effects
    .filter(isTold)
    .map(({ key, expiresAtMs, appliedAtMs, root }) =>
      [key, expiresAtMs, appliedAtMs, ...(root ? ['root'] : [])].join(':'),
    )
    .sort()
    .join('|');
}

/** One `EffectView`: remaining = `expiresAtMs − now` (≥ 0), total = the effect's duration. */
export function effectViewOf(effect: ActiveEffect, nowMs: number): EffectView {
  const view: EffectView = {
    skillId: effect.skillId,
    kind: effect.kind,
    remainingMs: Math.max(0, Math.round(effect.expiresAtMs - nowMs)),
    totalMs: effect.durationMs,
  };
  if (effect.root) view.root = true;
  if (effect.stagger) view.stagger = true;
  return view;
}

/**
 * `effects {entity, list, moveFactor?}` (list in the sim's order: application time, then key).
 * `moveFactor` is passed only for the own entity (the composed `move_speed` factor).
 */
export function effectsMessageOf(
  entity: number,
  effects: readonly ActiveEffect[],
  nowMs: number,
  moveFactor?: number,
): EffectsMessage {
  const message: EffectsMessage = {
    entity,
    list: effects.filter(isTold).map((effect) => effectViewOf(effect, nowMs)),
  };
  if (moveFactor !== undefined) message.moveFactor = moveFactor;
  return message;
}

// --- combat_events ----------------------------------------------------------------------------

/** `skills.hit` -> a `combat_events` entry with `skill` (same fields as a swing otherwise). */
export function skillHitEventOf(event: SimEvents['skills.hit']): CombatEventMessage {
  const { src, dst, skillId, dmg, crit, miss, killed, mark, absorbed } = event;
  return {
    src,
    dst,
    skill: skillId,
    dmg,
    crit,
    miss,
    killed,
    ...(mark ? { mark } : {}),
    ...(absorbed ? { absorbed } : {}),
  };
}

/** `skills.healed` -> an entry with `heal: true` (`dmg` = HP restored). */
export function skillHealEventOf(event: SimEvents['skills.healed']): CombatEventMessage {
  const { src, dst, skillId, amount } = event;
  return {
    src,
    dst,
    skill: skillId,
    dmg: amount,
    crit: false,
    miss: false,
    killed: false,
    heal: true,
  };
}

/**
 * `effects.ticked` -> an entry with `periodic: true` (+ `heal: true` for a hot). `src` = the
 * effect's source, 0 when it has none (gone or environment): the AOI filter then goes by `dst`.
 */
export function periodicEventOf(event: SimEvents['effects.ticked']): CombatEventMessage {
  const entry: CombatEventMessage = {
    src: event.source ?? 0,
    dst: event.entity,
    skill: event.skillId,
    dmg: event.amount,
    crit: false,
    miss: false,
    killed: event.kind === 'dot' && event.killed,
    periodic: true,
  };
  if (event.kind === 'hot') entry.heal = true;
  if (event.absorbed) entry.absorbed = event.absorbed;
  return entry;
}

// --- carried cooldowns (review fix security-1) ------------------------------------------------

/**
 * Running cooldowns of a character that left, in absolute sim time (`clock.nowMs` based), kept by
 * the room until its next spawn (ADR 0031 §11). `untilMs` = when the last timer runs out (prune).
 */
export interface CarriedCooldowns {
  gcdUntilMs: number;
  gcdTotalMs: number;
  entries: { skillId: string; readyAtMs: number; totalMs: number }[];
  untilMs: number;
}

/** Absolute form of a `cooldownsOf` snapshot taken at `nowMs`; null when nothing runs. */
export function carriedCooldownsOf(
  snapshot: CooldownSnapshot,
  nowMs: number,
): CarriedCooldowns | null {
  const entries = snapshot.entries
    .filter((entry) => entry.remainingMs > 0)
    .map(({ skillId, remainingMs, totalMs }) => ({
      skillId,
      readyAtMs: nowMs + remainingMs,
      totalMs,
    }));
  const gcdUntilMs = snapshot.gcdMs > 0 ? nowMs + snapshot.gcdMs : 0;
  const untilMs = Math.max(gcdUntilMs, ...entries.map((entry) => entry.readyAtMs));
  if (untilMs <= nowMs) return null;
  return { gcdUntilMs, gcdTotalMs: gcdUntilMs > 0 ? snapshot.gcdTotalMs : 0, entries, untilMs };
}

/**
 * The payload of `skills.restore_cooldowns` at `nowMs`: what is still left of the carried timers
 * (ones that ran out are dropped; relative like `cooldownsOf`).
 */
export function cooldownSnapshotAt(carried: CarriedCooldowns, nowMs: number): CooldownSnapshot {
  const gcdMs = Math.max(0, carried.gcdUntilMs - nowMs);
  return {
    gcdMs,
    gcdTotalMs: gcdMs > 0 ? carried.gcdTotalMs : 0,
    entries: carried.entries
      .filter((entry) => entry.readyAtMs > nowMs)
      .map(({ skillId, readyAtMs, totalMs }) => ({
        skillId,
        remainingMs: readyAtMs - nowMs,
        totalMs,
      })),
  };
}
