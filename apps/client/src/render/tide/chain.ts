/**
 * P1 (docs/milestones/T1.md §7.4, 3 and 4): the chain of the great anchor, link by link where `chainLinksOf` says (the standing ones are solid in the
 * map), rods with red rags beside its lane, and the light that runs along it. Four draw calls: near links with a shadow, far ones without, rods, light.
 */
import type { TideChain } from '@ronnage/content-schema';
import { chainLinksOf, type ChainLink, type TideGround } from '@ronnage/shared';
import type { BufferGeometry } from 'three';
import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Object3D,
  PlaneGeometry,
  ShaderMaterial,
  Sphere,
  TorusGeometry,
  Vector3,
  type IUniform,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AtmosphereUniforms } from '../atmosphere';
import { FX_BLENDING } from '../fx/shared';
import { mustBeSeen } from '../patient-shaders';
import { drawOnceCovered } from '../warm-draw';
import {
  ATMOSPHERE_UNIFORMS_GLSL,
  WORLD_NOISE_GLSL,
  bindAtmosphereUniforms,
  glslFloat as f,
} from '../world/shader-chunks';
import { LIGHT_GLSL, NO_WAVE, type ChainLight } from './chain-light';
import { swap } from './sheet-material';

/** A ring of iron, stretched along the chain (m). */
const LINK = { radius: 1.25, thick: 0.36, stretch: 1.5 } as const;
/** Within this distance the links are round and throw a shadow (m); the two sets are parted anew after so many metres. */
const NEAR_M = 40;
const RESORT_M = 6;
/** Rods: every n-th link, this far to both sides of it (m). */
export const RODS = { every: 5, asideM: 5.4, highM: 3 } as const;
/** The bed of a pool is no place for a rod (m). */
const ROD_LOWEST_M = -1;
const LIGHT = new Color(0x06c9ae);
/** Half the width of the light around a link (m) and how far it stands over the sand. */
const HALO = { halfM: 5.5, overM: 1.1 } as const;
/** Between these distances (m) the light grows and gains: beside it the figure stays visible, from the pier of Kotvín it must be seen. */
const HALO_FAR = { fromM: 45, toM: 240, grow: 1.9, gain: [0.36, 1.7] } as const;
/** So far the chain moves when it pulls tight (m). */
const PULL_M = 0.07;

/** How a link lies on the ground. Pure. */
export function linkMatrix(link: ChainLink, i: number, groundM: number, out: Matrix4): Matrix4 {
  const body = new Object3D();
  // Its long axis along the chain; a fallen one lies turned out of it.
  const turn = link.pose === 'fallen' ? 0.62 + 0.25 * Math.sin(i * 2.3) : 0.09 * Math.sin(i * 3.1);
  const y = link.pose === 'stands' ? 0.02 : link.pose === 'fallen' ? 0.06 : -0.02;
  body.position.set(link.x, groundM + y + 0.05 * Math.sin(i * 1.7), link.z);
  body.rotation.set(
    link.pose === 'stands' ? 0.1 * Math.sin(i) : Math.PI / 2 - 0.05 - 0.04 * Math.sin(i * 1.3),
    link.heading + Math.PI / 2 + turn,
    0,
    'YXZ',
  );
  body.updateMatrix();
  return out.copy(body.matrix);
}

const ring = (tube: number, around: number): BufferGeometry =>
  new TorusGeometry(LINK.radius, LINK.thick, tube, around).scale(LINK.stretch, 1, 1);

interface ChainUniforms {
  readonly uChainWave: IUniform<number>;
  readonly uChainPull: IUniform<number>;
  readonly uChainGain: IUniform<number>;
}

function linkMaterial(air: AtmosphereUniforms, chain: ChainUniforms): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ color: 0x5a5a58 });
  material.name = 'tide:chain';
  mustBeSeen(material);
  material.customProgramCacheKey = () => 'tide-chain';
  material.onBeforeCompile = (shader) => {
    bindAtmosphereUniforms(shader, air);
    Object.assign(shader.uniforms, chain);
    shader.vertexShader = swap(
      shader.vertexShader,
      '#include <common>',
      '#include <common>\nattribute float aPlace;\nuniform float uChainPull;\nvarying float vPlace;\nvarying vec3 vLink;\nvarying vec3 vLinkWorld;',
    );
    shader.vertexShader = swap(
      shader.vertexShader,
      '#include <begin_vertex>',
      `#include <begin_vertex>
vPlace = aPlace;
vLink = position;
vLinkWorld = (instanceMatrix * vec4(position, 1.0)).xyz;
transformed.x += uChainPull * ${f(PULL_M)};`,
    );
    shader.fragmentShader = swap(
      shader.fragmentShader,
      '#include <common>',
      `#include <common>
varying float vPlace;
varying vec3 vLink;
varying vec3 vLinkWorld;
uniform float uChainWave;
uniform float uChainGain;
${ATMOSPHERE_UNIFORMS_GLSL}
${WORLD_NOISE_GLSL}
${LIGHT_GLSL}`,
    );
    shader.fragmentShader = swap(
      shader.fragmentShader,
      '#include <color_fragment>',
      `#include <color_fragment>
float linkN = wNoise(vLinkWorld.xz * 2.3 + vLinkWorld.y * 1.7) * 0.6 + wNoise(vLinkWorld.zy * 6.1 + vLinkWorld.x * 3.0) * 0.4;
diffuseColor.rgb *= 0.7 + 0.6 * linkN;
// Rust in patches, weed where the sea stands every tide.
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.17, 0.075, 0.035) * (0.7 + 0.7 * linkN), 0.75 * smoothstep(0.5, 0.72, wNoise(vLinkWorld.xz * 0.9 + 3.0) * 0.6 + linkN * 0.4));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.045, 0.075, 0.03), 0.8 * (1.0 - smoothstep(-0.55, 0.15, vLinkWorld.y + 0.5 * (linkN - 0.5))));`,
    );
    shader.fragmentShader = swap(
      shader.fragmentShader,
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
float linkLight = tideLight(vPlace, uChainWave);
if (linkLight > 0.001) {
  // A line around both flat sides of the ring, the iron beside it only gleams.
  float linkRim = length(vec2(vLink.x / ${f(LINK.stretch)}, vLink.y)) - ${f(LINK.radius)};
  float linkBand = 1.0 - smoothstep(0.07, 0.19, abs(linkRim));
  totalEmissiveRadiance += vec3(${f(LIGHT.r)}, ${f(LIGHT.g)}, ${f(LIGHT.b)}) * linkLight * (0.22 + 2.4 * linkBand) * uChainGain;
}`,
    );
  };
  return material;
}

/** A rod of birch with a red rag; colours per vertex. */
function rodGeometry(): BufferGeometry {
  const painted = (geometry: BufferGeometry, hex: number): BufferGeometry => {
    const { r, g, b } = new Color(hex);
    const { count } = geometry.getAttribute('position');
    geometry.setAttribute(
      'color',
      new Float32BufferAttribute(Array.from({ length: count }, () => [r, g, b]).flat(), 3),
    );
    return geometry;
  };
  const rod = painted(new CylinderGeometry(0.045, 0.08, RODS.highM, 5, 1, true), 0xa89c88);
  const rag = painted(new BoxGeometry(0.55, 0.3, 0.04), 0xb8402e);
  rod.translate(0, RODS.highM / 2 - 0.3, 0);
  rag.translate(0.29, RODS.highM - 0.55, 0);
  const merged = mergeGeometries([rod, rag]);
  rod.dispose();
  rag.dispose();
  return merged;
}

const HALO_VERTEX = `
attribute vec4 aAt;
uniform float uChainWave;
varying vec2 vAt;
varying float vLight;
${LIGHT_GLSL}
void main() {
  vAt = position.xy;
  vLight = tideLight(aAt.w, uChainWave);
  vec4 mv = viewMatrix * vec4(aAt.xyz, 1.0);
  float far = smoothstep(${f(HALO_FAR.fromM)}, ${f(HALO_FAR.toM)}, -mv.z);
  vLight *= mix(${f(HALO_FAR.gain[0])}, ${f(HALO_FAR.gain[1])}, far);
  mv.xy += position.xy * ${f(HALO.halfM)} * mix(1.0, ${f(HALO_FAR.grow)}, far);
  gl_Position = vLight < 0.002 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mv;
}`;
const HALO_FRAGMENT = `
uniform vec3 uColor;
uniform float uChainGain;
varying vec2 vAt;
varying float vLight;
void main() {
  float r = length(vAt);
  if (r >= 1.0) discard;
  float soft = (1.0 - r) * (1.0 - r);
  gl_FragColor = vec4(uColor * vLight * uChainGain * (0.1 * soft + 0.5 * soft * soft * soft), 1.0);
  #include <colorspace_fragment>
  gl_FragColor.a = 0.0;
}`;

export class Chain {
  readonly group = new Group();
  private readonly uniforms: ChainUniforms = {
    uChainWave: { value: NO_WAVE },
    uChainPull: { value: 0 },
    uChainGain: { value: 1 },
  };
  private readonly links: readonly ChainLink[];
  private readonly matrices: readonly Matrix4[];
  private readonly near: InstancedMesh<BufferGeometry, MeshLambertMaterial>;
  private readonly far: InstancedMesh<BufferGeometry, MeshLambertMaterial>;
  private readonly rods: InstancedMesh<BufferGeometry, MeshLambertMaterial>;
  private readonly halo: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private sorted: { x: number; z: number } | null = null;

  constructor(chain: TideChain, ground: Pick<TideGround, 'heightAt'>, air: AtmosphereUniforms) {
    this.group.name = 'tide:chain';
    this.links = chainLinksOf(chain);
    const count = this.links.length;
    this.matrices = this.links.map((link, i) =>
      linkMatrix(link, i, ground.heightAt(link.x, link.z), new Matrix4()),
    );
    const material = linkMaterial(air, this.uniforms);
    const set = (name: string, geometry: BufferGeometry) => {
      geometry.setAttribute('aPlace', new InstancedBufferAttribute(new Float32Array(count), 1));
      const mesh = new InstancedMesh(geometry, material, count);
      mesh.name = `tide:chain_${name}`;
      mesh.boundingSphere = sphereOf(this.links, ground);
      mesh.receiveShadow = true;
      return mesh;
    };
    this.near = set('near', ring(8, 18));
    this.near.castShadow = true;
    this.far = set('far', ring(4, 8));
    this.rods = rodsOf(this.links, ground);
    this.halo = this.haloOf(ground);
    drawOnceCovered(this.far);
    this.group.add(this.near, this.far, this.rods, this.halo);
  }

  update(
    focus: { readonly x: number; readonly z: number },
    light: ChainLight,
    gain: number,
    fromAfar = false,
  ): void {
    if (!this.sorted || Math.hypot(focus.x - this.sorted.x, focus.z - this.sorted.z) > RESORT_M)
      this.sort(focus);
    this.uniforms.uChainWave.value = light.wave ?? NO_WAVE;
    this.uniforms.uChainPull.value = light.pull;
    this.uniforms.uChainGain.value = gain;
    this.halo.visible = light.wave !== null;
    this.rods.visible = !fromAfar;
  }

  /** The nearest link within `reachM`, null = none. */
  linkBy(
    { x, z }: { readonly x: number; readonly z: number },
    reachM: number,
  ): { readonly x: number; readonly z: number } | null {
    const metres = (link: ChainLink) => Math.hypot(link.x - x, link.z - z);
    const best = this.links.reduce<ChainLink | null>(
      (near, link) => (near && metres(near) <= metres(link) ? near : link),
      null,
    );
    return best && metres(best) < reachM ? best : null;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const mesh of [this.near, this.far, this.rods, this.halo]) mesh.geometry.dispose();
    for (const mesh of [this.near, this.far, this.rods]) mesh.dispose();
    for (const mesh of [this.near, this.rods, this.halo]) mesh.material.dispose();
  }

  private sort(focus: { readonly x: number; readonly z: number }): void {
    this.sorted = { x: focus.x, z: focus.z };
    this.near.count = this.far.count = 0;
    this.links.forEach(({ x, z }, i) => {
      const mesh = Math.hypot(x - focus.x, z - focus.z) < NEAR_M ? this.near : this.far;
      mesh.setMatrixAt(mesh.count, this.matrices[i]!);
      mesh.geometry.getAttribute('aPlace').setX(mesh.count, this.placeOf(i));
      mesh.count += 1;
    });
    for (const mesh of [this.near, this.far]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.geometry.getAttribute('aPlace').needsUpdate = true;
      mesh.visible = mesh.count > 0;
    }
  }

  /** The links are counted from the beach, the light runs towards it. */
  private placeOf(i: number): number {
    return 1 - i / Math.max(1, this.links.length - 1);
  }

  private haloOf(
    ground: Pick<TideGround, 'heightAt'>,
  ): Mesh<InstancedBufferGeometry, ShaderMaterial> {
    const geometry = new InstancedBufferGeometry();
    const plane = new PlaneGeometry(2, 2);
    geometry.index = plane.index;
    geometry.setAttribute('position', plane.getAttribute('position'));
    const at = this.links.flatMap(({ x, z }, i) => [
      x,
      ground.heightAt(x, z) + HALO.overM,
      z,
      this.placeOf(i),
    ]);
    geometry.setAttribute('aAt', new InstancedBufferAttribute(Float32Array.from(at), 4));
    geometry.instanceCount = this.links.length;
    const mesh = new Mesh(
      geometry,
      new ShaderMaterial({
        name: 'tide:chain_light',
        uniforms: { ...this.uniforms, uColor: { value: LIGHT } },
        vertexShader: HALO_VERTEX,
        fragmentShader: HALO_FRAGMENT,
        ...FX_BLENDING,
      }),
    );
    mesh.name = 'tide:chain_light';
    // The warning of the sea.
    mustBeSeen(mesh.material);
    mesh.renderOrder = 6;
    mesh.frustumCulled = false;
    mesh.visible = false;
    return drawOnceCovered(mesh);
  }
}

function sphereOf(links: readonly ChainLink[], ground: Pick<TideGround, 'heightAt'>): Sphere {
  const sphere = new Sphere().setFromPoints(
    links.map(({ x, z }) => new Vector3(x, ground.heightAt(x, z), z)),
  );
  sphere.radius += RODS.asideM + RODS.highM;
  return sphere;
}

/** Where the rods stand. Pure. */
export function rodSpots(
  links: readonly ChainLink[],
  ground: Pick<TideGround, 'heightAt'>,
): readonly { readonly x: number; readonly y: number; readonly z: number }[] {
  return links.flatMap(({ heading, x, z }, i) => {
    if (i % RODS.every !== 1) return [];
    return [-1, 1].flatMap((side) => {
      const at = {
        x: x + Math.cos(heading) * RODS.asideM * side,
        z: z - Math.sin(heading) * RODS.asideM * side,
      };
      const y = ground.heightAt(at.x, at.z);
      return y > ROD_LOWEST_M ? [{ ...at, y }] : [];
    });
  });
}

function rodsOf(
  links: readonly ChainLink[],
  ground: Pick<TideGround, 'heightAt'>,
): InstancedMesh<BufferGeometry, MeshLambertMaterial> {
  const spots = rodSpots(links, ground);
  const material = new MeshLambertMaterial({ vertexColors: true });
  material.name = 'tide:rods';
  const mesh = new InstancedMesh(rodGeometry(), material, spots.length);
  const body = new Object3D();
  spots.forEach(({ x, y, z }, i) => {
    body.position.set(x, y, z);
    body.rotation.set(0.07 * Math.sin(i * 1.9), i * 2.4, 0.09 * Math.cos(i * 2.7));
    body.updateMatrix();
    mesh.setMatrixAt(i, body.matrix);
  });
  mesh.name = 'tide:rods';
  mesh.boundingSphere = sphereOf(links, ground);
  return mesh;
}
