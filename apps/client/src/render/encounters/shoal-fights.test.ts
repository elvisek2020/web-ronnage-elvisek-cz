import { Scene } from 'three';
import { describe, expect, it } from 'vitest';
import type { EncounterGuide } from '@ronnage/content-schema';
import { CABIN_RISES_MS, fightKindOf } from '../../encounters/fight-kind';
import { encounterRefusalKey } from '../../ui/encounter-banner-model';
import { isCovered, setSea } from '../tide/surface';
import { ringsOfHealth } from '../tide/word-rings';
import { cabinPose } from './cabin';
import { COMES, dryCircleAt, fightHighM } from './word-water';

const guide = (model: string) =>
  ({ id: `encounter.${model}`, object: { model } }) as EncounterGuide;

describe('the private fights of the shoals (P3, P4)', () => {
  it('the thing one begins it at says what kind of fight it is', () => {
    expect(
      ['fire_bowl', 'old_lamp', 'crab_cabin', 'word_stone'].map((m) => fightKindOf(guide(m))),
    ).toEqual(['fire', 'shadow', 'cabin', 'stone']);
    expect(fightKindOf(undefined)).toBe('fire');
  });

  it('a refusal speaks of the cabin once there are words for it, else in general', () => {
    const refused = { id: 'encounter.crab_cabin', reason: 'busy', i18nKey: 'error.encounter_busy' };
    const key = (has: (key: string) => boolean) =>
      encounterRefusalKey([guide('crab_cabin')], refused as never, has);
    expect(key(() => false)).toBe('error.encounter_busy');
    expect(key((k) => k === 'error.encounter_busy.crab_cabin')).toBe(
      'error.encounter_busy.crab_cabin',
    );
  });

  it('the cabin sleeps, shakes, comes up and is his', () => {
    const [asleep, shaking, later] = [null, 4000, CABIN_RISES_MS - 400].map((ms) =>
      cabinPose(ms, 50, false),
    );
    expect(asleep).toEqual(cabinPose(null, 900, false));
    expect(asleep!.y).toBeLessThan(-2);
    expect(shaking!.side).not.toBe(asleep!.side);
    expect(cabinPose(4000, 50, true)).toEqual(asleep);
    expect(later!.y).toBeGreaterThan(asleep!.y);
    expect(cabinPose(0, 50, false)).toBeNull();
  });

  it('the rings of the stone are its health, the lowest one goes out last', () => {
    const lit = (health: number) => ringsOfHealth(health).map((level) => level > 0.5);
    expect([1, 0.6, 0.3, 0].map(lit)).toEqual([
      [true, true, true],
      [true, true, false],
      [true, false, false],
      [false, false, false],
    ]);
  });

  it('„Pojď.“: the sea comes, stops at the feet, waits and runs back', () => {
    const { comeS, goS, holeM, waitS } = COMES;
    expect(dryCircleAt(0)).toBeGreaterThan(40);
    for (const s of [comeS, comeS + waitS / 2, comeS + waitS - 0.01])
      expect(dryCircleAt(s)).toBe(holeM);
    for (let s = 0; s < comeS + waitS + goS; s += 0.1)
      expect(dryCircleAt(s)).toBeGreaterThanOrEqual(holeM);
    expect(dryCircleAt(comeS + waitS + goS)).toBeNull();
    expect(fightHighM(1)).toBeGreaterThan(fightHighM(0));
  });

  it('what lies under the sea is there only while it is covered so deep', () => {
    const scene = new Scene();
    expect(isCovered(scene, 0, 0, -1)).toBe(true);
    setSea(scene, () => -0.5, 0.2);
    expect([-1, -0.71, -0.6].map((groundM) => isCovered(scene, 0, 0, groundM))).toEqual([
      true,
      true,
      false,
    ]);
    setSea(scene, () => null, 0.2);
    expect(isCovered(scene, 0, 0, -1)).toBe(false);
  });
});
