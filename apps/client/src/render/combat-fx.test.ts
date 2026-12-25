import { describe, expect, it } from 'vitest';
import {
  FADE_S,
  FALL_S,
  FLASH_S,
  FLOAT_S,
  LUNGE_M,
  LUNGE_S,
  deathPose,
  flashLevel,
  floatState,
  floatingTextFor,
  floatingTextsFor,
  lungeOffset,
} from './combat-fx';

const hit = { src: 1, dst: 2, dmg: 12.4, crit: false, miss: false, killed: false };

describe('floatingTextFor', () => {
  it('M7: a heal floats a green +N, a skill crit reuses the crit style, a dot tick is small', () => {
    expect(floatingTextFor({ ...hit, dmg: 18.6, heal: true, skill: 'skill.x' }, 1)).toEqual({
      i18nKey: 'ui.skills.float_heal',
      params: { amount: 19 },
      kind: 'heal',
    });
    expect(floatingTextFor({ ...hit, crit: true, dmg: 40, skill: 'skill.x' }, 1).kind).toBe('crit');
    expect(floatingTextFor({ ...hit, periodic: true, skill: 'skill.x' }, 1)).toEqual({
      i18nKey: null,
      plain: '12',
      kind: 'dot',
    });
    expect(floatingTextFor({ ...hit, dst: 1, periodic: true }, 1).kind).toBe('taken');
  });

  it('shows plain damage rounded', () => {
    expect(floatingTextFor(hit, 1)).toEqual({ i18nKey: null, plain: '12', kind: 'damage' });
  });

  it('shows the bigger crit text with the amount', () => {
    expect(floatingTextFor({ ...hit, crit: true, dmg: 30 }, 1)).toEqual({
      i18nKey: 'ui.combat.crit',
      params: { amount: 30 },
      kind: 'crit',
    });
  });

  it('shows the miss text', () => {
    expect(floatingTextFor({ ...hit, miss: true, dmg: 0 }, 1)).toEqual({
      i18nKey: 'ui.combat.miss',
      kind: 'miss',
    });
  });

  it('marks damage taken by the own character', () => {
    expect(floatingTextFor({ ...hit, src: 2, dst: 1 }, 1).kind).toBe('taken');
    expect(floatingTextFor({ ...hit, src: 2, dst: 1, crit: true }, 1).kind).toBe('taken');
    expect(floatingTextFor(hit, null).kind).toBe('damage');
  });
});

describe('floatState', () => {
  it('rises and fades over its lifetime', () => {
    const start = floatState(0);
    const mid = floatState(FLOAT_S * 0.5);
    const late = floatState(FLOAT_S * 0.9);
    expect(start).toEqual({ rise: 0, opacity: 1, alive: true });
    expect(mid.rise).toBeGreaterThan(start.rise);
    expect(late.rise).toBeGreaterThan(mid.rise);
    expect(late.opacity).toBeLessThan(mid.opacity);
    expect(floatState(FLOAT_S).alive).toBe(false);
    expect(floatState(-1).alive).toBe(false);
  });

  it('stacks simultaneous numbers by slot', () => {
    expect(floatState(0.1, 2).rise).toBeGreaterThan(floatState(0.1, 0).rise);
  });
});

describe('lunge, flash and death timing', () => {
  it('lunges out and back', () => {
    expect(lungeOffset(0)).toBe(0);
    expect(lungeOffset(LUNGE_S / 2)).toBeCloseTo(LUNGE_M);
    expect(lungeOffset(LUNGE_S)).toBe(0);
    expect(lungeOffset(-0.1)).toBe(0);
  });

  it('flashes briefly', () => {
    expect(flashLevel(0)).toBe(1);
    expect(flashLevel(FLASH_S / 2)).toBeCloseTo(0.25);
    expect(flashLevel(FLASH_S)).toBe(0);
    expect(flashLevel(-0.1)).toBe(0);
  });

  it('falls on the side, then fades corpses but not players', () => {
    expect(deathPose(0)).toEqual({ roll: 0, opacity: 1 });
    expect(deathPose(FALL_S).roll).toBeCloseTo(Math.PI / 2);
    expect(deathPose(FALL_S + FADE_S / 2).opacity).toBeCloseTo(0.5);
    expect(deathPose(FALL_S + FADE_S + 1).opacity).toBe(0);
    expect(deathPose(FALL_S + FADE_S, false)).toEqual({ roll: Math.PI / 2, opacity: 1 });
  });
});

describe('burn on hot ground (M4.18)', () => {
  it('floats with a minus, red for the own character only', () => {
    const burn = { src: 0, dst: 7, dmg: 35, crit: false, miss: false, killed: false };
    const event = { ...burn, hazard: 'ember' };
    expect(floatingTextFor(event, 7)).toEqual({ i18nKey: null, plain: '−35', kind: 'taken' });
    expect(floatingTextFor(event, 8).kind).toBe('dot');
  });
});

describe('floatingTextsFor (R2.1)', () => {
  const kinds = (event: Parameters<typeof floatingTextsFor>[0]) =>
    floatingTextsFor(event, 2).map(({ kind, plain }) => `${kind} ${plain}`);

  it('what a shield took stands beside the wound; without a wound there is no zero and no miss', () => {
    const blow = { src: 1, dst: 2, dmg: 12, crit: false, miss: false, killed: false };
    expect(kinds(blow)).toEqual(['taken 12']);
    expect(kinds({ ...blow, absorbed: 7.6 })).toEqual(['taken 12', 'absorbed 8']);
    expect(kinds({ ...blow, dmg: 0, absorbed: 20 })).toEqual(['absorbed 20']);
    expect(kinds({ ...blow, dmg: 0, absorbed: 3, hazard: 'ember' })).toEqual(['absorbed 3']);
    expect(floatingTextsFor({ ...blow, dmg: 0, miss: true, absorbed: 3 }, 2)).toEqual([
      { i18nKey: 'ui.combat.miss', kind: 'miss' },
    ]);
  });
});
