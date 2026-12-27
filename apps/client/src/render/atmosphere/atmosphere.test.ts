import { AtmosphereSchema, BIOMES } from '@ronnage/content-schema';
import { DirectionalLight, Fog, FogExp2, Scene, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_RENDER_QUALITY } from '../render-quality';
import { fakeEnvironment } from '../world/fake-environment';
import { atmosphereOf, createAtmosphere, linearFogReach } from './atmosphere';
import { fakeAtmosphere } from './fake-atmosphere';
import { heightFogUniforms } from './height-fog';
import { timeOfDayAt } from './world-time';

const LOW = {
  ...DEFAULT_RENDER_QUALITY,
  fogMode: 'linear' as const,
  postProcessing: 'none' as const,
  particleBudget: 0,
  nightLightPool: 0,
  shadows: false,
};

function make() {
  const scene = new Scene();
  const atmosphere = createAtmosphere(scene, fakeEnvironment(), fakeAtmosphere());
  atmosphere.setQuality(DEFAULT_RENDER_QUALITY);
  return { scene, atmosphere };
}

const frame = (atmosphere: ReturnType<typeof make>['atmosphere'], nowMs = 1000) =>
  atmosphere.update(new Vector3(0, 20, 30), new Vector3(0, 0, 0), nowMs);

describe('day-cycle atmosphere (M6.2 §11)', () => {
  it('opens the linear fog of low only in clear regions (M6.3)', () => {
    expect(linearFogReach(1)).toBe(1);
    expect(linearFogReach(0.45)).toBeCloseTo(1 / Math.sqrt(0.45));
    expect(linearFogReach(0.44)).toBeCloseTo(linearFogReach(0.45), 1);
    expect(linearFogReach(0.25)).toBeGreaterThan(2.6);
    expect(linearFogReach(0.01)).toBe(3);
  });

  it('accepts the test fixture', () => {
    expect(AtmosphereSchema.safeParse(fakeAtmosphere()).success).toBe(true);
  });

  it('registers itself for the renderer and falls back to the baseline without visuals', () => {
    const { scene, atmosphere } = make();
    expect(atmosphereOf(scene)).toBe(atmosphere);
    expect(atmosphere.dynamic).toBe(true);
    const plain = new Scene();
    expect(createAtmosphere(plain, fakeEnvironment(), null).dynamic).toBe(false);
  });

  it('lights noon with the sun and night with the moon', () => {
    const { scene, atmosphere } = make();
    const [sun, moon] = scene.children.filter(
      (c): c is DirectionalLight => c instanceof DirectionalLight,
    );
    atmosphere.setTimeOverride(0.5);
    frame(atmosphere);
    expect(sun!.intensity).toBeCloseTo(3);
    expect(moon!.intensity).toBe(0);
    expect(atmosphere.uniforms.uNightLights.value).toBe(0);
    expect(atmosphere.uniforms.uSunDirection.value.y).toBeGreaterThan(0.8);
    atmosphere.setTimeOverride(0);
    frame(atmosphere, 1100);
    expect(sun!.intensity).toBe(0);
    expect(moon!.intensity).toBeGreaterThan(0.5);
    expect(atmosphere.uniforms.uNightLights.value).toBe(1);
    // The key light follows the moon at night; the shadow light never goes below 7°.
    expect(atmosphere.uniforms.uSunDirection.value.y).toBeGreaterThan(0.8);
    const offset = sun!.position.clone().sub(sun!.target.position).normalize();
    expect(offset.y).toBeGreaterThan(Math.sin((6.9 * Math.PI) / 180));
  });

  it('shows the hour of the time it is given, without one that of the computer (M6.5)', () => {
    const { atmosphere } = make();
    const { day_length_s: day, time_offset_s: offset } = fakeAtmosphere();
    const hourAt = (worldMs?: number) => {
      atmosphere.update(new Vector3(0, 20, 30), new Vector3(), 1000, worldMs);
      return atmosphere.state().timeOfDay;
    };
    expect(hourAt((day * 0.25 - offset) * 1000)).toBeCloseTo(0.25);
    expect(hourAt((day * 0.75 - offset) * 1000)).toBeCloseTo(0.75);
    expect(hourAt()).toBeCloseTo(timeOfDayAt(Date.now(), day, offset), 2);
  });

  it('keeps the exposure above the night floor and reports the state', () => {
    const { atmosphere } = make();
    atmosphere.setTimeOverride(0);
    frame(atmosphere);
    const env = fakeEnvironment().lighting.exposure;
    expect(atmosphere.state().exposure).toBeCloseTo(env * 1.6);
    expect(atmosphere.state().timeOfDay).toBe(0);
    expect(atmosphere.state().biome).toBe('valley');
  });

  it('switches between height fog and linear fog with the quality', () => {
    const { scene, atmosphere } = make();
    expect(scene.fog).toBeInstanceOf(FogExp2);
    frame(atmosphere);
    expect(heightFogUniforms().params[0]).toBeCloseTo(1 / 30);
    expect(heightFogUniforms().sun[3]).toBeCloseTo(DEFAULT_RENDER_QUALITY.viewDistance * 0.98);
    atmosphere.setQuality(LOW);
    frame(atmosphere, 1100);
    expect(scene.fog).toBeInstanceOf(Fog);
    expect((scene.fog as Fog).far).toBeCloseTo(LOW.fogFar);
  });

  it('applies weather overrides and region moods', () => {
    const { atmosphere } = make();
    atmosphere.setTimeOverride(0.5);
    atmosphere.setWeatherOverride('rain');
    frame(atmosphere);
    expect(atmosphere.state().weather).toBe('rain');
    expect(atmosphere.uniforms.uWetness.value).toBe(1);
    atmosphere.setWeatherOverride(null);
    atmosphere.setBiomeSampler(() => 'marsh');
    atmosphere.setQuality(DEFAULT_RENDER_QUALITY);
    frame(atmosphere, 1200);
    expect(atmosphere.state().biome).toBe('marsh');
    // The marsh fixture only has fog weather.
    expect(atmosphere.state().weather).toBe('fog');
    expect(atmosphere.post.grade.tintB).toBeLessThan(atmosphere.post.grade.tintG);
  });

  it('pins the animation time for photo mode', () => {
    const { atmosphere } = make();
    atmosphere.setAnimationTime(100);
    frame(atmosphere, 5000);
    expect(atmosphere.uniforms.uTime.value).toBe(100);
    atmosphere.setAnimationTime(null);
    frame(atmosphere, 7000);
    expect(atmosphere.uniforms.uTime.value).toBe(7);
  });

  it('covers every biome in the shipped YAML (content:check validates the file)', () => {
    expect(BIOMES.length).toBe(14); // M6.3: three regions of the coast, P1: the bottom of the sea
  });
});
