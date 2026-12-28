/**
 * How a head answers the light: skin, hair and eyes on the Lambert material of a dressed person (`person-material.ts`).
 *
 * - The relief of the head page (`HeadPage.relief`) turns the normal: lids, lips, locks of hair. Without tangents, from
 *   the derivatives of the UVs, as three does it.
 * - Skin lets a little red light round the edge of the shade and has a wide, faint shine. Nothing glossy: plastic is what
 *   this is against.
 * - Hair has a wide, dull sheen in its own colour (a brighter one makes metal of grey, white and black hair) and glows at the edge when a light stands behind it.
 * - Eyes have one small wet glint; the lid shades the ball from above (painted on the vertices, `eyes.ts`).
 *
 * What somebody close by sees and nobody sees in the world (light under the skin, weave of the cloth) is left out where
 * there is fog, which is the world: there the shader pays one more texture read.
 */
import { Color } from 'three';

/** What a tone of the head is made of (`uKinds`). */
export const KIND_PLAIN = 0;
export const KIND_SKIN = 1;
export const KIND_HAIR = 2;
export const KIND_EYES = 3;

export function kindOfRole(role: string): number {
  return role === 'skin'
    ? KIND_SKIN
    : role === 'hair'
      ? KIND_HAIR
      : role === 'eyes'
        ? KIND_EYES
        : KIND_PLAIN;
}

/**
 * Like a photographer: dark skin gets more light from ahead, so the face keeps its form, and less of the sun behind it, which makes
 * brass of one side of the nose; the palest one a little less light, or it turns to chalk. Only the skin: hair and clothes keep the
 * colour the player chose. Factors for the light of a portrait. Pure.
 */
export function lightOnSkin(color: string): { readonly ahead: number; readonly behind: number } {
  const { r, g, b } = new Color(color);
  const bright = 0.21 * r + 0.72 * g + 0.07 * b;
  const dark = Math.min(Math.max(1 - bright / 0.32, 0), 1);
  const pale = Math.min(Math.max((bright - 0.6) / 0.17, 0), 1);
  return { ahead: 1 - 0.1 * pale + 0.75 * dark, behind: 1 - 0.5 * dark };
}

const NORMAL = '#include <normal_fragment_maps>';
const LIGHTS = '#include <lights_fragment_end>';

/** So much of its saturation the hair keeps in the warm light of a portrait. */
const HAIR_KEEPS = 0.76;

/** Height of the weave read from the paint of the clothes (m per unit of brightness). */
const WEAVE_M = 0.006;

/** Adds the surface to a Lambert fragment shader; `head` = GLSL that is 1 on the head. Pure; throws when three moved a chunk. */
export function headSurfaceShader(fragmentShader: string, head: string): string {
  for (const chunk of [NORMAL, LIGHTS]) {
    if (!fragmentShader.includes(chunk)) throw new Error(`head: shader chunk ${chunk} missing`);
  }
  return fragmentShader
    .replace(
      NORMAL,
      `${NORMAL}
{
  vec3 hq0 = dFdx(-vViewPosition);
  vec3 hq1 = dFdy(-vViewPosition);
  vec2 hs0 = dFdx(vMapUv);
  vec2 hs1 = dFdy(vMapUv);
  vec3 hN = normal;
  vec3 hq1perp = cross(hq1, hN);
  vec3 hq0perp = cross(hN, hq0);
  vec3 hT = hq1perp * hs0.x + hq0perp * hs1.x;
  vec3 hB = hq1perp * hs0.y + hq0perp * hs1.y;
  float hDet = max(dot(hT, hT), dot(hB, hB));
  float hScale = hDet == 0.0 ? 0.0 : inversesqrt(hDet);
  vec3 hBump = mix(texture2D(uHeadRelief, vMapUv).xyz * 2.0 - 1.0, vec3(0.0, 0.0, 1.0), smoothstep(0.2, 0.8, vFade));
  vec3 hTurned = normalize(hT * hScale * hBump.x - hB * hScale * hBump.y + hN * max(hBump.z, 0.2));
  #ifndef USE_FOG
    // Quilting, seams and thread stand out of the cloth: brighter paint lies higher.
    vec3 hLuma = vec3(0.2126, 0.7152, 0.0722);
    float hH = sqrt(dot(clothColor.rgb, hLuma));
    vec2 hSlope = vec2(sqrt(dot(texture2D(map, vMapUv + hs0).rgb, hLuma)) - hH, sqrt(dot(texture2D(map, vMapUv + hs1).rgb, hLuma)) - hH) * ${WEAVE_M.toFixed(4)};
    float hFaceDet = dot(hq0, hq1perp);
    vec3 hGrad = sign(hFaceDet) * (hSlope.x * hq1perp + hSlope.y * hq0perp);
    vec3 hWoven = normalize(max(abs(hFaceDet), 1e-9) * hN - hGrad);
    hN = normalize(mix(hN, hWoven, 0.85));
  #endif
  normal = mix(hN, hTurned, ${head});
}`,
    )
    .replace(
      LIGHTS,
      `${LIGHTS}
#if NUM_DIR_LIGHTS > 0
if (vKind > 0.5) {
  vec3 hV = normalize(vViewPosition);
  float hEdge = 1.0 - clamp(dot(normal, hV), 0.0, 1.0);
  vec3 hSoft = vec3(0.0);
  vec3 hFull = vec3(0.0);
  vec3 hWide = vec3(0.0);
  vec3 hTight = vec3(0.0);
  vec3 hBehind = vec3(0.0);
  vec3 hAstern = vec3(0.0);
  // Hair that has become skin answers the light like skin.
  float hSkin = vKind < 1.5 ? 1.0 : vKind < 2.5 ? smoothstep(0.3, 0.8, vFade) : 0.0;
  for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
    vec3 hL = directionalLights[i].direction;
    vec3 hC = directionalLights[i].color;
    float hNL = dot(normal, hL);
    float hNH = clamp(dot(normal, normalize(hL + hV)), 0.0, 1.0);
    float hOn = smoothstep(-0.05, 0.3, hNL);
    hFull += hC * max(hNL, 0.0);
    hAstern += hC * max(hNL, 0.0) * step(dot(hL, hV), 0.0);
    hSoft += hC * (max((hNL + 0.4) / 1.4, 0.0) - max(hNL, 0.0));
    hWide += hC * hOn * pow(hNH, 9.0);
    hTight += hC * hOn * pow(hNH, vKind > 2.5 ? 260.0 : 34.0);
    hBehind += hC * clamp(dot(hL, -hV) + 0.35, 0.0, 1.0);
  }
  // The share of the light that arrived: a shadow takes the shine along.
  float hGot = clamp(dot(reflectedLight.directDiffuse, vec3(1.0)) / max(dot(diffuseColor.rgb * RECIPROCAL_PI * hFull, vec3(1.0)), 1e-4), 0.0, 1.0);
  if (vKind > 2.5) {
    reflectedLight.directDiffuse += hTight * 0.8;
  } else if (hSkin > 0.5) {
  #ifndef USE_FOG
    // Like a photographer: more light on a dark skin and none of it from behind, or one side of the nose turns to brass.
    float hBack = dot(hAstern, vec3(1.0)) / max(dot(hFull, vec3(1.0)), 1e-4);
    reflectedLight.directDiffuse *= mix(uSkinLight.x, uSkinLight.y, hBack);
    reflectedLight.indirectDiffuse *= uSkinLight.x;
    // In the shade of the nose and the ears little of it is left.
    float hOpen = 0.3 + 0.7 * hGot;
    reflectedLight.directDiffuse += diffuseColor.rgb * RECIPROCAL_PI * hSoft * hOpen * vec3(0.5, 0.24, 0.17);
    reflectedLight.directDiffuse += (hWide * 0.018 + hTight * 0.012) * hGot;
    reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.0, 0.72, 0.55) * hBehind * hOpen * pow(hEdge, 3.0) * 0.2;
  #endif
  } else {
  #ifndef USE_FOG
    // The warm evening would make fire of every brown: the hair keeps the colour the player chose.
    reflectedLight.directDiffuse = mix(vec3(dot(reflectedLight.directDiffuse, vec3(0.2126, 0.7152, 0.0722))), reflectedLight.directDiffuse, ${HAIR_KEEPS.toFixed(2)});
  #endif
    vec3 hOwn = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.333))), 0.2) * 0.9 + vec3(0.034, 0.029, 0.024);
    reflectedLight.directDiffuse += hOwn * (hWide * 0.08 + hTight * 0.08) * hGot;
  #ifndef USE_FOG
    reflectedLight.directDiffuse += hOwn * hBehind * pow(hEdge, 2.0) * 0.7;
  #endif
  }
}
#endif`,
    );
}
