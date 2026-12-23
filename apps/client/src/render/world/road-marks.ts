/**
 * M6.3 marks of the coast roads (docs/modules/client-render-world.md, "Pobřeží"; medium and high): two
 * broken cart ruts and loose stones on the verges. The ways are read from the ground grid: `traceRoad`
 * follows the dirt out of every gate of the town and from the ends of the stone bridge, so nothing is
 * stored. Ruts fade out before paving, forks and the ends of a trace. Visual only; the traces and the
 * geometry are pure (tested).
 */
import type { MapProp } from '@ronnage/content-schema';
import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshLambertMaterial,
  Uint32BufferAttribute,
} from 'three';
import { propSize } from '../props';
import type { TownPart } from '../town/types';
import { groundTypeAt, hash01, valueNoise, type GroundField } from './ground-palette';
import { WORLD_NOISE_GLSL } from './shader-chunks';
import { SOUTH_TREES_Z } from './south-look';

/** A point of a road: position and its half width (m). */
export interface RoadPoint {
  readonly x: number;
  readonly z: number;
  readonly half: number;
}

const STEP_M = 2;
/** Dirt is looked for this far to both sides (m); wider places are forks and yards. */
const REACH_M = 6;
const FORK_HALF_M = 3.4;
const MAX_LENGTH_M = 320;

/** Middle of the dirt of a road from (x, z) in direction (dx, dz) until it ends. Pure. */
export function traceRoad(
  ground: GroundField,
  x: number,
  z: number,
  dx: number,
  dz: number,
): RoadPoint[] {
  const dirt = (px: number, pz: number) =>
    groundTypeAt(ground, Math.floor(px / ground.cellSize), Math.floor(pz / ground.cellSize)) ===
    'dirt';
  const points: RoadPoint[] = [];
  let hx = dx;
  let hz = dz;
  let px = x;
  let pz = z;
  // Paving before the first dirt, a pinch of the verges at a fork.
  let blind = 0;
  for (let s = 0; s < MAX_LENGTH_M; s += STEP_M) {
    px += hx * STEP_M;
    pz += hz * STEP_M;
    if (pz < SOUTH_TREES_Z) break;
    // The run of dirt across the way that is nearest to it.
    let best: { offset: number; half: number } | null = null;
    let start: number | null = null;
    for (let o = -REACH_M; o <= REACH_M + 0.5; o += 0.5) {
      const on = o <= REACH_M && dirt(px - hz * o, pz + hx * o);
      if (on && start === null) start = o;
      if (on || start === null) continue;
      const half = (o - 0.5 - start) / 2;
      const offset = start + half;
      if (half >= 1 && (!best || Math.abs(offset) < Math.abs(best.offset))) best = { offset, half };
      start = null;
    }
    if (!best) {
      if (++blind > (points.length > 0 ? 2 : 6)) break;
      continue;
    }
    blind = 0;
    const fork = best.half > FORK_HALF_M;
    const offset = fork ? 0 : best.offset * 0.6;
    const nx = px - hz * offset;
    const nz = pz + hx * offset;
    const last = points.at(-1);
    points.push({ x: nx, z: nz, half: best.half });
    if (last && !fork && last.half <= FORK_HALF_M) {
      const length = Math.hypot(nx - last.x, nz - last.z) || 1;
      hx = hx * 0.7 + ((nx - last.x) / length) * 0.3;
      hz = hz * 0.7 + ((nz - last.z) / length) * 0.3;
      const h = Math.hypot(hx, hz) || 1;
      hx /= h;
      hz /= h;
    }
    px = nx;
    pz = nz;
  }
  return points;
}

/** Roads of a map: out of every town gate and from both ends of the stone bridge. Pure. */
export function roadTraces(ground: GroundField, props: readonly MapProp[]): RoadPoint[][] {
  const traces: RoadPoint[][] = [];
  for (const prop of props) {
    if (prop.model === 'town_gate') {
      traces.push(traceRoad(ground, prop.x, prop.z, Math.sin(prop.rot), Math.cos(prop.rot)));
    }
    if (prop.model === 'bridge' && prop.style === 'stone_base') {
      const half = propSize(prop).width / 2;
      for (const side of [-1, 1]) {
        const dx = Math.cos(prop.rot) * side;
        const dz = -Math.sin(prop.rot) * side;
        traces.push(traceRoad(ground, prop.x + dx * half, prop.z + dz * half, dx, dz));
      }
    }
  }
  return traces.filter((trace) => trace.length > 6);
}

/** Half the gauge of a cart and half the width of a rut (m). */
const GAUGE_M = 0.8;
const RUT_M = 0.34;
/** Ruts come and go over this length at both ends of a trace (m). */
const RUT_FADE_M = 9;
/** At the paving they begin with this much of the fade behind them (m). */
const RUT_START_M = 3;
/** The ruts lie this far above the ground (m). */
const LIFT_M = 0.035;

export interface RutArrays {
  readonly positions: Float32Array;
  /** Across the rut (−1…1), strength 0–1. */
  readonly coords: Float32Array;
  readonly index: Uint32Array;
}

/** Two ribbons along every trace. Pure. */
export function buildRutArrays(
  traces: readonly (readonly RoadPoint[])[],
  heightAt: (x: number, z: number) => number,
): RutArrays {
  const positions: number[] = [];
  const coords: number[] = [];
  const index: number[] = [];
  for (const trace of traces) {
    for (const side of [-1, 1]) {
      const base = positions.length / 3;
      const samples = (trace.length - 1) * 2 + 1;
      for (let i = 0; i < samples; i++) {
        const k = Math.min(Math.floor(i / 2), trace.length - 2);
        const t = i / 2 - k;
        const a = trace[k] as RoadPoint;
        const b = trace[k + 1] as RoadPoint;
        const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
        const nx = -(b.z - a.z) / length;
        const nz = (b.x - a.x) / length;
        const s = (i / 2) * STEP_M;
        const end = (samples - 1) * 0.5 * STEP_M - s;
        const wide = Math.max(a.half, b.half);
        const strength =
          Math.min((s + RUT_START_M) / RUT_FADE_M, end / RUT_FADE_M, 1) *
          Math.min(Math.max((FORK_HALF_M + 0.6 - wide) / 0.8, 0), 1);
        const wander = 0.3 * (valueNoise(s / 7 + 3, side + 5, 871) - 0.5);
        const middle = side * GAUGE_M + wander;
        for (const across of [-1, 1]) {
          const off = middle + across * RUT_M;
          const x = a.x + (b.x - a.x) * t + nx * off;
          const z = a.z + (b.z - a.z) * t + nz * off;
          positions.push(x, heightAt(x, z) + LIFT_M, z);
          coords.push(across, strength);
        }
        if (i === 0) continue;
        const v = base + i * 2;
        // Up for either order of the ribbon's edges (the material draws both sides of the sheet).
        index.push(v - 2, v - 1, v, v, v - 1, v + 1);
      }
    }
  }
  return {
    positions: Float32Array.from(positions),
    coords: Float32Array.from(coords),
    index: Uint32Array.from(index),
  };
}

/** Loose stones on the verges: squat broken pyramids, half in the ground (10 triangles each). Pure. */
export function buildVergeStones(
  traces: readonly (readonly RoadPoint[])[],
  heightAt: (x: number, z: number) => number,
): { positions: Float32Array; colors: Float32Array } {
  const positions: number[] = [];
  const colors: number[] = [];
  const tint = new Color();
  for (const trace of traces) {
    for (let k = 0; k + 1 < trace.length; k++) {
      const a = trace[k] as RoadPoint;
      const b = trace[k + 1] as RoadPoint;
      const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      for (const side of [-1, 1]) {
        const cx = Math.round(a.x * 2);
        const cz = Math.round(a.z * 2) + side * 4096;
        if (a.half > FORK_HALF_M || hash01(cx, cz, 872) > 0.34) continue;
        const off = side * (a.half + 0.35 + 1.1 * hash01(cx, cz, 873));
        const x = a.x - ((b.z - a.z) / length) * off;
        const z = a.z + ((b.x - a.x) / length) * off;
        const radius = 0.13 + 0.24 * hash01(cx, cz, 874) ** 2;
        const height = radius * (0.7 + 0.5 * hash01(cx, cz, 875));
        const y = heightAt(x, z) - radius * 0.25;
        const turn = hash01(cx, cz, 876) * Math.PI;
        const ring = (level: number, share: number) =>
          Array.from({ length: 5 }, (_, i) => {
            const angle = turn + (i / 5) * Math.PI * 2;
            const r = radius * share * (0.75 + 0.5 * hash01(cx + i, cz, 877));
            return [x + Math.cos(angle) * r, y + level, z + Math.sin(angle) * r] as const;
          });
        const low = ring(0, 1);
        const top = ring(height, 0.62);
        const peak = [x, y + height * 1.12, z] as const;
        tint.setHex(0x8f8a80).multiplyScalar(0.7 + 0.5 * hash01(cx, cz, 878));
        const face = (...corners: (readonly [number, number, number])[]) => {
          for (const corner of corners) {
            positions.push(...corner);
            colors.push(tint.r, tint.g, tint.b);
          }
        };
        for (let i = 0; i < 5; i++) {
          const j = (i + 1) % 5;
          face(low[i]!, top[i]!, low[j]!);
          face(low[j]!, top[i]!, top[j]!);
          face(top[i]!, peak, top[j]!);
        }
      }
    }
  }
  return { positions: Float32Array.from(positions), colors: Float32Array.from(colors) };
}

function rutMaterial(): MeshLambertMaterial {
  const material = new MeshLambertMaterial({
    color: 0x5e452c,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side: 2,
  });
  material.name = 'road:ruts';
  material.customProgramCacheKey = () => 'road-ruts';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec2 rutAt;\nvarying vec2 vRut;\nvarying vec2 vRutWorld;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvRut = rutAt;\nvRutWorld = position.xz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec2 vRut;\nvarying vec2 vRutWorld;\n${WORLD_NOISE_GLSL}`,
      )
      .replace(
        '#include <color_fragment>',
        [
          '#include <color_fragment>',
          'float rutN = wNoise(vRutWorld / 0.45) * 0.45 + wNoise(vRutWorld / 1.9 + 7.0) * 0.35 + wNoise(vRutWorld / 0.13) * 0.2;',
          'float rutEdge = 1.0 - smoothstep(0.42, 0.72, abs(vRut.x) + (rutN - 0.5) * 0.9);',
          // Pressed mud: a darker middle with prints, a crumbled rim.
          'diffuseColor.rgb *= mix(1.25, 0.8, smoothstep(0.6, 0.1, abs(vRut.x))) * (0.78 + 0.44 * wNoise(vRutWorld / 0.17 + 3.0));',
          'float rutGap = smoothstep(0.24, 0.5, wNoise(vRutWorld / 4.2 + 3.0) + 0.3 * vRut.y - 0.12);',
          'diffuseColor.a *= 0.52 * rutEdge * rutGap * smoothstep(0.0, 1.0, vRut.y);',
        ].join('\n'),
      )
      // The sheet follows the ground: both sides take its light.
      .replace(
        '#include <normal_fragment_begin>',
        '#include <normal_fragment_begin>\nnormal = normalize(vNormal);',
      );
  };
  return material;
}

export function createRoadMarks(
  ground: GroundField,
  props: readonly MapProp[],
  heightAt: (x: number, z: number) => number,
): TownPart {
  const group = new Group();
  group.name = 'road-marks';
  const traces = roadTraces(ground, props);
  const owned: Mesh<BufferGeometry, MeshLambertMaterial>[] = [];
  if (traces.length > 0) {
    const ruts = buildRutArrays(traces, heightAt);
    const rutGeometry = new BufferGeometry();
    rutGeometry.setAttribute('position', new Float32BufferAttribute(ruts.positions, 3));
    rutGeometry.setAttribute('rutAt', new Float32BufferAttribute(ruts.coords, 2));
    const up = new Float32Array(ruts.positions.length);
    for (let i = 1; i < up.length; i += 3) up[i] = 1;
    rutGeometry.setAttribute('normal', new Float32BufferAttribute(up, 3));
    rutGeometry.setIndex(new Uint32BufferAttribute(ruts.index, 1));
    const rutMesh = new Mesh(rutGeometry, rutMaterial());
    rutMesh.name = 'road:ruts';
    const stones = buildVergeStones(traces, heightAt);
    const stoneGeometry = new BufferGeometry();
    stoneGeometry.setAttribute('position', new Float32BufferAttribute(stones.positions, 3));
    stoneGeometry.setAttribute('color', new Float32BufferAttribute(stones.colors, 3));
    stoneGeometry.computeVertexNormals();
    const stoneMaterial = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
    stoneMaterial.name = 'road:stones';
    const stoneMesh = new Mesh(stoneGeometry, stoneMaterial);
    stoneMesh.name = 'road:stones';
    owned.push(rutMesh, stoneMesh);
    for (const mesh of owned) {
      mesh.geometry.computeBoundingSphere();
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }
  return {
    group,
    setQuality(quality) {
      group.visible = quality.propModels;
    },
    updateView() {},
    pendingWork: () => 0,
    dispose() {
      for (const mesh of owned) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      group.removeFromParent();
    },
  };
}
