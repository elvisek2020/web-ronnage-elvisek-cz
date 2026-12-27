import type { Moderation } from '@ronnage/content-schema';
import {
  type AccountRole,
  CHAT_GUEST_WHISPER_KEY,
  CHAT_REJECT_REASONS,
  type ChatMessage,
  type ChatPayload,
  type ChatRejectedMessage,
  type ChatRejectReason,
} from '@ronnage/protocol';
import {
  characterNameKey,
  chatSpamKey,
  checkChatText,
  collapseRepeatedChars,
} from '@ronnage/shared';
import { type ActiveMute, isStaff } from '../moderation/types';
import { type BucketSet, ChatRateBuckets } from './rate-buckets';
import { RepeatGuard } from './repeat-guard';
import { ChatRingBuffer, type RingLine } from './ring-buffer';

/** A connected, spawned character (the room's binding as the chat sees it). */
export interface ChatParticipant {
  readonly entity: number;
  readonly characterId: string;
  readonly accountId: string;
  readonly name: string;
  readonly nameKey: string;
  readonly role: AccountRole;
  /** Blocked ACCOUNT ids. */
  readonly blocks: ReadonlySet<string>;
  /** G1 (ADR 0098): cannot answer (a guest, or a character with a given name): a whisper to it is refused. */
  readonly silent?: boolean;
}

export interface ChatSender extends ChatParticipant {
  /**
   * `characterNameKey` of the character names the sender's account blocked (as stored): only a
   * whisper to exactly such a name is refused with `you_blocked`.
   */
  readonly blockedNameKeys: ReadonlySet<string>;
  /** `character.created_at` (stricter limits while younger than `new_character.age_minutes`). */
  readonly createdAtMs: number;
  readonly mute: ActiveMute | null;
}

/** Implemented by the room over its bindings and the sim (AOI, positions). */
export interface ChatDirectory {
  /** Online character by `characterNameKey`, lingering characters excluded. */
  byNameKey(nameKey: string): ChatParticipant | undefined;
  /** Characters within `radiusM` of the entity AND in its AOI, without the entity itself. */
  nearby(entity: number, radiusM: number): ChatParticipant[];
  /** Every online character, lingering characters excluded (the sender may be included). */
  everyone(): ChatParticipant[];
}

export type ChatOutcome =
  | { kind: 'rejected'; message: ChatRejectedMessage }
  | {
      kind: 'delivered';
      message: ChatMessage;
      /** Who gets `message` (never the sender, never an account that blocked the sender). */
      recipients: ChatParticipant[];
      /** The sender's own copy (whispers carry `toName`). */
      echo: ChatMessage;
    };

/** True when the mute is in force at `nowMs` (null `until` = permanent). */
export function muteActive(mute: ActiveMute | null, nowMs: number): boolean {
  return mute !== null && (mute.until === null || mute.until.getTime() > nowMs);
}

/** `chat_rejected` for a mute (permanent: own key, no params). */
export function mutedRejection(mute: ActiveMute): ChatRejectedMessage {
  if (mute.until === null) {
    return { reason: 'muted', i18nKey: 'chat.rejected.muted_permanent' };
  }
  return {
    reason: 'muted',
    i18nKey: CHAT_REJECT_REASONS.muted.i18nKey,
    params: { until: mute.until.getTime() },
  };
}

export function chatRejection(
  reason: Exclude<ChatRejectReason, 'muted' | 'rate_limited'>,
  params?: Record<string, string | number>,
): ChatRejectedMessage {
  return { reason, i18nKey: CHAT_REJECT_REASONS[reason].i18nKey, ...(params ? { params } : {}) };
}

const rejected = (message: ChatRejectedMessage): ChatOutcome => ({ kind: 'rejected', message });

/**
 * The zone's chat (docs/milestones/M4.7.md §6.1, ADR 0023): limits, filter, repeat guard,
 * routing and the in-memory ring buffer. Pure core: no Colyseus, no DB, no logging; time comes
 * from the injected `now` (the room passes `Date.now`). Message ids are a zone counter.
 */
export class ChatService {
  readonly ring: ChatRingBuffer;
  private readonly buckets = new ChatRateBuckets();
  private readonly repeats: RepeatGuard;
  private nextId = 1;

  constructor(
    private readonly rules: Moderation,
    private readonly now: () => number = Date.now,
  ) {
    this.ring = new ChatRingBuffer(rules.chat.ring_buffer_lines);
    this.repeats = new RepeatGuard(rules.chat.repeat.window_s * 1000, rules.chat.repeat.max_same);
  }

  /** The rate profile of a sender (new characters are stricter), docs §6.1 step 2. */
  bucketsFor(sender: Pick<ChatSender, 'createdAtMs'>, channel: ChatPayload['channel']): BucketSet {
    const { chat } = this.rules;
    const ageMs = this.now() - sender.createdAtMs;
    const young = ageMs < chat.new_character.age_minutes * 60_000;
    const rate = young ? chat.new_character.rate : chat.rate;
    const zoneRate = young ? chat.new_character.zone_rate : chat.zone_rate;
    return channel === 'zone' ? { rate, zoneRate } : { rate };
  }

  send(sender: ChatSender, payload: ChatPayload, directory: ChatDirectory): ChatOutcome {
    const nowMs = this.now();
    const { chat, filter } = this.rules;

    // 1. Mute.
    if (sender.mute && muteActive(sender.mute, nowMs)) return rejected(mutedRejection(sender.mute));

    // 2. Rate (every later step has consumed a token).
    const taken = this.buckets.take(
      sender.accountId,
      this.bucketsFor(sender, payload.channel),
      nowMs,
    );
    if (!taken.ok) {
      return rejected({
        reason: 'rate_limited',
        i18nKey: CHAT_REJECT_REASONS.rate_limited.i18nKey,
        retryInS: taken.retryInS,
        params: { seconds: taken.retryInS },
      });
    }

    // 3. Text: collapse long runs, then the filter.
    const text = collapseRepeatedChars(payload.text, chat.max_repeated_chars);
    const verdict = checkChatText(text, filter);
    if (!verdict.ok) return rejected(chatRejection(verdict.reason));

    // 4. Repeats (only accepted messages are recorded, below).
    const spamKey = chatSpamKey(text, filter);
    if (!this.repeats.allows(sender.accountId, spamKey, nowMs)) {
      return rejected(chatRejection('repeated'));
    }

    // 5. Route.
    let recipients: ChatParticipant[];
    let target: ChatParticipant | undefined;
    if (payload.channel === 'say') {
      recipients = directory.nearby(sender.entity, chat.say_radius_m);
    } else if (payload.channel === 'zone') {
      recipients = directory.everyone();
    } else {
      target = directory.byNameKey(characterNameKey(payload.to));
      if (!target) return rejected(chatRejection('not_found', { name: payload.to }));
      if (target.characterId === sender.characterId) return rejected(chatRejection('self'));
      if (target.silent) {
        const params = { name: target.name };
        return rejected({ reason: 'guest', i18nKey: CHAT_GUEST_WHISPER_KEY, params });
      }
      if (sender.blocks.has(target.accountId)) {
        if (sender.blockedNameKeys.has(target.nameKey)) {
          return rejected(chatRejection('you_blocked', { name: target.name }));
        }
        // Another character of a blocked account: `you_blocked` would reveal that both share
        // an account, so it goes like a whisper to a blocker (normal echo, delivered to nobody).
        recipients = [];
      } else {
        recipients = [target];
      }
    }

    // 6. Blocks: whoever blocked the sender's account gets nothing (a whisper is dropped
    // silently, the sender still sees the normal echo).
    recipients = recipients.filter(
      (r) => r.characterId !== sender.characterId && !r.blocks.has(sender.accountId),
    );

    // 7. Message.
    this.repeats.record(sender.accountId, spamKey, nowMs);
    const message: ChatMessage = {
      id: this.nextId++,
      channel: payload.channel,
      fromEntityId: sender.entity,
      fromName: sender.name,
      ...(isStaff(sender.role) ? { staff: sender.role as Exclude<AccountRole, 'player'> } : {}),
      text,
      ts: nowMs,
    };
    const echo: ChatMessage = target ? { ...message, toName: target.name } : message;
    const line: RingLine = {
      id: message.id,
      ts: nowMs,
      channel: payload.channel,
      fromAccountId: sender.accountId,
      fromCharacterId: sender.characterId,
      fromName: sender.name,
      fromNameKey: sender.nameKey,
      ...(target ? { toCharacterId: target.characterId, toName: target.name } : {}),
      text,
    };
    this.ring.push(line);
    return { kind: 'delivered', message, recipients, echo };
  }
}
