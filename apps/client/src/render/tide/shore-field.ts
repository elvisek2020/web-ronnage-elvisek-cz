/**
 * The ground under the sheet of water as the shader asks for it at every pixel: from a texture with one sample every `SHORE_STEP_M`,
 * read as a cubic B-spline. The vertices of the sheet lie 4 m apart, and a foot of a bank between them made of every waterline a staircase.
 */
import type { TideGround } from '@ronnage/shared';
import {
  ClampToEdgeWrapping,
  DataTexture,
  DataUtils,
  HalfFloatType,
  LinearFilter,
  RGBAFormat,
  Vector4,
  type IUniform,
} from 'three';
import { TIDAL_BED_M } from '../world/harbour-bed';
import { glslFloat as f } from '../world/shader-chunks';
import { groundAround } from './sheet-geometry';

/** As the samples of the height field: nothing is known between them. */
export const SHORE_STEP_M = 4;

/** Ground over this beside a bed under that, one sample apart, is a wall: the planks of a pier (m). */
const WALL_M = { topM: 0.1, bedM: -2 } as const;

/**
 * The ground as the picture shows it: a wall stands on its bed (`dropHarbourBed`). The height field leans it over the four metres to the next sample, and by that
 * the water ended 1.4 m short of the planks, with a line of foam beside them.
 */
export function drawnGround(
  ground: Pick<TideGround, 'heightAt' | 'riseAt'>,
): Pick<TideGround, 'heightAt' | 'riseAt'> {
  const isBed = (x: number, z: number) => ground.heightAt(x, z) < WALL_M.bedM;
  return {
    riseAt: (x, z) => ground.riseAt(x, z),
    heightAt: (x, z) => {
      const height = ground.heightAt(x, z);
      if (height <= WALL_M.topM || ground.riseAt(x, z) === 0) return height;
      const s = SHORE_STEP_M;
      const isWall = isBed(x - s, z) || isBed(x + s, z) || isBed(x, z - s) || isBed(x, z + s);
      return isWall ? TIDAL_BED_M : height;
    },
  };
}

export interface ShoreUniforms {
  /** Height of the ground (m), its slope (0 = level), height of the ground around (m), 1 = beside a pier the sheet dives under. */
  readonly uTideShore: IUniform<DataTexture>;
  /** First sample (x, z in m) and 1 / number of samples along x and z. */
  readonly uTideShoreAt: IUniform<Vector4>;
}

export interface ShoreField {
  readonly cols: number;
  readonly rows: number;
  /** z of the first row (m); the first column is x 0. */
  readonly fromZ: number;
  /** Four numbers for every sample (`uTideShore`). */
  readonly values: Float32Array;
}

/** From `fromZ` to the southern end of the zone. `isQuay` = where the sheet lies under every sea, by the height of the ground and of that around. */
export function shoreFieldOf(
  { heightAt }: Pick<TideGround, 'heightAt'>,
  width: number,
  depth: number,
  fromZ: number,
  isQuay: (height: number, around: number) => boolean,
): ShoreField {
  const cols = Math.floor(width / SHORE_STEP_M) + 1;
  const rows = Math.floor((depth - fromZ) / SHORE_STEP_M) + 1;
  const height = Float32Array.from({ length: cols * rows }, (_, v) =>
    heightAt((v % cols) * SHORE_STEP_M, fromZ + Math.floor(v / cols) * SHORE_STEP_M),
  );
  const around = groundAround(height, cols, rows);
  const quay = height.map((h, v) => (isQuay(h, around[v]!) ? 1 : 0));
  const cell = (col: number, row: number) =>
    Math.max(0, Math.min(rows - 1, row)) * cols + Math.max(0, Math.min(cols - 1, col));
  const values = new Float32Array(cols * rows * 4);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const at = (dx: number, dz: number) => height[cell(col + dx, row + dz)]!;
      const beside = [-1, 0, 1].some((dz) =>
        [-1, 0, 1].some((dx) => quay[cell(col + dx, row + dz)] === 1),
      );
      const slope = Math.hypot(at(1, 0) - at(-1, 0), at(0, 1) - at(0, -1)) / (2 * SHORE_STEP_M);
      const v = row * cols + col;
      values.set([height[v]!, slope, around[v]!, beside ? 1 : 0], v * 4);
    }
  }
  return { cols, rows, fromZ, values };
}

function textureOf(values: Float32Array, cols: number, rows: number): DataTexture {
  const texture = new DataTexture(
    Uint16Array.from(values, (value) => DataUtils.toHalfFloat(value)),
    ...[cols, rows],
    RGBAFormat,
    HalfFloatType,
  );
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.wrapS = texture.wrapT = ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

/** Before a scene is there: one sample, for the shader that is made behind the loading screen. */
export const shoreUniforms = (): ShoreUniforms => ({
  uTideShore: { value: textureOf(new Float32Array(4), 1, 1) },
  uTideShoreAt: { value: new Vector4(0, 0, 1, 1) },
});

export function setShore(uniforms: ShoreUniforms, field: ShoreField | null): void {
  uniforms.uTideShore.value.dispose();
  const { cols, rows, fromZ, values } = field ?? {
    ...{ cols: 1, rows: 1, fromZ: 0 },
    values: new Float32Array(4),
  };
  uniforms.uTideShore.value = textureOf(values, cols, rows);
  uniforms.uTideShoreAt.value.set(0, fromZ, 1 / cols, 1 / rows);
}

/** `vec4 tideShoreAt(vec2 xz)`: what `uTideShore` says there; sixteen samples in four reads. */
export const SHORE_GLSL = `
uniform sampler2D uTideShore;
uniform vec4 uTideShoreAt;
vec4 tideShoreAt(vec2 xz) {
  vec2 at = (xz - uTideShoreAt.xy) / ${f(SHORE_STEP_M)};
  vec2 cell = floor(at);
  vec2 t = at - cell;
  vec2 o = 1.0 - t;
  vec2 w0 = o * o * o / 6.0;
  vec2 w3 = t * t * t / 6.0;
  vec2 w1 = (3.0 * t * t * t - 6.0 * t * t + 4.0) / 6.0;
  vec2 g1 = 1.0 - w0 - w1;
  vec2 a = (cell - 0.5 + w1 / (w0 + w1)) * uTideShoreAt.zw;
  vec2 b = (cell + 1.5 + w3 / g1) * uTideShoreAt.zw;
  return mix(
    mix(texture2D(uTideShore, a), texture2D(uTideShore, vec2(b.x, a.y)), g1.x),
    mix(texture2D(uTideShore, vec2(a.x, b.y)), texture2D(uTideShore, b), g1.x), g1.y);
}`;
