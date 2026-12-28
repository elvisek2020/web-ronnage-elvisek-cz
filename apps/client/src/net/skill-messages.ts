/**
 * M7 (docs/milestones/M7.md §3.2, §9.2): shape checks of the S→C skill, cast, effect and hotbar
 * messages. The server is trusted, but a malformed message must never crash the client: extra
 * fields are dropped, malformed entries skipped, texts always come from the protocol tables
 * (never from the wire).
 */
import {
  CAST_INTERRUPT_REASONS,
  EFFECT_KINDS,
  HOTBAR_REJECT_REASONS,
  FIGHTS_ALONE_I18N_KEY,
  HotbarEntrySchema,
  NOT_RISEN_I18N_KEY,
  SIT_STAND_FIRST_I18N_KEY,
  SKILL_NO_RUN_I18N_KEY,
  SKILL_PROTOCOL_LIMITS,
  SKILL_REJECT_REASONS,
  SkillRefSchema,
  type CastEndMessage,
  type CastInterruptReason,
  type CastMessage,
  type CooldownEntry,
  type CooldownsMessage,
  type EffectKind,
  type EffectView,
  type EffectsMessage,
  type HotbarEntry,
  type HotbarMessage,
  type HotbarRejectReason,
  type HotbarRejectedMessage,
  type SkillApproachMessage,
  type SkillRejectReason,
  type SkillRejectedMessage,
  type SkillsMessage,
} from '@ronnage/protocol';

/** Upper bound of list entries read from one message (skills, cooldowns, effects). */
export const MAX_SKILL_LIST = 64;
/** Sanity bound of any duration on the wire (ms): an hour, like the longest cooldown. */
export const MAX_DURATION_MS = 3_600_000;
/** Sanity bound of `effects.moveFactor` (content bounds 0.1–1.5 per stat; composed stays inside). */
const MOVE_FACTOR_MIN = 0.05;
const MOVE_FACTOR_MAX = 3;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const isEntityId = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;
const isSeq = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 0xffff_ffff;
const isDuration = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_DURATION_MS;
export const isSkillId = (value: unknown): value is string =>
  SkillRefSchema.safeParse(value).success;

/** `skills {known}`: valid, unique skill ids in server order; null when unusable. */
export function toSkills(value: unknown): SkillsMessage | null {
  if (!isRecord(value) || !Array.isArray(value.known)) return null;
  const known: string[] = [];
  for (const id of value.known.slice(0, MAX_SKILL_LIST)) {
    if (isSkillId(id) && !known.includes(id)) known.push(id);
  }
  return { known };
}

function toCooldownEntry(value: unknown): CooldownEntry | null {
  if (!isRecord(value)) return null;
  const { skillId, remainingMs, totalMs } = value;
  if (!isSkillId(skillId) || !isDuration(remainingMs) || !isDuration(totalMs)) return null;
  // A running cooldown is never longer than its full length.
  return { skillId, remainingMs: Math.min(remainingMs, totalMs), totalMs };
}

/** `cooldowns`: GCD (0 when malformed) and the valid running cooldowns; null when unusable. */
export function toCooldowns(value: unknown): CooldownsMessage | null {
  if (!isRecord(value)) return null;
  const entriesRaw = Array.isArray(value.entries) ? value.entries : [];
  const gcdTotalMs = isDuration(value.gcdTotalMs) ? value.gcdTotalMs : 0;
  const gcdMs = isDuration(value.gcdMs) ? Math.min(value.gcdMs, gcdTotalMs) : 0;
  const entries: CooldownEntry[] = [];
  for (const raw of entriesRaw.slice(0, MAX_SKILL_LIST)) {
    const entry = toCooldownEntry(raw);
    if (entry && entry.remainingMs > 0) entries.push(entry);
  }
  return { gcdMs, gcdTotalMs, entries };
}

/** M4.16 `skill_approach`: the walk into range, `{approach: null}` = none; null when unusable. */
export function toSkillApproach(value: unknown): SkillApproachMessage | null {
  if (!isRecord(value)) return null;
  if (value.approach === null) return { approach: null };
  if (!isRecord(value.approach)) return null;
  const { skillId, targetId, seq } = value.approach;
  if (!isSkillId(skillId) || !isEntityId(targetId) || !isSeq(seq)) return null;
  return { approach: { skillId, targetId, seq } };
}

/**
 * Reasons that may say why in words of their own: M4.16 seated („stand up first“), R2.2 no straight way for a run, a creature of
 * the own private fight that is still getting up, HN: somebody who has to fight alone.
 */
const OWN_WORDS: Partial<Record<SkillRejectReason, readonly unknown[]>> = {
  out_of_range: [SIT_STAND_FIRST_I18N_KEY, SKILL_NO_RUN_I18N_KEY],
  invalid_target: [NOT_RISEN_I18N_KEY, FIGHTS_ALONE_I18N_KEY],
};

/** `skill_rejected`: unknown reasons fall back to `invalid`; the key from the protocol table. */
export function toSkillRejected(value: unknown): SkillRejectedMessage | null {
  if (!isRecord(value)) return null;
  const { skillId, reason, seq } = value;
  const known: SkillRejectReason =
    typeof reason === 'string' && Object.hasOwn(SKILL_REJECT_REASONS, reason)
      ? (reason as SkillRejectReason)
      : 'invalid';
  const message: SkillRejectedMessage = {
    skillId: isSkillId(skillId) ? skillId : '',
    reason: known,
    i18nKey: OWN_WORDS[known]?.includes(value.i18nKey)
      ? (value.i18nKey as string)
      : SKILL_REJECT_REASONS[known].i18nKey,
  };
  if (isSeq(seq)) message.seq = seq;
  return message;
}

/** `cast`: own cast started; null without a valid skill id or length. */
export function toCast(value: unknown): CastMessage | null {
  if (!isRecord(value)) return null;
  const { skillId, targetId, castMs, seq } = value;
  if (!isSkillId(skillId) || !isDuration(castMs) || castMs <= 0) return null;
  const message: CastMessage = {
    skillId,
    targetId: isEntityId(targetId) ? targetId : null,
    castMs,
  };
  if (isSeq(seq)) message.seq = seq;
  return message;
}

/** `cast_end`: completed, or interrupted with a known reason (unknown reasons are dropped). */
export function toCastEnd(value: unknown): CastEndMessage | null {
  if (!isRecord(value)) return null;
  const { skillId, result, reason } = value;
  if (!isSkillId(skillId) || (result !== 'completed' && result !== 'interrupted')) return null;
  const message: CastEndMessage = { skillId, result };
  if (
    result === 'interrupted' &&
    typeof reason === 'string' &&
    (CAST_INTERRUPT_REASONS as readonly string[]).includes(reason)
  ) {
    message.reason = reason as CastInterruptReason;
  }
  return message;
}

function toEffectView(value: unknown): EffectView | null {
  if (!isRecord(value)) return null;
  const { skillId, kind, remainingMs, totalMs, root, stagger } = value;
  if (!isSkillId(skillId) || typeof kind !== 'string') return null;
  if (!(EFFECT_KINDS as readonly string[]).includes(kind)) return null;
  if (!isDuration(remainingMs) || !isDuration(totalMs)) return null;
  const view: EffectView = {
    skillId,
    kind: kind as EffectKind,
    remainingMs: Math.min(remainingMs, totalMs),
    totalMs,
  };
  if (root === true) view.root = true;
  if (stagger === true) view.stagger = true; // R2.1
  return view;
}

/** `effects`: the valid effects of one entity; `moveFactor` only when finite and sane. */
export function toEffects(value: unknown): EffectsMessage | null {
  if (!isRecord(value) || !isEntityId(value.entity) || !Array.isArray(value.list)) return null;
  const list: EffectView[] = [];
  for (const raw of value.list.slice(0, MAX_SKILL_LIST)) {
    const effect = toEffectView(raw);
    if (effect) list.push(effect);
  }
  const message: EffectsMessage = { entity: value.entity, list };
  const factor = value.moveFactor;
  if (
    typeof factor === 'number' &&
    Number.isFinite(factor) &&
    factor >= MOVE_FACTOR_MIN &&
    factor <= MOVE_FACTOR_MAX
  ) {
    message.moveFactor = factor;
  }
  return message;
}

/** `hotbar`: every slot an entry or null (a malformed slot counts as empty); null when unusable. */
export function toHotbar(value: unknown): HotbarMessage | null {
  if (!isRecord(value) || !Array.isArray(value.slots)) return null;
  if (value.slots.length === 0 || value.slots.length > SKILL_PROTOCOL_LIMITS.maxHotbarSlots) {
    return null;
  }
  const slots: (HotbarEntry | null)[] = value.slots.map((raw: unknown) => {
    const parsed = HotbarEntrySchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  });
  return { slots };
}

/** `hotbar_rejected`: unknown reasons fall back to `invalid`. */
export function toHotbarRejected(value: unknown): HotbarRejectedMessage | null {
  if (!isRecord(value)) return null;
  const { slot, reason } = value;
  const known: HotbarRejectReason =
    typeof reason === 'string' && Object.hasOwn(HOTBAR_REJECT_REASONS, reason)
      ? (reason as HotbarRejectReason)
      : 'invalid';
  return {
    slot: Number.isInteger(slot) && (slot as number) >= 0 ? (slot as number) : 0,
    reason: known,
    i18nKey: HOTBAR_REJECT_REASONS[known].i18nKey,
  };
}
