/**
 * H1 (docs/modules/client-castle.md „Skála“): the rock the castle Strážov stands on, and the cut bank of its moat. The height field has one sample
 * every four metres, so a cliff of eight metres is a single tilted plane there, and beside the open cells of the castle the relief of the terrain
 * (`world/rock-relief.ts`) is switched off. This is a skin of broken rock over those planes: along the crest runs a path, every step of it follows the
 * land down to where it is level again, and stands out of it in buttresses, blocks and chips: in the wedge between the land and the plumb line over
 * its foot, so there is room for it and nothing has to be cut off.
 *
 * Only a picture: it covers land the map closed as rock and never reaches farther than its foot (tested), so nobody who may stand somewhere
 * stands in it. Geometry is pure and deterministic.
 */
import { createFloorField } from '@ronnage/content-schema';
import { CASTLE, CASTLE_BRIDGE, type CollisionGrid } from '@ronnage/shared';
import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  Uint32BufferAttribute,
  type MeshLambertMaterial,
} from 'three';
import { broken, brokenRockMaterial } from '../world/broken-rock';
import { valueNoise } from '../world/ground-palette';
import { hasCastle, MOAT_LEVEL_M } from '../world/moat';
import type { TownContext, TownPart } from './types';

type LandAt = (x: number, z: number) => number;
/** Whether somebody may stand at a point (the collision grid of the zone): never beyond its edge. */
export type IsOpen = (x: number, z: number) => boolean;
export const openIn =
  ({ blocked, cols, cellSize }: CollisionGrid): IsOpen =>
  (x, z) =>
    x >= 0 &&
    x < cols * cellSize &&
    blocked[Math.floor(z / cellSize) * cols + Math.floor(x / cellSize)] === 0;
type Point = readonly [x: number, z: number];

/** A path along a crest: whoever walks it has the drop on the right hand. */
interface Crest {
  readonly points: readonly Point[];
  /** Masonry stands behind it: the rock covers the level strip up to the foot of the walls, at most this far (m). 0 = one walks up to its very edge, or another skin lies over it. */
  readonly behind: number;
}
const CRESTS: readonly Crest[] = [
  {
    // Northern cliff with the spur of the terrace, western and southern cliff.
    points: [
      ...([[990, 496], [977.5, 496], [973, 492.2], [959, 492.2], [954.5, 496]] as const), // prettier-ignore
      ...([[914, 496], [912, 498], [912, 558], [914, 560], [990, 560]] as const), // prettier-ignore
    ],
    behind: 6.4,
  },
  // The bank of the ward.
  {
    points: [
      [991, 576],
      [913, 576],
    ],
    behind: 0,
  },
  // Where the western arm of the moat begins: the shoulder of the rock breaks off into the water.
  {
    points: [
      [901, 540.4],
      [913, 540.4],
    ],
    behind: 0,
  },
];

/** Metres between two columns of points; rows on the level strip behind the crest and down the drop. */
const STEP_M = 0.7;
const ROWS_BEHIND = 3;
/** The direction of the drop turns over so many columns to both sides of a corner: in a hollow one the columns must not cross before the foot. */
const TURN = 8;
const ROWS = 20;
/** So far the land is followed down (m), and what is flatter than this counts as the foot (rise per metre). */
const REACH_M = 14;
const FOOT_SLOPE = 0.35;
/** The foot moves at most so many metres from the crest per metre along it: otherwise the triangles between two columns are torn out long. */
const FOOT_TURN = 1.1;
/** In its bays the foot steps back by up to this share: otherwise the lower half of a cliff would be one plane plumb over an even line. */
const BAY = 0.32;
/** Mean slope from which the land is rock at all, and from which it is broken with full strength. */
const ROCKY: readonly [number, number] = [0.42, 0.62];
/** The more room, the smaller the share of it the rock may take: this times the room over their sum (m). And where nobody can stand before it its foot lies this much farther out than that of the land. */
const OUT_M = 5;
const BEFORE_FOOT_M = 1.5;
/** The skin lies so far over the land: more than its small unevenness (`GROUND_HEIGHT_AMPLITUDE` of rock). */
const COVER_M = 0.52;
/** Half the width of the bridge with its parapets: nothing may stand up in it (m). */
const BRIDGE_HALF_M = CASTLE_BRIDGE.width / 2 + 0.9;
/** Under a floor over the land (the bridge) the rock stays so far below it (m). */
const UNDER_FLOOR_M = 1;

const clamp = (t: number) => Math.min(Math.max(t, 0), 1);
const smooth = (a: number, b: number, t: number) => {
  const s = clamp((t - a) / (b - a));
  return s * s * (3 - 2 * s);
};

interface Station {
  readonly x: number;
  readonly z: number;
  /** Metres along the path. */
  readonly s: number;
  /** Unit vector down the drop. */
  nx: number;
  nz: number;
}

/** Points every `STEP_M` along a crest with the direction of the drop, turned evenly round the corners. */
function stations({ points }: Crest): Station[] {
  const out: Station[] = [];
  let s = 0;
  for (let k = 1; k < points.length; k++) {
    const [ax, az] = points[k - 1]!;
    const [bx, bz] = points[k]!;
    const length = Math.hypot(bx - ax, bz - az);
    const [dx, dz] = [(bx - ax) / length, (bz - az) / length];
    const count = Math.max(1, Math.round(length / STEP_M));
    for (let i = k === 1 ? 0 : 1; i <= count; i++) {
      const t = (i / count) * length;
      out.push({ x: ax + dx * t, z: az + dz * t, s: s + t, nx: -dz, nz: dx });
    }
    s += length;
  }
  const raw = out.map(({ nx, nz }) => [nx, nz] as const);
  out.forEach((at, i) => {
    let [x, z] = [0, 0];
    for (let k = Math.max(0, i - TURN); k <= Math.min(raw.length - 1, i + TURN); k++) {
      x += raw[k]![0];
      z += raw[k]![1];
    }
    const l = Math.hypot(x, z);
    [at.nx, at.nz] = [x / l, z / l];
  });
  return out;
}

/** Metres from the crest to where the land is level again. */
function footOf(landAt: LandAt, { x, z, nx, nz }: Station): number {
  const at = (d: number) => landAt(x + nx * d, z + nz * d);
  const isFlat = (d: number) => at(d - 0.5) - at(d + 0.5) < FOOT_SLOPE;
  // A shoulder halfway down is no foot.
  for (let d = 1.5; d < REACH_M; d += 0.25) if (isFlat(d) && isFlat(d + 3)) return d;
  return REACH_M;
}

/** Metres from the crest to the foot, or to the first cell somebody may stand in: the skin ends before it. */
function reachOf(isOpen: IsOpen, { x, z, nx, nz }: Station, foot: number): number {
  for (let d = 0.6; d < foot + 0.3; d += 0.1)
    for (const aside of [0, 0.4, -0.4])
      if (isOpen(x + nx * d - nz * aside, z + nz * d + nx * aside)) return Math.min(foot, d - 0.2);
  return foot;
}

/** Every foot at most `FOOT_TURN` farther out than its neighbours allow. */
function evenFeet(feet: number[], columns: readonly Station[]): number[] {
  const out = [...feet];
  const pull = (k: number, from: number) => {
    const along = Math.abs(columns[k]!.s - columns[from]!.s);
    out[k] = Math.min(out[k]!, out[from]! + FOOT_TURN * along);
  };
  for (let k = 1; k < out.length; k++) pull(k, k - 1);
  for (let k = out.length - 2; k >= 0; k--) pull(k, k + 1);
  return out;
}

export interface CragArrays {
  readonly positions: Float32Array;
  readonly shades: Float32Array;
  readonly index: Uint32Array;
}

/** Points of one column, from behind the crest to the foot. */
export const CRAG_COLUMN = ROWS_BEHIND + ROWS;

/** The skin over the cliffs of the castle. `landAt` = the land without floors, `floorAt` = the floor over it. Pure. */
export function buildCrag(
  landAt: LandAt,
  isOpen: IsOpen,
  floorAt: (x: number, z: number) => number | null = () => null,
): CragArrays {
  const positions: number[] = [];
  const shades: number[] = [];
  const index: number[] = [];
  /** Whoever walks over the bridge does not stand in the rock beneath it. */
  const isStoodOn: IsOpen = (x, z) => isOpen(x, z) && floorAt(x, z) === null;
  for (const crest of CRESTS) {
    const columns = stations(crest);
    const free = evenFeet(
      columns.map((at) => {
        const bay = smooth(0.35, 0.8, valueNoise(at.s / 3.7, 0.5, 919));
        return reachOf(isStoodOn, at, footOf(landAt, at) + BEFORE_FOOT_M) * (1 - BAY * bay);
      }),
      columns,
    );
    columns.forEach((at, column) => {
      const { x, z, nx, nz, s } = at;
      // A side of a triangle must not cut the corner of an open cell either.
      const foot = Math.min(...free.slice(Math.max(0, column - 1), column + 2));
      const top = landAt(x, z);
      const drop = top - landAt(x + nx * foot, z + nz * foot);
      // Under the walls it is one rock all round, also where a gentler shoulder comes up to it.
      const rocky = Math.max(
        smooth(ROCKY[0], ROCKY[1], drop / foot),
        crest.behind > 0 && drop > 2 ? 0.85 : 0,
      );
      // Towards the end of a crest the skin sinks into the land.
      const last = columns.length - 1;
      const strength = rocky * smooth(0, 5, Math.min(column, last - column));
      const cover = COVER_M * strength - 1.4 * (1 - Math.min(strength * 2, 1));
      const inBridge = Math.abs(x - CASTLE.x) < BRIDGE_HALF_M;
      // One looks at this edge from the ground on top of it: nothing stands up there.
      const level = inBridge || crest.behind === 0;
      let behind = 0;
      if (!level)
        while (behind < crest.behind && !isOpen(x - nx * (behind + 0.5), z - nz * (behind + 0.5)))
          behind += 0.1;
      const point = (px: number, y: number, pz: number, shade: number) => {
        const floor = floorAt(px, pz);
        positions.push(px, floor === null ? y : Math.min(y, floor - UNDER_FLOOR_M), pz);
        shades.push(shade);
      };
      // The level strip up to the foot of the wall, which stands on it.
      for (let row = 0; row < ROWS_BEHIND; row++) {
        const d = behind * (1 - row / ROWS_BEHIND);
        const [px, pz] = [x - nx * d, z - nz * d];
        const uneven = 0.16 * (valueNoise(px / 1.9, pz / 1.9, 918) - 0.5);
        point(px, landAt(px, pz) + (level ? -0.5 : cover + uneven), pz, 0.9);
      }
      for (let row = 0; row < ROWS; row++) {
        const down = row / (ROWS - 1);
        const d = foot * down;
        const land = landAt(x + nx * d, z + nz * d);
        const { share, tone } = broken(s, land);
        // The rock stands in the wedge between the land and the plumb line over its foot.
        const room = foot - d;
        const wide = ((0.05 + 0.95 * share) * OUT_M) / (room + OUT_M);
        const away = d + strength * room * wide * (level ? smooth(0, 0.22, down) : 1);
        let y = land + cover * (1 - smooth(0.6, 1, down)) + 0.2 * strength * (share - 0.5);
        if (level) y = Math.min(y, top - (row === 0 ? 0.25 : 0.12));
        if (row === ROWS - 1) y = land - 0.5;
        // What stands back is dark, blocks have tones of their own.
        point(x + nx * away, y, z + nz * away, (0.86 + 0.24 * tone) * (0.62 + 0.5 * share));
      }
    });
    const base = positions.length / 3 - columns.length * CRAG_COLUMN;
    for (let column = 0; column + 1 < columns.length; column++)
      for (let row = 0; row + 1 < CRAG_COLUMN; row++) {
        const a = base + column * CRAG_COLUMN + row;
        const [b, c, e] = [a + 1, a + CRAG_COLUMN, a + CRAG_COLUMN + 1];
        // The diagonal turns from quad to quad, so no direction runs through the whole rock.
        if ((column + row) % 2) index.push(a, b, c, b, e, c);
        else index.push(a, e, c, a, b, e);
      }
  }
  return {
    positions: Float32Array.from(positions),
    shades: Float32Array.from(shades),
    index: Uint32Array.from(index),
  };
}

/** Farther than this from the middle of the court the bare land is enough (m). */
const VIEW_M = 700;

/** Wet and dark where the moat laps at it. */
const MOAT_WET = [
  `  float cragWet = 1.0 - smoothstep(0.1, 0.75, vCragAt.y - ${MOAT_LEVEL_M.toFixed(2)} + 0.4 * (cragGrain - 0.5));`,
  '  cragWet *= step(541.0, vCragAt.z);',
].join('\n');

/** The rock of the castle in the scene; a zone without the castle has none. */
export function createCastleCrag(
  { scene, uniforms }: Pick<TownContext, 'scene' | 'uniforms'>,
  landAt: LandAt,
  /** Null = nobody knows where one may stand, so the bare land has to do. */
  isOpen: IsOpen | null,
): TownPart {
  const group = new Group();
  group.name = 'castle:rock';
  const exists = hasCastle(scene) && isOpen !== null;
  const floors = createFloorField(scene.floors);
  let mesh: Mesh<BufferGeometry, MeshLambertMaterial> | null = null;
  const build = () => {
    const { positions, shades, index } = buildCrag(landAt, isOpen!, (x, z) => floors.at(x, z));
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setAttribute('cragShade', new Float32BufferAttribute(shades, 1));
    geometry.setIndex(new Uint32BufferAttribute(index, 1));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    mesh = new Mesh(geometry, brokenRockMaterial(uniforms, 'castle:crag', MOAT_WET));
    mesh.name = 'castle:crag';
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  };
  return {
    group,
    setQuality() {},
    updateView(camera) {
      if (!exists) return;
      if (!mesh) build();
      group.visible = Math.hypot(camera.x - CASTLE.x, camera.z - CASTLE.z) < VIEW_M;
    },
    pendingWork: () => (exists && !mesh ? 1 : 0),
    dispose() {
      mesh?.geometry.dispose();
      mesh?.material.dispose();
      group.removeFromParent();
    },
  };
}
