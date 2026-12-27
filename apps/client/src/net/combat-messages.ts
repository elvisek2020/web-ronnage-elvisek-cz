/**
 * Shape checks of the M3 combat messages. The server is trusted, but a malformed message must
 * never crash the client; texts always come from the protocol tables, never from the wire (only
 * the markers `SIT_STAND_FIRST_I18N_KEY` (M4.9) and `NOT_RISEN_I18N_KEY` of their refusals are kept).
 */
import {
  AUTO_ATTACK_STOP_REASONS,
  COMBAT_REJECT_REASONS,
  NOT_RISEN_I18N_KEY,
  SIT_STAND_FIRST_I18N_KEY,
  type AutoAttackMessage,
  type AutoAttackStopReason,
  type CombatEventMessage,
  type CombatEventsMessage,
  type CombatRejectReason,
  type CombatRejectedMessage,
  type DiedMessage,
  type VitalsMessage,
} from '@ronnage/protocol';
import { isHazardId } from './hazard-messages';

/** Upper bound of events accepted from one `combat_events` message (anything above is dropped). */
export const MAX_COMBAT_EVENTS = 256;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const isEntityId = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

function toCombatEvent(value: unknown): CombatEventMessage | null {
  if (!isRecord(value)) return null;
  const { src, dst, dmg, crit, miss, killed, skill, heal, periodic, hazard, absorbed, mark } =
    value;
  if (!isEntityId(src) || !isEntityId(dst) || !isCount(dmg)) return null;
  const event: CombatEventMessage = {
    src,
    dst,
    dmg,
    crit: crit === true,
    miss: miss === true,
    killed: killed === true,
  };
  if (typeof skill === 'string') event.skill = skill;
  // M7 (protocol v9): a skill heal / heal-over-time tick restores `dmg` HP (never a miss, crit or
  // kill); `periodic` marks damage- and heal-over-time ticks.
  if (heal === true) {
    event.heal = true;
    event.crit = false;
    event.miss = false;
    event.killed = false;
  }
  if (periodic === true) event.periodic = true;
  if (isHazardId(hazard)) event.hazard = hazard; // M4.18
  // R2.1: what a shield took beside `dmg`, and that it came from a mark on the ground.
  if (isCount(absorbed) && absorbed > 0) event.absorbed = absorbed;
  if (mark === true) event.mark = true;
  return event;
}

/** Valid events of a `combat_events` message (malformed ones are skipped); null if unusable. */
export function toCombatEvents(value: unknown): CombatEventsMessage | null {
  if (!isRecord(value) || !Array.isArray(value.events)) return null;
  const tick = typeof value.tick === 'number' && Number.isFinite(value.tick) ? value.tick : 0;
  const events: CombatEventMessage[] = [];
  for (const raw of value.events.slice(0, MAX_COMBAT_EVENTS)) {
    const event = toCombatEvent(raw);
    if (event) events.push(event);
  }
  return { tick, events };
}

export function isVitalsMessage(value: unknown): value is VitalsMessage {
  if (!isRecord(value)) return false;
  const { hp, maxHp, mp, maxMp } = value;
  return isCount(hp) && isCount(maxHp) && isCount(mp) && isCount(maxMp);
}

export function toAutoAttack(value: unknown): AutoAttackMessage | null {
  if (!isRecord(value)) return null;
  const { target, reason } = value;
  if (target !== null && !isEntityId(target)) return null;
  const message: AutoAttackMessage = { target };
  if (
    typeof reason === 'string' &&
    (AUTO_ATTACK_STOP_REASONS as readonly string[]).includes(reason)
  ) {
    message.reason = reason as AutoAttackStopReason;
  }
  return message;
}

const COMBAT_ACTIONS = ['target', 'attack', 'respawn'] as const;

/**
 * Reasons that may come with words of their own. M4.9: a seated attacker's out-of-reach target („stand up first“); a creature of
 * the own private fight that is still getting up.
 */
const OWN_WORDS: Partial<Record<CombatRejectReason, string>> = {
  out_of_range: SIT_STAND_FIRST_I18N_KEY,
  not_attackable: NOT_RISEN_I18N_KEY,
};

/** Unknown reasons fall back to `invalid`; the i18n key comes from `COMBAT_REJECT_REASONS`. */
export function toCombatRejected(value: unknown): CombatRejectedMessage | null {
  if (!isRecord(value)) return null;
  const { action, reason, i18nKey } = value;
  if (typeof action !== 'string' || !(COMBAT_ACTIONS as readonly string[]).includes(action)) {
    return null;
  }
  const known: CombatRejectReason =
    typeof reason === 'string' && Object.hasOwn(COMBAT_REJECT_REASONS, reason)
      ? (reason as CombatRejectReason)
      : 'invalid';
  const words = OWN_WORDS[known];
  return {
    action: action as CombatRejectedMessage['action'],
    reason: known,
    i18nKey:
      words !== undefined && words === i18nKey ? words : COMBAT_REJECT_REASONS[known].i18nKey,
  };
}

/** i18n keys of mob names look like `mob.grey_wolf.name`. */
const NAME_KEY = /^[a-z0-9_]+(?:\.[a-z0-9_]+)+$/;
const MAX_NAME_LENGTH = 64;

export function toDied(value: unknown): DiedMessage | null {
  if (!isRecord(value)) return null;
  const { killerId, killerNameKey, killerName, hazard } = value;
  const message: DiedMessage = { killerId: isEntityId(killerId) ? killerId : null };
  if (typeof killerNameKey === 'string' && NAME_KEY.test(killerNameKey)) {
    message.killerNameKey = killerNameKey;
  }
  if (typeof killerName === 'string' && killerName.length <= MAX_NAME_LENGTH) {
    message.killerName = killerName;
  }
  if (isHazardId(hazard)) message.hazard = hazard; // M4.18
  return message;
}
