import { describe, expect, it } from 'vitest';
import { occludeWorld, worldOccluded } from './world-occlusion';

describe('world occlusion (M6.2 round 1)', () => {
  it('counts open occluders and releases each once', () => {
    expect(worldOccluded()).toBe(false);
    const a = occludeWorld();
    const b = occludeWorld();
    a();
    a();
    expect(worldOccluded()).toBe(true);
    b();
    expect(worldOccluded()).toBe(false);
  });
});
