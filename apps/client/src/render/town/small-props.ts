/**
 * M6.3 small props of Kotvín (docs/milestones/M6.3.md §5.1, §6.3, docs/modules/client-town-life.md):
 * lamp posts, the anchor fountain, market stalls, beds, hedges, washing lines, the harbour crane,
 * boats, nets, barrels, signs … Everything is procedural and vertex coloured, so it needs no file
 * and never pops in; `addSmallProp` writes one prop into a `PropSink` (one geometry per sector).
 *
 * Every builder works in the prop's local space (+z = front, base at y = 0) at the prop's real size
 * (`propSize`). Variety comes from `townHash(prop, salt)` (position), never from an index.
 * `far` is the cheap version for distant sectors and for the `low` preset; things nobody can make
 * out from afar (bollards, clutter …) are left out there unless they block the way.
 */
import type { MapProp, PropStyle } from '@ronnage/content-schema';
import { Quaternion, TorusGeometry, Vector3 } from 'three';
import { propSize } from '../props';
import { basaltSheaf } from './basalt';
import { fishBarrels, netHeap, pennants, ropeCoils, trough, upturnedBoat } from './harbour-props';
import type { PropSink, Point } from './prop-sink';
import { laundry } from './laundry';
import { buoys, cargoStack, firewood, mooringBuoys, shipTimber } from './quay-goods';
import { saltPan } from './salt-works';
import { shipwreck } from './shipwreck';
import { lyingCat, pigeonFlock, sittingGull } from './small-animals';
import type { TownMotion } from './town-animation';
import { townHash } from './town-models';
import { CLOTH_TINTS } from './town-palette';
import { barrelStack, innTable, noticeBoard, timberStack } from './yard-goods';

export type SmallDetail = 'near' | 'far';

interface Frame {
  readonly s: PropSink;
  readonly w: number;
  readonly d: number;
  readonly h: number;
  readonly far: boolean;
  /** Height of the ground at a local point over the base of the prop (m). */
  readonly floor: (x: number, z: number) => number;
  /** Hash of the prop, [0, 1). */
  readonly r: (salt: number) => number;
  readonly style: PropStyle | undefined;
  readonly prop: MapProp;
  /** Somebody sells here (stalls). */
  readonly attended: boolean;
}

const C = {
  iron: 0x2f343a,
  ironLight: 0x4d555c,
  bronze: 0x4a6660,
  verdigris: 0x5f9184,
  gold: 0xd9a63a,
  stone: 0xa9a294,
  stoneDark: 0x807a6e,
  wood: 0x9a7146,
  woodLight: 0xb98f5c,
  woodDark: 0x5f4229,
  woodWet: 0x4c3a2a,
  rope: 0xc2a878,
  canvas: 0xe9ddc2,
  soil: 0x5a4030,
  leaf: 0x4f7a34,
  leafLight: 0x78a045,
  leafDark: 0x35592c,
  straw: 0xd9b45a,
  strawDark: 0xb48c3c,
  lampGlass: 0xffd48a,
  sack: 0xb9a075,
  sackDark: 0x9c8258,
} as const;

/** Cloth and paint colours of the port (stall awnings, washing, hulls). */
const AWNINGS = [...CLOTH_TINTS, 0x2f8a83] as const;
const LAUNDRY = [0xf0ebdf, 0xc9d8e4, 0xb4524a, 0xd9b45a, 0x6f93b5, 0x8aa56c, 0xe6d9c6] as const;
const HULLS = [0x2f6d8c, 0xa93f2e, 0x3f7a5c, 0x24507a, 0xc98a34, 0x5d3f34] as const;
/** Tarred bottom of a hull, up to a hand above the waterline: a boat without it seems to hover. */
const HULL_TAR = 0x2a211c;
const FLOWERS = [0xd8473f, 0xf0c23c, 0xe8e2ee, 0x9a5bb0, 0xe07fa6, 0xf08a3a] as const;

/** A ring (rope coil, iron hoop, wheel rim) lying in the xz plane or turned by `rot`. */
function ring(
  f: Frame,
  radius: number,
  tube: number,
  at: Point,
  paint: number,
  rot: Point = [Math.PI / 2, 0, 0],
  segments = 8,
  sides = 4,
): void {
  const geometry = new TorusGeometry(radius, tube, sides, segments);
  geometry.rotateX(rot[0]);
  geometry.rotateY(rot[1]);
  geometry.rotateZ(rot[2]);
  f.s.add(geometry.translate(...at), paint);
}

// --- streets ------------------------------------------------------------------------------------

/** Height of the flame above the foot of a lamp post (share of its height). */
const LAMP_FLAME_SHARE = 0.86;

export function lampFlameHeight(prop: MapProp): number {
  return propSize(prop).height * LAMP_FLAME_SHARE;
}

function lampPost(f: Frame): void {
  const { s, h, far } = f;
  const glassY = h * LAMP_FLAME_SHARE;
  const half = h * 0.062;
  if (far) {
    s.cyl(0.05, 0.08, glassY - half, [0, (glassY - half) / 2, 0], C.iron, {
      segments: 4,
      open: true,
    });
    s.cyl(0.19, 0.12, half * 2, [0, glassY, 0], C.lampGlass, {
      segments: 4,
      open: true,
      glow: 3.4,
    });
    s.cyl(0.02, 0.27, 0.2, [0, glassY + half + 0.1, 0], C.iron, { segments: 4, open: true });
    return;
  }
  s.cyl(0.2, 0.24, 0.2, [0, 0.1, 0], C.stoneDark, { segments: 8 });
  s.cyl(0.08, 0.14, 0.34, [0, 0.37, 0], C.iron, { segments: 8, open: true });
  s.cyl(0.045, 0.062, glassY - half - 0.5, [0, 0.5 + (glassY - half - 0.5) / 2, 0], C.iron, {
    segments: 6,
    open: true,
  });
  s.cyl(0.075, 0.075, 0.07, [0, h * 0.42, 0], C.ironLight, { segments: 6 });
  s.box(0.5, 0.035, 0.035, [0, h * 0.7, 0], C.iron);
  // Lantern: six panes between iron corners, a pitched cap with a finial.
  s.cyl(0.15, 0.06, 0.09, [0, glassY - half - 0.05, 0], C.iron, { segments: 6 });
  s.cyl(0.185, 0.13, half * 2, [0, glassY, 0], C.lampGlass, { segments: 6, open: true, glow: 3.4 });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    s.bar(
      [Math.sin(a) * 0.135, glassY - half, Math.cos(a) * 0.135],
      [Math.sin(a) * 0.195, glassY + half, Math.cos(a) * 0.195],
      0.014,
      C.iron,
      {},
      3,
    );
  }
  s.cyl(0.07, 0.27, 0.16, [0, glassY + half + 0.08, 0], C.iron, { segments: 6 });
  s.cyl(0.0, 0.08, 0.14, [0, glassY + half + 0.23, 0], C.ironLight, { segments: 6 });
}

/** The anchor no one could ever lift, on its stone in a round basin (the heart of the town). */
function fountain(f: Frame): void {
  // The basin is stone of the kit (`stone-dressing.ts`), the water its own mesh (`fountain-water.ts`).
  const { s, w, h, far } = f;
  const r = w / 2;
  // The rock the anchor stands in.
  s.cyl(r * 0.24, r * 0.34, 0.75, [0, 0.62, 0], C.stoneDark, { segments: 7 });
  s.blob([r * 0.3, 0.26, r * 0.27], [0.05, 1.0, 0], C.stone, { detail: 1, lumpy: 0.16 });
  // Anchor: tilted, weathered bronze with polished gold flukes.
  const top = h - 0.35;
  const foot = 1.35;
  const lean = 0.16;
  const tilt = (x: number, y: number, z: number): Point => [x + (y - foot) * lean, y, z];
  const metal = (_x: number, y: number) => (y < 2.1 ? C.verdigris : C.bronze);
  s.bar(tilt(0, foot - 0.25, 0), tilt(0, top - 0.1, 0), 0.13, metal, {}, far ? 4 : 6);
  s.bar(tilt(0, top - 0.55, -1.0), tilt(0, top - 0.55, 1.0), 0.085, C.woodDark, {}, far ? 4 : 6);
  for (const side of [-1, 1]) {
    s.blob([0.13, 0.13, 0.13], tilt(0, top - 0.55, side * 1.0), C.gold);
  }
  ring(f, 0.24, 0.05, tilt(0, top + 0.14, 0), C.bronze, [0, Math.PI / 2, 0], far ? 8 : 12);
  const armR = 1.15;
  const steps = far ? 5 : 9;
  const arm = (t: number): Point => {
    const a = (t - 0.5) * Math.PI * 0.86;
    return tilt(Math.sin(a) * armR, foot - 0.25 + armR * (1 - Math.cos(a)), 0);
  };
  for (let i = 0; i < steps; i++) {
    const taper = 0.13 - 0.05 * Math.abs((i + 0.5) / steps - 0.5) * 2;
    s.bar(arm(i / steps), arm((i + 1) / steps), taper, metal);
  }
  for (const side of [0, 1]) {
    const tip = arm(side);
    const k = side === 0 ? -1 : 1;
    s.plate(
      [
        [0, 0.34],
        [-0.26, -0.16],
        [0, -0.05],
        [0.26, -0.16],
      ],
      0.09,
      [tip[0] - k * 0.03, tip[1] + 0.08, 0],
      C.gold,
      { rot: [0, Math.PI / 2, k * -0.55] },
    );
  }
  if (far) return;
  // A heavy chain lies along the shank and runs over the rock into the water.
  const way: Point[] = [
    tilt(0.02, top - 0.62, 0.17),
    tilt(0.03, top - 1.2, 0.2),
    tilt(0.05, foot + 0.55, 0.22),
    [0.16, foot + 0.02, 0.34],
    [0.42, 1.12, 0.66],
    [0.66, 0.8, 1.0],
    [0.78, 0.5, 1.22],
  ];
  chain(f, way, 12);
  // Spouts of the four jets, and two lanterns at the foot: the anchor is lit from below at night.
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    s.box(0.2, 0.2, 0.2, [Math.sin(a) * r * 0.28, 0.94, Math.cos(a) * r * 0.28], C.bronze, {
      rot: [0, a, 0],
    });
  }
  for (const spot of ANCHOR_LANTERNS) {
    const [x, y, z] = spot;
    s.cyl(0.11, 0.13, 0.05, [x, y, z], C.iron, { segments: 6 });
    s.cyl(0.085, 0.085, 0.2, [x, y + 0.12, z], C.lampGlass, { segments: 6, open: true, glow: 3 });
    s.cyl(0.02, 0.14, 0.1, [x, y + 0.27, z], C.iron, { segments: 6 });
  }
}

/** The lanterns on the rock of the fountain (local). */
const ANCHOR_LANTERNS: readonly Point[] = [
  [-0.42, 1.12, 0.42],
  [0.5, 1.12, -0.4],
];
/** The one light source of both (local), for the night lights (`town-lights.ts`). */
export const ANCHOR_LAMP: Point = [0, 1.5, 0.5];

/** Links along a polyline: long rings, every other one turned by a quarter, each inside its neighbours. */
function chain(f: Frame, way: readonly Point[], links: number): void {
  const spans = way.slice(1).map((p, i) => {
    const q = way[i]!;
    return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  });
  const length = spans.reduce((sum, span) => sum + span, 0);
  const at = (d: number): { p: Vector3; dir: Vector3 } => {
    let i = 0;
    while (i < spans.length - 1 && d > spans[i]!) d -= spans[i++]!;
    const [a, b] = [new Vector3(...way[i]!), new Vector3(...way[i + 1]!)];
    return { p: a.clone().lerp(b, d / spans[i]!), dir: b.sub(a).normalize() };
  };
  // Pitch = inner length of a link, so the next one bears on its end.
  const pitch = length / links;
  const tube = pitch * 0.19;
  const half = pitch / 2 + tube;
  const width = tube * 2.7;
  const up = new Vector3(0, 1, 0);
  for (let i = 0; i < links; i++) {
    const { p, dir } = at((i + 0.5) * pitch);
    const geometry = new TorusGeometry(1, 0.3, 4, 9);
    geometry.scale(width, half, tube / 0.3);
    if (i % 2) geometry.rotateY(Math.PI / 2);
    geometry.computeVertexNormals();
    geometry.applyQuaternion(new Quaternion().setFromUnitVectors(up, dir));
    f.s.add(geometry.translate(p.x, p.y, p.z), i % 3 ? 0x5a6167 : 0x4b5258, { noAo: true });
  }
}

function hedge(f: Frame): void {
  const { s, w, d, h, far } = f;
  // A dark core under a coat of leafy lumps of different size, so the clipped top is alive; loose
  // twigs break its outline. No cell of one colour, no visible tiles.
  s.box(w - 0.1, h * 0.8, d * 0.66, [0, h * 0.42, 0], 0x2c4a26);
  const step = far ? 0.72 : 0.4;
  const columns = Math.max(2, Math.round(w / step));
  const tones = [0x3b6a2c, 0x4a7a33, 0x57883a, 0x416f30, 0x6a9443] as const;
  let n = 0;
  const lump = (x: number, y: number, z: number, k: number, bright: number) => {
    const roll = townHash(f.prop, 40 + n++);
    const first = Math.min(Math.floor((roll * 0.75 + bright * 0.25) * 5), 4);
    // Every corner its own leaf: the lumps read as foliage, not as painted stones.
    const leaves = (px: number, py: number, pz: number) => {
      const spot = { x: f.prop.x + px * 3.1, z: f.prop.z + pz * 3.1 + py };
      return tones[(first + Math.floor(townHash(spot, 7) * 3)) % 5] ?? tones[0];
    };
    s.blob([k * 1.12, k, k * 0.92], [x, y, z], far ? (tones[first] ?? tones[0]) : leaves, {
      lumpy: far ? 0.2 : 0.3,
      rot: [roll * 2, roll * 6, 0],
      shade: 0.82 + 0.3 * bright,
      noAo: y > h * 0.55,
    });
  };
  for (let i = 0; i < columns; i++) {
    const x = -w / 2 + ((i + 0.5) * w) / columns;
    const j = (salt: number) => townHash(f.prop, 1000 + i * 9 + salt) - 0.5;
    const k = far ? 0.44 : 0.3;
    for (const side of [-1, 1]) {
      lump(x + j(1) * 0.2, h * 0.26, side * d * 0.3, k * (1 + 0.3 * j(2)), 0);
      if (!far) lump(x + j(3) * 0.2, h * 0.6, side * d * 0.31, k * (1 + 0.3 * j(4)), 0.5);
    }
    lump(x + j(5) * 0.2, h * 0.8 + 0.07 * j(6), 0.12 * j(7), k * (1.1 + 0.35 * j(8)), 1);
  }
  if (far) return;
  const twigs = Math.round(w * 18);
  for (let i = 0; i < twigs; i++) {
    const r = (salt: number) => townHash(f.prop, 2000 + i * 5 + salt);
    const a = r(0) * Math.PI;
    const x = (r(1) - 0.5) * w;
    const y = h * (0.42 + 0.62 * Math.sin(a) ** 0.8);
    const z = Math.cos(a) * d * 0.5;
    const t = 0.07 + 0.06 * r(2);
    s.patch(
      1,
      1,
      (u, v) => [
        x + (u - 0.5) * t * (1 - v * 0.7) * 1.6,
        y + v * t * 1.6 * (0.4 + Math.sin(a)),
        z + v * t * 1.4 * Math.cos(a) + (u - 0.5) * t * (r(3) - 0.5) * 2,
      ],
      () => (r(4) < 0.5 ? 0x74a04a : 0x4a7a33),
      { noAo: true },
    );
  }
}

function gardenBed(f: Frame): void {
  const { s, w, d, h, far, style } = f;
  // Woven edge, soil mounded in rows.
  const edge = Math.min(0.28, h * 0.6);
  for (const side of [-1, 1]) {
    // Down into the ground: a bed lies level, the lawn around it does not.
    s.box(w, edge + 0.3, 0.08, [0, edge / 2 - 0.15, side * (d / 2 - 0.04)], C.wood);
    s.box(0.08, edge + 0.3, d - 0.1, [side * (w / 2 - 0.04), edge / 2 - 0.15, 0], C.wood);
  }
  s.box(w - 0.14, edge * 0.8, d - 0.14, [0, edge * 0.4, 0], C.soil, { shade: 0.95 });
  if (!far) {
    for (const x of [-1, 1]) {
      for (const z of [-1, 1]) {
        s.box(
          0.12,
          edge + 0.12,
          0.12,
          [x * (w / 2 - 0.03), (edge + 0.12) / 2, z * (d / 2 - 0.03)],
          C.woodDark,
        );
      }
    }
  }
  const y = edge * 0.8;
  if (far) {
    farBed(f, y);
    return;
  }
  const step = style === 'cabbage' ? 0.55 : style === 'wheat' ? 0.26 : 0.46;
  const columns = Math.max(1, Math.floor((w - 0.4) / step));
  const rows = Math.max(1, Math.floor((d - 0.3) / step));
  const leafy = { noAo: true, detail: -1 } as const;
  for (let i = 0; i < columns; i++) {
    for (let j = 0; j < rows; j++) {
      const n = i * 31 + j;
      const jx = (townHash(f.prop, 100 + n) - 0.5) * 0.16;
      const jz = (townHash(f.prop, 400 + n) - 0.5) * 0.16;
      const x = -w / 2 + 0.2 + ((i + 0.5) * (w - 0.4)) / columns + jx;
      const z = -d / 2 + 0.15 + ((j + 0.5) * (d - 0.3)) / rows + jz;
      const k = 0.8 + 0.4 * townHash(f.prop, 700 + n);
      if (style === 'cabbage') {
        const rot: Point = [0, n * 1.7, 0];
        s.blob([0.25 * k, 0.12 * k, 0.25 * k], [x, y + 0.05, z], C.leafDark, { ...leafy, rot });
        s.blob([0.15 * k, 0.15 * k, 0.15 * k], [x, y + 0.13, z], 0x9cc26a, leafy);
      } else if (style === 'wheat') {
        s.cyl(0.035, 0.012, 0.6 * k, [x, y + 0.3 * k, z], n % 3 ? C.straw : C.strawDark, {
          segments: 3,
          open: true,
          noAo: true,
          rot: [jz * 1.6, 0, jx * 1.6],
        });
      } else {
        const rot: Point = [0, n * 1.3, 0];
        s.blob([0.2 * k, 0.15 * k, 0.2 * k], [x, y + 0.06, z], C.leaf, { ...leafy, rot });
        for (const [dx, dz] of [
          [-0.08, 0.04],
          [0.08, 0.05],
          [0.0, -0.08],
        ] as const) {
          s.blob(
            [0.09, 0.07, 0.09],
            [x + dx * 1.3, y + 0.2 * k, z + dz * 1.3],
            flowerOf(f, i + j * 2),
            leafy,
          );
        }
      }
    }
  }
}

/**
 * A bed from afar and on `low`: one uneven mound of leaves with loose dots of blossom (cabbage heads, ears)
 * in the colours of the near bed. Never a stripe: that read as a painted box.
 */
function farBed(f: Frame, y: number): void {
  const { s, w, d, style } = f;
  const [greens, wheat] = [[C.leafDark, C.leaf, C.leaf, C.leafLight] as const, style === 'wheat'];
  const columns = Math.max(4, Math.round(w / 0.62));
  const bump = (u: number, v: number) =>
    0.05 * Math.sin(u * w * 5.1 + v * 4 + f.prop.x) + 0.05 * Math.sin(u * w * 2.3 - v * 7);
  const mound = (u: number, v: number): Point => {
    const edge =
      Math.min(1, 5 * Math.min(u, 1 - u) * (w / 2)) * Math.min(1, 5 * Math.min(v, 1 - v));
    const row = 0.05 * Math.cos((v - 0.5) * Math.PI * 4);
    return [(u - 0.5) * (w - 0.24), y + edge * (0.15 + bump(u, v) - row), (v - 0.5) * (d - 0.22)];
  };
  s.patch(
    columns,
    3,
    (u, v) => mound(u, 1 - v),
    (u, v) =>
      wheat
        ? C.straw
        : (greens[Math.floor(townHash(f.prop, Math.round(u * 90) * 9 + Math.round(v * 8)) * 4)] ??
          C.leaf),
    { noAo: true },
  );
  const dots = Math.round(w * d * (style === 'cabbage' ? 2.6 : 4));
  for (let i = 0; i < dots; i++) {
    // Along a low discrepancy walk: even, never in lines.
    const u = 0.07 + 0.86 * ((0.5 + i * 0.7549 + 0.09 * f.r(60 + i)) % 1);
    const v = 0.1 + 0.8 * ((0.5 + i * 0.5698 + 0.09 * f.r(160 + i)) % 1);
    const [px, py, pz] = mound(u, v);
    const cabbage = style === 'cabbage';
    const tone = wheat ? 0xe7c878 : cabbage ? 0x9cc26a : flowerOf(f, Math.floor(u * 7 + v * 3));
    const r = (cabbage ? 0.18 : 0.13) * (0.8 + 0.5 * f.r(260 + i));
    s.cyl(0, r, r * 0.75, [px, py + r * 0.36, pz], tone, {
      segments: 4,
      open: true,
      noAo: true,
      shade: 1.08,
      rot: [0, i * 1.1, 0],
    });
  }
}

/** Blossoms of a bed in drifts of the same colour. */
function flowerOf(f: Frame, n: number): number {
  return FLOWERS[Math.floor(townHash(f.prop, 900 + (Math.floor(n / 2) % 4)) * FLOWERS.length)]!;
}

function bench(f: Frame): void {
  const { s, w, d, far } = f;
  s.box(w, 0.06, d * 0.34, [0, 0.45, d * 0.12], C.wood);
  s.box(w, 0.06, d * 0.3, [0, 0.45, -d * 0.24], C.woodLight);
  s.box(w, 0.16, 0.05, [0, 0.8, -d * 0.46], C.wood, { rot: [-0.14, 0, 0] });
  if (far) return;
  s.box(w, 0.1, 0.05, [0, 0.62, -d * 0.43], C.woodLight, { rot: [-0.14, 0, 0] });
  for (const side of [-1, 1]) {
    s.box(0.1, 0.42, d * 0.7, [side * w * 0.36, 0.21, -0.02], C.stoneDark);
    s.box(0.07, 0.5, 0.07, [side * w * 0.36, 0.66, -d * 0.45], C.woodDark, { rot: [-0.14, 0, 0] });
  }
}

// --- market -------------------------------------------------------------------------------------

/** What a stall sells: the quay sells fish, the square everything else. */
export type StallGoods = 'fish' | 'fruit' | 'cloth' | 'pottery' | 'bread' | 'vegetables';
const SQUARE_GOODS: readonly StallGoods[] = ['fruit', 'cloth', 'pottery', 'bread', 'vegetables'];
/** The fish stalls of the plan stand on the quay (z ≥ this). */
const FISH_FROM_Z = 1385;

export function stallGoods(prop: Pick<MapProp, 'x' | 'z'>): StallGoods {
  if (prop.z >= FISH_FROM_Z) return 'fish';
  return SQUARE_GOODS[Math.floor(townHash(prop, 11) * SQUARE_GOODS.length)]!;
}

/** How far from the middle of a stall its seller stands at most (m). */
export const SELLER_M = 3.8;

/** A stall is open while somebody stands at it (`people` absent = always). Pure. */
export function stallAttended(
  prop: Pick<MapProp, 'x' | 'z'>,
  people: readonly { readonly x: number; readonly z: number }[] | undefined,
): boolean {
  return !people || people.some(({ x, z }) => Math.hypot(x - prop.x, z - prop.z) <= SELLER_M);
}

/**
 * A stall nobody serves today: the awning rolled up and tied under the back bar, the goods under a
 * canvas with a rope over it. Never an open counter without a seller.
 */
function coveredStall(f: Frame): void {
  const { s, w, d, h, far } = f;
  const cloth = AWNINGS[Math.floor(f.r(1) * AWNINGS.length)]!;
  const front = d / 2;
  const topY = 0.88;
  s.box(w * 0.92, topY - 0.08, d * 0.5, [0, (topY - 0.08) / 2 + 0.02, front * 0.36], C.wood);
  for (const x of [-1, 1]) {
    s.box(0.09, h * 0.84, 0.09, [x * (w / 2 - 0.05), h * 0.42, front - 0.08], C.woodDark);
    s.box(0.09, h * 0.97, 0.09, [x * (w / 2 - 0.05), h * 0.485, -front + 0.08], C.woodDark);
    s.bar(
      [x * (w / 2 - 0.05), h * 0.95, -front + 0.08],
      [x * (w / 2 - 0.05), h * 0.82, front - 0.08],
      0.035,
      C.woodDark,
    );
  }
  s.box(w + 0.1, 0.06, 0.06, [0, h * 0.8, front - 0.08], C.woodDark);
  s.box(w + 0.1, 0.06, 0.06, [0, h * 0.965, -front + 0.08], C.woodDark);
  // The rolled awning: the stripes run around it.
  const parts = far ? 3 : 7;
  for (let i = 0; i < parts; i++) {
    const length = (w + 0.16) / parts;
    s.cyl(
      0.115,
      0.115,
      length,
      [-(w + 0.16) / 2 + (i + 0.5) * length, h * 0.87, -front + 0.14],
      i % 2 ? C.canvas : cloth,
      { rot: [0, 0, Math.PI / 2], segments: far ? 5 : 8, noAo: true, open: i > 0 && i < parts - 1 },
    );
  }
  // The canvas over the goods: humps of crates, corners hanging over the counter.
  const canvas = f.r(8) < 0.5 ? 0xb3a383 : 0x9c9377;
  const cover = (u: number, v: number): Point => {
    const side = Math.min(u, 1 - u, v, 1 - v);
    const rise = Math.min(1, side * 5.5);
    const humps =
      0.3 + 0.13 * Math.sin(u * 9.4 + f.r(9) * 6) * Math.sin(v * 4 + 0.6) + 0.07 * Math.sin(u * 17);
    return [
      (u - 0.5) * (w * 0.98),
      topY - (side <= 0 ? 0.2 + 0.05 * Math.sin(u * 23 + v * 9) : 0) + rise * humps,
      front * 0.42 + (v - 0.5) * d * 0.7,
    ];
  };
  s.patch(
    far ? 4 : 10,
    far ? 2 : 4,
    (u, v) => cover(u, 1 - v),
    () => canvas,
    { noAo: true },
  );
  if (far) return;
  for (const u of [0.3, 0.72]) {
    for (let k = 0; k < 4; k++) {
      const [a, b] = [cover(u, k / 4), cover(u, (k + 1) / 4)];
      s.bar(
        [a[0], a[1] + 0.015, a[2]],
        [b[0], b[1] + 0.015, b[2]],
        0.017,
        C.rope,
        { noAo: true },
        3,
      );
    }
  }
}

function marketStall(f: Frame): void {
  if (!f.attended) return coveredStall(f);
  const { s, w, d, h, far } = f;
  const cloth = AWNINGS[Math.floor(f.r(1) * AWNINGS.length)]!;
  const front = d / 2;
  const topY = 0.88;
  // Counter with a cloth skirt.
  s.box(w * 0.96, 0.07, d * 0.62, [0, topY, front * 0.42], C.woodLight);
  s.box(w * 0.92, topY - 0.12, d * 0.5, [0, (topY - 0.12) / 2 + 0.04, front * 0.36], C.wood);
  // Posts.
  for (const x of [-1, 1]) {
    s.box(0.09, h * 0.84, 0.09, [x * (w / 2 - 0.05), h * 0.42, front - 0.08], C.woodDark);
    s.box(0.09, h * 0.97, 0.09, [x * (w / 2 - 0.05), h * 0.485, -front + 0.08], C.woodDark);
  }
  // Striped awning sagging between back and front bars, with a scalloped valance.
  const columns = far ? 6 : 10;
  const reach = 0.42;
  const roof = (u: number, v: number): Point => [
    (u - 0.5) * (w + 0.3),
    h * 0.99 - v * h * 0.2 - Math.sin(v * Math.PI) * 0.07,
    -front - 0.05 + v * (d + reach),
  ];
  const stripe = (u: number) => (Math.floor(u * columns) % 2 === 0 ? cloth : C.canvas);
  s.patch(columns, far ? 1 : 3, roof, stripe, { noAo: true });
  const edge = roof(0, 1);
  s.patch(
    far ? columns : columns * 2,
    1,
    (u, v) => [
      (u - 0.5) * (w + 0.3),
      edge[1] - v * (0.16 + 0.1 * Math.abs(Math.sin(u * columns * Math.PI))),
      edge[2] + 0.01,
    ],
    stripe,
    {
      noAo: true,
      motion: {
        kind: 'wave',
        amount: (_x, y) => Math.max(0, (edge[1] - y) * 0.5),
        speed: 2.2,
        phase: f.r(5) * 6,
        pivot: [0, edge[1], edge[2]],
        axis: [0, 0, 1],
      },
    },
  );
  if (far) return;
  s.box(w + 0.1, 0.06, 0.06, [0, h * 0.8, front - 0.08], C.woodDark);
  s.box(w + 0.1, 0.06, 0.06, [0, h * 0.965, -front + 0.08], C.woodDark);
  // A cloth skirt over the counter, a sack or a basket of the same goods beside it.
  s.patch(
    8,
    1,
    (u, v) => [(u - 0.5) * w * 0.97, topY + 0.02 - v * 0.42, front * 0.42 + d * 0.32 + v * 0.03],
    (u) => (Math.floor(u * 8) % 2 === 0 ? C.canvas : cloth),
    { noAo: true },
  );
  goods(f, stallGoods(f.prop), topY + 0.035, front);
  const side = f.r(6) < 0.5 ? -1 : 1;
  if (f.r(7) < 0.5) {
    s.lathe(
      [
        [0.17, 0],
        [0.25, 0.3],
        [0.23, 0.32],
      ],
      [side * (w / 2 + 0.42), 0, front * 0.3],
      C.rope,
      { segments: 9 },
    );
    s.blob([0.2, 0.1, 0.2], [side * (w / 2 + 0.42), 0.3, front * 0.3], C.leafLight, {
      detail: 1,
      lumpy: 0.25,
      noAo: true,
    });
  } else sack(f, side * (w / 2 + 0.4), 0, front * 0.2, 1, side * -0.1);
}

/** A slanted display crate; returns the point on its bed at (u, v) in −1…1. */
function tray(
  f: Frame,
  x: number,
  y: number,
  z: number,
  w: number,
  d: number,
): (u: number, v: number) => Point {
  const slope = 0.32;
  f.s.box(w, 0.05, d, [x, y + 0.13, z], C.wood, { rot: [slope, 0, 0], noAo: true });
  f.s.box(w, 0.12, 0.03, [x, y + 0.06, z + d / 2], C.woodDark, { noAo: true });
  for (const side of [-1, 1]) {
    f.s.box(0.03, 0.12, d, [x + (side * w) / 2, y + 0.16, z], C.woodDark, {
      rot: [slope, 0, 0],
      noAo: true,
    });
  }
  return (u, v) => [
    x + u * (w / 2 - 0.07),
    y + 0.16 - (v * d * Math.sin(slope)) / 2,
    z + v * (d / 2 - 0.06),
  ];
}

function goods(f: Frame, kind: StallGoods, y: number, front: number): void {
  const { s, w } = f;
  const z = front * 0.45;
  // Brighter than life: the goods lie in the shade of the awning.
  const loose = { noAo: true, shade: 1.35 } as const;
  if (kind === 'cloth') {
    for (let i = 0; i < 7; i++) {
      const color = LAUNDRY[(i + Math.floor(f.r(9) * 7)) % LAUNDRY.length]!;
      s.cyl(0.125, 0.125, 0.8, [-w * 0.39 + i * w * 0.13, y + 0.12, z], color, {
        ...loose,
        rot: [Math.PI / 2, 0, 0],
        segments: 7,
      });
      if (i % 2) {
        s.cyl(0.115, 0.115, 0.76, [-w * 0.39 + i * w * 0.13 - 0.2, y + 0.32, z], AWNINGS[i % 6]!, {
          ...loose,
          rot: [Math.PI / 2, 0.08, 0],
          segments: 7,
        });
      }
    }
    return;
  }
  if (kind === 'pottery') {
    for (let i = 0; i < 12; i++) {
      const k = 1 + 0.5 * townHash(f.prop, 60 + i) - (i < 6 ? 0 : 0.2);
      const color = [0xb5653a, 0x8f4c2e, 0x4f7f8a, 0xd8c7a4][(i * 3 + (i > 5 ? 1 : 0)) % 4]!;
      s.lathe(
        [
          [0.05 * k, 0],
          [0.12 * k, 0.09 * k],
          [0.11 * k, 0.2 * k],
          [0.05 * k, 0.27 * k],
          [0.07 * k, 0.32 * k],
        ],
        [-w * 0.41 + (i % 6) * w * 0.164, y, z + (i < 6 ? -0.2 : 0.17)],
        color,
        { ...loose, segments: 7 },
      );
    }
    return;
  }
  if (kind === 'fish') {
    // A bed of ice with the morning's catch.
    s.box(w * 0.86, 0.08, 0.74, [0, y + 0.08, z], 0xdfeef2, { ...loose, rot: [0.16, 0, 0] });
    for (let i = 0; i < 10; i++) {
      const x = -w * 0.37 + (i % 5) * w * 0.185;
      const zz = z + (i < 5 ? -0.18 : 0.17);
      const yy = y + 0.17 - (zz - z) * 0.16;
      const color = [0x8fa6b3, 0xb9c4c6, 0xc7795f][Math.floor(townHash(f.prop, 80 + i) * 3)]!;
      s.blob([0.065, 0.04, 0.17], [x, yy, zz], color, { ...loose, rot: [0, 0.25, 0] });
      s.plate(
        [
          [0, 0.02],
          [-0.06, -0.09],
          [0.06, -0.09],
        ],
        0.015,
        [x - 0.045, yy, zz - 0.19],
        color,
        { ...loose, rot: [-Math.PI / 2, 0, 0.25], shade: 1.1 },
      );
    }
    return;
  }
  const palette: Readonly<Record<'fruit' | 'bread' | 'vegetables', readonly number[]>> = {
    fruit: [0xc93a2c, 0xe59a2f, 0x9fb63a],
    bread: [0xc98d4a, 0xb0713a, 0xdba862],
    vegetables: [0x6f9a3f, 0xd9732c, 0x7f3f72],
  };
  for (let t = 0; t < 3; t++) {
    const width = w * 0.27;
    const bed = tray(f, (t - 1) * w * 0.305, y, z, width, 0.74);
    const color = palette[kind][t]!;
    const long = kind === 'bread' ? 1.7 : 1;
    const across = kind === 'bread' ? 3 : 4;
    const down = kind === 'bread' ? 4 : 5;
    for (let i = 0; i < across; i++) {
      for (let j = 0; j < down; j++) {
        const n = t * 20 + i * 5 + j;
        const p = bed((i / (across - 1)) * 2 - 1, (j / (down - 1)) * 2 - 1);
        const k = 0.082 * (0.85 + 0.35 * townHash(f.prop, 200 + n));
        s.blob([k * long, k * 0.9, k], [p[0], p[1] + k * 0.6, p[2]], color, {
          ...loose,
          shade: 1.2 + 0.3 * townHash(f.prop, 300 + n),
        });
      }
    }
  }
}

/** A barrel standing at (x, z), or lying (`lie`). */
function barrel(f: Frame, x: number, z: number, h: number, lie = false): void {
  const { s, far } = f;
  const r = h * 0.36;
  const profile: ReadonlyArray<readonly [number, number]> = [
    [r * 0.8, 0],
    [r * 0.97, h * 0.3],
    [r * 0.97, h * 0.7],
    [r * 0.8, h],
    [r * 0.74, h * 0.96],
    [0, h * 0.95],
  ];
  const rot: Point = lie ? [Math.PI / 2, 0, 0.5] : [0, 0, 0];
  const at: Point = lie ? [x, r, z - h / 2] : [x, 0, z];
  const wood = f.r(41) < 0.5 ? C.wood : 0x86633f;
  s.lathe(far ? profile.slice(0, 4) : profile, at, wood, { rot, segments: far ? 6 : 9 });
  if (far) return;
  for (const t of [0.13, 0.4, 0.87]) {
    const bulge = t < 0.3 || t > 0.7 ? 0.89 : 0.98;
    const hoop: Point = lie ? [x, r, z - h / 2 + h * t] : [x, h * t, z];
    s.cyl(r * bulge * 1.04, r * bulge * 1.04, h * 0.055, hoop, C.iron, {
      rot: lie ? [Math.PI / 2, 0, 0] : [0, 0, 0],
      segments: 9,
      open: true,
    });
  }
}

/** A slatted crate, `fill` = what looks over the rim. */
function crate(f: Frame, at: Point, size: number, yaw: number, fill: number | null): void {
  const { s, far } = f;
  const [x, y, z] = at;
  const h = size * 0.78;
  const rot: Point = [0, yaw, 0];
  const local = (lx: number, ly: number, lz: number): Point => [
    x + lx * Math.cos(yaw) + lz * Math.sin(yaw),
    y + ly,
    z - lx * Math.sin(yaw) + lz * Math.cos(yaw),
  ];
  const noAo = y > 0.2;
  s.box(size * 0.94, h * 0.96, size * 0.94, [x, y + h / 2, z], C.wood, { rot, shade: 0.72, noAo });
  if (far) return;
  for (const row of [0.14, 0.5, 0.86]) {
    s.box(size, h * 0.24, size * 1.0, local(0, h * row, 0), row === 0.5 ? C.woodLight : C.wood, {
      rot,
      noAo,
    });
  }
  for (const cx of [-1, 1]) {
    for (const cz of [-1, 1]) {
      s.box(
        size * 0.13,
        h,
        size * 0.13,
        local(cx * size * 0.46, h / 2, cz * size * 0.46),
        C.woodDark,
        { rot, noAo },
      );
    }
  }
  if (fill === null) return;
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4;
    const q = i === 0 ? 0 : 0.27;
    s.blob(
      [size * 0.15, size * 0.12, size * 0.15],
      local(Math.sin(a) * size * q, h + 0.02, Math.cos(a) * size * q),
      fill,
      { noAo: true },
    );
  }
}

function sack(f: Frame, x: number, y: number, z: number, k: number, lean: number): void {
  const color = townHash(f.prop, Math.round(x * 100) + 7) < 0.5 ? C.sack : C.sackDark;
  f.s.blob([0.25 * k, 0.33 * k, 0.21 * k], [x, y + 0.3 * k, z], color, {
    detail: f.far ? 0 : 1,
    lumpy: 0.07,
    rot: [0, 0, lean],
    noAo: y > 0.2,
  });
  if (f.far) return;
  f.s.cyl(0.1 * k, 0.045 * k, 0.12 * k, [x - lean * 0.34 * k, y + 0.67 * k, z], color, {
    segments: 6,
    noAo: true,
  });
}

function clutter(f: Frame): void {
  const { style } = f;
  switch (style) {
    case 'fish':
      return fishBarrels(f);
    case 'nets':
      return netHeap(f);
    case 'ropes':
      return ropeCoils(f);
    case 'trough':
      return trough(f);
    case 'cargo':
      return cargoStack(f);
    case 'firewood':
      return firewood(f);
    case 'buoys':
      return buoys(f);
    case 'ship_timber':
      return shipTimber(f);
    case 'inn_table':
      return innTable(f);
    case 'notice_board':
      return noticeBoard(f);
    case 'barrel_stack':
      return barrelStack(f);
    case 'timber_stack':
      return timberStack(f);
    case 'pigeons':
      return f.far ? undefined : pigeonFlock(f.s, f.r);
    case 'cat':
      // On the coping of a garden wall (0.87 m, `fortification.ts`).
      return f.far ? undefined : lyingCat(f.s, [0, 0.87, 0], Math.PI / 2, f.r);
    default:
  }
  // Things stand against the wall behind (local −z), at most 1.2 m deep.
  const flip = f.r(20) < 0.5 ? -1 : 1;
  if (style === 'crates') {
    crate(f, [flip * 0.34, 0, -0.1], 0.72, 0.1, null);
    crate(f, [flip * -0.42, 0, -0.02], 0.6, -0.22, f.r(21) < 0.5 ? 0x7fa04a : 0xd37a35);
    crate(f, [flip * 0.3, 0.56, -0.12], 0.52, 0.45, f.r(22) < 0.4 ? 0xb9c4c6 : null);
  } else if (style === 'sacks') {
    sack(f, flip * -0.45, 0, -0.1, 1.05, 0.12);
    sack(f, flip * 0.08, 0, -0.16, 1.15, -0.08);
    sack(f, flip * 0.52, 0, 0.02, 0.95, -0.25);
    if (f.r(23) < 0.6) sack(f, flip * -0.16, 0.42, -0.14, 0.85, 0.7);
  } else {
    barrel(f, flip * 0.38, -0.1, 0.98);
    barrel(f, flip * -0.36, -0.16, 0.9);
    if (f.r(24) < 0.55) barrel(f, flip * 0.05, 0.42, 0.62);
  }
}

/** A two-wheeled handcart resting on its handles; `flowers` = the cart of the flower girl. */
function handcart(f: Frame, flowers: boolean): void {
  const { s, far } = f;
  const bed: Point = [0, 0.62, 0];
  s.box(1.0, 0.07, 1.5, bed, C.wood);
  for (const side of [-1, 1]) {
    s.box(0.05, 0.3, 1.5, [side * 0.52, 0.78, 0], C.woodLight, { rot: [0, 0, side * -0.14] });
    s.bar([side * 0.42, 0.6, 0.6], [side * 0.34, 0.42, 1.7], 0.035, C.woodDark);
    ring(f, 0.42, 0.045, [side * 0.62, 0.44, -0.15], C.woodDark, [0, Math.PI / 2, 0], far ? 8 : 14);
    s.cyl(0.07, 0.07, 0.14, [side * 0.62, 0.44, -0.15], C.iron, { rot: [0, 0, Math.PI / 2] });
    if (!far)
      for (let i = 0; i < 4; i++)
        s.box(0.035, 0.8, 0.045, [side * 0.62, 0.44, -0.15], C.wood, {
          rot: [(i * Math.PI) / 4, 0, 0],
        });
  }
  s.box(1.0, 0.26, 0.05, [0, 0.78, -0.75], C.woodLight);
  s.box(0.07, 0.4, 0.07, [0, 0.2, 0.62], C.woodDark);
  if (!flowers) {
    sack(f, -0.22, 0.64, -0.4, 0.95, 0.12);
    sack(f, 0.24, 0.64, -0.3, 0.9, -0.12);
    crate(f, [0.02, 0.66, 0.36], 0.52, 0.2, 0x7fa04a);
    return;
  }
  // Buckets of cut flowers on two steps, every bucket one kind.
  const kinds = [0xd8473f, 0xf0c23c, 0xf3eef6, 0x9a5bb0, 0xe07fa6, 0xf08a3a, 0x6f8fd8] as const;
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 3; i++) {
      const x = (i - 1) * 0.32;
      const y = 0.66 + (2 - row) * 0.13;
      const z = -0.48 + row * 0.46;
      const n = row * 3 + i;
      const tone = kinds[(n + Math.floor(f.r(50) * 7)) % kinds.length] ?? kinds[0];
      s.cyl(0.13, 0.1, 0.24, [x, y + 0.12, z], C.ironLight, {
        segments: far ? 4 : 8,
        open: far,
        noAo: true,
      });
      if (!far) s.blob([0.19, 0.13, 0.19], [x, y + 0.32, z], C.leaf, { noAo: true, lumpy: 0.2 });
      for (let k = 0; k < (far ? 1 : 9); k++) {
        const a = k * 2.4 + n;
        const q = far ? 0 : 0.17 * Math.sqrt((k + 0.4) / 9);
        const size = far ? 0.15 : 0.05 + 0.02 * townHash(f.prop, 60 + n * 9 + k);
        s.blob(
          [size, size * 0.75, size],
          [x + Math.sin(a) * q, y + 0.44 - q * 0.35, z + Math.cos(a) * q],
          tone,
          { noAo: true, detail: -1, shade: 1.12 },
        );
      }
    }
  }
}

function wagon(f: Frame): void {
  if (f.style === 'flowers' || f.style === 'handcart') {
    handcart(f, f.style === 'flowers');
    return;
  }
  const { s, w, d, far } = f;
  const bedY = 0.78;
  const bedW = w * 0.62;
  const bedL = d * 0.62;
  s.box(bedW, 0.08, bedL, [0, bedY, -d * 0.1], C.wood);
  for (const side of [-1, 1]) {
    s.box(0.05, 0.4, bedL, [side * bedW * 0.52, bedY + 0.22, -d * 0.1], C.woodLight, {
      rot: [0, 0, side * -0.16],
    });
    s.box(0.07, 0.07, d * 0.42, [side * bedW * 0.36, bedY - 0.1, d * 0.34], C.woodDark, {
      rot: [0.14, 0, 0],
    });
  }
  s.box(bedW, 0.36, 0.05, [0, bedY + 0.2, -d * 0.1 - bedL / 2], C.woodLight);
  const wheel = (x: number, z: number, r: number) => {
    ring(f, r, 0.055, [x, r + 0.04, z], C.woodDark, [0, Math.PI / 2, 0], far ? 8 : 14);
    s.cyl(0.09, 0.09, 0.16, [x, r + 0.04, z], C.iron, { rot: [0, 0, Math.PI / 2] });
    if (far) return;
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 4;
      s.box(0.04, r * 1.9, 0.05, [x, r + 0.04, z], C.wood, { rot: [a, 0, 0] });
    }
  };
  for (const side of [-1, 1]) {
    wheel(side * w * 0.42, -d * 0.24, 0.5);
    wheel(side * w * 0.42, d * 0.12, 0.42);
  }
  if (f.r(31) < 0.5) {
    s.patch(
      far ? 3 : 7,
      far ? 4 : 10,
      (u, v) => {
        const x = (u - 0.5) * 2;
        const z = (v - 0.5) * 2;
        const dome = Math.sqrt(Math.max(0, 1 - x * x * 0.85)) * (1 - z ** 4 * 0.55);
        const y = bedY + 0.1 + dome * 0.62 + Math.sin(x * 9 + z * 13) * 0.035;
        return [x * bedW * 0.58, y, -d * 0.1 + z * bedL * 0.52];
      },
      strawCell(f, 2000),
      { noAo: true },
    );
  } else {
    sack(f, -0.25, bedY, -d * 0.24, 1, 0.1);
    sack(f, 0.25, bedY, -d * 0.18, 1.05, -0.1);
    sack(f, 0, bedY, d * 0.02, 1, 0.2);
    crate(f, [0.1, bedY + 0.04, -d * 0.02], 0.5, 0.3, 0xd37a35);
  }
}

/** Straw colour of a cell: vertical streaks, darker folds. */
const strawCell = (f: Frame, salt: number) => (u: number, v: number) => {
  const n = townHash(f.prop, salt + Math.floor(u * 400) * 7 + Math.floor(v * 40) * 3);
  return n < 0.25 ? 0xc9a24d : n < 0.5 ? 0xd1ab54 : n < 0.8 ? C.straw : 0xdfbd68;
};

function hayStack(f: Frame): void {
  const { s, w, h, far } = f;
  const r = w / 2;
  // Bulging foot, tied waist, thatched cone; the hem of the thatch hangs over.
  const profile = [
    [0.8, 0],
    [0.95, 0.14],
    [0.97, 0.3],
    [0.86, 0.46],
    [1.0, 0.44],
    [0.72, 0.64],
    [0.38, 0.85],
    [0.05, 1],
  ] as const;
  const rows = profile.length - 1;
  s.patch(
    far ? 8 : 18,
    rows,
    (u, v) => {
      const k = Math.min(Math.floor(v * rows), rows - 1);
      const t = v * rows - k;
      const a = profile[k]!;
      const b = profile[k + 1]!;
      const angle = u * Math.PI * 2;
      const shag = 1 + 0.05 * Math.sin(angle * 9 + v * 20) + 0.04 * Math.sin(angle * 4 + f.prop.x);
      const radius = r * (a[0] + (b[0] - a[0]) * t) * shag;
      return [Math.sin(angle) * radius, h * (a[1] + (b[1] - a[1]) * t), Math.cos(angle) * radius];
    },
    strawCell(f, 1000),
  );
  if (far) return;
  s.cyl(0.04, 0.05, 0.5, [0, h + 0.12, 0], C.woodDark, { segments: 5 });
}

// --- hanging things -----------------------------------------------------------------------------

function clothesLine(f: Frame): void {
  if (f.style === 'pennants') {
    pennants(f);
    return;
  }
  const { s, w, h, far } = f;
  // A line hung lower than a man can reach from a window stands on posts of its own.
  const posts = h < 3;
  const sag = posts ? 0.18 : 0.28;
  const rope = (t: number): Point => [(t - 0.5) * w, h - Math.sin(t * Math.PI) * sag, 0];
  const pieces = far ? 2 : 6;
  for (let i = 0; i < pieces; i++) {
    const [thick, tone] = posts ? [0.026, 0x5a4a36] : [0.02, 0x8a7350];
    s.bar(rope(i / pieces), rope((i + 1) / pieces), thick, tone, { noAo: true }, 3);
  }
  for (const side of posts ? [-1, 1] : []) {
    const x = side * (w / 2 + 0.04);
    s.box(0.13, h + 0.12, 0.13, [x, (h + 0.12) / 2, 0], C.woodDark);
    s.box(0.1, 0.1, 0.95, [x, h - 0.02, 0], C.wood, { noAo: true });
    if (far) continue;
    s.bar([x + side * 0.55, 0, 0], [x, h * 0.62, 0], 0.045, C.woodDark);
  }
  laundry(s, f.prop, rope, w, far);
}

/** Bottom of the board of a shop sign above the ground and its distance from the wall (m). */
const SIGN_ROD_Y = 3.25;
const SIGN_OUT_M = 0.72;

/** Where the little lamp of a sign hangs in local space (`townSignLamp`). */
export const SIGN_LAMP: Point = [0, SIGN_ROD_Y - 0.12, SIGN_OUT_M * 2 + 0.02];

function shopSign(f: Frame): void {
  const { s, w, h, far, style } = f;
  const mid = 0.12 + SIGN_OUT_M;
  // Bracket with a scroll, the board hangs across the street and swings about the rod.
  s.box(0.05, 0.05, SIGN_OUT_M * 2 - 0.1, [0, SIGN_ROD_Y, SIGN_OUT_M], C.iron, { noAo: true });
  s.box(0.08, 0.7, 0.05, [0, SIGN_ROD_Y - 0.15, 0.03], C.iron, { noAo: true });
  if (!far) {
    s.bar([0, SIGN_ROD_Y - 0.42, 0.06], [0, SIGN_ROD_Y - 0.02, 0.75], 0.022, C.iron, {
      noAo: true,
    });
    ring(f, 0.1, 0.018, [0, SIGN_ROD_Y - 0.13, 0.2], C.iron, [0, Math.PI / 2, 0], 10, 3);
  }
  const motion: TownMotion = {
    kind: 'swing',
    amount: 0.13,
    speed: 1.5,
    phase: f.r(2) * 6.28,
    pivot: [0, SIGN_ROD_Y, 0],
    axis: [0, 0, 1],
  };
  const o = { motion, noAo: true } as const;
  const cy = SIGN_ROD_Y - 0.14 - h / 2;
  // The board lies in the local yz plane: outlines are drawn in xy and turned by 90°.
  const face: Point = [0, Math.PI / 2, 0];
  const board = (scale: number): Array<readonly [number, number]> => {
    const hw = (w / 2) * scale;
    const hh = (h / 2) * scale;
    return [
      [-hw * 0.72, hh],
      [hw * 0.72, hh],
      [hw, hh * 0.68],
      [hw, -hh * 0.45],
      [0, -hh],
      [-hw, -hh * 0.45],
      [-hw, hh * 0.68],
    ];
  };
  s.plate(board(1), 0.05, [0, cy, mid], C.woodDark, { ...o, rot: face });
  s.plate(board(0.86), 0.07, [0, cy, mid], SIGN_FIELD[style ?? 'sign_trade'] ?? 0x3b4a5c, {
    ...o,
    rot: face,
  });
  for (const z of [-0.24, 0.24]) {
    s.bar([0, SIGN_ROD_Y, mid + z], [0, cy + h / 2 - 0.02, mid + z], 0.014, C.iron, o, 3);
  }
  const mark = (
    outline: ReadonlyArray<readonly [number, number]>,
    paint: number,
    at: Point = [0, 0, 0],
  ) =>
    s.plate(
      outline.map(([x, y]) => [x * w, y * h] as const),
      0.11,
      [0, cy + at[1] * h, mid + at[0] * w],
      paint,
      { ...o, rot: face },
    );
  const rectOutline = (
    x: number,
    y: number,
    hw: number,
    hh: number,
  ): Array<readonly [number, number]> => [
    [x - hw, y - hh],
    [x + hw, y - hh],
    [x + hw, y + hh],
    [x - hw, y + hh],
  ];
  const disc = (x: number, y: number, r: number, n = 10): Array<readonly [number, number]> =>
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2;
      return [x + Math.cos(a) * r, y + Math.sin(a) * r] as const;
    });
  const steel = 0xd5dbe0;
  switch (style) {
    case 'sign_weapons':
      mark(
        [
          [0, -0.34],
          [0.06, -0.24],
          [0.045, 0.12],
          [-0.045, 0.12],
          [-0.06, -0.24],
        ],
        steel,
      );
      mark(rectOutline(0, 0.14, 0.17, 0.03), C.gold);
      mark(rectOutline(0, 0.24, 0.032, 0.08), C.woodLight);
      mark(disc(0, 0.34, 0.05, 6), C.gold);
      break;
    case 'sign_armour':
      mark(
        [
          [-0.24, 0.28],
          [0, 0.32],
          [0.24, 0.28],
          [0.22, -0.05],
          [0, -0.32],
          [-0.22, -0.05],
        ],
        steel,
      );
      s.plate(
        (
          [
            [-0.16, 0.2],
            [0, 0.23],
            [0.16, 0.2],
            [0.14, -0.03],
            [0, -0.22],
            [-0.14, -0.03],
          ] as const
        ).map(([x, y]) => [x * w, y * h] as const),
        0.13,
        [0, cy, mid],
        0xb5382f,
        { ...o, rot: face },
      );
      break;
    case 'sign_potions':
      mark(disc(0, -0.1, 0.2), 0x59d08a);
      mark(rectOutline(0, 0.16, 0.06, 0.12), 0xbfe8d0);
      mark(rectOutline(0, 0.3, 0.085, 0.035), C.woodLight);
      break;
    case 'sign_inn':
      // U Zlaté kotvy.
      mark(rectOutline(0, 0.0, 0.035, 0.28), C.gold);
      mark(rectOutline(0, 0.17, 0.16, 0.03), C.gold);
      mark(disc(0, 0.31, 0.06, 8), C.gold);
      mark(
        [
          [-0.27, -0.06],
          [-0.2, -0.13],
          [0, -0.23],
          [0.2, -0.13],
          [0.27, -0.06],
          [0.2, -0.27],
          [0, -0.35],
          [-0.2, -0.27],
        ],
        C.gold,
      );
      break;
    default:
      // Scales of the harbour office.
      mark(rectOutline(0, 0.02, 0.025, 0.26), C.gold);
      mark(rectOutline(0, 0.24, 0.25, 0.02), C.gold);
      mark(
        [
          [-0.33, 0.02],
          [-0.13, 0.02],
          [-0.17, -0.07],
          [-0.29, -0.07],
        ],
        C.gold,
      );
      mark(
        [
          [0.13, 0.02],
          [0.33, 0.02],
          [0.29, -0.07],
          [0.17, -0.07],
        ],
        C.gold,
      );
      mark(rectOutline(0, -0.27, 0.13, 0.03), C.gold);
  }
  if (far) return;
  // A little lamp at the end of the bracket.
  const [, ly, lz] = SIGN_LAMP;
  s.cyl(
    0.09,
    0.07,
    0.17,
    [0, ly - 0.06, lz],
    SIGN_LAMP_COLOR[style ?? 'sign_trade'] ?? C.lampGlass,
    {
      segments: 6,
      glow: 2.6,
      noAo: true,
    },
  );
  s.cyl(0.02, 0.12, 0.08, [0, ly + 0.06, lz], C.iron, { segments: 6, noAo: true });
}

const SIGN_FIELD: Partial<Record<PropStyle, number>> = {
  sign_weapons: 0x6b2f2a,
  sign_armour: 0x36495e,
  sign_potions: 0x3d2f52,
  sign_inn: 0x24505e,
  sign_trade: 0x2f4f46,
};
/** The alchemist's lamp is green, everybody else burns oil. */
export const SIGN_LAMP_COLOR: Partial<Record<PropStyle, number>> = { sign_potions: 0x8ff0a4 };

// --- harbour ------------------------------------------------------------------------------------

function bollard(f: Frame): void {
  const { s, h } = f;
  s.cyl(0.16, 0.2, h * 0.8, [0, h * 0.4, 0], C.woodWet, { segments: 8, open: true });
  s.cyl(0.21, 0.19, h * 0.16, [0, h * 0.86, 0], C.ironLight, { segments: 8 });
  if (f.r(1) < 0.7) {
    ring(f, 0.23, 0.045, [0, h * 0.22, 0], C.rope, [Math.PI / 2, 0, 0], 9, 4);
    ring(f, 0.215, 0.045, [0, h * 0.33, 0], C.rope, [Math.PI / 2, 0, 0], 9, 4);
  }
  // Every third post is somebody's look-out.
  if (f.r(4) < 0.36) sittingGull(s, [0, h * 0.94, 0], f.r(5) * 6.28);
}

function netRack(f: Frame): void {
  const { s, w, d, h, far } = f;
  for (const side of [-1, 1]) {
    const x = side * (w / 2 - 0.1);
    s.bar([x, 0, -d / 2], [x, h, 0], 0.055, C.woodDark);
    s.bar([x, 0, d / 2], [x, h, 0], 0.055, C.woodDark);
  }
  s.bar([-w / 2, h - 0.04, 0], [w / 2, h - 0.04, 0], 0.05, C.wood);
  // The net: a lattice of thin strands sagging between the posts (no alpha texture needed).
  const color = f.r(1) < 0.5 ? 0x4f7a72 : 0x8a6f4c;
  const net = (u: number, v: number): Point => [
    (u - 0.5) * (w - 0.5),
    h - 0.06 - v * (h * 0.78) + Math.sin(u * Math.PI * 3) * 0.09 * v,
    0.06 + v * (d * 0.42) + Math.sin(u * 7) * 0.05,
  ];
  const motion: TownMotion = {
    kind: 'wave',
    amount: (_x, y) => Math.max(0, h - y) * 0.06,
    speed: 1.3,
    phase: f.r(2) * 6,
    pivot: [0, h, 0],
    axis: [0, 0, 1],
  };
  const strands = far ? 6 : 14;
  const o = { motion, noAo: true } as const;
  for (let i = 0; i <= strands; i++) {
    const a = i / strands;
    // Diagonal both ways gives the diamond mesh.
    s.bar(net(a, 0), net(Math.min(a + 0.24, 1), Math.min(1, (1 - a) / 0.24)), 0.012, color, o, 3);
    s.bar(net(a, 0), net(Math.max(a - 0.24, 0), Math.min(1, a / 0.24)), 0.012, color, o, 3);
  }
  if (far) return;
  for (let i = 1; i < 5; i++) {
    const v = i / 5;
    s.bar(net(0, v), net(0.5, v), 0.01, color, o, 3);
    s.bar(net(0.5, v), net(1, v), 0.01, color, o, 3);
  }
  for (let i = 0; i < 8; i++) {
    const p = net((i + 0.5) / 8, 1);
    s.blob([0.07, 0.07, 0.07], p, i % 3 === 0 ? 0xc2502f : 0xd9a24f, o);
  }
}

/** The wooden harbour crane: a treadwheel drives the rope, the jib reaches over the quay (+z). */
function crane(f: Frame): void {
  const { s, w, h, far } = f;
  const heelZ = -1.2;
  const mastY = h * 0.62;
  const tip: Point = [0, h, 3.6];
  s.box(w * 0.92, 0.3, w, [0, 0.15, heelZ], C.stoneDark);
  s.box(w * 0.8, 0.14, w * 0.86, [0, 0.37, heelZ], C.wood);
  // Mast, back stays and struts.
  s.box(0.4, mastY, 0.4, [0, mastY / 2 + 0.3, heelZ + 0.5], C.woodDark);
  for (const x of [-1, 1]) {
    s.bar([x * w * 0.36, 0.4, heelZ - 1.1], [x * 0.14, mastY, heelZ + 0.4], 0.11, C.wood);
    s.bar([x * w * 0.36, 0.4, heelZ + 1.2], [x * 0.14, mastY * 0.7, heelZ + 0.6], 0.1, C.wood);
  }
  // Jib and its strut.
  s.bar([0, mastY * 0.72, heelZ + 0.6], tip, 0.17, C.woodDark);
  s.bar([0, 1.2, heelZ + 0.7], [0, mastY + 0.55, 1.35], 0.12, C.wood);
  s.bar([0, mastY + 0.3, heelZ + 0.4], [0, h * 0.95, 2.9], 0.03, C.rope, {}, 3);
  s.cyl(0.2, 0.2, 0.14, [0, h - 0.05, 3.55], C.iron, { rot: [0, 0, Math.PI / 2], segments: 8 });
  // Treadwheel beside the mast.
  const wheelR = 1.35;
  const hub: Point = [-w * 0.42, wheelR + 0.5, heelZ + 0.35];
  for (const dx of [-0.24, 0.24]) {
    ring(
      f,
      wheelR,
      0.06,
      [hub[0] + dx, hub[1], hub[2]],
      C.woodLight,
      [0, Math.PI / 2, 0],
      far ? 10 : 18,
    );
  }
  s.cyl(0.1, 0.1, 1.5, [hub[0] + 0.4, hub[1], hub[2]], C.iron, { rot: [0, 0, Math.PI / 2] });
  if (!far) {
    for (let i = 0; i < 6; i++) {
      s.box(0.06, wheelR * 2, 0.08, hub, C.wood, { rot: [(i * Math.PI) / 6, 0, 0] });
    }
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      s.box(
        0.5,
        0.03,
        0.2,
        [hub[0], hub[1] + Math.cos(a) * (wheelR - 0.05), hub[2] + Math.sin(a) * (wheelR - 0.05)],
        C.wood,
        { rot: [a, 0, 0] },
      );
    }
  }
  // Rope, hook and a net of cargo swinging below the tip.
  const motion: TownMotion = {
    kind: 'swing',
    amount: 0.07,
    speed: 0.9,
    pivot: tip,
    axis: [1, 0, 0],
  };
  const cargoY = 3.1;
  s.bar(tip, [0, cargoY + 1.0, tip[2]], 0.03, C.rope, { motion, noAo: true }, 3);
  s.box(0.09, 0.2, 0.09, [0, cargoY + 0.98, tip[2]], C.iron, { motion, noAo: true });
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      s.bar(
        [0, cargoY + 0.9, tip[2]],
        [x * 0.42, cargoY + 0.2, tip[2] + z * 0.42],
        0.018,
        C.rope,
        { motion, noAo: true },
        3,
      );
    }
  }
  s.box(0.95, 0.72, 0.95, [0, cargoY - 0.1, tip[2]], C.woodLight, { motion, noAo: true });
  for (const y of [-0.38, 0.18]) {
    s.box(1.02, 0.1, 1.02, [0, cargoY + y, tip[2]], C.woodDark, { motion, noAo: true });
  }
}

/** Half beam of a hull at t (0 stern … 1 bow): a transom stern and a sharp bow. */
const beamAt = (t: number) =>
  Math.min(1, 0.72 + t * 1.1) * (1 - Math.max(0, (t - 0.45) / 0.55) ** 2.2);
/** Sheer line: low amidships, rising to the bow. */
const sheerAt = (t: number) => 0.22 * (t - 0.35) ** 2 * (t > 0.35 ? 2.6 : 1.2);

interface HullShape {
  readonly length: number;
  readonly beam: number;
  /** Freeboard amidships above the water and draught below it (m). */
  readonly side: number;
  readonly draught: number;
  readonly paint: (v: number) => number;
  readonly stations: number;
  readonly rows: number;
}

/** Point of the hull skin: t along the keel, side −1/1, v 0 (keel) … 1 (gunwale). */
function hullPoint(hull: HullShape, t: number, side: number, v: number): Point {
  const half = (hull.beam / 2) * beamAt(t);
  const top = hull.side * (1 + sheerAt(t) * 2.4);
  const keel = -hull.draught + Math.max(0, t - 0.7) ** 2 * 5 * hull.draught;
  // Round bilge.
  const x = side * half * Math.sin((v * Math.PI) / 2) ** 0.72;
  const y = keel + (top - keel) * v ** 1.35;
  const rake = t > 0.8 ? (v - 0.4) * (t - 0.8) * hull.length * 0.35 : 0;
  return [x, y, (t - 0.5) * hull.length + rake];
}

function hullSkin(f: Frame, hull: HullShape): void {
  for (const side of [-1, 1]) {
    f.s.patch(
      hull.stations,
      hull.rows,
      (u, v) => hullPoint(hull, side > 0 ? 1 - u : u, side, v),
      (_u, v) => hull.paint(v),
      { noAo: true },
    );
  }
  // Transom.
  f.s.patch(
    2,
    hull.rows,
    (u, v) => {
      const p = hullPoint(hull, 0, 1, v);
      return [p[0] * (u * 2 - 1), p[1], p[2]];
    },
    (_u, v) => hull.paint(v),
    { noAo: true },
  );
}

function gunwale(f: Frame, hull: HullShape, thickness: number, paint: number): void {
  const n = f.far ? 4 : hull.stations;
  for (const side of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      f.s.bar(
        hullPoint(hull, i / n, side, 1),
        hullPoint(hull, (i + 1) / n, side, 1),
        thickness,
        paint,
        {
          noAo: true,
        },
      );
    }
  }
  // Across the end board too: the rim runs all the way round.
  if (!f.far)
    f.s.bar(hullPoint(hull, 0, -1, 1), hullPoint(hull, 0, 1, 1), thickness, paint, { noAo: true });
}

/** Planks closing the hull at height `y` (m above the water), from the stern to `1 − inset`. */
function hullFloor(f: Frame, hull: HullShape, y: number, rows: number, inset: number): void {
  // The v of the skin at that height.
  const across = (t: number): number => {
    let v = 0;
    while (v < 1 && hullPoint(hull, t, 1, v)[1] < y) v += 0.02;
    return Math.abs(hullPoint(hull, t, 1, v)[0]);
  };
  f.s.patch(
    1,
    rows,
    (u, v) => {
      const t = v * (1 - inset);
      const p = hullPoint(hull, t, 1, 0.5);
      return [across(t) * (u * 2 - 1), y + Math.max(0, t - 0.8) * 0.4, p[2]];
    },
    (_u, v) => (Math.floor(v * rows) % 2 ? C.wood : 0x8a6640),
    { noAo: true },
  );
}

/** How boats ride the water: up and down plus a roll about the keel. */
function boatMotion(prop: MapProp): TownMotion {
  const large = propSize(prop).depth > 9;
  return {
    kind: 'bob',
    amount: large ? 0.09 : 0.07,
    speed: (large ? 0.75 : 1.25) * (0.9 + 0.2 * townHash(prop, 6)),
    phase: townHash(prop, 7) * 6.28,
    axis: [0, 0, 1],
  };
}

function rowingBoat(f: Frame): void {
  const { s, w, d, h, far } = f;
  const color = HULLS[Math.floor(f.r(1) * HULLS.length)]!;
  const trim = f.r(2) < 0.6 ? 0xe9e1cd : 0xd9a441;
  const hull: HullShape = {
    length: d,
    beam: w,
    side: h * 0.42,
    draught: h * 0.24,
    // Near: the tar reaches just above the waterline, so the hull sits in bright water.
    paint: (v) => (v > 0.8 ? trim : v < (far ? 0.4 : 0.55) ? C.woodDark : color),
    stations: far ? 5 : 9,
    rows: far ? 3 : 5,
  };
  hullSkin(f, hull);
  gunwale(f, hull, 0.045, C.wood);
  // Bottom boards over the whole hull, above the waterline: the sea never shows inside.
  hullFloor(f, hull, 0.13, far ? 4 : 9, 0.02);
  for (const t of far ? [0.45] : [0.1, 0.4, 0.66]) {
    const p = hullPoint(hull, t, 1, 0.72);
    s.box(Math.abs(p[0]) * 1.9, 0.05, 0.26, [0, p[1], p[2]], C.woodLight, { noAo: true });
  }
  if (far) return;
  // Oars laid inside, a coil of rope and the catch.
  for (const side of [-1, 1]) {
    s.bar(
      [side * w * 0.2, h * 0.36, -d * 0.38],
      [side * w * 0.12, h * 0.46, d * 0.3],
      0.028,
      C.woodLight,
      { noAo: true },
      5,
    );
    s.box(0.14, 0.03, 0.55, [side * w * 0.21, h * 0.35, -d * 0.44], C.woodLight, { noAo: true });
  }
  ring(f, 0.17, 0.05, [0.1, 0.09, d * 0.25], C.rope, [Math.PI / 2, 0, 0], 9);
  if (f.r(3) < 0.6) {
    s.box(0.5, 0.26, 0.4, [-w * 0.12, 0.17, -d * 0.18], C.wood, { noAo: true });
    for (let i = 0; i < 4; i++) {
      s.blob([0.05, 0.035, 0.14], [-w * 0.12 - 0.15 + i * 0.1, 0.32, -d * 0.18], 0xaebcc2, {
        noAo: true,
      });
    }
  }
}

/** Where the stern lantern of a sailing boat hangs (local, above the water). */
export const STERN_LANTERN: Point = [0, 2.55, -6.15];

function sailingBoat(f: Frame): void {
  const { s, w, d, h, far } = f;
  const color = f.r(1) < 0.5 ? 0x27485c : 0x5b2f26;
  const hull: HullShape = {
    length: d,
    beam: w,
    side: 1.25,
    draught: 0.8,
    paint: (v) => (v > 0.9 ? C.gold : v > 0.8 ? 0xe9e1cd : v < 0.55 ? HULL_TAR : color),
    stations: far ? 6 : 12,
    rows: far ? 4 : 7,
  };
  hullSkin(f, hull);
  gunwale(f, hull, 0.08, C.woodDark);
  // Deck with a raised stern, hatch and rail.
  s.patch(
    1,
    far ? 4 : 10,
    (u, v) => {
      const p = hullPoint(hull, v * 0.96, 1, 0.86);
      return [p[0] * (u * 2 - 1), 0.95 + sheerAt(v) * 1.6, p[2]];
    },
    (_u, v) => (Math.round(v * 10) % 2 ? C.woodLight : 0xad8452),
    { noAo: true },
  );
  s.box(w * 0.66, 1.15, d * 0.2, [0, 1.55, -d * 0.36], C.wood, { noAo: true });
  s.box(w * 0.76, 0.1, d * 0.23, [0, 2.15, -d * 0.36], C.woodDark, { noAo: true });
  for (const x of far ? [] : [-0.7, 0.7]) {
    s.box(0.5, 0.4, 0.06, [x, 1.65, -d * 0.259], C.lampGlass, { noAo: true, glow: 2 });
  }
  s.box(1.2, 0.35, 1.3, [0, 1.15, d * 0.02], C.woodDark, { noAo: true });
  // Mast, boom, gaff.
  const mastZ = d * 0.14;
  s.cyl(0.07, 0.14, h - 0.6, [0, 0.8 + (h - 0.6) / 2, mastZ], C.wood, {
    segments: far ? 4 : 7,
    noAo: true,
  });
  const boomY = 2.75;
  const gaffY = h * 0.72;
  const aft = -d * 0.4;
  s.bar([0, boomY, mastZ], [0.55, boomY + 0.15, aft], 0.07, C.wood, { noAo: true });
  s.bar([0, gaffY, mastZ], [0.75, h * 0.93, aft * 0.42], 0.055, C.wood, { noAo: true });
  // Mainsail between boom and gaff, filled by the wind (belly towards +x), a red band.
  const main = (u: number, v: number): Point => {
    const footZ = mastZ + (aft - mastZ) * u;
    const headZ = mastZ + (aft * 0.42 - mastZ) * u;
    const y0 = boomY + 0.12 + 0.15 * u;
    const y1 = gaffY + (h * 0.93 - gaffY) * u;
    const belly = Math.sin(u * Math.PI) * Math.sin(v * Math.PI * 0.85 + 0.2) * 0.75;
    return [0.55 * u + 0.2 * u * v + belly, y0 + (y1 - y0) * v, footZ + (headZ - footZ) * v];
  };
  const band = f.r(4) < 0.5 ? 0xa8402f : 0x2f6f8f;
  s.patch(far ? 3 : 7, far ? 3 : 8, main, (_u, v) => (v > 0.45 && v < 0.62 ? band : C.canvas), {
    noAo: true,
  });
  // Jib to the bowsprit.
  const bow: Point = [0, 1.9, d * 0.62];
  s.bar([0, 1.55, d * 0.44], bow, 0.07, C.wood, { noAo: true });
  s.patch(
    far ? 1 : 4,
    far ? 2 : 6,
    (u, v) => {
      const head: Point = [0, h * 0.8, mastZ + 0.15];
      const tack: Point = [0, 2.0, bow[2] - 0.1];
      const clew: Point = [0.75, 2.3, mastZ + 0.9];
      const k = 1 - v;
      const belly = Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * 0.4;
      return [
        clew[0] * u * k + belly,
        head[1] * v + (tack[1] + (clew[1] - tack[1]) * u) * k,
        head[2] * v + (tack[2] + (clew[2] - tack[2]) * u) * k,
      ];
    },
    () => 0xf3ead4,
    { noAo: true },
  );
  s.plate(
    [
      [0, 0],
      [0, 0.42],
      [-1.2, 0.2],
    ],
    0.02,
    [0, h + 0.1, mastZ - 0.05],
    band,
    {
      noAo: true,
      rot: [0, -Math.PI / 2 + 0.4, 0],
    },
  );
  if (far) return;
  // Shrouds and stays.
  for (const side of [-1, 1]) {
    for (const t of [0.52, 0.6, 0.68]) {
      s.bar(hullPoint(hull, t, side, 1), [0, h * 0.8, mastZ], 0.018, C.rope, { noAo: true }, 3);
    }
  }
  s.bar([0, h * 0.96, mastZ], bow, 0.018, C.rope, { noAo: true }, 3);
  s.bar([0, h * 0.96, mastZ], [0, 2.2, -d * 0.46], 0.018, C.rope, { noAo: true }, 3);
  const [lx, ly, lz] = STERN_LANTERN;
  s.cyl(0.13, 0.1, 0.26, [lx, ly, lz], C.lampGlass, { segments: 6, glow: 3.4, noAo: true });
  s.cyl(0.02, 0.17, 0.12, [lx, ly + 0.19, lz], C.iron, { segments: 6, noAo: true });
  s.bar([lx, ly - 0.7, lz + 0.05], [lx, ly - 0.1, lz], 0.03, C.iron, { noAo: true });
}

/** A landslide: boulders, gravel and a snapped tree across the road. */
function rubble(f: Frame): void {
  const { s, w, d, h, far, r } = f;
  const count = far ? 12 : 19;
  for (let i = 0; i < count; i++) {
    const a = r(100 + i) * Math.PI * 2;
    const q = Math.sqrt((i + 0.5) / count);
    const k = (1 - q * 0.65) * (0.55 + 0.65 * r(200 + i)) * h * 0.52;
    s.blob(
      [k * (1 + 0.5 * r(300 + i)), k, k * (0.9 + 0.4 * r(400 + i))],
      [(Math.sin(a) * q * w) / 2.3, k * 0.45 + (1 - q) * h * 0.22, (Math.cos(a) * q * d) / 2.3],
      r(500 + i) < 0.3 ? 0x8f8a72 : r(500 + i) < 0.7 ? 0x8b857b : 0x716c63,
      { detail: far ? 0 : 1, lumpy: 0.2, rot: [r(600 + i) * 3, r(700 + i) * 3, 0] },
    );
  }
  s.bar([-w * 0.3, h * 0.2, d * 0.3], [w * 0.2, h * 0.75, -d * 0.12], 0.24, C.woodDark, {}, 6);
  if (!far) {
    s.bar([0, h * 0.5, d * 0.09], [w * 0.05, h * 1.0, d * 0.25], 0.09, C.woodDark, {}, 5);
    s.bar(
      [-w * 0.08, h * 0.42, d * 0.15],
      [-w * 0.12, h * 0.85, -d * 0.05],
      0.07,
      C.woodDark,
      {},
      5,
    );
  }
}

// --- entry --------------------------------------------------------------------------------------

type Builder = (f: Frame) => void;
type SmallModel =
  | 'fountain'
  | 'market_stall'
  | 'lamp_post'
  | 'garden_bed'
  | 'hedge'
  | 'clothes_line'
  | 'crane'
  | 'boat'
  | 'bollard'
  | 'net_rack'
  | 'hay_stack'
  | 'wagon'
  | 'bench'
  | 'clutter'
  | 'shop_sign'
  | 'rubble'
  | 'salt_pan'
  | 'shipwreck'
  | 'standing_stone';

const BUILDERS: Readonly<Record<SmallModel, Builder>> = {
  fountain,
  market_stall: marketStall,
  lamp_post: lampPost,
  garden_bed: gardenBed,
  hedge,
  clothes_line: clothesLine,
  crane,
  boat: (f) => {
    if (f.style === 'boat_sail') sailingBoat(f);
    else if (f.style === 'boat_upturned') upturnedBoat(f);
    else if (f.style === 'boat_buoys') mooringBuoys(f);
    else rowingBoat(f);
  },
  bollard,
  net_rack: netRack,
  hay_stack: hayStack,
  wagon,
  bench,
  clutter,
  shop_sign: shopSign,
  rubble,
  salt_pan: saltPan,
  shipwreck,
  standing_stone: basaltSheaf,
};

/** Left out of the far geometry: small and passable (nobody misses them from 60 m away). */
const NEAR_ONLY: ReadonlySet<string> = new Set([
  'bollard',
  'clutter',
  'bench',
  'net_rack',
  'planter',
]);
/** … except on the quay: from the walls and from the bay its piles of goods are the port at work. */
const QUAY_FAR: ReadonlySet<string> = new Set(['clutter', 'net_rack', 'planter']);
const QUAY_FROM_Z = 1388;
/** Left out on `low` as well: lines and cloth. Everything that blocks the way stays (§4.4). */
const LOW_SKIPS: ReadonlySet<string> = new Set(['bollard', 'clutter', 'bench', 'clothes_line']);
/** Goods as big as a wagon stay on every preset. */
const BULKY: ReadonlySet<PropStyle | undefined> = new Set<PropStyle>([
  'cargo',
  'ship_timber',
  'inn_table',
  'notice_board',
  'barrel_stack',
  'timber_stack',
]);
/** Small props that hang on a building: they fade with it. */
export const ON_WALLS: ReadonlySet<string> = new Set(['shop_sign']);
/** Bunting is the face of the main street: it stays on every preset. */
const skipped = (prop: MapProp, detail: SmallDetail | 'low'): boolean => {
  if (prop.style === 'pennants' || BULKY.has(prop.style)) return false;
  if (detail === 'far')
    return NEAR_ONLY.has(prop.model) && !(prop.z >= QUAY_FROM_Z && QUAY_FAR.has(prop.model));
  return detail === 'low' && LOW_SKIPS.has(prop.model);
};

/** Where a small prop stands: on the ground, boats on the water. */
export interface SmallPropGround {
  heightAt(x: number, z: number): number;
  waterLevelAt(x: number, z: number): number;
  readonly people?: readonly { readonly x: number; readonly z: number }[] | undefined;
  /** Id of the building whose wall holds the point (`wallOwner`), 0 = none. */
  readonly ownerAt?: (x: number, z: number) => number;
}

/** Base height of a small prop (boats: the water level; ground otherwise, sunk a little). */
export function smallPropBaseY(prop: MapProp, ground: SmallPropGround): number {
  if (prop.model === 'boat' && prop.style !== 'boat_upturned') {
    const level = ground.waterLevelAt(prop.x, prop.z);
    return Number.isFinite(level) ? level - 0.05 : ground.heightAt(prop.x, prop.z);
  }
  if (prop.model === 'garden_bed') return bedLevel(prop, ground);
  if (prop.model === 'salt_pan') return dykeLevel(prop, ground);
  const y = ground.heightAt(prop.x, prop.z);
  return prop.model === 'lamp_post' || prop.model === 'shop_sign' ? y : y - 0.03;
}

/** Level of the dykes round a salt pan: the pool in its middle lies deeper (M6.4). */
export function dykeLevel(prop: MapProp, ground: Pick<SmallPropGround, 'heightAt'>): number {
  const { width, depth } = propSize(prop);
  const [cos, sin] = [Math.cos(prop.rot), Math.sin(prop.rot)];
  let sum = 0;
  for (const [u, v] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const) {
    const [x, z] = [u * (width / 2 + 0.9), v * (depth / 2 + 0.9)];
    sum += ground.heightAt(prop.x + x * cos + z * sin, prop.z - x * sin + z * cos);
  }
  return sum / 4;
}

/** Floor of a garden bed: the highest ground along its edge, so no hump of the lawn swallows a board. */
function bedLevel(prop: MapProp, ground: SmallPropGround): number {
  const { width, depth } = propSize(prop);
  const [cos, sin] = [Math.cos(prop.rot), Math.sin(prop.rot)];
  let top = -Infinity;
  for (let i = -4; i <= 4; i++) {
    for (const v of [-0.5, 0, 0.5]) {
      const [x, z] = [(i / 8) * width, v * depth];
      top = Math.max(top, ground.heightAt(prop.x + x * cos + z * sin, prop.z - x * sin + z * cos));
    }
  }
  // Never lifted more than a hand's breadth above its centre (beds on a real slope).
  return Math.min(top, ground.heightAt(prop.x, prop.z) + 0.2) - 0.05;
}

/** One little stone lantern of the temple garden, 0.95 m high, standing at a world point. */
export function addGardenLantern(
  sink: PropSink,
  x: number,
  y: number,
  z: number,
  yaw: number,
  far: boolean,
): void {
  sink.place(x, y - 0.03, z, yaw, townHash({ x, z }, 0));
  const segments = far ? 4 : 6;
  if (!far) sink.cyl(0.2, 0.24, 0.14, [0, 0.07, 0], C.stoneDark, { segments });
  sink.cyl(0.09, 0.12, 0.34, [0, 0.29, 0], C.stone, { segments, open: true });
  if (!far) sink.cyl(0.21, 0.13, 0.08, [0, 0.49, 0], C.stone, { segments });
  sink.cyl(0.13, 0.13, 0.2, [0, 0.62, 0], C.lampGlass, {
    segments: 4,
    open: true,
    glow: 3,
    noAo: true,
  });
  sink.cyl(0.05, 0.28, 0.17, [0, 0.8, 0], C.stoneDark, { segments, noAo: true });
  if (!far) sink.blob([0.06, 0.08, 0.06], [0, 0.93, 0], C.stone, { noAo: true });
}

/**
 * Writes one prop into the sink. `low` = the far version of everything that matters on the `low`
 * preset (also the small blocking props the far version of the better presets leaves out).
 * Unknown models draw nothing. Returns whether it drew.
 */
export function addSmallProp(
  sink: PropSink,
  prop: MapProp,
  detail: SmallDetail | 'low',
  ground: SmallPropGround,
): boolean {
  const build = (BUILDERS as Partial<Record<string, Builder>>)[prop.model];
  if (!build) return false;
  if (skipped(prop, detail)) return false;
  const size = propSize(prop);
  const base = smallPropBaseY(prop, ground);
  const [cos, sin] = [Math.cos(prop.rot), Math.sin(prop.rot)];
  sink.place(
    prop.x,
    base,
    prop.z,
    prop.rot,
    townHash(prop, 0),
    prop.model === 'boat' && prop.style !== 'boat_upturned' ? boatMotion(prop) : undefined,
    ON_WALLS.has(prop.model) ? (ground.ownerAt?.(prop.x, prop.z) ?? 0) : 0,
  );
  build({
    s: sink,
    w: size.width,
    d: size.depth,
    h: size.height,
    far: detail !== 'near',
    r: (salt) => townHash(prop, salt),
    style: prop.style,
    prop,
    attended: stallAttended(prop, ground.people),
    floor: (x, z) => ground.heightAt(prop.x + x * cos + z * sin, prop.z - x * sin + z * cos) - base,
  });
  return true;
}
