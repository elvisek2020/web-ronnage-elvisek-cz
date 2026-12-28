/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs';
import type { ContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { goesHow } from '../render/figures/mob-person';
import { TRIAL_LOOKS, trialBodyOf } from './trial-mobs';

const BUNDLE = new URL('../../../../content/dist/content.bundle.json', import.meta.url);

describe('the bodies of the two trials (HN, PV1)', () => {
  it('are known by their templates, and leave in words of their own', () => {
    expect(trialBodyOf('mob.nobody')).toBe('armour');
    expect(trialBodyOf('mob.listener')).toBe('stag');
    expect([trialBodyOf('mob.kept_flame'), trialBodyOf('toString')]).toEqual([null, null]);
    expect(goesHow(null, { templateId: 'mob.nobody' })).toBe('kneels');
    expect(goesHow(null, { model: 'stag', templateId: 'mob.listener' })).toBe('listens');
    expect(goesHow(null, { model: 'stag', templateId: 'mob.moss_stag' })).toBeNull();
  });

  it.skipIf(!existsSync(BUNDLE))('stand on their place as the content has them', () => {
    const { encounters, mobs } = JSON.parse(readFileSync(BUNDLE, 'utf8')) as ContentBundle;
    for (const { color, heading, mob, model, scale } of Object.values(TRIAL_LOOKS)) {
      const { appearance } = mobs[mob]!;
      expect({ color: appearance.color, model: appearance.model, scale: appearance.scale }).toEqual(
        {
          ...{ color, model, scale },
        },
      );
      const { spawn } = Object.values(encounters!).find((one) => one.mob === mob)!;
      const { at, face } = spawn;
      expect(heading).toBeCloseTo(Math.atan2(face.x - at.x, face.z - at.z), 5);
    }
  });
});
