/**
 * M6.3 paving of a walled town (docs/modules/client-render-world.md, "Pobřeží"): small setts inside the
 * walls, rings around the fountain of the square, gutters along the main streets, large slabs on the
 * quay and a clean stone edge against lawn and earth (cart ruts: `road-marks.ts`). Everything is read from
 * the town props of the map (`town_wall`, `town_gate`, `fountain`, `quay_wall`), so nothing is stored; a map without a walled town keeps the plain paving. Pure (tested); the GLSL runs in
 * the near tile shader (`terrain-world-material.ts`).
 */
import type { MapProp } from '@ronnage/content-schema';
import { propSize } from '../props';
import { glslFloat as f } from './shader-chunks';

export interface PavingLine {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

export interface TownPaving {
  /** Bounds of the walls and the quay (m). */
  readonly rect: {
    readonly x0: number;
    readonly z0: number;
    readonly x1: number;
    readonly z1: number;
  };
  readonly fountain: { readonly x: number; readonly z: number; readonly radius: number };
  /** Edge of the quay (z, m): slabs reach `QUAY_SLABS_M` inland from it; null without a quay. */
  readonly quayZ: number | null;
  /** Axes of the main streets: from every gate, and from the quay, to the square. */
  readonly streets: readonly PavingLine[];
  /** Trodden tracks of carts and carriers from the crane to the doors of the warehouses. */
  readonly tracks: readonly PavingLine[];
}

/** Setts of the town are this share of the paving texture's normal size. */
export const TOWN_SETT_SCALE = 0.6;
const QUAY_SLABS_M = 13.5;
/**
 * The figure of the square: rings of dark setts laid around the fountain (distance from its step, m, the
 * last one from its centre) and eight spokes. Every band is its own course of stones with a crisp edge, so
 * it reads as laid stone and not as paint on the cobbles.
 */
const RING_STEPS_M = [0.9, 4.6, 8.8] as const;
const RINGS_M = 17;
const BAND_M = 0.64;
const SPOKE_M = 0.5;
/** Length of one sett in a band (m). */
const SETT_M = 0.38;
/** The quay: a drain runs this far behind the edge (m), wet stone reaches this far inland. */
const DRAIN_M = 3.4;
const WET_M = 2.6;
/** Carts between the crane and a warehouse door: half width of the worn strip (m), farthest door (m). */
const TRACK_M = 1.5;
const TRACK_REACH_M = 45;
/** Where the street gutters end (m from the fountain). */
const STREET_END_M = 19.5;
/** Gutters run this far from the axis of a street (m). */
const GUTTER_M = 3.05;

/** Paving of the walled town of a map; null without walls and a fountain. Pure. */
export function townPavingOf(props: readonly MapProp[]): TownPaving | null {
  const walls = props.filter((prop) => prop.model === 'town_wall');
  const fountain = props.find((prop) => prop.model === 'fountain');
  if (walls.length === 0 || !fountain) return null;
  const xs = walls.map((wall) => wall.x);
  const quays = props.filter(
    (prop) => prop.model === 'quay_wall' && Math.abs(Math.sin(prop.rot)) < 0.1,
  );
  // The quay front is the northernmost row of quay walls; it stands 1.25 m behind the edge.
  const quayZ = quays.length > 0 ? Math.min(...quays.map((quay) => quay.z)) - 1.25 : null;
  const zs = walls.map((wall) => wall.z);
  const rect = {
    x0: Math.min(...xs) - 1.5,
    z0: Math.min(...zs) - 1.5,
    x1: Math.max(...xs) + 1.5,
    z1: Math.max(...zs, quayZ ?? Number.NEGATIVE_INFINITY) + 40,
  };
  const { x, z } = fountain;
  const towards = (px: number, pz: number): PavingLine | null => {
    const distance = Math.hypot(px - x, pz - z);
    if (distance <= STREET_END_M + 4) return null;
    const k = STREET_END_M / distance;
    return { x0: px, z0: pz, x1: x + (px - x) * k, z1: z + (pz - z) * k };
  };
  const streets = props
    .filter((prop) => prop.model === 'town_gate')
    .map((gate) => towards(gate.x, gate.z));
  if (quayZ !== null) streets.push(towards(x, quayZ - QUAY_SLABS_M));
  const crane = props.find((prop) => prop.model === 'crane');
  const tracks = crane
    ? props
        .filter((prop) => prop.model === 'warehouse')
        .map((store): PavingLine => {
          const out = propSize(store).depth / 2 + 0.6;
          return {
            x0: crane.x,
            z0: crane.z - 2,
            x1: store.x + Math.sin(store.rot) * out,
            z1: store.z + Math.cos(store.rot) * out,
          };
        })
        .filter((line) => Math.hypot(line.x1 - line.x0, line.z1 - line.z0) < TRACK_REACH_M)
    : [];
  return {
    tracks,
    rect,
    fountain: { x, z, radius: propSize(fountain).width / 2 },
    quayZ,
    streets: streets.filter((line) => line !== null),
  };
}

/** Whether a ground vertex gets the sharp borders of the town. Pure. */
export function insidePaving(paving: TownPaving, x: number, z: number): boolean {
  const { rect } = paving;
  return x > rect.x0 && x < rect.x1 && z > rect.z0 && z < rect.z1;
}

/** `terrainTown` (0 or 1) for the tile shader, before the channels are sampled. */
export function pavingHeadGlsl(paving: TownPaving): string {
  const { rect } = paving;
  return [
    `float terrainTown = step(${f(rect.x0)}, terrainWp.x) * step(terrainWp.x, ${f(rect.x1)}) * step(${f(rect.z0)}, terrainWp.y) * step(terrainWp.y, ${f(rect.z1)});`,
    'float terrainPave = 0.0;',
  ].join('\n');
}

/**
 * Distance across (x) and position along (y, 0–1) of a line, squared-free: declares `pvAcross` and
 * `pvAlong` (outside the line `pvAlong` leaves 0–1).
 */
const lineGlsl = ({ x0, z0, x1, z1 }: PavingLine): string => {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const length = Math.hypot(dx, dz);
  const ux = Number((dx / length).toFixed(5));
  const uz = Number((dz / length).toFixed(5));
  return [
    `  vec2 pvD = terrainWp - vec2(${f(x0)}, ${f(z0)});`,
    `  float pvAlong = dot(pvD, vec2(${f(ux)}, ${f(uz)}));`,
    `  float pvAcross = abs(dot(pvD, vec2(${f(-uz)}, ${f(ux)})));`,
    `  float pvOn = smoothstep(-0.5, 0.5, pvAlong) * smoothstep(${f(Number((length + 0.5).toFixed(2)))}, ${f(Number((length - 0.5).toFixed(2)))}, pvAlong);`,
  ].join('\n');
};

/** Colours the finished `terrainAlbedo` (`terrainPave` = share of paving at the pixel). */
export function pavingColorGlsl(paving: TownPaving): string {
  const { fountain, quayZ } = paving;
  const lines = [
    'if (terrainTown > 0.5 && terrainPave > 0.02) {',
    '  float pvPx = terrainPx * 1.4;',
    '  vec3 pvTone = vec3(1.0);',
    // Broad worn and swept areas, so streets are never one flat grey.
    '  pvTone *= 0.9 + 0.2 * wNoise(terrainWp / 5.3 + 3.0);',
    // The figure of the square. `pvLaid`: x = share of the band, y = along it, z = across it (m, 0 = edge).
    `  vec2 pvC = terrainWp - vec2(${f(fountain.x)}, ${f(fountain.z)});`,
    '  float pvR = length(pvC);',
    '  vec3 pvLaid = vec3(0.0);',
    `  if (pvR < ${f(RINGS_M + 1)}) {`,
    `    float pvRing = ${f(RINGS_M - BAND_M / 2)};`,
    ...RING_STEPS_M.map((step) => {
      const radius = f(Number((fountain.radius + step).toFixed(3)));
      return `    if (abs(pvR - ${radius}) < abs(pvR - pvRing)) pvRing = ${radius};`;
    }),
    '    float pvAngle = atan(pvC.y, pvC.x) / 6.2831853;',
    `    float pvAcrossRing = pvR - pvRing + ${f(BAND_M / 2)};`,
    `    float pvInRing = smoothstep(-pvPx, pvPx, min(pvAcrossRing, ${f(BAND_M)} - pvAcrossRing));`,
    // Whole stones around every ring.
    `    pvLaid = vec3(pvInRing, pvAngle * floor(6.2831853 * pvRing / ${f(SETT_M)} + 0.5) * ${f(SETT_M)}, pvAcrossRing);`,
    '    float pvTurn = (fract(pvAngle * 8.0 + 0.5) - 0.5) * 0.785398;',
    `    float pvAcrossSpoke = sin(pvTurn) * pvR + ${f(SPOKE_M / 2)};`,
    `    float pvInSpoke = smoothstep(-pvPx, pvPx, min(pvAcrossSpoke, ${f(SPOKE_M)} - pvAcrossSpoke)) * step(${f(fountain.radius + RING_STEPS_M[0])}, pvR) * step(pvR, ${f(RINGS_M - BAND_M / 2)});`,
    `    if (pvInSpoke > pvInRing) pvLaid = vec3(pvInSpoke, pvR + 40.0, pvAcrossSpoke * ${f(BAND_M / SPOKE_M)});`,
    // The field between them is swept and a little warmer than the streets.
    `    pvTone *= mix(vec3(1.0), vec3(1.07, 1.05, 1.0), step(pvR, ${f(RINGS_M - BAND_M / 2)}));`,
    '  }',
  ];
  for (const street of paving.streets) {
    lines.push(
      '  {',
      lineGlsl(street),
      `    float pvGutter = 1.0 - smoothstep(0.14 - pvPx, 0.14 + pvPx, abs(pvAcross - ${f(GUTTER_M)}));`,
      '    pvTone *= mix(vec3(1.0), vec3(1.5, 1.46, 1.38), pvGutter * pvOn);',
      // The crown of the street is worn pale by wheels and feet.
      '    pvTone *= 1.0 + 0.1 * (1.0 - smoothstep(0.6, 2.4, pvAcross)) * pvOn;',
      '  }',
    );
  }
  lines.push(
    '  vec3 pvAlbedo = terrainAlbedo * pvTone;',
    '  if (pvLaid.x > 0.001) {',
    // Two courses of setts, every stone with its own tone, a worn crown and a dark joint.
    `    vec2 pvB = vec2(pvLaid.y / ${f(SETT_M)}, pvLaid.z / ${f(BAND_M / 2)});`,
    '    pvB.x += 0.5 * floor(pvB.y);',
    `    vec2 pvBf = min(fract(pvB), 1.0 - fract(pvB)) * vec2(${f(SETT_M)}, ${f(BAND_M / 2)});`,
    '    float pvBd = min(pvBf.x, pvBf.y) + (terrainFine - 0.5) * 0.018;',
    '    float pvBj = (1.0 - smoothstep(0.012, 0.03 + pvPx, pvBd)) * clamp(0.05 / max(pvPx, 0.001), 0.2, 1.0);',
    '    vec3 pvSett = mix(vec3(0.17, 0.175, 0.19), vec3(0.225, 0.22, 0.225), wHash(floor(pvB) + 0.5));',
    '    pvSett *= (0.84 + 0.34 * smoothstep(0.02, 0.1, pvBd)) * (0.9 + 0.2 * terrainFine);',
    '    pvAlbedo = mix(pvAlbedo, mix(pvSett, vec3(0.06, 0.058, 0.055), pvBj * 0.8), pvLaid.x);',
    '  }',
  );
  if (quayZ !== null) {
    const edge = quayZ;
    lines.push(
      `  float pvQuay = step(${f(quayZ - QUAY_SLABS_M)}, terrainWp.y);`,
      '  if (pvQuay > 0.5) {',
      '    vec2 pvQ = vec2(terrainWp.x, terrainWp.y) / vec2(2.15, 1.35);',
      '    float pvRow = floor(pvQ.y);',
      '    pvQ.x += fract(pvRow * 0.41) + 0.35 * wHash(vec2(pvRow, 3.0));',
      '    vec2 pvCell = vec2(floor(pvQ.x), pvRow);',
      '    vec2 pvF = min(fract(pvQ), 1.0 - fract(pvQ)) * vec2(2.15, 1.35);',
      '    float pvJoint = 1.0 - smoothstep(0.03, 0.055 + pvPx, min(pvF.x, pvF.y) + (terrainFray - 0.5) * 0.03);',
      '    pvJoint *= clamp(0.07 / max(pvPx, 0.001), 0.25, 1.0);',
      '    float pvSlab = 0.8 + 0.4 * wHash(pvCell + 0.5);',
      // Blue-grey sea stone, cooler and darker than the cobbles of the streets.
      '    vec3 pvStone = vec3(0.225, 0.245, 0.262) * pvSlab * (0.84 + 0.32 * wNoise(terrainWp / 1.3)) * (0.94 + 0.12 * terrainFine);',
      '    pvStone = mix(pvStone, pvStone * vec3(1.16, 1.05, 0.9), smoothstep(0.55, 0.8, wNoise(terrainWp / 3.7 + 21.0)));',
      '    pvAlbedo = mix(pvStone, vec3(0.075, 0.078, 0.08), pvJoint * 0.66);',
      '    pvAlbedo *= 0.88 + 0.24 * wNoise(terrainWp / 6.1 + 9.0);',
      // Not one grey: whole fields of slabs were relaid with a paler or a browner stone, single ones patched.
      '    float pvField = wNoise((pvCell + 0.5) * vec2(2.15, 1.35) / 7.5 + 31.0);',
      '    pvAlbedo *= mix(vec3(0.8, 0.84, 0.9), vec3(1.3, 1.22, 1.08), smoothstep(0.3, 0.72, pvField));',
      '    pvAlbedo *= mix(vec3(1.0), vec3(1.34, 1.24, 1.06), step(0.9, wHash(pvCell + 7.5)));',
      // Along the house fronts: swept, sandy stone, a dark foot of dirt and drips right at the plinths.
      `    float pvWall = ${f(QUAY_SLABS_M)} - (${f(edge)} - terrainWp.y);`,
      '    pvAlbedo *= mix(vec3(1.24, 1.17, 1.04), vec3(1.0), smoothstep(1.2, 5.2, pvWall + (wNoise(terrainWp / 2.3 + 13.0) - 0.5) * 2.6));',
      '    pvAlbedo *= 0.72 + 0.28 * smoothstep(-0.6, 0.9, pvWall + (wNoise(terrainWp / 0.9 + 4.0) - 0.5) * 0.9);',
      // A drain of dark cut stone between two pale rows runs along the whole edge.
      `    float pvIn = ${f(edge)} - terrainWp.y;`,
      `    float pvDrain = abs(pvIn - ${f(DRAIN_M)});`,
      '    float pvRow2 = 1.0 - smoothstep(0.42 - pvPx, 0.42 + pvPx, pvDrain);',
      '    float pvUnit = fract(terrainWp.x / 0.9);',
      '    float pvCut = (1.0 - smoothstep(0.015, 0.03 + pvPx, min(pvUnit, 1.0 - pvUnit) * 0.9)) * clamp(0.05 / max(pvPx, 0.001), 0.2, 1.0);',
      '    vec3 pvKerbStone = vec3(0.33, 0.33, 0.32) * (0.86 + 0.28 * wHash(vec2(floor(terrainWp.x / 0.9), sign(pvIn - ' +
        `${f(DRAIN_M)}))));`,
      '    pvAlbedo = mix(pvAlbedo, pvKerbStone * (1.0 - 0.6 * pvCut), pvRow2);',
      '    pvAlbedo = mix(pvAlbedo, vec3(0.05, 0.055, 0.058), 1.0 - smoothstep(0.13 - pvPx, 0.13 + pvPx, pvDrain));',
      // Spray keeps the stones by the water dark, in tongues that follow the slabs.
      `    float pvSpray = 1.0 - smoothstep(${f(WET_M * 0.25)}, ${f(WET_M)}, pvIn + (wNoise(terrainWp / 1.6 + 5.0) - 0.5) * 1.8);`,
      '    pvAlbedo *= mix(vec3(1.0), vec3(0.56, 0.63, 0.68), pvSpray);',
      // Two rows of setts where the streets come out on the quay.
      `    float pvMouth = ${f(QUAY_SLABS_M)} - pvIn;`,
      '    vec2 pvM = vec2(terrainWp.x / 0.42 + 0.5 * floor(pvMouth / 0.32), pvMouth / 0.32);',
      '    vec2 pvMf = min(fract(pvM), 1.0 - fract(pvM)) * vec2(0.42, 0.32);',
      '    float pvMj = (1.0 - smoothstep(0.012, 0.03 + pvPx, min(pvMf.x, pvMf.y))) * clamp(0.05 / max(pvPx, 0.001), 0.2, 1.0);',
      '    vec3 pvMs = vec3(0.17, 0.175, 0.185) * (0.86 + 0.28 * wHash(floor(pvM) + 0.5)) * (1.0 - 0.7 * pvMj);',
      '    pvAlbedo = mix(pvAlbedo, pvMs, 1.0 - smoothstep(0.64 - pvPx, 0.64 + pvPx, pvMouth));',
      '  }',
    );
    for (const track of paving.tracks)
      lines.push(
        '  if (pvQuay > 0.5) {',
        lineGlsl(track),
        // Two wheel lines polished dark, spilt sand and straw between and beside them.
        '    float pvSway = pvAcross + (wNoise(terrainWp / 2.7 + 17.0) - 0.5) * 0.9;',
        `    float pvWorn = pvOn * (1.0 - smoothstep(${f(TRACK_M * 0.5)}, ${f(TRACK_M)}, pvSway));`,
        '    pvAlbedo = mix(pvAlbedo, pvAlbedo * vec3(1.32, 1.2, 0.98) + vec3(0.02, 0.014, 0.004), pvWorn * (0.45 + 0.55 * wNoise(terrainWp / 0.7)));',
        '    float pvRut = (1.0 - smoothstep(0.07, 0.16 + pvPx, abs(pvAcross - 0.62))) * pvOn;',
        '    pvAlbedo *= 1.0 - 0.34 * pvRut * (0.5 + 0.5 * wNoise(terrainWp / 1.1 + 6.0));',
        '  }',
      );
  }
  lines.push(
    '  terrainAlbedo = mix(terrainAlbedo, pvAlbedo, smoothstep(0.35, 0.65, terrainPave));',
    // A narrow kerb where the paving ends.
    '  float pvKerb = 1.0 - smoothstep(0.12, 0.46, abs(terrainPave - 0.5));',
    '  terrainAlbedo *= 1.0 - 0.28 * pvKerb * (1.0 - smoothstep(0.03, 0.12, terrainPx));',
    '}',
  );
  return lines.join('\n');
}
