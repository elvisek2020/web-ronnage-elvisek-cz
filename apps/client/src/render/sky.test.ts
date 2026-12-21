import type { ShaderMaterial } from 'three';
import { BackSide, Color, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createSkyDome, skyColor, sunGlow } from './sky';
import { fakeEnvironment } from './world/fake-environment';

const { sky, lighting } = fakeEnvironment();

describe('skyColor', () => {
  it('runs from the horizon colour to the zenith colour', () => {
    // Facing away from the sun (no glow).
    expect(skyColor(sky, 0, -1).getHexString()).toBe(new Color(sky.horizon).getHexString());
    expect(skyColor(sky, 1, -1).getHexString()).toBe(new Color(sky.zenith).getHexString());
    const mid = skyColor(sky, 0.3, -1);
    const horizon = new Color(sky.horizon);
    const zenith = new Color(sky.zenith);
    expect(mid.b).toBeLessThanOrEqual(Math.max(horizon.b, zenith.b) + 1e-6);
    expect(mid.r).toBeLessThan(horizon.r);
  });

  it('keeps the horizon (= fog) colour just below the horizon, the ground colour further down', () => {
    expect(skyColor(sky, -0.02, -1).getHexString()).toBe(new Color(sky.horizon).getHexString());
    expect(skyColor(sky, -0.9, -1).getHexString()).toBe(new Color(sky.ground).getHexString());
  });

  it('brightens towards the sun and only above the horizon', () => {
    const away = skyColor(sky, 0.5, 0);
    const toward = skyColor(sky, 0.5, 1);
    expect(toward.r + toward.g + toward.b).toBeGreaterThan(away.r + away.g + away.b);
    expect(skyColor(sky, -0.5, 1).getHexString()).toBe(skyColor(sky, -0.5, -1).getHexString());
  });
});

describe('sunGlow', () => {
  it('falls off with the angle to the sun and grows with the glow size', () => {
    expect(sunGlow(1, 0.2)).toBeGreaterThan(sunGlow(0.99, 0.2));
    expect(sunGlow(0.99, 0.2)).toBeGreaterThan(sunGlow(0.9, 0.2));
    expect(sunGlow(0.95, 0.4)).toBeGreaterThan(sunGlow(0.95, 0.2));
    expect(sunGlow(-1, 0.2)).toBeCloseTo(0);
  });
});

describe('createSkyDome', () => {
  it('is one untone-mapped back-faced sphere drawn first without depth', () => {
    const dome = createSkyDome(sky, lighting);
    const material = dome.mesh.material as ShaderMaterial;
    expect(material.side).toBe(BackSide);
    expect(material.depthWrite).toBe(false);
    expect(material.depthTest).toBe(false);
    expect(material.fog).toBe(false);
    expect(material.toneMapped).toBe(false);
    expect(dome.mesh.renderOrder).toBeLessThan(0);
    expect(dome.mesh.frustumCulled).toBe(false);
    expect(material.fragmentShader).toContain('#include <colorspace_fragment>');
    expect((material.uniforms.uSunDir!.value as Vector3).length()).toBeCloseTo(1);
    dome.dispose();
  });

  it('follows the camera at the set radius', () => {
    const dome = createSkyDome(sky, lighting);
    dome.setRadius(200);
    dome.follow(new Vector3(10, 20, 30));
    const position = new Vector3().setFromMatrixPosition(dome.mesh.matrix);
    expect(position.toArray()).toEqual([10, 20, 30]);
    const scale = new Vector3().setFromMatrixScale(dome.mesh.matrix);
    expect(scale.x).toBeCloseTo(200);
    dome.setRadius(150);
    expect(new Vector3().setFromMatrixPosition(dome.mesh.matrix).toArray()).toEqual([10, 20, 30]);
    expect(new Vector3().setFromMatrixScale(dome.mesh.matrix).y).toBeCloseTo(150);
    dome.dispose();
  });
});
