/**
 * P4 (docs/milestones/T2.md §7.4, 6): the water round the stone Zpátky that only its fighter sees. While it is called back the sea stands higher outside of the arena
 * from phase to phase; after the word „Pojď.“ it comes from all sides, without a sound, stops in a circle round the character and runs away again. One disc over the sheet of
 * the shoals, coloured like it, the same on every preset. It is only a picture: the clock of the sea does not know of it.
 */
import {
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshLambertMaterial,
  Vector2,
  Vector4,
} from 'three';
import { nightLightLevel } from '../atmosphere/night-lights';
import { LOOK } from '../tide/sheet-material';
import { glslFloat as f, glslVec3 } from '../world/shader-chunks';

const RINGS = 30;
const SIDES = 60;
const REACH_M = 60;
/** From here on it thins out into the shoals (m). */
const THINS_M = 40;

/** Outside of the arena: how high over the ground in the first and the last phase, and how softly it begins (m). */
const FIGHT = { highM: [0.3, 1.15], gapM: 0.9, lipM: 9, riseMps: 0.3 } as const;
/** „Pojď.“: the circle at the feet, how high it stands and its edge (m); it comes, waits and goes (s). */
export const COMES = {
  ...{ holeM: 2, fromM: 46, highM: 0.42, lipM: 2.4 },
  ...{ comeS: 3.6, waitS: 5, goS: 4 },
} as const;

/** Radius of the dry circle so long after the word (m), null = it is over. Pure. */
export function dryCircleAt(seconds: number): number | null {
  const { comeS, fromM, goS, holeM, waitS } = COMES;
  if (seconds < 0 || seconds >= comeS + waitS + goS) return null;
  const soft = (t: number) => t * t * (3 - 2 * t);
  if (seconds < comeS) return holeM + (fromM - holeM) * (1 - soft(seconds / comeS));
  if (seconds < comeS + waitS) return holeM;
  return holeM + (fromM - holeM) * soft((seconds - comeS - waitS) / goS);
}

export const fightHighM = (heat: number): number =>
  FIGHT.highM[0] + (FIGHT.highM[1] - FIGHT.highM[0]) * heat;

interface Ground {
  readonly x: number;
  readonly z: number;
}

export class WordWater {
  readonly mesh: Mesh<BufferGeometry, MeshLambertMaterial>;
  private readonly uniforms = {
    // x, z and radius of the dry circle, and the width of its edge.
    uWordHole: { value: new Vector4(0, 0, REACH_M, 1) },
    uWordMiddle: { value: new Vector2() },
    uWordHigh: { value: 0 },
    uWordTime: { value: 0 },
    uWordNight: { value: 0 },
  };
  private comesS: number | null = null;

  constructor() {
    const material = new MeshLambertMaterial({ transparent: true, depthWrite: false });
    material.name = 'encounters:water';
    material.customProgramCacheKey = () => 'encounters-water';
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      const head = 'uniform vec4 uWordHole;\nuniform float uWordHigh;\nvarying vec3 vWord;';
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${head}`)
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
float wordAway = distance( position.xz, uWordHole.xy );
float wordHigh = uWordHigh * smoothstep( uWordHole.z, uWordHole.z + uWordHole.w, wordAway );
transformed.y += ${f(LOOK.liftM)} * step( 0.001, uWordHigh ) + wordHigh;
vWord = vec3( position.xz, wordHigh );`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
${head}
uniform vec2 uWordMiddle;
uniform float uWordTime;
uniform float uWordNight;
float wordHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float wordNoise( vec2 p ) {
  vec2 i = floor( p ); vec2 g = fract( p ); g = g * g * ( 3.0 - 2.0 * g );
  return mix( mix( wordHash( i ), wordHash( i + vec2( 1.0, 0.0 ) ), g.x ),
    mix( wordHash( i + vec2( 0.0, 1.0 ) ), wordHash( i + 1.0 ), g.x ), g.y );
}`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
float wordGrain = wordNoise( vWord.xy * 1.3 + uWordTime * 0.25 );
float wordOut = distance( vWord.xy, uWordHole.xy ) - uWordHole.z - ( wordGrain - 0.5 ) * 0.35;
if ( wordOut <= 0.0 || uWordHigh <= 0.0 ) discard;
float wordEnds = 1.0 - smoothstep( ${f(THINS_M)}, ${f(REACH_M - 2)}, distance( vWord.xy, uWordMiddle ) );
vec3 wordWater = mix( ${glslVec3(...LOOK.shallow)}, ${glslVec3(...LOOK.deep)}, smoothstep( 0.05, 0.9, vWord.z ) );
wordWater *= 0.88 + 0.3 * wordNoise( vWord.xy * vec2( 0.45, 1.1 ) - uWordTime * 0.3 );
float wordFoam = ( 1.0 - smoothstep( 0.0, 0.34, wordOut ) ) * smoothstep( 0.22, 0.6, wordNoise( vWord.xy * 3.1 + uWordTime * 0.4 ) );
wordFoam = max( wordFoam, 0.13 * smoothstep( 0.62, 0.92, wordGrain ) * smoothstep( 0.35, 0.7, wordNoise( vWord.xy * 4.3 + uWordTime * 0.3 ) ) );
diffuseColor.rgb = mix( wordWater, vec3( 0.86, 0.95, 0.92 ), wordFoam ) * ( 1.0 - ${f(LOOK.night)} * uWordNight );
diffuseColor.a = max( mix( 0.5, 0.92, smoothstep( 0.02, 0.6, vWord.z ) ), wordFoam ) * smoothstep( 0.0, 0.12, wordOut ) * wordEnds;`,
        );
    };
    this.mesh = new Mesh(disc(), material);
    this.mesh.name = 'encounters:water';
    this.mesh.frustumCulled = false;
    // Over the sheet of the shoals (2), under the marks and the hem (3).
    this.mesh.renderOrder = 2.4;
    this.mesh.visible = false;
  }

  /** The word was said at this place. */
  come(at: Ground, heightAt: (x: number, z: number) => number): void {
    this.comesS = 0;
    this.lay(at, heightAt);
  }

  /** The sea around the arena of the own fight. */
  surround(
    arena: Ground & { readonly radius: number },
    heightAt: (x: number, z: number) => number,
  ) {
    this.comesS = null;
    this.uniforms.uWordHigh.value = 0;
    this.uniforms.uWordHole.value.set(arena.x, arena.z, arena.radius + FIGHT.gapM, FIGHT.lipM);
    this.lay(arena, heightAt);
  }

  /** `heat` = of the own fight, null = none runs. */
  update(dtS: number, timeS: number, heat: number | null, self: Ground | null): void {
    const { uWordHigh, uWordHole, uWordNight, uWordTime } = this.uniforms;
    uWordTime.value = timeS;
    uWordNight.value = nightLightLevel();
    if (this.comesS !== null) {
      this.comesS += dtS;
      const dry = dryCircleAt(this.comesS);
      if (dry === null) this.comesS = null;
      uWordHigh.value = dry === null ? 0 : COMES.highM;
      const { x, y } = uWordHole.value;
      uWordHole.value.set(self?.x ?? x, self?.z ?? y, dry ?? REACH_M, COMES.lipM);
    } else {
      const goal = heat === null ? 0 : fightHighM(heat);
      const step = FIGHT.riseMps * dtS;
      uWordHigh.value += Math.min(Math.max(goal - uWordHigh.value, -step * 3), step);
    }
    this.mesh.visible = uWordHigh.value > 0;
  }

  stop(): void {
    this.comesS = null;
    this.uniforms.uWordHigh.value = 0;
    this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }

  /** Over the ground there, or over the sea that stands on it. */
  private lay({ x, z }: Ground, heightAt: (x: number, z: number) => number): void {
    this.uniforms.uWordMiddle.value.set(x, z);
    const position = this.mesh.geometry.getAttribute('position');
    for (let i = 0; i < position.count; i += 1) {
      const [ring, side] = [Math.floor(i / SIDES), i % SIDES];
      const r = radiusOf(ring);
      const angle = (side / SIDES) * Math.PI * 2;
      const [px, pz] = [x + Math.sin(angle) * r, z + Math.cos(angle) * r];
      position.setXYZ(i, px, heightAt(px, pz), pz);
    }
    position.needsUpdate = true;
  }
}

/** Close together at the feet, wide apart far out. */
const radiusOf = (ring: number): number => 0.6 + (REACH_M - 0.6) * (ring / (RINGS - 1)) ** 1.6;

function disc(): BufferGeometry {
  const geometry = new BufferGeometry();
  const count = RINGS * SIDES;
  geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(count * 3), 3));
  const up = new Float32Array(count * 3);
  for (let i = 1; i < up.length; i += 3) up[i] = 1;
  geometry.setAttribute('normal', new Float32BufferAttribute(up, 3));
  const index: number[] = [];
  for (let ring = 0; ring + 1 < RINGS; ring += 1)
    for (let side = 0; side < SIDES; side += 1) {
      const next = (side + 1) % SIDES;
      const [a, b] = [ring * SIDES + side, ring * SIDES + next];
      index.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
    }
  geometry.setIndex(index);
  return geometry;
}
