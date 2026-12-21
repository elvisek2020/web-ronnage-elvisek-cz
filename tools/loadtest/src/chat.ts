/**
 * Chatting bots (docs/milestones/M4.7.md §11.2): with `--chat <per-minute>` every bot says a
 * neutral Czech line in Okolí (`chat {channel: 'say'}`) at jittered intervals, and counts what it
 * sent, which own lines came back as echo, what it heard from others and every `chat_rejected` by
 * reason. A pure state machine like WalkController (time as `nowMs`, randomness via `Random`).
 */
import type { Random } from './nav';

/** Interval jitter: the delay is `60 / perMinute` s × a uniform factor in [1 − j, 1 + j]. */
export const CHAT_JITTER = 0.3;

/**
 * Up to this rate (per bot and minute) the server's limits must never refuse a bot line: fresh
 * characters may send one message per 4 s (burst 2), i.e. ~15 per minute, and the minimum jittered
 * interval at 6/min is 7 s. Above it rejections are only counted.
 */
export const CHAT_ASSERT_MAX_PER_MINUTE = 6;

/**
 * Short neutral phrases (no names, no links, nothing the filter refuses). A counter in Czech digit
 * words follows each phrase, so a bot never repeats itself within the repeat window: the filter
 * drops digits when it builds the spam key, words survive.
 */
export const CHAT_PHRASES = [
  'Pěkný den všem',
  'Jdu se projít k louce',
  'Někdo na lov',
  'Krásné počasí',
  'Kudy vede cesta k brodu',
  'Dávám si pauzu u ohně',
  'Zdravím z návsi',
  'Hledám parťáka na brouky',
  'Tady je klid',
  'Brzy se vrátím',
] as const;

const DIGIT_WORDS = ['nula', 'jedna', 'dva', 'tři', 'čtyři', 'pět', 'šest', 'sedm', 'osm', 'devět'];

/** Phrase `counter mod phrases` + the counter spelled in Czech digit words. */
export function chatLine(counter: number): string {
  const n = Math.max(0, Math.trunc(counter));
  const phrase = CHAT_PHRASES[n % CHAT_PHRASES.length] ?? CHAT_PHRASES[0];
  const words = String(n)
    .split('')
    .map((digit) => DIGIT_WORDS[Number(digit)] ?? 'nula');
  return `${phrase} (${words.join(' ')})`;
}

/** Next delay in ms for `perMinute` messages per minute (±`CHAT_JITTER`). */
export function chatDelayMs(perMinute: number, random: Random): number {
  const base = 60_000 / perMinute;
  return base * (1 - CHAT_JITTER + 2 * CHAT_JITTER * random());
}

export interface ChatCounters {
  /** `chat` messages sent. */
  sent: number;
  /** Own lines that came back as echo (`chat_message` from the own entity). */
  echoed: number;
  /** Lines of other players heard. */
  received: number;
  /** `chat_rejected` by reason. */
  rejected: Record<string, number>;
}

export function emptyChatCounters(): ChatCounters {
  return { sent: 0, echoed: 0, received: 0, rejected: {} };
}

/** Adds `from` into `into` (summary). */
export function addChatCounters(into: ChatCounters, from: ChatCounters): void {
  into.sent += from.sent;
  into.echoed += from.echoed;
  into.received += from.received;
  for (const [reason, count] of Object.entries(from.rejected)) {
    into.rejected[reason] = (into.rejected[reason] ?? 0) + count;
  }
}

/** Sum of `chat_rejected` of every reason. */
export function chatRejectedTotal(counters: ChatCounters): number {
  return Object.values(counters.rejected).reduce((a, b) => a + b, 0);
}

export class ChatController {
  readonly counters: ChatCounters = emptyChatCounters();
  private nextMs: number;
  private counter = 0;

  /** `perMinute` 0 = silent. The first line comes after one jittered interval. */
  constructor(
    private readonly random: Random,
    private readonly perMinute: number,
    nowMs: number,
    /** Bot index: spreads the phrase sequence so bots do not all say the same thing. */
    offset = 0,
  ) {
    this.counter = Math.max(0, Math.trunc(offset)) * 7;
    this.nextMs = perMinute > 0 ? nowMs + chatDelayMs(perMinute, random) : Infinity;
  }

  /** Text to send now (and schedules the next one), or null. */
  tick(nowMs: number): string | null {
    if (nowMs < this.nextMs) return null;
    this.nextMs = nowMs + chatDelayMs(this.perMinute, this.random);
    this.counters.sent++;
    return chatLine(this.counter++);
  }

  /** A `chat_message` arrived; `own` = it is the echo of this bot's line. */
  onMessage(own: boolean): void {
    if (own) this.counters.echoed++;
    else this.counters.received++;
  }

  onRejected(reason: string): void {
    this.counters.rejected[reason] = (this.counters.rejected[reason] ?? 0) + 1;
  }
}
