import { ChatTextSchema } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  CHAT_JITTER,
  CHAT_PHRASES,
  ChatController,
  addChatCounters,
  chatDelayMs,
  chatLine,
  chatRejectedTotal,
  emptyChatCounters,
} from './chat';
import { seededRandom } from './nav';

describe('chat lines', () => {
  it('cycles the phrases with a digit-word counter that survives the spam key', () => {
    expect(chatLine(0)).toBe(`${CHAT_PHRASES[0]} (nula)`);
    expect(chatLine(12)).toBe(`${CHAT_PHRASES[2]} (jedna dva)`);
    // digits are dropped by the filter's spam key: the counter must not rely on them
    for (let i = 0; i < 200; i++) expect(/\d/.test(chatLine(i))).toBe(false);
    const lines = new Set(Array.from({ length: 500 }, (_, i) => chatLine(i)));
    expect(lines.size).toBe(500);
  });

  it('produces valid chat texts without links', () => {
    for (let i = 0; i < 50; i++) {
      const line = chatLine(i * 997);
      expect(ChatTextSchema.safeParse(line).success).toBe(true);
      expect(line).not.toMatch(/https?:|www\.|\.[a-z]{2,}\b/i);
    }
  });
});

describe('chatDelayMs', () => {
  it('jitters around 60 / perMinute seconds by ±30 %', () => {
    expect(chatDelayMs(4, () => 0)).toBeCloseTo(15_000 * (1 - CHAT_JITTER));
    expect(chatDelayMs(4, () => 0.5)).toBeCloseTo(15_000);
    expect(chatDelayMs(4, () => 1)).toBeCloseTo(15_000 * (1 + CHAT_JITTER));
    // at 6/min the shortest gap (7 s) stays above the fresh-character rate (one per 4 s)
    expect(chatDelayMs(6, () => 0)).toBeGreaterThan(4_000);
  });
});

describe('ChatController', () => {
  it('stays silent at 0 per minute', () => {
    const chat = new ChatController(seededRandom(1), 0, 0);
    expect(chat.tick(0)).toBeNull();
    expect(chat.tick(10 * 60_000)).toBeNull();
    expect(chat.counters.sent).toBe(0);
  });

  it('sends about perMinute lines per minute, never two within the minimum gap', () => {
    const chat = new ChatController(seededRandom(7), 4, 0, 3);
    const sentAt: number[] = [];
    const lines: string[] = [];
    for (let now = 0; now <= 10 * 60_000; now += 250) {
      const line = chat.tick(now);
      if (line) {
        sentAt.push(now);
        lines.push(line);
      }
    }
    expect(chat.counters.sent).toBe(sentAt.length);
    expect(sentAt.length).toBeGreaterThanOrEqual(30);
    expect(sentAt.length).toBeLessThanOrEqual(50);
    for (let i = 1; i < sentAt.length; i++) {
      expect((sentAt[i] as number) - (sentAt[i - 1] as number)).toBeGreaterThanOrEqual(
        15_000 * (1 - CHAT_JITTER) - 250,
      );
    }
    expect(new Set(lines).size).toBe(lines.length);
  });

  it('counts echoes, heard lines and rejections', () => {
    const chat = new ChatController(seededRandom(1), 4, 0);
    chat.onMessage(true);
    chat.onMessage(false);
    chat.onMessage(false);
    chat.onRejected('rate_limited');
    chat.onRejected('rate_limited');
    expect(chat.counters).toEqual({
      sent: 0,
      echoed: 1,
      received: 2,
      rejected: { rate_limited: 2 },
    });
    expect(chatRejectedTotal(chat.counters)).toBe(2);
    const total = emptyChatCounters();
    addChatCounters(total, chat.counters);
    addChatCounters(total, chat.counters);
    expect(total).toEqual({ sent: 0, echoed: 2, received: 4, rejected: { rate_limited: 4 } });
  });
});
