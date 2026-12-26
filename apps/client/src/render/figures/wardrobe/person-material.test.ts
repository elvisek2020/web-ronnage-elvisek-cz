import type { Color } from 'three';
import { BackSide, DoubleSide, ShaderChunk, ShaderLib, Texture } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createPersonMaterial, personShader } from './person-material';

const { vertexShader, fragmentShader } = ShaderLib.lambert;
const SOURCE = { vertexShader, fragmentShader };

/** Uniforms and sources the material hands to three. */
function compiled(person: ReturnType<typeof createPersonMaterial>) {
  const shader = { ...SOURCE, uniforms: {} as Record<string, { value: unknown }> };
  person.material.onBeforeCompile(shader as never, vi.fn() as never);
  return shader;
}

describe('personShader', () => {
  const shader = personShader(SOURCE);

  it('samples both pictures for every pixel and takes one by the tone', () => {
    expect(shader.fragmentShader).toContain('vec4 clothColor = texture2D(map, vMapUv);');
    expect(shader.fragmentShader).toContain('vec4 headColor = texture2D(uHeadMap, vMapUv);');
    expect(shader.fragmentShader).toContain('mix(clothColor, headColor, step(1.5, vTone))');
    // The chunk it stands for would sample the clothes a second time.
    expect(shader.fragmentShader).not.toContain('#include <map_fragment>');
    expect(ShaderChunk.map_fragment).toContain('diffuseColor *= sampledDiffuseColor;');
  });

  it('keeps faces, eyes and hair free of the surface of armour', () => {
    // Their pictures have alpha 1, which means polished metal on clothes.
    expect(shader.fragmentShader).toContain(
      'float armourSign = (sampledDiffuseColor.a - 0.60) * 2.5 * (1.0 - step(1.5, vTone));',
    );
  });

  it('reads the surface from the picture, never from the opacity of the figure', () => {
    const rest = shader.fragmentShader.replace('diffuseColor.a = opacity;', '');
    expect(shader.fragmentShader).toContain('diffuseColor.a = opacity;');
    expect(rest).not.toMatch(/\bdiffuseColor\.a/);
  });

  it('dyes only the marked cloth, before the painted colour, without the lift of dark cloth', () => {
    const { fragmentShader: text } = shader;
    expect(text).toContain('#define vOutfitTintMask (1.0 - step(0.5, abs(vTone - 1.0)))');
    expect(text).not.toContain('outfitToe');
    const order = [
      'vec4 sampledDiffuseColor',
      'float armourSign',
      'vec3 outfitCloth',
      'diffuseColor.rgb *= vPaint',
      'armourGloss * aTint',
      'vec3 fillLight',
    ];
    const places = order.map((part) => text.indexOf(part));
    expect(places.every((place) => place > 0)).toBe(true);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
  });

  it('lights the glowing lines by a factor of the figure (R2.4)', () => {
    expect(shader.fragmentShader).toContain('uniform float uGlow;');
    expect(shader.fragmentShader).toContain('armourGlow * diffuseColor.rgb * 2.4 * uGlow;');
    const person = createPersonMaterial(new Texture(), null);
    const { uniforms } = compiled(person);
    expect(uniforms.uGlow!.value).toBe(1);
    person.setGlow(1.6);
    expect(uniforms.uGlow!.value).toBe(1.6);
  });

  it('draws clothes from outside only, although heads need both sides', () => {
    expect(shader.fragmentShader).toContain('if (vTone < 1.5 && !gl_FrontFacing) discard;');
  });

  it('throws when three.js moved a chunk it hooks', () => {
    const without = (chunk: string) => ({
      vertexShader: vertexShader.replaceAll(`#include <${chunk}>`, ''),
      fragmentShader: fragmentShader.replaceAll(`#include <${chunk}>`, ''),
    });
    for (const chunk of [
      'common',
      'begin_vertex',
      'map_fragment',
      'color_fragment',
      'lights_fragment_end',
    ]) {
      expect(() => personShader(without(chunk)), chunk).toThrow(chunk);
    }
  });
});

describe('createPersonMaterial', () => {
  it('has one program for everybody and uniforms of its own', () => {
    const [atlas, heads] = [new Texture(), new Texture()];
    const a = createPersonMaterial(atlas, heads);
    const b = createPersonMaterial(atlas, heads);
    expect(a.material.customProgramCacheKey()).toBe(b.material.customProgramCacheKey());
    expect(a.material.side).toBe(DoubleSide);
    // The shadow of the approved clothes; three would draw both sides into it.
    expect(a.material.shadowSide).toBe(BackSide);
    // Fading in: in a pass of their own back faces would pass for front faces and escape the discard above.
    expect(a.material.forceSinglePass).toBe(true);
    a.setColors(['#ff0000', '#00ff00'], '#0000ff', 0.8);
    const [first, second] = [compiled(a), compiled(b)];
    expect(first.uniforms.uHeadMap!.value).toBe(heads);
    const table = first.uniforms.uTones!.value as Color[];
    // Clothes keep their colours; the head starts at the third place.
    expect(table.slice(0, 5).map((color) => color.getHexString())).toEqual([
      'ffffff',
      'ffffff',
      'ff0000',
      '00ff00',
      'ffffff',
    ]);
    expect(first.uniforms.uOutfitTintStrength!.value).toBe(0.8);
    expect((second.uniforms.uTones!.value as Color[])[2]!.getHexString()).toBe('ffffff');
    // Later changes reach the compiled program: same objects.
    a.setColors(['#0000ff'], '#ffffff', 0.8);
    expect(table[2]!.getHexString()).toBe('0000ff');
    expect(first.uniforms.uOutfitTintStrength!.value).toBe(0);
  });
});
