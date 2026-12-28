/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NO_RULES, type OwnEncounter } from '../encounters/encounter-store';
import { TEST_ENCOUNTER, TEST_ENCOUNTERS } from '../encounters/summit-fixture';
import {
  ENCOUNTER_KEYS,
  encounterBannerView,
  encounterRefusalKey,
  LAST_MS,
} from './encounter-banner-model';

const NOW = 100_000;
const own = (over: Partial<OwnEncounter> = {}): OwnEncounter => ({
  ...{ id: TEST_ENCOUNTER, mob: 900, phase: 1, phases: 3, hurried: false, rules: NO_RULES },
  ...{ endsAtMs: NOW + 480_000, fightsAtMs: 0 },
  ...over,
});
const view = (over: Partial<OwnEncounter> = {}, gold = false) =>
  encounterBannerView(own(over), TEST_ENCOUNTERS, gold, NOW);

describe('the banner of the own private fight (R2.4)', () => {
  it('names the fight and its phase, and what helps in it', () => {
    expect(view()).toEqual({
      label: { key: 'encounter.flame.name' },
      title: { key: 'encounter.flame.phase.memory' },
      ...{ phase: 1, phases: 3, tone: 'plain' },
      status: { key: ENCOUNTER_KEYS.hints.memory },
    });
    expect(view({ phase: 3 })?.status).toEqual({ key: ENCOUNTER_KEYS.hints.last_breath });
  });

  it('says one thing at a time: he rises, break it, the last minute, hurried, the hint', () => {
    const last = { endsAtMs: NOW + LAST_MS, hurried: true };
    expect(view({ ...last, fightsAtMs: NOW + 1 }, true)?.tone).toBe('rises');
    expect(view(last, true)).toMatchObject({
      tone: 'break',
      status: { key: ENCOUNTER_KEYS.break },
    });
    expect(view(last)).toMatchObject({
      tone: 'time',
      status: { key: ENCOUNTER_KEYS.timeLeft, params: { time: '1:00' } },
    });
    expect(view({ hurried: true })?.status).toEqual({ key: ENCOUNTER_KEYS.hurried });
  });

  it('R3: the shadow at the old lamp has words of its own, and the hint of the branch that is tried', () => {
    const lamp = [
      {
        ...TEST_ENCOUNTERS[0]!,
        object: { ...TEST_ENCOUNTERS[0]!.object, model: 'old_lamp' as const },
        phases: [{ id: 'shadow', nameKey: 'shadow' }],
      },
    ];
    const say = (over: Parameters<typeof own>[0], gold = false, branch: string | null = null) =>
      encounterBannerView(own(over), lamp, gold, NOW, branch)?.status?.key;
    expect(say({ fightsAtMs: NOW + 1000 })).toBe('ui.lamp.fight.rises');
    expect(say({ fightsAtMs: 0 }, false, 'branch.wall')).toBe('ui.lamp.fight.hint.wall');
    expect(say({ fightsAtMs: 0 }, true, 'branch.edge')).toBe(ENCOUNTER_KEYS.break);
    expect(say({ fightsAtMs: 0 })).toBeUndefined();
  });

  it('R3: a refusal at the old lamp does not speak of the fire in the bowl', () => {
    const [bowl] = TEST_ENCOUNTERS;
    const lamp = {
      ...bowl!,
      id: 'encounter.shadow',
      object: { ...bowl!.object, model: 'old_lamp' as const },
    };
    const said = (id: string, reason: 'busy' | 'dead') =>
      encounterRefusalKey([bowl!, lamp], { id, reason, i18nKey: `error.encounter_${reason}` });
    expect(said('encounter.shadow', 'busy')).toBe('ui.lamp.refused.busy');
    expect(said('encounter.shadow', 'dead')).toBe('error.encounter_dead');
    expect(said(TEST_ENCOUNTER, 'busy')).toBe('error.encounter_busy');
    expect(said('encounter.unknown', 'busy')).toBe('error.encounter_busy');
  });

  it('is not there without a fight, nor for one this build does not know', () => {
    expect(encounterBannerView(null, TEST_ENCOUNTERS, false, NOW)).toBeNull();
    expect(
      encounterBannerView(own({ id: 'encounter.other' }), TEST_ENCOUNTERS, false, NOW),
    ).toBeNull();
  });

  it('every key has a text, and no text names a key or a mouse', () => {
    const text = readFileSync(
      new URL('../../../../content/i18n/cs.summit-ui.yaml', import.meta.url),
      'utf8',
    );
    // Blocks of keys and lines of words, two spaces for every step inside.
    const texts = new Map<string, string>();
    const path: string[] = [];
    for (const line of text.split('\n')) {
      const [, indent = '', key, words = ''] = /^( *)([a-z_.]+): *(.*)$/u.exec(line) ?? [];
      if (key === undefined) continue;
      path.splice(indent.length / 2, path.length, key);
      if (words) texts.set(path.join('.'), words);
    }
    expect(texts.size).toBeGreaterThan(20);
    const { hints, results, ...keys } = ENCOUNTER_KEYS;
    for (const key of [...Object.values(keys), ...Object.values(hints), ...Object.values(results)])
      expect(texts.has(key), key).toBe(true);
    // The rule of `docs/modules/client-touch.md`: whoever adds one adds its `touch.` line.
    for (const [key, text] of texts)
      expect(text, key).not.toMatch(/kláves|myš|klik|stiskn|tlačítk|Esc|Enter/iu);
  });
});
