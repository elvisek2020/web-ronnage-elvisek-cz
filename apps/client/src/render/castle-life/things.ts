/**
 * H1 (docs/modules/client-castle-life.md „Co se mění“): the still things of the castle that belong to one character: the lantern under the gate, the laid table, the
 * banners, the bell of the outer gate, the orders, nine embrasures and what the suits stand on. All in one geometry and one draw call; every thing has a number, and the
 * shader leaves out the ones that are not there. Whatever hangs on a wall has only a front: from behind, where the wall gives way, it is not seen.
 */
import {
  BoxGeometry,
  ConeGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  MeshLambertMaterial,
  OctahedronGeometry,
  PlaneGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  type BufferAttribute,
  type BufferGeometry,
} from 'three';
import { CASTLE } from '@ronnage/shared';
import { RUNE_SIGNS } from '../quest-models';
import { castleHook, HALL_TABLE } from '../town/castle-hooks';
import { HEARTH_LIGHT, lathe, Pieces, rod, type Three } from './pieces';
import type { Sight } from './sights';

const IRON = '#3a3733';
const BRASS = '#b9934a';
const FLAME = '#ffc46a';
const SILVER = '#d3d9de';
const PEWTER = '#9aa1a6';
const CLAY = '#a4633f';
const LINEN = '#e3d6b6';
const WOOD = '#6d4a2c';
const GOLD = '#e6c46f';
const RUNE = '#5ff0dc';

/** How many embrasures there may be; the shader has a place for each. */
const SIGHTS = 9;
const CHAPTERS = 9;
/** The numbers of the things in the geometry. */
export const THING = {
  lantern: 0,
  /** Nine plates and one spoon, before the others are found. */
  bare_table: 1,
  laid_table: 2,
  banner_hearth: 3,
  bell: 4,
  orders: 5,
  /** Under the suits in the court. */
  plinths: 6,
  chapter: 7,
  sight: 7 + CHAPTERS,
} as const;
const THINGS = THING.sight + SIGHTS;

/** Where the sheet with the orders hangs: at the eastern pier of the gate, on the side of the bridge. */
export const ORDERS = {
  ...{ x: CASTLE.x + 3.75, y: CASTLE.court + 1.65, z: CASTLE.z + CASTLE.halfZ + 2.6 },
} as const;
/** Middle of the glass of the lantern under its hook (m). */
export const LANTERN_GLASS_M = 0.78;
/** The hall and everything in it gets the light of the hearth. */
const IN_ROOM: ReadonlySet<number> = new Set([
  THING.bare_table,
  THING.laid_table,
  THING.banner_hearth,
  ...Array.from({ length: CHAPTERS }, (_, i) => THING.chapter + i),
]);

/** A tin roof, four panes in a cage, a flame that is seen from far down the road. */
function lantern(p: Pieces): void {
  p.add(rod(0.016, 0.016, 0.34, 5), IRON, { at: [0, -0.17, 0] });
  p.add(new TorusGeometry(0.07, 0.014, 4, 10), IRON, { at: [0, -0.36, 0] });
  p.add(new ConeGeometry(0.36, 0.26, 6), IRON, { at: [0, -0.5, 0] });
  p.add(rod(0.3, 0.3, 0.03, 6), BRASS, { at: [0, -0.62, 0] });
  p.add(rod(0.23, 0.19, 0.4, 6), FLAME, { at: [0, -LANTERN_GLASS_M - 0.05, 0], glow: 1.5 });
  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * Math.PI * 2;
    p.add(rod(0.012, 0.012, 0.42, 4), IRON, {
      at: [0.235 * Math.sin(a), -LANTERN_GLASS_M - 0.05, 0.235 * Math.cos(a)],
    });
  }
  p.add(rod(0.24, 0.16, 0.08, 6), IRON, { at: [0, -1.07, 0] });
}

function spoon(p: Pieces): void {
  p.add(new SphereGeometry(0.028, 8, 4), SILVER, {
    at: [0, 0.006, 0.075],
    scale: [0.8, 0.25, 1.3],
  });
  p.add(new BoxGeometry(0.012, 0.006, 0.13), SILVER, { at: [0, 0.006, -0.015] });
}

/** One place: `at` on the table, the guest sits towards −z of its frame. */
function place(p: Pieces, at: Three, yaw: number, withSpoon: boolean): void {
  p.within({ at, turn: [0, yaw, 0] }, () => {
    p.add(rod(0.155, 0.11, 0.03, 14), PEWTER, { at: [0, 0.015, 0] });
    p.add(rod(0.115, 0.115, 0.006, 14), '#b9bfc2', { at: [0, 0.031, 0] });
    p.add(rod(0.05, 0.042, 0.13, 8), CLAY, { at: [-0.22, 0.065, 0.15] });
    if (withSpoon) p.within({ at: [0.22, 0, 0.02] }, () => spoon(p));
  });
}

/** Where the nine sit, on the table: eight along its sides, the ninth at the head beside the hearth. */
function places(): { at: Three; yaw: number }[] {
  const { x, z, halfX, halfZ, high } = HALL_TABLE;
  const y = CASTLE.room + high;
  const sides = Array.from({ length: 8 }, (_, i) => {
    const seat = castleHook(`chair_${i + 1}`);
    const west = seat.x < CASTLE.x + x;
    return {
      at: [x + (west ? -1 : 1) * (halfX - 0.24), y, seat.z - CASTLE.z] as const,
      yaw: west ? Math.PI / 2 : -Math.PI / 2,
    };
  });
  return [...sides, { at: [x, y, z - halfZ + 0.3], yaw: 0 }];
}

function laidTable(p: Pieces): void {
  const { x, z, halfZ, high } = HALL_TABLE;
  const y = CASTLE.room + high;
  // A runner along the middle, its end hangs down at the foot of the table.
  p.add(new BoxGeometry(0.46, 0.008, halfZ * 2 + 0.04), LINEN, { at: [x, y + 0.004, z] });
  p.add(new BoxGeometry(0.46, 0.26, 0.012), LINEN, { at: [x, y - 0.12, z + halfZ + 0.02] });
  p.add(new BoxGeometry(0.46, 0.03, 0.014), GOLD, { at: [x, y - 0.22, z + halfZ + 0.024] });
  for (const { at, yaw } of places()) place(p, at, yaw, true);
  // The pot in the middle: it comes back empty and is filled again.
  p.within({ at: [x, y, z] }, () => {
    p.add(
      lathe(
        [
          [0.001, 0.02],
          [0.17, 0.03],
          [0.23, 0.13],
          [0.21, 0.25],
          [0.225, 0.27],
        ],
        14,
      ),
      IRON,
    );
    p.add(rod(0.2, 0.2, 0.01, 12), '#b5713a', { at: [0, 0.24, 0] });
    for (const side of [-1, 1])
      p.add(new TorusGeometry(0.045, 0.012, 4, 8), IRON, {
        at: [0, 0.2, side * 0.25],
        turn: [0, Math.PI / 2, 0],
      });
    p.add(rod(0.012, 0.012, 0.36, 5), WOOD, { at: [0.12, 0.36, 0.02], turn: [0, 0, -0.5] });
  });
  // Bread on a board.
  p.within({ at: [x, y, z + 2.05] }, () => {
    p.add(new BoxGeometry(0.34, 0.025, 0.24), WOOD, { at: [0, 0.02, 0] });
    p.add(new SphereGeometry(0.12, 9, 5), '#b5803f', {
      at: [0, 0.08, 0],
      scale: [1.15, 0.65, 0.85],
    });
  });
}

/** Cloth from a pole at y = 0 down, folds that grow to the lower edge, two points there. Only a front, towards +z. */
function cloth(wide: number, long: number, seed: number): BufferGeometry {
  const geometry = new PlaneGeometry(wide, long, 8, 10).translate(0, -long / 2, 0.06);
  const at = geometry.getAttribute('position') as BufferAttribute;
  for (let i = 0; i < at.count; i += 1) {
    const [x, y] = [at.getX(i), at.getY(i)];
    const down = -y / long;
    at.setZ(i, at.getZ(i) + (0.5 + 0.5 * Math.sin((x / wide) * 13 + seed * 2.1)) * 0.075 * down);
    // Forked: deepest in the middle.
    if (down > 0.99) at.setY(i, y + (1 - Math.abs(x / wide) * 2) * long * 0.13);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** A sign of strokes, `size` = half of its height (m), flat before the cloth. */
function sign(
  p: Pieces,
  number: number,
  size: number,
  stroke: number,
  at: Three,
  look: { color: string; glow: number },
): void {
  for (const [ax, ay, bx, by] of RUNE_SIGNS[number % RUNE_SIGNS.length] ?? []) {
    const long = Math.hypot(bx - ax, by - ay) * size;
    p.add(new BoxGeometry(stroke, long + stroke, 0.012), look.color, {
      at: [at[0] + ((ax + bx) / 2) * size, at[1] + ((ay + by) / 2) * size, at[2]],
      turn: [0, 0, Math.atan2(ax - bx, by - ay)],
      glow: look.glow,
    });
  }
}

/** The banner of the first watch as it lay at Pobořená brána, washed and hung up: wine red, the sign in gold, a frayed corner. */
function hearthBanner(p: Pieces): void {
  p.add(rod(0.04, 0.04, 2.5, 7), WOOD, { at: [0, 0, 0.05], turn: [0, 0, Math.PI / 2] });
  for (const side of [-1, 1])
    p.add(new ConeGeometry(0.075, 0.2, 5), BRASS, {
      at: [side * 1.33, 0, 0.05],
      turn: [0, 0, (-side * Math.PI) / 2],
    });
  p.add(cloth(2.1, 2.75, 1), '#8c2f2a');
  for (const x of [-0.98, 0.98])
    p.add(new BoxGeometry(0.06, 2.4, 0.01), GOLD, { at: [x, -1.22, 0.135], glow: 0.05 });
  sign(p, 6, 0.56, 0.1, [0, -1.12, 0.15], { color: GOLD, glow: 0.2 });
  // Nine lights along the pole.
  for (let i = 0; i < 9; i += 1)
    p.add(new OctahedronGeometry(0.045, 0), '#f2dc9c', {
      at: [(i - 4) * 0.2, -0.22, 0.13],
      scale: [0.7, 1.5, 0.4],
      glow: 0.3,
    });
}

/** One for each chapter: the colours of the land it was lived in, with one of the nine signs. */
const CHAPTER_LOOKS: readonly { readonly cloth: string; readonly sign: string }[] = [
  { cloth: '#4f7a3a', sign: '#f0e2a8' }, // Runy nad věží: the valley
  { cloth: '#b0862f', sign: '#4a2f1a' }, // Devět kamenů: fields of the clearings
  { cloth: '#2f6f86', sign: '#dff1f0' }, // Hlas nad vodou: the lake
  { cloth: '#27482f', sign: '#c9d99a' }, // Strážce, který odešel: the dark wood
  { cloth: '#6c6f7a', sign: '#5ff0dc' }, // Kruh a oblouk: rocks and barrows
  { cloth: '#8a3a22', sign: '#ffcf7a' }, // Devátý hlas: the ash and the fire
  { cloth: '#2c2830', sign: '#ff9a4a' }, // Kdo přikládal: soot with one ember
  { cloth: '#2c3566', sign: '#e6e2ff' }, // Až se setmí: the evening
  { cloth: '#23777a', sign: '#f3efe6' }, // Kam chodí moře: the shoals
];

function chapterBanner(p: Pieces, index: number): void {
  const look = CHAPTER_LOOKS[index]!;
  p.add(cloth(1.12, 2.6, index), look.cloth);
  p.add(new BoxGeometry(1.0, 0.05, 0.01), look.sign, { at: [0, -0.2, 0.1] });
  sign(p, index, 0.32, 0.065, [0, -1.15, 0.145], { color: look.sign, glow: 0.14 });
}

function bell(p: Pieces): void {
  p.add(rod(0.02, 0.02, 0.22, 5), IRON, { at: [0, -0.1, 0] });
  p.add(new BoxGeometry(0.3, 0.07, 0.07), WOOD, { at: [0, -0.02, 0] });
  const profile = [
    [0.05, -0.18],
    [0.11, -0.2],
    [0.135, -0.3],
    [0.155, -0.44],
    [0.225, -0.58],
    [0.235, -0.62],
    [0.2, -0.62],
    [0.13, -0.42],
    [0.001, -0.26],
  ] as const;
  p.add(lathe([...profile].reverse(), 14), '#b08a45');
  p.add(rod(0.012, 0.012, 0.36, 5), IRON, { at: [0, -0.46, 0] });
  p.add(new IcosahedronGeometry(0.045, 1), IRON, { at: [0, -0.64, 0] });
  // The rope one pulls.
  p.add(rod(0.012, 0.012, 0.75, 5), '#cdb98d', { at: [0, -1.02, 0] });
  p.add(rod(0.03, 0.02, 0.1, 6), '#8c2f2a', { at: [0, -1.42, 0] });
}

/** Written by a hand of sixteen, sealed by one that wanted its peace. */
function orders(p: Pieces): void {
  p.add(new BoxGeometry(1.02, 1.24, 0.05), WOOD, { grain: 0.06 });
  p.add(new BoxGeometry(0.86, 1.06, 0.02), '#efe0b8', { at: [0, 0, 0.03], glow: 0.05 });
  p.add(new BoxGeometry(0.6, 0.075, 0.01), '#4a382a', { at: [0, 0.4, 0.045] });
  for (let i = 0; i < 7; i += 1)
    p.add(new BoxGeometry(0.62 - (i % 3) * 0.09, 0.026, 0.01), '#6b5745', {
      at: [-0.03 * (i % 3), 0.25 - i * 0.082, 0.045],
    });
  p.add(rod(0.065, 0.065, 0.03, 9), '#8c2f2a', {
    at: [0.25, -0.41, 0.045],
    turn: [Math.PI / 2, 0, 0],
  });
  for (const [x, y] of [
    [-0.38, 0.48],
    [0.38, 0.48],
  ] as const)
    p.add(new IcosahedronGeometry(0.022, 0), IRON, { at: [x, y, 0.05] });
}

/** A low block, its top is where the hook of the suit is; the halberd stands on it, too. */
function plinth(p: Pieces): void {
  p.add(new BoxGeometry(1.02, 0.3, 0.86), '#a39b8b', { at: [-0.1, -0.2, 0.06], grain: 0.04 });
  p.add(new BoxGeometry(1.1, 0.05, 0.94), '#b8b09f', { at: [-0.1, -0.025, 0.06] });
}

/** A narrow opening in a frame of pale stone, under it a slab with the sign of the stone it looks at. */
function embrasure(p: Pieces, { sign: number }: Pick<Sight, 'sign'>): void {
  const pale = '#c7bfae';
  p.add(new BoxGeometry(0.74, 0.1, 0.12), pale, { at: [0, 1.36, 0] });
  for (const side of [-1, 1])
    p.add(new BoxGeometry(0.2, 0.7, 0.12), pale, { at: [side * 0.27, 0.98, 0] });
  p.add(new BoxGeometry(0.34, 0.68, 0.02), '#15130f', { at: [0, 0.98, 0.012] });
  p.add(new BoxGeometry(0.86, 0.07, 0.17), pale, { at: [0, 0.6, 0.02] });
  p.add(new BoxGeometry(0.7, 0.44, 0.08), '#a29a8a', { at: [0, 0.33, 0] });
  sign(p, number, 0.14, 0.032, [0, 0.33, 0.045], { color: RUNE, glow: 0.7 });
}

export interface ThingsOptions {
  readonly sights: readonly Sight[];
}

export function thingsGeometry({ sights }: ThingsOptions): BufferGeometry {
  const p = new Pieces();
  const numbers: number[] = [];
  const thing = (number: number, write: () => void): void => {
    write();
    while (numbers.length < p.count) numbers.push(number);
  };
  /** At a hook of the masonry, in metres round the middle of the court. */
  const hung = (id: string, write: (p: Pieces) => void) => () => {
    const { x, y, z, yaw } = castleHook(id);
    p.within({ at: [x - CASTLE.x, y - CASTLE.court, z - CASTLE.z], turn: [0, yaw, 0] }, () =>
      write(p),
    );
  };
  thing(THING.lantern, hung('gate_lantern', lantern));
  thing(THING.bare_table, () =>
    places().forEach(({ at, yaw }, i, all) => place(p, at, yaw, i === all.length - 1)),
  );
  thing(THING.laid_table, () => laidTable(p));
  thing(THING.banner_hearth, hung('banner_hearth', hearthBanner));
  thing(THING.bell, hung('bell', bell));
  thing(THING.orders, () =>
    p.within(
      { at: [ORDERS.x - CASTLE.x, ORDERS.y - CASTLE.court, ORDERS.z - CASTLE.z + 0.03] },
      () => orders(p),
    ),
  );
  thing(THING.plinths, () => {
    for (let i = 1; i <= 8; i += 1) hung(`armour_court_${i}`, plinth)();
  });
  for (let i = 0; i < CHAPTERS; i += 1)
    thing(
      THING.chapter + i,
      hung(`banner_${i + 1}`, (own) => chapterBanner(own, i)),
    );
  sights.slice(0, SIGHTS).forEach((sight, i) =>
    thing(THING.sight + i, () =>
      p.within(
        {
          at: [sight.at.x - CASTLE.x, CASTLE.walk, sight.at.z - CASTLE.z],
          turn: [0, sight.yaw, 0],
        },
        () => embrasure(p, sight),
      ),
    ),
  );
  const geometry = p.build();
  geometry.deleteAttribute('questMove');
  geometry.setAttribute('aThing', new Float32BufferAttribute(numbers, 1));
  return geometry;
}

export interface ThingsUniforms {
  /** 1 = the thing with this number is there. */
  readonly uThere: { value: number[] };
  /** How bright lamps and runes are: 0 = day, 1 = night. */
  readonly uNight: { value: number };
  /** How far the bell swings now (radians). */
  readonly uSwing: { value: number };
}

export function thingsMaterial(): { material: MeshLambertMaterial; uniforms: ThingsUniforms } {
  const uniforms: ThingsUniforms = {
    uThere: { value: Array.from({ length: THINGS }, () => 0) },
    uNight: { value: 0 },
    uSwing: { value: 0 },
  };
  const { x, y, z } = castleHook('bell');
  const pivot = new Vector3(x - CASTLE.x, y - CASTLE.court, z - CASTLE.z);
  const material = new MeshLambertMaterial({
    name: 'castle-life:things',
    vertexColors: true,
    flatShading: true,
  });
  const inRoom = [...IN_ROOM].map((number) => `aThing == ${number.toFixed(1)}`).join(' || ');
  material.customProgramCacheKey = () => 'castle-things';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, { uPivot: { value: pivot } });
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          'attribute float questGlow;',
          'attribute float aThing;',
          `uniform float uThere[ ${THINGS} ];`,
          'uniform float uSwing;',
          'uniform vec3 uPivot;',
          'varying float vOwnLight;',
          'varying float vHearth;',
        ].join('\n'),
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          'vOwnLight = questGlow;',
          `vHearth = ( ${inRoom} ) ? 1.0 : 0.0;`,
          `if ( aThing == ${THING.bell.toFixed(1)} ) {`,
          '  vec3 hung = transformed - uPivot;',
          '  float swingSin = sin( uSwing );',
          '  float swingCos = cos( uSwing );',
          '  hung.yz = mat2( swingCos, swingSin, - swingSin, swingCos ) * hung.yz;',
          '  transformed = uPivot + hung;',
          '}',
          // All corners in one point: nothing is drawn.
          'transformed *= uThere[ int( aThing + 0.5 ) ];',
        ].join('\n'),
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uNight;\nvarying float vOwnLight;\nvarying float vHearth;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        [
          '#include <emissivemap_fragment>',
          'totalEmissiveRadiance += vColor.rgb * vOwnLight * ( vHearth > 0.5 ? 1.0 : 0.35 + 0.8 * uNight );',
          `totalEmissiveRadiance += vColor.rgb * vHearth * ${HEARTH_LIGHT};`,
        ].join('\n'),
      );
  };
  return { material, uniforms };
}
