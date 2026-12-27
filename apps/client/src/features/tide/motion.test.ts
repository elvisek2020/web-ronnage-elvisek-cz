/** P1 (docs/milestones/T1.md §7.2): the own figure asks the sea how fast a step is, rides when the server says so, and held keys go on afterwards. */
import type { PathMessage } from '@ronnage/protocol';
import { composeSpeedMps } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import type { WorldContext } from '../../host/context';
import type { IntentKind } from '../../host/intents';
import { STEERING } from '../../host/tokens';
import type { PlayerSnapshot } from '../../net';
import { SelfMotion, type StepSpeed } from '../../render/self-motion';
import { shoalScene, TEST_TIDE_GUIDE, TEST_TIDE_ZONE } from '../../tide/tide-fixture';
import { TideWorld } from '../../tide/tide-now';
import { SKILLS } from '../skills/public';
import { tideMotion } from './motion';

const FLOOD_MS = 1_080_000;

function make() {
  const state = { worldMs: FLOOD_MS, moveFactor: 1, level: 4, steers: false, resumed: 0 };
  const tide = new TideWorld(TEST_TIDE_GUIDE, () => state.worldMs);
  tide.enter(TEST_TIDE_ZONE);
  tide.setScene(shoalScene());
  const figure = new SelfMotion(5);
  let speedAt: StepSpeed | null = null;
  figure.setStepSpeed = (one) => void (speedAt = one);
  const services = new Map<unknown, unknown>([
    [SKILLS, { get moveFactor() { return state.moveFactor; } }],
    [STEERING, { get active() { return state.steers; }, resume: () => state.resumed++ }],
  ]); // prettier-ignore
  const part = tideMotion(
    {
      ...{ world: { motion: figure }, me: { get level() { return state.level; } } }, // prettier-ignore
      find: (token: unknown) => services.get(token) ?? null,
    } as unknown as WorldContext,
    tide,
    TEST_TIDE_GUIDE.movement,
  );
  const self = (ride?: true, more: Partial<PlayerSnapshot> = {}) =>
    part.selfChanged!({ dead: false, ...(ride ? { ride } : {}), ...more } as PlayerSnapshot);
  return {
    ...{ state, figure, part, self },
    speed: (x: number, dryMps: number) => speedAt!(x, 50, dryMps),
    isAsked: () => speedAt !== null,
  };
}

const path = (more: Partial<PathMessage>) => ({
  seq: 3,
  tick: 1,
  speed: 12,
  points: [50, 80, 50, 10],
  ...more,
});

describe('a predicted step', () => {
  it('is the double of the server in the water and beside it, whatever else changes the speed', () => {
    const { speed, state } = make();
    const run = composeSpeedMps(5, { locomotion: 1.8 });
    expect([speed(10, run), speed(30, run), speed(50, run)]).toEqual([run, 5, 5]);
    state.level = 21;
    expect(speed(30, run)).toBe(composeSpeedMps(5, { locomotion: 6 / 5 }));
    state.level = 23;
    expect(speed(30, run)).toBe(run);
    state.level = 21;
    // A slow of a skill counts on top; whoever walks or is in the test mode of staff notices no water.
    state.moveFactor = 0.7;
    const slowed = composeSpeedMps(5, { effects: 0.7, locomotion: 1.8 });
    expect(speed(30, slowed)).toBe(composeSpeedMps(5, { effects: 0.7, locomotion: 6 / 5 }));
    state.moveFactor = 1;
    expect(speed(30, 5)).toBe(5);
    expect(speed(30, composeSpeedMps(5, { gm: 3, locomotion: 1.8 }))).toBe(27);
    state.worldMs = 0;
    expect(speed(30, run)).toBe(run);
  });

  it('is nobody’s business any more once the world is left', () => {
    const { isAsked, part } = make();
    expect(isAsked()).toBe(true);
    part.dispose!();
    expect(isAsked()).toBe(false);
  });
});

describe('a ride', () => {
  it('begins with a `path` that says so, whatever its number; every other path is for the app', () => {
    const { figure, part } = make();
    figure.reset(50, 80, 0);
    part.hears!.path!(path({}));
    expect(figure.carried).toBe(false);
    part.hears!.path!(path({ ride: true }));
    expect(figure.carried).toBe(true);
  });

  const over = (order: IntentKind | null, more: Partial<PlayerSnapshot> = {}, steers = false) => {
    const { part, self, state } = make();
    part.hears!.path!(path({ ride: true }));
    self(true);
    if (order) part.otherIntent!(order);
    state.steers = steers;
    self(undefined, more);
    self();
    return state.resumed;
  };

  it('that ends by itself lets held keys count again, once', () => {
    expect(over(null)).toBe(1);
    // A stick that trembled along the current was no order.
    expect(over('steer')).toBe(1);
  });

  it('that a click on its way ends in a moment is the player’s', () => {
    const { figure, part, self, state } = make();
    figure.reset(50, 80, 0);
    figure.intend(9);
    part.hears!.path!(path({ ride: true }));
    self(true);
    self();
    expect(state.resumed).toBe(0);
  });

  it('that the player ended leaves the keys as his order left them', () => {
    expect([over('walk'), over('attack'), over('stop')]).toEqual([0, 0, 0]);
    expect(over('steer', {}, true)).toBe(0);
    expect(over(null, { dead: true })).toBe(0);
  });
});

it('without a picture or a guide there is nothing to move', () => {
  const tide = new TideWorld(TEST_TIDE_GUIDE, () => 0);
  expect(tideMotion({ world: null } as unknown as WorldContext, tide)).toEqual({});
});
