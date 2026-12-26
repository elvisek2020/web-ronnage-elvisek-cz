/** Test helper (M6.2): a real `AtmosphereUniforms` set with neutral values (no atmosphere). */
import { Color, Vector2, Vector3 } from 'three';
import type { AtmosphereUniforms } from '../atmosphere';

export function fakeAtmosphereUniforms(
  overrides: Partial<{ time: number; night: number }> = {},
): AtmosphereUniforms {
  return {
    uSunDirection: { value: new Vector3(0.3, 0.8, -0.5).normalize() },
    uSunColor: { value: new Color(2, 2, 2) },
    uFogColor: { value: new Color(0.5, 0.6, 0.7) },
    uFogDensity: { value: 0 },
    uFogHeightFalloff: { value: 30 },
    uCloudOffset: { value: new Vector2() },
    uCloudScale: { value: 400 },
    uCloudCoverage: { value: 0 },
    uCloudShadow: { value: 0 },
    uTime: { value: overrides.time ?? 3 },
    uWind: { value: new Vector3(1, 0, 0) },
    uNightLights: { value: overrides.night ?? 0.5 },
    uWetness: { value: 0 },
    uSkyZenith: { value: new Color(0.2, 0.35, 0.7) },
    uSkyHorizon: { value: new Color(0.6, 0.7, 0.8) },
    uSkyGlow: { value: new Color(0, 0, 0) },
    uFires: { value: 1 },
  };
}
