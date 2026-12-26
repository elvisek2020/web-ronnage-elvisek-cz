/** M4.19: messages of the tab „Boti“ for the tests of the client. Never imported by production code. */
import type { BotsLoadStep, GmBotsMessage, GmBotsReport } from '@ronnage/protocol';

export const gmBots = (over: Partial<GmBotsMessage> = {}): GmBotsMessage => ({
  enabled: true,
  service: { state: 'ok', lastContactMs: 900, version: '20261224.0900' },
  life: { on: false, count: 0, hours: null, regions: [], remainingMs: null, awake: true },
  load: null,
  wanted: 0,
  online: 0,
  joining: 0,
  people: 1,
  kept: 0,
  resetting: false,
  moving: null,
  errors: [],
  regions: [
    { id: 'meadow', nameKey: 'area.greenhollow.meadow', minLevel: 1, maxLevel: 2 },
    { id: 'marsh', nameKey: 'area.greenhollow.marsh', minLevel: 8, maxLevel: 11 },
  ],
  ...over,
});

export const RUNNING: NonNullable<GmBotsMessage['load']> = {
  anchor: 'Vlasta',
  step: 1,
  steps: [
    { place: 'none', count: 0 },
    { place: 'gathered', count: 25 },
    { place: 'spread', count: 50 },
  ],
  stepRemainingMs: 95_000,
  remainingMs: 600_000,
};

export const loadStep = (over: Partial<BotsLoadStep> = {}): BotsLoadStep => ({
  place: 'gathered',
  count: 50,
  joined: 49,
  players: 1,
  seconds: 120,
  tickMeanMs: 20.44,
  tickP95Ms: 60,
  tickP99Ms: 85,
  tickMaxMs: 131,
  cpuPct: 82,
  rssMb: 460,
  loopP99Ms: 27,
  loopMaxMs: 90,
  msgsInPerS: 304,
  errors: 3,
  ...over,
});

export const gmReport = (id: string, over: Partial<GmBotsReport> = {}): GmBotsReport => ({
  id,
  startedAt: 1_000_000,
  endedAt: 1_900_000,
  startedBy: 'gm:Vlasta',
  outcome: 'finished',
  serverVersion: '20261224.0900',
  budgetMs: 100,
  count: 50,
  minutes: 15,
  steps: [loadStep()],
  ...over,
});
