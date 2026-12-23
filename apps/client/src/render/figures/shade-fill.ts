/**
 * M4.14: weak fill light of the characters in the world. Seen from the side the sun does not reach
 * (the low view does that all the time) a figure was a nearly black cut-out: the sky ambient alone is
 * about a tenth of the sun and dark cloth loses its folds to the tone mapper.
 *
 * Every material of a character gets light in its own colour where the sun is missing, `SHADE_FILL`
 * of the hour's sun or moon, stronger towards the viewer (`dot(normal, view)`), so folds and limbs
 * keep their form. A lit side does not change, a night stays dark, the terrain is not touched.
 *
 * Only in a scene with fog, which is the world: the lobby and the character window share the figures
 * but have their own front lights and no fog.
 */
import type { Material } from 'three';

/** Fill on a surface facing the viewer, share of the directional light (sun or moon). */
export const SHADE_FILL = 0.42;
/** Extra share of the fill on nearly black cloth. */
export const SHADE_FILL_DARK = 1.5;
/** Share of the fill that does not depend on the angle to the viewer. */
export const SHADE_FILL_FLOOR = 0.35;

/** M6: warm light of a person's own at night (a townsperson must not be a black cut-out). */
export const NIGHT_FILL = 0.85;
/** Luminance of the sun or moon between full night fill and none. */
const NIGHT_FROM = 0.8;
const NIGHT_TO = 1.8;

const HOOK = '#include <lights_fragment_end>';

/** Adds the fill to a Lambert fragment shader. Pure; throws when three moved the chunk. */
export function shadeFillShader(fragmentShader: string, night = 0): string {
  if (!fragmentShader.includes(HOOK)) throw new Error(`shade fill: shader chunk ${HOOK} missing`);
  const luma = 'vec3(0.2126, 0.7152, 0.0722)';
  return fragmentShader.replace(
    HOOK,
    `${HOOK}
#if defined( USE_FOG ) && NUM_DIR_LIGHTS > 0
{
  vec3 fillLight = vec3(0.0);
  for (int i = 0; i < NUM_DIR_LIGHTS; i++) fillLight += directionalLights[i].color;
  float fillLuma = dot(fillLight, ${luma});
  // Light the surface already gets, as a share of the full sun (albedo cancelled out).
  float fillAlbedo = max(dot(diffuseColor.rgb, ${luma}), 1e-4);
  // Nearly black cloth (trousers) needs more light than the rest to show any colour.
  float fillDark = 1.0 + ${SHADE_FILL_DARK.toFixed(2)} * (1.0 - smoothstep(0.01, 0.08, fillAlbedo));
  float fillLit = dot(reflectedLight.directDiffuse, ${luma}) / (fillAlbedo * RECIPROCAL_PI * max(fillLuma, 1e-4));
  float fillFacing = ${SHADE_FILL_FLOOR.toFixed(2)} + ${(1 - SHADE_FILL_FLOOR).toFixed(2)} * clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
  // Half the hue of the light: a red evening does not paint the shade.
  vec3 fillHue = mix(vec3(fillLuma), fillLight, 0.5);
  reflectedLight.indirectDiffuse += diffuseColor.rgb * RECIPROCAL_PI * fillHue * ${SHADE_FILL.toFixed(2)} * fillFacing * fillDark * (1.0 - smoothstep(0.0, 0.5, fillLit));${
    night > 0
      ? `
  reflectedLight.indirectDiffuse += diffuseColor.rgb * RECIPROCAL_PI * vec3(1.0, 0.8, 0.56) * ${night.toFixed(2)} * fillFacing * fillDark * (1.0 - smoothstep(${NIGHT_FROM.toFixed(2)}, ${NIGHT_TO.toFixed(2)}, fillLuma));`
      : ''
  }
}
#endif`,
  );
}

/**
 * Patches a character material once, on top of whatever patch it already has (outfit tint). `night` =
 * extra warm fill in the dark (`NIGHT_FILL` for people one can talk to).
 */
export function patchShadeFill(material: Material, night = 0): void {
  if (material.userData.shadeFill === true) return;
  material.userData.shadeFill = true;
  const before = material.onBeforeCompile.bind(material);
  // Read now: three's default key is the source of the current `onBeforeCompile`.
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.fragmentShader = shadeFillShader(shader.fragmentShader, night);
  };
  material.customProgramCacheKey = () =>
    `${key}|shade-fill${night > 0 ? `-${night.toFixed(2)}` : ''}`;
  material.needsUpdate = true;
}
