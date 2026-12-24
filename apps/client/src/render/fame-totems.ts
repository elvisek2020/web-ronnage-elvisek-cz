/**
 * The totems of the hall of fame (docs/modules/client-fame.md): a carved post on a stone foot, three tiers with
 * the laurel wreaths of the first three places in the colours of the window (gold, pale, green) on all four sides,
 * a linden leaf on top and candles at its feet. All of it is procedural (`town/prop-sink.ts`): no file, nothing pops in.
 *
 * It is no town prop: the sectors of the town end at the border of the coast (`world-scene.ts townBoxOf`), the
 * totems stand all over the zone. Every totem is one mesh, close up the carved one, from afar and on `low` the
 * plain one; its name and the way to it are `totem-plates.ts` and `fame/totem-visit.ts`.
 */
import type { MapProp } from '@ronnage/content-schema';
import {
  BoxGeometry,
  CircleGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  TorusGeometry,
  type BufferGeometry,
  type Vector3,
} from 'three';
import { registerNightLight, type AtmosphereUniforms } from './atmosphere';
import { propSize } from './props';
import type { RenderQuality } from './render-quality';
import { plateGeometry, PropSink, type Point } from './town/prop-sink';
import { smallPropMaterial } from './town/town-life';
import { townHash } from './town/town-models';
import type { TownPart } from './town/types';
import { lightPoolMesh } from './world/light-pools';

const WOOD = 0x8a5f3a;
const WOOD_DARK = 0x553a25;
const WOOD_LIGHT = 0xa97a4b;
const STONE = 0xa39c8e;
const STONE_DARK = 0x7f796d;
/** Ground of a wreath: dark enough for the place in it, no hole. */
const GROUND = 0x5c3d27;
const GOLD = 0xe9b93f;
const WAX = 0xe6d3a6;
const FLAME = 0xff8a24;
/** The wreaths of the window (`ui/ledger/drawings.ts`): first, second, third place. */
const WREATHS = [0xeebf45, 0xe2dfcf, 0x86ad48] as const;

/** From the ground up: middle of a tier (m), radius of its wreath, place on it, light of the candles on its wood at night. */
const TIERS = [
  { y: 0.95, radius: 0.27, place: 3, warm: 0.5 },
  { y: 1.68, radius: 0.27, place: 2, warm: 0.36 },
  { y: 2.45, radius: 0.31, place: 1, warm: 0.26 },
] as const;
type Tier = (typeof TIERS)[number];
/** Front, right, back, left: a player comes to the square from any side. */
const SIDES = [0, 1, 2, 3].map((quarter) => (quarter * Math.PI) / 2);
/** Half width across the flat faces of the post, and where a wreath hangs on it (m). */
const FACE_M = 0.27;
const HANG_M = FACE_M + 0.03;
/** Leaves on each side of a wreath. */
const LEAVES = 7;
/** Beyond this distance (m) the carving is not worth its triangles. */
const NEAR_M = 55;
const HYSTERESIS_M = 5;
/** Share of `landmarkViewM` up to which a totem is drawn, like every other prop (`world/prop-layer.ts`). */
const VIEW_SHARE = 0.75;
/** The leaves catch the light of the candles at night, no more: they stay gold, pale and green. */
const LEAF_GLOW = 0.3;
const LIGHT = 0xffb45e;
/** Point light of a totem at full night (a lamp post has 9), its height and distance before the post (m). */
const LIGHT_INTENSITY = 1;
const LIGHT_UP_M = 0.7;
const LIGHT_FRONT_M = 0.95;

/** Right half of a linden leaf, tip up, one unit high, its foot at 0. */
const LEAF_HALF: readonly (readonly [number, number])[] = [
  [0, 1],
  [0.12, 0.82],
  [0.33, 0.66],
  [0.47, 0.46],
  [0.52, 0.24],
  [0.44, 0.08],
  [0.28, 0],
  [0.12, 0.02],
  [0, 0.1],
];
const leafOutline = (size: number): [number, number][] => [
  ...LEAF_HALF.map(([x, y]): [number, number] => [x * size, y * size]),
  ...LEAF_HALF.slice(1, -1)
    .reverse()
    .map(([x, y]): [number, number] => [-x * size, y * size]),
];

/** The dark ground of a wreath and the place on it in strokes. */
function place(s: PropSink, tier: Tier, yaw: number, radius: number, look: 'near' | 'far'): void {
  const paint = WREATHS[tier.place - 1] as number;
  const ground =
    look === 'near'
      ? new CylinderGeometry(radius, radius, 0.04, 14).rotateX(Math.PI / 2).translate(0, 0, -0.02)
      : new CircleGeometry(radius, 8);
  s.add(ground.translate(0, tier.y, HANG_M).rotateY(yaw), GROUND, { glow: tier.warm * 0.5 });
  for (let i = 0; i < tier.place; i++) {
    s.add(
      new BoxGeometry(0.038, tier.radius * 0.72, 0.03)
        .translate((i - (tier.place - 1) / 2) * 0.085, tier.y, HANG_M + 0.012)
        .rotateY(yaw),
      paint,
      { glow: LEAF_GLOW, noAo: true },
    );
  }
}

/** A laurel wreath, open at the top, with the place in it, on the side of the post turned by `yaw`. */
function wreath(s: PropSink, tier: Tier, yaw: number): void {
  const paint = WREATHS[tier.place - 1] as number;
  place(s, tier, yaw, tier.radius * 0.8, 'near');
  const long = tier.radius * 0.62;
  for (const half of [-1, 1]) {
    for (let i = 0; i < LEAVES; i++) {
      // From the knot at the bottom up to the gap, by turns on the inner and the outer side of the stem.
      const angle = ((i + 0.35) / LEAVES) * 2.72;
      const out = i % 2 === 0 ? 1 : -1;
      const r = tier.radius + out * 0.026;
      const x = half * Math.sin(angle) * r;
      const y = tier.y - Math.cos(angle) * r;
      // Along the ring and a little to its side.
      const turn = half * (angle - Math.PI / 2 - out * 0.42);
      const leaf = plateGeometry(
        [
          [0, long / 2],
          [long * 0.24, long * 0.06],
          [long * 0.12, -long * 0.36],
          [0, -long / 2],
          [-long * 0.12, -long * 0.36],
          [-long * 0.24, long * 0.06],
        ],
        0.035,
      );
      s.add(
        leaf
          .rotateZ(turn)
          .translate(x, y, HANG_M + 0.012 + (out > 0 ? 0.014 : 0))
          .rotateY(yaw),
        paint,
        { glow: LEAF_GLOW, noAo: true },
      );
    }
  }
  const knot: Point = [
    Math.sin(yaw) * (HANG_M + 0.02),
    tier.y - tier.radius,
    Math.cos(yaw) * (HANG_M + 0.02),
  ];
  s.blob([0.045, 0.035, 0.045], knot, GOLD, { noAo: true });
}

/** The look for close up: every tier carved. */
function carved(s: PropSink): void {
  const flat: Point = [0, Math.PI / 8, 0];
  s.cyl(0.56, 0.62, 0.16, [0, 0.08, 0], STONE_DARK, { segments: 10 });
  s.cyl(0.45, 0.5, 0.14, [0, 0.23, 0], STONE, { segments: 10 });
  const across = FACE_M / Math.cos(Math.PI / 8);
  const post = (r0: number, r1: number, y0: number, y1: number, paint: number, glow = 0) =>
    s.cyl(r1, r0, y1 - y0, [0, (y0 + y1) / 2, 0], paint, { segments: 8, rot: flat, glow });
  post(across * 1.12, across * 1.12, 0.28, 0.5, WOOD_DARK, 0.7);
  for (const { y, warm } of TIERS) {
    post(across, across, y - 0.33, y + 0.33, WOOD, warm);
    // The edges of the drum are cut back.
    post(across * 1.1, across * 1.04, y - 0.4, y - 0.31, WOOD_LIGHT, warm);
    post(across * 1.04, across * 1.1, y + 0.31, y + 0.4, WOOD_LIGHT, warm);
    // A cut along every edge.
    for (let i = 0; i < 8; i++) {
      const a = ((i + 0.5) / 8) * Math.PI * 2;
      const [x, z] = [Math.sin(a) * across, Math.cos(a) * across];
      s.bar([x, y - 0.3, z], [x, y + 0.3, z], 0.022, WOOD_DARK, { noAo: true }, 3);
    }
  }
  post(across * 0.86, across * 0.86, 0.48, 2.95, WOOD_DARK);
  // Teeth between the tiers.
  for (const y of [1.315, 2.065]) {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      s.cyl(0, 0.05, 0.09, [Math.sin(a) * 0.29, y, Math.cos(a) * 0.29], i % 2 ? GOLD : WOOD_LIGHT, {
        segments: 4,
        noAo: true,
      });
    }
  }
  for (const tier of TIERS) for (const yaw of SIDES) wreath(s, tier, yaw);
  // The roof over the first place.
  post(across * 1.1, across * 1.5, 2.85, 2.93, WOOD_DARK);
  s.cyl(0.1, 0.45, 0.24, [0, 3.05, 0], WOOD, { segments: 8, rot: flat, noAo: true });
  s.cyl(0.06, 0.1, 0.1, [0, 3.2, 0], GOLD, { segments: 8, noAo: true });
  leafOnTop(s);
  for (const [a, b] of [
    [
      [0, 3.27, 0.021],
      [0, 3.68, 0.021],
    ],
    [
      [0, 3.36, 0.021],
      [0.17, 3.45, 0.021],
    ],
    [
      [0, 3.36, 0.021],
      [-0.17, 3.45, 0.021],
    ],
    [
      [0, 3.5, 0.021],
      [0.11, 3.58, 0.021],
    ],
    [
      [0, 3.5, 0.021],
      [-0.11, 3.58, 0.021],
    ],
  ] as const) {
    // The veins on both faces of both leaves.
    for (const yaw of SIDES) {
      const turned = ([x, y, z]: Point): Point => [
        x * Math.cos(yaw) + z * Math.sin(yaw),
        y,
        z * Math.cos(yaw) - x * Math.sin(yaw),
      ];
      s.bar(turned(a), turned(b), 0.012, 0xfbe6a2, { glow: LEAF_GLOW, noAo: true }, 3);
    }
  }
  // Candles for the names.
  for (const side of [-1, 1]) {
    s.cyl(0.07, 0.08, 0.03, [side * 0.32, 0.31, 0.24], 0x4d4238, { segments: 8, noAo: true });
    s.cyl(0.04, 0.045, 0.1, [side * 0.32, 0.37, 0.24], WAX, {
      segments: 7,
      glow: 0.08,
      noAo: true,
    });
    s.blob([0.03, 0.065, 0.03], [side * 0.32, 0.48, 0.24], FLAME, { glow: 0.8, noAo: true });
  }
}

/** Two leaves crossed: a leaf from every side, never a stick. */
function leafOnTop(s: PropSink): void {
  for (const yaw of [0, Math.PI / 2])
    s.plate(leafOutline(0.52), 0.035, [0, 3.2, 0], GOLD, {
      rot: [0, yaw, 0],
      glow: 0.3,
      noAo: true,
    });
}

/** From afar and on `low`: the same outline and colours, the wreaths plain rings on their dark ground. */
function plain(s: PropSink): void {
  s.cyl(0.5, 0.62, 0.3, [0, 0.15, 0], STONE, { segments: 6 });
  s.cyl(0.28, 0.3, 2.6, [0, 1.58, 0], WOOD, { segments: 8, rot: [0, Math.PI / 8, 0], glow: 0.36 });
  for (const tier of TIERS) {
    for (const yaw of SIDES) {
      place(s, tier, yaw, tier.radius, 'far');
      const ring = new TorusGeometry(tier.radius - 0.01, 0.05, 3, 10);
      s.add(ring.translate(0, tier.y, HANG_M).rotateY(yaw), WREATHS[tier.place - 1] as number, {
        glow: LEAF_GLOW,
        noAo: true,
      });
    }
  }
  s.cyl(0.08, 0.45, 0.4, [0, 3.07, 0], WOOD_DARK, { segments: 6, noAo: true });
  leafOnTop(s);
}

/** One totem in the world (its place is baked in: the shader of the small props wants world positions). */
export function totemGeometry(
  prop: MapProp,
  groundY: number,
  look: 'near' | 'far',
): BufferGeometry {
  const sink = new PropSink();
  sink.place(prop.x, groundY - 0.03, prop.z, prop.rot, townHash(prop, 0));
  if (look === 'near') carved(sink);
  else plain(sink);
  const geometry = sink.build();
  if (!geometry) throw new Error('totem without geometry');
  geometry.computeBoundingSphere();
  return geometry;
}

export interface FameTotemsContext {
  readonly heightAt: (x: number, z: number) => number;
  readonly uniforms: Pick<AtmosphereUniforms, 'uTime' | 'uWind' | 'uNightLights'>;
}

interface Post {
  readonly prop: MapProp;
  readonly near: Mesh;
  readonly far: Mesh;
  carved: boolean;
}

export function createFameTotems(
  props: readonly MapProp[],
  { heightAt, uniforms }: FameTotemsContext,
): TownPart {
  const group = new Group();
  group.name = 'fame-totems';
  const mine = props.filter(({ model }) => model === 'fame_totem');
  const material = smallPropMaterial(uniforms);
  const posts = mine.map((prop): Post => {
    const mesh = (look: 'near' | 'far') => {
      const made = new Mesh(totemGeometry(prop, heightAt(prop.x, prop.z), look), material);
      made.name = `fame-totem:${look}`;
      made.visible = false;
      group.add(made);
      return made;
    };
    return { prop, near: mesh('near'), far: mesh('far'), carved: false };
  });
  /** The light falls on the front, from the candles up. */
  const lamps = mine.map((prop) => {
    const x = prop.x + Math.sin(prop.rot) * LIGHT_FRONT_M;
    const z = prop.z + Math.cos(prop.rot) * LIGHT_FRONT_M;
    return { x, y: heightAt(x, z), z };
  });
  const pools = lightPoolMesh(
    lamps.map((lamp) => ({ ...lamp, radius: 3.2, strength: 0.7 })),
    'fame-totems:pools',
  );
  if (pools) group.add(pools);

  let viewM = 0;
  let plainOnly = true;
  let unlit: (() => void)[] = [];
  const light = (on: boolean) => {
    if (on === unlit.length > 0) return;
    for (const remove of unlit) remove();
    unlit = on
      ? lamps.map(({ x, y, z }) => registerNightLight(x, y + LIGHT_UP_M, z, LIGHT, LIGHT_INTENSITY))
      : [];
  };

  return {
    group,
    setQuality(quality: RenderQuality) {
      viewM = quality.landmarkViewM * VIEW_SHARE;
      plainOnly = !quality.propModels;
      light(!plainOnly && mine.length > 0);
      if (pools) pools.visible = !plainOnly;
      for (const { near, far } of posts) {
        for (const mesh of [near, far]) {
          mesh.castShadow = quality.shadows;
          mesh.receiveShadow = quality.shadows;
        }
      }
    },
    updateView(camera: Vector3) {
      for (const post of posts) {
        const metres = Math.hypot(camera.x - post.prop.x, camera.z - post.prop.z);
        const near = !plainOnly && metres < NEAR_M + (post.carved ? HYSTERESIS_M : 0);
        post.carved = near;
        post.near.visible = near;
        post.far.visible = !near && metres < viewM;
      }
    },
    pendingWork: () => 0,
    dispose() {
      light(false);
      for (const { near, far } of posts) {
        near.geometry.dispose();
        far.geometry.dispose();
      }
      pools?.geometry.dispose();
      material.dispose();
      group.removeFromParent();
    },
  };
}

/** Height of the top above the ground (m): the name stands over it. */
export const TOTEM_TOP_M = propSize({ model: 'fame_totem', x: 0, z: 0, rot: 0, scale: 1 }).height;
