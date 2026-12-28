import { FIGHTS_ALONE_I18N_KEY } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  MAX_DURATION_MS,
  toCast,
  toCastEnd,
  toCooldowns,
  toEffects,
  toHotbar,
  toHotbarRejected,
  toSkillRejected,
  toSkills,
} from './skill-messages';

describe('M7 skill message shape checks', () => {
  it('skills: keeps valid unique ids in order', () => {
    expect(toSkills({ known: ['skill.a', 'skill.b', 'skill.a', 'bad', 3, 'skill.Bad'] })).toEqual({
      known: ['skill.a', 'skill.b'],
    });
    expect(toSkills({ known: [] })).toEqual({ known: [] });
    expect(toSkills({ known: 'skill.a' })).toBeNull();
    expect(toSkills(null)).toBeNull();
  });

  it('cooldowns: drops malformed entries and clamps remaining to total', () => {
    expect(
      toCooldowns({
        gcdMs: 800,
        gcdTotalMs: 1000,
        entries: [
          { skillId: 'skill.a', remainingMs: 4000, totalMs: 6000 },
          { skillId: 'skill.b', remainingMs: 9000, totalMs: 6000 },
          { skillId: 'skill.c', remainingMs: 0, totalMs: 6000 },
          { skillId: 'nope', remainingMs: 10, totalMs: 10 },
          { skillId: 'skill.d', remainingMs: -1, totalMs: 10 },
          { skillId: 'skill.e', remainingMs: MAX_DURATION_MS + 1, totalMs: MAX_DURATION_MS + 1 },
        ],
      }),
    ).toEqual({
      gcdMs: 800,
      gcdTotalMs: 1000,
      entries: [
        { skillId: 'skill.a', remainingMs: 4000, totalMs: 6000 },
        { skillId: 'skill.b', remainingMs: 6000, totalMs: 6000 },
      ],
    });
    expect(toCooldowns({ gcdMs: 'x', entries: 'y' })).toEqual({
      gcdMs: 0,
      gcdTotalMs: 0,
      entries: [],
    });
    expect(toCooldowns(7)).toBeNull();
  });

  it('skill_rejected: texts from the protocol table, unknown reason -> invalid', () => {
    expect(
      toSkillRejected({ skillId: 'skill.a', reason: 'cooldown', i18nKey: 'evil', seq: 4 }),
    ).toEqual({ skillId: 'skill.a', reason: 'cooldown', i18nKey: 'error.skill_cooldown', seq: 4 });
    expect(toSkillRejected({ skillId: 5, reason: 'boom' })).toEqual({
      skillId: '',
      reason: 'invalid',
      i18nKey: 'error.invalid_message',
    });
    expect(toSkillRejected('x')).toBeNull();
    // Out of range may say why (seated, R2.2: no straight way for a run); no other text comes from the wire.
    const refused = (reason: string, i18nKey: string) =>
      toSkillRejected({ skillId: 'skill.a', reason, i18nKey })?.i18nKey;
    expect(refused('out_of_range', 'error.skill_no_run')).toBe('error.skill_no_run');
    expect(refused('out_of_range', 'error.sit_stand_first')).toBe('error.sit_stand_first');
    expect(refused('out_of_range', 'evil')).toBe('error.skill_out_of_range');
    expect(refused('cooldown', 'error.skill_no_run')).toBe('error.skill_cooldown');
    // A creature of the own private fight that is still getting up.
    expect(refused('invalid_target', 'error.target_not_risen')).toBe('error.target_not_risen');
    expect(refused('invalid_target', FIGHTS_ALONE_I18N_KEY)).toBe('error.target_fights_alone');
    expect(refused('invalid_target', 'evil')).toBe('error.skill_invalid_target');
    expect(refused('out_of_range', 'error.target_not_risen')).toBe('error.skill_out_of_range');
  });

  it('cast / cast_end', () => {
    expect(toCast({ skillId: 'skill.a', targetId: 7, castMs: 1500, seq: 2 })).toEqual({
      skillId: 'skill.a',
      targetId: 7,
      castMs: 1500,
      seq: 2,
    });
    expect(toCast({ skillId: 'skill.a', targetId: null, castMs: 1500 })).toEqual({
      skillId: 'skill.a',
      targetId: null,
      castMs: 1500,
    });
    expect(toCast({ skillId: 'skill.a', castMs: 0 })).toBeNull();
    expect(toCastEnd({ skillId: 'skill.a', result: 'completed', reason: 'moved' })).toEqual({
      skillId: 'skill.a',
      result: 'completed',
    });
    expect(toCastEnd({ skillId: 'skill.a', result: 'interrupted', reason: 'moved' })).toEqual({
      skillId: 'skill.a',
      result: 'interrupted',
      reason: 'moved',
    });
    expect(toCastEnd({ skillId: 'skill.a', result: 'interrupted', reason: 'weird' })).toEqual({
      skillId: 'skill.a',
      result: 'interrupted',
    });
    expect(toCastEnd({ skillId: 'skill.a', result: 'maybe' })).toBeNull();
  });

  it('effects: valid entries, root only when true, sane moveFactor', () => {
    expect(
      toEffects({
        entity: 3,
        moveFactor: 0.5,
        list: [
          { skillId: 'skill.a', kind: 'debuff', remainingMs: 1000, totalMs: 6000, root: true },
          { skillId: 'skill.b', kind: 'buff', remainingMs: 1000, totalMs: 500, root: 'yes' },
          { skillId: 'skill.c', kind: 'aura', remainingMs: 1, totalMs: 1 },
        ],
      }),
    ).toEqual({
      entity: 3,
      moveFactor: 0.5,
      list: [
        { skillId: 'skill.a', kind: 'debuff', remainingMs: 1000, totalMs: 6000, root: true },
        { skillId: 'skill.b', kind: 'buff', remainingMs: 500, totalMs: 500 },
      ],
    });
    expect(toEffects({ entity: 3, list: [], moveFactor: Number.NaN })).toEqual({
      entity: 3,
      list: [],
    });
    expect(toEffects({ entity: 3, list: [], moveFactor: 50 })).toEqual({ entity: 3, list: [] });
    expect(toEffects({ entity: -1, list: [] })).toBeNull();
  });

  it('hotbar: malformed slots count as empty; bad lengths are refused', () => {
    expect(
      toHotbar({
        slots: [
          { type: 'action', id: 'attack' },
          { type: 'action', id: 'dance' },
          { type: 'skill', id: 'skill.a' },
          null,
          { type: 'skill', id: 'skill.a', extra: 1 },
        ],
      }),
    ).toEqual({
      slots: [{ type: 'action', id: 'attack' }, null, { type: 'skill', id: 'skill.a' }, null, null],
    });
    expect(toHotbar({ slots: [] })).toBeNull();
    expect(toHotbar({ slots: Array.from({ length: 21 }, () => null) })).toBeNull();
    expect(toHotbar({})).toBeNull();
  });

  it('hotbar_rejected', () => {
    expect(toHotbarRejected({ slot: 3, reason: 'not_class_skill' })).toEqual({
      slot: 3,
      reason: 'not_class_skill',
      i18nKey: 'error.hotbar_invalid',
    });
    expect(toHotbarRejected({ slot: 'x', reason: 'x' })).toEqual({
      slot: 0,
      reason: 'invalid',
      i18nKey: 'error.invalid_message',
    });
  });
});
