import { describe, expect, it } from 'vitest';
import { journalOfDeath, journalOfLevelUp, journalOfXpGain, RespawnTracker } from './journal';

const t = (key: string) => `T(${key})`;

describe('Deník entries', () => {
  it('writes XP, XP with SP, and nothing for an empty kill', () => {
    expect(journalOfXpGain({ xp: 42, sp: 0, source: 3 })).toEqual({
      i18nKey: 'ui.chat.journal_xp',
      params: { xp: 42 },
    });
    expect(journalOfXpGain({ xp: 42, sp: 2, source: null })).toEqual({
      i18nKey: 'ui.chat.journal_xp_sp',
      params: { xp: 42, sp: 2 },
    });
    expect(journalOfXpGain({ xp: 0, sp: 0, source: 3 })).toBeNull();
  });

  it('writes a level-up', () => {
    expect(journalOfLevelUp({ level: 5 })).toEqual({
      i18nKey: 'ui.chat.journal_level_up',
      params: { level: 5 },
    });
  });

  it('names the killer: translated mob, player name, or unknown', () => {
    expect(journalOfDeath({ killerId: 9, killerNameKey: 'mob.grey_wolf.name' }, t)).toEqual({
      i18nKey: 'ui.chat.journal_died',
      params: { killer: 'T(mob.grey_wolf.name)' },
    });
    expect(journalOfDeath({ killerId: 9, killerName: 'Borek' }, t)).toEqual({
      i18nKey: 'ui.chat.journal_died',
      params: { killer: 'Borek' },
    });
    expect(journalOfDeath({ killerId: null }, t)).toEqual({
      i18nKey: 'ui.chat.journal_died_unknown',
    });
  });

  it('writes a respawn only when the own flag goes from dead to alive', () => {
    const tracker = new RespawnTracker();
    expect(tracker.update(false)).toBeNull();
    expect(tracker.update(true)).toBeNull();
    expect(tracker.update(true)).toBeNull();
    expect(tracker.update(false)).toEqual({ i18nKey: 'ui.chat.journal_respawned' });
    expect(tracker.update(false)).toBeNull();
    tracker.update(true);
    tracker.reset();
    expect(tracker.update(false)).toBeNull();
  });
});
