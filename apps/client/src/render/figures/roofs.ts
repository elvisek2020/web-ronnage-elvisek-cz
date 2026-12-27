/**
 * P2, P3 (docs/milestones/T2.md §7.4, docs/modules/client-render-world.md „Domy na krabech“): what the crabs of the shoals live in. Own code, no file: one
 * geometry per kind and detail, shared by everybody who has that house, and one material for all of them. Metres of a crab of scale 1, whose shell is 0.55 m high; the origin
 * lies under the crab, so the house can stay on the sand when it moves out.
 */
import type { MobRoof } from '@ronnage/content-schema';
import type { BufferGeometry } from 'three';
import { MeshLambertMaterial } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { type Point, PropSink, TOWN_GLOW_ATTRIBUTE } from '../town/prop-sink';

const TIN = 0x7f94a3;
const TIN_DARK = 0x5a6b78;
const RED = 0xb5382c;
const WHITE = 0xf1ece0;
const OAK = 0x9a6b3f;
const OAK_DARK = 0x6b4729;
const IRON = 0x3c3a3a;
const BLUE = 0x3f78a8;
const ROPE = 0xcdb68a;
/** Of the Bludice (`render/town/shipwreck.ts`): her planks and her red rails. */
const PLANK = 0x7a5638;
const PLANK_DARK = 0x553a26;
const RAIL = 0xa8392b;
const GLASS = 0xffab45;
const COACH = 0x4d2f3c;
const COACH_TRIM = 0xc9a24b;

/** Where the shell carries a house (m). */
const SHELL_Y = 0.36;

export interface RoofLook {
  /** Top of the house over the ground (m at scale 1): the name stands above it. */
  readonly top: number;
  /** The lamp in front of it (m at scale 1), null = none. */
  readonly lamp: Point | null;
  /** Where Pan domácí hangs his lamp when this is his house: he takes it along whenever he moves (`lanternGeometry`). */
  readonly hung?: Point;
  /** How far it leans and rocks (radians). */
  readonly rock: number;
}

export const ROOF_LOOKS: Readonly<Record<MobRoof, RoofLook>> = {
  bucket: { top: 0.98, lamp: null, rock: 0.11 },
  keg: { top: 0.92, lamp: null, rock: 0.1 },
  bucket_painted: { top: 0.98, lamp: null, rock: 0.11 },
  bathing_cabin: { top: 1.42, lamp: null, rock: 0.07 },
  boat_upturned: { top: 0.98, lamp: null, hung: [0, 0.78, 0.86], rock: 0.07 },
  ship_cabin: { top: 1.36, lamp: [0.34, 0.92, 0.86], rock: 0.05 },
  barrel_pile: { top: 1.28, lamp: null, hung: [0.16, 0.86, 0.66], rock: 0.05 },
  coach_back: { top: 1.4, lamp: null, hung: [0.2, 0.92, 0.62], rock: 0.05 },
};

type Build = (sink: PropSink, sides: number) => void;

/** An upright pail, a little tilted, with its handle hanging down. */
const bucket =
  (body: number, band: number, letter: boolean): Build =>
  (sink, sides) => {
    const rot: Point = [-0.16, 0, 0.1];
    const at = (y: number): Point => [-y * 0.1, SHELL_Y + y, -0.06 - y * 0.16];
    sink.lathe(
      [
        [0.001, 0],
        [0.25, 0],
        [0.34, 0.56],
        [0.37, 0.57],
        [0.37, 0.61],
        [0.32, 0.6],
        [0.24, 0.2],
        [0.001, 0.19],
      ],
      at(0),
      body,
      { rot, segments: sides },
    );
    for (const y of [0.12, 0.44])
      sink.cyl(0.262 + y * 0.16, 0.252 + y * 0.16, 0.05, at(y), band, {
        rot,
        segments: sides,
        open: true,
      });
    // The handle lies over the front edge.
    const ring = 6;
    const point = (i: number): Point => {
      const a = (i / ring) * Math.PI;
      return [Math.cos(a) * 0.38 - 0.05, SHELL_Y + 0.58 - Math.sin(a) * 0.2, Math.sin(a) * 0.33];
    };
    for (let i = 0; i < ring; i += 1) sink.bar(point(i), point(i + 1), 0.016, IRON, {}, 3);
    if (!letter) return;
    // The white H of Hubert, on both sides: known from thirty metres.
    for (const side of [1, -1]) {
      const z = side * 0.32 - 0.1;
      for (const x of [-0.12, 0.12])
        sink.box(0.075, 0.36, 0.05, [x, SHELL_Y + 0.31, z], WHITE, { noAo: true });
      sink.box(0.2, 0.075, 0.05, [0, SHELL_Y + 0.31, z], WHITE, { noAo: true });
    }
  };

/** A lying barrel round the axis x, `at` = its middle. */
function barrel(sink: PropSink, at: Point, r: number, length: number, sides: number): void {
  const rot: Point = [0, 0, Math.PI / 2];
  const half = length / 2;
  sink.lathe(
    [
      [0.001, -half],
      [r * 0.8, -half],
      [r, -half * 0.35],
      [r, half * 0.35],
      [r * 0.8, half],
      [0.001, half],
    ],
    at,
    (_x, _y, z) => (Math.floor((z + 9) * 11) % 2 ? OAK : 0x8d6038),
    { rot, segments: sides },
  );
  for (const x of [-0.72, 0, 0.72]) {
    const wide = r * (1.02 - Math.abs(x) * 0.14);
    sink.cyl(wide, wide, 0.05, [at[0] + x * half, at[1], at[2]], IRON, {
      rot,
      segments: sides,
      open: true,
    });
  }
}

const keg: Build = (sink, sides) => {
  barrel(sink, [0, SHELL_Y + 0.26, -0.08], 0.29, 0.8, sides);
  sink.cyl(0.035, 0.045, 0.08, [0.1, SHELL_Y + 0.57, -0.08], OAK_DARK, { segments: 5 });
};

/** Striped boards, a small window and a flat roof with an edge. */
const bathingCabin: Build = (sink) => {
  const [w, h, d] = [1.0, 0.86, 0.84];
  const boards = 8;
  for (let i = 0; i < boards; i += 1) {
    const paint = i % 2 ? WHITE : BLUE;
    const x = ((i + 0.5) / boards - 0.5) * w;
    sink.box(w / boards, h, d, [x, SHELL_Y + h / 2, -0.08], paint);
  }
  for (let i = 0; i < 6; i += 1) {
    const z = ((i + 0.5) / 6 - 0.5) * (d - 0.06) - 0.08;
    const paint = i % 2 ? WHITE : BLUE;
    for (const side of [-1, 1])
      sink.box(0.03, h, (d - 0.06) / 6, [side * (w / 2 + 0.005), SHELL_Y + h / 2, z], paint);
  }
  sink.box(w + 0.22, 0.06, d + 0.24, [0, SHELL_Y + h + 0.03, -0.08], RED);
  sink.box(w + 0.1, 0.05, d + 0.12, [0, SHELL_Y + h + 0.08, -0.08], 0x8f2b22);
  const front = d / 2 - 0.08;
  sink.box(0.3, 0.3, 0.05, [0.2, SHELL_Y + 0.56, front], WHITE);
  sink.box(0.21, 0.21, 0.06, [0.2, SHELL_Y + 0.56, front + 0.005], 0x24323a);
  sink.box(0.3, 0.62, 0.04, [-0.22, SHELL_Y + 0.33, front + 0.01], 0x2f5f88);
  sink.blob([0.025, 0.025, 0.025], [-0.12, SHELL_Y + 0.34, front + 0.05], COACH_TRIM, {
    detail: -1,
  });
};

/** A dinghy keel up: blue sides, a white bottom. */
const boatUpturned: Build = (sink, sides) => {
  const length = 1.5;
  // Full at the stern, a point at the bow.
  const wide = (u: number) => 0.46 * Math.sin(Math.PI * Math.min(0.03 + u * 0.8, 0.83)) ** 0.75;
  const rows = sides > 7 ? 6 : 4;
  sink.patch(
    sides > 7 ? 10 : 6,
    rows,
    (u, v) => {
      const a = v * Math.PI;
      const lift = 0.52 * Math.sin(a) ** 0.8 * (0.35 + 0.65 * Math.min(1, wide(u) / 0.4));
      return [Math.cos(a) * wide(u), SHELL_Y + 0.02 + lift, (0.5 - u) * length - 0.1];
    },
    (_u, v) => (v < 0.3 || v > 0.7 ? BLUE : WHITE),
  );
  sink.bar([0, SHELL_Y + 0.55, 0.3], [0, SHELL_Y + 0.53, -0.78], 0.035, OAK_DARK);
  for (const side of [-1, 1])
    sink.bar(
      [side * 0.42, SHELL_Y + 0.04, 0.3],
      [side * 0.42, SHELL_Y + 0.04, -0.55],
      0.03,
      OAK_DARK,
    );
  // The stern is closed.
  sink.box(0.42, 0.34, 0.05, [0, SHELL_Y + 0.2, -0.82], OAK);
};

/** The cabin of the Bludice: planks, a warm window on every side, a flat red roof and the lamp on its bracket. */
export function shipCabin(sink: PropSink, y: number, z: number): void {
  const [w, h, d] = [0.98, 0.78, 0.96];
  const rows = 6;
  for (let i = 0; i < rows; i += 1)
    sink.box(
      w - (i % 2) * 0.02,
      h / rows,
      d - (i % 2) * 0.02,
      [0, y + ((i + 0.5) / rows) * h, z],
      i % 2 ? PLANK : 0x86603f,
    );
  for (const [sx, sz] of [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
  ] as const)
    sink.box(0.09, h, 0.09, [(sx * w) / 2, y + h / 2, z + (sz * d) / 2], PLANK_DARK);
  sink.box(w + 0.26, 0.07, d + 0.28, [0, y + h + 0.035, z], RAIL);
  sink.box(w + 0.12, 0.06, d + 0.14, [0, y + h + 0.095, z], 0x8d2d23);
  const window = (at: Point, side: boolean) => {
    const [a, b] = side ? [0.05, 0.36] : [0.36, 0.05];
    sink.box(a, 0.32, b, at, PLANK_DARK);
    const [c, e] = side ? [0.07, 0.27] : [0.27, 0.07];
    sink.box(c, 0.23, e, at, GLASS, { glow: 0.8, noAo: true });
    sink.box(side ? 0.08 : 0.025, 0.25, side ? 0.025 : 0.08, at, PLANK_DARK, { noAo: true });
  };
  window([-0.16, y + 0.46, z + d / 2], false);
  for (const side of [-1, 1]) window([(side * w) / 2, y + 0.46, z - 0.05], true);
  sink.box(0.34, 0.6, 0.05, [0.12, y + 0.31, z - d / 2], PLANK_DARK);
  const [lx, , lz] = ROOF_LOOKS.ship_cabin.lamp!;
  const lampY = y + 0.56;
  const out = z + lz + 0.08;
  sink.bar([lx, y + 0.72, z + d / 2], [lx, y + 0.72, out], 0.022, IRON);
  sink.bar([lx, y + 0.56, z + d / 2], [lx, y + 0.72, out - 0.12], 0.016, IRON);
  lantern(sink, [lx, lampY, out]);
}

/** The lamp of the Bludice, `at` = its light. */
function lantern(sink: PropSink, [x, y, z]: Point): void {
  sink.cyl(0.02, 0.09, 0.06, [x, y + 0.12, z], IRON, { noAo: true });
  sink.box(0.11, 0.15, 0.11, [x, y + 0.01, z], GLASS, { glow: -1.6, noAo: true });
  sink.box(0.14, 0.03, 0.14, [x, y - 0.08, z], IRON, { noAo: true });
}

/** Three kegs roped together. */
const barrelPile: Build = (sink, sides) => {
  barrel(sink, [0, SHELL_Y + 0.24, 0.16], 0.27, 0.92, sides);
  barrel(sink, [0.03, SHELL_Y + 0.24, -0.38], 0.27, 0.9, sides);
  barrel(sink, [-0.02, SHELL_Y + 0.66, -0.11], 0.26, 0.86, sides);
  for (const x of [-0.2, 0.2]) {
    const round: Point[] = [
      [x, SHELL_Y + 0.02, 0.4],
      [x, SHELL_Y + 0.5, 0.36],
      [x, SHELL_Y + 0.95, -0.02],
      [x, SHELL_Y + 0.95, -0.2],
      [x, SHELL_Y + 0.5, -0.6],
      [x, SHELL_Y + 0.02, -0.64],
    ];
    round.slice(1).forEach((to, i) => sink.bar(round[i]!, to, 0.022, ROPE, {}, 3));
  }
};

/** The back half of a coach with one wheel left. */
const coachBack: Build = (sink, sides) => {
  const [w, h] = [0.9, 0.84];
  sink.box(w, h * 0.55, 0.8, [0, SHELL_Y + h * 0.28, -0.14], COACH);
  sink.box(w - 0.04, h * 0.5, 0.76, [0, SHELL_Y + h * 0.78, -0.16], 0x5d3a49);
  sink.box(w + 0.14, 0.07, 0.96, [0, SHELL_Y + h + 0.05, -0.16], 0x33212a);
  sink.box(w + 0.02, 0.035, 0.82, [0, SHELL_Y + h * 0.55, -0.14], COACH_TRIM);
  // Where the front half was, boards stick out.
  for (const [x, long] of [
    [-0.32, 0.2],
    [-0.1, 0.1],
    [0.14, 0.24],
    [0.34, 0.12],
  ] as const)
    sink.box(0.12, 0.05, long, [x, SHELL_Y + 0.05, 0.26 + long / 2], OAK_DARK);
  for (const side of [-1, 1]) {
    sink.box(0.03, 0.26, 0.3, [(side * w) / 2, SHELL_Y + h * 0.78, -0.16], COACH_TRIM);
    sink.box(0.04, 0.2, 0.24, [(side * w) / 2, SHELL_Y + h * 0.78, -0.16], 0x232a30);
  }
  const wheel: Point = [w / 2 + 0.09, SHELL_Y + 0.12, -0.3];
  const r = 0.36;
  const spokes = sides > 7 ? 8 : 6;
  const rim = (i: number): Point => {
    const a = (i / spokes) * Math.PI * 2;
    return [wheel[0], wheel[1] + Math.sin(a) * r, wheel[2] + Math.cos(a) * r];
  };
  for (let i = 0; i < spokes; i += 1) {
    sink.bar(rim(i), rim(i + 1), 0.035, COACH_TRIM);
    sink.bar(wheel, rim(i), 0.02, OAK, {}, 3);
  }
  sink.cyl(0.06, 0.06, 0.12, wheel, IRON, { rot: [0, 0, Math.PI / 2], segments: 6 });
};

const BUILDS: Readonly<Record<MobRoof, Build>> = {
  bucket: bucket(TIN, TIN_DARK, false),
  keg,
  bucket_painted: bucket(RED, 0x7d241b, true),
  bathing_cabin: bathingCabin,
  boat_upturned: boatUpturned,
  ship_cabin: (sink) => shipCabin(sink, SHELL_Y, -0.1),
  barrel_pile: barrelPile,
  coach_back: coachBack,
};

const built = new Map<string, BufferGeometry>();

/** The house, shared by everybody who has it: never dispose of it. `coarse` = with fewer sides (`low`). */
export function roofGeometry(kind: MobRoof, coarse: boolean): BufferGeometry {
  const key = `${kind}:${coarse}`;
  const known = built.get(key);
  if (known) return known;
  const sink = new PropSink();
  sink.place(0, 0, 0, 0, 0.37);
  BUILDS[kind](sink, coarse ? 6 : 12);
  const geometry = plain(sink.build()!);
  built.set(key, geometry);
  return geometry;
}

/** The house of Pan domácí with the lamp he hung on it, in one. Shared like the houses. */
export function hutGeometry(kind: MobRoof): BufferGeometry {
  const lamp = lanternGeometry(kind);
  const house = roofGeometry(kind, false);
  if (!lamp) return house;
  const key = `${kind}:hut`;
  const known = built.get(key);
  if (known) return known;
  const geometry = mergeGeometries([house, lamp]);
  if (!geometry) return house;
  built.set(key, geometry);
  return geometry;
}

/** The same lamp on a house that has none of its own, on a crooked hook. Shared like the houses. */
export function lanternGeometry(kind: MobRoof): BufferGeometry | null {
  const at = ROOF_LOOKS[kind].hung;
  if (!at) return null;
  const key = `${kind}:lantern`;
  const known = built.get(key);
  if (known) return known;
  const [x, y, z] = at;
  const sink = new PropSink();
  sink.place(0, 0, 0, 0, 0.37);
  sink.bar([x, y + 0.3, z - 0.34], [x, y + 0.26, z], 0.022, IRON);
  sink.bar([x, y + 0.26, z], [x, y + 0.14, z], 0.012, IRON);
  lantern(sink, at);
  const geometry = plain(sink.build()!);
  built.set(key, geometry);
  return geometry;
}

/** Nothing in it moves by itself, so the attributes of the town are left out. */
export function plain(geometry: BufferGeometry): BufferGeometry {
  for (const name of ['townOwner', 'townMotion', 'townPivot', 'townAxis'])
    geometry.deleteAttribute(name);
  return geometry;
}

let material: MeshLambertMaterial | null = null;

/** Vertex colours; what glows (a window, a lamp) glows at every hour, so it is seen at dusk and is no lie by day. Shared, never disposed of. */
export function roofMaterial(): MeshLambertMaterial {
  material ??= glowing(
    new MeshLambertMaterial({ name: 'tenant_roof', vertexColors: true }),
    'tenant-roof',
  );
  return material;
}

/** So much more in `TOWN_GLOW_ATTRIBUTE` = this part does not flash with the body it is one mesh with (`housed.ts`). */
export const GLOW_APART = 8;

/** `material` lights up where its geometry says so (`TOWN_GLOW_ATTRIBUTE`); `key` = the name of its program. */
export function glowing(material: MeshLambertMaterial, key: string): MeshLambertMaterial {
  material.customProgramCacheKey = () => key;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nattribute float ${TOWN_GLOW_ATTRIBUTE};\nvarying float vRoofGlow;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvRoofGlow = abs( ${TOWN_GLOW_ATTRIBUTE} );`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vRoofGlow;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
float roofApart = step( ${(GLOW_APART / 2).toFixed(1)}, vRoofGlow );
totalEmissiveRadiance = totalEmissiveRadiance * ( 1.0 - roofApart ) + diffuseColor.rgb * ( vRoofGlow - ${GLOW_APART.toFixed(1)} * roofApart ) * 0.6;`,
      );
  };
  return material;
}
