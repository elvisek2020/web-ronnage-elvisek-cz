import { describe, expect, it } from 'vitest';
import { SHADE_FOG_CAP, SHADE_FOG_M, shadeLiftGlsl } from './shader-chunks';

describe('shaded rock in the low view (M4.14)', () => {
  const { ambient, fog } = shadeLiftGlsl('vWorld', 'vNormal');

  it('keeps the common fog chunk and caps it only near, far under the share that hid the rock', () => {
    expect(fog.split('#include <fog_fragment>').length).toBe(2);
    expect(fog.indexOf('shadeClear = gl_FragColor.rgb')).toBeLessThan(fog.indexOf('#include'));
    expect(fog).toContain(`min(fogFactor, ${SHADE_FOG_CAP})`);
    expect(SHADE_FOG_CAP).toBeLessThanOrEqual(0.35);
    expect(SHADE_FOG_M[0]).toBeGreaterThanOrEqual(300);
  });

  it('does nothing with linear fog (`low`) and gives the hue back at night', () => {
    expect(ambient.startsWith('#if defined( USE_FOG ) && defined( FOG_EXP2 )')).toBe(true);
    expect(ambient.match(/#if/g)?.length).toBe(ambient.match(/#endif/g)?.length);
    expect(fog.match(/#if/g)?.length).toBe(fog.match(/#endif/g)?.length);
    expect(ambient).toContain('wNightLights');
    expect(fog).toContain('wNightLights');
  });
});
