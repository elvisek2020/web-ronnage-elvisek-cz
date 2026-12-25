/**
 * The net of one mark: its shape laid on the ground at points a step apart. The exact edge is drawn by the shader from the place
 * inside the shape (`at`), so the net only has to hold the shape and follow the hills. Pure but for the buffers of three.
 */
import type { GroundMarkShape } from '@ronnage/protocol';
import { BufferGeometry, Float32BufferAttribute } from 'three';

/** Never finer or coarser than this many pieces. */
const MAX_PIECES = 160;
/** Corners of a round net stand a little outside, so that its straight sides do not cut the round edge off. */
const ROUND = 1.02;

const pieces = (metres: number, step: number, least: number): number =>
  Math.min(Math.max(Math.ceil(metres / step), least), MAX_PIECES);

/** Points in rows: across × along. */
interface Net {
  readonly across: number;
  readonly along: number;
  /** Metres to the right (`u`) and forward (`v`) of a crossing, both shares 0-1. */
  readonly at: (across: number, along: number) => readonly [u: number, v: number];
}

function netOf(shape: GroundMarkShape, step: number, insideM: number): Net {
  if (shape.kind === 'line') {
    const { len, w } = shape;
    return {
      across: pieces(w, step, 2),
      along: pieces(len, step, 2),
      at: (across, along) => [(across - 0.5) * w, along * len],
    };
  }
  const inner = shape.kind === 'ring' ? Math.max(shape.inner - insideM, 0) / ROUND : 0;
  const outer = shape.r * ROUND;
  const angle = shape.kind === 'cone' ? (shape.deg * Math.PI) / 180 : Math.PI * 2;
  return {
    across: pieces(angle * shape.r, step, shape.kind === 'cone' ? 6 : 24),
    along: pieces(outer - inner, step, 2),
    at(across, along) {
      const turn = (across - 0.5) * angle;
      const away = inner + (outer - inner) * along;
      return [Math.sin(turn) * away, Math.cos(turn) * away];
    },
  };
}

/**
 * Positions around the origin of the mark (y = the height there), `at` = metres to its right and forward. `heading` as on the wire:
 * 0 = +Z, π/2 = +X. `insideM`: of a ring, so much of its middle is in the net too.
 */
export function markNet(
  { shape, x, z, heading }: { shape: GroundMarkShape; x: number; z: number; heading: number },
  heightAt: (x: number, z: number) => number,
  step: number,
  insideM = 0,
): { geometry: BufferGeometry; y: number } {
  const { across, along, at } = netOf(shape, step, insideM);
  const y = heightAt(x, z);
  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  const positions: number[] = [];
  const places: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= along; j += 1) {
    for (let i = 0; i <= across; i += 1) {
      const [u, v] = at(i / across, j / along);
      const dx = u * cos + v * sin;
      const dz = v * cos - u * sin;
      positions.push(dx, heightAt(x + dx, z + dz) - y, dz);
      places.push(u, v);
      if (i === across || j === along) continue;
      const corner = j * (across + 1) + i;
      const next = corner + across + 1;
      index.push(corner, next, corner + 1, corner + 1, next, next + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('at', new Float32BufferAttribute(places, 2));
  geometry.setIndex(index);
  return { geometry, y };
}
