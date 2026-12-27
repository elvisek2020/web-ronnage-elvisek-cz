/**
 * V1 (docs/milestones/V1.md §7): the crusts a dream leaves: the only marks that are safe, so they look like nothing that hurts. A mark that threatens is
 * flat, lit and moves; a crust is a **dark raised slab** that stands still, with a cold rim. Shape says it before colour does. It is a body of its
 * own, lit by the sun like the ground, and on every quality the same.
 *
 * Where it carries somebody it gives way in three steps: hairlines, gaps with the glow in them, loose pieces; each one lies deeper and has less of its
 * rim. How far it is says `fights/ground-marks.ts`, nothing is counted here. A clod is the same slab that falls: small, tumbling, without a rim until it lies.
 */
import type { FxGround } from '@ronnage/content-schema';
import type { Group } from 'three';
import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  type IUniform,
  Mesh,
  MeshLambertMaterial,
} from 'three';
import {
  CRACK_STEPS,
  crackStep,
  fallenShare,
  meltedShare,
  type GroundMark,
} from '../../fights/ground-marks';
import { mustBeSeen } from '../patient-shaders';
import { drawOnceCovered } from '../warm-draw';
import type { LayerFrame } from '../world-layer';

/** From the middle outwards: share of the radius, height over the ground (m). A plate with a broken edge, highest there, and a side one sees. */
const PROFILE = [
  [0, 0.16],
  [0.15, 0.16],
  [0.3, 0.16],
  [0.45, 0.16],
  [0.6, 0.16],
  [0.74, 0.16],
  [0.86, 0.19],
  [0.93, 0.26],
  [0.975, 0.27],
  [1, 0.2],
  [1, -0.35],
] as const;
/** So far it is pulled towards the camera (m): the grain of the terrain does not cut it. */
const PULL_M = 0.08;
/** A figure stands so high on it (m), and steps up over this width of its edge. */
const STAND_M = 0.21;
const STEP_M = 0.4;
const SIDES = 72;
/** The outline is made of blocks of so many sides; none reaches beyond the judged radius. */
const BLOCK = 3;
const BLOCK_LESS = 0.02;

/** It comes up out of the ground in this time, its rim flares and calms down, it goes (s). */
const RISES_S = 0.28;
const FLARE_S = 0.9;
const GOES_S = 0.45;
/** How deep it lies after each crack (m), and how much of its rim is left. */
const SUNK_M = [0, 0.015, 0.035, 0.06] as const;
const RIM_LEFT = [1, 0.85, 0.6, 0.35] as const;
/** A step is taken in this time (s). */
const STEP_S = 0.12;
/** Where a clod comes from (m; the camera is not much higher), and how small it is up there. */
const FALLS_M = 7;
const FALLS_SMALL = 0.45;
/** Last breaths at once. */
const MAX_PAST = 8;

const SLAB = '#4e4c59';

interface CrustUniforms {
  readonly uCracks: IUniform<number>;
  readonly uRim: IUniform<number>;
  /** 0 = all of it is there, 1 = nothing. */
  readonly uGone: IUniform<number>;
  readonly uSeed: IUniform<number>;
  readonly uLight: IUniform<number>;
  readonly uRimColor: IUniform<Color>;
  readonly uRimHot: IUniform<Color>;
  readonly uVein: IUniform<Color>;
}
type CrustMesh = Mesh<BufferGeometry, MeshLambertMaterial> & {
  readonly userData: { uniforms: CrustUniforms };
};

interface Drawn {
  readonly mesh: CrustMesh;
  readonly groundM: number;
  mark: GroundMark;
  /** The cracks follow their step. */
  cracks: number;
}
interface Past {
  readonly mesh: CrustMesh;
  readonly fromMs: number;
  readonly fromM: number;
}

const chance = (i: number, salt: number): number => {
  const s = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

/**
 * The slab round (x, z), its feet on the ground at every point. Everywhere inside of the judged radius: whoever stands on what is drawn is safe.
 * `aCrust` = share of the radius, height of the point over the ground (m).
 */
export function crustGeometry(
  { x, z }: { readonly x: number; readonly z: number },
  r: number,
  heightAt: (x: number, z: number) => number,
  seed: number,
): { geometry: BufferGeometry; y: number } {
  const y = heightAt(x, z);
  const positions: number[] = [];
  const crust: number[] = [];
  const index: number[] = [];
  for (const [share, up] of PROFILE) {
    for (let i = 0; i <= SIDES; i += 1) {
      const block = Math.floor((i % SIDES) / BLOCK);
      const edge = Math.max((share - 0.7) / 0.3, 0);
      const out = share * (1 - BLOCK_LESS * chance(block, seed) * edge) * r;
      const angle = (i / SIDES) * Math.PI * 2;
      const [dx, dz] = [Math.sin(angle) * out, Math.cos(angle) * out];
      const lift = share > 0.9 && up > 0 ? up * (0.7 + 0.6 * chance(block, seed + 9)) : up;
      positions.push(dx, heightAt(x + dx, z + dz) - y + lift, dz);
      crust.push(share, lift);
    }
  }
  const across = SIDES + 1;
  for (let ring = 0; ring + 1 < PROFILE.length; ring += 1) {
    for (let i = 0; i < SIDES; i += 1) {
      const a = ring * across + i;
      const b = a + across;
      if (ring > 0) index.push(a, b, a + 1);
      index.push(a + 1, b, b + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aCrust', new Float32BufferAttribute(crust, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return { geometry, y };
}

const COMMON = '#include <common>';
const BEGIN = '#include <begin_vertex>';
const PROJECT = '#include <project_vertex>';
const COLOR = '#include <color_fragment>';
const EMISSIVE = '#include <emissivemap_fragment>';

const FRAGMENT_HEAD = /* glsl */ `
varying vec2 vCrustAt;
varying vec2 vCrust;
uniform float uCracks;
uniform float uRim;
uniform float uGone;
uniform float uSeed;
uniform float uLight;
uniform vec3 uRimColor;
uniform vec3 uRimHot;
uniform vec3 uVein;
vec2 crustHash( vec2 p ) { p = vec2( dot( p, vec2( 127.1, 311.7 ) ), dot( p, vec2( 269.5, 183.3 ) ) ); return fract( sin( p + uSeed ) * 43758.5453 ); }
float crustNoise( vec2 p ) {
  vec2 cell = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( crustHash( cell ).x, crustHash( cell + vec2( 1.0, 0.0 ) ).x, f.x ), mix( crustHash( cell + vec2( 0.0, 1.0 ) ).x, crustHash( cell + vec2( 1.0, 1.0 ) ).x, f.x ), f.y );
}
// Plates: x = distance to the nearest gap (cells), y = which plate it is.
vec2 crustPlates( vec2 p ) {
  vec2 cell = floor( p );
  vec2 f = fract( p );
  vec2 nearest = vec2( 0.0 );
  vec2 own = vec2( 0.0 );
  float best = 8.0;
  for ( int j = -1; j <= 1; j ++ ) for ( int i = -1; i <= 1; i ++ ) {
    vec2 g = vec2( float( i ), float( j ) );
    vec2 to = g + 0.15 + 0.7 * crustHash( cell + g ) - f;
    float d = dot( to, to );
    if ( d < best ) { best = d; nearest = to; own = cell + g; }
  }
  float gap = 8.0;
  for ( int j = -2; j <= 2; j ++ ) for ( int i = -2; i <= 2; i ++ ) {
    vec2 g = vec2( float( i ), float( j ) );
    vec2 to = g + 0.15 + 0.7 * crustHash( cell + g ) - f;
    vec2 apart = to - nearest;
    if ( dot( apart, apart ) > 0.0001 ) gap = min( gap, dot( 0.5 * ( nearest + to ), normalize( apart ) ) );
  }
  return vec2( gap, crustHash( own + 31.0 ).x );
}
`;

/** Injects the slab into Lambert sources. Pure; throws when three moved a chunk. */
export function crustShader(source: {
  readonly vertexShader: string;
  readonly fragmentShader: string;
}): { vertexShader: string; fragmentShader: string } {
  for (const [shader, chunk] of [
    [source.vertexShader, COMMON],
    [source.vertexShader, BEGIN],
    [source.vertexShader, PROJECT],
    [source.fragmentShader, COMMON],
    [source.fragmentShader, COLOR],
    [source.fragmentShader, EMISSIVE],
  ] as const) {
    if (!shader.includes(chunk)) throw new Error(`crust: shader chunk ${chunk} missing`);
  }
  return {
    vertexShader: source.vertexShader
      .replace(
        COMMON,
        `${COMMON}\nattribute vec2 aCrust;\nvarying vec2 vCrustAt;\nvarying vec2 vCrust;`,
      )
      .replace(BEGIN, `${BEGIN}\nvCrustAt = position.xz;\nvCrust = aCrust;`)
      .replace(
        PROJECT,
        `${PROJECT}\nmvPosition.xyz *= 1.0 - ${PULL_M} / max( - mvPosition.z, 2.0 );\ngl_Position = projectionMatrix * mvPosition;`,
      ),
    fragmentShader: source.fragmentShader
      .replace(COMMON, `${COMMON}${FRAGMENT_HEAD}`)
      .replace(
        COLOR,
        `${COLOR}
  float crustBend = crustNoise( vCrustAt * 2.6 ) - 0.5;
  vec2 crustPlate = crustPlates( ( vCrustAt + crustBend * 0.35 ) * 0.78 + uSeed );
  float crustGap = crustPlate.x / 0.78;
  float crustGrain = crustNoise( vCrustAt * 7.0 );
  if ( uGone > 0.0 && crustPlate.y * 0.55 + crustGrain * 0.45 < uGone ) discard;
  // Hairlines are there from the beginning; every step opens them.
  float crustWide = 0.012 + 0.02 * min( uCracks, 1.0 ) + 0.034 * clamp( uCracks - 1.0, 0.0, 1.0 ) + 0.055 * clamp( uCracks - 2.0, 0.0, 1.0 );
  float crustOpen = 1.0 - smoothstep( crustWide * 0.6, crustWide * 1.25, crustGap );
  // Every plate is another piece of stone, with a worn edge along its gaps.
  diffuseColor.rgb *= ( 0.62 + 0.62 * crustPlate.y ) * ( 0.8 + 0.4 * crustGrain );
  diffuseColor.rgb *= 1.0 + 0.55 * exp( - pow( ( crustGap - crustWide - 0.05 ) / 0.035, 2.0 ) );
  diffuseColor.rgb *= 1.0 + 0.5 * smoothstep( 0.84, 0.95, vCrust.x );
  // Its side stands in its own shade.
  diffuseColor.rgb *= mix( 0.35, 1.0, smoothstep( -0.12, 0.14, vCrust.y ) );
  diffuseColor.rgb *= 1.0 - 0.8 * crustOpen;`,
      )
      .replace(
        EMISSIVE,
        `${EMISSIVE}
  float crustRim = smoothstep( 0.925, 0.95, vCrust.x ) * smoothstep( 0.05, 0.12, vCrust.y );
  float crustTop = exp( - pow( ( vCrust.x - 0.975 ) / 0.02, 2.0 ) );
  // The gaps go through the rim, so it falls apart with the plates.
  float crustWhole = 1.0 - crustOpen * min( uCracks, 1.0 );
  totalEmissiveRadiance += mix( uRimColor, uRimHot, crustTop * 0.75 ) * crustRim * ( 0.72 + 0.5 * crustTop ) * uRim * uLight * crustWhole;
  // By night the plates stay visible: a black disc with a bright rim would be a hole.
  totalEmissiveRadiance += diffuseColor.rgb * ( 0.08 + 0.42 * ( 1.0 - uLight ) );
  // A breath of it lies on the slab, never on its middle.
  totalEmissiveRadiance += uRimColor * smoothstep( 0.72, 0.93, vCrust.x ) * ( 1.0 - crustRim ) * 0.1 * uRim * uLight;
  // What is under it shines through where it gives way.
  totalEmissiveRadiance += uVein * crustOpen * min( uCracks, 1.0 ) * ( 0.75 + 0.35 * uCracks ) * uLight;`,
      ),
  };
}

function createMaterial(look: FxGround, seed: number): CrustMesh['material'] {
  const uniforms: CrustUniforms = {
    uCracks: { value: 0 },
    uRim: { value: 0 },
    uGone: { value: 0 },
    uSeed: { value: seed },
    uLight: { value: 1 },
    uRimColor: { value: new Color(look.safe.fill) },
    uRimHot: { value: new Color(look.safe.edge) },
    uVein: { value: new Color(look.patch.fill) },
  };
  const material = new MeshLambertMaterial({ name: 'crust', color: SLAB, flatShading: true });
  material.userData.uniforms = uniforms;
  material.customProgramCacheKey = () => 'ground-crust';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader, crustShader(shader));
    Object.assign(shader.uniforms, uniforms);
  };
  mustBeSeen(material);
  return material;
}

const smooth = (share: number): number => share * share * (3 - 2 * share);
const clamp01 = (value: number): number => Math.min(Math.max(value, 0), 1);

export class CrustFigures {
  private readonly drawn = new Map<number, Drawn>();
  private past: Past[] = [];
  private readonly warm: CrustMesh;

  constructor(
    private readonly group: Group,
    private readonly look: FxGround,
    /** `prefers-reduced-motion`: a clod does not fall, it is there. */
    private readonly calm = false,
  ) {
    const { geometry } = crustGeometry({ x: 0, z: 0 }, 1, () => 0, 1);
    this.warm = this.meshOf(geometry, 1);
    this.warm.name = 'ground-crust-warm-up';
    this.warm.visible = false;
    group.add(drawOnceCovered(this.warm));
  }

  /** Nothing lies there and nothing goes. */
  get idle(): boolean {
    return this.drawn.size === 0 && this.past.length === 0;
  }

  /** `crusts` = all that lie there now; `light` = how bright what glows is, 1 = by day. */
  update(
    crusts: readonly GroundMark[],
    nowMs: number,
    dtS: number,
    heightAt: LayerFrame['heightAt'],
    light: number,
  ): void {
    for (const [id, one] of this.drawn)
      if (!crusts.some((mark) => mark.id === id)) this.drop(id, one.mesh);
    for (const mark of crusts) this.show(this.placed(mark, heightAt), mark, nowMs, dtS, light);
    this.past = this.past.filter(({ mesh, fromM, fromMs }) => {
      const share = (nowMs - fromMs) / (GOES_S * 1000);
      if (share >= 1) {
        dispose(mesh);
        return false;
      }
      const uniforms = mesh.material.userData.uniforms as CrustUniforms;
      uniforms.uGone.value = Math.max(share, 0.001);
      uniforms.uRim.value *= 0.8;
      uniforms.uLight.value = light;
      mesh.position.y = fromM - 0.3 * share;
      return true;
    });
  }

  /** The server says that one is gone; it breaks or melts away before the eyes. */
  end(mark: GroundMark, nowMs: number): void {
    const one = this.drawn.get(mark.id);
    if (!one) return;
    this.drawn.delete(mark.id);
    const uniforms = one.mesh.material.userData.uniforms as CrustUniforms;
    uniforms.uCracks.value = CRACK_STEPS;
    one.mesh.name = 'ground-crust-past';
    this.past.push({ mesh: one.mesh, fromMs: nowMs, fromM: one.mesh.position.y });
    if (this.past.length > MAX_PAST) dispose(this.past.shift()!.mesh);
  }

  /** How much higher somebody stands at (x, z) (`raised.ts`). */
  raisedAt(x: number, z: number): number {
    let most = 0;
    for (const { groundM, mark, mesh } of this.drawn.values()) {
      if (mark.shape.kind !== 'circle' || mesh.scale.x < 1) continue;
      const inside = mark.shape.r - Math.hypot(x - mark.x, z - mark.z);
      if (inside <= 0) continue;
      // It takes along whoever stands there when it comes up and when it sinks.
      const high = STAND_M + mesh.position.y - groundM;
      most = Math.max(most, high * Math.min(inside / STEP_M, 1));
    }
    return most;
  }

  leave(): void {
    for (const [id, { mesh }] of this.drawn) this.drop(id, mesh);
    for (const { mesh } of this.past) dispose(mesh);
    this.past = [];
  }

  dispose(): void {
    this.leave();
    dispose(this.warm);
  }

  private placed(mark: GroundMark, heightAt: LayerFrame['heightAt']): Drawn {
    const before = this.drawn.get(mark.id);
    if (before) return before;
    const r = mark.shape.kind === 'circle' ? mark.shape.r : 1;
    // Every one has its own cracks, and always the same.
    const seed = (mark.id * 0.618) % 17;
    const { geometry, y } = crustGeometry(mark, r, heightAt, seed);
    const mesh = this.meshOf(geometry, seed);
    mesh.name = `ground-crust:${mark.id}`;
    mesh.position.set(mark.x, y, mark.z);
    this.group.add(mesh);
    const one = { mesh, mark, groundM: y, cracks: crackStep(mark, 0) };
    this.drawn.set(mark.id, one);
    return one;
  }

  private show(one: Drawn, mark: GroundMark, nowMs: number, dtS: number, light: number): void {
    const { groundM, mesh } = one;
    one.mark = mark;
    const uniforms = mesh.material.userData.uniforms as CrustUniforms;
    const step = crackStep(mark, nowMs);
    const by = dtS / STEP_S;
    one.cracks += Math.min(Math.max(step - one.cracks, -by), by);
    const low = Math.floor(one.cracks);
    const between = (values: readonly number[]) =>
      values[low]! + ((values[low + 1] ?? values[low]!) - values[low]!) * (one.cracks - low);

    const { bornAtMs, bornOldMs, clod } = mark.crust!;
    const ageS = (nowMs - bornAtMs + bornOldMs) / 1000;
    const fallen = this.calm ? 1 : fallenShare(mark, nowMs);
    const lies = clod ? (this.calm ? ageS : ageS - 0.45) : ageS;
    const rises = clod && !this.calm ? 1 : smooth(clamp01(ageS / RISES_S));
    const flare = lies < 0 ? 0 : 1 + 0.9 * (1 - clamp01(lies / FLARE_S)) ** 2;
    uniforms.uCracks.value = one.cracks;
    // No rim in the air: something that falls and shines is an attack.
    uniforms.uRim.value = fallen < 1 ? 0 : between(RIM_LEFT) * flare * clamp01(lies / 0.12);
    uniforms.uLight.value = light;
    // With the last tenth of a crust its pieces come loose.
    uniforms.uGone.value = Math.max(meltedShare(mark, nowMs) - 0.9, 0) * 2;
    const high = (1 - fallen * fallen) * FALLS_M;
    mesh.position.y = groundM + high - (1 - rises) * 0.32 - between(SUNK_M);
    const small = fallen < 1 ? FALLS_SMALL + (1 - FALLS_SMALL) * fallen : 1;
    mesh.scale.setScalar(small);
    const tumble = 1 - fallen;
    mesh.rotation.set(tumble * 0.7, tumble * 1.6, tumble * -0.5);
  }

  private meshOf(geometry: BufferGeometry, seed: number): CrustMesh {
    const mesh = new Mesh(geometry, createMaterial(this.look, seed)) as unknown as CrustMesh;
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    // A clod is not where its geometry says.
    mesh.frustumCulled = false;
    return mesh;
  }

  private drop(id: number, mesh: CrustMesh): void {
    this.drawn.delete(id);
    dispose(mesh);
  }
}

function dispose(mesh: CrustMesh): void {
  mesh.removeFromParent();
  mesh.geometry.dispose();
  mesh.material.dispose();
}
