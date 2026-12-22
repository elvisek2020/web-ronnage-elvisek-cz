/**
 * Synthetic world scenes for the atlas unit tests (and a quick visual check): a square zone with
 * a lake, a river, a forest, a road, a hill with heights and biome cells. Not used by the app.
 */
import {
  BIOMES,
  GROUND_TYPES,
  encodeGroundRuns,
  type Biome,
  type GroundType,
  type ZoneScene,
} from '@ronnage/content-schema';

function base64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] as number;
    const b = i + 1 < bytes.length ? (bytes[i + 1] as number) : 0;
    const c = i + 2 < bytes.length ? (bytes[i + 2] as number) : 0;
    const n = (a << 16) | (b << 8) | c;
    out += alphabet[(n >> 18) & 63];
    out += alphabet[(n >> 12) & 63];
    out += i + 1 < bytes.length ? alphabet[(n >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? alphabet[n & 63] : '=';
  }
  return out;
}

/**
 * A `size × size` m world (1 m ground cells): lake around (0.6, 0.45)·size, a river from the
 * north edge into it, a forest in the north west, a dirt road along z = 0.3·size, rock and snow
 * on a hill in the south east, biomes in quadrants (valley NW, glades NE, marsh SW, highland SE).
 */
export function syntheticWorldScene(size = 256, withHeight = true): ZoneScene {
  const palette = [...GROUND_TYPES];
  const idx = (type: GroundType) => palette.indexOf(type);
  const cells = new Array<number>(size * size);
  const hill = { x: size * 0.8, z: size * 0.8, r: size * 0.18 };
  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      const lx = (x - size * 0.6) / (size * 0.18);
      const lz = (z - size * 0.45) / (size * 0.12);
      const lake = lx * lx + lz * lz < 1;
      const river = Math.abs(x - size * 0.55 - Math.sin(z / 9) * 3) < 3 && z < size * 0.4;
      const hillD = Math.hypot(x - hill.x, z - hill.z) / hill.r;
      let type: GroundType = 'grass';
      if (x < size * 0.35 && z < size * 0.25) type = 'forest';
      if (Math.abs(z - size * 0.3) < 2) type = 'dirt';
      if (hillD < 0.6) type = 'rock';
      if (hillD < 0.25) type = 'snow';
      if (lake || river) type = 'water';
      if (river && Math.abs(z - size * 0.3) < 2) type = 'bridge';
      cells[z * size + x] = idx(type);
    }
  }
  const scene: ZoneScene = {
    id: 'map.synthetic',
    source: 'synthetic.tmj',
    width_m: size,
    depth_m: size,
    ground: { cell_size_m: 1, cols: size, rows: size, palette, runs: encodeGroundRuns(cells) },
    spawns: [{ kind: 'player_spawn', name: 'start', x: size * 0.2, z: size * 0.5 }],
    areas: [],
    props: [
      { model: 'house', x: size * 0.2, z: size * 0.5, rot: 0.3, scale: 1, width: 10, depth: 8 },
      { model: 'tree_oak', x: size * 0.25, z: size * 0.55, rot: 0, scale: 1.2 },
      { model: 'waystone', x: size * 0.22, z: size * 0.46, rot: 0, scale: 1 },
    ],
  };
  const biomeCell = 8;
  const bc = size / biomeCell;
  const biomeCells: number[] = [];
  const pick = (x: number, z: number): Biome =>
    x < size / 2 ? (z < size / 2 ? 'valley' : 'marsh') : z < size / 2 ? 'glades' : 'highland';
  for (let r = 0; r < bc; r++) {
    for (let c = 0; c < bc; c++)
      biomeCells.push(BIOMES.indexOf(pick(c * biomeCell, r * biomeCell)));
  }
  scene.biome = {
    cell_size_m: biomeCell,
    cols: bc,
    rows: bc,
    palette: [...BIOMES],
    runs: encodeGroundRuns(biomeCells),
  };
  if (withHeight) {
    const spacing = 4;
    const n = size / spacing + 1;
    const bytes = new Uint8Array(n * n * 2);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = i * spacing;
        const z = j * spacing;
        const d = Math.hypot(x - hill.x, z - hill.z) / hill.r;
        const h = Math.max(0, 1 - d) ** 2 * 60 + Math.sin(x / 40) * 2 + Math.cos(z / 33) * 2;
        const raw = Math.round((h + 100) * 100);
        bytes[2 * (j * n + i)] = raw & 255;
        bytes[2 * (j * n + i) + 1] = raw >> 8;
      }
    }
    scene.height = {
      spacing_m: spacing,
      cols: n,
      rows: n,
      offset_m: 100,
      scale: 100,
      data: base64(bytes),
    };
  }
  return scene;
}
