/**
 * M6.5: gloss, sky reflection and rune glow on the Lambert material of worn pieces, driven by the **alpha of the
 * wardrobe atlas**: 0.6 = matte cloth, 0.6–1 = polished metal, 0.6–0.2 = glow (rune, ember). No environment map
 * and no extra texture: the reflection is made of the hemisphere light of the hour, the highlight of the sun or
 * moon. It sits on top of the outfit colour and of `patchShadeFill` (apply it last).
 *
 * The surface is read from the texture alone, never from `diffuseColor.a`: that one also holds the opacity, and a
 * figure that fades in would glow and stay opaque.
 */
import type { Material } from 'three';

const MAP = '#include <map_fragment>';
const LIGHTS = '#include <lights_fragment_end>';

/** Alpha of a matte surface. */
export const ARMOUR_MATTE = 0.6;

/**
 * Adds the surface of the atlas to a Lambert fragment shader. `where` = GLSL share of it (0 = a matte pixel, for
 * parts whose texture has no surface), `light` = GLSL factor of the glow (R2.4: a whole set breathes). Pure; throws when three
 * moved a chunk.
 */
export function armourShader(fragmentShader: string, where?: string, light?: string): string {
  for (const chunk of [MAP, LIGHTS]) {
    if (!fragmentShader.includes(chunk)) throw new Error(`armour: shader chunk ${chunk} missing`);
  }
  return fragmentShader
    .replace(
      MAP,
      `${MAP}
float armourSign = (sampledDiffuseColor.a - ${ARMOUR_MATTE.toFixed(2)}) * 2.5${where ? ` * ${where}` : ''};
float armourGloss = clamp(armourSign, 0.0, 1.0);
float armourGlow = clamp(-armourSign - 0.06, 0.0, 1.0);
diffuseColor.a = opacity;`,
    )
    .replace(
      LIGHTS,
      `${LIGHTS}
{
  vec3 aV = normalize(vViewPosition);
  vec3 aR = reflect(-aV, normal);
  vec3 aUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  float aY = dot(aR, aUp);
  vec3 aSky = vec3(0.6);
  vec3 aGround = vec3(0.2);
  #if NUM_HEMI_LIGHTS > 0
    aSky = hemisphereLights[0].skyColor;
    aGround = hemisphereLights[0].groundColor;
  #endif
  vec3 aSun = vec3(0.0);
  float aSpec = 0.0;
  #if NUM_DIR_LIGHTS > 0
  for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
    vec3 aL = directionalLights[i].direction;
    float aNL = clamp(dot(normal, aL), 0.0, 1.0);
    float aNH = clamp(dot(normal, normalize(aL + aV)), 0.0, 1.0);
    // A tight glint on a broad sheen: worn steel, not chrome.
    aSun += directionalLights[i].color * smoothstep(0.0, 0.15, aNL) * (0.55 * pow(aNH, 70.0) + 0.16 * pow(aNH, 14.0));
    aSpec += dot(directionalLights[i].color, vec3(0.2126, 0.7152, 0.0722));
  }
  #endif
  // Shadowed metal keeps its sky, loses its glint: the share of sun light that arrived.
  float aLit = clamp(dot(reflectedLight.directDiffuse, vec3(0.333)) / max(dot(diffuseColor.rgb, vec3(0.333)) * RECIPROCAL_PI * aSpec, 1e-4) * 3.0, 0.0, 1.0);
  float aBand = exp(-pow((aY - 0.12) * 3.4, 2.0));
  vec3 aEnv = mix(aGround * 0.55, aSky, smoothstep(-0.25, 0.45, aY)) + aSky * 0.7 * aBand;
  float aFres = pow(1.0 - clamp(dot(normal, aV), 0.0, 1.0), 4.0);
  vec3 aTint = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.333)) + 0.12), 0.25 + 0.4 * aFres);
  reflectedLight.directDiffuse *= 1.0 - 0.42 * armourGloss;
  reflectedLight.indirectDiffuse *= 1.0 - 0.25 * armourGloss;
  reflectedLight.indirectDiffuse += armourGloss * aTint * (aEnv * 0.62 * (0.75 + aFres) + aSun * aLit * 1.15);
  reflectedLight.indirectDiffuse += armourGlow * diffuseColor.rgb * 2.4${light ? ` * ${light}` : ''};
}`,
    );
}

/** Patches the material of worn pieces once, on top of the patches it already has. */
export function patchArmour(material: Material): void {
  if (material.userData.armour === true) return;
  material.userData.armour = true;
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.fragmentShader = armourShader(shader.fragmentShader);
  };
  material.customProgramCacheKey = () => `${key}|armour`;
  material.needsUpdate = true;
}
