import { emptyQuestCounters } from './quests';
import { emptyShopCounters } from './shop';
import { describe, expect, it } from 'vitest';
import { emptyLootCounters } from './loot';
import { emptySteerCounters, type SteerCounters } from './steer';
import {
  distribution,
  formatSummary,
  median,
  summarize,
  verdict,
  type BotReport,
  type VisibilitySample,
} from './summary';
import { emptyWalkCounters, type WalkCounters } from './walk';

function report(overrides: Partial<BotReport> = {}): BotReport {
  return {
    label: 'bot-001',
    joined: true,
    walk: {
      ...emptyWalkCounters(),
      sent: 10,
      paths: 8,
      partial: 1,
      rejected: { too_far: 1, detour: 1 },
      unanswered: 0,
    },
    combat: {
      attacks: 2,
      started: 2,
      stopped: 1,
      kills: 1,
      deaths: 1,
      respawns: 1,
      rejected: { target_dead: 1 },
    },
    speeds: { walk: 5, run: 3, other: 0, retimed: 1, otherSpeeds: [] },
    running: true,
    chat: { sent: 0, echoed: 0, received: 0, rejected: {} },
    loot: emptyLootCounters(),
    autoLoot: true,
    errors: {},
    drops: 0,
    unexpectedLeave: false,
    ...overrides,
  };
}

const sample = (visible: number, total: number, steady = true): VisibilitySample => ({
  visible,
  total,
  steady,
});

describe('median / distribution', () => {
  it('handles odd, even and empty inputs', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
    expect(distribution([5, 1, 9])).toEqual({ samples: 3, min: 1, median: 5, max: 9 });
    expect(distribution([])).toEqual({ samples: 0, min: null, median: null, max: null });
  });
});

describe('summarize', () => {
  it('adds up the bots and uses steady samples only', () => {
    const summary = summarize(
      [
        report(),
        report({
          walk: {
            ...emptyWalkCounters(),
            sent: 5,
            paths: 4,
            partial: 0,
            rejected: { busy: 1 },
            unanswered: 1,
          },
          drops: 1,
        }),
        report({
          joined: false,
          failure: 'login: 429 rate_limited',
          walk: {
            ...emptyWalkCounters(),
            sent: 0,
            paths: 0,
            partial: 0,
            rejected: {},
            unanswered: 0,
          },
        }),
        report({ errors: { '4002': 1 }, unexpectedLeave: true, running: false }),
      ],
      [sample(50, 50, false), sample(10, 50), sample(20, 50), sample(30, 50)],
      { tickP99Ms: 4.2, durationS: 60 },
    );
    expect(summary).toMatchObject({
      bots: 4,
      joined: 3,
      failed: 1,
      failures: { 'login: 429 rate_limited': 1 },
      moves: {
        sent: 25,
        paths: 20,
        partial: 2,
        rejected: { too_far: 2, detour: 2, busy: 1 },
        unanswered: 1,
      },
      combat: { attacks: 8, kills: 4, deaths: 4, respawns: 4, rejected: { target_dead: 4 } },
      speeds: { walk: 20, run: 12, other: 0, retimed: 4, otherSpeeds: [] },
      running: 3,
      errors: { '4002': 1 },
      drops: 1,
      unexpectedLeaves: 1,
      visible: { samples: 3, min: 10, median: 20, max: 30 },
      total: { samples: 3, median: 50 },
      tickP99Ms: 4.2,
    });
    expect(summary).not.toHaveProperty('metricsError');
  });
});

describe('verdict', () => {
  const clean = () =>
    summarize([report(), report()], [sample(2, 10), sample(4, 10), sample(10, 10)], {
      tickP99Ms: 12,
      durationS: 60,
    });

  it('passes a clean run with the optional assertions', () => {
    expect(verdict(clean(), { assertAoi: true, maxTickP99Ms: 30 })).toEqual([]);
  });

  it('fails on join failures, errors, drops and unexpected leaves', () => {
    const summary = summarize(
      [
        report({ joined: false, failure: 'x' }),
        report({ errors: { '4006': 2 }, drops: 1, unexpectedLeave: true }),
      ],
      [],
      { tickP99Ms: null, durationS: 1 },
    );
    expect(verdict(summary, { assertAoi: false })).toEqual([
      '1/2 bots did not join',
      '2 error message(s) from the server',
      '1 connection drop(s)',
      '1 unexpected leave(s)',
    ]);
  });

  it('checks AOI: median visible must be below the median total', () => {
    const crowded = summarize([report()], [sample(10, 10), sample(10, 10)], {
      tickP99Ms: null,
      durationS: 1,
    });
    expect(verdict(crowded, { assertAoi: true })).toEqual([
      'AOI: median visible 10 is not below the median total 10',
    ]);
    const empty = summarize([report()], [sample(1, 10, false)], { tickP99Ms: null, durationS: 1 });
    expect(verdict(empty, { assertAoi: true })[0]).toMatch(/no visibility samples/);
    expect(verdict(crowded, { assertAoi: false })).toEqual([]);
  });

  it('fails --assert-aoi on paths neither at walk nor run speed (M4.5)', () => {
    const odd = summarize(
      [report({ speeds: { walk: 1, run: 1, other: 2, retimed: 0, otherSpeeds: [6, 3.5] } })],
      [sample(2, 10), sample(4, 10)],
      { tickP99Ms: null, durationS: 1 },
    );
    expect(verdict(odd, { assertAoi: true })).toEqual([
      'paths: 2 path(s) neither at walk nor run speed (6, 3.5 m/s)',
    ]);
    expect(verdict(odd, { assertAoi: false })).toEqual([]);
  });

  it('checks the tick p99 bound', () => {
    expect(verdict(clean(), { assertAoi: false, maxTickP99Ms: 10 })).toEqual([
      'tick p99 12.0 ms > 10 ms',
    ]);
    const missing = summarize([report()], [], {
      tickP99Ms: null,
      metricsError: 'HTTP 404',
      durationS: 1,
    });
    expect(verdict(missing, { assertAoi: false, maxTickP99Ms: 10 })).toEqual([
      'tick p99 unavailable (HTTP 404)',
    ]);
  });
});

describe('chat (M4.7 --chat)', () => {
  const chatty = (rejected: Record<string, number> = {}) =>
    summarize(
      [
        report({ chat: { sent: 4, echoed: 4, received: 6, rejected: {} } }),
        report({ chat: { sent: 3, echoed: 2, received: 5, rejected } }),
      ],
      [],
      { tickP99Ms: null, durationS: 60 },
    );

  it('sums the chat counters of all bots', () => {
    expect(chatty({ rate_limited: 1 }).chat).toEqual({
      sent: 7,
      echoed: 6,
      received: 11,
      rejected: { rate_limited: 1 },
    });
  });

  it('fails on any chat_rejected up to 6 lines per minute, only counts above', () => {
    expect(verdict(chatty(), { assertAoi: false, chatPerMinute: 4 })).toEqual([]);
    expect(verdict(chatty({ rate_limited: 1 }), { assertAoi: false, chatPerMinute: 4 })).toEqual([
      'chat: 1 line(s) rejected at --chat 4 (rate_limited 1)',
    ]);
    expect(
      verdict(chatty({ rate_limited: 1 }), { assertAoi: false, chatPerMinute: 6 }),
    ).toHaveLength(1);
    expect(verdict(chatty({ rate_limited: 3 }), { assertAoi: false, chatPerMinute: 12 })).toEqual(
      [],
    );
    expect(verdict(chatty({ repeated: 1 }), { assertAoi: false, chatPerMinute: 0 })).toEqual([]);
    expect(verdict(chatty({ repeated: 1 }), { assertAoi: false })).toEqual([]);
  });

  it('prints a chat line only when bots chatted', () => {
    expect(formatSummary(chatty({ link: 1 }))).toContain(
      'chat: 7 sent, 6 echoed, 11 received, rejected link 1',
    );
    const silent = formatSummary(summarize([report()], [], { tickP99Ms: null, durationS: 1 }));
    expect(silent.some((line) => line.startsWith('chat:'))).toBe(false);
  });
});

describe('loot (M5 --loot)', () => {
  const looted = (overrides: Partial<ReturnType<typeof emptyLootCounters>> = {}) =>
    summarize(
      [
        report({
          loot: { ...emptyLootCounters(), sent: 4, picked: 2, items: 1, currency: 3, deltas: 2 },
        }),
        report({
          loot: {
            ...emptyLootCounters(),
            sent: 2,
            picked: 1,
            items: 2,
            inventories: 1,
            deltas: 1,
            rejected: { nothing_nearby: 1 },
            ...overrides,
          },
        }),
      ],
      [],
      { tickP99Ms: null, durationS: 60 },
    );

  it('sums the loot counters and prints a loot line', () => {
    const summary = looted();
    expect(summary.loot).toMatchObject({
      sent: 6,
      picked: 3,
      items: 3,
      currency: 3,
      deltas: 3,
      inventories: 1,
      rejected: { nothing_nearby: 1 },
    });
    expect(formatSummary(summary)).toContain(
      'loot: 6 pickups sent, 3 picked up (3 item(s), 3 money), rejected nothing_nearby 1, 0 unanswered; inventory 1 full / 3 deltas, 0 gaps',
    );
    expect(formatSummary(summary)).toContain(
      'loot paths: auto 0 picked (0 item(s), 0 money), manual 0 picked (0 item(s), 0 money); auto rejected none, busy during auto pickup 0; 2/2 bots auto-loot',
    );
    const quiet = formatSummary(summarize([report()], [], { tickP99Ms: null, durationS: 1 }));
    expect(quiet.some((line) => line.startsWith('loot:'))).toBe(false);
  });

  it('M4.10: splits auto and manual gains, counts auto-loot bots, auto refusals never fail', () => {
    const summary = summarize(
      [
        report({
          autoLoot: true,
          loot: {
            ...emptyLootCounters(),
            picked: 3,
            items: 1,
            currency: 7,
            auto: { picked: 3, items: 1, currency: 7 },
            autoRejected: { inventory_full: 2 },
            busyWithAuto: 1,
            deltas: 3,
          },
        }),
        report({
          autoLoot: false,
          loot: {
            ...emptyLootCounters(),
            sent: 2,
            picked: 1,
            items: 2,
            manual: { picked: 1, items: 2, currency: 0 },
            rejected: { nothing_nearby: 1 },
            deltas: 1,
          },
        }),
      ],
      [],
      { tickP99Ms: null, durationS: 60 },
    );
    expect(summary.autoLootBots).toBe(1);
    expect(summary.loot.auto).toEqual({ picked: 3, items: 1, currency: 7 });
    expect(summary.loot.manual).toEqual({ picked: 1, items: 2, currency: 0 });
    expect(formatSummary(summary)).toContain(
      'loot paths: auto 3 picked (1 item(s), 7 money), manual 1 picked (2 item(s), 0 money); auto rejected inventory_full 2, busy during auto pickup 1; 1/2 bots auto-loot',
    );
    expect(verdict(summary, { assertAoi: false, loot: true })).toEqual([]);
    // Auto refusals alone print the loot lines.
    const full = summarize(
      [report({ loot: { ...emptyLootCounters(), autoRejected: { inventory_full: 1 } } })],
      [],
      { tickP99Ms: null, durationS: 1 },
    );
    expect(formatSummary(full).some((line) => line.startsWith('loot paths:'))).toBe(true);
  });

  it('fails on revision gaps always, on failed/busy pickups and inventory rejections with --loot', () => {
    expect(verdict(looted(), { assertAoi: false, loot: true })).toEqual([]);
    expect(verdict(looted({ gaps: 1 }), { assertAoi: false })).toEqual([
      'inventory: 1 revision gap(s) in inventory_delta',
    ]);
    expect(
      verdict(looted({ rejected: { failed: 1, claimed: 2 } }), { assertAoi: false, loot: true }),
    ).toEqual(['loot: 1 pickup(s) failed or busy (claimed 2, failed 1)']);
    expect(verdict(looted({ rejected: { failed: 1 } }), { assertAoi: false })).toEqual([]);
    expect(
      verdict(looted({ inventoryRejected: { busy: 1 } }), { assertAoi: false, loot: true }),
    ).toEqual(['inventory: 1 unexpected inventory_rejected (busy 1)']);
  });
});

describe('formatSummary', () => {
  it('prints counts, the AOI distribution and the p99', () => {
    const lines = formatSummary(
      summarize([report()], [sample(3, 9), sample(5, 9)], { tickP99Ms: 3.456, durationS: 61.23 }),
    );
    expect(lines).toEqual([
      'bots: 1/1 joined',
      'moves: 10 sent, 8 paths (1 partial), 2 rejected (detour 1, too_far 1), detour 1, 0 unanswered',
      'combat: 2 attacks (2 started), 1 kills, 1 deaths, 1 respawns, rejected target_dead 1',
      'path speeds: walk 5, run 3, other 0, re-timed 1; 1/1 bots run',
      'errors: none; drops 0; unexpected leaves 0',
      'visible players per bot: min 3 / median 4 / max 5 vs. total min 9 / median 9 / max 9 (2 samples after the ramp)',
      'tick p99: 3.46 ms',
      'duration: 61.2 s',
    ]);
  });
});

describe('steering summary (M4.6)', () => {
  function steer(overrides: Partial<SteerCounters> = {}): SteerCounters {
    return {
      ...emptySteerCounters(),
      intents: 4,
      heartbeats: 30,
      releases: 3,
      acks: 40,
      ended: { released: 3, expired: 1 },
      rejected: { immobile: 1 },
      maxSpeedMps: 5,
      ...overrides,
    };
  }
  const samples = [sample(2, 10), sample(4, 10)];

  it('sums the steering bots and counts the expired intents', () => {
    const summary = summarize(
      [report({ steer: steer() }), report({ steer: steer({ maxSpeedMps: 7 }) }), report()],
      samples,
      { tickP99Ms: null, durationS: 10 },
    );
    expect(summary.steer).toMatchObject({
      bots: 2,
      intents: 8,
      heartbeats: 60,
      acks: 80,
      expired: 2,
      ended: { released: 6, expired: 2 },
      rejected: { immobile: 2 },
      wallViolations: 0,
      maxSpeedMps: 7,
    });
    expect(verdict(summary, { assertAoi: true })).toEqual([]);
    expect(formatSummary(summary)[4]).toBe(
      'steering: 2/3 bots, 8 intents, 60 heartbeats, 6 releases, 80 acks, ended expired 2, released 6 ' +
        '(expired 2), rejected immobile 2, wall violations 0 (0 slowed intervals), max speed 7.00 m/s',
    );
  });

  it('fails on wall violations always and on too fast steps with --assert-aoi', () => {
    const walls = summarize(
      [report({ steer: steer({ wallViolations: 2, wallExamples: ['state (24.900, 140.000)'] }) })],
      samples,
      { tickP99Ms: null, durationS: 10 },
    );
    expect(verdict(walls, { assertAoi: false })).toEqual([
      'steering: 2 position(s) inside walls (state (24.900, 140.000))',
    ]);
    const fast = summarize([report({ steer: steer({ tooFast: 1, maxSpeedMps: 9 }) })], samples, {
      tickP99Ms: null,
      durationS: 10,
    });
    expect(verdict(fast, { assertAoi: false })).toEqual([]);
    expect(verdict(fast, { assertAoi: true })).toEqual([
      "steering: 1 ack interval(s) faster than the bot's speed (max 9.000 m/s)",
    ]);
  });

  it('reports the prediction error percentiles and fails at --max-desync-m (p95)', () => {
    const good = summarize(
      [
        report({ steer: steer({ desyncErrors: [0, 0, 0, 0.5], desyncSnaps: 0 }) }),
        report({ steer: steer({ desyncErrors: Array.from({ length: 36 }, () => 0) }) }),
      ],
      samples,
      { tickP99Ms: null, durationS: 10 },
    );
    expect(good.steer.desync).toEqual({
      compared: 40,
      p50: 0,
      p95: 0,
      p99: 0.5,
      max: 0.5,
      nonZero: 1 / 40,
      snaps: 0,
    });
    expect('desyncErrors' in good.steer).toBe(false);
    expect(verdict(good, { assertAoi: false, maxDesyncM: 0.5 })).toEqual([]);
    expect(formatSummary(good)[5]).toBe(
      'steering prediction: 40 acks compared, p50 0.000 m / p95 0.000 m / p99 0.500 m / ' +
        'max 0.500 m, non-zero 2.5 %, snaps 0',
    );
    const bad = summarize(
      [report({ steer: steer({ desyncErrors: [0.5, 0.7, 0.5, 0], desyncSnaps: 1 }) })],
      samples,
      { tickP99Ms: null, durationS: 10 },
    );
    expect(verdict(bad, { assertAoi: false, maxDesyncM: 0.5 })).toEqual([
      'steering: prediction error p95 0.700 m is not below 0.5 m',
    ]);
    expect(verdict(bad, { assertAoi: false })).toEqual([]);
    const none = summarize([report({ steer: steer() })], samples, {
      tickP99Ms: null,
      durationS: 10,
    });
    expect(verdict(none, { assertAoi: false, maxDesyncM: 0.5 })).toEqual([
      'steering: no prediction error could be compared with a steer_ack',
    ]);
  });

  it('prints no steering line without steering bots', () => {
    const summary = summarize([report()], samples, { tickP99Ms: null, durationS: 10 });
    expect(summary.steer.bots).toBe(0);
    expect(formatSummary(summary).some((line) => line.startsWith('steering:'))).toBe(false);
  });
});

describe('long walks (M4.15 --far)', () => {
  const far = (walk: Partial<WalkCounters>) =>
    summarize(
      [{ ...report(), walk: { ...emptyWalkCounters(), sent: 4, paths: 4, routes: 4, ...walk } }],
      [],
      { tickP99Ms: 4, tickP95Ms: 2.5, searchTickP95Ms: 0.4, durationS: 60 },
    );

  it('passes when every walk arrived or a fight ended it, and prints the search time', () => {
    const summary = far({ legs: 40, routesArrived: 3, routeEnded: { combat: 1 } });
    expect(verdict(summary, { assertAoi: false, far: true })).toEqual([]);
    const lines = formatSummary(summary);
    expect(lines).toContain(
      'long walks: 4 started, 40 next legs, 3 arrived, 0 stuck, given up combat 1',
    );
    expect(lines).toContain('tick p99: 4.00 ms, p95: 2.50 ms, path search per tick p95: 0.40 ms');
  });

  it('fails on refused clicks, legs planned too late, stops on the way and no walk at all', () => {
    const problems = verdict(
      far({ rejected: { busy: 2, immobile: 1 }, routeEnded: { interrupted: 1 }, routesStuck: 3 }),
      { assertAoi: false, far: true },
    );
    expect(problems).toEqual([
      'long walks: refused busy 2',
      'long walks: 1 interrupted (leg not planned)',
      'long walks: 3 stopped before their destination',
    ]);
    expect(verdict(far({ routes: 0 }), { assertAoi: false, far: true })).toEqual([
      'long walks: none started',
    ]);
    expect(verdict(far({ rejected: { busy: 2 } }), { assertAoi: false })).toEqual([]);
  });
});

describe('--quests (M6.1)', () => {
  it('sums the questing bots only and fails on a refusal', () => {
    const quests = { ...emptyQuestCounters(), trips: 2, accepted: 1, rejected: { failed: 1 } };
    const extra = { tickP99Ms: null, durationS: 10 };
    expect(summarize([report()], [], extra).quests).toBeUndefined();
    const summary = summarize([report(), report({ quests }), report({ quests })], [], extra);
    expect(summary.quests).toMatchObject({ bots: 2, trips: 4, accepted: 2 });
    expect(verdict(summary, { assertAoi: false })).toEqual([
      'quests: unexpected refusals (failed 2)',
    ]);
    expect(formatSummary(summary).join('\n')).toMatch(/quests: 2\/3 bots, 4 visits, 2 accepted/);
  });
});

describe('--shop (M6)', () => {
  it('sums trading bots only and puts their problems into the verdict', () => {
    const shop = { ...emptyShopCounters(), trips: 2, sold: 1, shopRejected: { failed: 1 } };
    const extra = { tickP99Ms: null, durationS: 10 };
    expect(summarize([report()], [], extra).shop).toBeUndefined();
    const summary = summarize([report(), report({ shop }), report({ shop })], [], extra);
    expect(summary.shop).toMatchObject({ bots: 2, trips: 4, sold: 2 });
    expect(verdict(summary, { assertAoi: false })).toEqual([
      'shop: unexpected refusals (failed 2)',
    ]);
    expect(formatSummary(summary).join('\n')).toMatch(/shop: 2\/3 bots, 4 trips/);
  });
});

describe('--gather (M6.3)', () => {
  const gather = (arrived: boolean): Partial<BotReport> => {
    const refused: Record<string, number> = arrived ? {} : { in_combat: 2 };
    return { gather: { travels: 1, refused, arrived } };
  };

  it('counts who got to the waystone and fails the run when somebody did not', () => {
    const all = summarize([report(gather(true)), report(gather(true))], [], {
      tickP99Ms: null,
      durationS: 60,
      bytesPerClientS: 20_480,
    });
    expect(all.gather).toEqual({ bots: 2, arrived: 2, travels: 2, refused: {} });
    expect(verdict(all, { assertAoi: false })).toEqual([]);
    expect(formatSummary(all).join('\n')).toMatch(/traffic to one client: 20\.0 KiB\/s/);
    const some = summarize([report(gather(true)), report(gather(false))], [], {
      tickP99Ms: null,
      durationS: 60,
    });
    expect(verdict(some, { assertAoi: false })).toEqual([
      'gather: only 1/2 bots reached the waystone',
    ]);
    expect(formatSummary(some).join('\n')).toMatch(/refused in_combat 2/);
    expect(summarize([report()], [], { tickP99Ms: null, durationS: 1 }).gather).toBeUndefined();
  });
});
