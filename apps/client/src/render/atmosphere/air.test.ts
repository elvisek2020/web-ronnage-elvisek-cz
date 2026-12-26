import { Scene, Vector3 } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_RENDER_QUALITY } from '../render-quality';
import { fakeEnvironment } from '../world/fake-environment';
import { AIR_EDGE_M, AIR_LOOKS, airShare, applyAir, type Air } from './air';
import { createAtmosphere } from './atmosphere';
import { fakeAtmosphere } from './fake-atmosphere';
import { createBlendedWeather, WEATHER_LOOKS } from './moods';
import { clearNightLightsForTests, registerNightLight } from './night-lights';

const place = { x: 0, z: 0, radius: 30 };
const CALM: Air = { look: 'calm', places: [place] };
const SMOKE: Air = { look: 'smoke', places: [place] };
const shapeOf = (look: Air['look']) => AIR_LOOKS.find((one) => one.look === look)!.shape;

describe('the air of an aftermath (R2.3)', () => {
  it('lies over its places and thins out towards the edge', () => {
    expect(airShare([SMOKE], 'smoke', 10, 20)).toBe(1);
    expect(airShare([SMOKE], 'smoke', 30 + AIR_EDGE_M / 2, 0)).toBeCloseTo(0.5);
    expect(airShare([SMOKE], 'smoke', 30 + AIR_EDGE_M, 0)).toBe(0);
    expect(airShare([SMOKE], 'calm', 0, 0)).toBe(0);
    expect(airShare([], 'smoke', 0, 0)).toBe(0);
  });

  it('R2.4: the light of an arena ends with it, not with the land below', () => {
    const summit: Air = { look: 'summit', places: [{ x: 0, z: 0, radius: 17 }], edgeM: 8 };
    expect(airShare([summit], 'summit', 0, 16)).toBe(1);
    expect(airShare([summit], 'summit', 0, 21)).toBeCloseTo(0.5);
    expect(airShare([summit], 'summit', 0, 25)).toBe(0);
    // It comes with the dusk: at noon it leaves the day alone.
    expect(AIR_LOOKS.some(({ look }) => look === 'summit')).toBe(true);
    // The sky over his fight closes with every phase.
    const over: Air = { ...summit, look: 'guardian', strength: 0.45 };
    expect(airShare([over], 'guardian', 0, 16)).toBeCloseTo(0.45);
    expect(airShare([over], 'summit', 0, 16)).toBe(0);
  });

  it('changes nothing without a share', () => {
    for (const { shape } of AIR_LOOKS) {
      const weather = applyAir(createBlendedWeather(), shape, 0);
      expect(weather).toEqual(createBlendedWeather());
    }
  });

  it('a quiet night lays an ash storm down, smother makes a clear day thick', () => {
    const storm = { ...createBlendedWeather(), fog: 3.2, ash: 0.6, light: 0.42 };
    const calm = applyAir(storm, shapeOf('calm'), 1);
    expect(calm.fog).toBeLessThan(1);
    expect(calm.ash).toBeLessThan(WEATHER_LOOKS.ashstorm.ash / 4);
    const thick = applyAir(createBlendedWeather(), shapeOf('smoke'), 1);
    expect(thick.fog).toBeGreaterThan(2);
    expect(thick.light).toBeLessThan(0.7);
    expect(thick.tintAmount).toBe(0.5);
  });
});

describe('the atmosphere with an air', () => {
  afterEach(clearNightLightsForTests);
  const at = new Vector3(0, 0, 0);
  const make = (low = false) => {
    const atmosphere = createAtmosphere(new Scene(), fakeEnvironment(), fakeAtmosphere());
    atmosphere.setQuality({
      ...DEFAULT_RENDER_QUALITY,
      ...(low && {
        fogMode: 'linear' as const,
        postProcessing: 'none' as const,
        particleBudget: 0,
      }),
    });
    atmosphere.setTimeOverride(0.5);
    atmosphere.setWeatherOverride('clear');
    let nowMs = 0;
    const run = (seconds: number) => {
      for (let i = 0; i < seconds * 10; i += 1) {
        nowMs += 100;
        atmosphere.update(new Vector3(0, 20, 30), at, nowMs);
      }
    };
    run(1);
    // The override of the weather snaps only once; from here on things take their time.
    return { atmosphere, run };
  };
  const density = ({ atmosphere }: ReturnType<typeof make>) =>
    atmosphere.uniforms.uFogDensity.value;

  it('thickens slowly, and is there at once for whoever comes later', () => {
    const slow = make();
    const before = density(slow);
    slow.atmosphere.setAir([SMOKE]);
    slow.run(0.5);
    const early = density(slow);
    slow.run(30);
    expect(early).toBeGreaterThan(before);
    expect(early).toBeLessThan(density(slow) * 0.7);
    const late = make();
    late.atmosphere.setAir([SMOKE], true);
    late.run(0.1);
    expect(density(late)).toBeCloseTo(density(slow), 3);
    slow.atmosphere.setAir([]);
    slow.run(30);
    expect(density(slow)).toBeCloseTo(before, 6);
  });

  it('is there at once for whoever arrives from far away, slowly for whoever walks in', () => {
    // The camera of a new world looks elsewhere for a moment; a journey between two stones is the same.
    const { atmosphere, run } = make();
    at.set(800, 0, 700);
    run(0.2);
    atmosphere.setAir([CALM], true);
    run(0.2);
    expect(atmosphere.uniforms.uFires.value).toBe(1);
    at.set(0, 0, 0);
    run(0.1);
    expect(atmosphere.uniforms.uFires.value).toBeCloseTo(0.3);
    at.set(800, 0, 700);
    run(0.1);
    expect(atmosphere.uniforms.uFires.value).toBe(1);
    // A few steps are no journey.
    at.set(60, 0, 0);
    atmosphere.setAir([]);
    run(30);
    atmosphere.setAir([CALM], true);
    at.set(100, 0, 0);
    run(0.1);
    at.set(60, 0, 0);
    run(0.1);
    expect(atmosphere.uniforms.uFires.value).toBeGreaterThan(0.9);
    at.set(0, 0, 0);
  });

  it('the fires of the camps burn low while it is calm, and as always afterwards', () => {
    registerNightLight(5, 1, 5, '#ffffff', 8);
    const { atmosphere, run } = make();
    expect(atmosphere.uniforms.uFires.value).toBe(1);
    atmosphere.setAir([CALM], true);
    run(0.1);
    expect(atmosphere.uniforms.uFires.value).toBeCloseTo(0.3);
    atmosphere.setAir([]);
    run(30);
    expect(atmosphere.uniforms.uFires.value).toBe(1);
  });

  it('is seen on `low`, too: its fog comes nearer', () => {
    const { atmosphere, run } = make(true);
    const fog = () => {
      const { uFogColor } = atmosphere.uniforms;
      return uFogColor.value.clone();
    };
    const before = fog();
    atmosphere.setAir([SMOKE], true);
    run(0.1);
    expect(fog().equals(before)).toBe(false);
    expect(fog().b).toBeLessThan(before.b);
  });
});
