/**
 * M6.2 waystone awakening (docs/milestones/M6.2.md §10.4, bible §11 "probuzení kamene"): a short
 * burst of turquoise light when the own character discovers a waystone - a column of light that
 * shoots up and fades (soft at its sides, never a tube), a wave sweeping over the ground and sparks
 * spiralling up; the writing round the stone comes from `render/fx` (moment `awaken`). Purely visual,
 * additive and HDR on the composer path (it blooms on `high`). Three draw calls while it plays,
 * none otherwise. `WorldView.playWaystoneAwakening` (W3) calls `Atmosphere.playAwakening`.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  CircleGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  Points,
  ShaderMaterial,
  type IUniform,
} from 'three';

/** Default length of the effect (s). */
export const AWAKENING_S = 3.6;
const SPARKS = 160;
const BEAM_HEIGHT_M = 46;
const COLOR = new Color('#56f0de');

const BEAM_VERTEX = /* glsl */ `
varying vec2 vUv;
varying vec3 vSide;
varying vec3 vView;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  vSide = normalMatrix * vec3( position.x, 0.0, position.z );
  vView = mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

const BEAM_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uProgress;
uniform float uTime;
varying vec2 vUv;
varying vec3 vSide;
varying vec3 vView;
void main() {
  // Bright where one looks through the middle of it, nothing at its sides.
  float core = pow( abs( dot( normalize( vSide ), normalize( vView ) ) ), 4.0 );
  // Shoots up in the first 25 %, then fades; bright core near the ground, flowing streaks.
  float rise = smoothstep( 0.0, 0.25, uProgress );
  float fade = 1.0 - smoothstep( 0.45, 1.0, uProgress );
  float top = step( vUv.y, rise );
  float streak = 0.6 + 0.25 * sin( vUv.y * 46.0 - uTime * 9.0 + vUv.x * 25.1327 ) + 0.15 * sin( vUv.y * 90.0 - uTime * 13.0 + vUv.x * 62.8319 );
  float a = core * top * fade * pow( 1.0 - vUv.y, 1.6 ) * streak * 0.5;
  gl_FragColor = vec4( uColor * a, 1.0 );
  #include <colorspace_fragment>
}
`;

const RING_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uProgress;
varying vec2 vUv;
void main() {
  float fade = 1.0 - smoothstep( 0.1, 0.75, uProgress );
  float r = length( vUv - 0.5 ) * 2.0;
  float crest = smoothstep( 0.9, 0.975, r ) * ( 1.0 - smoothstep( 0.985, 1.0, r ) );
  float behind = smoothstep( 0.35, 0.98, r ) * step( r, 0.99 );
  gl_FragColor = vec4( uColor * fade * ( 0.34 * crest + 0.07 * behind * behind ), 1.0 );
  #include <colorspace_fragment>
}
`;

const SPARK_VERTEX = /* glsl */ `
attribute vec3 aSeed;
uniform float uProgress;
uniform float uPixelScale;
varying float vAlpha;
void main() {
  float t = clamp( uProgress * ( 1.2 + aSeed.y ) - aSeed.z * 0.25, 0.0, 1.0 );
  float angle = aSeed.x * 6.2831 + t * 7.0;
  float radius = 0.6 + t * ( 2.5 + aSeed.y * 3.0 );
  vec3 p = vec3( cos( angle ) * radius, t * ( 8.0 + aSeed.y * 14.0 ), sin( angle ) * radius );
  vec4 mv = modelViewMatrix * vec4( p, 1.0 );
  vAlpha = t > 0.0 ? ( 1.0 - t ) : 0.0;
  gl_PointSize = clamp( 0.18 * uPixelScale / max( -mv.z, 0.5 ), 1.0, 64.0 );
  gl_Position = projectionMatrix * mv;
}
`;

const SPARK_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = dot( p, p );
  float a = ( exp( - r * 26.0 ) + 0.2 * ( exp( - r * 4.0 ) - 0.018 ) ) * vAlpha;
  gl_FragColor = vec4( uColor * max( a, 0.0 ), 1.0 );
  #include <colorspace_fragment>
}
`;

export interface WaystoneAwakening {
  readonly group: Group;
  /**
   * Starts (or restarts) the burst at a ground point; `holdAtS` freezes it that many seconds in
   * (photo mode), otherwise it plays out over `AWAKENING_S`.
   */
  play(x: number, y: number, z: number, holdAtS?: number): void;
  /** HDR boost of the colour (composer path) and the sprite scale. */
  setOutput(hdr: number, pixelScale: number): void;
  update(dtS: number, timeS: number): void;
  readonly playing: boolean;
  dispose(): void;
}

export function createWaystoneAwakening(): WaystoneAwakening {
  const group = new Group();
  group.name = 'atmosphere:awakening';
  group.visible = false;
  const color = COLOR.clone();
  const progress: IUniform = { value: 0 };
  const time: IUniform = { value: 0 };
  const pixelScale: IUniform = { value: 800 };
  const colorUniform: IUniform = { value: color };
  const additive = {
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    fog: false,
  } as const;

  const beamGeometry = new CylinderGeometry(0.7, 1.1, BEAM_HEIGHT_M, 24, 1, true);
  beamGeometry.translate(0, BEAM_HEIGHT_M / 2, 0);
  const beamMaterial = new ShaderMaterial({
    name: 'awakening:beam',
    uniforms: { uColor: colorUniform, uProgress: progress, uTime: time },
    vertexShader: BEAM_VERTEX,
    fragmentShader: BEAM_FRAGMENT,
    side: DoubleSide,
    ...additive,
  });
  const beam = new Mesh(beamGeometry, beamMaterial);
  beam.frustumCulled = false;

  const ringGeometry = new CircleGeometry(1, 64);
  ringGeometry.rotateX(-Math.PI / 2);
  const ringMaterial = new ShaderMaterial({
    name: 'awakening:ring',
    uniforms: { uColor: colorUniform, uProgress: progress },
    vertexShader: BEAM_VERTEX,
    fragmentShader: RING_FRAGMENT,
    side: DoubleSide,
    ...additive,
  });
  const ring = new Mesh(ringGeometry, ringMaterial);
  ring.position.y = 0.35;
  ring.frustumCulled = false;

  const sparkGeometry = new BufferGeometry();
  const seeds = new Float32Array(SPARKS * 3);
  for (let i = 0; i < SPARKS; i++) {
    seeds[i * 3] = (i * 0.618034) % 1;
    seeds[i * 3 + 1] = (i * 0.414214) % 1;
    seeds[i * 3 + 2] = (i * 0.732051) % 1;
  }
  sparkGeometry.setAttribute('position', new BufferAttribute(new Float32Array(SPARKS * 3), 3));
  sparkGeometry.setAttribute('aSeed', new BufferAttribute(seeds, 3));
  const sparkMaterial = new ShaderMaterial({
    name: 'awakening:sparks',
    uniforms: { uColor: colorUniform, uProgress: progress, uPixelScale: pixelScale },
    vertexShader: SPARK_VERTEX,
    fragmentShader: SPARK_FRAGMENT,
    ...additive,
  });
  const sparks = new Points(sparkGeometry, sparkMaterial);
  sparks.frustumCulled = false;
  group.add(beam, ring, sparks);

  let elapsed = 0;
  let hold: number | null = null;
  return {
    group,
    get playing() {
      return group.visible;
    },
    play(x, y, z, holdAtS) {
      group.position.set(x, y, z);
      hold = holdAtS === undefined ? null : Math.min(Math.max(holdAtS, 0), AWAKENING_S);
      elapsed = hold ?? 0;
      progress.value = elapsed / AWAKENING_S;
      group.visible = true;
    },
    setOutput(hdr, scale) {
      color.copy(COLOR).multiplyScalar(hdr);
      pixelScale.value = scale;
    },
    update(dtS, timeS) {
      time.value = timeS;
      if (!group.visible) return;
      elapsed = hold ?? elapsed + Math.max(dtS, 0);
      const p = Math.min(elapsed / AWAKENING_S, 1);
      progress.value = p;
      const sweep = 1 + p * 16;
      ring.scale.set(sweep, 1, sweep);
      if (p >= 1 && hold === null) group.visible = false;
    },
    dispose() {
      beamGeometry.dispose();
      beamMaterial.dispose();
      ringGeometry.dispose();
      ringMaterial.dispose();
      sparkGeometry.dispose();
      sparkMaterial.dispose();
      group.removeFromParent();
    },
  };
}
