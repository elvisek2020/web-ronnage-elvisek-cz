/**
 * M6.5: the material of a person drawn as one mesh (`dress.ts`): the atlas of the clothes and the atlas of the heads in
 * one Lambert shader. The tone of a vertex says which of them it samples and which colour it takes. Dye, light of
 * the shaded side and the surface of metal are the patches used elsewhere, in the approved order: dye, shade fill,
 * armour.
 *
 * Heads are open shells drawn from both sides, clothes only from outside, so back faces of cloth are thrown away here.
 */
import { BackSide, Color, DoubleSide, MeshLambertMaterial, type Texture, Vector2 } from 'three';
import { outfitTintShader, setOutfitTint, type OutfitTintUniforms } from '../outfit-tint';
import { shadeFillShader } from '../shade-fill';
import { stillShadows } from '../../soft-shadows';
import { armourShader } from './armour-material';
import { headSurfaceShader, lightOnSkin } from './head-surface';
import { DRESS_ATTRIBUTE, FADE_STEPS, MAX_TONES, TONE_DYED, TONE_HEAD } from './dress';

interface PersonUniforms extends OutfitTintUniforms {
  readonly uHeadMap: { value: Texture | null };
  readonly uHeadRelief: { value: Texture | null };
  /** What each tone is made of (`head-surface.ts`). */
  readonly uKinds: { value: number[] };
  /** Linear colour per tone. */
  readonly uTones: { value: Color[] };
  /** What hair becomes where it ends on the skin, linear. */
  readonly uSkin: { value: Color };
  /** Light on the skin alone, from ahead and from behind (`lightOnSkin`); only where there is no fog, in portraits. */
  readonly uSkinLight: { value: Vector2 };
  /** R2.4: how bright the lines of the clothes shine, 1 = as painted (`breath.ts`). */
  readonly uGlow: { value: number };
}

const VERTEX_HEADER = '#include <common>';
const VERTEX_BODY = '#include <begin_vertex>';
const MAP = '#include <map_fragment>';
const VERTEX_COLOR = '#include <color_fragment>';

/** Mean light of the pictures of the skin (206 of 255, `mean` in tools/asset-pipeline/recipes/assets.yaml), linear. */
const SKIN_MEAN = 0.617;

/** GLSL: 1 on a vertex of the head, 1 on dyed cloth. */
const HEAD = `step(${(TONE_HEAD - 0.5).toFixed(1)}, vTone)`;
const DYED = `(1.0 - step(0.5, abs(vTone - ${TONE_DYED.toFixed(1)})))`;

/** The shader of a dressed person from the Lambert sources. Pure; throws when three moved a chunk. */
export function personShader(source: {
  readonly vertexShader: string;
  readonly fragmentShader: string;
}): { vertexShader: string; fragmentShader: string } {
  const dyed = outfitTintShader(source, DYED, false);
  if (!source.fragmentShader.includes(VERTEX_COLOR)) {
    throw new Error(`person: shader chunk ${VERTEX_COLOR} missing`);
  }
  const vertexShader = dyed.vertexShader
    .replace(
      VERTEX_HEADER,
      `${VERTEX_HEADER}
attribute vec4 ${DRESS_ATTRIBUTE};
uniform vec3 uTones[${MAX_TONES}];
uniform float uKinds[${MAX_TONES}];
varying float vKind;
varying float vFade;
varying vec3 vPaint;
varying float vTone;`,
    )
    .replace(
      VERTEX_BODY,
      `${VERTEX_BODY}
float dressByte = floor(${DRESS_ATTRIBUTE}.w * 255.0 + 0.5);
vFade = floor(dressByte / ${MAX_TONES.toFixed(1)}) / ${FADE_STEPS.toFixed(1)};
vTone = mod(dressByte, ${MAX_TONES.toFixed(1)});
vPaint = mix(${DRESS_ATTRIBUTE}.rgb / 12.92, pow((${DRESS_ATTRIBUTE}.rgb + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), ${DRESS_ATTRIBUTE}.rgb));
vPaint *= uTones[int(vTone)];
vKind = uKinds[int(vTone)];`,
    );
  // The patches look for the chunk of the texture, so it is replaced last.
  const fragmentShader = armourShader(
    headSurfaceShader(shadeFillShader(stillShadows(dyed.fragmentShader)), HEAD),
    `(1.0 - ${HEAD})`,
    'uGlow',
  )
    .replace(
      VERTEX_HEADER,
      `${VERTEX_HEADER}
uniform sampler2D uHeadMap;
uniform sampler2D uHeadRelief;
uniform vec3 uSkin;
uniform vec2 uSkinLight;
varying float vKind;
varying float vFade;
uniform float uGlow;
varying vec3 vPaint;
varying float vTone;`,
    )
    .replace(
      MAP,
      `if (vTone < ${(TONE_HEAD - 0.5).toFixed(1)} && !gl_FrontFacing) discard;
// Both are read for every pixel: inside a branch the mipmap would not be defined.
vec4 clothColor = texture2D(map, vMapUv);
vec4 headColor = texture2D(uHeadMap, vMapUv);
vec4 sampledDiffuseColor = mix(clothColor, headColor, ${HEAD});
diffuseColor *= sampledDiffuseColor;`,
    )
    .replace(
      VERTEX_COLOR,
      `${VERTEX_COLOR}
diffuseColor.rgb *= vPaint;
if (vFade > 0.004) {
  // The dark between the strands gives way to the skin first.
  float strand = clamp(dot(headColor.rgb, vec3(0.5)) - 0.35, 0.0, 1.0);
  float isSkin = smoothstep(0.12, 0.95, vFade + (0.5 - strand) * 0.5 * (1.0 - abs(2.0 * vFade - 1.0)));
  // What is skin already leaves the place to the real one under it, with its own paint.
  if (isSkin > 0.9) discard;
  diffuseColor.rgb = mix(diffuseColor.rgb, uSkin, isSkin);
}`,
    );
  return { vertexShader, fragmentShader };
}

export interface PersonMaterial {
  readonly material: MeshLambertMaterial;
  /** Colours of the head by tone (`#rrggbb`, from `TONE_HEAD` on) and the dye with its strength. */
  setColors(head: readonly string[], dye: string, strength: number): void;
  /** Colour of the skin (`#rrggbb`). */
  setSkin(color: string): void;
  /** What the tones of the head are made of, from `TONE_HEAD` on. */
  setKinds(kinds: readonly number[]): void;
  /** Brightness of glowing lines, 1 = as painted. */
  setGlow(light: number): void;
}

/** One material per figure (hit flash and fade belong to it); all of them share one program. */
export function createPersonMaterial(
  atlas: Texture,
  heads: Texture | null,
  relief: Texture | null = null,
): PersonMaterial {
  const uniforms: PersonUniforms = {
    uHeadMap: { value: heads },
    uHeadRelief: { value: relief },
    uKinds: { value: new Array<number>(MAX_TONES).fill(0) },
    uTones: { value: Array.from({ length: MAX_TONES }, () => new Color(1, 1, 1)) },
    uSkin: { value: new Color(1, 1, 1) },
    uSkinLight: { value: new Vector2(1, 1) },
    uGlow: { value: 1 },
    uOutfitTint: { value: new Color(1, 1, 1) },
    uOutfitTintStrength: { value: 0 },
  };
  const material = new MeshLambertMaterial({ name: 'person', map: atlas, side: DoubleSide });
  // The shadow of clothes, which are drawn from one side: three would take both for a two-sided material.
  material.shadowSide = BackSide;
  // While a figure fades in, three would draw it twice, back faces first with the winding turned round: they then
  // count as front faces, and the inside of the clothes would show through the back.
  material.forceSinglePass = true;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader, personShader(shader));
    Object.assign(shader.uniforms, uniforms);
  };
  material.customProgramCacheKey = () => 'person';
  return {
    material,
    setColors(head, dye, strength) {
      head.forEach((color, i) => uniforms.uTones.value[TONE_HEAD + i]?.set(color));
      setOutfitTint(uniforms, dye, strength);
    },
    setSkin(color) {
      uniforms.uSkin.value.set(color).multiplyScalar(SKIN_MEAN);
      const { ahead, behind } = lightOnSkin(color);
      uniforms.uSkinLight.value.set(ahead, behind);
    },
    setKinds(kinds) {
      kinds.forEach((kind, i) => (uniforms.uKinds.value[TONE_HEAD + i] = kind));
    },
    setGlow(light) {
      uniforms.uGlow.value = light;
    },
  };
}
