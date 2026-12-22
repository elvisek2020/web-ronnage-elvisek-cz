import { WaystoneTravelSchema } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  toDiscoveries,
  toDiscoveryFound,
  toTravelRejected,
  toTravelState,
  watchWorldMessages,
  waystoneTravelPayload,
} from './world-messages';

describe('discoveries', () => {
  it('accepts id lists, deduplicates and sorts them', () => {
    expect(toDiscoveries({ waystones: ['rakosna', 'lipovec', 'lipovec'], landmarks: [] })).toEqual({
      waystones: ['lipovec', 'rakosna'],
      landmarks: [],
    });
  });

  it('rejects malformed lists', () => {
    expect(toDiscoveries(null)).toBeNull();
    expect(toDiscoveries({ waystones: ['Lipovec'], landmarks: [] })).toBeNull();
    expect(toDiscoveries({ waystones: [], landmarks: 'stone_table' })).toBeNull();
    expect(toDiscoveries({ waystones: [1], landmarks: [] })).toBeNull();
    expect(toDiscoveries({ waystones: new Array(300).fill('a'), landmarks: [] })).toBeNull();
  });
});

describe('discovery_found', () => {
  it('accepts a waystone or a landmark with non-negative integer xp', () => {
    expect(toDiscoveryFound({ kind: 'waystone', id: 'navrsi', xp: 0 })).toEqual({
      kind: 'waystone',
      id: 'navrsi',
      xp: 0,
    });
    expect(toDiscoveryFound({ kind: 'landmark', id: 'stone_table', xp: 600 })?.xp).toBe(600);
  });

  it('rejects unknown kinds, bad ids and bad xp', () => {
    expect(toDiscoveryFound({ kind: 'area', id: 'x', xp: 0 })).toBeNull();
    expect(toDiscoveryFound({ kind: 'waystone', id: 'a-b', xp: 0 })).toBeNull();
    expect(toDiscoveryFound({ kind: 'waystone', id: 'a', xp: -1 })).toBeNull();
    expect(toDiscoveryFound({ kind: 'waystone', id: 'a', xp: 1.5 })).toBeNull();
  });
});

describe('travel_state', () => {
  it('accepts an idle state, a channel and an end with reason', () => {
    expect(toTravelState({ to: null, castMs: 0, remainingMs: 0, cooldownMs: 0 })).toEqual({
      to: null,
      castMs: 0,
      remainingMs: 0,
      cooldownMs: 0,
    });
    expect(
      toTravelState({ to: 'rakosna', castMs: 4000, remainingMs: 3900, cooldownMs: 0 }),
    ).toEqual({ to: 'rakosna', castMs: 4000, remainingMs: 3900, cooldownMs: 0 });
    expect(
      toTravelState({ to: null, castMs: 0, remainingMs: 0, cooldownMs: 60000, reason: 'arrived' }),
    ).toMatchObject({ reason: 'arrived', cooldownMs: 60000 });
  });

  it('drops unknown reasons and rejects inconsistent channels', () => {
    expect(
      toTravelState({ to: null, castMs: 0, remainingMs: 0, cooldownMs: 0, reason: 'teleported' }),
    ).not.toHaveProperty('reason');
    expect(toTravelState({ to: 'rakosna', castMs: 0, remainingMs: 0, cooldownMs: 0 })).toBeNull();
    expect(
      toTravelState({ to: 'rakosna', castMs: 100, remainingMs: 200, cooldownMs: 0 }),
    ).toBeNull();
    expect(
      toTravelState({ to: 'x', castMs: Number.NaN, remainingMs: 0, cooldownMs: 0 }),
    ).toBeNull();
    expect(toTravelState({ to: 'x', castMs: 1, remainingMs: 0, cooldownMs: -5 })).toBeNull();
    expect(toTravelState({ castMs: 0, remainingMs: 0, cooldownMs: 0 })).toBeNull();
  });
});

describe('travel_rejected', () => {
  it('maps the reason to the protocol text and keeps cooldown seconds and seq', () => {
    expect(
      toTravelRejected({
        reason: 'cooldown',
        i18nKey: 'whatever',
        params: { seconds: 42 },
        seq: 7,
      }),
    ).toEqual({
      reason: 'cooldown',
      i18nKey: 'error.travel_cooldown',
      params: { seconds: 42 },
      seq: 7,
    });
    expect(toTravelRejected({ reason: 'sitting' })?.i18nKey).toBe('error.travel_sitting');
  });

  it('unknown reasons fall back to invalid; a cooldown without seconds gets 0', () => {
    expect(toTravelRejected({ reason: 'nope' })).toEqual({
      reason: 'invalid',
      i18nKey: 'error.invalid_message',
    });
    expect(toTravelRejected({ reason: 'cooldown' })?.params).toEqual({ seconds: 0 });
    expect(toTravelRejected('x')).toBeNull();
  });
});

describe('watchWorldMessages', () => {
  it('relays parsed messages until stopped', () => {
    const listeners = new Map<string, (payload: unknown) => void>();
    const room = {
      onMessage<T>(type: string, callback: (payload: T) => void) {
        listeners.set(type, callback as (payload: unknown) => void);
      },
    };
    const seen: string[] = [];
    const stop = watchWorldMessages(room, {
      discoveries: (m) => seen.push(`d:${m.waystones.join(',')}`),
      discoveryFound: (m) => seen.push(`f:${m.id}`),
      travelState: (m) => seen.push(`s:${m.to ?? '-'}`),
      travelRejected: (m) => seen.push(`r:${m.reason}`),
    });
    expect([...listeners.keys()].sort()).toEqual([
      'discoveries',
      'discovery_found',
      'travel_rejected',
      'travel_state',
    ]);
    listeners.get('discoveries')?.({ waystones: ['lipovec'], landmarks: [] });
    listeners.get('discovery_found')?.({ kind: 'waystone', id: 'navrsi', xp: 0 });
    listeners.get('discovery_found')?.({ kind: 'bogus' });
    listeners.get('travel_state')?.({ to: null, castMs: 0, remainingMs: 0, cooldownMs: 0 });
    listeners.get('travel_rejected')?.({ reason: 'busy' });
    stop();
    listeners.get('travel_rejected')?.({ reason: 'busy' });
    expect(seen).toEqual(['d:lipovec', 'f:navrsi', 's:-', 'r:busy']);
  });
});

describe('waystone_travel payload', () => {
  it('passes the protocol schema with and without seq', () => {
    expect(WaystoneTravelSchema.safeParse(waystoneTravelPayload('rakosna')).success).toBe(true);
    expect(WaystoneTravelSchema.safeParse(waystoneTravelPayload('rakosna', 12)).success).toBe(true);
  });
});
