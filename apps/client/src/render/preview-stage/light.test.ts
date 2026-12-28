import { DirectionalLight, Scene, ShaderLib } from 'three';
import { describe, expect, it } from 'vitest';
import { FLOOR_SHADOW, PORTRAIT_LIGHT, PortraitLight, sunOnStone } from './light';

describe('light on a character', () => {
  it('is an evening: nothing blue falls on the figure, the front is softer than the key', () => {
    const { key, sun, shade, front, sky, ground } = PORTRAIT_LIGHT;
    for (const color of [key.color, sun.color, shade.color, front.color, sky, ground]) {
      const [red, blue] = [1, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16));
      expect(red, color).toBeGreaterThan(blue!);
    }
    expect(front.light).toBeLessThan(key.light / 2);
  });

  it('throws the shadow of the sun only where the painting has a stone', () => {
    const casting = (scene: Scene) =>
      scene.children.filter((one) => one instanceof DirectionalLight && one.castShadow);
    const [lobby, window] = [new Scene(), new Scene()];
    const stage = new PortraitLight(lobby, { onStone: true });
    const box = new PortraitLight(window, { onStone: false });
    // The key light comes first: `sunOnStone` reads the second shadow map.
    expect(casting(lobby)).toEqual([stage.key, stage.sun]);
    expect(casting(window)).toEqual([box.key]);
    expect(box.floor).toBeNull();
    stage.setFloor(0);
    expect(stage.floor!.visible).toBe(false);
    stage.setFloor(0.5);
    expect(stage.floor!.material.opacity).toBeCloseTo(FLOOR_SHADOW / 2);
  });

  it('finds what it changes in the shader of three', () => {
    const { vertexShader, fragmentShader } = ShaderLib.shadow;
    const made = sunOnStone({ vertexShader, fragmentShader });
    expect(made.fragmentShader).toContain('directionalShadowMap[ 1 ]');
    expect(made.fragmentShader).not.toContain('getShadowMask() )');
    expect(made.vertexShader).toContain('vFloor = position.xz');
    expect(() => sunOnStone({ vertexShader, fragmentShader: 'void main() {}' })).toThrow();
  });
});
