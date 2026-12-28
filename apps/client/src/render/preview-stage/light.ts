/**
 * The light on a character somebody looks at closely, the same in the lobby and in the window „Postava“: the evening of the
 * painting behind the lobby. A low warm sun behind the shoulders, a warm key light from the front that lays the shadow of the hair on the
 * brow and of the chin on the neck, the grey-green shade of the forest from the other side and a soft light from below the eyes.
 *
 * Only the sun throws a shadow on the painted stone, because only the sun is painted there.
 *
 * Better light than in the world, never another person.
 */
import {
  CircleGeometry,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  type Scene,
  ShadowMaterial,
} from 'three';
import { stillShadows } from '../soft-shadows';

/** Tuned by eye on all skins, hair and sets (docs/modules/client-shell.md): colour, strength, place (m). */
export const PORTRAIT_LIGHT = {
  sky: '#ffe6cc',
  ground: '#9a7148',
  ambient: 0.95,
  key: { color: '#ffe3c2', light: 2.2, at: [0.55, 2.7, 3.6] },
  sun: { color: '#ffb35c', light: 3.4, at: [2.5, 2.9, -2.6] },
  shade: { color: '#b9c4b4', light: 0.8, at: [-3.2, 1.3, -1.6] },
  front: { color: '#ffd9bd', light: 0.5, at: [-1.6, 0.7, 3] },
} as const;

const SHADOW_PX = { key: 1536, sun: 1024 } as const;
/** Half of what a shadow map covers (m): one figure with what it holds. */
const SHADOW_HALF_M = 1.35;
/** The middle of the figure (m). */
const MIDDLE_M = 0.95;

const FLOOR_RADIUS_M = 2.6;
export const FLOOR_SHADOW = 0.42;

type RigLight = (typeof PORTRAIT_LIGHT)['key' | 'sun' | 'shade' | 'front'];

const MASK = '( 1.0 - getShadowMask() )';
/** The sun is the second light that casts (three puts the casting ones first, in the order of the scene). */
const SUN_ONLY =
  '( 1.0 - getShadow( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, directionalLightShadows[ 1 ].shadowIntensity, directionalLightShadows[ 1 ].shadowBias, directionalLightShadows[ 1 ].shadowRadius, vDirectionalShadowCoord[ 1 ] ) )';

/**
 * The shader of the painted stone: only the shadow of the sun lies on it (the key light would throw a second one across), and it thins
 * out away from the feet like in a haze. Pure; throws when three changed the shader of `ShadowMaterial`.
 */
export function sunOnStone(shader: { vertexShader: string; fragmentShader: string }): {
  vertexShader: string;
  fragmentShader: string;
} {
  if (!shader.fragmentShader.includes(MASK)) throw new Error('stage: the shadow shader changed');
  const start = 'void main() {';
  return {
    vertexShader: shader.vertexShader.replace(
      start,
      `varying vec2 vFloor;\n${start}\nvFloor = position.xz;`,
    ),
    fragmentShader: stillShadows(shader.fragmentShader)
      .replace(start, `varying vec2 vFloor;\n${start}`)
      .replace(MASK, `${SUN_ONLY} * smoothstep( 2.0, 0.25, length( vFloor ) )`),
  };
}

function stone(): Mesh<CircleGeometry, ShadowMaterial> {
  const material = new ShadowMaterial({ color: 0x1a0f06, depthWrite: false });
  material.onBeforeCompile = (shader) => void Object.assign(shader, sunOnStone(shader));
  const geometry = new CircleGeometry(FLOOR_RADIUS_M, 40).rotateX(-Math.PI / 2);
  const mesh = new Mesh(geometry, material);
  mesh.position.y = 0.004;
  mesh.receiveShadow = true;
  return mesh;
}

function castShadow(light: DirectionalLight, px: number, radius: number): void {
  light.castShadow = true;
  light.shadow.mapSize.set(px, px);
  const { camera } = light.shadow;
  camera.left = camera.bottom = -SHADOW_HALF_M;
  camera.right = camera.top = SHADOW_HALF_M;
  camera.near = 0.5;
  camera.far = 9;
  light.shadow.bias = -0.0006;
  light.shadow.normalBias = 0.009;
  light.shadow.radius = radius;
}

export class PortraitLight {
  readonly key: DirectionalLight;
  readonly sun: DirectionalLight;
  private readonly all: DirectionalLight[] = [];
  /** The stone under the figure; only where the painting has one. */
  readonly floor: Mesh<CircleGeometry, ShadowMaterial> | null;

  constructor(scene: Scene, { onStone }: { readonly onStone: boolean }) {
    const rig = PORTRAIT_LIGHT;
    scene.add(new HemisphereLight(rig.sky, rig.ground, rig.ambient));
    const add = ({ color, light: strength, at }: RigLight) => {
      const light = new DirectionalLight(color, strength);
      light.position.set(at[0], at[1], at[2]);
      light.target.position.set(0, MIDDLE_M, 0);
      scene.add(light, light.target);
      this.all.push(light);
      return light;
    };
    this.key = add(rig.key);
    this.sun = add(rig.sun);
    add(rig.shade);
    add(rig.front);
    castShadow(this.key, SHADOW_PX.key, 4);
    if (onStone) castShadow(this.sun, SHADOW_PX.sun, 5);
    this.floor = onStone ? stone() : null;
    if (this.floor) scene.add(this.floor);
  }

  /** The shadow comes with the figure that throws it (0–1). */
  setFloor(share: number): void {
    if (!this.floor) return;
    this.floor.visible = share > 0;
    this.floor.material.opacity = FLOOR_SHADOW * share;
  }

  dispose(): void {
    for (const light of this.all) light.dispose();
    this.floor?.geometry.dispose();
    this.floor?.material.dispose();
  }
}
