/**
 * M6.2 ambient and weather particles (docs/milestones/M6.2.md §11.5), two draw calls in total:
 *
 * 1. `Points` with `particleBudget` sprites in a box that wraps around the camera focus:
 *    fireflies, pollen, leaves, mist, ash, embers and snow (`PARTICLE_KINDS`). Every sprite has a
 *    random number that picks its kind from the cumulative shares of the blended region mood, so a
 *    mood change only updates uniforms (no buffer rewrites). All motion is in the vertex shader.
 * 2. Instanced quads stretched along an axis: rain streaks around the camera and light shafts
 *    (sun rays through the forest canopy, aligned with the sun direction).
 *
 * Particles fade with distance on their own (no fog pass) and never write depth.
 */
import { PARTICLE_KINDS } from '@ronnage/content-schema';
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  DataTexture,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  Points,
  RedFormat,
  ShaderMaterial,
  Vector2,
  Vector3,
  type IUniform,
} from 'three';

/** Size of the wrapping box around the focus (m). */
export const PARTICLE_BOX_M: readonly [x: number, y: number, z: number] = [70, 26, 70];
/** Rain box around the camera (m). */
const RAIN_BOX_M: readonly [x: number, y: number, z: number] = [26, 14, 26];
/** Most rain streaks (taken from the budget) and light shafts. */
const RAIN_MAX = 2200;
const SHAFT_COUNT = 14;
/** Round 3: shafts end this far above the focus ground (m) and are brighter (off the floor). */
const SHAFT_LIFT_M = 18;
const SHAFT_ALPHA = 0.16;

/** Deterministic pseudo random sequence (no Math.random: repeatable photo mode). */
function sequence(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * Cumulative shares for the shader (indexed like `PARTICLE_KINDS`), each share clamped to 0–1 and
 * the running sum capped at 1. Pure (tested).
 */
export function cumulativeShares(shares: ArrayLike<number>, out: Float32Array): Float32Array {
  let sum = 0;
  for (let i = 0; i < out.length; i++) {
    sum = Math.min(sum + Math.min(Math.max(shares[i] ?? 0, 0), 1), 1);
    out[i] = sum;
  }
  return out;
}

const KIND_COUNT = PARTICLE_KINDS.length;

const POINTS_VERTEX = /* glsl */ `
attribute vec4 aRand;
attribute float aPick;
uniform float uTime;
uniform vec3 uCenter;
uniform vec3 uBox;
uniform float uCum[${KIND_COUNT}];
uniform float uVis[${KIND_COUNT}];
uniform float uPixelScale;
uniform vec3 uWind;
uniform vec3 uAmbient;
uniform vec3 uMist;
// M6.3: where fireflies may glow (size 0 = everywhere).
uniform sampler2D uMask;
uniform vec2 uMaskSize;
varying vec4 vColor;
varying float vGlow;
varying float vShape;
varying float vSpin;

vec3 wrapBox( vec3 p, vec3 lo, vec3 size ) {
  return lo + mod( p - lo, size );
}

void main() {
  int kind = -1;
  for ( int k = 0; k < ${KIND_COUNT}; k ++ ) {
    if ( kind < 0 && aPick < uCum[ k ] ) kind = k;
  }
  float vis = 0.0;
  for ( int k = 0; k < ${KIND_COUNT}; k ++ ) {
    if ( k == kind ) vis = uVis[ k ];
  }
  float t = uTime;
  vec3 base = aRand.xyz * uBox;
  float phase = aRand.w * 6.2831;
  vec3 drift = vec3( 0.0 );
  float size = 0.1;
  vec4 color = vec4( 1.0 );
  float glow = 0.0;
  float shape = 0.0;
  float yLo = -2.0;
  float ySize = uBox.y;
  vec2 wind = uWind.xz * ( 0.4 + uWind.y );
  if ( kind == 0 ) { // fireflies: slow wander near the ground, blinking
    yLo = 0.3; ySize = 4.0;
    drift = vec3( sin( t * 0.31 + phase ) * 2.5, sin( t * 0.7 + phase * 1.7 ) * 0.6, cos( t * 0.27 + phase * 1.3 ) * 2.5 );
    size = 0.16;
    float blink = smoothstep( 0.35, 1.0, sin( t * ( 1.1 + aRand.w ) + phase * 3.0 ) );
    color = vec4( 0.75, 1.0, 0.35, blink );
    glow = 1.0;
  } else if ( kind == 1 ) { // pollen: tiny warm dots drifting with the wind
    yLo = 0.2; ySize = 8.0;
    drift = vec3( wind.x * t * 0.6 + sin( t * 0.5 + phase ) * 0.8, sin( t * 0.4 + phase ) * 0.5, wind.y * t * 0.6 + cos( t * 0.45 + phase ) * 0.8 );
    size = 0.05;
    color = vec4( 1.0, 0.95, 0.7, 0.55 );
    glow = 0.35;
  } else if ( kind == 2 ) { // leaves: tumbling down with the wind
    drift = vec3( wind.x * t * 1.2 + sin( t * 1.3 + phase ) * 1.2, -t * 0.9, wind.y * t * 1.2 + cos( t * 1.1 + phase ) * 1.2 );
    size = 0.22;
    color = vec4( mix( vec3( 0.75, 0.42, 0.12 ), vec3( 0.55, 0.62, 0.2 ), aRand.w ), 0.95 );
    shape = 1.0;
  } else if ( kind == 3 ) { // mist: big soft puffs hugging the ground
    yLo = -0.5; ySize = 3.5;
    drift = vec3( wind.x * t * 0.35 + sin( t * 0.05 + phase ) * 4.0, 0.0, wind.y * t * 0.35 );
    size = 11.0;
    color = vec4( uMist, 0.05 );
    shape = 2.0;
  } else if ( kind == 4 ) { // ash: grey flakes drifting down slowly
    drift = vec3( wind.x * t * 1.5 + sin( t * 0.6 + phase ) * 1.5, -t * 0.45, wind.y * t * 1.5 + cos( t * 0.5 + phase ) * 1.5 );
    size = 0.09;
    color = vec4( 0.55, 0.52, 0.5, 0.8 );
  } else if ( kind == 5 ) { // embers: glowing sparks rising
    yLo = -1.0;
    drift = vec3( sin( t * 0.9 + phase ) * 1.5 + wind.x * t * 0.8, t * 1.6, cos( t * 0.8 + phase ) * 1.5 + wind.y * t * 0.8 );
    size = 0.07;
    float pulse = 0.6 + 0.4 * sin( t * 6.0 + phase * 5.0 );
    color = vec4( 1.0, 0.45, 0.12, pulse );
    glow = 1.0;
  } else if ( kind == 6 ) { // snow: soft flakes falling
    drift = vec3( wind.x * t * 0.8 + sin( t * 0.7 + phase ) * 0.7, -t * 1.1, wind.y * t * 0.8 + cos( t * 0.6 + phase ) * 0.7 );
    size = 0.08;
    color = vec4( 1.0, 1.0, 1.0, 0.9 );
  }
  vec3 lo = vec3( uCenter.x - uBox.x * 0.5, uCenter.y + yLo, uCenter.z - uBox.z * 0.5 );
  vec3 boxSize = vec3( uBox.x, ySize, uBox.z );
  vec3 p = wrapBox( vec3( base.x, aRand.y * ySize, base.z ) + drift, lo, boxSize );
  // Fade at the edges of the box so the wrap never pops.
  vec2 edge = abs( p.xz - uCenter.xz ) / ( uBox.xz * 0.5 );
  float edgeFade = 1.0 - smoothstep( 0.7, 1.0, max( edge.x, edge.y ) );
  float yRel = ( p.y - lo.y ) / ySize;
  float yFade = smoothstep( 0.0, 0.12, yRel ) * ( 1.0 - smoothstep( 0.85, 1.0, yRel ) );
  if ( kind == 0 && uMaskSize.x > 0.0 ) vis *= smoothstep( 0.45, 0.95, texture2D( uMask, p.xz / uMaskSize ).r );
  vec4 mv = modelViewMatrix * vec4( p, 1.0 );
  float dist = -mv.z;
  // Close to the camera only: from a far vantage the box would read as a floating cluster.
  // Round 1: falling flakes (leaves, ash, snow) fade out well before the camera and never grow
  // past FLAKE_MAX_PX, so no huge discs drift right in front of the lens.
  bool flake = kind == 2 || kind == 4 || kind == 6;
  // Round 4: every kind fades within ~5 m of the camera (a firefly right at the lens rendered as a
  // big green bokeh disc); mist puffs from 2–5 m.
  float nearFade = ( flake ? smoothstep( 3.0, 8.0, dist ) : kind == 3 ? smoothstep( 2.0, 5.0, dist ) : smoothstep( 3.0, 6.5, dist ) ) * ( 1.0 - smoothstep( 38.0, 62.0, dist ) );
  float alpha = color.a * vis * edgeFade * yFade * nearFade * step( 0.0, float( kind ) );
  // Unlit kinds take the scene light (dim at night); glowing kinds keep their own colour.
  vec3 rgb = glow > 0.5 || kind == 3 ? color.rgb : color.rgb * uAmbient;
  vColor = vec4( rgb, alpha );
  vGlow = glow;
  vShape = shape;
  vSpin = phase + t * ( 0.8 + aRand.w );
  gl_PointSize = alpha > 0.002 ? clamp( size * uPixelScale / max( dist, 0.5 ), 1.0, flake ? 24.0 : kind == 3 ? 256.0 : 40.0 ) : 0.0;
  gl_Position = projectionMatrix * mv;
}
`;

const POINTS_FRAGMENT = /* glsl */ `
varying vec4 vColor;
varying float vGlow;
varying float vShape;
varying float vSpin;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float a;
  if ( vShape > 1.5 ) {
    a = exp( -dot( p, p ) * 2.5 );
  } else if ( vShape > 0.5 ) {
    // Leaf: rotated ellipse.
    float c = cos( vSpin ), s = sin( vSpin );
    vec2 q = vec2( c * p.x - s * p.y, s * p.x + c * p.y );
    a = 1.0 - smoothstep( 0.7, 1.0, length( q * vec2( 1.0, 2.2 ) ) );
  } else {
    a = exp( -dot( p, p ) * ( vGlow > 0.5 ? 3.5 : 5.0 ) );
  }
  float alpha = vColor.a * a;
  if ( alpha < 0.003 ) discard;
  // Premultiplied: glowing kinds add light (alpha 0), the others cover.
  vec3 rgb = vColor.rgb * alpha * ( 1.0 + vGlow * 2.5 );
  gl_FragColor = vec4( rgb, vGlow > 0.5 ? 0.0 : alpha );
  #include <colorspace_fragment>
}
`;

const QUADS_VERTEX = /* glsl */ `
attribute vec4 aRand;
attribute float aKind;
uniform float uTime;
uniform vec3 uCamera;
uniform vec3 uCenter;
uniform vec3 uSunDir;
uniform float uRain;
uniform float uShafts;
uniform vec3 uWind;
varying vec2 vUv;
varying float vAlpha;
varying float vKind;
varying float vLift;
void main() {
  vec3 axis;
  vec3 origin;
  float width;
  float len;
  float alpha;
  if ( aKind < 0.5 ) {
    // Rain: falling streaks in a box around the camera.
    vec3 box = vec3( ${RAIN_BOX_M[0].toFixed(1)}, ${RAIN_BOX_M[1].toFixed(1)}, ${RAIN_BOX_M[2].toFixed(1)} );
    vec3 vel = vec3( uWind.x * 3.0, -14.0, uWind.z * 3.0 );
    vec3 lo = uCamera - box * vec3( 0.5, 0.6, 0.5 );
    origin = lo + mod( aRand.xyz * box + vel * ( uTime + aRand.w * 7.0 ), box );
    axis = normalize( vel );
    width = 0.011;
    len = 0.45;
    alpha = step( aRand.w, uRain ) * 0.28;
    float d = distance( origin, uCamera );
    alpha *= smoothstep( 1.5, 4.0, d ) * ( 1.0 - smoothstep( box.x * 0.3, box.x * 0.5, d ) );
  } else {
    // Light shaft: a long soft beam along the sun direction, near the focus. Round 3: the axis is
    // clamped steep (a low sun no longer lays the beams flat on the forest floor) and the beam
    // ends ~18 m above the ground (it never touches it).
    origin = uCenter + vec3( ( aRand.x - 0.5 ) * 60.0, ${SHAFT_LIFT_M.toFixed(1)}, ( aRand.z - 0.5 ) * 60.0 );
    axis = normalize( vec3( -uSunDir.x, min( -uSunDir.y, -0.65 ), -uSunDir.z ) );
    width = 0.9 + aRand.y * 2.2;
    len = 34.0;
    origin -= axis * len; // the beam ends above the ground
    float cycle = 0.5 + 0.5 * sin( uTime * 0.11 + aRand.w * 6.2831 );
    alpha = uShafts * cycle * ${SHAFT_ALPHA.toFixed(2)};
  }
  vec3 toCam = normalize( uCamera - origin );
  // Round 3: beams seen edge-on (axis towards the camera) fade instead of smearing wide.
  if ( aKind > 0.5 ) {
    alpha *= 1.0 - abs( dot( axis, toCam ) );
    // Round 3: beams right in front of the camera step back (no wall of light over the view).
    alpha *= smoothstep( 12.0, 34.0, distance( origin + axis * ( len * 0.5 ), uCamera ) );
  }
  vec3 side = normalize( cross( axis, toCam ) ) * width;
  vec3 p = origin + side * ( position.x ) + axis * ( position.y * len );
  vUv = vec2( position.x + 0.5, position.y );
  vAlpha = alpha;
  vKind = aKind;
  // Round 4: height above the focus ground (shafts fade out over 4–12 m: never on the floor).
  vLift = p.y - uCenter.y;
  gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
}
`;

const QUADS_FRAGMENT = /* glsl */ `
uniform vec3 uRainColor;
uniform vec3 uShaftColor;
varying vec2 vUv;
varying float vAlpha;
varying float vKind;
varying float vLift;
void main() {
  if ( vAlpha <= 0.001 ) discard;
  float across = 1.0 - abs( vUv.x * 2.0 - 1.0 );
  if ( vKind < 0.5 ) {
    float a = vAlpha * across * smoothstep( 0.0, 0.3, vUv.y ) * smoothstep( 1.0, 0.6, vUv.y );
    gl_FragColor = vec4( uRainColor * a, a );
  } else {
    // vUv.y = 0 at the sky end, 1 at the low end (round 3: a long soft fade at the bottom).
    float along = smoothstep( 0.0, 0.25, vUv.y ) * smoothstep( 1.0, 0.6, vUv.y );
    float a = vAlpha * pow( across, 2.0 ) * along * smoothstep( 4.0, 12.0, vLift );
    gl_FragColor = vec4( uShaftColor * a, 0.0 );
  }
  #include <colorspace_fragment>
}
`;

export interface ParticleFrame {
  timeS: number;
  camera: Vector3;
  focus: Vector3;
  sunDir: Vector3;
  /** Wind (x, strength, z). */
  wind: Vector3;
  /** Kind shares of the budget (indexed like `PARTICLE_KINDS`). */
  shares: ArrayLike<number>;
  /** Kind visibility 0–1 (time of day), indexed like `PARTICLE_KINDS`. */
  visibility: ArrayLike<number>;
  rain: number;
  shafts: number;
  rainColor: Color;
  shaftColor: Color;
  /** Light on unlit particles (leaves, ash, snow, pollen), linear RGB in the pass's space. */
  ambient: Color;
  /** Colour of the mist puffs (the fog colour), linear RGB in the pass's space. */
  mist: Color;
}

/** M6.3: ground on which fireflies glow: one byte per texel (255 = yes), row 0 at z = 0. */
export interface ParticleMask {
  readonly cols: number;
  readonly rows: number;
  /** Extent in the world (m). */
  readonly width: number;
  readonly depth: number;
  readonly data: Uint8Array<ArrayBuffer>;
}

export interface AtmosphereParticles {
  readonly points: Points;
  readonly quads: Mesh;
  /**
   * Particle budget (0 = none); weather effects (rain) on/off; round 3: light shafts on/off
   * (off on medium: additive full-height quads are fill-rate heavy).
   */
  setBudget(budget: number, weather: boolean, shafts?: boolean): void;
  /** Round 3: draw only this share (0–1) of the ambient particles (dense fog weather). */
  setActiveShare(share: number): void;
  setPixelScale(scale: number): void;
  /** M6.3: fireflies only where the mask is open; null = everywhere. */
  setFireflyMask(mask: ParticleMask | null): void;
  update(frame: ParticleFrame): void;
  dispose(): void;
}

export function createAtmosphereParticles(): AtmosphereParticles {
  const random = sequence(0x52a7);
  const pointsGeometry = new BufferGeometry();
  const pointsUniforms: Record<string, IUniform> = {
    uTime: { value: 0 },
    uCenter: { value: new Vector3() },
    uBox: { value: new Vector3(...PARTICLE_BOX_M) },
    uCum: { value: new Float32Array(KIND_COUNT) },
    uVis: { value: new Float32Array(KIND_COUNT) },
    uPixelScale: { value: 800 },
    uWind: { value: new Vector3(1, 0.3, 0) },
    uAmbient: { value: new Color(1, 1, 1) },
    uMist: { value: new Color(0.86, 0.9, 0.92) },
    uMask: { value: null },
    uMaskSize: { value: new Vector2() },
  };
  let maskTexture: DataTexture | null = null;
  const blending = {
    transparent: true,
    depthWrite: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    blendSrcAlpha: OneFactor,
    blendDstAlpha: OneMinusSrcAlphaFactor,
    fog: false,
  } as const;
  const pointsMaterial = new ShaderMaterial({
    name: 'atmosphere:particles',
    uniforms: pointsUniforms,
    vertexShader: POINTS_VERTEX,
    fragmentShader: POINTS_FRAGMENT,
    ...blending,
  });
  const points = new Points(pointsGeometry, pointsMaterial);
  points.name = 'atmosphere:particles';
  points.frustumCulled = false;
  points.renderOrder = 20;
  points.visible = false;

  const quadGeometry = new InstancedBufferGeometry();
  quadGeometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]), 3),
  );
  quadGeometry.setIndex([0, 1, 2, 0, 2, 3]);
  const quadUniforms: Record<string, IUniform> = {
    uTime: { value: 0 },
    uCamera: { value: new Vector3() },
    uCenter: { value: new Vector3() },
    uSunDir: { value: new Vector3(0, 1, 0) },
    uRain: { value: 0 },
    uShafts: { value: 0 },
    uWind: { value: new Vector3(1, 0.3, 0) },
    uRainColor: { value: new Color(0.62, 0.68, 0.74) },
    uShaftColor: { value: new Color(1, 0.9, 0.7) },
  };
  const quadMaterial = new ShaderMaterial({
    name: 'atmosphere:streaks',
    uniforms: quadUniforms,
    vertexShader: QUADS_VERTEX,
    fragmentShader: QUADS_FRAGMENT,
    ...blending,
    side: 2,
  });
  const quads = new Mesh(quadGeometry, quadMaterial);
  quads.name = 'atmosphere:streaks';
  quads.frustumCulled = false;
  quads.renderOrder = 21;
  quads.visible = false;

  let pointCount = -1;
  let rainCount = -1;
  const cum = pointsUniforms.uCum!.value as Float32Array;
  const vis = pointsUniforms.uVis!.value as Float32Array;

  return {
    points,
    quads,
    setBudget(budget, weather, shafts = true) {
      const rain = weather ? Math.min(RAIN_MAX, Math.floor(budget / 2)) : 0;
      const ambient = Math.max(0, Math.floor(budget) - rain);
      if (ambient !== pointCount) {
        pointCount = ambient;
        const rand = new Float32Array(ambient * 4);
        const pick = new Float32Array(ambient);
        for (let i = 0; i < ambient * 4; i++) rand[i] = random();
        for (let i = 0; i < ambient; i++) pick[i] = random();
        pointsGeometry.setAttribute(
          'position',
          new BufferAttribute(new Float32Array(ambient * 3), 3),
        );
        pointsGeometry.setAttribute('aRand', new BufferAttribute(rand, 4));
        pointsGeometry.setAttribute('aPick', new BufferAttribute(pick, 1));
        pointsGeometry.setDrawRange(0, ambient);
      }
      const total = rain + (budget > 0 && shafts ? SHAFT_COUNT : 0);
      if (rain !== rainCount || total !== quadGeometry.instanceCount) {
        rainCount = rain;
        const rand = new Float32Array(total * 4);
        const kind = new Float32Array(total);
        for (let i = 0; i < total * 4; i++) rand[i] = random();
        for (let i = 0; i < total; i++) kind[i] = i < rain ? 0 : 1;
        quadGeometry.setAttribute('aRand', new InstancedBufferAttribute(rand, 4));
        quadGeometry.setAttribute('aKind', new InstancedBufferAttribute(kind, 1));
        quadGeometry.instanceCount = total;
      }
      points.visible = ambient > 0;
      quads.visible = total > 0;
    },
    setActiveShare(share) {
      if (pointCount <= 0) return;
      const n = Math.max(0, Math.min(pointCount, Math.floor(pointCount * share)));
      if (pointsGeometry.drawRange.count !== n) pointsGeometry.setDrawRange(0, n);
    },
    setPixelScale(scale) {
      pointsUniforms.uPixelScale!.value = scale;
    },
    setFireflyMask(mask) {
      maskTexture?.dispose();
      maskTexture = null;
      if (mask) {
        maskTexture = new DataTexture(mask.data, mask.cols, mask.rows, RedFormat);
        maskTexture.magFilter = LinearFilter;
        maskTexture.minFilter = LinearFilter;
        maskTexture.unpackAlignment = 1;
        maskTexture.needsUpdate = true;
      }
      pointsUniforms.uMask!.value = maskTexture;
      (pointsUniforms.uMaskSize!.value as Vector2).set(mask?.width ?? 0, mask?.depth ?? 0);
    },
    update(frame) {
      cumulativeShares(frame.shares, cum);
      for (let i = 0; i < KIND_COUNT; i++) vis[i] = frame.visibility[i] ?? 0;
      pointsUniforms.uTime!.value = frame.timeS;
      (pointsUniforms.uCenter!.value as Vector3).copy(frame.focus);
      (pointsUniforms.uWind!.value as Vector3).copy(frame.wind);
      (pointsUniforms.uAmbient!.value as Color).copy(frame.ambient);
      (pointsUniforms.uMist!.value as Color).copy(frame.mist);
      quadUniforms.uTime!.value = frame.timeS;
      (quadUniforms.uCamera!.value as Vector3).copy(frame.camera);
      (quadUniforms.uCenter!.value as Vector3).copy(frame.focus);
      (quadUniforms.uSunDir!.value as Vector3).copy(frame.sunDir);
      (quadUniforms.uWind!.value as Vector3).copy(frame.wind);
      quadUniforms.uRain!.value = rainCount > 0 ? frame.rain : 0;
      quadUniforms.uShafts!.value = frame.shafts;
      (quadUniforms.uRainColor!.value as Color).copy(frame.rainColor);
      (quadUniforms.uShaftColor!.value as Color).copy(frame.shaftColor);
      const anyAmbient = cum[KIND_COUNT - 1]! > 0;
      points.visible = pointCount > 0 && anyAmbient;
      quads.visible =
        quadGeometry.instanceCount > 0 &&
        (frame.shafts > 0.001 || (rainCount > 0 && frame.rain > 0));
    },
    dispose() {
      maskTexture?.dispose();
      pointsGeometry.dispose();
      pointsMaterial.dispose();
      quadGeometry.dispose();
      quadMaterial.dispose();
      points.removeFromParent();
      quads.removeFromParent();
    },
  };
}
