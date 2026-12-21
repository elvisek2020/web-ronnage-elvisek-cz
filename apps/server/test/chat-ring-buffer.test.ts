/**
 * M4.7 ring buffer, rate buckets and repeat guard (docs/milestones/M4.7.md §6.1, ADR 0023 §6):
 * capacity, name resolution, report context privacy (third-party whispers never included), age
 * limit, pruning without timers.
 */
import { describe, expect, it } from 'vitest';
import { ChatRateBuckets, ChatRingBuffer, RepeatGuard, type RingLine } from '../src/chat';

const T0 = 1_000_000;
let id = 0;

function line(overrides: Partial<RingLine> & Pick<RingLine, 'fromName'>): RingLine {
  id += 1;
  const from = overrides.fromName;
  return {
    id,
    ts: T0,
    channel: 'say',
    fromAccountId: `acct-${from}`,
    fromCharacterId: `char-${from}`,
    fromNameKey: from.toLocaleLowerCase('cs'),
    text: `řádek ${id}`,
    ...overrides,
  };
}

describe('ChatRingBuffer', () => {
  it('keeps the newest `capacity` lines, oldest first', () => {
    const ring = new ChatRingBuffer(3);
    for (let i = 0; i < 5; i++) ring.push(line({ fromName: 'Alda', text: `t${i}` }));
    expect(ring.size).toBe(3);
    expect(ring.all().map((l) => l.text)).toEqual(['t2', 't3', 't4']);
  });

  it('refuses a non-positive capacity', () => {
    expect(() => new ChatRingBuffer(0)).toThrow();
  });

  it('resolves the newest sender of a name key', () => {
    const ring = new ChatRingBuffer(10);
    ring.push(line({ fromName: 'Alda' }));
    ring.push(line({ fromName: 'Alda', fromAccountId: 'acct-new', fromCharacterId: 'char-new' }));
    ring.push(line({ fromName: 'Bára' }));
    expect(ring.recentFrom('alda')).toEqual({
      accountId: 'acct-new',
      characterId: 'char-new',
      name: 'Alda',
    });
    expect(ring.recentFrom('cyril')).toBeUndefined();
  });

  it('gives report context of the target only, with whispers between target and reporter', () => {
    const ring = new ChatRingBuffer(50);
    ring.push(line({ fromName: 'Cíl', text: 'veřejně' }));
    ring.push(line({ fromName: 'Cíl', channel: 'zone', text: 'zóna' }));
    ring.push(line({ fromName: 'Jiný', text: 'cizí' }));
    ring.push(
      line({
        fromName: 'Cíl',
        channel: 'whisper',
        toCharacterId: 'char-Hlásič',
        toName: 'Hlásič',
        text: 'šepot hlásiči',
      }),
    );
    ring.push(
      line({
        fromName: 'Hlásič',
        channel: 'whisper',
        toCharacterId: 'char-Cíl',
        toName: 'Cíl',
        text: 'odpověď',
      }),
    );
    ring.push(
      line({
        fromName: 'Cíl',
        channel: 'whisper',
        toCharacterId: 'char-Třetí',
        toName: 'Třetí',
        text: 'soukromé pro třetího',
      }),
    );
    ring.push(line({ fromName: 'Hlásič', text: 'hlásič veřejně' }));
    const context = ring.contextFor({
      targetCharacterId: 'char-Cíl',
      reporterCharacterId: 'char-Hlásič',
      limit: 20,
      maxAgeMs: 60_000,
      nowMs: T0,
    });
    expect(context).toEqual([
      { ts: T0, channel: 'say', from: 'Cíl', text: 'veřejně' },
      { ts: T0, channel: 'zone', from: 'Cíl', text: 'zóna' },
      { ts: T0, channel: 'whisper', from: 'Cíl', to: 'Hlásič', text: 'šepot hlásiči' },
      { ts: T0, channel: 'whisper', from: 'Hlásič', to: 'Cíl', text: 'odpověď' },
    ]);
    expect(JSON.stringify(context)).not.toContain('třetího');
  });

  it('limits the context by age and by count (the newest lines win)', () => {
    const ring = new ChatRingBuffer(50);
    ring.push(line({ fromName: 'Cíl', ts: T0 - 61_000, text: 'staré' }));
    for (let i = 0; i < 5; i++)
      ring.push(line({ fromName: 'Cíl', ts: T0 - 1000 + i, text: `n${i}` }));
    const context = ring.contextFor({
      targetCharacterId: 'char-Cíl',
      reporterCharacterId: 'char-X',
      limit: 3,
      maxAgeMs: 60_000,
      nowMs: T0,
    });
    expect(context.map((c) => c.text)).toEqual(['n2', 'n3', 'n4']);
  });
});

describe('ChatRateBuckets', () => {
  const rate = { per_s: 1, burst: 2 };
  it('refills continuously and caps at the burst', () => {
    const buckets = new ChatRateBuckets();
    expect(buckets.take('a', { rate }, 0)).toEqual({ ok: true });
    expect(buckets.take('a', { rate }, 0)).toEqual({ ok: true });
    expect(buckets.take('a', { rate }, 0)).toEqual({ ok: false, retryInS: 1 });
    expect(buckets.take('a', { rate }, 10_000)).toEqual({ ok: true });
    expect(buckets.take('a', { rate }, 10_000)).toEqual({ ok: true });
    expect(buckets.take('a', { rate }, 10_000).ok).toBe(false);
  });

  it('reports the wait of the emptier bucket', () => {
    const buckets = new ChatRateBuckets();
    const zoneRate = { per_s: 0.1, burst: 1 };
    expect(buckets.take('a', { rate, zoneRate }, 0)).toEqual({ ok: true });
    expect(buckets.take('a', { rate, zoneRate }, 0)).toEqual({ ok: false, retryInS: 10 });
  });

  it('prunes accounts whose buckets are full again', () => {
    const buckets = new ChatRateBuckets();
    buckets.take('a', { rate }, 0);
    buckets.take('b', { rate }, 0);
    buckets.prune(500);
    expect(buckets.size).toBe(2);
    buckets.prune(1000);
    expect(buckets.size).toBe(0);
  });
});

describe('RepeatGuard', () => {
  it('forgets keys after the window and prunes idle accounts', () => {
    const guard = new RepeatGuard(1000, 1);
    guard.record('a', 'k', 0);
    expect(guard.allows('a', 'k', 999)).toBe(false);
    expect(guard.allows('a', 'other', 999)).toBe(true);
    expect(guard.allows('a', 'k', 1000)).toBe(true);
    guard.record('b', 'k', 0);
    guard.prune(5000);
    expect(guard.size).toBe(0);
  });
});
