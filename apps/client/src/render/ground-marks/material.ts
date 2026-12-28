/**
 * What a mark looks like (content/visuals/effects.yaml `ground`). Unlit and the same on every quality. **Shape and movement say it
 * first:** a bright edge = it still counts; stripes that run outwards and a front that moves with them = something is coming;
 * jaws and runes = a trap; embers = the ground burns. What has struck flares up and goes out, what was broken crumbles: neither
 * has an edge. The numbers of `MarkUniforms` are all the layer tells it.
 *
 * R2.4: in a private fight nothing is drawn outside of its arena, and where everything burns but one place the stripes and the front run
 * **into** that place: they show the way.
 */
import type { FxGround } from '@ronnage/content-schema';
import type { GroundMarkShape } from '@ronnage/protocol';
import {
  Color,
  DoubleSide,
  ShaderMaterial,
  Vector3,
  Vector4,
  type DataTexture,
  type IUniform,
  type Texture,
} from 'three';
import { FX_RUNE } from '../fx/shared';
import { mustBeSeen } from '../patient-shaders';

export interface MarkUniforms {
  /**
   * Kind (0 circle, 1 cone, 2 line, 3 ring), reach (m), half opening (rad) | half width | inner radius (m). HN: 1 in the last place = a line that comes out of a wall: its
   * stripes and its front run from its middle to both sides, not along it.
   */
  readonly uShape: IUniform<Vector4>;
  /** 0-1 from the source outwards. */
  readonly uFilled: IUniform<number>;
  /** 0-1, how strong all of it is now: fading, a trap that is not armed, its breath. */
  readonly uShown: IUniform<number>;
  /** Seconds since it is drawn: stripes and embers move by it. */
  readonly uTime: IUniform<number>;
  /** How bright its colours are, 1 = by day. */
  readonly uLight: IUniform<number>;
  /** 1 = embers. */
  readonly uBurns: IUniform<number>;
  /** 0 = no trap, else how far it is drawn (0-1), 2 = armed. */
  readonly uTrap: IUniform<number>;
  /** 0-1: the own character stands in it, with the beat of the edge. */
  readonly uDanger: IUniform<number>;
  /** 0 = it lies there, up to 1 = the last of it after it has struck; below 0 the same for one that was broken. */
  readonly uPast: IUniform<number>;
  /** Width of the band that shows the safe place inside a ring (m), 0 = none. */
  readonly uSafeM: IUniform<number>;
  /** 1 = a ring closes in on its middle instead of growing from it. */
  readonly uInward: IUniform<number>;
  /** R3: 1 = a light of friends: soft, still, and nothing in it runs. */
  readonly uIsLight: IUniform<number>;
  /** Middle of the arena to the right and forward of the mark, its radius (m); 0 = there is none. */
  readonly uArena: IUniform<Vector3>;
  /** So high it lies over the ground (m). */
  readonly uLift: IUniform<number>;
  readonly uFill: IUniform<Color>;
  readonly uEdge: IUniform<Color>;
  [name: string]: IUniform;
}

const KINDS = { circle: 0, cone: 1, line: 2, ring: 3 } as const;

export function shapeVector(shape: GroundMarkShape, into: Vector4): Vector4 {
  switch (shape.kind) {
    // V1: a flood is drawn by `flood.ts` and never comes here.
    case 'flood':
    case 'circle':
      return into.set(KINDS.circle, shape.r, 0, 0);
    case 'cone':
      return into.set(KINDS.cone, shape.r, (shape.deg * Math.PI) / 360, 0);
    case 'line':
      return into.set(KINDS.line, shape.len, shape.w / 2, 0);
    case 'ring':
      return into.set(KINDS.ring, shape.r, shape.inner, 0);
  }
}

const VERTEX = /* glsl */ `
uniform float uLift;
attribute vec2 at;
varying vec2 vAt;
void main() {
  vAt = at;
  vec4 mv = modelViewMatrix * vec4( position.x, position.y + uLift, position.z, 1.0 );
  // A hand towards the camera: bumps and grass do not cut it.
  mv.xyz *= 1.0 - 0.3 / max( - mv.z, 2.0 );
  gl_Position = projectionMatrix * mv;
}
`;

const FRAGMENT = /* glsl */ `
uniform vec4 uShape;
uniform float uFilled;
uniform float uShown;
uniform float uTime;
uniform float uLight;
uniform float uBurns;
uniform float uTrap;
uniform float uDanger;
uniform float uDangerM;
uniform float uPast;
uniform float uSafeM;
uniform float uInward;
uniform float uIsLight;
uniform vec3 uArena;
uniform vec3 uFill;
uniform vec3 uEdge;
uniform vec3 uCrust;
uniform vec3 uSafeFill;
uniform vec3 uSafeEdge;
uniform vec3 uCover; // open, filled, edge
uniform vec3 uLines; // width of the edge, of two stripes (m), speed (m/s)
varying vec2 vAt;
const float TURN = 6.2831853;
${FX_RUNE}
float hash( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
float noise( vec2 p ) {
  vec2 cell = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( hash( cell ), hash( cell + vec2( 1.0, 0.0 ) ), f.x ), mix( hash( cell + vec2( 0.0, 1.0 ) ), hash( cell + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
// Glowing veins, 0-1.
float veins( vec2 p ) {
  float vein = 1.0 - abs( noise( p * 1.7 + 7.0 ) * 2.0 - 1.0 );
  return max( vein, 1.0 - abs( noise( p * 3.6 - 3.0 ) * 2.0 - 1.0 ) * 1.15 );
}
float band( float at, float middle, float width, float soft ) { return 1.0 - smoothstep( width - soft, width + soft, abs( at - middle ) ); }
void main() {
  if ( uArena.z > 0.0 && distance( vAt, uArena.xy ) > uArena.z ) discard;
  float away = length( vAt );
  float angle = atan( vAt.x, vAt.y );
  float inside; // metres from the edge
  float from; // metres from the source
  float reach; // of the filling
  float along = angle * uShape.y + away; // metres down the edge
  float bend = 0.0; // stripes of a line are arrowheads
  if ( uShape.x < 0.5 ) {
    inside = uShape.y - away;
    from = away;
    reach = uShape.y;
  } else if ( uShape.x < 1.5 ) {
    float side = uShape.z - abs( angle );
    inside = min( uShape.y - away, sin( clamp( side, -1.57, 1.57 ) ) * away );
    from = away;
    reach = uShape.y;
  } else if ( uShape.x < 2.5 ) {
    inside = min( uShape.z - abs( vAt.x ), min( vAt.y, uShape.y - vAt.y ) );
    from = vAt.y;
    reach = uShape.y;
    along = vAt.y + vAt.x;
    bend = abs( vAt.x ) * 0.7;
    if ( uShape.w > 0.5 ) {
      // Teeth instead of arrowheads: one for each blade that comes.
      from = abs( vAt.x );
      reach = uShape.z;
      bend = abs( fract( vAt.y / 1.3 ) - 0.5 ) * 0.9;
    }
  } else {
    inside = min( uShape.y - away, away - uShape.z );
    reach = uShape.y - uShape.z;
    from = away - uShape.z;
    if ( uInward > 0.5 ) from = reach - from;
  }
  float soft = max( fwidth( inside ), 0.01 );
  float body = smoothstep( 0.0, soft, inside );
  if ( body <= 0.0 ) {
    // Nobody is hit in there: a calm line, nothing moves outwards.
    float safe = uShape.z - away;
    if ( uSafeM <= 0.0 || safe < 0.0 || safe > uSafeM || uPast != 0.0 ) discard;
    float line = band( safe, 0.14, 0.05, soft );
    float glow = 1.0 - safe / uSafeM;
    gl_FragColor = vec4( mix( uSafeFill, uSafeEdge, line ) * uLight, max( line * 0.9, glow * glow * 0.45 ) * uShown );
    #include <colorspace_fragment>
    return;
  }
  vec3 color;
  float cover;
  if ( uIsLight > 0.5 ) {
    // R3: lamplight on the ground, brightest at the feet, with a wide soft rim that says how far it reaches. It lifts a little with every
    // pulse and calms down; no line, no stripe and no front, so nobody takes it for an attack.
    float lift = exp( - uFilled * 5.0 ) * step( uPast, 0.0 );
    float rim = smoothstep( 0.0, 0.3, inside ) * ( 1.0 - smoothstep( 0.3, 1.25, inside ) );
    float worn = 0.9 + 0.2 * noise( vAt * 0.9 + uTime * 0.05 );
    float feet = 1.0 - smoothstep( 0.0, uShape.y, away );
    color = mix( uFill, uEdge, max( rim, feet * 0.7 ) );
    cover = ( uCover.x * ( 0.55 + 0.5 * feet ) * worn + rim * 0.42 ) * ( 1.0 + 0.3 * lift );
    cover *= smoothstep( 0.0, 0.3, inside ) * ( 1.0 - abs( uPast ) );
    // The night turns every white blue: a lamp stays warm.
    color *= mix( vec3( 1.0 ), vec3( 1.3, 1.0, 0.6 ), clamp( 2.0 - 2.0 * uLight, 0.0, 1.0 ) );
    gl_FragColor = vec4( color * uLight, min( cover, 0.8 ) * uShown );
    #include <colorspace_fragment>
    return;
  }
  if ( uPast != 0.0 ) {
    float past = abs( uPast );
    float left = 1.0 - past;
    float grain = noise( vAt * 2.4 + 11.0 );
    if ( uTrap > 0.5 ) {
      // The jaws close.
      float shut = 1.0 - pow( 1.0 - min( past * 3.0, 1.0 ), 3.0 );
      float r = away / uShape.y;
      float cell = abs( fract( angle / TURN * 14.0 ) - 0.5 );
      float tooth = step( mix( 0.8, 0.16, shut ) + cell * 0.36, r ) * step( r, mix( 0.97, 0.5, shut ) );
      color = mix( uFill, uEdge, tooth * 0.6 );
      cover = max( tooth, 0.35 * left ) * left;
    } else if ( uPast > 0.0 ) {
      // It has struck: a flare over all of it, then scorched ground that goes out.
      float flare = pow( max( 1.0 - past * 2.6, 0.0 ), 2.0 );
      float glow = smoothstep( 0.6, 1.0, veins( vAt ) ) * left;
      color = mix( mix( uCrust, uFill, glow * 0.55 ), uEdge, flare );
      cover = max( flare * 0.9, ( 0.42 + 0.2 * glow ) * smoothstep( 0.0, 0.3, left * 1.3 - grain ) * left );
    } else {
      // Broken: its glow goes out at once, the rest crumbles like burnt paper.
      color = mix( uFill * 0.8, uCrust, min( past * 4.0, 1.0 ) );
      cover = mix( uCover.x, uCover.y, smoothstep( 0.5, 0.8, grain ) ) * smoothstep( 0.0, 0.2, left * 1.2 - grain );
    }
    gl_FragColor = vec4( color * uLight, cover * body * uShown );
    #include <colorspace_fragment>
    return;
  }
  float edge = 1.0 - smoothstep( uLines.x - soft, uLines.x + soft, inside );
  if ( uBurns > 0.5 ) {
    // Embers: glowing veins in a dark crust, brighter and duller in turns, with a ragged rim.
    float breath = 0.75 + 0.25 * sin( uTime * 2.2 + noise( vAt * 0.8 ) * 12.0 );
    float glow = smoothstep( 0.72, 0.98, veins( vAt ) ) * breath;
    float rim = smoothstep( 0.0, 0.35, inside - noise( vAt * 3.0 ) * 0.3 );
    color = mix( uCrust, mix( uFill, uEdge, glow * glow ), max( glow, edge * 0.8 ) );
    cover = mix( uCover.z * 0.72, uCover.z, max( glow, edge ) ) * max( rim, edge * 0.7 );
    // It goes out in patches.
    cover *= smoothstep( 0.0, 0.3, uShown * 1.3 - noise( vAt * 2.0 ) ) / max( uShown, 0.01 );
  } else if ( uTrap > 0.0 ) {
    float r = away / uShape.y;
    float px = soft / uShape.y;
    float written = min( uTrap, 1.0 );
    float armed = step( 1.5, uTrap );
    float round_ = angle / TURN + 0.5;
    float drawn = 1.0 - smoothstep( written - 0.02, written, round_ * 0.98 );
    float outer = band( r, 0.975, 0.02, px );
    float inner = band( r, 0.56, 0.008, px );
    // Sixteen signs between two lines, a star of two triangles inside.
    float cell = ( round_ + uTime * 0.012 * armed ) * 16.0;
    vec2 rune = fxRune( floor( hash( vec2( mod( floor( cell ), 16.0 ), 3.0 ) ) * 15.99 ), vec2( ( fract( cell ) - 0.5 ) * 1.3 + 0.5, ( r - 0.6 ) / 0.19 ) );
    float three = abs( mod( angle + TURN / 6.0, TURN / 3.0 ) - TURN / 6.0 );
    float other = abs( mod( angle + TURN / 3.0, TURN / 3.0 ) - TURN / 6.0 );
    float star = max( band( r * cos( three ), 0.275, 0.006, px ), band( r * cos( other ), 0.275, 0.006, px ) ) * step( r, 0.555 );
    // Open jaws, once it is armed.
    float tooth = armed * step( 0.8 + abs( fract( round_ * 14.0 ) - 0.5 ) * 0.34, r ) * step( r, 0.975 );
    float bright = max( max( outer, tooth * 0.85 ), max( rune.x, max( inner, star * 0.8 ) ) ) * drawn;
    float glow = rune.y * 0.35 + 0.5 * exp( - inside * 4.0 ) + 0.18 * ( 1.0 - r );
    color = mix( mix( uFill, uEdge, bright ), mix( uFill, uEdge, 0.3 ), tooth * ( 1.0 - outer ) );
    cover = max( bright * uCover.z, ( uCover.x * 0.75 + glow * 0.5 ) * mix( 0.6, 1.0, drawn ) );
  } else {
    float front = uFilled * reach;
    float behind = front - from; // metres behind the front
    float filled = smoothstep( - soft, soft, behind );
    float run = fract( ( from + bend - uTime * uLines.z ) / uLines.y );
    float wide = min( fwidth( ( from + bend ) / uLines.y ) * 1.5, 0.4 );
    float stripe = smoothstep( 0.5 - wide, 0.5, run ) * ( 1.0 - smoothstep( 1.0 - wide, 1.0, run ) );
    // Hot right behind the front, worn further back.
    float heat = exp( - max( behind, 0.0 ) * 0.7 ) * filled;
    float worn = 0.82 + 0.36 * noise( vAt * 1.9 );
    float lead = band( behind, uLines.x * 0.5, uLines.x * 0.55, soft ) * step( 0.001, uFilled ) * step( uFilled, 0.9999 );
    // The last fifth beats, so it reads without looking at the front.
    float late = smoothstep( 0.78, 0.86, uFilled ) * ( 0.5 + 0.5 * sin( uTime * 13.0 ) );
    // Light runs down the edge.
    float spark = 0.72 + 0.28 * sin( along * 2.6 - uTime * 7.0 );
    // A dark line inside of it holds it together on bright sand.
    float shade = band( inside, uLines.x + 0.05, 0.05, soft );
    cover = mix( uCover.x, uCover.y * worn, filled ) * ( 0.78 + 0.5 * stripe ) + 0.22 * heat;
    cover = mix( cover, max( cover, 0.6 ), shade );
    color = mix( uFill * mix( 1.0, 0.8, filled ), uFill * 1.12, max( heat, stripe * 0.5 ) );
    color = mix( color, uFill * 0.35, shade * 0.8 );
    float bright = max( edge * spark, lead );
    bright = max( bright, uDanger * ( 1.0 - smoothstep( 0.0, uDangerM, inside ) ) );
    bright = max( bright, late * 0.28 );
    cover = mix( cover, uCover.z, max( bright, edge * 0.85 ) );
    color = mix( color, uEdge, bright );
  }
  gl_FragColor = vec4( color * uLight, min( cover, 1.0 ) * body * uShown );
  #include <colorspace_fragment>
}
`;

/** One material per mark, all of one program. `runes` = the signs of `render/fx/runes.ts`, shared by all. */
export function createMarkMaterial(
  look: FxGround,
  runes: DataTexture | null,
): ShaderMaterial & { uniforms: MarkUniforms } {
  const uniforms: MarkUniforms = {
    uShape: { value: new Vector4(0, 1, 0, 0) },
    uFilled: { value: 0 },
    uShown: { value: 0 },
    uTime: { value: 0 },
    uLight: { value: 1 },
    uBurns: { value: 0 },
    uTrap: { value: 0 },
    uDanger: { value: 0 },
    uPast: { value: 0 },
    uSafeM: { value: 0 },
    uInward: { value: 0 },
    uIsLight: { value: 0 },
    uArena: { value: new Vector3() },
    uFill: { value: new Color(look.enemy.fill) },
    uEdge: { value: new Color(look.enemy.edge) },
    uCrust: { value: new Color(look.patch.crust) },
    uSafeFill: { value: new Color(look.safe.fill) },
    uSafeEdge: { value: new Color(look.safe.edge) },
    uCover: { value: [look.open, look.filled, look.edge] },
    uLines: { value: [look.edge_m, look.stripe_m, look.stripe_mps] },
    uDangerM: { value: look.danger_m },
    uLift: { value: look.lift_m },
    uRunes: { value: runes as Texture | null },
  };
  const material = new ShaderMaterial({
    name: 'ground-marks',
    uniforms,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    fog: false,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  mustBeSeen(material);
  return material as ShaderMaterial & { uniforms: MarkUniforms };
}
