import type { ChatMessageChannel } from '@ronnage/protocol';
import type { PlayerReportContextLine } from '../moderation/types';

/**
 * One delivered chat line kept in memory for report context and name resolution (never written
 * to disk, never logged). A silently dropped whisper (the target blocked the sender) is kept too.
 */
export interface RingLine {
  readonly id: number;
  /** Epoch ms. */
  readonly ts: number;
  readonly channel: ChatMessageChannel;
  readonly fromAccountId: string;
  readonly fromCharacterId: string;
  readonly fromName: string;
  readonly fromNameKey: string;
  /** Whispers only. */
  readonly toCharacterId?: string;
  readonly toName?: string;
  readonly text: string;
}

/** Who wrote a recent line (block / report of a character that already left). */
export interface RecentSender {
  readonly accountId: string;
  readonly characterId: string;
  readonly name: string;
}

export interface ContextQuery {
  readonly targetCharacterId: string;
  readonly reporterCharacterId: string;
  readonly limit: number;
  readonly maxAgeMs: number;
  readonly nowMs: number;
}

/**
 * Fixed-capacity ring of the zone's last chat lines (docs/milestones/M4.7.md §6.1,
 * `moderation.chat.ring_buffer_lines`). Oldest lines are overwritten.
 */
export class ChatRingBuffer {
  private readonly lines: Array<RingLine | undefined>;
  private next = 0;
  private count = 0;

  constructor(readonly capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new Error(`ring buffer capacity must be a positive integer, got ${capacity}`);
    }
    this.lines = new Array<RingLine | undefined>(capacity);
  }

  push(line: RingLine): void {
    this.lines[this.next] = line;
    this.next = (this.next + 1) % this.capacity;
    this.count = Math.min(this.capacity, this.count + 1);
  }

  get size(): number {
    return this.count;
  }

  /** Every kept line, oldest first. */
  all(): RingLine[] {
    const out: RingLine[] = [];
    const first = (this.next - this.count + this.capacity) % this.capacity;
    for (let i = 0; i < this.count; i++) {
      const line = this.lines[(first + i) % this.capacity];
      if (line) out.push(line);
    }
    return out;
  }

  /** The sender of the newest line written by the character with this name key. */
  recentFrom(nameKey: string): RecentSender | undefined {
    const lines = this.all();
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]!;
      if (line.fromNameKey === nameKey) {
        return {
          accountId: line.fromAccountId,
          characterId: line.fromCharacterId,
          name: line.fromName,
        };
      }
    }
    return undefined;
  }

  /**
   * Report context, oldest first: the newest `limit` lines of the last `maxAgeMs` that the target
   * wrote on `say` / `zone`, plus whispers between the target and the reporter (either
   * direction). Whispers of the target to anybody else are never included (ADR 0023 §6).
   */
  contextFor(query: ContextQuery): PlayerReportContextLine[] {
    const { targetCharacterId: target, reporterCharacterId: reporter } = query;
    const cutoff = query.nowMs - query.maxAgeMs;
    const picked = this.all().filter((line) => {
      if (line.ts < cutoff) return false;
      if (line.channel !== 'whisper') return line.fromCharacterId === target;
      return (
        (line.fromCharacterId === target && line.toCharacterId === reporter) ||
        (line.fromCharacterId === reporter && line.toCharacterId === target)
      );
    });
    const limit = Math.max(0, Math.floor(query.limit));
    return picked.slice(Math.max(0, picked.length - limit)).map((line) => ({
      ts: line.ts,
      channel: line.channel,
      from: line.fromName,
      ...(line.channel === 'whisper' && line.toName !== undefined ? { to: line.toName } : {}),
      text: line.text,
    }));
  }
}
