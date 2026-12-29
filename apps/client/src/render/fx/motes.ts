/**
 * Motes: small pictures that face the camera and move by themselves (thrown out, pulled down, gathered in, turned round their
 * middle). One draw call for all of them.
 */
import { FX_MOTES } from '@ronnage/content-schema';
import { PlaneGeometry, ShaderMaterial } from 'three';
import { FxPool } from './pool';
import { FX_BLENDING, FX_CARRIED, FX_HEAD, FX_RUNE, type FxUniforms } from './shared';

export type MoteDraw = (typeof FX_MOTES)[number];

/** What one mote is told when it is born; metres, seconds, radians. The object is used again for the next. */
export interface Mote {
  /** Middle it moves round. */
  x: number;
  y: number;
  z: number;
  bornS: number;
  /** Where it starts from the middle. */
  dx: number;
  dz: number;
  vx: number;
  vy: number;
  vz: number;
  lifeS: number;
  gravity: number;
  drag: number;
  swirl: number;
  /** Comes from `dx`, `vy` (as height), `dz` into the middle. */
  gathers: boolean;
  size0: number;
  size1: number;
  draw: MoteDraw;
  seed: number;
  r: number;
  g: number;
  b: number;
  strength: number;
  solid: number;
  /** Lit by the day (dust, stone), not shining. */
  lit: boolean;
  /** It never falls below this. */
  groundY: number;
  /** Index of who carries it, 0 = it stays where it was born. */
  carrier: number;
}

const VERTEX = /* glsl */ `
${FX_HEAD}
${FX_CARRIED}
attribute vec4 i0; // middle, born
attribute vec4 i1; // velocity (gathers: y = height it starts at), life
attribute vec4 i2; // gravity, drag, swirl, gathers
attribute vec4 i3; // size at birth, at the end, drawing, seed
attribute vec4 i4; // colour times strength, solid (below 0 = lit by the day)
attribute vec4 i5; // start from the middle x, z, ground, who carries it
varying vec2 vAt;
varying vec4 vColor;
flat varying vec3 vLook; // drawing, seed, share of its life
varying float vHigh; // of smoke: over the ground, in sizes
void main() {
  float age = uTime - i0.w;
  float t = age / i1.w;
  if ( age < 0.0 || t >= 1.0 ) {
    gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 );
    return;
  }
  vec3 off;
  float turn;
  vec3 speed = i1.xyz;
  if ( i2.w > 0.5 ) {
    float left = ( 1.0 - t ) * ( 1.0 - t * 0.4 );
    off = vec3( i5.x, i1.y, i5.y ) * left;
    turn = i2.z * t;
    speed = - off;
  } else {
    float run = i2.y > 0.0 ? ( 1.0 - exp( - i2.y * age ) ) / i2.y : age;
    off = vec3( i5.x, 0.0, i5.y ) + i1.xyz * run;
    off.y -= 0.5 * i2.x * age * age;
    turn = i2.z * age;
    speed = i1.xyz * exp( - i2.y * age ) - vec3( 0.0, i2.x * age, 0.0 );
  }
  float s = sin( turn );
  float c = cos( turn );
  off.xz = vec2( c * off.x - s * off.z, s * off.x + c * off.z );
  speed.xz = vec2( c * speed.x - s * speed.z, s * speed.x + c * speed.z );
  vec3 carried = uCarried[ int( i5.w ) ];
  vec3 at = i0.xyz + carried + off;
  float size = mix( i3.x, i3.y, t );
  at.y = max( at.y, i5.z + carried.y + size * 0.3 );
  vec4 mv = viewMatrix * vec4( at, 1.0 );
  vHigh = 1.0;
  vec2 corner = position.xy * 2.0;
  vAt = corner;
  float kind = i3.z;
  if ( kind > 0.5 && kind < 1.5 ) {
    // A spark is drawn along its way on the screen.
    vec2 way = ( viewMatrix * vec4( speed, 0.0 ) ).xy;
    float fast = length( way );
    vec2 along = fast > 0.05 ? way / fast : vec2( 0.0, 1.0 );
    float longer = 1.0 + min( fast * 0.9, 5.0 );
    mv.xy += ( along * corner.y * longer + vec2( along.y, - along.x ) * corner.x * 0.6 ) * size;
  } else {
    float spin = kind > 3.5 && kind < 5.5 ? ( i3.w - 0.5 ) * age * 14.0 + i3.w * 6.28 : ( i3.w - 0.5 ) * 0.7;
    if ( kind > 5.5 ) spin = 0.0;
    // Something thrown tumbles on its way.
    if ( kind > 7.5 ) spin = age * 9.0;
    float ss = sin( spin );
    float cc = cos( spin );
    vec2 turned = vec2( cc * corner.x - ss * corner.y, ss * corner.x + cc * corner.y );
    // A leaf turns its edge now and then.
    if ( kind > 4.5 && kind < 5.5 ) turned.x *= 0.35 + 0.65 * abs( cos( age * ( 2.0 + 3.0 * i3.w ) + i3.w * 9.0 ) );
    mv.xy += turned * size;
    // Rows of the view matrix: how much its x and y lead upwards in the world.
    vHigh = ( at.y - i5.z - carried.y ) / max( size, 0.01 ) + dot( vec2( viewMatrix[ 1 ][ 0 ], viewMatrix[ 1 ][ 1 ] ), turned );
    // Large soft things come towards the camera, so the body in them does not cut them.
    if ( kind < 0.5 || ( kind > 6.5 && kind < 7.5 ) ) mv.xyz *= 1.0 - min( size * 0.7, 1.0 ) / max( - mv.z, 2.0 );
  }
  float solid = i4.w;
  vec3 color = i4.rgb;
  if ( solid < 0.0 ) {
    // Paint: it gives as much as it covers.
    solid = - solid;
    color *= uDay * solid;
  } else color *= uGain;
  vColor = vec4( color, solid );
  vLook = vec3( kind, i3.w, t );
  gl_Position = projectionMatrix * mv;
}
`;

const FRAGMENT = /* glsl */ `
${FX_HEAD}
${FX_RUNE}
varying vec2 vAt;
varying vec4 vColor;
flat varying vec3 vLook;
varying float vHigh;
void main() {
  float r2 = dot( vAt, vAt );
  float kind = vLook.x;
  float t = vLook.z;
  float in_ = smoothstep( 0.0, 0.12, t );
  float light = 0.0;
  float cover = 1.0;
  if ( kind < 0.5 ) { // glow
    light = ( 0.32 * ( exp( - r2 * 3.6 ) - 0.027 ) + 0.95 * exp( - r2 * 11.0 ) ) * in_ * ( 1.0 - t * t );
  } else if ( kind < 1.5 ) { // spark
    // A hot head and a tail that thins out behind it.
    float head = vAt.y * 0.5 + 0.5;
    float wide = 0.18 + 0.82 * head;
    float across = vAt.x / wide;
    light = max( 1.0 - across * across, 0.0 ) * head * head * ( 1.0 - smoothstep( 0.86, 1.0, head ) ) * ( 1.0 - t * t ) * 1.5;
    light *= 1.0 + 1.6 * exp( - across * across * 5.0 ) * smoothstep( 0.45, 0.8, head );
  } else if ( kind < 2.5 ) { // rune
    vec2 rune = fxRune( floor( vLook.y * 15.99 ), vAt * 0.5 + 0.5 );
    light = ( rune.x + rune.y * 0.45 ) * in_ * ( 1.0 - smoothstep( 0.55, 1.0, t ) );
  } else if ( kind < 3.5 ) { // smoke
    float puff = fxNoise( vAt * 1.7 + vLook.y * 37.0 + vec2( 0.0, - t * 1.2 ) );
    // However far a puff bulges, it is gone before the edge of its square.
    light = ( 1.0 - smoothstep( 0.1, 1.0, sqrt( r2 ) + ( puff - 0.5 ) * 0.7 + t * 0.35 ) ) * ( 1.0 - smoothstep( 0.6, 1.0, r2 ) ) * in_ * ( 1.0 - t );
    // It thins out towards the ground instead of being cut off by it.
    light *= smoothstep( 0.0, 0.55, vHigh );
  } else if ( kind < 4.5 ) { // chip
    vec2 p = abs( vAt );
    float shape = step( p.x * 0.9 + p.y * 1.25 + 0.3 * vAt.x * vAt.y, 0.72 );
    light = shape * ( 0.62 + 0.5 * step( vAt.x * 0.6, vAt.y ) ) * ( 1.0 - smoothstep( 0.72, 1.0, t ) );
    cover = light;
  } else if ( kind < 5.5 ) { // leaf
    float w = 0.52 * ( 1.0 - vAt.y * vAt.y );
    float shape = 1.0 - smoothstep( w - 0.12, w, abs( vAt.x ) );
    light = shape * ( 0.75 + 0.4 * ( 1.0 - smoothstep( 0.0, 0.1, abs( vAt.x ) ) ) ) * in_ * ( 1.0 - smoothstep( 0.6, 1.0, t ) );
  } else if ( kind < 6.5 ) { // glint
    float cross_ = exp( - abs( vAt.x ) * 24.0 - abs( vAt.y ) * 3.4 ) + exp( - abs( vAt.y ) * 24.0 - abs( vAt.x ) * 4.2 );
    light = ( cross_ * 0.9 + 0.8 * exp( - r2 * 60.0 ) + 0.14 * exp( - r2 * 6.0 ) ) * ( 1.0 - smoothstep( 0.5, 1.0, r2 ) ) * sin( 3.1416 * sqrt( t ) );
  } else if ( kind < 7.5 ) { // shell
    float r = sqrt( r2 );
    float rim = ( pow( r, 14.0 ) + 0.06 * r * r * r ) * ( 1.0 - smoothstep( 0.95, 1.0, r ) );
    float sweep = fxBand( vAt.y * 0.5 + 0.5, t * 1.7 - 0.2, 0.16 );
    // Six-sided cells, bent like a ball; they show where the light passes.
    vec2 ball = vAt * ( 1.0 + 0.55 * r2 ) * 3.4;
    vec2 step_ = vec2( 1.0, 1.7320508 );
    vec2 one = mod( ball, step_ ) - step_ * 0.5;
    vec2 two = mod( ball + step_ * 0.5, step_ ) - step_ * 0.5;
    vec2 cell = abs( dot( one, one ) < dot( two, two ) ? one : two );
    float net = smoothstep( 0.43, 0.49, max( cell.x, dot( cell, vec2( 0.5, 0.8660254 ) ) ) ) * ( 1.0 - smoothstep( 0.9, 0.99, r ) );
    light = ( rim * 0.95 + net * ( 0.04 + 0.6 * sweep ) + 0.05 * sweep * step( r, 0.98 ) ) * in_ * ( 1.0 - smoothstep( 0.5, 1.0, t ) );
  } else { // bread: an oval crust, lighter above, with two cuts
    float inside = 1.0 - smoothstep( 0.86, 0.98, length( vAt * vec2( 1.0, 1.45 ) ) );
    float cut = 1.0 - smoothstep( 0.05, 0.13, abs( abs( vAt.x - vAt.y * 0.5 ) - 0.27 ) );
    light = inside * ( 0.66 + 0.4 * vAt.y + 0.5 * cut * step( abs( vAt.y ), 0.42 ) );
    cover = inside / max( light, 0.05 );
  }
  if ( light < 0.004 ) discard;
  float alpha = min( 1.0, light * vColor.a * cover );
  // What covers is its own colour, not light on top of it.
  gl_FragColor = vec4( vColor.rgb * light, alpha );
  #include <colorspace_fragment>
}
`;

export class Motes {
  private readonly pool: FxPool;

  constructor(capacity: number, uniforms: FxUniforms) {
    this.pool = new FxPool(
      capacity,
      6,
      new PlaneGeometry(1, 1),
      new ShaderMaterial({
        name: 'fx:motes',
        uniforms: { ...uniforms },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        ...FX_BLENDING,
      }),
      6,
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

  add(m: Mote, nowS: number): void {
    const { pool } = this;
    const at = pool.take(nowS, m.bornS + m.lifeS);
    pool.set(at, 0, m.x, m.y, m.z, m.bornS);
    pool.set(at, 1, m.vx, m.vy, m.vz, m.lifeS);
    pool.set(at, 2, m.gravity, m.drag, m.swirl, m.gathers ? 1 : 0);
    pool.set(at, 3, m.size0, m.size1, FX_MOTES.indexOf(m.draw), m.seed);
    const s = m.strength;
    pool.set(at, 4, m.r * s, m.g * s, m.b * s, m.lit ? -Math.max(m.solid, 0.01) : m.solid);
    pool.set(at, 5, m.dx, m.dz, m.groundY, m.carrier);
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
