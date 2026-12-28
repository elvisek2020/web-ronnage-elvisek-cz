import { ShaderLib } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { emberShader } from './ember-body';
import { setEmber } from './ember-state';
import { forgetSkins, setSkin } from './skin-state';
import { StoneStag, stoneShader } from './stone-stag';

afterEach(forgetSkins);

describe('the stag of stone (PV1)', () => {
  it('its stone fits the shader of three, and says when a chunk has moved', () => {
    const { fragmentShader, vertexShader } = ShaderLib.lambert;
    const made = stoneShader(emberShader({ fragmentShader, vertexShader }).fragmentShader);
    expect(made).toContain('stoneMoss');
    // Its own light: he is seen at night, too.
    expect(made).toContain('* uStoneOwn');
    expect(made.indexOf('uniform float uStoneEdge')).toBeLessThan(
      made.indexOf('stoneRim * uStoneEdge'),
    );
    expect(made.indexOf('emberNoise( vec3 p )')).toBeLessThan(made.indexOf('stoneBig'));
    expect(() => stoneShader('')).toThrow('chunk');
  });

  it('kneels while it is brought down, and beaten it stands there until it is gone', () => {
    const options = { registry: {} as never, catalog: null, models: false, id: 7 };
    const stag = new StoneStag('stag', '#8b9091', options);
    const [body] = stag.root.children;
    const step = (nowMs: number, dtS = 0.5) => stag.update(dtS, nowMs, 0, false, 2.2, true);
    stag.setDead(false, 0);
    step(100);
    expect(body!.rotation.x).toBe(0);
    setSkin(7, { openUntilMs: 9_000 });
    setEmber(7, { kneelsUntilMs: 3_000 });
    step(1_000);
    expect(body!.rotation.x).toBeGreaterThan(0.2);
    for (const ms of [3_500, 4_000, 4_500]) step(ms, 1);
    expect(body!.rotation.x).toBeCloseTo(0);
    stag.setDead(true, 5_000);
    step(8_000);
    expect(stag.out).toBe(false);
    step(9_000);
    expect(stag.out).toBe(true);
  });
});
