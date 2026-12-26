/**
 * R3 (docs/modules/client-answers.md): the second shadow of whoever has an answer, for everybody to see: short and still behind who stays with the light,
 * long and ahead of who goes into the dark. A flat dark shape of a person with a breath of turquoise. It must never read as a mark on the
 * ground: no edge, no filling, no pulse, no warm colour, and it lies under everything. One draw call for all of them; none = nothing.
 */
import type { BranchAnswer } from '@ronnage/content-schema';
import { BufferAttribute, BufferGeometry, Color, DoubleSide, Mesh, ShaderMaterial } from 'three';
import { nightLightLevel } from './atmosphere/night-lights';
import type { LayerContext, LayerFrame, WorldLayer } from './world-layer';

export interface ShadowOwner {
  readonly id: number;
  readonly answer: BranchAnswer;
  readonly x: number;
  readonly z: number;
  /** Radians, 0 = +Z. */
  readonly heading: number;
  /** The own figure is drawn exactly there; everybody else follows the state. */
  readonly own: boolean;
}

export interface SecondShadowOptions {
  /** Who stands in sight with an answer, alive. */
  readonly owners: () => readonly ShadowOwner[];
  /** `palettes.second_shadow`: `matter` the dark, `deep` the breath in it. */
  readonly palette: { readonly deep: string; readonly matter: string };
}

/** Length (m, negative = behind) and width (m), and how much of it is seen. */
const SHAPES: Readonly<Record<BranchAnswer, { length: number; width: number }>> = {
  stay: { length: -1.8, width: 1 },
  go: { length: 3.4, width: 1.15 },
};
/** Seen so much by day and at night. */
const SHOWN = { day: 0.62, night: 0.78 } as const;
/** As many as are drawn, the nearest first, and how far away (m). */
const ROOM = 24;
const VIEW_M = 45;
/** Crossings along one shadow: it follows the ground. */
const ALONG = 7;
const LIFT_M = 0.045;
/** The drawn place of others and every heading follow the state (1/s), a leap is a leap (m). */
const FOLLOW_RATE = 9;
const TURN_RATE = 5;
const LEAP_M = 6;

const VERTEX = /* glsl */ `
attribute vec2 at;
varying vec2 vAt;
void main() {
  vAt = at;
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  mv.xyz *= 1.0 - 0.12 / max( - mv.z, 2.0 );
  gl_Position = projectionMatrix * mv;
}
`;
/** `at.x` −1 to 1 across, `at.y` 0 at the feet, 1 at the end. */
const FRAGMENT = /* glsl */ `
uniform vec3 uDark;
uniform vec3 uBreath;
uniform float uShown;
varying vec2 vAt;
void main() {
  float up = vAt.y;
  // Legs, a cloak that widens to the shoulders, a neck and a head.
  float body = mix( 0.34, 0.66, smoothstep( 0.0, 0.62, up ) ) * ( 1.0 - smoothstep( 0.66, 0.78, up ) );
  float neck = 0.17 * ( 1.0 - smoothstep( 0.8, 0.9, up ) );
  float headUp = ( up - 0.86 ) / 0.13;
  float head = 0.3 * sqrt( max( 1.0 - headUp * headUp, 0.0 ) );
  float wide = max( max( body, neck ), head );
  // Softer the farther it is from the feet, like every shadow.
  float soft = mix( 0.1, 0.3, up );
  float inside = 1.0 - smoothstep( wide - soft * 0.6, wide + soft * 0.6, abs( vAt.x ) );
  float cover = inside * mix( 1.0, 0.55, up ) * smoothstep( 0.0, 0.06, up ) * ( 1.0 - smoothstep( 0.9, 1.0, up ) * 0.5 );
  if ( cover < 0.01 ) discard;
  gl_FragColor = vec4( mix( uDark, uBreath, 0.05 + 0.08 * up ), cover * uShown );
  #include <colorspace_fragment>
}
`;

interface Placed {
  x: number;
  z: number;
  heading: number;
}

export class SecondShadows implements WorldLayer {
  readonly id = 'second_shadows';
  private readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly positions: BufferAttribute;
  private readonly places = new Map<number, Placed>();

  constructor(
    { scene }: Pick<LayerContext, 'scene'>,
    private readonly options: SecondShadowOptions,
  ) {
    const corners = (ALONG + 1) * 2;
    this.positions = new BufferAttribute(new Float32Array(ROOM * corners * 3), 3);
    const at = new Float32Array(ROOM * corners * 2);
    const index: number[] = [];
    for (let n = 0; n < ROOM; n += 1)
      for (let j = 0; j <= ALONG; j += 1) {
        const corner = n * corners + j * 2;
        at.set([-1, j / ALONG, 1, j / ALONG], corner * 2);
        if (j < ALONG)
          index.push(corner, corner + 1, corner + 2, corner + 1, corner + 3, corner + 2);
      }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', this.positions);
    geometry.setAttribute('at', new BufferAttribute(at, 2));
    geometry.setIndex(index);
    geometry.setDrawRange(0, 0);
    this.mesh = new Mesh(
      geometry,
      new ShaderMaterial({
        name: 'second-shadows',
        uniforms: {
          uDark: { value: new Color(options.palette.matter) },
          uBreath: { value: new Color(options.palette.deep) },
          uShown: { value: SHOWN.day },
        },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    this.mesh.name = 'second-shadows';
    this.mesh.frustumCulled = false;
    // Under rings, marks and lights (from 1 on).
    this.mesh.renderOrder = 0.5;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  update({ dtS, focus, heightAt }: Pick<LayerFrame, 'dtS' | 'focus' | 'heightAt'>): void {
    const away = ({ x, z }: { x: number; z: number }) => Math.hypot(x - focus.x, z - focus.z);
    const owners = this.options
      .owners()
      .filter((one) => away(one) <= VIEW_M)
      .sort((a, b) => away(a) - away(b))
      .slice(0, ROOM);
    this.mesh.visible = owners.length > 0;
    for (const id of this.places.keys())
      if (!owners.some((one) => one.id === id)) this.places.delete(id);
    if (owners.length === 0) return;
    owners.forEach((owner, n) => this.lay(n, owner, this.placed(owner, dtS), heightAt));
    this.positions.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, owners.length * ALONG * 6);
    const night = Math.min(1, nightLightLevel());
    this.mesh.material.uniforms.uShown!.value = SHOWN.day + (SHOWN.night - SHOWN.day) * night;
  }

  leave(): void {
    this.places.clear();
    this.mesh.visible = false;
  }

  dispose(): void {
    this.leave();
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }

  private placed({ heading, id, own, x, z }: ShadowOwner, dtS: number): Placed {
    const at = this.places.get(id);
    if (!at || Math.hypot(x - at.x, z - at.z) > LEAP_M) {
      const fresh = { x, z, heading };
      this.places.set(id, fresh);
      return fresh;
    }
    const share = own ? 1 : 1 - Math.exp(-FOLLOW_RATE * dtS);
    at.x += (x - at.x) * share;
    at.z += (z - at.z) * share;
    // It turns after its owner, the short way round.
    const turn = Math.atan2(Math.sin(heading - at.heading), Math.cos(heading - at.heading));
    at.heading += turn * (1 - Math.exp(-TURN_RATE * dtS));
    return at;
  }

  private lay(
    n: number,
    { answer }: ShadowOwner,
    { heading, x, z }: Placed,
    heightAt: LayerFrame['heightAt'],
  ): void {
    const { length, width } = SHAPES[answer];
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    for (let j = 0; j <= ALONG; j += 1) {
      const ahead = (j / ALONG) * length;
      for (const side of [0, 1]) {
        const across = (side - 0.5) * width;
        const px = x + sin * ahead + cos * across;
        const pz = z + cos * ahead - sin * across;
        const corner = (n * (ALONG + 1) + j) * 2 + side;
        this.positions.setXYZ(corner, px, heightAt(px, pz) + LIFT_M, pz);
      }
    }
  }
}
