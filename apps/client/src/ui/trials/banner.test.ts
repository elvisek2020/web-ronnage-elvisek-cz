import type { EncounterGuide } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { NO_RULES, type OwnEncounter, type TrialNow } from '../../encounters/encounter-store';
import { TEST_ENCOUNTERS } from '../../encounters/summit-fixture';
import { TEST_ARMOUR, TEST_STAG } from '../../encounters/trials-fixture';
import { encounterBannerView, LAST_MS } from '../encounter-banner-model';
import { NO_TIPS, TRIAL_KEYS, trialBannerOf, type TrialTips } from './banner';

const NOW = 100_000;
const own = (guide: EncounterGuide, rules: Partial<TrialNow>, phase = 1): OwnEncounter => ({
  ...{ id: guide.id, mob: 900, phase, phases: 3, hurried: false },
  ...{ endsAtMs: NOW + 480_000, fightsAtMs: 0 },
  rules: { ...NO_RULES, openUntilMs: 0, draughtsLeft: 2, ...rules },
});
const says = (
  guide: EncounterGuide,
  rules: Partial<TrialNow> = {},
  tips: Partial<TrialTips> = {},
  phase = 1,
) => {
  const all = { ...NO_TIPS, ...tips };
  const { status, tone } = trialBannerOf(own(guide, rules, phase), guide, all, NOW)!;
  return [tone, status?.key ?? null];
};

describe('the banner of the two trials (HN, PV1)', () => {
  const { armour, stag } = TRIAL_KEYS;
  it('Nikdo: the sentence in the first fights, then only what a hand has to know now', () => {
    expect(says(TEST_ARMOUR)).toEqual(['plain', armour.rule]);
    expect(says(TEST_ARMOUR, {}, { under: true })).toEqual(['hush', armour.pull]);
    expect(says(TEST_ARMOUR, {}, { teaches: false })).toEqual(['plain', null]);
    expect(says(TEST_ARMOUR, {}, { teaches: false }, 3)).toEqual(['plain', armour.gropes]);
    expect(says(TEST_ARMOUR, { openUntilMs: NOW + 1 })).toEqual(['open', armour.open]);
    const slips = { openUntilMs: NOW + 1, slippedUntilMs: NOW + 1 };
    expect(says(TEST_ARMOUR, slips, { slips: true })).toEqual(['slipped', armour.slipped]);
    // Far from every rope it would only be a riddle.
    expect(says(TEST_ARMOUR, slips)).toEqual(['open', armour.open]);
    // The ropes lie under the halberds: nobody is sent there meanwhile.
    const walls = { slips: true, under: true, walls: true };
    expect(says(TEST_ARMOUR, slips, walls)).toEqual(['slipped', armour.walls]);
  });

  it('the stag: the silence goes before everything', () => {
    const hush = { listensAtMs: NOW + 1, endsAtMs: NOW + 2_500, loud: null };
    expect(says(TEST_STAG)).toEqual(['plain', stag.rule]);
    expect(says(TEST_STAG, { hush, openUntilMs: NOW + 9 })).toEqual(['hush', stag.fades]);
    expect(says(TEST_STAG, { hush: { ...hush, listensAtMs: NOW } })).toEqual([
      'hush',
      stag.listens,
    ]);
    expect(says(TEST_STAG, { openUntilMs: NOW + 9 })).toEqual(['open', stag.open]);
    expect(says(TEST_STAG, {}, { shut: true, teaches: false })).toEqual(['slipped', stag.shut]);
  });

  it('stands in the common banner: draughts always, the clock behind what a hand has to do', () => {
    const guide = [TEST_ARMOUR, ...TEST_ENCOUNTERS];
    const last = { ...own(TEST_ARMOUR, {}), endsAtMs: NOW + LAST_MS };
    expect(encounterBannerView(last, guide, false, NOW)).toMatchObject({
      tone: 'time',
      trial: { draughts: { left: 2, of: 3 }, open: null, body: null },
    });
    const body = { nameKey: 'mob.nobody.name', hpPct: 41 };
    expect(
      encounterBannerView(last, guide, false, NOW, null, { ...NO_TIPS, body })?.trial?.body,
    ).toEqual(body);
    const open = { ...last, rules: { ...last.rules, openUntilMs: NOW + 4_000 } };
    expect(encounterBannerView(open, guide, false, NOW)).toMatchObject({
      ...{ tone: 'open', status: { key: armour.open } },
      trial: { open: { untilMs: NOW + 4_000, ofMs: 10_000 } },
    });
    const rises = { ...last, fightsAtMs: NOW + 1 };
    expect(encounterBannerView(rises, guide, false, NOW)?.status?.key).toBe(
      'ui.trials.armour.rises',
    );
  });

  it('every other fight has nothing of it', () => {
    const [flame] = TEST_ENCOUNTERS;
    expect(trialBannerOf(own(flame!, {}), flame!, NO_TIPS, NOW)).toBeNull();
    expect(encounterBannerView(own(flame!, {}), TEST_ENCOUNTERS, false, NOW)).not.toHaveProperty(
      'trial',
    );
  });
});
