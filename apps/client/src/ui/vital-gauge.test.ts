import { describe, expect, it } from 'vitest';
import { LOW_HP_PCT, gaugeDigits, gaugeModel, lowHpNotice, shieldPiece } from './vital-gauge';

describe('gaugeModel (M4.9 gauges, M4.11 horizontal bars)', () => {
  it('maps the value to a 0..1 liquid level', () => {
    expect(gaugeModel('hp', 80, 200)).toEqual({
      kind: 'hp',
      level: 0.4,
      value: 80,
      max: 200,
      low: false,
    });
    expect(gaugeModel('mp', 80, 80).level).toBe(1);
    expect(gaugeModel('mp', 0, 80).level).toBe(0);
  });

  it('clamps garbage to an empty or full gauge, never NaN', () => {
    expect(gaugeModel('hp', 300, 200)).toMatchObject({ level: 1, value: 200, max: 200 });
    expect(gaugeModel('hp', -5, 200)).toMatchObject({ level: 0, value: 0 });
    expect(gaugeModel('hp', 5, 0)).toMatchObject({ level: 0, value: 0, max: 0, low: false });
    expect(gaugeModel('mp', Number.NaN, 10)).toMatchObject({ level: 0, value: 0, max: 10 });
    expect(gaugeModel('mp', 5, Number.POSITIVE_INFINITY)).toMatchObject({ level: 0, max: 0 });
    expect(gaugeModel('hp', 10.6, 20.2)).toMatchObject({ value: 11, max: 20 });
  });

  it('marks health under LOW_HP_PCT as low, but not mana, empty or dead', () => {
    expect(LOW_HP_PCT).toBe(30);
    expect(gaugeModel('hp', 29, 100).low).toBe(true);
    expect(gaugeModel('hp', 1, 100).low).toBe(true);
    expect(gaugeModel('hp', 30, 100).low).toBe(false);
    expect(gaugeModel('hp', 0, 100).low).toBe(false);
    expect(gaugeModel('mp', 5, 100).low).toBe(false);
  });

  it('announces low health once per drop', () => {
    expect(lowHpNotice(false, true)).toBe('announce');
    expect(lowHpNotice(true, true)).toBe('keep');
    expect(lowHpNotice(true, false)).toBe('clear');
    expect(lowHpNotice(false, false)).toBe('keep');
  });

  it('counts the digits of the larger number (smaller font for long values)', () => {
    expect(gaugeDigits(gaugeModel('hp', 180, 240))).toBe(3);
    expect(gaugeDigits(gaugeModel('mp', 9, 12))).toBe(2);
    expect(gaugeDigits(gaugeModel('hp', 0, 12345))).toBe(5);
    expect(gaugeDigits(gaugeModel('hp', 0, 0))).toBe(1);
  });
});

describe('shieldPiece (R2.1)', () => {
  it('lies behind the health, over its end when there is no room, and never leaves the bar', () => {
    expect(shieldPiece({ value: 100, max: 200 }, 50)).toEqual({ from: 0.5, to: 0.75 });
    expect(shieldPiece({ value: 180, max: 200 }, 50)).toEqual({ from: 0.75, to: 1 });
    expect(shieldPiece({ value: 200, max: 200 }, 900)).toEqual({ from: 0, to: 1 });
    expect(shieldPiece({ value: 100, max: 200 }, 0)).toBeNull();
    expect(shieldPiece({ value: 0, max: 0 }, 50)).toBeNull();
    expect(shieldPiece({ value: 1, max: 2 }, Number.NaN)).toBeNull();
  });
});
