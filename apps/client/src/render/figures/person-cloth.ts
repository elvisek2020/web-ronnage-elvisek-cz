/**
 * M6: cloth of the people of the world. The players' outfit colour is one uniform per figure
 * (`outfit-tint.ts`); a merged person carries its colours in the vertices, so shirt and trousers may
 * differ in one draw call. Where the mask attribute is 1 the vertex colour re-colours the cloth with
 * the same tone curve (the texture gives folds and seams), elsewhere it multiplies the texture as
 * usual (skin, hair, leather, garments).
 */
import type { Material } from 'three';
import {
  OUTFIT_TINT_ATTRIBUTE,
  OUTFIT_TINT_GAIN,
  OUTFIT_TINT_GAMMA,
  OUTFIT_TOE,
} from './outfit-tint';

const COMMON = '#include <common>';
const BEGIN = '#include <begin_vertex>';
const COLOR = '#include <color_fragment>';

/** Injects the cloth colours into Lambert sources with vertex colours. Pure; throws on a moved chunk. */
export function personClothShader(
  source: { readonly vertexShader: string; readonly fragmentShader: string },
  strength: number,
): { vertexShader: string; fragmentShader: string } {
  for (const [shader, chunk] of [
    [source.vertexShader, COMMON],
    [source.vertexShader, BEGIN],
    [source.fragmentShader, COMMON],
    [source.fragmentShader, COLOR],
  ] as const) {
    if (!shader.includes(chunk)) throw new Error(`person cloth: shader chunk ${chunk} missing`);
  }
  const luma = 'vec3(0.2126, 0.7152, 0.0722)';
  return {
    vertexShader: source.vertexShader
      .replace(
        COMMON,
        `${COMMON}\nattribute float ${OUTFIT_TINT_ATTRIBUTE};\nvarying float vCloth;`,
      )
      .replace(BEGIN, `${BEGIN}\nvCloth = ${OUTFIT_TINT_ATTRIBUTE};`),
    fragmentShader: source.fragmentShader
      .replace(COMMON, `${COMMON}\nvarying float vCloth;`)
      .replace(
        COLOR,
        `{
  float clothShade = pow(max(dot(diffuseColor.rgb, ${luma}), 0.0), ${OUTFIT_TINT_GAMMA.toFixed(3)}) * ${OUTFIT_TINT_GAIN.toFixed(3)};
  vec3 cloth = mix(diffuseColor.rgb, min(vColor.rgb * clothShade, vec3(1.0)), ${strength.toFixed(3)});
  diffuseColor.rgb = mix(diffuseColor.rgb * vColor.rgb, cloth, clamp(vCloth, 0.0, 1.0));
  float clothToe = 1.0 - smoothstep(0.0, ${OUTFIT_TOE.end.toFixed(3)}, dot(diffuseColor.rgb, ${luma}));
  diffuseColor.rgb += clothToe * (vec3(${OUTFIT_TOE.base.toFixed(3)}) + diffuseColor.rgb * ${OUTFIT_TOE.gain.toFixed(3)});
}`,
      ),
  };
}

/** Patches a merged material (vertex colours, mask attribute); before `patchShadeFill`. */
export function patchPersonCloth(material: Material, strength: number): void {
  material.onBeforeCompile = (shader) => {
    const patched = personClothShader(shader, strength);
    shader.vertexShader = patched.vertexShader;
    shader.fragmentShader = patched.fragmentShader;
  };
  material.customProgramCacheKey = () => `person-cloth-${strength.toFixed(3)}`;
  material.needsUpdate = true;
}
