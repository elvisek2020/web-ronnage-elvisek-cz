/**
 * M6.4 (docs/milestones/M6.4.md §6, docs/modules/client-town-life.md): the salt pans of Slaniska. `saltPan` writes
 * the timber edge, the heaps and the tools of one basin into the small props; `createBrine` lays the brine of all
 * basins as ONE mesh over the pool the map has there: still water that mirrors the sky of the hour (no second
 * render pass), each basin at another age: clear, milky, rose, and at last a white crust with the lines of the rake.
 */
import type { Sphere, Vector3 } from 'three';
import { BufferGeometry, Color, Float32BufferAttribute, Mesh, MeshLambertMaterial } from 'three';
import type { MapProp } from '@ronnage/content-schema';
import type { AtmosphereUniforms } from '../atmosphere';
import { propSize } from '../props';
import {
  ATMOSPHERE_UNIFORMS_GLSL,
  WORLD_NOISE_GLSL,
  bindAtmosphereUniforms,
  glslFloat as g,
} from '../world/shader-chunks';
import type { HarbourFrame } from './harbour-props';
import type { Point } from './prop-sink';
import { townHash } from './town-models';

const TIMBER = 0x9c8b74;
const TIMBER_DARK = 0x6a5a48;
const TIMBER_SALT = 0xd6cfc0;
const SALT_WHITE = 0xf2efe8;
const SALT_SHADE = 0xd9d8d6;
const WICKER = 0xb59662;

/** The brine lies this far below the dyke (m). */
export const BRINE_BELOW_M = 0.05;
/** From this ripeness (0 clear … 1 dry) a basin is worked: heaps, baskets, rakes. */
export const RIPE = 0.62;
/** Beyond this distance from the camera the sheet is left out (m; `low` ends in its fog anyway). */
const VIEW_M = 420;

/** Ripeness of a basin, 0 = just filled … 1 = white crust. Neighbours differ, the works show every age. Pure. */
export function brineAge(prop: Pick<MapProp, 'x' | 'z'>): number {
  // A stretched hash: about a third clear, a third coloured, a third ready to be raked.
  return (townHash(prop, 311) * 0.62 + townHash(prop, 312) * 0.38) ** 1.05;
}

export function saltPan(f: HarbourFrame): void {
  const { s, w, d, far } = f;
  const [hw, hd] = [w / 2, d / 2];
  const age = brineAge(f.prop);
  // Boards along the four sides, their upper edge a hand above the dyke; salt has bleached them.
  const board = (at: Point, size: readonly [number, number, number], k: number) =>
    s.box(
      ...size,
      at,
      (x, y, z) => (y > at[1] && Math.sin(x * 3.1 + z * 2.3 + k) > -0.35 ? TIMBER_SALT : TIMBER),
      { noAo: true },
    );
  board([0, -0.09, -hd], [w + 0.16, 0.36, 0.14], 1);
  board([0, -0.09, hd], [w + 0.16, 0.36, 0.14], 2);
  board([-hw, -0.09, 0], [0.14, 0.36, d - 0.14], 3);
  board([hw, -0.09, 0], [0.14, 0.36, d - 0.14], 4);
  if (!far) {
    for (const [x, z] of [
      [-hw, -hd],
      [hw, -hd],
      [-hw, hd],
      [hw, hd],
      [0, -hd],
      [0, hd],
      [-hw, 0],
      [hw, 0],
    ] as const)
      s.cyl(0.085, 0.1, 0.62, [x, 0.02, z], TIMBER_DARK, { segments: 5 });
    // The gate that lets the brine in: two posts and a board on a rope.
    const side = f.r(5) < 0.5 ? -1 : 1;
    const gx = (f.r(6) - 0.5) * w * 0.5;
    for (const o of [-0.42, 0.42])
      s.box(0.12, 0.8, 0.12, [gx + o, 0.24, side * hd], TIMBER_DARK, { noAo: true });
    s.box(1.02, 0.1, 0.13, [gx, 0.62, side * hd], TIMBER, { noAo: true });
    s.box(0.7, 0.42, 0.05, [gx, 0.16 + 0.16 * f.r(7), side * hd], TIMBER_SALT, { noAo: true });
  }
  if (age < RIPE) return;
  // Raked salt stands in cones along one side of the basin; everything lies inside the blocked water.
  const cones = far ? 3 : 4 + Math.floor(f.r(8) * 3);
  const edge = f.r(9) < 0.5 ? -1 : 1;
  for (let i = 0; i < cones; i++) {
    const z = -hd + 1.2 + ((d - 2.4) * (i + 0.5)) / cones + (f.r(20 + i) - 0.5) * 0.5;
    const q = 0.62 + 0.3 * f.r(30 + i);
    const h = q * (0.95 + 0.25 * f.r(40 + i));
    s.lathe(
      [
        [q * 1.12, 0],
        [q * 0.94, h * 0.1],
        [q * 0.5, h * 0.58],
        [q * 0.16, h * 0.94],
        [0.01, h],
      ],
      [edge * (hw - 1.15 - 0.25 * f.r(50 + i)), -BRINE_BELOW_M - 0.03, z],
      (x, y) => (y < 0.02 || (x + y * 3) % 0.7 < 0.1 ? SALT_SHADE : SALT_WHITE),
      { segments: far ? 6 : 9, noAo: true, rot: [0, f.r(60 + i) * 3, 0] },
    );
  }
  if (far) return;
  // The long wooden rake leans on the edge board, a basket waits beside it.
  const rz = (f.r(70) - 0.5) * d * 0.5;
  const from: Point = [-edge * (hw - 2.3), -0.05, rz];
  const to: Point = [-edge * (hw + 0.34), 0.42, rz + 0.8];
  s.bar(from, to, 0.028, TIMBER, { noAo: true }, 4);
  s.box(0.1, 0.12, 0.95, from, TIMBER_DARK, { rot: [0, 0.3, 0], noAo: true });
  s.lathe(
    [
      [0.24, 0],
      [0.33, 0.24],
      [0.31, 0.3],
      [0.24, 0.27],
      [0.01, 0.36],
    ],
    [-edge * (hw - 0.55), -BRINE_BELOW_M, rz - 1.3],
    (_x, y) => (y > 0.25 ? SALT_WHITE : WICKER),
    { segments: 9, noAo: true },
  );
}

/** Colour of a basin on `low`: one tone per age, the hues of the shader. */
function plainBrine(age: number): [number, number, number] {
  const hex = age < 0.24 ? 0x4f93a3 : age < 0.44 ? 0x9cc3c0 : age < 0.7 ? 0xc99a93 : 0xe6e2dc;
  const { r, g: green, b } = new Color(hex);
  return [r, green, b];
}

/** One quad per basin: `aPan` = metres from its centre and half its sides, `aAge` = ripeness, `color` for `low`. Pure. */
export function brineGeometry(
  pans: readonly MapProp[],
  levelOf: (prop: MapProp) => number,
): BufferGeometry {
  const position: number[] = [];
  const pan: number[] = [];
  const age: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  for (const prop of pans) {
    const { width, depth } = propSize(prop);
    const [hw, hd] = [width / 2 - 0.04, depth / 2 - 0.04];
    const y = levelOf(prop) - BRINE_BELOW_M;
    const [cos, sin] = [Math.cos(prop.rot), Math.sin(prop.rot)];
    const first = position.length / 3;
    for (const [u, v] of [
      [-1, -1],
      [-1, 1],
      [1, 1],
      [1, -1],
    ] as const) {
      const [x, z] = [u * hw, v * hd];
      position.push(prop.x + x * cos + z * sin, y, prop.z - x * sin + z * cos);
      pan.push(x, z, hw, hd);
      age.push(brineAge(prop));
      color.push(...plainBrine(brineAge(prop)));
    }
    index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute(
    'normal',
    new Float32BufferAttribute(
      position.map((_, i) => (i % 3 === 1 ? 1 : 0)),
      3,
    ),
  );
  geometry.setAttribute('aPan', new Float32BufferAttribute(pan, 4));
  geometry.setAttribute('color', new Float32BufferAttribute(color, 3));
  geometry.setAttribute('aAge', new Float32BufferAttribute(age, 1));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  return geometry;
}

const BRINE_GLSL = /* glsl */ `#include <color_fragment>
vec3 brineLook = normalize( vBrineAt - cameraPosition );
float brineDist = distance( vBrineAt, cameraPosition );
vec2 brineQ = vBrineAt.xz;
float brineIn = min( vPan.z - abs( vPan.x ), vPan.w - abs( vPan.y ) );
// Crust grows from the edge and in floes; at the end it is all there is.
float brineFloe = wNoise( brineQ * 0.62 + 5.0 ) * 0.6 + wNoise( brineQ * 2.3 ) * 0.4;
float brineRim = 1.0 - smoothstep( 0.0, 0.35 + 1.5 * vAge * vAge, brineIn + ( brineFloe - 0.5 ) * 0.7 );
float brineDry = smoothstep( 0.0, 0.22, brineFloe - 1.12 + ( vAge - ${g(RIPE)} ) * 2.7 );
float brineCrust = clamp( max( brineRim * ( 0.35 + 0.65 * vAge ), brineDry ), 0.0, 1.0 );
// Clear green over the clay, then milky, then rose from the algae of the last days.
vec3 brineBody = mix( vec3( 0.045, 0.13, 0.13 ), vec3( 0.23, 0.36, 0.35 ), smoothstep( 0.1, 0.38, vAge ) );
brineBody = mix( brineBody, vec3( 0.4, 0.215, 0.2 ), smoothstep( 0.38, 0.58, vAge ) );
brineBody = mix( brineBody, vec3( 0.47, 0.41, 0.385 ), smoothstep( 0.62, 0.85, vAge ) );
brineBody *= 0.86 + 0.28 * wNoise( brineQ * 0.21 + 11.0 );
// The rake leaves lines in the crust.
float brineLine = 0.5 + 0.5 * sin( vPan.x * 7.0 + 0.9 * wNoise( brineQ * 0.8 ) );
float brineNear = 1.0 - smoothstep( 18.0, 60.0, brineDist );
vec3 brineSalt = vec3( 0.8, 0.79, 0.77 ) * ( 0.86 + 0.1 * brineLine * brineNear + 0.12 * wNoise( brineQ * 5.0 ) );
diffuseColor.rgb = mix( brineBody, brineSalt, brineCrust );
// Hardly a breath of wind on it.
float brineT = wTime * 0.5;
vec2 brineTilt = ( vec2( wNoise( brineQ * 1.3 + brineT ), wNoise( brineQ * 1.3 + 7.0 - brineT ) ) - 0.5 ) * 0.03 * ( 1.0 - smoothstep( 20.0, 90.0, brineDist ) );
vec3 brineN = normalize( vec3( brineTilt.x, 1.0, brineTilt.y ) );
vec3 brineR = reflect( brineLook, brineN );
float brineF = 0.12 + 0.88 * pow( 1.0 - clamp( - dot( brineLook, brineN ), 0.0, 1.0 ), 2.6 );
vec3 brineSky = mix( uBrineHorizon, uBrineZenith, 1.0 - exp( - max( brineR.y, 0.0 ) * 3.2 ) );
brineSky += uBrineGlow * pow( max( dot( brineR, wSunDirection ), 0.0 ), 8.0 );
float brineCloud = wFbm( ( brineR.xz / max( brineR.y, 0.1 ) * 40.0 + brineQ * 0.15 + wCloudOffset * 0.3 ) / 60.0 );
brineSky = mix( brineSky, uBrineHorizon * 1.2, 0.45 * smoothstep( 0.45, 0.8, brineCloud ) * clamp( wCloudCoverage + 0.3, 0.0, 1.0 ) );
// The sky is stored very bright: held below the bloom, in the hue the eye sees.
brineSky = brineSky / ( 1.0 + 0.62 * max( brineSky.r, max( brineSky.g, brineSky.b ) ) );
float brineOpen = 1.0 - 0.93 * brineCrust;
vec3 brineShine = brineSky * brineF * brineOpen;
diffuseColor.rgb *= 1.0 - brineF * brineOpen;
float brineSun = pow( max( dot( brineR, wSunDirection ), 0.0 ), 420.0 ) * 1.6;
// Grains of salt sparkle.
float brineGrain = step( 0.985, wHash( floor( brineQ * 17.0 ) ) ) * pow( max( dot( brineN, normalize( wSunDirection - brineLook ) ), 0.0 ), 10.0 ) * brineNear;
brineShine += wSunColor * ( brineSun * brineOpen + brineGrain * brineCrust * 0.5 ) * smoothstep( - 0.02, 0.1, wSunDirection.y ) * W_CLOUD( brineQ );`;

export interface Brine {
  readonly mesh: Mesh;
  setPlain(plain: boolean): void;
  update(camera: Vector3): void;
  dispose(): void;
}

/** The brine of every `salt_pan` of the zone; null without any. `levelOf` = height of the dyke. */
export function createBrine(
  pans: readonly MapProp[],
  levelOf: (prop: MapProp) => number,
  uniforms: AtmosphereUniforms,
): Brine | null {
  if (pans.length === 0) return null;
  const geometry = brineGeometry(pans, levelOf);
  const material = new MeshLambertMaterial({ name: 'town:brine' });
  material.customProgramCacheKey = () => 'town-brine';
  material.onBeforeCompile = (shader) => {
    bindAtmosphereUniforms(shader, uniforms);
    shader.uniforms.uBrineHorizon = uniforms.uSkyHorizon;
    shader.uniforms.uBrineZenith = uniforms.uSkyZenith;
    shader.uniforms.uBrineGlow = uniforms.uSkyGlow;
    const varyings = 'varying vec4 vPan;\nvarying float vAge;\nvarying vec3 vBrineAt;';
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nattribute vec4 aPan;\nattribute float aAge;\n${varyings}`,
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvPan = aPan;\nvAge = aAge;\nvBrineAt = position;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\n${varyings}\nuniform vec3 uBrineHorizon;\nuniform vec3 uBrineZenith;\nuniform vec3 uBrineGlow;\n${ATMOSPHERE_UNIFORMS_GLSL}\n${WORLD_NOISE_GLSL}`,
      )
      .replace('#include <color_fragment>', BRINE_GLSL)
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += brineShine;',
      );
  };
  // `low`: one flat colour per basin.
  const plain = new MeshLambertMaterial({ name: 'town:brine_plain', vertexColors: true });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'town:brine';
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  const { center, radius } = geometry.boundingSphere as Sphere;
  return {
    mesh,
    setPlain(value) {
      mesh.material = value ? plain : material;
    },
    update(camera) {
      mesh.visible = camera.distanceTo(center) < VIEW_M + radius;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      plain.dispose();
      mesh.removeFromParent();
    },
  };
}
