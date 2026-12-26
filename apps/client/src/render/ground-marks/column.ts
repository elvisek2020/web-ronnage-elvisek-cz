/**
 * R2.4 (docs/modules/client-encounters.md): where everything burns but one place, a column of calm light stands on it. It is seen over the
 * flames and from every side, so whoever looks up knows where to run before he reads the ground. The same on every preset.
 */
import type { FxGround } from '@ronnage/content-schema';
import { Color, CylinderGeometry, DoubleSide, Mesh, ShaderMaterial } from 'three';
import { FX_BLENDING, FX_HEAD } from '../fx/shared';
import { mustBeSeen } from '../patient-shaders';

/** The column stands this far inside of the edge (m): on it one is safe already. */
const INSIDE_M = 0.35;
const SIDES = 40;

const VERTEX = /* glsl */ `
varying float vUp;
varying vec2 vSide;
varying float vRim;
void main() {
  vUp = position.y + 0.5;
  vSide = position.xz;
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  vec3 out_ = normalize( normalMatrix * vec3( position.x, 0.0, position.z ) );
  vRim = 1.0 - abs( dot( out_, normalize( - mv.xyz ) ) );
  gl_Position = projectionMatrix * mv;
}
`;
const FRAGMENT = /* glsl */ `
${FX_HEAD}
uniform float uShown;
uniform float uStrength;
uniform vec3 uFill;
uniform vec3 uEdge;
varying float vUp;
varying vec2 vSide;
varying float vRim;
void main() {
  // By the place on the circle, not by its angle: that has a seam.
  float streak = fxNoise( vSide * 5.0 + vec2( vUp * 0.9, uTime * 0.55 - vUp * 1.8 ) );
  float up = pow( 1.0 - vUp, 1.6 );
  float light = up * ( 0.28 + 0.55 * vRim * vRim + 0.45 * streak * streak ) + smoothstep( 0.06, 0.0, vUp ) * 0.5;
  light *= uShown * uStrength;
  if ( light < 0.004 ) discard;
  // On bright ground by day it keeps its colour instead of running into white, and what lies behind it can still be read.
  light = 1.0 - exp( - light * 1.05 );
  gl_FragColor = vec4( mix( uFill, uEdge, clamp( light, 0.0, 1.0 ) ) * light * uGain, 1.0 );
  #include <colorspace_fragment>
  gl_FragColor.a = light * 0.55;
}
`;

export type SafeColumn = Mesh<CylinderGeometry, ShaderMaterial>;

/** Its feet are at the origin of the mark; `inner` = radius of the safe place. */
export function createSafeColumn(
  { safe, safe_column: column }: FxGround,
  inner: number,
): SafeColumn | null {
  if (!column) return null;
  const { height_m: height, strength } = column;
  const radius = Math.max(inner - INSIDE_M, 0.5);
  const mesh: SafeColumn = new Mesh(
    new CylinderGeometry(1, 1, 1, SIDES, 1, true),
    new ShaderMaterial({
      name: 'ground-marks:safe',
      uniforms: {
        uTime: { value: 0 },
        uGain: { value: 1 },
        uDay: { value: 1 },
        uShown: { value: 0 },
        uStrength: { value: strength },
        uFill: { value: new Color(safe.fill) },
        uEdge: { value: new Color(safe.edge) },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      side: DoubleSide,
      ...FX_BLENDING,
    }),
  );
  mustBeSeen(mesh.material);
  mesh.name = 'ground-mark-safe';
  mesh.scale.set(radius, height, radius);
  mesh.position.y = height / 2;
  mesh.renderOrder = 4;
  return mesh;
}

export function showColumn(column: SafeColumn, timeS: number, shown: number, light: number): void {
  const { uGain, uShown, uTime } = column.material.uniforms;
  uTime!.value = timeS;
  uShown!.value = shown;
  uGain!.value = light;
}
