/**
 * M6.1: the light of the quest objects: a soft halo with motes rising out of it, sparks when a point was
 * used, and the ring (or the ripples) on the ground. Two draw calls for all objects together: camera
 * facing quads and flat quads, both animated in the shader. Additive like the waystone awakening.
 */
import {
  AdditiveBlending,
  Color,
  CustomBlending,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Vector3,
} from 'three';

export interface GlowSource {
  readonly x: number;
  /** Ground height. */
  readonly y: number;
  readonly z: number;
  /** The light is elsewhere than the ring (a sign on a wall): its own place, ground included. */
  readonly lightAt?: { readonly x: number; readonly y: number; readonly z: number };
  readonly color: string;
  readonly haloM: number;
  readonly haloY: number;
  /** Strength of the halo, 1 = full. */
  readonly halo: number;
  readonly ring: 'ring' | 'ripple';
  readonly ringM: number;
  readonly normal: Vector3;
  /** Scene time (s) at which it appeared, and at which it went out (null = it shines). */
  readonly bornS: number;
  readonly goneS: number | null;
  /** The point was used: sparks fly up. */
  readonly sparks: boolean;
  /** Under the hand of the character right now. */
  readonly active: boolean;
}

export const MOTES = 7;
export const SPARKS = 26;
/** Duration of the sparks and of the fading ring (s). */
export const GLOW_OUT_S = 1.3;
/** Buffers are made for this many objects at once. */
const ROOM_SOURCES = 8;
const RING_COLOR = new Color('#6ff0dd');

const KIND = { halo: 0, mote: 1, spark: 2 } as const;

const QUAD_VERTEX = /* glsl */ `
attribute vec3 iPlace;
attribute vec4 iKind; // kind, size, seed, strength
attribute vec2 iLife; // born, gone (< 0 = shines)
attribute vec3 iColor;
uniform float uTime;
uniform float uMotion;
varying vec2 vAt;
varying vec4 vLight;
float pick( float seed, float salt ) { return fract( sin( seed * 127.1 + salt * 311.7 ) * 43758.5453 ); }
void main() {
  vec3 at = iPlace;
  float size = iKind.y;
  float seed = iKind.z;
  float born = smoothstep( 0.0, 0.5, uTime - iLife.x );
  float gone = iLife.y < 0.0 ? 0.0 : clamp( ( uTime - iLife.y ) / ${GLOW_OUT_S.toFixed(2)}, 0.0, 1.0 );
  float light = iKind.w * born * ( 1.0 - smoothstep( 0.0, 0.5, gone ) );
  if ( iKind.x < 0.5 ) {
    light *= 0.86 + 0.14 * sin( uTime * 2.4 + seed * 6.28 ) * uMotion;
  } else if ( iKind.x < 1.5 ) {
    float t = fract( uTime * ( 0.16 + 0.1 * pick( seed, 1.0 ) ) + pick( seed, 2.0 ) );
    float turn = pick( seed, 3.0 ) * 6.2832 + uTime * ( 0.35 + 0.3 * pick( seed, 4.0 ) );
    float away = 0.25 + 0.55 * pick( seed, 5.0 );
    at += vec3( cos( turn ) * away, -0.5 + t * 1.75, sin( turn ) * away );
    light *= sin( t * 3.1416 ) * uMotion;
  } else {
    float t = gone;
    float turn = pick( seed, 3.0 ) * 6.2832 + t * 3.0;
    float away = 0.15 + ( 1.0 - pow( 1.0 - t, 3.0 ) ) * ( 0.5 + 1.1 * pick( seed, 5.0 ) );
    float rise = ( 1.0 - pow( 1.0 - t, 2.0 ) ) * ( 0.7 + 1.7 * pick( seed, 6.0 ) );
    at += vec3( cos( turn ) * away, rise - 0.2, sin( turn ) * away );
    light = iLife.y < 0.0 ? 0.0 : iKind.w * pow( 1.0 - t, 1.4 ) * step( 0.001, t ) * step( t, 0.999 );
  }
  vAt = position.xy * 2.0;
  vLight = vec4( iColor, light );
  vec4 mv = viewMatrix * modelMatrix * vec4( at, 1.0 );
  // Towards the camera, so the halo is not cut by the object it surrounds.
  if ( iKind.x < 0.5 ) mv.xyz *= 1.0 - min( size * 0.6, 1.2 ) / max( - mv.z, 2.0 );
  mv.xy += position.xy * 2.0 * size * step( 0.002, light );
  gl_Position = projectionMatrix * mv;
}
`;

const QUAD_FRAGMENT = /* glsl */ `
varying vec2 vAt;
varying vec4 vLight;
void main() {
  float r = dot( vAt, vAt );
  if ( r > 1.0 ) discard;
  float a = ( exp( - r * 5.0 ) - 0.0067 ) * vLight.a;
  gl_FragColor = vec4( vLight.rgb * a, 1.0 );
  #include <colorspace_fragment>
}
`;

const RING_VERTEX = /* glsl */ `
attribute vec4 iRowX;
attribute vec4 iRowY;
attribute vec4 iRowZ;
attribute vec3 iKind; // ripple, seed, strength
attribute vec2 iLife;
uniform float uTime;
varying vec2 vAt;
varying vec4 vState; // ripple, seed, light, gone
void main() {
  vAt = position.xy * 2.0;
  vec4 local = vec4( position.x, 0.0, position.y, 1.0 );
  vec4 world = vec4( dot( iRowX, local ), dot( iRowY, local ), dot( iRowZ, local ), 1.0 );
  float gone = iLife.y < 0.0 ? 0.0 : clamp( ( uTime - iLife.y ) / ${GLOW_OUT_S.toFixed(2)}, 0.0, 1.0 );
  vState = vec4( iKind.x, iKind.y, iKind.z * smoothstep( 0.0, 0.5, uTime - iLife.x ), gone );
  // A hand's breadth towards the camera: bumps of the ground do not cut the ring.
  vec4 mv = viewMatrix * modelMatrix * world;
  mv.xyz *= 1.0 - 0.35 / max( - mv.z, 2.0 );
  gl_Position = projectionMatrix * mv;
}
`;

const RING_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uMotion;
uniform vec3 uColor;
varying vec2 vAt;
varying vec4 vState;
float band( float r, float at, float width ) {
  float d = ( r - at ) / width;
  return exp( - d * d );
}
void main() {
  float r = length( vAt );
  if ( r >= 1.0 ) discard;
  float angle = atan( vAt.y, vAt.x );
  float light;
  // Bright grass would swallow the lines: the ground around them is a little darker.
  float shade = 0.0;
  if ( vState.x > 0.5 ) {
    light = 0.0;
    for ( int i = 0; i < 3; i ++ ) {
      float t = fract( uTime * 0.28 * uMotion + float( i ) / 3.0 + vState.y );
      light += band( r, 0.08 + t * 0.86, 0.022 + 0.02 * t ) * ( 1.0 - t ) * ( 1.0 - t ) * 1.5;
    }
    light += 0.16 * exp( - r * r * 7.0 );
  } else {
    // An inner line, and an outer one of eight dashes that walks around.
    float dash = smoothstep( 0.1, 0.3, 0.5 + 0.5 * cos( angle * 8.0 + uTime * 0.5 * uMotion ) );
    light = band( r, 0.66, 0.024 ) * 0.8 + band( r, 0.8, 0.032 ) * dash;
    light += 0.1 * smoothstep( 0.66, 0.0, r );
    shade = 0.5 * band( r, 0.73, 0.15 );
    light *= 0.88 + 0.12 * sin( uTime * 2.4 ) * uMotion;
  }
  // Used: the ring runs outwards.
  float wave = band( r, vState.w, 0.05 ) * ( 1.0 - vState.w ) * step( 0.001, vState.w ) * 1.6;
  light = light * ( 1.0 - smoothstep( 0.0, 0.3, vState.w ) ) + wave;
  shade *= 1.0 - smoothstep( 0.0, 0.3, vState.w );
  gl_FragColor = vec4( uColor * light * vState.z, min( 1.0, vState.z ) * shade );
  #include <colorspace_fragment>
}
`;

const additive = {
  transparent: true,
  depthWrite: false,
  blending: AdditiveBlending,
  fog: false,
} as const;

const UP = new Vector3(0, 1, 0);

export class QuestGlow {
  readonly group = new Group();
  private readonly time = { value: 0 };
  private readonly motion = { value: 1 };
  private readonly quads = new InstancedBufferGeometry();
  private readonly rings = new InstancedBufferGeometry();
  private readonly quadMesh: Mesh;
  private readonly ringMesh: Mesh;

  constructor() {
    this.group.name = 'quest-glow';
    const plane = new PlaneGeometry(1, 1);
    for (const geometry of [this.quads, this.rings]) {
      geometry.index = plane.index;
      geometry.setAttribute('position', plane.getAttribute('position'));
    }
    this.quadMesh = new Mesh(
      this.quads,
      new ShaderMaterial({
        name: 'quest:glow',
        uniforms: { uTime: this.time, uMotion: this.motion },
        vertexShader: QUAD_VERTEX,
        fragmentShader: QUAD_FRAGMENT,
        ...additive,
      }),
    );
    this.ringMesh = new Mesh(
      this.rings,
      new ShaderMaterial({
        name: 'quest:ring',
        uniforms: { uTime: this.time, uMotion: this.motion, uColor: { value: RING_COLOR } },
        vertexShader: RING_VERTEX,
        fragmentShader: RING_FRAGMENT,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
        ...additive,
        // Light is added, the shade under it taken away.
        blending: CustomBlending,
        blendSrc: OneFactor,
        blendDst: OneMinusSrcAlphaFactor,
      }),
    );
    for (const mesh of [this.quadMesh, this.ringMesh]) {
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      mesh.visible = false;
      this.group.add(mesh);
    }
  }

  /** `low` and reduced motion: halos and rings stand still, no motes. */
  setMotion(on: boolean): void {
    this.motion.value = on ? 1 : 0;
  }

  update(timeS: number): void {
    this.time.value = timeS;
  }

  /** Rewrites both layers; call it only when something changed. */
  setSources(sources: readonly GlowSource[]): void {
    this.quadMesh.visible = sources.length > 0;
    this.ringMesh.visible = sources.length > 0;
    if (sources.length === 0) return;
    const place: number[] = [];
    const kind: number[] = [];
    const life: number[] = [];
    const color: number[] = [];
    const tint = new Color();
    const quad = (source: GlowSource, type: number, size: number, seed: number, light: number) => {
      const at = source.lightAt ?? source;
      place.push(at.x, at.y + source.haloY, at.z);
      kind.push(type, size, seed, light);
      life.push(source.bornS, source.goneS ?? -1);
      color.push(tint.r, tint.g, tint.b);
    };
    const rows: [number[], number[], number[]] = [[], [], []];
    const ringKind: number[] = [];
    const ringLife: number[] = [];
    const matrix = new Matrix4();
    const turn = new Quaternion();
    for (const source of sources) {
      const strong = source.active ? 1.5 : 1;
      tint.set(source.color);
      quad(source, KIND.halo, source.haloM, (source.x * 0.37) % 1, 0.38 * source.halo * strong);
      for (let i = 0; i < MOTES; i += 1) {
        quad(source, KIND.mote, 0.045, (i + 0.5) / MOTES, 1.5 * strong);
      }
      if (source.sparks) {
        for (let i = 0; i < SPARKS; i += 1) quad(source, KIND.spark, 0.07, (i + 0.5) / SPARKS, 2.4);
      }
      const size = source.ringM * 2;
      matrix.compose(
        new Vector3(source.x, source.y + 0.05, source.z),
        turn.setFromUnitVectors(UP, source.normal),
        new Vector3(size, 1, size),
      );
      const e = matrix.elements;
      rows.forEach((row, i) => row.push(e[i]!, e[4 + i]!, e[8 + i]!, e[12 + i]!));
      ringKind.push(source.ring === 'ripple' ? 1 : 0, (source.z * 0.21) % 1, 0.8 * strong);
      ringLife.push(source.bornS, source.goneS ?? -1);
    }
    // One buffer per attribute, a bigger one only when the objects no longer fit.
    const write = (
      geometry: InstancedBufferGeometry,
      name: string,
      values: readonly number[],
      size: number,
    ) => {
      let attribute = geometry.getAttribute(name) as InstancedBufferAttribute | undefined;
      if (!attribute || attribute.array.length < values.length) {
        geometry.dispose();
        const room = Math.max(ROOM_SOURCES, sources.length) * (values.length / sources.length);
        attribute = new InstancedBufferAttribute(
          new Float32Array(Math.ceil(room / size) * size * 2),
          size,
        );
        geometry.setAttribute(name, attribute);
      }
      (attribute.array as Float32Array).set(values);
      attribute.needsUpdate = true;
    };
    write(this.quads, 'iPlace', place, 3);
    write(this.quads, 'iKind', kind, 4);
    write(this.quads, 'iLife', life, 2);
    write(this.quads, 'iColor', color, 3);
    this.quads.instanceCount = life.length / 2;
    write(this.rings, 'iRowX', rows[0], 4);
    write(this.rings, 'iRowY', rows[1], 4);
    write(this.rings, 'iRowZ', rows[2], 4);
    write(this.rings, 'iKind', ringKind, 3);
    write(this.rings, 'iLife', ringLife, 2);
    this.rings.instanceCount = sources.length;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const { geometry, material } of [this.quadMesh, this.ringMesh]) {
      geometry.dispose();
      (material as ShaderMaterial).dispose();
    }
  }
}
