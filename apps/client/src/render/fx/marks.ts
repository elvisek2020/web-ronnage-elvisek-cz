/**
 * Marks: light, runes and cracks on the ground. A grid laid on the ground at twenty-five places, one draw call for all. The drawings of `ZONE` are announced attacks (R2 „Souboje a Popeláři“): an area that fills up.
 */
import { FX_MARKS } from '@ronnage/content-schema';
import { PlaneGeometry, ShaderMaterial } from 'three';
import { FxPool } from './pool';
import { FX_BLENDING, FX_HEAD, FX_RUNE, type FxUniforms } from './shared';

export type MarkDraw = (typeof FX_MARKS)[number];

/** Shape of an announced attack; metres and degrees, `heading` of the mark is its axis. */
export type ZoneShape =
  | { readonly kind: 'circle'; readonly r: number }
  | { readonly kind: 'cone'; readonly r: number; readonly deg: number }
  | { readonly kind: 'line'; readonly len: number; readonly w: number }
  | { readonly kind: 'ring'; readonly inner: number; readonly r: number };

export interface Mark {
  x: number;
  y: number;
  z: number;
  radiusM: number;
  bornS: number;
  /** Infinity = until `release`. */
  lifeS: number;
  outS: number;
  writeS: number;
  draw: MarkDraw | 'zone';
  /** Radians, 0 = +z like the heading of an entity. */
  heading: number;
  spin: number;
  seed: number;
  r: number;
  g: number;
  b: number;
  r2: number;
  g2: number;
  b2: number;
  strength: number;
  solid: number;
}

/** Longer than any visit: a mark that waits for its `release`. */
const HELD_S = 1e6;
const ZONE = FX_MARKS.length;
const ZONE_KINDS = { circle: 0, cone: 1, line: 2, ring: 3 } as const;
/** The ground is asked at the crossings of a net of 5 x 5, the one in the middle is the place of the mark. */
const NET = 5;
const NET_HALF = (NET - 1) / 2;
const NET_MIDDLE = (NET * NET - 1) / 2;
/** First vec4 of the heights, four crossings in each; the shape of an announced attack comes after them. */
const NET_AT = 5;
const SHAPE_AT = NET_AT + (NET * NET - 1) / 4;
const NET_HEIGHTS = Array.from({ length: NET * NET }, (_, i) => {
  if (i === NET_MIDDLE) return '0.0';
  const at = i < NET_MIDDLE ? i : i - 1;
  return `i${NET_AT + Math.floor(at / 4)}.${'xyzw'[at % 4]}`;
}).join(', ');
/** Hills beside a path must not lift a mark into the air. */
const RIM_MAX = 0.9;

const VERTEX = /* glsl */ `
${FX_HEAD}
attribute vec4 i0; // middle, radius
attribute vec4 i1; // born, life, fading out, writing
attribute vec4 i2; // light colour, strength
attribute vec4 i3; // deep colour, solid
attribute vec4 i4; // drawing, seed, heading, spin
attribute vec4 i5; // the ground at the crossings of the net, i5 to i10
attribute vec4 i6;
attribute vec4 i7;
attribute vec4 i8;
attribute vec4 i9;
attribute vec4 i10;
attribute vec4 i${SHAPE_AT}; // shape of an announced attack
varying vec2 vAt;
flat varying vec4 vLook; // drawing, seed, age, radius
flat varying vec3 vRun; // written share, light, share of its life
flat varying vec4 vLight;
flat varying vec4 vDeep;
flat varying vec4 vShape;
void main() {
  float age = uTime - i1.x;
  if ( age < 0.0 || age >= i1.y ) {
    gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 );
    return;
  }
  vec2 p = position.xy * 2.0;
  float ground[ ${NET * NET} ] = float[ ${NET * NET} ]( ${NET_HEIGHTS} );
  vec2 net = ( p * 0.5 + 0.5 ) * ${(NET - 1).toFixed(1)};
  vec2 cell = min( floor( net ), ${(NET - 2).toFixed(1)} );
  vec2 inside = net - cell;
  int at = int( cell.y ) * ${NET} + int( cell.x );
  float lift = mix( mix( ground[ at ], ground[ at + 1 ], inside.x ), mix( ground[ at + ${NET} ], ground[ at + ${NET + 1} ], inside.x ), inside.y );
  vec4 mv = viewMatrix * vec4( i0.x + p.x * i0.w, i0.y + 0.05 + lift, i0.z + p.y * i0.w, 1.0 );
  // A hand towards the camera: bumps and grass do not cut the lines.
  mv.xyz *= 1.0 - 0.3 / max( - mv.z, 2.0 );
  gl_Position = projectionMatrix * mv;
  float turn = i4.z + i4.w * age;
  float ss = sin( turn );
  float cc = cos( turn );
  // y of the drawing = the heading.
  vAt = vec2( cc * p.x - ss * p.y, ss * p.x + cc * p.y );
  vLook = vec4( i4.x, i4.y, age, i0.w );
  float written = i1.w > 0.0 ? min( age / i1.w, 1.0 ) : 1.0;
  float left = i1.z > 0.0 ? min( ( i1.y - age ) / i1.z, 1.0 ) : 1.0;
  vRun = vec3( written, left, min( age / i1.y, 1.0 ) );
  vLight = vec4( i2.rgb * i2.w * uGain, i2.w );
  vDeep = vec4( i3.rgb * i2.w * uGain, i3.w );
  vShape = i${SHAPE_AT};
}
`;

const FRAGMENT = /* glsl */ `
${FX_HEAD}
${FX_RUNE}
varying vec2 vAt;
flat varying vec4 vLook;
flat varying vec3 vRun;
flat varying vec4 vLight;
flat varying vec4 vDeep;
flat varying vec4 vShape;
const float TURN = 6.2831853;
// A thin line with a soft light around it.
float line( float at, float middle, float width ) { return fxBand( at, middle, width ) + 0.28 * fxBand( at, middle, width * 5.0 ); }
void main() {
  vec2 p = vAt;
  float r = length( p );
  float kind = vLook.x;
  if ( r >= 1.0 && kind < ${ZONE.toFixed(1)} - 0.5 ) discard;
  float seed = vLook.y;
  float age = vLook.z;
  float written = vRun.x;
  float left = vRun.y;
  float share = vRun.z;
  float angle = atan( p.x, p.y );
  float round_ = angle / TURN + 0.5;
  float bright = 0.0; // of the light colour
  float deep = 0.0;
  float dark = 0.0; // takes light away without giving any
  if ( kind < 0.5 ) { // flash
    float rays = 0.7 + 0.3 * fxNoise( p / max( r, 0.001 ) * 3.0 + seed * 30.0 );
    float fade = ( 1.0 - share ) * ( 1.0 - share );
    bright = exp( - r * r * ( 9.0 + 14.0 * share ) ) * fade;
    deep = ( 1.0 - smoothstep( 0.0, rays, r ) ) * fade * 0.55;
  } else if ( kind < 2.5 ) { // runes, plates
    float go = written * 1.06;
    float drawn = 1.0 - smoothstep( go - 0.06, go, round_ );
    // The first stroke begins softly; once the round is closed there is no seam.
    drawn *= max( smoothstep( 0.0, 0.05, round_ ), smoothstep( 0.92, 1.0, written ) );
    // The place where it is being written: a spark on the two lines.
    float pen = written < 1.0 ? smoothstep( go - 0.09, go - 0.02, round_ ) * drawn : 0.0;
    float w = 0.012 + 0.01 / vLook.w;
    deep = line( r, 0.965, w ) * drawn;
    float inner = line( r, 0.68, w * 0.8 ) * drawn;
    deep += inner * 0.8;
    if ( kind < 1.5 ) {
      float cell = round_ * 16.0;
      float number = floor( cell );
      vec2 rune = fxRune( floor( fxHash( vec2( number, seed * 91.0 ) ) * 15.99 ), vec2( ( fract( cell ) - 0.5 ) * 1.25 + 0.5, ( r - 0.72 ) / 0.2 ) );
      float beat = 0.72 + 0.28 * sin( age * 3.4 + number * 2.1 );
      bright = ( rune.x * beat + rune.y * 0.3 ) * drawn;
      // Two triangles inside, thinner than the rest.
      float three = abs( mod( angle + TURN / 6.0, TURN / 3.0 ) - TURN / 6.0 );
      float other = abs( mod( angle + TURN / 3.0, TURN / 3.0 ) - TURN / 6.0 );
      float star = line( r * cos( three ), 0.335, w * 0.6 ) * step( r, 0.68 ) + line( r * cos( other ), 0.335, w * 0.6 ) * step( r, 0.68 );
      deep += star * 0.42 * smoothstep( 0.35, 1.0, written );
    } else {
      // Eight plates of a shield with their rivets.
      float cell = round_ * 8.0;
      float gap = abs( fract( cell ) - 0.5 );
      float plate = ( 1.0 - smoothstep( 0.42, 0.45, gap ) ) * smoothstep( 0.72, 0.745, r ) * ( 1.0 - smoothstep( 0.9, 0.925, r ) );
      float edge = plate * ( 1.0 - smoothstep( 0.0, 0.05, min( 0.45 - gap, min( r - 0.72, 0.925 - r ) ) ) );
      float rivet = exp( - pow( length( vec2( ( fract( cell ) - 0.5 ) * r * 0.785, r - 0.822 ) ) / 0.022, 2.0 ) );
      bright = ( edge * 0.8 + rivet ) * drawn;
      deep += plate * 0.3 * drawn;
      dark = plate * 0.25 * drawn;
    }
    bright += pen * ( line( r, 0.965, w * 1.4 ) + line( r, 0.68, w * 1.2 ) ) * 0.6;
    deep += pen * smoothstep( 0.66, 0.72, r ) * 0.16;
    bright += pen * fxBand( round_, go - 0.03, 0.012 ) * smoothstep( 0.66, 0.72, r ) * 0.7;
    deep += 0.1 * ( 1.0 - smoothstep( 0.0, 0.98, r ) ) * written;
    // A breath of shade under the writing: light alone is not seen on a bright pavement.
    dark = max( dark, ( 0.12 + 0.2 * smoothstep( 0.6, 0.7, r ) * ( 1.0 - smoothstep( 0.94, 1.0, r ) ) ) * drawn );
    // It ends by crumbling, not by going dim as a whole.
    float crumb = fxNoise( p * 9.0 + seed * 20.0 );
    float keep = smoothstep( 0.0, 0.35, left * 1.35 - crumb );
    bright *= keep;
    deep *= keep;
    dark *= keep;
  } else if ( kind < 3.5 ) { // wave
    float at = 0.12 + 0.86 * ( 1.0 - pow( 1.0 - share, 2.4 ) );
    float ragged = at;
    float behind = smoothstep( ragged - 0.34, ragged, r ) * step( r, ragged );
    float crest = smoothstep( ragged - 0.07, ragged - 0.012, r ) * ( 1.0 - smoothstep( ragged - 0.012, ragged + 0.02, r ) );
    float power = pow( 1.0 - share, 1.6 );
    // Noise round a circle, so there is no seam at the back.
    vec2 rim = p / max( r, 0.001 );
    float rays = fxNoise( rim * 11.0 + seed * 31.0 ) * 0.55 + fxNoise( rim * 4.0 + seed * 17.0 ) * 0.45;
    bright = crest * power * rays * rays * 1.1;
    deep = ( behind * behind * ( 0.12 + 1.1 * rays * rays ) + crest * 0.45 ) * power * 0.8;
  } else if ( kind < 4.5 ) { // cracks
    float reach = 1.0 - pow( 1.0 - min( age * 7.0, 1.0 ), 2.0 );
    float crack = 0.0;
    float ember = 0.0; // what glows down in it
    float heat = 0.0;
    for ( int i = 0; i < 2; i ++ ) {
      float k = float( i );
      float count = 7.0 + k * 6.0;
      float cell = ( round_ + k * 0.037 ) * count;
      float number = mod( floor( cell ), count );
      float own = seed * 41.0 + number * 7.0 + k * 90.0;
      // Broken, not grown: straight pieces with corners, each crack its own.
      float bend = ( fxJag( r * 6.0, own ) - 0.5 ) * 0.62 + ( fxJag( r * 15.0, own + 3.0 ) - 0.5 ) * 0.2;
      float len = ( 0.45 + 0.55 * fxHash( vec2( number, seed * 7.0 + k ) ) ) * ( k < 0.5 ? 1.0 : 0.6 );
      float thin = max( 1.0 - r / len, 0.0 );
      // Thin where they meet: a star of cracks, not a blot.
      float wide = 0.006 + 0.03 * thin * smoothstep( 0.0, 0.4, r );
      float d = abs( fract( cell ) - 0.5 - bend * smoothstep( 0.0, 0.2, r ) ) * r * TURN / count;
      float there = step( r, len * reach );
      crack = max( crack, ( 1.0 - smoothstep( wide * 0.45, wide, d ) ) * there );
      ember = max( ember, ( 1.0 - smoothstep( wide * 0.1, wide * 0.65, d ) ) * there );
      heat = max( heat, exp( - d * 16.0 ) * thin * there );
    }
    float hot = pow( max( 1.0 - share * 1.5, 0.0 ), 1.5 );
    bright = ember * hot * hot * hot * ( 1.0 - r ) * 0.65;
    deep = ( ember * 1.5 + heat * 0.35 + exp( - r * r * 6.0 ) * hot * 0.3 ) * hot;
    dark = ( crack * 0.86 + 0.28 * ( 1.0 - smoothstep( 0.05, 0.75, r ) ) ) * left;
  } else if ( kind < 5.5 ) { // frost
    float grow = 1.0 - pow( 1.0 - min( share * 5.0, 1.0 ), 3.0 );
    float third = TURN / 6.0;
    float a = mod( angle + seed * 3.0, third ) - third * 0.5;
    vec2 arm = vec2( r * cos( a ), abs( r * sin( a ) ) );
    float ice = ( 1.0 - smoothstep( 0.006, 0.03, arm.y ) ) * step( arm.x, 0.96 * grow );
    for ( int i = 1; i < 5; i ++ ) {
      float base = float( i ) * 0.19;
      vec2 twig = vec2( ( arm.x - base ) * 0.6 + arm.y * 0.8, abs( ( arm.x - base ) * 0.8 - arm.y * 0.6 ) );
      ice = max( ice, ( 1.0 - smoothstep( 0.004, 0.02, twig.y ) ) * step( 0.0, twig.x ) * step( twig.x, ( 1.0 - base ) * 0.36 * grow ) );
    }
    float rime = smoothstep( 0.45, 0.8, fxNoise( p * 13.0 + seed * 9.0 ) ) * ( 1.0 - smoothstep( 0.35 * grow, 0.95 * grow + 0.02, r ) );
    // Clearer and duller places, and a cold light along the arms.
    float clear = 0.45 + 0.75 * fxNoise( p * 8.0 + seed * 5.0 );
    bright = ice * clear * left;
    deep = ( rime * 0.55 + 0.45 * exp( - arm.y * 22.0 ) * step( arm.x, 0.96 * grow ) * ( 1.0 - r ) + 0.2 * ( 1.0 - smoothstep( 0.0, 0.95, r ) ) ) * left;
  } else if ( kind < 6.5 ) { // web
    float grow = written;
    float spokes = 11.0;
    float cell = round_ * spokes + 0.12 * sin( r * 9.0 + seed * 20.0 );
    float gap = abs( fract( cell ) - 0.5 );
    float spoke = ( 1.0 - smoothstep( 0.004, 0.016, gap * r * TURN / spokes ) ) * step( r, 0.97 * grow );
    // Threads between the spokes hang through.
    float ring_ = ( r + 0.1 * ( 0.25 - gap * gap ) * 2.0 + round_ * 0.13 ) / 0.13;
    float thread = ( 1.0 - smoothstep( 0.03, 0.11, abs( fract( ring_ ) - 0.5 ) ) ) * step( r, 0.9 * grow ) * step( 0.12, r );
    bright = max( spoke, thread * 0.75 ) * left;
    deep = 0.16 * ( 1.0 - r ) * grow * left;
    dark = bright * 0.3;
  } else if ( kind < 7.5 ) { // swirl
    float arms = 0.5 + 0.5 * cos( angle * 3.0 - log( r + 0.08 ) * 5.0 + seed * 6.0 );
    float shape = pow( arms, 8.0 ) * ( 0.55 + 0.45 * fxNoise( p * 7.0 + seed * 8.0 ) ) * smoothstep( 0.02, 0.25, r ) * ( 1.0 - smoothstep( 0.55, 1.0, r ) );
    float on = smoothstep( 0.0, 0.2, share ) * left;
    bright = shape * shape * on * 0.4;
    deep = ( shape * 0.85 + 0.16 * ( 1.0 - smoothstep( 0.0, 1.0, r ) ) ) * on;
  } else { // an announced attack: filled from its source outwards, stripes inside, a bright edge
    vec2 m = p * vLook.w;
    float inside; // metres from the edge
    float filled; // 0-1 from the source
    if ( vShape.x < 0.5 ) {
      inside = vShape.y - length( m );
      filled = length( m ) / vShape.y;
    } else if ( vShape.x < 1.5 ) {
      float side = ( vShape.z - abs( angle ) ) * length( m );
      inside = min( vShape.y - length( m ), vShape.z < 1.57 ? sin( clamp( vShape.z - abs( angle ), -1.57, 1.57 ) ) * length( m ) : side );
      filled = length( m ) / vShape.y;
    } else if ( vShape.x < 2.5 ) {
      inside = min( vShape.z - abs( m.x ), min( m.y, vShape.y - m.y ) );
      filled = m.y / vShape.y;
    } else {
      inside = min( vShape.y - length( m ), length( m ) - vShape.z );
      filled = ( length( m ) - vShape.z ) / ( vShape.y - vShape.z );
    }
    if ( inside < - 0.12 ) discard;
    float body = smoothstep( 0.0, 0.05, inside );
    float stripe = smoothstep( 0.32, 0.5, abs( fract( ( m.x + m.y ) * 0.9 - age * 0.25 ) - 0.5 ) );
    float on = step( filled, written );
    deep = body * ( 0.12 + 0.12 * stripe + on * ( 0.2 + 0.14 * stripe ) ) + 0.5 * exp( - inside * inside * 18.0 ) * body;
    bright = fxBand( inside, 0.03, 0.045 ) + body * fxBand( filled, written, 0.03 );
    float keep = min( age * 6.0, 1.0 ) * left;
    bright *= keep;
    deep *= keep;
  }
  float cover = clamp( dark + ( bright + deep ) * vDeep.a, 0.0, 1.0 );
  vec3 color = vLight.rgb * bright + vDeep.rgb * deep;
  if ( cover + color.r + color.g + color.b < 0.006 ) discard;
  gl_FragColor = vec4( color, cover );
  #include <colorspace_fragment>
}
`;

export class Marks {
  private readonly pool: FxPool;

  constructor(
    capacity: number,
    uniforms: FxUniforms,
    private readonly heightAt: (x: number, z: number) => number,
  ) {
    this.pool = new FxPool(
      capacity,
      SHAPE_AT + 1,
      new PlaneGeometry(1, 1, 8, 8),
      new ShaderMaterial({
        name: 'fx:marks',
        uniforms: { ...uniforms },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        // The plane is laid down by the shader, its winding with it.
        side: 2,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
        ...FX_BLENDING,
      }),
      4,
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

  /** The place it got, for `move` and `release`. */
  add(m: Mark, nowS: number, shape?: ZoneShape): number {
    const { pool } = this;
    const lifeS = Number.isFinite(m.lifeS) ? m.lifeS : HELD_S;
    const at = pool.take(nowS, m.bornS + lifeS);
    pool.set(at, 1, m.bornS, lifeS, m.outS, m.writeS);
    pool.set(at, 2, m.r, m.g, m.b, m.strength);
    pool.set(at, 3, m.r2, m.g2, m.b2, m.solid);
    pool.set(at, 4, m.draw === 'zone' ? ZONE : FX_MARKS.indexOf(m.draw), m.seed, m.heading, m.spin);
    this.move(at, m.x, m.y, m.z, m.radiusM);
    if (!shape) pool.set(at, SHAPE_AT, 0, 0, 0, 0);
    else {
      const reach = shape.kind === 'line' ? shape.len : shape.r;
      const third =
        shape.kind === 'cone'
          ? (shape.deg * Math.PI) / 360
          : shape.kind === 'line'
            ? shape.w / 2
            : shape.kind === 'ring'
              ? shape.inner
              : 0;
      pool.set(at, SHAPE_AT, ZONE_KINDS[shape.kind], reach, third, 0);
    }
    return at;
  }

  move(place: number, x: number, y: number, z: number, radiusM = this.pool.get(place, 0, 3)): void {
    const { pool } = this;
    // The buffer holds floats of 32 bits.
    const same = (part: number, value: number) => pool.get(place, 0, part) === Math.fround(value);
    if (same(0, x) && same(1, y) && same(2, z) && same(3, radiusM)) return;
    pool.set(place, 0, x, y, z, radiusM);
    const most = RIM_MAX * radiusM;
    const { four } = this;
    let at = 0;
    for (let i = 0; i < NET * NET; i += 1) {
      if (i === NET_MIDDLE) continue;
      const px = x + ((i % NET) / NET_HALF - 1) * radiusM;
      const pz = z + (Math.floor(i / NET) / NET_HALF - 1) * radiusM;
      four[at % 4] = Math.min(Math.max(this.heightAt(px, pz) - y, -most), most);
      at += 1;
      if (at % 4 === 0) pool.set(place, NET_AT + at / 4 - 1, ...four);
    }
  }

  /** One that lasts goes out now. */
  release(place: number, nowS: number, outS: number): void {
    const bornS = this.pool.get(place, 1, 0);
    const lifeS = Math.max(nowS - bornS, 0) + outS;
    this.pool.set(place, 1, bornS, lifeS, outS, this.pool.get(place, 1, 3));
    this.pool.end(place, bornS + lifeS);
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

  private readonly four: [number, number, number, number] = [0, 0, 0, 0];
}
