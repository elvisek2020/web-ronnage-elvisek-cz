import { ShaderLib } from 'three';
import { afterEach, expect, it } from 'vitest';
import { emberShader, emberUniforms } from './ember-body';
import { emberOf, forgetEmbers, setEmber } from './ember-state';

afterEach(forgetEmbers);

it('whoever nobody spoke of stands there and glows; what is said changes only itself', () => {
  expect(emberOf(5)).toEqual({ heat: 0, risesAtMs: null, kneelsUntilMs: 0 });
  setEmber(5, { risesAtMs: 100 });
  setEmber(5, { heat: 0.5 });
  expect(emberOf(5)).toEqual({ heat: 0.5, risesAtMs: 100, kneelsUntilMs: 0 });
  expect(emberOf(6).heat).toBe(0);
  forgetEmbers();
  expect(emberOf(5).heat).toBe(0);
});

it('finds every place it writes into in the Lambert shader of three', () => {
  const { fragmentShader, vertexShader } = ShaderLib.lambert;
  const made = emberShader({ fragmentShader, vertexShader });
  expect(made.vertexShader).toContain('vEmberUp =');
  expect(made.fragmentShader).toContain('discard');
  for (const name of Object.keys(emberUniforms()))
    expect(made.vertexShader + made.fragmentShader, name).toContain(` ${name};`);
  expect(() => emberShader({ fragmentShader: '', vertexShader })).toThrow('chunk');
});
