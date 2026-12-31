/**
 * M4.17: the cracks of the ash cauldron as a small distance texture (`craterCrack` of @ronnage/shared, the lines the
 * map paints as `ember` cells): linear filtering of a distance keeps them thin and unbroken at any zoom, where
 * the share of 1 m cells smeared them into blots. Read by the terrain materials of every quality.
 *
 * The other half of the texture is the volcano around it (`volcanoLook`): the veins that show through its closed face and
 * the old lava that ran down. Dark basalt, red scoria under the crest, streams and veins are only colours of the terrain
 * shaders, so the mountain costs no draw call and no triangle of its own.
 */
import { CRATER, craterCrack, VOLCANO_LOOK, volcanoLook } from '@ronnage/shared';
import {
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  LinearFilter,
  RGBAFormat,
  UnsignedByteType,
  Vector3,
  type Texture,
} from 'three';
import { glslFloat as f } from './shader-chunks';

/**
 * Centre x, z and radius (m, 0 = none) of the warm floor, and the texture of its cracks. Set by `landmarks.ts`. It
 * lights the ground only, so figures, mobs and walls keep their colours (a billboard in the middle painted the
 * whole picture red and ended in a straight line on the ground).
 */
export const TERRAIN_CRATER = { value: new Vector3() };
export const TERRAIN_CRATER_NET: { value: Texture | null } = { value: null };

/** Colours of the face and its veins (`visuals.world.volcano`), set by `volcano.ts`; without them the rock stays as it was. */
export const TERRAIN_VOLCANO = {
  uVolcanoBasalt: { value: new Color(0, 0, 0) },
  uVolcanoScoria: { value: new Color(0, 0, 0) },
  uVolcanoStream: { value: new Color(0, 0, 0) },
  /** Linear colour times its strength. */
  uVolcanoVein: { value: new Color(0, 0, 0) },
  /** Speed of the breath (radians a second), 1 = the volcano is there, height of the floor of the crater (m). */
  uVolcanoBreath: { value: new Vector3() },
};

/** Texels per side, edge of the square it covers (m), distance at 255 (m). */
const SIZE = 384;
const SPAN_M = 2 * VOLCANO_LOOK.reach;
const FAR_M = 3;

/** Red = distance from the nearest crack, green = how much of it is there, blue = distance from the nearest vein, alpha = old lava. */
export function bakeCraterNet(): DataTexture {
  const data = new Uint8Array(SIZE * SIZE * 4);
  const look = { basalt: 0, stream: 0, vein: 0 };
  for (let row = 0; row < SIZE; row++) {
    for (let col = 0; col < SIZE; col++) {
      const x = CRATER.x - VOLCANO_LOOK.reach + ((col + 0.5) * SPAN_M) / SIZE;
      const z = CRATER.z - VOLCANO_LOOK.reach + ((row + 0.5) * SPAN_M) / SIZE;
      const { distance, alive } = craterCrack(x, z);
      volcanoLook(x, z, look);
      const i = (row * SIZE + col) * 4;
      data[i] = Math.round(255 * Math.min(distance / FAR_M, 1));
      data[i + 1] = Math.round(255 * alive);
      data[i + 2] = Math.round(255 * Math.min(look.vein / FAR_M, 1));
      data[i + 3] = Math.round(255 * look.stream);
    }
  }
  const texture = new DataTexture(data, SIZE, SIZE, RGBAFormat, UnsignedByteType);
  texture.name = 'terrain:crater-net';
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

/** Nothing below draws anything outside of this square (m). */
export const VOLCANO_RECT = {
  x0: CRATER.x - VOLCANO_LOOK.reach,
  z0: CRATER.z - VOLCANO_LOOK.reach,
  x1: CRATER.x + VOLCANO_LOOK.reach,
  z1: CRATER.z + VOLCANO_LOOK.reach,
} as const;

export const CRATER_PARS_GLSL = [
  'uniform vec3 uCrater;',
  'uniform sampler2D uCraterNet;',
  'uniform vec3 uVolcanoBasalt;',
  'uniform vec3 uVolcanoScoria;',
  'uniform vec3 uVolcanoStream;',
  'uniform vec3 uVolcanoVein;',
  'uniform vec3 uVolcanoBreath;',
].join('\n');

/**
 * Declares `craterNet` (x = distance from the crack in m, y = how much of it is there), `craterOwn` (1 = the net draws this
 * place, not the `ember` cells) and `cone` (x = distance from the nearest vein in m, y = old lava, z = distance from the
 * middle, w = 0 in the gap and where there is no volcano) at the world point `at` (vec2). Only while `uCrater.z > 0`.
 */
export const craterNetGlsl = (at: string): string =>
  [
    'vec2 craterNet = vec2( 9.0, 0.0 );',
    'float craterOwn = 0.0;',
    'vec4 cone = vec4( 9.0, 0.0, 999.0, 0.0 );',
    'if ( uCrater.z > 0.0 ) {',
    `  vec2 craterP = ${at} - uCrater.xy;`,
    `  if ( max( abs( craterP.x ), abs( craterP.y ) ) < ${f(VOLCANO_LOOK.reach)} ) {`,
    `    vec4 craterTap = texture2D( uCraterNet, craterP / ${f(SPAN_M)} + 0.5 );`,
    `    craterNet = craterTap.rg * vec2( ${f(FAR_M)}, 1.0 );`,
    '    float craterR = length( craterP );',
    `    craterOwn = max( step( craterR, ${f(CRATER.floorRadius)} ), smoothstep( 0.0, 0.3, craterNet.y ) );`,
    `    float coneAhead = dot( craterP, vec2( ${f(CRATER.gap.x)}, ${f(CRATER.gap.z)} ) );`,
    `    float coneAside = abs( craterP.x * ${f(CRATER.gap.z)} - craterP.y * ${f(CRATER.gap.x)} );`,
    '    float coneWay = max( step( coneAhead, 0.0 ), smoothstep( 9.0, 19.0, coneAside ) );',
    `    cone = vec4( craterTap.b * ${f(FAR_M)}, craterTap.a, craterR, coneWay * uVolcanoBreath.y );`,
    '  }',
    '}',
  ].join('\n');

/**
 * The volcano over the finished ground colour `albedo` (vec3, linear) at the world point `p`; `noise(vec2)` = value noise 0–1.
 * What the rock had of light and dark stays, only its colour goes: ribs, columns and strata are the ones drawn anyway.
 */
export const volcanoColorGlsl = (albedo: string, p: string, noise: string, usual: number): string =>
  [
    `if ( cone.w > 0.0 && cone.z > ${f(CRATER.floorRadius - 4)} ) {`,
    `  float coneFray = 9.0 * ( ${noise}( ${p}.xz / 11.0 + 3.0 ) - 0.5 );`,
    `  float coneDark = cone.w * smoothstep( ${f(CRATER.floorRadius - 2)}, ${f(CRATER.floorRadius + 4)}, cone.z + 0.4 * coneFray ) * ( 1.0 - smoothstep( ${f(VOLCANO_LOOK.foot)}, ${f(VOLCANO_LOOK.dust)}, cone.z + coneFray ) );`,
    `  float coneLight = clamp( dot( ${albedo}, vec3( 0.2126, 0.7152, 0.0722 ) ) / ${f(usual)}, 0.4, 1.3 );`,
    // Burnt red in broad patches under the crest, where hot gas came through.
    '  vec3 coneRock = uVolcanoBasalt;',
    `  if ( ${p}.y > 39.0 ) {`,
    `    float coneRed = smoothstep( 52.0, 78.0, ${p}.y + 26.0 * ( ${noise}( ${p}.xz / 17.0 + ${p}.y / 29.0 ) - 0.5 ) ) * smoothstep( 0.3, 0.7, ${noise}( ${p}.xz / 23.0 + 9.0 ) );`,
    '    coneRock = mix( coneRock, uVolcanoScoria, 0.8 * coneRed );',
    '  }',
    // Old lava lies in ropes across the way it ran.
    '  if ( cone.y > 0.02 ) {',
    '    coneRock = mix( coneRock, uVolcanoStream, 0.85 * cone.y );',
    `    coneLight *= mix( 1.0, 0.62 + 0.76 * smoothstep( 0.2, 0.9, 0.5 + 0.5 * sin( cone.z * 2.4 + 6.0 * ${noise}( ${p}.xz / 2.7 ) ) ), cone.y );`,
    '  }',
    // On the ash one walks on it is only a shade: people hunt there at night too.
    `  float coneOpen = smoothstep( ${f(VOLCANO_LOOK.foot - 1)}, ${f(VOLCANO_LOOK.foot + 5)}, cone.z );`,
    `  ${albedo} = mix( ${albedo}, coneRock * coneLight, max( mix( 0.92, 0.32, coneOpen ) * coneDark, mix( 0.86, 0.6, coneOpen ) * cone.y * cone.w ) );`,
    '}',
  ].join('\n');

/** Light of the veins, added to `glow` (vec3): a crust with fire in its cracks that swells and sinks, slowly, upwards. */
export const volcanoGlowGlsl = (glow: string, p: string, noise: string): string =>
  [
    'if ( cone.x < 2.9 && cone.w > 0.0 ) {',
    `  float veinD = cone.x + 0.5 * ( ${noise}( vec2( ${p}.x + ${p}.z, ${p}.y ) * 0.9 ) - 0.42 );`,
    // Plates of crust with fire between them, on the level pool as on the wall.
    `  vec2 veinAt = vec2( ${p}.x - ${p}.z, ${p}.y * 0.6 + 0.7 * ( ${p}.x + ${p}.z ) ) + 1.4 * ${noise}( ${p}.xz * 0.7 );`,
    `  float veinA = 1.0 - abs( 2.0 * ${noise}( veinAt * 0.8 + 5.0 ) - 1.0 );`,
    `  float veinB = 1.0 - abs( 2.0 * ${noise}( veinAt * 1.9 + 2.0 ) - 1.0 );`,
    '  float veinCrust = smoothstep( 0.84, 0.99, veinA ) + 0.6 * smoothstep( 0.84, 0.99, veinB ) * smoothstep( 0.4, 0.8, veinA );',
    '  float veinThin = smoothstep( 0.02, 0.3, cone.x );',
    `  float veinBreath = 0.5 + 0.5 * sin( wTime * uVolcanoBreath.x - ${p}.y * 0.05 + 3.0 * ${noise}( ${p}.xz / 40.0 ) );`,
    '  veinBreath = 0.3 + 0.7 * veinBreath * veinBreath;',
    // The pool is level: on the wall over it the tongue below says where it glows.
    `  float veinWall = step( cone.z, ${f(VOLCANO_LOOK.crest - 1)} ) * smoothstep( 3.6, 5.2, ${p}.y - uVolcanoBreath.z );`,
    '  float veinLine = ( 1.0 - smoothstep( 0.1, 0.5, veinD ) ) * mix( 0.045 + veinCrust, 0.75, veinThin ) * ( 1.0 - veinWall );',
    '  float veinHalo = exp( - max( veinD, 0.0 ) * 1.9 ) * smoothstep( 2.9, 1.6, cone.x ) * ( 1.0 - veinWall );',
    `  ${glow} += uVolcanoVein * ( veinLine + 0.09 * veinHalo ) * veinBreath * cone.w;`,
    '}',
    heartFallGlsl(glow, p, noise),
  ].join('\n');

/**
 * The tongue of old lava over the pool of the heart: narrow where it leaves the rock under the smoke, wide where it reaches the
 * pool, with a thin arm beside it. Black crust in ropes with fire between them that creeps down hardly faster than one can see.
 */
function heartFallGlsl(glow: string, p: string, noise: string): string {
  const { deg, from, fall } = VOLCANO_LOOK.heart;
  const turn = Math.atan2(-CRATER.gap.z, -CRATER.gap.x) + (deg * Math.PI) / 180;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  return [
    `if ( cone.w > 0.0 && cone.z > ${f(from - 1)} && cone.z < ${f(VOLCANO_LOOK.crest + 1)} ) {`,
    `  vec2 fallP = ${p}.xz - uCrater.xy;`,
    `  float fallX = fallP.y * ${f(cos)} - fallP.x * ${f(sin)};`,
    `  float fallY = ${p}.y - uVolcanoBreath.z;`,
    `  if ( abs( fallX ) < 14.0 && fallP.x * ${f(cos)} + fallP.y * ${f(sin)} > 0.0 && fallY > 2.0 && fallY < ${f(fall.top + 8)} ) {`,
    `    float fallUp = clamp( ( fallY - 3.0 ) / ${f(fall.top - 3)}, 0.0, 1.0 );`,
    `    float fallMid = 4.4 * ( ${noise}( vec2( fallY * 0.12, 3.7 ) ) - 0.5 ) + 1.3 * ( ${noise}( vec2( fallY * 0.4, 9.1 ) ) - 0.5 );`,
    `    float fallHalf = mix( ${f(fall.halfFoot)}, ${f(fall.halfTop)}, pow( fallUp, 0.55 ) );`,
    `    float fallEdge = 0.9 * ( ${noise}( vec2( fallX * 0.9, fallY * 0.5 ) ) - 0.5 ) + 0.5 * ( ${noise}( vec2( fallX * 2.3 + 7.0, fallY * 1.3 ) ) - 0.5 );`,
    '    float fallD = abs( fallX - fallMid ) - fallHalf;',
    // The arm leaves it half way down.
    `    float armUp = clamp( fallY / ${f(fall.top * 0.52)}, 0.0, 1.0 );`,
    `    float armMid = fallMid + mix( 5.4, 0.0, armUp * armUp ) + 1.2 * ( ${noise}( vec2( fallY * 0.33, 21.0 ) ) - 0.5 );`,
    '    fallD = min( fallD, abs( fallX - armMid ) - mix( 0.75, 0.3, armUp ) + 9.0 * step( 1.0, armUp ) );',
    `    fallD += fallEdge * mix( 1.0, 0.45, fallUp ) + 3.0 * smoothstep( ${f(fall.top - 3)}, ${f(fall.top + 1)}, fallY );`,
    `    vec2 fallAt = vec2( fallX * 0.62 + 1.1 * ${noise}( vec2( fallX, fallY ) * 0.35 ), fallY * 0.3 + wTime * 0.02 );`,
    `    float ropeA = 1.0 - abs( 2.0 * ${noise}( fallAt * 1.1 + 5.0 ) - 1.0 );`,
    `    float ropeB = 1.0 - abs( 2.0 * ${noise}( fallAt * 2.7 + 2.0 ) - 1.0 );`,
    '    float fallHot = smoothstep( 0.78, 0.98, ropeA ) + 0.45 * smoothstep( 0.8, 0.98, ropeB );',
    // Hottest in its bed, where the crust is thinnest, and towards the mouth it comes from.
    '    float fallBed = exp( - 3.2 * pow( ( fallX - fallMid ) / max( fallHalf, 0.4 ), 2.0 ) );',
    '    fallHot = fallHot * mix( 0.35, 1.0, fallBed ) + 0.5 * fallBed * smoothstep( 0.35, 1.0, fallUp );',
    '    float fallIn = 1.0 - smoothstep( -0.25, 0.3, fallD );',
    `    float fallBreath = 0.5 + 0.5 * sin( wTime * uVolcanoBreath.x - ${p}.y * 0.05 );`,
    '    fallBreath = 0.4 + 0.6 * fallBreath * fallBreath;',
    `    ${glow} += uVolcanoVein * ( fallIn * ( 0.012 + 0.8 * fallHot ) + 0.045 * exp( - abs( fallD ) * 0.8 ) * ( 1.0 - smoothstep( ${f(fall.top)}, ${f(fall.top + 7)}, fallY ) ) ) * fallBreath * cone.w;`,
    '  }',
    '}',
  ].join('\n');
}
