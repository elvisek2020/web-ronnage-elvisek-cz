/**
 * Players on the atlas of staff (ADR 0062 addendum, docs/modules/gm.md): `gm_map` for the gm and admin who
 * have the atlas open. The role, the audit row and `gm_result` stay in ZoneSocial, like with the other GM
 * commands. Works without the server's bots, too. While nobody watches, nothing is computed.
 */
import {
  type GmMapEntry,
  type GmMapMessage,
  STAFF_MAP_INTERVAL_MS,
  STAFF_MAP_LIMITS,
} from '@ronnage/protocol';
import type { EntityId } from '@ronnage/sim';
import { isStaff } from '../moderation/types';
import type { SocialMember, SocialStaffMap, StaffMapTicket } from './zone-social';

/** A character that stands in the world (the room's `PlayerState` satisfies it structurally). */
export interface StaffMapCharacter {
  readonly id: EntityId;
  readonly name: string;
  readonly level: number;
  readonly x: number;
  readonly z: number;
  readonly dead: boolean;
  readonly bot: boolean;
}

/** The narrow room surface `ZoneStaffMap` uses. */
export interface ZoneStaffMapHost {
  /** Everybody in the zone: also who lingers after a fight or waits for a reconnection. */
  characters(): Iterable<StaffMapCharacter>;
  /** The member is in the world and its connection is up. */
  isConnected(member: SocialMember): boolean;
}

function entryOf(character: StaffMapCharacter): GmMapEntry {
  const { id, name, level, x, z, dead, bot } = character;
  return {
    id,
    name,
    level,
    x: Math.round(x),
    z: Math.round(z),
    ...(dead ? { dead: true } : {}),
    ...(bot ? { bot: true } : {}),
  };
}

export class ZoneStaffMap implements SocialStaffMap {
  /** Who watches, with the connection that asked: a new one asks for itself. */
  private readonly watching = new Map<SocialMember, StaffMapTicket>();
  /** The last wish of a member: a slow `on` never overtakes the `off` that came after it. */
  private readonly wishes = new WeakMap<SocialMember, StaffMapTicket>();
  private sentAtMs = -Infinity;

  constructor(
    private readonly zoneId: string,
    private readonly host: ZoneStaffMapHost,
    /** Monotonic time (ms), the same as of `stepped`. */
    private readonly now: () => number,
  ) {}

  /** A `map_watch` came in: `off` counts at once, `on` gives the ticket for `start`. */
  wish(member: SocialMember, on: boolean): StaffMapTicket {
    const ticket = { client: member.client };
    this.wishes.set(member, ticket);
    if (!on) this.watching.delete(member);
    return ticket;
  }

  /** The audit row is written: the first list. False = the member is not in the world any more. */
  start(member: SocialMember, ticket: StaffMapTicket): boolean {
    if (!this.mayWatch(member)) return false;
    // Closed meanwhile, asked again, or another page plays the character now.
    if (this.wishes.get(member) !== ticket || member.client !== ticket.client) return true;
    if (this.watching.size === 0) this.sentAtMs = this.now();
    this.watching.set(member, ticket);
    this.send(member, this.entries());
    return true;
  }

  /** End of every room step. */
  stepped(nowMs: number): void {
    if (this.watching.size === 0 || nowMs - this.sentAtMs < STAFF_MAP_INTERVAL_MS) return;
    this.sentAtMs = nowMs;
    let entries: GmMapEntry[] | null = null;
    for (const [member, { client }] of this.watching) {
      if (member.client !== client || !this.mayWatch(member)) {
        this.watching.delete(member);
        continue;
      }
      this.send(member, (entries ??= this.entries()));
    }
  }

  /** Room disposal. */
  dispose(): void {
    this.watching.clear();
  }

  private mayWatch(member: SocialMember): boolean {
    return this.host.isConnected(member) && isStaff(member.social.role);
  }

  /** Real players first: only bots may be cut off. */
  private entries(): GmMapEntry[] {
    const players: GmMapEntry[] = [];
    const bots: GmMapEntry[] = [];
    for (const character of this.host.characters()) {
      (character.bot ? bots : players).push(entryOf(character));
    }
    return [...players, ...bots];
  }

  private send(member: SocialMember, entries: readonly GmMapEntry[]): void {
    const message: GmMapMessage = {
      zoneId: this.zoneId,
      entries: entries
        .filter(({ id }) => id !== member.entity)
        .slice(0, STAFF_MAP_LIMITS.maxEntries),
    };
    member.client.send('gm_map', message);
  }
}
