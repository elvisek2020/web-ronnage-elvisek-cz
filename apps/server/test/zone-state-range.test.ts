/**
 * M6.3 (docs/milestones/M6.3.md §3.2): the 16-bit wire positions cover the whole zone. A round trip
 * through the Schema encoder keeps every point within half a step (1.6 cm).
 */
import { Decoder, Encoder } from '@colyseus/schema';
import { MAX_ZONE_EXTENT_M } from '@ronnage/content-schema';
import { STATE_POSITION_MAX_M } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { PlayerState } from '../src/rooms/zone-state';

describe('state positions on 0–2048 m', () => {
  it('covers the largest zone', () => {
    expect(STATE_POSITION_MAX_M).toBe(2048);
    expect(MAX_ZONE_EXTENT_M).toBe(STATE_POSITION_MAX_M);
  });

  it.each([
    [1023.5, 1535.5],
    [516, 1430],
    [508, 1299],
    [60, 140],
    [2047.9, 0],
  ])('round trip of (%d, %d) within 1.6 cm', (x, z) => {
    const state = new PlayerState();
    state.x = x;
    state.z = z;
    const bytes = new Encoder(state).encodeAll();
    const copy = new PlayerState();
    new Decoder(copy).decode(bytes);
    expect(Math.abs(copy.x - x)).toBeLessThanOrEqual(0.016);
    expect(Math.abs(copy.z - z)).toBeLessThanOrEqual(0.016);
  });
});
