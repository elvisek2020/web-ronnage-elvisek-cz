import { describe, expect, it } from 'vitest';
import { isPathMessage } from './connection';
import { isPathRoute, toRouteEnded } from './route-messages';
import { toSuperState } from './super-messages';

describe('long walk messages (M4.15)', () => {
  const path = { seq: 1, tick: 5, speed: 9, points: [0, 0, 10, 0] };
  const route = { x: 900, z: 400, remainingM: 1200 };

  it('path takes route and extended, and refuses malformed ones', () => {
    expect(isPathMessage({ ...path, route, extended: true })).toBe(true);
    expect(isPathMessage(path)).toBe(true);
    for (const bad of [{ ...route, x: '1' }, { x: 1, z: 2 }, { ...route, remainingM: -1 }, null]) {
      expect(isPathRoute(bad)).toBe(false);
      expect(isPathMessage({ ...path, route: bad })).toBe(false);
    }
    expect(isPathMessage({ ...path, extended: 1 })).toBe(false);
    // P1: a current carries the character.
    expect(isPathMessage({ ...path, ride: true })).toBe(true);
    expect(isPathMessage({ ...path, ride: 'yes' })).toBe(false);
  });

  it('route_ended takes its text from the protocol, never from the wire', () => {
    expect(toRouteEnded({ seq: 4, reason: 'combat', i18nKey: 'evil.key' })).toEqual({
      seq: 4,
      reason: 'combat',
      i18nKey: 'notice.route.combat',
    });
    expect(toRouteEnded({ seq: 4, reason: 'other' })?.reason).toBe('interrupted');
    for (const bad of [null, {}, { seq: -1, reason: 'combat' }, { seq: 1.5 }]) {
      expect(toRouteEnded(bad)).toBeNull();
    }
  });
});

describe('super_state (M4.15)', () => {
  it('keeps the exact factor while the speed switch is on, else 1', () => {
    const on = { speed: true, health: false, oneHit: true, speedFactor: 3 };
    expect(toSuperState({ ...on, extra: 1 })).toEqual(on);
    expect(toSuperState({ ...on, speed: false })?.speedFactor).toBe(1);
  });

  it('refuses malformed states', () => {
    const ok = { speed: true, health: true, oneHit: true, speedFactor: 3 };
    for (const bad of [
      null,
      {},
      { ...ok, health: 1 },
      { ...ok, speedFactor: Number.NaN },
      { ...ok, speedFactor: 0 },
      { ...ok, speedFactor: 99 },
      { ...ok, speedFactor: '3' },
    ]) {
      expect(toSuperState(bad)).toBeNull();
    }
  });
});
