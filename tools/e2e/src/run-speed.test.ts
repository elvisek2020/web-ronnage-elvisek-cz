import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { E2eError } from './assert';
import { describeRunSpeeds, runSpeedsOf } from './run-speed';
import { STEER_UNITS_PER_M, stepUnitsOf, walkSpeedProblem } from './steer';

/** `<key>: <number>` inside the `movement:` block of content/balance.yaml (no YAML dependency). */
function movementNumber(yaml: string, key: string): number {
  const block = /^movement:\n((?:[ \t]+.*\n|\s*\n)+)/m.exec(yaml)?.[1] ?? '';
  const match = new RegExp(`^[ \\t]+${key}:[ \\t]*([0-9.]+)`, 'm').exec(block);
  return match ? Number(match[1]) : Number.NaN;
}

describe('runSpeedsOf', () => {
  it('takes walking speed and run factor from welcome, running = their exact product', () => {
    const speeds = runSpeedsOf('N', { playerSpeedMps: 5, runFactor: 1.8 });
    expect(speeds).toEqual({ walkMps: 5, runFactor: 1.8, runMps: 5 * 1.8 });
    expect(speeds.runMps).toBeCloseTo(9, 12);
    expect(describeRunSpeeds(speeds)).toBe('walk 5 m/s, run 9 m/s (x1.8)');
  });

  it('refuses a missing welcome, a non-positive walk and running switched off', () => {
    expect(() => runSpeedsOf('N', undefined)).toThrow(E2eError);
    expect(() => runSpeedsOf('N', { playerSpeedMps: 0, runFactor: 1.8 })).toThrow(/not a speed/);
    expect(() => runSpeedsOf('N', { playerSpeedMps: Number.NaN, runFactor: 1.8 })).toThrow(
      /not a speed/,
    );
    expect(() => runSpeedsOf('S', { playerSpeedMps: 5, runFactor: 1 })).toThrow(/running on/);
    expect(() => runSpeedsOf('S', { playerSpeedMps: 5, runFactor: Number.NaN })).toThrow(
      /running on/,
    );
  });
});

describe('content/balance.yaml movement', () => {
  const file = fileURLToPath(new URL('../../../content/balance.yaml', import.meta.url));
  const yaml = readFileSync(file, 'utf8');
  const walkMps = movementNumber(yaml, 'player_speed_mps');
  const runFactor = movementNumber(yaml, 'run_factor');

  it('drives the nav and steer scenarios (running on, steer points fit the walk)', () => {
    const speeds = runSpeedsOf('balance', { playerSpeedMps: walkMps, runFactor });
    expect(walkSpeedProblem(speeds.walkMps)).toBeNull();
    // 2026-12: 5 m/s walk, x1.8 = 9 m/s run (922/1024 m per 10 Hz tick).
    expect(speeds.runMps).toBeCloseTo(9, 9);
    expect(stepUnitsOf(speeds.runMps)).toBe(922);
  });

  it('keeps a running steer step within the 4 half-cell collision sub-steps of one tick', () => {
    // stepWithCollision (@ronnage/shared) splits a step into ceil(units / 256) sub-steps of at
    // most half a 0.5 m cell, so a 0.9 m running step still never skips a wall cell.
    const runUnits = stepUnitsOf(walkMps * runFactor);
    const halfCell = (0.5 * STEER_UNITS_PER_M) / 2;
    expect(Math.ceil(runUnits / halfCell)).toBe(4);
  });
});
