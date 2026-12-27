/**
 * P3, P5 (docs/milestones/T2.md §7.4): lights that are seen from far across the sea: the lamp of Pan domácí and the string over the shoals. One draw call of
 * camera facing quads, additive, no light of three. A halo never gets smaller than `minPx` on the screen and neither the fog nor the end of the picture takes it, so
 * a lamp three hundred metres away is still a point; what stands before it does hide it. The same on `low`.
 */
import {
  AdditiveBlending,
  Color,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
} from 'three';

export interface Halo {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly color: string;
  /** Radius (m). */
  readonly sizeM: number;
  /** 0 = dark. */
  readonly strength: number;
}

const VERTEX = /* glsl */ `
attribute vec4 iPlace; // x, y, z, radius
attribute vec4 iLight; // colour, strength
uniform float uHalfPx;
uniform float uMinPx;
varying vec2 vAt;
varying vec4 vLight;
void main() {
  vec4 eye = viewMatrix * vec4( iPlace.xyz, 1.0 );
  // Pixels of a metre there.
  float perM = projectionMatrix[ 1 ][ 1 ] * uHalfPx / max( - eye.z, 0.01 );
  float radius = max( iPlace.w, uMinPx * 0.5 / perM );
  vAt = position.xy * 2.0;
  // What is held at its least size is a point, no soft ball.
  vLight = vec4( iLight.rgb, iLight.a * ( radius > iPlace.w ? 1.6 : 1.0 ) );
  eye.xy += position.xy * 2.0 * radius;
  gl_Position = projectionMatrix * eye;
  // Never behind the end of the picture.
  gl_Position.z = min( gl_Position.z, gl_Position.w * 0.99999 );
}`;

const FRAGMENT = /* glsl */ `
varying vec2 vAt;
varying vec4 vLight;
void main() {
  float away = length( vAt );
  if ( away >= 1.0 || vLight.a <= 0.0 ) discard;
  float soft = 1.0 - away;
  float light = ( soft * soft * 0.55 + smoothstep( 0.34, 0.0, away ) ) * vLight.a;
  gl_FragColor = vec4( vLight.rgb * light, 1.0 );
  #include <colorspace_fragment>
}`;

const size = new Vector2();
const color = new Color();

/** The size of a halo on the screen (px, across): what the shader does, for the tests. Pure. */
export function haloPx(
  radiusM: number,
  metres: number,
  fovDeg: number,
  heightPx: number,
  minPx: number,
): number {
  const perM = heightPx / 2 / Math.tan((fovDeg * Math.PI) / 360) / Math.max(metres, 0.01);
  return Math.max(radiusM * 2 * perM, minPx);
}

export class Halos {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly places: InstancedBufferAttribute;
  private readonly lights: InstancedBufferAttribute;

  constructor(
    private readonly most: number,
    minPx: number,
  ) {
    const geometry = new InstancedBufferGeometry();
    const quad = new PlaneGeometry(1, 1);
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.getAttribute('position'));
    this.places = new InstancedBufferAttribute(new Float32Array(most * 4), 4);
    this.lights = new InstancedBufferAttribute(new Float32Array(most * 4), 4);
    for (const one of [this.places, this.lights]) one.setUsage(DynamicDrawUsage);
    geometry.setAttribute('iPlace', this.places);
    geometry.setAttribute('iLight', this.lights);
    geometry.instanceCount = 0;
    const material = new ShaderMaterial({
      name: 'halo',
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { uHalfPx: { value: 400 }, uMinPx: { value: minPx } },
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    this.mesh = new Mesh(geometry, material);
    this.mesh.name = 'halos';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 13;
    this.mesh.visible = false;
    this.mesh.onBeforeRender = (renderer) => {
      renderer.getDrawingBufferSize(size);
      material.uniforms.uHalfPx!.value = size.y / 2;
      material.uniforms.uMinPx!.value = minPx * renderer.getPixelRatio();
    };
  }

  set(halos: readonly Halo[]): void {
    let count = 0;
    for (const { color: hex, sizeM, strength, x, y, z } of halos) {
      if (count >= this.most || strength <= 0) continue;
      color.set(hex);
      this.places.setXYZW(count, x, y, z, sizeM);
      this.lights.setXYZW(count, color.r, color.g, color.b, strength);
      count += 1;
    }
    this.mesh.geometry.instanceCount = count;
    this.mesh.visible = count > 0;
    this.places.needsUpdate = true;
    this.lights.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
