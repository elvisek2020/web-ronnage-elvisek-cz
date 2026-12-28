import { afterEach, beforeEach, expect, it } from 'vitest';
import { NO_RULES, type OwnEncounter } from '../encounters/encounter-store';
import { TEST_ENCOUNTER, TEST_ENCOUNTERS } from '../encounters/summit-fixture';
import { installFakeDocument } from './admin/test-dom';
import { createEncounterBanner } from './encounter-banner';
import { encounterBannerView, LAST_MS } from './encounter-banner-model';

beforeEach(() => void installFakeDocument());
afterEach(() => void delete (globalThis as { document?: unknown }).document);

it('reads its news to whoever cannot see it, but not every second of the last minute', () => {
  const banner = createEncounterBanner((key) => key);
  const own: OwnEncounter = {
    ...{ id: TEST_ENCOUNTER, mob: 900, phase: 3, phases: 3, hurried: false, rules: NO_RULES },
    ...{ endsAtMs: 480_000, fightsAtMs: 0 },
  };
  const status = [...(banner.element.children as Iterable<Element>)].at(-1)!;
  const show = (nowMs: number, gold = false) =>
    banner.show(encounterBannerView(own, TEST_ENCOUNTERS, gold, nowMs));
  // A `status` is atomic by itself: without this every change would read the whole banner.
  expect(banner.element.getAttribute('aria-atomic')).toBe('false');
  show(1000);
  expect(status.getAttribute('aria-live')).toBeNull();
  show(480_000 - LAST_MS + 1000);
  expect(status.getAttribute('aria-live')).toBe('off');
  show(480_000 - LAST_MS + 2000, true);
  expect(status.getAttribute('aria-live')).toBeNull();
});
