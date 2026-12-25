/**
 * Outfit colour v2 (M4.3.1 §6.3, ADR 0017 §8): instead of multiplying the outfit colour into the
 * whole (dark, saturated) cloth texture, which barely changes it, the cloth is re-coloured: its
 * luminance keeps the texture detail (folds, stitches) and the outfit colour gives the hue,
 *
 *   diffuse = mix(texel, min(pow(luminance(texel), GAMMA) * GAIN * tint, 1), mask * strength)
 *
 * `mask` is the outfit mesh's `_tint_mask` vertex attribute (asset pipeline `_TINT_MASK`, 1 =
 * cloth, 0 = skin, leather, metal; GLTFLoader lower-cases custom attribute names). Meshes without
 * the attribute count as cloth everywhere. `strength` = `rules.outfit_tint_strength`; the
 * `natural` colour (#ffffff) means "the original texture" and turns the tint off.
 *
 * M6.5: dyed cloth of worn pieces uses the same formula, but without the lift below (`toe: false`): the undyed
 * part keeps exactly its painted colours.
 *
 * M4.14: near-black cloth (the warden's trousers, linear luminance under ~0.01) lost every fold to
 * the tone mapping whatever the light, so its darkest tones get a small lift (`OUTFIT_TOE`), with
 * any outfit colour, `natural` included.
 *
 * The shader patch is an `onBeforeCompile` on the outfit's Lambert material: one program variant
 * with and one without the mask attribute (`customProgramCacheKey`), per-material uniforms. The
 * string transform is pure and unit-tested (Vitest has no WebGL).
 */
import { Color, type Material } from 'three';

/** Name of the cloth mask vertex attribute after GLTFLoader (`_TINT_MASK` lower-cased). */
export const OUTFIT_TINT_ATTRIBUTE = '_tint_mask';
/**
 * Tone curve of the re-coloured cloth, `pow(luminance, GAMMA) * GAIN`: the outfit textures are
 * dark (linear luminance ~0.03–0.3), so the curve lifts the shadows and brings mid-tone cloth back
 * to about the tint colour's own brightness while folds and seams stay visible.
 */
export const OUTFIT_TINT_GAMMA = 0.6;
export const OUTFIT_TINT_GAIN = 1.7;

/**
 * M4.14: lift of near-black cloth: added base (linear), gain of the texel's own detail, and the
 * luminance at which the lift is gone.
 */
export const OUTFIT_TOE = { base: 0.012, gain: 2.2, end: 0.06 } as const;

/** Uniforms of one patched outfit material (shared with the compiled program). */
export interface OutfitTintUniforms {
  readonly uOutfitTint: { value: Color };
  readonly uOutfitTintStrength: { value: number };
}

/** The patch state kept on `material.userData.outfitTint`. */
interface OutfitTintState {
  readonly uniforms: OutfitTintUniforms;
  readonly masked: boolean;
  readonly toe: boolean;
}

const WHITE = /^#?f{6}$/i;

/** Effective strength for an outfit colour: 0 for `natural` (#ffffff) and bad input. Pure. */
export function outfitTintStrength(tint: string, strength: number): number {
  if (WHITE.test(tint) || !Number.isFinite(strength)) return 0;
  return Math.min(Math.max(strength, 0), 1);
}

const VERTEX_HEADER = '#include <common>';
const VERTEX_BODY = '#include <begin_vertex>';
const FRAGMENT_HEADER = '#include <common>';
const FRAGMENT_MAP = '#include <map_fragment>';

const TOE = `
  float outfitToe = 1.0 - smoothstep(0.0, ${OUTFIT_TOE.end.toFixed(3)}, dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)));
  diffuseColor.rgb += outfitToe * (vec3(${OUTFIT_TOE.base.toFixed(3)}) + diffuseColor.rgb * ${OUTFIT_TOE.gain.toFixed(3)});`;

/**
 * Injects the cloth re-colouring into Lambert (or any built-in material with `map_fragment`)
 * shader sources. `masked`: read the `_tint_mask` attribute, a text = GLSL of the fragment shader that gives the
 * mask, else it is 1; `toe`: lift near-black cloth. Pure; throws when a chunk it hooks is missing (a three.js upgrade changed the shader).
 */
export function outfitTintShader(
  source: { readonly vertexShader: string; readonly fragmentShader: string },
  masked: boolean | string,
  toe = true,
): { vertexShader: string; fragmentShader: string } {
  for (const [shader, chunk] of [
    [source.vertexShader, VERTEX_HEADER],
    [source.vertexShader, VERTEX_BODY],
    [source.fragmentShader, FRAGMENT_HEADER],
    [source.fragmentShader, FRAGMENT_MAP],
  ] as const) {
    if (!shader.includes(chunk)) throw new Error(`outfit tint: shader chunk ${chunk} missing`);
  }
  const vertexShader =
    masked === true
      ? source.vertexShader
          .replace(
            VERTEX_HEADER,
            `${VERTEX_HEADER}\nattribute float ${OUTFIT_TINT_ATTRIBUTE};\nvarying float vOutfitTintMask;`,
          )
          .replace(VERTEX_BODY, `${VERTEX_BODY}\nvOutfitTintMask = ${OUTFIT_TINT_ATTRIBUTE};`)
      : source.vertexShader;
  const maskDeclaration =
    masked === true
      ? 'varying float vOutfitTintMask;'
      : `#define vOutfitTintMask ${masked === false ? '1.0' : masked}`;
  const fragmentShader = source.fragmentShader
    .replace(
      FRAGMENT_HEADER,
      `${FRAGMENT_HEADER}\nuniform vec3 uOutfitTint;\nuniform float uOutfitTintStrength;\n${maskDeclaration}`,
    )
    .replace(
      FRAGMENT_MAP,
      `${FRAGMENT_MAP}
{
  float outfitMix = clamp(vOutfitTintMask, 0.0, 1.0) * uOutfitTintStrength;
  float outfitLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  float outfitShade = pow(max(outfitLuma, 0.0), ${OUTFIT_TINT_GAMMA.toFixed(3)}) * ${OUTFIT_TINT_GAIN.toFixed(3)};
  vec3 outfitCloth = min(uOutfitTint * outfitShade, vec3(1.0));
  diffuseColor.rgb = mix(diffuseColor.rgb, outfitCloth, outfitMix);${toe ? TOE : ''}
}`,
    );
  return { vertexShader, fragmentShader };
}

/** The tint uniforms of a patched material, or null. */
export function outfitTintOf(material: Material): OutfitTintUniforms | null {
  const state = material.userData.outfitTint as OutfitTintState | undefined;
  return state?.uniforms ?? null;
}

/**
 * Patches an outfit material once (idempotent): `masked` = its mesh has the `_tint_mask`
 * attribute. Returns the uniforms to drive with `setOutfitTint`.
 */
export function patchOutfitTint(
  material: Material,
  masked: boolean,
  toe = true,
): OutfitTintUniforms {
  const existing = material.userData.outfitTint as OutfitTintState | undefined;
  if (existing?.masked === masked && existing.toe === toe) return existing.uniforms;
  const uniforms: OutfitTintUniforms = {
    uOutfitTint: { value: new Color(1, 1, 1) },
    uOutfitTintStrength: { value: 0 },
  };
  const state: OutfitTintState = { uniforms, masked, toe };
  material.userData.outfitTint = state;
  material.onBeforeCompile = (shader) => {
    const patched = outfitTintShader(shader, masked, toe);
    shader.vertexShader = patched.vertexShader;
    shader.fragmentShader = patched.fragmentShader;
    shader.uniforms.uOutfitTint = uniforms.uOutfitTint;
    shader.uniforms.uOutfitTintStrength = uniforms.uOutfitTintStrength;
  };
  material.customProgramCacheKey = () =>
    `outfit-tint${masked ? '-mask' : ''}${toe ? '' : '-no-toe'}`;
  material.needsUpdate = true;
  return uniforms;
}

/** Sets the outfit colour (`#rrggbb`) and strength of a patched material's uniforms. */
export function setOutfitTint(uniforms: OutfitTintUniforms, tint: string, strength: number): void {
  uniforms.uOutfitTint.value.set(WHITE.test(tint) ? '#ffffff' : tint);
  uniforms.uOutfitTintStrength.value = outfitTintStrength(tint, strength);
}
