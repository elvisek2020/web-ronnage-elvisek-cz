/** M6.1 (docs/milestones/M6.1.md §7.4): order, retries and waiting of the written-behind quest log. */
import { describe, expect, it, vi } from 'vitest';
import type { ActiveQuestRow, QuestLogChanges } from '../src/characters/quests';
import { QuestWrites } from '../src/rooms/quest-writes';

const CHARACTER = 'c1';
const row = (questId: string, counts: Record<string, number> = {}): ActiveQuestRow => ({
  questId,
  period: '',
  stage: 0,
  counts,
  points: {},
});

function harness() {
  const saved: QuestLogChanges[] = [];
  const gates: Array<{ resolve: () => void; reject: (error: Error) => void }> = [];
  const clock = { nowMs: 1_000 };
  let held = false;
  let busy = false;
  const onError = vi.fn();
  const writes = new QuestWrites({
    repository: {
      saveActive(_id, changes) {
        saved.push(changes);
        if (!held) return Promise.resolve();
        return new Promise<void>((resolve, reject) => gates.push({ resolve, reject }));
      },
    },
    chain: { runExclusive: (_id, task) => task(), isBusy: () => busy },
    onError,
    now: () => clock.nowMs,
  });
  return {
    writes,
    clock,
    saved,
    gates,
    onError,
    hold: (on: boolean) => (held = on),
    setBusy: (on: boolean) => (busy = on),
  };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('QuestWrites', () => {
  it('coalesces, writes once and forgets', async () => {
    const h = harness();
    h.writes.add(CHARACTER, { update: [row('quest.a', { a: 1 })] });
    h.writes.add(CHARACTER, { update: [row('quest.a', { a: 2 })] });
    h.writes.add(CHARACTER, {});
    expect(h.writes.dirty()).toEqual([CHARACTER]);
    expect(h.writes.writeCounters(CHARACTER)).toBe(true);
    await h.writes.settled();
    expect(h.saved).toEqual([{ remove: [], insert: [], update: [row('quest.a', { a: 2 })] }]);
    expect(h.writes.dirty()).toEqual([]);
    h.writes.flush(CHARACTER);
    await h.writes.settled();
    expect(h.saved).toHaveLength(1);
  });

  it('counters wait while the chain of the character is busy', () => {
    const h = harness();
    h.writes.add(CHARACTER, { update: [row('quest.a', { a: 1 })] });
    h.setBusy(true);
    expect(h.writes.writeCounters(CHARACTER)).toBe(false);
    expect(h.saved).toEqual([]);
    expect(h.writes.dirty()).toEqual([CHARACTER]);
  });

  it('two writes of a character never overlap: the newer one lands last', async () => {
    const h = harness();
    h.hold(true);
    h.writes.add(CHARACTER, { update: [row('quest.a', { a: 1 })] });
    h.writes.writeCounters(CHARACTER);
    h.writes.add(CHARACTER, { update: [row('quest.a', { a: 2 })] });
    expect(h.writes.writeCounters(CHARACTER)).toBe(false);
    h.writes.flush(CHARACTER);
    await tick();
    expect(h.saved).toHaveLength(1);
    // Not confirmed yet: a log read now has to count both.
    expect(h.writes.pendingOf(CHARACTER).update).toEqual([row('quest.a', { a: 2 })]);
    h.gates[0]?.resolve();
    await tick();
    expect(h.saved).toHaveLength(2);
    expect(h.saved[1]?.update).toEqual([row('quest.a', { a: 2 })]);
    h.gates[1]?.resolve();
    await h.writes.settled();
    expect(h.writes.pendingOf(CHARACTER)).toEqual({ remove: [], insert: [], update: [] });
  });

  it('a failed batch goes back in front of the newer changes', async () => {
    const h = harness();
    h.hold(true);
    h.writes.add(CHARACTER, { insert: [row('quest.a'), row('quest.b')] });
    h.writes.flush(CHARACTER);
    h.writes.add(CHARACTER, {
      update: [row('quest.a', { a: 1 })],
      remove: [{ questId: 'quest.b', period: '' }],
    });
    h.gates[0]?.reject(new Error('no DB'));
    await h.writes.settled();
    expect(h.onError).toHaveBeenCalledOnce();
    h.hold(false);
    h.writes.writeCounters(CHARACTER);
    await h.writes.settled();
    expect(h.saved[1]).toEqual({
      remove: [{ questId: 'quest.b', period: '' }],
      insert: [row('quest.a', { a: 1 })],
      update: [row('quest.a', { a: 1 })],
    });
  });

  it('knows whether a write finished since a moment, for some minutes', async () => {
    const h = harness();
    const write = async (id: string) => {
      h.writes.add(id, { update: [row('quest.a', { a: 1 })] });
      h.writes.flush(id);
      await h.writes.settled();
    };
    expect(h.writes.writtenSince(CHARACTER, 0)).toBe(false);
    await write(CHARACTER);
    expect(h.writes.writtenSince(CHARACTER, 1_000)).toBe(true);
    expect(h.writes.writtenSince(CHARACTER, 1_001)).toBe(false);
    h.clock.nowMs += 6 * 60_000;
    await write('c2');
    expect(h.writes.writtenSince(CHARACTER, 0)).toBe(false);
    expect(h.writes.writtenSince('c2', h.clock.nowMs)).toBe(true);
  });

  it('the drain tries a batch that failed earlier once more and names what is still missing', async () => {
    const h = harness();
    h.hold(true);
    h.writes.add(CHARACTER, { insert: [row('quest.a')] });
    h.writes.flush(CHARACTER);
    h.gates[0]?.reject(new Error('no DB'));
    await h.writes.settled();
    const refused = h.writes.finish();
    await tick();
    h.gates[1]?.reject(new Error('still no DB'));
    expect(await refused).toEqual([CHARACTER]);
    expect(h.saved).toHaveLength(2);
    h.hold(false);
    expect(await h.writes.finish()).toEqual([]);
    expect(h.saved).toHaveLength(3);
    expect(h.saved[2]?.insert).toEqual([row('quest.a')]);
    expect(await h.writes.finish()).toEqual([]);
    expect(h.saved).toHaveLength(3);
  });

  it('a finished quest is forgotten', () => {
    const h = harness();
    h.writes.add(CHARACTER, { update: [row('quest.a', { a: 1 })] });
    h.writes.finished(CHARACTER, 'quest.a');
    expect(h.writes.dirty()).toEqual([]);
    h.writes.finished(CHARACTER, 'quest.a');
  });
});
