/**
 * M6.5: the material of a person drawn as one mesh (`dress.ts`): the atlas of the clothes and the atlas of the heads in
 * one Lambert shader. The tone of a vertex says which of them it samples and which colour it takes. Dye, light of
 * the shaded side and the surface of metal are the patches used elsewhere, in the approved order: dye, shade fill,
 * armour.
 *
 * Heads are open shells drawn from both sides, clothes only from outside, so back faces of cloth are thrown away here.
 */
import { BackSide, Color, DoubleSide, MeshLambertMaterial, type Texture } from 'three';
import { outfitTintShader, setOutfitTint, type OutfitTintUniforms } from '../outfit-tint';
import { shadeFillShader } from '../shade-fill';
import { armourShader } from './armour-material';
import { DRESS_ATTRIBUTE, MAX_TONES, TONE_DYED, TONE_HEAD } from './dress';

interface PersonUniforms extends OutfitTintUniforms {
  readonly uHeadMap: { value: Texture | null };
  /** Linear colour per tone. */
  readonly uTones: { value: Color[] };
  /** R2.4: how bright the lines of the clothes shine, 1 = as painted (`breath.ts`). */
  readonly uGlow: { value: number };
}

const VERTEX_HEADER = '#include <common>';
const VERTEX_BODY = '#include <begin_vertex>';
const MAP = '#include <map_fragment>';
const VERTEX_COLOR = '#include <color_fragment>';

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
varying vec3 vPaint;
varying float vTone;`,
    )
    .replace(
      VERTEX_BODY,
      `${VERTEX_BODY}
vTone = floor(${DRESS_ATTRIBUTE}.w * 255.0 + 0.5);
vPaint = mix(${DRESS_ATTRIBUTE}.rgb / 12.92, pow((${DRESS_ATTRIBUTE}.rgb + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), ${DRESS_ATTRIBUTE}.rgb));
vPaint *= uTones[int(vTone)];`,
    );
  // The patches look for the chunk of the texture, so it is replaced last.
  const fragmentShader = armourShader(
    shadeFillShader(dyed.fragmentShader),
    `(1.0 - ${HEAD})`,
    'uGlow',
  )
    .replace(
      VERTEX_HEADER,
      `${VERTEX_HEADER}
uniform sampler2D uHeadMap;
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
    .replace(VERTEX_COLOR, `${VERTEX_COLOR}\ndiffuseColor.rgb *= vPaint;`);
  return { vertexShader, fragmentShader };
}

export interface PersonMaterial {
  readonly material: MeshLambertMaterial;
  /** Colours of the head by tone (`#rrggbb`, from `TONE_HEAD` on) and the dye with its strength. */
  setColors(head: readonly string[], dye: string, strength: number): void;
  /** Brightness of glowing lines, 1 = as painted. */
  setGlow(light: number): void;
}

/** One material per figure (hit flash and fade belong to it); all of them share one program. */
export function createPersonMaterial(atlas: Texture, heads: Texture | null): PersonMaterial {
  const uniforms: PersonUniforms = {
    uHeadMap: { value: heads },
    uTones: { value: Array.from({ length: MAX_TONES }, () => new Color(1, 1, 1)) },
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
    setGlow(light) {
      uniforms.uGlow.value = light;
    },
  };
}
