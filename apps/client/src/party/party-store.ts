/**
 * D1 (docs/modules/client-party.md): what the server said about the own bond, with its times turned into those of this page. Pure, the time is passed in
 * (`performance.now()`). The frames, the window, the maps and the names in the world read only this.
 */
import {
  PARTY_PLACES_INTERVAL_MS,
  type PartyCalledMessage,
  type PartyCallId,
  type PartyInvitedMessage,
  type PartyListMessage,
  type PartyMember,
  type PartyStateMessage,
} from '@ronnage/protocol';

interface Ground {
  readonly x: number;
  readonly z: number;
}

/** After `self` the bond comes at once or there is none: so long the old picture stays (ms). */
export const STATE_WAIT_MS = 2_000;
/** A call stands at the frame for so long (ms). */
export const CALL_SHOWN_MS = 4_000;
/** Farther than anybody runs between two messages: a jump, no walk (m). */
const JUMP_M = 40;

export interface Friend extends PartyMember {
  /** Until when `away` or `lost` lasts, null = neither. */
  readonly untilMs: number | null;
}

export interface Invitation {
  readonly id: number;
  readonly name: string;
  readonly classId: string;
  readonly level: number;
  readonly untilMs: number;
  /** All of its time, for the line that runs out. */
  readonly totalMs: number;
}

interface Way {
  readonly from: Ground;
  readonly to: Ground;
  readonly since: number;
}
interface Heard {
  readonly call: PartyCallId;
  readonly atMs: number;
}
interface CallMark extends Ground {
  readonly untilMs: number;
}

const placeOn = ({ from, to, since }: Way, now: number): Ground => {
  const share = Math.min(1, Math.max(0, (now - since) / PARTY_PLACES_INTERVAL_MS));
  return { x: from.x + (to.x - from.x) * share, z: from.z + (to.z - from.z) * share };
};

export class PartyStore {
  private ownValue: PartyStateMessage['own'] = null;
  private friendsValue: readonly Friend[] = [];
  private inviteValue: Invitation | null = null;
  private meetAtMs = 0;
  private readonly ways = new Map<number, Way>();
  private readonly heard = new Map<number, Heard>();
  private readonly marks = new Map<number, CallMark>();
  /** `self` came: whatever does not come again until then is over. */
  private staleAtMs: number | null = null;
  private freshBond = true;
  private freshInvite = true;
  /** Rows of „Kdo právě hraje“, null = not asked yet. */
  people: PartyListMessage['people'] | null = null;

  /** Null = no bond. */
  get own(): PartyStateMessage['own'] {
    return this.ownValue;
  }
  /** The others, by their places. */
  get friends(): readonly Friend[] {
    return this.friendsValue;
  }
  get invite(): Invitation | null {
    return this.inviteValue;
  }

  friend(member: number): Friend | null {
    return this.friendsValue.find((one) => one.member === member) ?? null;
  }

  /** With whom the own character is in step. */
  get stepsWith(): Friend | null {
    const { step } = this.ownValue ?? {};
    return step ? this.friend(step.member) : null;
  }

  state(message: PartyStateMessage, now: number): void {
    this.freshBond = true;
    this.ownValue = message.own;
    this.meetAtMs = now + (message.own?.meetMs ?? 0);
    this.friendsValue = message.own
      ? [...message.members]
          .sort((a, b) => a.seat - b.seat)
          .map((member) => ({
            ...member,
            untilMs: member.leftMs === undefined ? null : now + member.leftMs,
          }))
      : [];
    for (const { member, at } of this.friendsValue) {
      const way = this.ways.get(member);
      if (!at) {
        this.ways.delete(member);
        continue;
      }
      if (way && way.to.x === at.x && way.to.z === at.z) continue;
      const here = way ? placeOn(way, now) : at;
      const from = Math.hypot(here.x - at.x, here.z - at.z) > JUMP_M ? at : here;
      this.ways.set(member, { from, to: at, since: now });
    }
    for (const map of [this.ways, this.heard, this.marks])
      for (const member of map.keys())
        if (!this.friend(member) && member !== this.ownValue?.member) map.delete(member);
  }

  invited({ invite }: PartyInvitedMessage, now: number): void {
    this.freshInvite = true;
    if (!invite) {
      this.inviteValue = null;
      return;
    }
    const { leftMs, ...card } = invite;
    const before = this.inviteValue?.id === invite.id ? this.inviteValue.totalMs : 0;
    this.inviteValue = {
      ...card,
      untilMs: now + leftMs,
      totalMs: Math.max(before, leftMs, 1),
    };
  }

  /** The player answered: the card goes at once. */
  answered(): void {
    this.inviteValue = null;
  }

  called({ at, call, member }: PartyCalledMessage, now: number, markMs: number): void {
    this.heard.set(member, { call, atMs: now });
    if (at && member !== this.ownValue?.member)
      this.marks.set(member, { ...at, untilMs: now + markMs });
  }

  /** What a member called a moment ago, null = nothing. */
  callOf(member: number, now: number): PartyCallId | null {
    const heard = this.heard.get(member);
    return heard && now - heard.atMs < CALL_SHOWN_MS ? heard.call : null;
  }

  /** Where „Sem!“ was called. */
  markOf(member: number, now: number): Ground | null {
    const mark = this.marks.get(member);
    if (!mark) return null;
    if (now < mark.untilMs) return mark;
    this.marks.delete(member);
    return null;
  }

  /** Where he is, gliding between two messages; null = nobody knows. */
  placeOf(member: number, now: number): Ground | null {
    const way = this.ways.get(member);
    return way ? placeOn(way, now) : null;
  }

  /** Until „Sejít se“ works again (ms). */
  meetWaitMs(now: number): number {
    return this.ownValue ? Math.max(0, this.meetAtMs - now) : 0;
  }

  /** `self`: the server says the bond and the card again, if there still are any. */
  entered(now: number): void {
    this.staleAtMs = now + STATE_WAIT_MS;
    this.freshBond = false;
    this.freshInvite = false;
  }

  /**
   * Every frame. `ended` = after `self` no bond came (once per `self`, also when there was none before): the server forgot it, or there was none.
   */
  check(now: number): { readonly changed: boolean; readonly ended: boolean } {
    let changed = false;
    let ended = false;
    if (this.inviteValue && now >= this.inviteValue.untilMs) {
      this.inviteValue = null;
      changed = true;
    }
    if (this.staleAtMs !== null && now >= this.staleAtMs) {
      this.staleAtMs = null;
      if (!this.freshInvite && this.inviteValue) {
        this.inviteValue = null;
        changed = true;
      }
      if (!this.freshBond) {
        changed ||= this.ownValue !== null;
        this.state({ own: null, members: [] }, now);
        ended = true;
      }
    }
    return { changed, ended };
  }
}
