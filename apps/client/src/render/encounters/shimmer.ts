/**
 * R2.4 (docs/modules/client-encounters.md): somebody beside fights what this character does not see. Threads of turquoise light rise at his
 * sides and a ring lies at his feet, so nobody takes his leaps for a broken game. One draw call for all of them; none = nothing is drawn.
 * The same threads in the colour of embers, without a ring, rise round the creature of the own fight: he is a fire.
 */
import {
  Color,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
} from 'three';
import { FX_BLENDING, FX_HEAD } from '../fx/shared';
import { drawOnceCovered } from '../warm-draw';

export interface Shimmering {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** As many as may fight at the same time, and a few more. */
const ROOM = 16;
const SIZE_M = [1.9, 2.7] as const;
const RING_M = 1.25;

const VERTEX = /* glsl */ `
attribute vec3 iPlace;
attribute vec2 iKind; // 0 = threads, 1 = ring; seed
varying vec2 vAt;
varying vec2 vKind;
void main() {
  vKind = iKind;
  vAt = position.xy * 2.0;
  vec3 at = iPlace;
  if ( iKind.x < 0.5 ) {
    vec3 away = cameraPosition - iPlace;
    vec3 side = normalize( vec3( away.z, 0.0, - away.x ) + vec3( 1e-4, 0.0, 0.0 ) );
    at += side * position.x * ${SIZE_M[0].toFixed(2)};
    at.y += ( position.y + 0.5 ) * ${SIZE_M[1].toFixed(2)};
  } else {
    at += vec3( vAt.x * ${RING_M.toFixed(2)}, 0.06, vAt.y * ${RING_M.toFixed(2)} );
  }
  vec4 mv = viewMatrix * vec4( at, 1.0 );
  mv.xyz *= 1.0 - iKind.x * 0.3 / max( - mv.z, 2.0 );
  gl_Position = projectionMatrix * mv;
}
`;
const FRAGMENT = /* glsl */ `
${FX_HEAD}
uniform vec3 uColor;
varying vec2 vAt;
varying vec2 vKind;
void main() {
  float light;
  float t = uTime + vKind.y * 3.7;
  if ( vKind.x < 0.5 ) {
    float up = vAt.y * 0.5 + 0.5;
    // Beside the body, never over it.
    float at = abs( vAt.x );
    float side = smoothstep( 0.3, 0.62, at ) * smoothstep( 1.0, 0.72, at );
    float sway = 0.12 * sin( up * 5.0 - t * 1.7 + vKind.y * 9.0 );
    float thread = pow( fxNoise( vec2( ( vAt.x + sway ) * 9.0 + vKind.y, up * 2.6 - t * 1.1 ) ), 4.0 );
    thread *= 0.45 + 0.9 * fxNoise( vec2( vAt.x * 4.0, up * 6.0 - t * 2.2 ) );
    light = side * thread * 3.4 * smoothstep( 0.0, 0.15, up ) * ( 1.0 - smoothstep( 0.55, 1.0, up ) );
  } else {
    float r = length( vAt );
    if ( r > 1.0 ) discard;
    float dash = smoothstep( 0.1, 0.4, 0.5 + 0.5 * cos( atan( vAt.y, vAt.x ) * 6.0 + t * 1.4 ) );
    light = fxBand( r, 0.8, 0.05 ) * ( 0.25 + 0.75 * dash ) * 0.8 + 0.12 * ( 1.0 - r );
  }
  if ( light < 0.01 ) discard;
  gl_FragColor = vec4( uColor * light * uGain, 1.0 );
  #include <colorspace_fragment>
  gl_FragColor.a = min( light * 0.3, 0.6 );
}
`;

export class Shimmer {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly places = new InstancedBufferAttribute(new Float32Array(ROOM * 6), 3);
  private readonly kinds = new InstancedBufferAttribute(new Float32Array(ROOM * 4), 2);

  constructor(
    color: string,
    private readonly ring = true,
  ) {
    const geometry = new InstancedBufferGeometry();
    const plane = new PlaneGeometry(1, 1);
    geometry.index = plane.index;
    geometry.setAttribute('position', plane.getAttribute('position'));
    geometry.setAttribute('iPlace', this.places);
    geometry.setAttribute('iKind', this.kinds);
    geometry.instanceCount = 0;
    this.mesh = new Mesh(
      geometry,
      new ShaderMaterial({
        name: 'encounters:shimmer',
        uniforms: {
          uTime: { value: 0 },
          uGain: { value: 1 },
          uDay: { value: 1 },
          uColor: { value: new Color(color) },
        },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
        ...FX_BLENDING,
      }),
    );
    this.mesh.name = 'encounters:shimmer';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.visible = false;
    drawOnceCovered(this.mesh);
  }

  update(timeS: number, gain: number, shown: readonly Shimmering[]): void {
    const count = Math.min(shown.length, ROOM);
    this.mesh.visible = count > 0;
    this.mesh.geometry.instanceCount = count * 2;
    if (count === 0) return;
    for (let i = 0; i < count; i += 1) {
      const { id, x, y, z } = shown[i]!;
      for (const kind of [0, 1]) {
        this.places.setXYZ(i * 2 + kind, x, y, z);
        // Without a ring the second one is a thinner cloak, turned.
        this.kinds.setXY(i * 2 + kind, this.ring ? kind : 0, (id * 0.618 + kind * 0.37) % 1);
      }
    }
    this.places.needsUpdate = true;
    this.kinds.needsUpdate = true;
    const { uGain, uTime } = this.mesh.material.uniforms;
    uTime!.value = timeS;
    uGain!.value = gain;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
