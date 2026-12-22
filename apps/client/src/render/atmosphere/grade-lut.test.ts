import { describe, expect, it } from 'vitest';
import {
  GRADE_LUT_SIZE,
  NEUTRAL_GRADE,
  buildGradeLut,
  gradeChanged,
  gradeColor,
} from './grade-lut';

describe('generated colour grade LUT (M6.2 §11.7)', () => {
  it('is the identity for the neutral grade', () => {
    for (const v of [0, 0.2, 0.5, 0.9, 1]) {
      const [r, g, b] = gradeColor(v, v * 0.5, 1 - v, NEUTRAL_GRADE);
      expect(r).toBeCloseTo(v);
      expect(g).toBeCloseTo(v * 0.5);
      expect(b).toBeCloseTo(1 - v);
    }
  });

  it('adds contrast, saturation and warmth', () => {
    const grade = { ...NEUTRAL_GRADE, contrast: 1.3, saturation: 1.3, warmth: 0.5 };
    const dark = gradeColor(0.3, 0.3, 0.3, grade);
    expect(dark[1]).toBeLessThan(0.3);
    const light = gradeColor(0.7, 0.7, 0.7, grade);
    expect(light[1]).toBeGreaterThan(0.7);
    expect(light[0]).toBeGreaterThan(light[2]);
    const sat = gradeColor(0.6, 0.4, 0.4, { ...NEUTRAL_GRADE, saturation: 1.5 });
    expect(sat[0] - sat[1]).toBeGreaterThan(0.2);
  });

  it('keeps the brightness under a tint', () => {
    const [r, g, b] = gradeColor(0.5, 0.5, 0.5, {
      ...NEUTRAL_GRADE,
      tintR: 1,
      tintG: 0.9,
      tintB: 0.7,
    });
    expect(0.2126 * r + 0.7152 * g + 0.0722 * b).toBeCloseTo(0.5, 1);
    expect(r).toBeGreaterThan(b);
  });

  it('splits shadows cool and highlights warm (round 3)', () => {
    const grade = { ...NEUTRAL_GRADE, splitTone: 0.8 };
    const dark = gradeColor(0.15, 0.15, 0.15, grade);
    expect(dark[2]).toBeGreaterThan(dark[0]);
    const light = gradeColor(0.85, 0.85, 0.85, grade);
    expect(light[0]).toBeGreaterThan(light[2]);
    const mid = gradeColor(0.5, 0.5, 0.5, grade);
    expect(Math.abs(mid[0] - mid[2])).toBeLessThan(0.02);
    expect(gradeChanged(NEUTRAL_GRADE, grade)).toBe(true);
  });

  it('builds RGBA8 bytes with red fastest', () => {
    const lut = buildGradeLut(NEUTRAL_GRADE);
    expect(lut.length).toBe(GRADE_LUT_SIZE ** 3 * 4);
    expect(Array.from(lut.slice(4, 8))).toEqual([Math.round(255 / 31), 0, 0, 255]);
    const last = (GRADE_LUT_SIZE ** 3 - 1) * 4;
    expect(Array.from(lut.slice(last, last + 4))).toEqual([255, 255, 255, 255]);
  });

  it('ignores tiny drifts', () => {
    expect(gradeChanged(NEUTRAL_GRADE, { ...NEUTRAL_GRADE, contrast: 1.001 })).toBe(false);
    expect(gradeChanged(NEUTRAL_GRADE, { ...NEUTRAL_GRADE, tintB: 0.9 })).toBe(true);
  });
});
