import { describe, expect, it } from 'vitest';
import { toEventProgress, toEventReward, toEventState } from './event-messages';

const invasion = {
  id: 'event.ashen_raid',
  kind: 'invasion',
  nameKey: 'event.ashen_raid.name',
  phase: 'running',
  wave: 2,
  waves: 3,
  mobsLeft: 4,
  endsAt: 1_000_000,
  remainingMs: 420_000,
} as const;

const boost = {
  id: 'xp_boost',
  kind: 'xp_boost',
  nameKey: 'event.xp_boost.name',
  phase: 'running',
  xpFactor: 2,
  xpSource: 'schedule',
  endsAt: 2_000_000,
  remainingMs: 3_600_000,
} as const;

describe('toEventState (M5.1)', () => {
  it('keeps valid invasion and boost states', () => {
    expect(toEventState(invasion)).toEqual(invasion);
    expect(toEventState(boost)).toEqual(boost);
    expect(toEventState({ ...invasion, phase: 'announced', wave: 0, mobsLeft: undefined })).toEqual(
      { ...invasion, phase: 'announced', wave: 0, mobsLeft: undefined },
    );
    expect(toEventState({ ...invasion, phase: 'success', outcome: 'success' })?.outcome).toBe(
      'success',
    );
    expect(
      toEventState({
        id: 'xp_boost',
        kind: 'xp_boost',
        nameKey: 'event.xp_boost.name',
        phase: 'ended',
      }),
    ).not.toBeNull();
    // A manual boost without an end (until `off`).
    const manual = { ...boost, xpSource: 'manual', endsAt: undefined, remainingMs: undefined };
    expect(toEventState(manual)?.xpSource).toBe('manual');
  });

  it('rejects malformed or inconsistent states', () => {
    for (const bad of [
      null,
      'x',
      [],
      {},
      { ...invasion, extra: 1 },
      { ...invasion, kind: 'raid' },
      { ...invasion, phase: 'paused' },
      { ...invasion, wave: 4 },
      { ...invasion, waves: 0 },
      { ...invasion, mobsLeft: -1 },
      { ...invasion, remainingMs: 1.5 },
      { ...invasion, xpFactor: 2 },
      { ...invasion, outcome: 'won' },
      { ...boost, xpFactor: undefined },
      { ...boost, xpFactor: 0.5 },
      { ...boost, xpFactor: 11 },
      { ...boost, id: 'event.ashen_raid' },
      { ...boost, phase: 'announced' },
      { ...boost, xpSource: 'gm' },
    ]) {
      expect(toEventState(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('toEventProgress (M5.1)', () => {
  it('keeps valid progress and rejects the rest', () => {
    expect(toEventProgress({ id: 'event.ashen_raid', share: 0.25, eligible: true })).toEqual({
      id: 'event.ashen_raid',
      share: 0.25,
      eligible: true,
    });
    for (const bad of [
      null,
      { id: 'event.ashen_raid', share: 1.5, eligible: true },
      { id: 'event.ashen_raid', share: -0.1, eligible: true },
      { id: 'event.ashen_raid', share: 0.2 },
      { id: 'ashen_raid', share: 0.2, eligible: false },
      { id: 'event.ashen_raid', share: 0.2, eligible: false, x: 1 },
    ]) {
      expect(toEventProgress(bad)).toBeNull();
    }
  });
});

describe('toEventReward (M5.1)', () => {
  const reward = {
    id: 'event.ashen_raid',
    nameKey: 'event.ashen_raid.name',
    xp: 300,
    sp: 30,
    currency: 120,
    items: [{ itemId: 'item.healing_draught', qty: 2 }],
  };

  it('keeps valid rewards', () => {
    expect(toEventReward(reward)).toEqual(reward);
    expect(toEventReward({ ...reward, items: [], itemsForfeited: true })?.itemsForfeited).toBe(
      true,
    );
  });

  it('rejects malformed rewards', () => {
    for (const bad of [
      null,
      { ...reward, xp: -1 },
      { ...reward, currency: 1.5 },
      { ...reward, items: [{ itemId: 'item.x', qty: 0 }] },
      { ...reward, items: Array.from({ length: 9 }, () => ({ itemId: 'item.x', qty: 1 })) },
      { ...reward, nameKey: '' },
      { ...reward, extra: true },
    ]) {
      expect(toEventReward(bad)).toBeNull();
    }
  });
});
