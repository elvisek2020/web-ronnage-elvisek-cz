/**
 * D1 (docs/modules/client-party.md): what the frame of a friend says, what may be done with him and which line stands beside him. Pure.
 */
import type { PartyRules } from '@ronnage/content-schema';
import type { PartyCallId, PartySign } from '@ronnage/protocol';
import { carriedFactor } from '@ronnage/shared';
import { bearingTo, distance, wrapPi } from '../ui/nav/geometry';
import type { Friend } from './party-store';

/** Below this share of health the frame gets the red edge of the own gauge. */
export const LOW_PCT = 30;
/** The arrow turns by steps, so that it is not written every moment (°). */
const ARROW_STEP_DEG = 10;

/** What the state of the zone says about somebody in sight; it is newer than `party_state`. */
export interface InSight {
  readonly x: number;
  readonly z: number;
  readonly hpPct: number;
  readonly dead: boolean;
  readonly sitting: boolean;
}

export interface FrameView {
  readonly member: number;
  readonly seat: number;
  readonly name: string;
  readonly classId: string;
  readonly level: number;
  /** Level of his body while he is in step, null = his own. */
  readonly body: number | null;
  readonly hpPct: number;
  readonly mpPct: number;
  readonly low: boolean;
  readonly sign: PartySign | null;
  /** Whole seconds of a lost connection. */
  readonly leftS: number | null;
  /** He is not here to be selected or walked to. */
  readonly gone: boolean;
  /** The own character is in step with him. */
  readonly inStep: boolean;
  /** Out of sight: which way (° clockwise from up) and how far. */
  readonly way: { readonly deg: number; readonly metres: number } | null;
  /** Called out of sight a moment ago: over his head nobody would see it. */
  readonly call: PartyCallId | null;
}

export interface FrameWorld {
  readonly now: number;
  /** Where the own figure stands. */
  readonly self: { readonly x: number; readonly z: number } | null;
  /** Bearing of the camera (rad, clockwise from north). */
  readonly bearing: number;
}

export function frameOf(
  friend: Friend,
  seen: InSight | null,
  place: { readonly x: number; readonly z: number } | null,
  call: PartyCallId | null,
  stepsWith: number | null,
  { bearing, now, self }: FrameWorld,
): FrameView {
  const gone = friend.sign === 'away';
  let sign = friend.sign ?? null;
  // The state of the zone comes first: he fell, or stands again.
  if (seen?.dead && sign !== 'away' && sign !== 'lost') sign = 'fell';
  else if (seen && !seen.dead && sign === 'fell') sign = null;
  if (seen && !seen.dead && sign === null && seen.sitting) sign = 'sits';
  const hpPct = gone ? 0 : (seen?.hpPct ?? friend.hpPct ?? 0);
  // A lost connection stands still: its words need the room, the maps have the place.
  const away = !seen && !gone && sign !== 'lost' && self && place;
  const deg = away
    ? (wrapPi(bearingTo(self.x, self.z, place.x, place.z) - bearing) * 180) / Math.PI
    : 0;
  return {
    member: friend.member,
    seat: friend.seat,
    name: friend.name,
    classId: friend.classId,
    level: friend.level,
    body: friend.body !== undefined && friend.body !== friend.level ? friend.body : null,
    hpPct,
    mpPct: gone ? 0 : (friend.mpPct ?? 0),
    low: !gone && hpPct > 0 && hpPct < LOW_PCT,
    sign,
    leftS:
      sign === 'lost' && friend.untilMs !== null
        ? Math.max(0, Math.ceil((friend.untilMs - now) / 1000))
        : null,
    gone,
    inStep: stepsWith === friend.member,
    way: away
      ? {
          deg: Math.round(deg / ARROW_STEP_DEG) * ARROW_STEP_DEG,
          metres: Math.round(distance(self.x, self.z, place.x, place.z)),
        }
      : null,
    call: seen ? null : call,
  };
}

/** What the menu of a frame offers, in this order. */
export type FriendAction =
  'help' | 'step' | 'step_end' | 'meet' | 'calls' | 'whisper' | 'remove' | 'leave';

/** Where he is and what he does, as far as the own client sees it. */
export interface FriendNow {
  /** Metres to him, null = unknown. */
  readonly metres: number | null;
  /** In sight, with a living creature as his target. */
  readonly hunts: boolean;
}

export interface OwnNow {
  /** The real level. */
  readonly level: number;
  /** Member the own character is in step with. */
  readonly stepsWith: number | null;
  readonly fighting: boolean;
  /** Until „Sejít se“ works again (ms). */
  readonly meetWaitMs: number;
  /** G1: a guest writes to nobody. */
  readonly silent: boolean;
}

export interface FriendOption {
  readonly action: FriendAction;
  /** Why it cannot be used now (an i18n key), absent = it can. The server decides anyway. */
  readonly off?: string;
}

export function friendOptions(
  friend: Pick<Friend, 'level' | 'member' | 'mine' | 'sign'>,
  own: OwnNow,
  /** `balance.party`; both parts can be left out of it. */
  rules: { readonly calls?: PartyRules['calls']; readonly meet?: PartyRules['meet'] },
  anybodyHere: boolean,
  { hunts, metres }: FriendNow = { metres: null, hunts: false },
): readonly FriendOption[] {
  const here = friend.sign !== 'away';
  const inStep = own.stepsWith === friend.member;
  const busy = own.fighting ? { off: 'error.party.in_combat' } : {};
  const options: FriendOption[] = [];
  // First, because it is the one that is asked for in a fight: everybody strikes the same creature then.
  if (here && hunts) options.push({ action: 'help' });
  // In a fight it waits for the end of it, the server says so.
  if (inStep) options.push({ action: 'step_end' });
  else if (here && friend.level < own.level) options.push({ action: 'step', ...busy });
  // Beside him a trip would only begin its rest.
  if (here && rules.meet && !(metres !== null && metres <= rules.meet.near_m))
    options.push({
      action: 'meet',
      ...(own.meetWaitMs > 0 ? { off: 'ui.party.meet_wait' } : busy),
    });
  if (rules.calls && anybodyHere) options.push({ action: 'calls' });
  if (here && !own.silent) options.push({ action: 'whisper' });
  if (friend.mine) options.push({ action: 'remove' });
  options.push({ action: 'leave' });
  return options;
}

/**
 * The one line beside the frames. `offer` = the own character is much stronger than this friend and may take his strength; `carried` = the friend is much
 * stronger, and the own character learns less beside him. Both ask the reward itself (`carriedFactor`), on the ground of the weaker one, so the line is never wrong
 * about the pay.
 */
export interface StepNote {
  readonly kind: 'offer' | 'carried';
  readonly member: number;
  /** Level of the weaker one. */
  readonly level: number;
}

export function stepNote(
  friends: readonly Friend[],
  own: Pick<OwnNow, 'fighting' | 'level' | 'stepsWith'>,
  /** Metres to him, null = unknown. */
  metresTo: (friend: Friend) => number | null,
  rules: Pick<PartyRules, 'reward' | 'step'>,
  hidden: ReadonlySet<string>,
): StepNote | null {
  const isCarried = (level: number, body: number) =>
    carriedFactor(body, { level, mobLevel: level }, rules.reward) < 1;
  const near = friends.filter((friend) => {
    const metres = metresTo(friend);
    return friend.sign !== 'away' && metres !== null && metres <= rules.step.range_m;
  });
  const notes: StepNote[] = [];
  if (own.stepsWith === null && !own.fighting) {
    const weakest = near
      .filter(({ level }) => isCarried(level, own.level))
      .sort((a, b) => a.level - b.level)[0];
    if (weakest) notes.push({ kind: 'offer', member: weakest.member, level: weakest.level });
  }
  if (own.stepsWith === null) {
    const strongest = near
      .filter(({ body, level }) => isCarried(own.level, body ?? level))
      .sort((a, b) => (b.body ?? b.level) - (a.body ?? a.level))[0];
    if (strongest) notes.push({ kind: 'carried', member: strongest.member, level: own.level });
  }
  return notes.find((note) => !hidden.has(noteKey(note))) ?? null;
}

export const noteKey = ({ kind, member }: Pick<StepNote, 'kind' | 'member'>): string =>
  `${kind}:${member}`;
