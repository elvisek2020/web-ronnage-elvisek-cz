/**
 * M4.6 scenario `steer` (docs/milestones/M4.6.md §9.1) on the real content and the real
 * GAME_MODULES: walls are never crossed (positions_walkable, steer_state_valid, speed_bounded) and
 * the client prediction stays within 0.5 m p95 of the acked server positions at ~150 ms RTT.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import { SPEED_FACTOR_LIMITS } from '@ronnage/shared';
import { GAME_MODULES, type SteerState } from '@ronnage/sim';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_INVARIANTS, runSimulation } from './index';
import {
  createSteerScenario,
  evaluateDesync,
  formatDesync,
  percentile,
  shouldSendSteerAck,
  STEER_DEFAULTS,
  summarizeDesync,
} from './steer-scenario';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');
let content: ContentBundle;

beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
}, 900_000);

function run(walkers: number, ticks: number, seed = 7, superFactor = 1) {
  const scenario = createSteerScenario({ content, seed, walkers, superFactor });
  const result = runSimulation({
    ticks,
    seed,
    tickMs: 100,
    content,
    modules: GAME_MODULES,
    invariants: [...DEFAULT_INVARIANTS, ...scenario.invariants],
    beforeTick: (sim, tick) => scenario.beforeTick(sim, tick),
    afterTick: (sim, report) => scenario.afterTick(sim, report),
  });
  return { result, scenario, summary: scenario.summary() };
}

const state = (patch: Partial<SteerState>): SteerState => ({
  seq: 1,
  angle: 0,
  active: true,
  steps: 1,
  moved: true,
  speed: 5,
  tick: 1,
  ...patch,
});

describe('steer ack rules (§8.2, reimplemented)', () => {
  it('sends on a new intent, every 2 steps while active and when it ends', () => {
    expect(shouldSendSteerAck(null, null)).toBe(false);
    expect(shouldSendSteerAck(null, state({}))).toBe(true);
    expect(shouldSendSteerAck(null, state({ steps: 0, active: false }))).toBe(true);
    const sent = { seq: 1, steps: 1, active: true };
    expect(shouldSendSteerAck(sent, state({ steps: 2 }))).toBe(false);
    expect(shouldSendSteerAck(sent, state({ steps: 3 }))).toBe(true);
    expect(shouldSendSteerAck(sent, state({ steps: 2, active: false }))).toBe(true);
    expect(shouldSendSteerAck({ seq: 1, steps: 2, active: false }, state({ active: false }))).toBe(
      false,
    );
    expect(shouldSendSteerAck(sent, state({ seq: 2, steps: 1 }))).toBe(true);
  });
});

describe('desync summary', () => {
  it('uses nearest-rank percentiles', () => {
    expect(percentile([], 0.5)).toBeNaN();
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2);
    expect(percentile([1, 2, 3, 4], 0.95)).toBe(4);
    const summary = summarizeDesync([0.3, 0, 0.1], 1, { baseMs: 75, jitterMs: 20 });
    expect(summary).toMatchObject({
      count: 3,
      p50: 0.1,
      p95: 0.3,
      p99: 0.3,
      max: 0.3,
      nonZero: 2,
      snaps: 1,
    });
    expect(evaluateDesync(summary, 0.5)).toEqual({ ok: true });
    expect(evaluateDesync(summary, 0.3).ok).toBe(false);
    expect(evaluateDesync(summarizeDesync([], 0, summary.latency), 0.5).ok).toBe(false);
    expect(formatDesync(summary, 0.5)).toContain('p95 0.300 m');
    expect(formatDesync(summary, 0.5)).toContain('non-zero 66.7 %');
  });
});

describe('scenario steer on the real map', () => {
  it('10 walkers x 600 ticks: no wall violations, desync p95 < 0.5 m', () => {
    const { result, summary, scenario } = run(10, 600);
    expect(result.violations).toEqual([]);
    expect(summary.spawned).toBe(10);
    expect(summary.populate).toBe('ok');
    const steer = summary.steer;
    const desync = summary.desync;
    if (!steer || !desync) throw new Error('missing steer summary');
    expect(steer.intents.issued).toBeGreaterThan(100);
    expect(steer.intents.accepted * 2).toBeGreaterThanOrEqual(steer.intents.issued);
    expect(steer.heartbeats).toBeGreaterThan(steer.intents.issued);
    // The scenario exercises releases and expiry (skipped heartbeats).
    expect(steer.ended.released ?? 0).toBeGreaterThan(0);
    expect(steer.ended.expired ?? 0).toBeGreaterThan(0);
    expect(desync.count).toBeGreaterThan(500);
    expect(desync.count).toBe(scenario.errors.length);
    expect(desync.p95).toBeLessThan(STEER_DEFAULTS.maxDesyncM);
    expect(evaluateDesync(desync, STEER_DEFAULTS.maxDesyncM)).toEqual({ ok: true });
    expect(summary.running).toBe(5);
  });

  it('M4.15: stays exact in the staff super mode (27 m/s running)', () => {
    const factor = content.moderation?.gm.super_speed_factor ?? 0;
    expect(factor).toBeGreaterThan(1);
    const { movement } = content.balance;
    expect(factor * movement.run_factor).toBeLessThanOrEqual(SPEED_FACTOR_LIMITS.max);
    const { result, summary } = run(10, 600, 7, factor);
    expect(result.violations).toEqual([]);
    if (!summary.desync) throw new Error('missing desync summary');
    expect(summary.desync.count).toBeGreaterThan(500);
    expect(evaluateDesync(summary.desync, STEER_DEFAULTS.maxDesyncM)).toEqual({ ok: true });
  });

  it('is deterministic', () => {
    const a = run(3, 200, 11);
    const b = run(3, 200, 11);
    expect(a.result.digest).toBe(b.result.digest);
    expect(a.scenario.errors).toEqual(b.scenario.errors);
  });
});
