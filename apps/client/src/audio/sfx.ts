/**
 * One-shot selection and attenuation (M4.4 §6.5, pure). The engine plays what these functions
 * return; distances and limits come from the manifest rules.
 */
import type { AudioRules, SfxId, SkillSounds } from '@ronnage/content-schema';
import type { CombatEventMessage, CombatEventsMessage } from '@ronnage/protocol';
import type { Point2, UiSound } from './types';

/** A one-shot to play: gain multiplier (0–1, before the sfx volume) and optional stereo pan. */
export interface PlannedSfx {
  id: SfxId;
  gain: number;
  /** −1 (left) … 1 (right); null = centred, no panner. */
  pan: number | null;
}

export interface CombatSfxPlan {
  sounds: PlannedSfx[];
  /** The own character attacked or was hit (keeps the combat music alive). */
  ownCombat: boolean;
  /** The own character was killed by one of the events (`died` follows). */
  ownKilled: boolean;
}

/** Pan never goes fully to one ear. */
export const MAX_PAN = 0.8;

type DistanceRules = Pick<AudioRules, 'sfx_ref_distance_m' | 'sfx_max_distance_m'>;

/**
 * Linear distance attenuation: full volume up to the reference distance, fading to silence at the
 * max distance; null = too far, do not play.
 */
export function distanceGain(distance: number, rules: DistanceRules): number | null {
  const ref = rules.sfx_ref_distance_m;
  const max = rules.sfx_max_distance_m;
  if (distance >= max) return null;
  if (distance <= ref) return 1;
  return (max - distance) / (max - ref);
}

/**
 * Stereo pan of `source` heard at `listener` by a camera at horizontal angle `yaw` (the camera
 * rig places the camera at target + (sin yaw, cos yaw), so its right vector is (cos yaw, −sin
 * yaw)). Sine of the angle off the view direction, clamped to ±MAX_PAN.
 */
export function panFor(listener: Point2, source: Point2, yaw: number): number {
  const dx = source.x - listener.x;
  const dz = source.z - listener.z;
  const distance = Math.hypot(dx, dz);
  if (distance === 0) return 0;
  const side = (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / distance;
  return Math.max(-MAX_PAN, Math.min(MAX_PAN, side));
}

/**
 * Sound ids of one combat event: burn (M4.18) / miss / crit / hit, plus death when it killed. R2.1: a blow that a shield took
 * whole (`absorb`), and `own` = what the skill itself sounds like when it hits.
 */
export function combatEventSfx(
  event: Pick<CombatEventMessage, 'crit' | 'miss' | 'killed'> &
    Partial<Pick<CombatEventMessage, 'absorbed' | 'dmg' | 'hazard'>>,
  own?: SfxId,
): SfxId[] {
  const { absorbed = 0, crit, dmg, hazard, killed, miss } = event;
  let sounds: SfxId[];
  if (hazard !== undefined) sounds = ['burn'];
  else if (miss) sounds = ['miss'];
  else if (absorbed > 0 && dmg === 0) sounds = ['absorb'];
  else if (own !== undefined) sounds = crit ? [own, 'crit'] : [own];
  else sounds = [crit ? 'crit' : 'hit'];
  return killed ? [...sounds, 'death'] : sounds;
}

export interface CombatSfxContext {
  selfId: number | null;
  positionOf: (entityId: number) => Point2 | null;
  /** Own position; null before it is known (then only own events are heard). */
  listener: Point2 | null;
  /** Camera yaw for panning; null = no panning. */
  listenerYaw: number | null;
  rules: DistanceRules;
  /** R2.1: sounds of single skills. */
  skills?: Readonly<Record<string, SkillSounds>> | undefined;
}

/** Where a sound at a place is heard from, null = too far away or nobody listens. */
export function placed(
  at: Point2,
  { listener, listenerYaw, rules }: Pick<CombatSfxContext, 'listener' | 'listenerYaw' | 'rules'>,
): Pick<PlannedSfx, 'gain' | 'pan'> | null {
  if (!listener) return null;
  const gain = distanceGain(Math.hypot(at.x - listener.x, at.z - listener.z), rules);
  if (gain === null) return null;
  return { gain, pan: listenerYaw === null ? null : panFor(listener, at, listenerYaw) };
}

/**
 * One-shots of a `combat_events` message. Events involving the own character play at full
 * volume, centred, and mark combat; others are attenuated by distance from the listener and
 * skipped when out of range or without a position. The own death plays no `death` (the
 * `player_death` of `died()` follows instead).
 */
export function planCombatSfx(
  message: CombatEventsMessage,
  context: CombatSfxContext,
): CombatSfxPlan {
  const plan: CombatSfxPlan = { sounds: [], ownCombat: false, ownKilled: false };
  const { selfId } = context;
  /** R2.1: skills that were heard already: one swing is one sound, however many it hits. */
  const swung = new Set<string>();
  // M4.18: many characters on hot ground hiss once, the nearest one.
  let burn: PlannedSfx | null = null;
  const add = (sound: PlannedSfx) => {
    if (sound.id !== 'burn') plan.sounds.push(sound);
    else if (!burn || sound.gain > burn.gain) burn = sound;
  };
  for (const event of message.events) {
    const own = selfId !== null && (event.src === selfId || event.dst === selfId);
    const ownDeath = own && event.killed && event.dst === selfId;
    const sound = event.periodic === true ? undefined : context.skills?.[event.skill ?? '']?.hit;
    const swing = `${event.src} ${event.skill}`;
    const again = sound !== undefined && swung.has(swing);
    if (sound !== undefined && !event.miss) swung.add(swing);
    const ids = combatEventSfx(event, sound).filter(
      (id) => !(ownDeath && id === 'death') && !(again && id === sound),
    );
    if (ownDeath) plan.ownKilled = true;
    // The ground is no opponent: no combat music.
    else if (own && event.hazard === undefined) plan.ownCombat = true;
    if (own) {
      for (const id of ids) add({ id, gain: 1, pan: null });
      continue;
    }
    const position = context.positionOf(event.dst) ?? context.positionOf(event.src);
    const from = position && placed(position, context);
    if (from) for (const id of ids) add({ id, ...from });
  }
  if (burn) plan.sounds.push(burn);
  return plan;
}

const UI_SFX: Record<UiSound, SfxId> = {
  click: 'ui_click',
  hover: 'ui_hover',
  menu_open: 'menu_open',
  menu_close: 'menu_close',
  coins: 'coins',
  quest_accept: 'quest_accept',
  quest_progress: 'quest_progress',
  quest_complete: 'quest_complete',
  quest_chapter: 'quest_chapter',
};

/**
 * M6.1: how long the melody of a completed quest or chapter keeps the level-up waiting (ms), and how
 * long a level-up waits for one: `level_up` arrives just before `quest_completed`.
 */
export const QUEST_MELODY_MS: Partial<Record<UiSound, number>> = {
  quest_complete: 1_000,
  quest_chapter: 2_300,
};
export const LEVEL_UP_HOLD_MS = 120;

export function uiSfx(sound: UiSound): SfxId {
  return UI_SFX[sound];
}

/** Random variant: `files[floor(random() × length)]` (random in [0, 1)). */
export function pickVariant<T>(files: readonly T[], random: () => number): T {
  const index = Math.min(files.length - 1, Math.max(0, Math.floor(random() * files.length)));
  return files[index] as T;
}
