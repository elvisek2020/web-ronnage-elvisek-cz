/**
 * M6.2 settlement night lights (docs/milestones/M6.2.md §10.6, §11.6): window and lantern models
 * glow warm at night. A clone of the model's material adds `colour × night level` to its emissive
 * light; the level is the atmosphere's `uNightLights`, mirrored into `PROP_GLOW_UNIFORMS` by the
 * world scene every frame (`syncPropAtmosphere`). Clones are cached per source material.
 */
import { Color, type Material } from 'three';
import { PROP_GLOW_UNIFORMS } from '../props';

const cache = new WeakMap<Material, Material>();

/** Warm window light (linear). Round 4: deeper orange (was 1, 0.45, 0.12). */
export const WINDOW_GLOW = new Color(1, 0.42, 0.1);
/**
 * Round 4: the glass of the window model (one wood material for frame and panes): local box of the
 * recessed panes (|x| < x, y > yMin, |z| < z, quantised model space −1…1). Only this part glows and
 * its albedo darkens, so the frame stays wood instead of a cream sticker.
 */
export interface GlowMask {
  readonly x: number;
  readonly yMin: number;
  readonly yMax: number;
  readonly z: number;
  /** Albedo factor of the masked glass. */
  readonly glassAlbedo: number;
  /** Albedo factor of the rest (the pale trim frame reads as a sticker otherwise). */
  readonly frameAlbedo: number;
}
export const WINDOW_GLASS_MASK: GlowMask = {
  x: 0.68,
  yMin: -0.88,
  yMax: 0.95,
  z: 0.22,
  glassAlbedo: 0.22,
  frameAlbedo: 0.62,
};
/** Lantern flame light (linear). */
export const LANTERN_GLOW = new Color(1, 0.55, 0.2);

/** A night-glowing clone of `source` (shared per source; dispose with the look that owns it). */
export function nightGlowMaterial<T extends Material>(
  source: T,
  color: Color,
  strength: number,
  mask: GlowMask | null = null,
): T {
  const cached = cache.get(source);
  if (cached) return cached as T;
  const material = source.clone();
  material.name = `${source.name}:night`;
  const glow = { value: color.clone().multiplyScalar(strength) };
  const previous = source.onBeforeCompile.bind(source);
  const m = mask;
  const f = (v: number) => v.toFixed(3);
  material.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer);
    shader.uniforms.propNightLights = PROP_GLOW_UNIFORMS.propNightLights;
    shader.uniforms.nightGlowColor = glow;
    if (m) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGlowLocal;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlowLocal = position;');
    }
    const maskCode = m
      ? `float glowMask = step(abs(vGlowLocal.x), ${f(m.x)}) * step(${f(m.yMin)}, vGlowLocal.y) * step(vGlowLocal.y, ${f(m.yMax)}) * step(abs(vGlowLocal.z), ${f(m.z)});\n`
      : 'float glowMask = 1.0;\n';
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nuniform float propNightLights;\nuniform vec3 nightGlowColor;${m ? '\nvarying vec3 vGlowLocal;' : ''}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>\n${maskCode}${m ? `diffuseColor.rgb *= mix(${f(m.frameAlbedo)}, ${f(m.glassAlbedo)}, glowMask);` : ''}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += nightGlowColor * propNightLights * glowMask;',
      );
  };
  const baseKey = source.customProgramCacheKey.bind(source);
  material.customProgramCacheKey = () => `${baseKey()}|night-glow${m ? ':mask' : ''}`;
  cache.set(source, material);
  return material;
}
