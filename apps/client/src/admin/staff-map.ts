/**
 * Players on the atlas of staff (ADR 0062 addendum, docs/modules/client-world-map.md): asks the server for
 * `gm_map` while a gm or admin has the atlas open, and says where everybody stands between two messages.
 * No DOM; the timers are the ones of the page (fake ones in the test).
 */
import {
  type AccountRole,
  type GmCommandPayload,
  type GmMapEntry,
  STAFF_MAP_INTERVAL_MS,
} from '@ronnage/protocol';
import { toGmMap } from '../net/staff-map-messages';
import type { AtlasCharacter } from '../ui/atlas/types';
import type { MarkEntity } from '../ui/nav/marks';
import { ADMIN_SEND_GAP_MS, isStaffRole, toAdminGmResult } from './admin-model';

/** The room of the connection, as far as it is needed here. */
export interface StaffMapRoom {
  onMessage<T = unknown>(type: string, handler: (message: T) => void): unknown;
}

export interface StaffMapOptions {
  /** `gm_command`; false = nothing was sent. */
  send(payload: GmCommandPayload): boolean;
  /** The server refused: said inside the open map, the chat does not echo quiet commands. */
  refused(i18nKey: string): void;
  now?: () => number;
}

/** What the maps draw instead of the dots of the area of interest. */
export interface StaffMapMarks {
  readonly characters: readonly AtlasCharacter[];
  /** Entities that are no dots any more: drawn as characters, or hidden bots. */
  readonly taken: ReadonlySet<number>;
}

/** Without a list for so long (a lost question) the map asks again. */
export const STAFF_MAP_SILENCE_MS = 3 * STAFF_MAP_INTERVAL_MS;
/** Farther than anybody runs between two messages: a jump, no walk. */
export const STAFF_MAP_JUMP_M = 80;

/** One character of the last message, on its way from where it was drawn to where it stands now. */
interface Mark {
  readonly entry: GmMapEntry;
  from: { x: number; z: number };
  to: { x: number; z: number };
  since: number;
}

function positionOf({ from, to, since }: Mark, now: number): { x: number; z: number } {
  const share = Math.min(1, Math.max(0, (now - since) / STAFF_MAP_INTERVAL_MS));
  return { x: from.x + (to.x - from.x) * share, z: from.z + (to.z - from.z) * share };
}

export class StaffMap {
  private readonly now: () => number;
  private room: StaffMapRoom | null = null;
  private role: AccountRole = 'player';
  /** `chat_status` came after the last `self`: the role counts for this connection. */
  private isRoleKnown = false;
  private isOpen = false;
  /** The server was asked and did not refuse. */
  private isAsked = false;
  private isRefused = false;
  private lastSentMs = Number.NEGATIVE_INFINITY;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private marks = new Map<number, Mark>();

  constructor(private readonly options: StaffMapOptions) {
    this.now = options.now ?? (() => performance.now());
  }

  /** The atlas was opened or closed. */
  setOpen(open: boolean): void {
    if (open === this.isOpen) return;
    this.isOpen = open;
    this.isRefused = false;
    if (!open) this.marks.clear();
    this.sync();
  }

  /** Every `chat_status`. */
  setRole(role: AccountRole): void {
    this.role = role;
    this.isRoleKnown = true;
    if (!isStaffRole(role)) this.marks.clear();
    this.sync();
  }

  setRoom(room: StaffMapRoom | null): void {
    if (room === this.room) return;
    this.room = room;
    this.marks.clear();
    this.entered();
    if (!room) return;
    const listen = (type: string, handler: (payload: unknown) => void) =>
      room.onMessage(type, (payload) => {
        if (this.room === room) handler(payload);
      });
    listen('gm_map', (payload) => {
      const message = toGmMap(payload);
      if (message && this.isWanted()) this.take(message.entries);
    });
    listen('gm_result', (payload) => {
      const result = toAdminGmResult(payload);
      if (result?.cmd !== 'map_watch' || result.ok || !this.isWanted()) return;
      this.isRefused = true;
      this.sync();
      this.options.refused(result.i18nKey);
    });
  }

  /** `self`: the server knows no question of ours; `chat_status` follows and asks again. */
  entered(): void {
    this.isAsked = false;
    this.isRoleKnown = false;
    this.isRefused = false;
    this.sync();
  }

  destroy(): void {
    this.isOpen = false;
    this.room = null;
    this.marks.clear();
    this.stopTimer();
  }

  /**
   * Everybody to draw now. Whoever is in the area of interest stands where the world draws it (it moves more
   * smoothly) and is drawn once; the others glide from message to message.
   */
  characters(
    seen: Iterable<MarkEntity>,
    { showBots, targetId }: { showBots: boolean; targetId: number | null },
  ): StaffMapMarks {
    const now = this.now();
    const taken = new Set<number>();
    for (const entity of seen) {
      if (entity.kind !== 'player') continue;
      const mark = this.marks.get(entity.id);
      if (mark) {
        // It goes on from here once it is out of sight.
        mark.from = mark.to = { x: entity.x, z: entity.z };
        mark.since = now;
      }
      if (mark || (entity.bot && !showBots)) taken.add(entity.id);
    }
    const characters: AtlasCharacter[] = [];
    for (const mark of this.marks.values()) {
      const { id, name, level, dead, bot } = mark.entry;
      if (bot && !showBots) continue;
      characters.push({
        id,
        name,
        level,
        bot: bot === true,
        dead: dead === true,
        ring: id === targetId,
        ...positionOf(mark, now),
      });
    }
    // Real players over the bots.
    characters.sort((a, b) => Number(b.bot) - Number(a.bot));
    return { characters, taken };
  }

  // --- asking --------------------------------------------------------------------------------

  private isWanted(): boolean {
    return this.isOpen && this.room !== null && this.isRoleKnown && isStaffRole(this.role);
  }

  private stopTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private later(ms: number, task: () => void): void {
    this.stopTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      task();
    }, ms);
  }

  /** Makes the server's side follow the wish, at the pace of the other GM commands. */
  private sync(): void {
    const on = this.isWanted() && !this.isRefused;
    if (on === this.isAsked) {
      if (on) this.awaitList();
      else this.stopTimer();
      return;
    }
    // Without the role (or the room) there is nobody to tell: the server stopped by itself.
    if (!on && (this.room === null || !isStaffRole(this.role) || this.isRefused)) {
      this.isAsked = false;
      this.stopTimer();
      return;
    }
    const waitMs = this.lastSentMs + ADMIN_SEND_GAP_MS - this.now();
    if (waitMs > 0) {
      this.later(waitMs, () => this.sync());
      return;
    }
    this.lastSentMs = this.now();
    this.isAsked = on;
    this.options.send({ cmd: 'map_watch', on });
    if (on) this.awaitList();
    else this.stopTimer();
  }

  private awaitList(): void {
    this.later(STAFF_MAP_SILENCE_MS, () => {
      this.isAsked = false;
      this.sync();
    });
  }

  private take(entries: readonly GmMapEntry[]): void {
    const now = this.now();
    const before = this.marks;
    this.marks = new Map(
      entries.map((entry) => {
        const to = { x: entry.x, z: entry.z };
        const known = before.get(entry.id);
        const at = known ? positionOf(known, now) : to;
        const isJump = Math.hypot(at.x - to.x, at.z - to.z) > STAFF_MAP_JUMP_M;
        return [entry.id, { entry, from: isJump ? to : at, to, since: now }];
      }),
    );
    if (this.isAsked) this.awaitList();
  }
}
