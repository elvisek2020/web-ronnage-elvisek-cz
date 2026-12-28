/**
 * HN: the ring on the ground under a chandelier: here it comes down. It is no attack and must never look like one: cold white instead of orange, broken into dashes, and its four
 * arrows point **into** its middle and stand still, while the stripes of an attack run outwards. When the creature stands under it the dashes close to a full bright line and
 * the arrows close in: now. While the lamp is on its way up again only so much of the ring is drawn as is done of that way. Unlit, the same on every quality.
 */
import { Color, DoubleSide, Mesh, ShaderMaterial, type BufferGeometry, type IUniform } from 'three';
import { markNet } from '../ground-marks/net';
import { mustBeSeen } from '../patient-shaders';

const VERTEX = /* glsl */ `
attribute vec2 at;
varying vec2 vAt;
void main() {
  vAt = at;
  vec4 mv = modelViewMatrix * vec4( position.x, position.y + 0.05, position.z, 1.0 );
  mv.xyz *= 1.0 - 0.28 / max( - mv.z, 2.0 );
  gl_Position = projectionMatrix * mv;
}
`;
const FRAGMENT = /* glsl */ `
uniform float uR;
uniform float uShown;
uniform float uLight;
uniform float uUnder;
uniform float uReady;
uniform float uFalls;
uniform float uTime;
uniform vec3 uColor;
uniform vec3 uFill;
varying vec2 vAt;
const float TURN = 6.2831853;
float band( float at, float middle, float width, float soft ) { return 1.0 - smoothstep( width - soft, width + soft, abs( at - middle ) ); }
void main() {
  float away = length( vAt );
  float soft = max( fwidth( away ), 0.012 );
  float inside = 1.0 - smoothstep( uR - soft, uR + soft, away );
  if ( away > uR + 0.3 ) discard;
  float round_ = fract( atan( vAt.x, vAt.y ) / TURN + 1.0 );
  float whole = step( 0.999, uReady );
  float drawn = max( whole, step( round_, uReady ) );
  // Twenty dashes, that close when he is under it.
  float cell = abs( fract( round_ * 20.0 ) - 0.5 );
  float gap = mix( 0.30, 0.55, uUnder );
  float dash = 1.0 - smoothstep( gap - 0.03, gap + 0.03, cell );
  float wide = mix( 0.075, 0.15, uUnder );
  float line = band( away, uR - wide, wide, soft ) * dash * drawn;
  // A dark line on both sides holds it together on pale ground.
  float shade = band( away, uR - wide, wide + 0.09, 0.05 ) * drawn;
  // Four arrows into the middle.
  float quarter = abs( fract( round_ * 4.0 + 0.5 ) - 0.5 ) / 4.0 * TURN;
  float aside = sin( quarter ) * away;
  float along = cos( quarter ) * away;
  float tip = mix( 1.95, 1.05, uUnder );
  float bend = along - tip - abs( aside ) * 0.9;
  float arrow = band( bend, 0.11, 0.11, soft ) * ( 1.0 - smoothstep( 0.42, 0.46, abs( aside ) ) );
  float second = band( bend - 0.42, 0.08, 0.08, soft ) * ( 1.0 - smoothstep( 0.32, 0.36, abs( aside ) ) );
  arrow = max( arrow, second * 0.8 ) * whole;
  float beat = 0.86 + 0.14 * sin( uTime * 6.0 );
  float bright = max( line, arrow ) * mix( whole > 0.5 ? 0.92 : 0.5, beat, uUnder );
  // Lamplight on the floor.
  float pool = ( 1.0 - smoothstep( 0.0, uR, away ) ) * mix( 0.13, 0.3, uUnder ) * whole * inside;
  float flash = uFalls * uFalls * 0.4 * inside;
  float cover = max( max( bright, shade * 0.34 ), max( pool, flash ) );
  vec3 color = mix( mix( uFill * 0.35, uFill, step( shade * 0.34, max( pool, flash ) ) ), uColor, clamp( max( bright, flash ) / max( cover, 0.001 ), 0.0, 1.0 ) );
  gl_FragColor = vec4( color * uLight, cover * uShown );
  #include <colorspace_fragment>
}
`;

interface RingUniforms {
  readonly uR: IUniform<number>;
  readonly uShown: IUniform<number>;
  readonly uLight: IUniform<number>;
  /** 0-1: the creature stands under it. */
  readonly uUnder: IUniform<number>;
  /** 0-1: of the way up again. */
  readonly uReady: IUniform<number>;
  readonly uFalls: IUniform<number>;
  readonly uTime: IUniform<number>;
  readonly uColor: IUniform<Color>;
  readonly uFill: IUniform<Color>;
  [name: string]: IUniform;
}
export type RingMesh = Mesh<BufferGeometry, ShaderMaterial & { uniforms: RingUniforms }>;

export function createRing(
  { r, x, z }: { readonly r: number; readonly x: number; readonly z: number },
  heightAt: (x: number, z: number) => number,
): RingMesh {
  const uniforms: RingUniforms = {
    uR: { value: r },
    uShown: { value: 1 },
    uLight: { value: 1 },
    uUnder: { value: 0 },
    uReady: { value: 1 },
    uFalls: { value: 0 },
    uTime: { value: 0 },
    uColor: { value: new Color('#f4fcff') },
    uFill: { value: new Color('#9fd6e6') },
  };
  const material = new ShaderMaterial({
    ...{ name: 'trials-ring', uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT },
    ...{ transparent: true, depthWrite: false, fog: false, side: DoubleSide },
    ...{ polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 },
  });
  mustBeSeen(material);
  const mark = { shape: { kind: 'circle' as const, r: r + 0.3 }, x, z, heading: 0 };
  const { geometry, y } = markNet(mark, heightAt, 0.7);
  const mesh = new Mesh(geometry, material) as unknown as RingMesh;
  mesh.name = 'trials:ring';
  mesh.position.set(x, y, z);
  // Under every attack (`ground-marks`), or it would cover one.
  mesh.renderOrder = 2.6;
  return mesh;
}
