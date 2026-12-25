/**
 * Ribbons of light: the trail of a weapon, a bolt on its way, a band that winds up round a body and a pillar. One strip of
 * triangles bent by the shader, one draw call for all.
 */
import { FX_RIBBONS } from '@ronnage/content-schema';
import { PlaneGeometry, ShaderMaterial } from 'three';
import { FxPool } from './pool';
import { FX_BLENDING, FX_CARRIED, FX_HEAD, type FxUniforms } from './shared';

export type RibbonDraw = (typeof FX_RIBBONS)[number];

export interface Ribbon {
  draw: RibbonDraw;
  /** Middle of a slash, foot of a pillar and of a helix, start of a bolt. */
  x: number;
  y: number;
  z: number;
  /** End of a bolt. */
  toX: number;
  toY: number;
  toZ: number;
  bornS: number;
  lifeS: number;
  outS: number;
  radiusM: number;
  widthM: number;
  heightM: number;
  /** Radians; `heading` like that of an entity. */
  sweep: number;
  tilt: number;
  heading: number;
  phase: number;
  seed: number;
  r: number;
  g: number;
  b: number;
  r2: number;
  g2: number;
  b2: number;
  strength: number;
  solid: number;
  /** Index of who carries it, 0 = it stays. */
  carrier: number;
}

const HELD_S = 1e6;
const STEPS = 28;

const VERTEX = /* glsl */ `
${FX_HEAD}
${FX_CARRIED}
attribute vec4 i0; // place, born
attribute vec4 i1; // end of a bolt, life
attribute vec4 i2; // radius, width, height, sweep
attribute vec4 i3; // light colour, strength
attribute vec4 i4; // deep colour, solid
attribute vec4 i5; // drawing, seed, heading, tilt
attribute vec4 i6; // phase, fading out, who carries it
varying vec2 vAt; // along 0-1, across -1 to 1
flat varying vec4 vLook; // drawing, seed, age, share of its life
flat varying vec4 vLight;
flat varying vec4 vDeep;
flat varying vec2 vRun; // head of a slash, light
void main() {
  float age = uTime - i0.w;
  if ( age < 0.0 || age >= i1.w ) {
    gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 );
    return;
  }
  float t = age / i1.w;
  vec3 place = i0.xyz + uCarried[ int( i6.z ) ];
  float along = position.x + 0.5;
  float across = position.y * 2.0;
  float kind = i5.x;
  float head = 1.0;
  vec4 mv;
  if ( kind < 0.5 ) { // slash: an arc in front of the one who strikes, tilted round his view
    head = 1.0 - pow( 1.0 - min( t / 0.55, 1.0 ), 2.0 );
    float a = i6.x + i2.w * ( along - 0.5 );
    float taper = sin( 3.1416 * clamp( along, 0.02, 0.98 ) );
    float reach = i2.x + i2.y * 0.5 * ( across - 1.0 ) * taper;
    vec3 local = vec3( sin( a ) * reach, 0.0, cos( a ) * reach );
    float st = sin( i5.w );
    float ct = cos( i5.w );
    // Its low end stays over the ground.
    float rise = st * local.x;
    local = vec3( ct * local.x, rise < 0.0 ? rise * 0.5 : rise, local.z );
    float sh = sin( i5.z );
    float ch = cos( i5.z );
    vec3 at = place + vec3( ch * local.x + sh * local.z, local.y, - sh * local.x + ch * local.z );
    mv = viewMatrix * vec4( at, 1.0 );
  } else if ( kind < 1.5 ) { // bolt: its tail catches up once the head is there
    float fly = i1.w - i6.y;
    head = min( age / fly, 1.0 );
    float tail = clamp( ( age - fly * 0.42 ) / fly, 0.0, 1.0 );
    float u = mix( tail, head, along );
    vec3 way = i1.xyz - place;
    vec3 at = place + way * u;
    float bow = 4.0 * u * ( 1.0 - u );
    at.y += i2.z * bow;
    // A braid: ribbons with another phase wind round the way.
    float wind = i6.x + u * i2.w;
    vec3 flat_ = normalize( vec3( - way.z, 0.001, way.x ) );
    at += ( flat_ * cos( wind ) + vec3( 0.0, 1.0, 0.0 ) * sin( wind ) ) * i2.x * bow * ( 1.0 - along * along );
    mv = viewMatrix * vec4( at, 1.0 );
    vec2 dir = ( viewMatrix * vec4( way, 0.0 ) ).xy;
    dir = length( dir ) > 0.001 ? normalize( dir ) : vec2( 1.0, 0.0 );
    // Round in front, thin behind.
    float nose = max( along - 0.78, 0.0 ) / 0.22;
    float thick = i2.y * ( 0.12 + 0.88 * along * along ) * sqrt( max( 1.0 - nose * nose, 0.0 ) );
    mv.xy += vec2( - dir.y, dir.x ) * across * thick * 0.5;
  } else if ( kind < 2.5 ) { // helix: a band that climbs
    float climb = min( t * 1.5, 1.0 );
    float low = max( t * 1.5 - 0.6, 0.0 ) / 0.9;
    float u = mix( low, climb, along );
    float a = i6.x + u * i2.w;
    float reach = i2.x * ( 1.0 - 0.35 * u );
    float wide = i2.y * sin( 3.1416 * along ) * sin( 3.1416 * along );
    vec3 at = place + vec3( cos( a ) * reach, u * i2.z + across * wide * 0.5, sin( a ) * reach );
    mv = viewMatrix * vec4( at, 1.0 );
  } else { // pillar: turns to the camera round its own axis
    float rise = 1.0 - pow( 1.0 - min( age / 0.35, 1.0 ), 3.0 );
    vec3 at = place + vec3( 0.0, along * i2.z * rise, 0.0 );
    mv = viewMatrix * vec4( at, 1.0 );
    vec2 up = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xy + vec2( 0.0, 0.0001 ) );
    mv.xy += vec2( up.y, - up.x ) * across * i2.y * 0.5 * ( 1.0 + 0.5 * exp( - along * 14.0 ) );
  }
  vAt = vec2( along, across );
  vLook = vec4( kind, i5.y, age, t );
  vRun = vec2( head, i6.y > 0.0 ? min( ( i1.w - age ) / i6.y, 1.0 ) : 1.0 );
  vLight = vec4( i3.rgb * i3.w * uGain, 1.0 );
  vDeep = vec4( i4.rgb * i3.w * uGain, i4.w );
  gl_Position = projectionMatrix * mv;
}
`;

const FRAGMENT = /* glsl */ `
${FX_HEAD}
varying vec2 vAt;
flat varying vec4 vLook;
flat varying vec4 vLight;
flat varying vec4 vDeep;
flat varying vec2 vRun;
void main() {
  float kind = vLook.x;
  float u = vAt.x;
  float v = vAt.y;
  float bright;
  float deep;
  if ( kind < 0.5 ) { // slash
    float behind = vRun.x - u;
    if ( behind < 0.0 ) discard;
    float tail = ( 1.0 - smoothstep( 0.0, 0.75, behind ) );
    float fade = 1.0 - smoothstep( 0.45, 1.0, vLook.w );
    float side = v * 0.5 + 0.5;
    // The blade: a point in front, wider behind it, never a blunt edge.
    float inner = 1.0 - smoothstep( 0.0, 0.3, behind );
    float blade = smoothstep( inner - 0.04, inner + 0.3, side ) * smoothstep( 0.0, 0.03, behind );
    // Threads of air along the way of the weapon.
    float streak = 0.4 + 0.6 * fxNoise( vec2( u * 3.0, side * 15.0 + vLook.y * 30.0 ) );
    bright = smoothstep( 0.86, 0.975, side ) * ( 1.0 - smoothstep( 0.985, 1.0, side ) ) * smoothstep( 0.0, 0.05, behind ) * tail * fade;
    deep = blade * pow( side, 4.0 ) * tail * tail * fade * streak * 0.7;
  } else if ( kind < 1.5 ) { // bolt
    float core = exp( - v * v * 14.0 );
    float halo = exp( - v * v * 3.2 ) - 0.04;
    float flow = 0.7 + 0.3 * fxNoise( vec2( u * 9.0 - vLook.z * 30.0, v * 2.0 + vLook.y * 9.0 ) );
    bright = core * smoothstep( 0.35, 1.0, u ) * 1.3 * vRun.y;
    deep = max( halo, 0.0 ) * u * flow * vRun.y;
  } else if ( kind < 2.5 ) { // helix
    float core = exp( - v * v * 9.0 );
    float ends = smoothstep( 0.0, 0.25, u ) * ( 1.0 - smoothstep( 0.8, 1.0, u ) );
    float fade = 1.0 - smoothstep( 0.6, 1.0, vLook.w );
    bright = core * smoothstep( 0.6, 0.95, u ) * ends * fade;
    deep = ( 1.0 - v * v ) * ends * ( 0.35 + 0.65 * u ) * fade * 0.8;
  } else { // pillar
    float soft = exp( - v * v * 5.0 ) - 0.0067;
    float core = exp( - v * v * 46.0 );
    float stream = 0.45 + 0.55 * fxNoise( vec2( v * 7.0 + vLook.y * 20.0, u * 7.0 - vLook.z * 1.9 ) );
    // Its foot fades into the ground instead of ending in a straight edge.
    float high = pow( 1.0 - u, 1.7 ) * smoothstep( 0.0, 0.07, u );
    float foot = 1.0 + 1.2 * exp( - u * 16.0 );
    bright = core * high * ( 0.4 + 0.6 * stream ) * vRun.y * 0.45;
    deep = soft * high * stream * foot * vRun.y * 0.75;
  }
  vec3 color = vLight.rgb * bright + vDeep.rgb * deep;
  float cover = clamp( ( bright + deep ) * vDeep.a, 0.0, 1.0 );
  if ( cover + color.r + color.g + color.b < 0.006 ) discard;
  gl_FragColor = vec4( color, cover );
  #include <colorspace_fragment>
}
`;

export class Ribbons {
  private readonly pool: FxPool;

  constructor(capacity: number, uniforms: FxUniforms) {
    this.pool = new FxPool(
      capacity,
      7,
      new PlaneGeometry(1, 1, STEPS, 1),
      new ShaderMaterial({
        name: 'fx:ribbons',
        uniforms: { ...uniforms },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        side: 2,
        ...FX_BLENDING,
      }),
      5,
    );
  }

  get mesh(): FxPool['mesh'] {
    return this.pool.mesh;
  }

  get busy(): boolean {
    return this.pool.busy;
  }

  get count(): number {
    return this.pool.count;
  }

  add(w: Ribbon, nowS: number): number {
    const { pool } = this;
    const lifeS = Number.isFinite(w.lifeS) ? w.lifeS : HELD_S;
    const at = pool.take(nowS, w.bornS + lifeS);
    pool.set(at, 0, w.x, w.y, w.z, w.bornS);
    pool.set(at, 1, w.toX, w.toY, w.toZ, lifeS);
    pool.set(at, 2, w.radiusM, w.widthM, w.heightM, w.sweep);
    pool.set(at, 3, w.r, w.g, w.b, w.strength);
    pool.set(at, 4, w.r2, w.g2, w.b2, w.solid);
    pool.set(at, 5, FX_RIBBONS.indexOf(w.draw), w.seed, w.heading, w.tilt);
    pool.set(at, 6, w.phase, w.outS, w.carrier, 0);
    return at;
  }

  /** One that lasts goes out now. */
  release(place: number, nowS: number, outS: number): void {
    const { pool } = this;
    const lifeS = Math.max(nowS - pool.get(place, 0, 3), 0) + outS;
    pool.set(place, 1, pool.get(place, 1, 0), pool.get(place, 1, 1), pool.get(place, 1, 2), lifeS);
    pool.set(place, 6, pool.get(place, 6, 0), outS, pool.get(place, 6, 2), 0);
    pool.end(place, pool.get(place, 0, 3) + lifeS);
  }

  update(nowS: number): void {
    this.pool.update(nowS);
  }

  clear(): void {
    this.pool.clear();
  }

  dispose(): void {
    this.pool.dispose();
  }
}
