import type { TideMoment } from '@ronnage/content-schema';
import { expect, it } from 'vitest';
import {
  isBetweenPhases,
  mayBeginAgain,
  mayStartNow,
  tideOfMoment,
  tideOfMomentSince,
  untilMomentMs,
  untilMomentOfTideMs,
} from './tide-moments';
import { tideAt, tidePeriodMs, type TideClock } from './tide';

const CLOCK: TideClock = {
  sea_m: [-1, -0.3],
  phases_s: { ebb: 750, rising: 150, flood: 360, falling: 228 },
  warning_s: 60,
  current_from_m: -0.8,
};
const at = (s: number) => tideAt(CLOCK, s * 1000);

it('creatures that come with the flood stay until the ebb begins, whatever the order of the two', () => {
  const landlord = { from: 'flood', to: 'ebb' } as const;
  const phases = ['ebb', 'rising', 'flood', 'falling'] as const;
  expect(phases.filter((phase) => isBetweenPhases(phase, landlord))).toEqual(['flood', 'falling']);
  const byDay = { from: 'falling', to: 'flood' } as const;
  expect(phases.filter((phase) => isBetweenPhases(phase, byDay))).toEqual([
    'ebb',
    'rising',
    'falling',
  ]);
});

it('counts down to a moment of the tide, also over the end of it', () => {
  const lifted: TideMoment = { phase: 'rising', after_s: 97 };
  expect(untilMomentMs(CLOCK, at(0), lifted)).toBe(847_000);
  expect(untilMomentMs(CLOCK, at(847), lifted)).toBe(0);
  expect(untilMomentMs(CLOCK, at(848), lifted)).toBe(tidePeriodMs(CLOCK) - 1000);
  expect(untilMomentMs(CLOCK, at(1487), { phase: 'flood', after_s: 0 })).toBe(901_000);
});

it('a moment of one certain tide is over once the clock is past it, however far it jumps', () => {
  const lifted: TideMoment = { phase: 'rising', after_s: 97 };
  const [before, exactly, after] = [at(700), at(847), at(848)];
  expect([before, exactly, after].map((now) => tideOfMoment(CLOCK, now, lifted))).toEqual([
    0, 0, 1,
  ]);
  const left = (s: number) => untilMomentOfTideMs(CLOCK, at(s), lifted, 0);
  expect([700, 847, 848, 848 + 1488].map(left)).toEqual([147_000, 0, -1000, -1_489_000]);
  expect(untilMomentOfTideMs(CLOCK, at(700), lifted, 1)).toBe(147_000 + tidePeriodMs(CLOCK));
});

it('whoever began to wait before the moment waits for that one, also when it is over', () => {
  const lifted: TideMoment = { phase: 'rising', after_s: 97 };
  const since = (s: number, ago: number) => tideOfMomentSince(CLOCK, at(s), lifted, ago * 1000);
  expect([since(700, 0), since(847, 0), since(848, 0), since(848, 1), since(900, 60)]).toEqual([
    ...[0, 0, 1, 0, 0],
  ]);
  expect([since(900, 40), since(1488 + 100, 740), since(1488 + 100, 1200)]).toEqual([1, 1, 0]);
});

it('a chain with a window starts only inside it, one without always, and none without a sea', () => {
  const chain = { start_tide: { phase: 'ebb', from_s: 240, to_s: 360 } } as const;
  expect([239, 240, 359, 360, 800].map((s) => mayStartNow(chain, at(s)))).toEqual([
    ...[false, true, true, false, false],
  ]);
  expect(mayStartNow(chain, null)).toBe(false);
  expect(mayStartNow({}, null)).toBe(true);
});

it('its first step begins again in the ebb it began in, while the whole of it fits in, and in every window', () => {
  const chain = {
    start: 'lamps',
    start_tide: { phase: 'ebb', from_s: 240, to_s: 360 },
    steps: { lamps: { duration_s: 240 } },
    resume: { announce_s: 30, max_age_s: 1200 },
    result_s: 20,
  } as unknown as Parameters<typeof mayBeginAgain>[0];
  const may = (s: number, ago = 60) => mayBeginAgain(chain, at(s), ago * 1000);
  // 290 s before the end of the ebb at 750.
  expect([239, 240, 360, 460, 461, 700, 800].map((s) => may(s))).toEqual([
    ...[false, true, true, true, false, false, false],
  ]);
  // From the tide before: only a new window.
  expect([may(400, 401), may(300, 401)]).toEqual([false, true]);
  expect(mayBeginAgain(chain, null, 0)).toBe(false);
  expect(mayBeginAgain({ ...chain, start_tide: undefined }, null, 0)).toBe(true);
});
