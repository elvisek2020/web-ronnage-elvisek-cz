/**
 * R2.2 (docs/milestones/R2.md §14.2): the three camps of the Popeláři and the arch at the foot of Černá Hláska. People stand in
 * pairs round the fire, tents and goods fill the gaps between the pairs, so a fight always has open ground behind it.
 * The arch only stands there; its way up opens with R2.4.
 *
 * Only cells within `reach` of a camp and under the two piers change, before the scatter (its trees leave the camps alone,
 * `SCATTER_CLEARINGS`). The props come at the very end of the list: every older prop keeps its number and its look.
 */
import type { Canvas } from './canvas';
import { GROUND_INDEX } from './canvas';
import { rect, type Point, type Rect } from './layout';
import type { PropSpec } from './prop-spec';
import { hashInts, valueNoise } from './random';
import { facingDeg, round2 } from './south-canvas';

/** Two Popeláři live in one circle; the pairs of a camp stand at least 12 m apart, so their calls do not meet. */
export const ASH_PAIR_RADIUS_M = 1;

export interface AshCamp {
  id: string;
  fire: Point;
  /** Everything of the camp lies within this distance of the fire (m). */
  reach: number;
  /** Where the pairs live: the zone content has two creatures at each. */
  pairs: readonly Point[];
  tents: readonly Rect[];
  goods: readonly (Point & { style: 'firewood' | 'crates' | 'barrels' | 'sacks'; turn: number })[];
  /** Windbreaks along one axis. */
  breaks: readonly Rect[];
}

/** Footprint of a tent with its middle here. */
export const tent = (x: number, z: number): Rect => rect(x - 1.7, z - 1.5, x + 1.7, z + 1.5);

export const ASH_CAMPS: readonly AshCamp[] = [
  {
    // Ležení pod Hláskou, the only one with a Popelmistr (in the north-west). Open to the east, where the waste begins.
    id: 'main',
    fire: { x: 672, z: 656 },
    reach: 19,
    pairs: [
      { x: 678, z: 662 },
      { x: 678, z: 650 },
      { x: 666, z: 662 },
      { x: 666, z: 650 },
    ],
    tents: [tent(672, 644), tent(660, 656), tent(672, 668)],
    goods: [
      { x: 669.5, z: 657.5, style: 'firewood', turn: 65 },
      { x: 675.5, z: 645, style: 'crates', turn: 15 },
      { x: 660, z: 659.5, style: 'barrels', turn: 100 },
      { x: 675.5, z: 667.5, style: 'sacks', turn: 200 },
    ],
    breaks: [rect(656.5, 646, 657, 652), rect(660, 641.5, 666, 642)],
  },
  {
    // Jižní ohniště: what they want to burn lies behind the pairs (`burnt_*` of content/quests/chapter_7.yaml).
    id: 'south',
    fire: { x: 660, z: 983 },
    reach: 14,
    pairs: [
      { x: 662, z: 990 },
      { x: 665, z: 978 },
      { x: 653, z: 981.5 },
    ],
    tents: [tent(671, 986), tent(657, 972)],
    goods: [
      { x: 658.5, z: 985, style: 'firewood', turn: 30 },
      { x: 660.5, z: 971.5, style: 'crates', turn: 80 },
    ],
    breaks: [],
  },
  {
    // Východní ohniště.
    id: 'east',
    fire: { x: 948, z: 1004 },
    reach: 14,
    pairs: [
      { x: 948, z: 1011 },
      { x: 954, z: 1000.5 },
      { x: 942, z: 1000.5 },
    ],
    tents: [tent(948, 993), tent(958, 1009.5)],
    goods: [
      { x: 950.3, z: 1005, style: 'firewood', turn: 100 },
      { x: 958, z: 1006, style: 'sacks', turn: 10 },
    ],
    breaks: [],
  },
];

/** The arch west of the rock of Černá Hláska: one walks through from west to east. Ignác stands beside it. */
export const SLEEPING_ARCH = {
  at: { x: 707, z: 600 },
  piers: [rect(706, 597, 708, 598), rect(706, 602, 708, 603)],
} as const;

/** Trodden ground around a fire (m), ragged by its share of `TRODDEN_WANDER_M`. */
const TRODDEN_M = 9.5;
const TRODDEN_WANDER_M = 3;
const FIRE_RADIUS_M = 0.6;
/** Closed discs under the goods, along their longer side (m); close to `SOLID_FOOTPRINTS` of ./south-solid, the test compares them. */
const PILE = { radius: 0.85, along: [0] };
export const GOODS = {
  firewood: { radius: 0.6, along: [-0.75, 0, 0.75] },
  crates: PILE,
  barrels: PILE,
  sacks: PILE,
} as const;
const TENT_HEIGHT_M = 2.4;
const BREAK_HEIGHT_M = 2.6;

interface Painted {
  canvas: Canvas;
  seed: number;
  /** Cells the slope rule may close, and those it leaves alone (./world). */
  mountain: Uint8Array;
  built: Uint8Array;
}

/** Closes what stands there and treads the ground down. Throws where a camp or the arch would stand on closed ground. */
export function placeAshCamps({ canvas, seed, mountain, built }: Painted): void {
  const close = (index: number) => {
    canvas.blocked[index] = 1;
    mountain[index] = 0;
    built[index] = 1;
  };
  const needOpen = (id: string, area: Rect) =>
    canvas.forRect(area, (index, x, z) => {
      if (canvas.blocked[index]) throw new Error(`map-gen: ${id}: (${x}, ${z}) is closed`);
    });
  for (const camp of ASH_CAMPS) {
    const { fire, tents, breaks } = camp;
    for (const area of [...tents, ...breaks]) needOpen(camp.id, area);
    canvas.forCircle(fire.x, fire.z, TRODDEN_M + TRODDEN_WANDER_M, (index, x, z) => {
      const ragged =
        TRODDEN_M + TRODDEN_WANDER_M * (valueNoise(hashInts(seed, 526), x, z, 5) - 0.5);
      if (Math.hypot(x - fire.x, z - fire.z) <= ragged) canvas.ground[index] = GROUND_INDEX.ash;
    });
    for (const area of [...tents, ...breaks]) canvas.forRect(area, close);
    canvas.forCircle(fire.x, fire.z, FIRE_RADIUS_M, close);
    for (const { x, z, style, turn } of camp.goods) {
      const { radius, along } = GOODS[style];
      const angle = (turn * Math.PI) / 180;
      for (const m of along) {
        canvas.forCircle(x + m * Math.cos(angle), z + m * Math.sin(angle), radius, close);
      }
    }
  }
  for (const pier of SLEEPING_ARCH.piers) {
    needOpen('arch', pier);
    canvas.forRect(pier, close);
  }
}

const middleOf = ({ x0, z0, x1, z1 }: Rect): Point => ({ x: (x0 + x1) / 2, z: (z0 + z1) / 2 });

/** A windbreak is drawn along its longer side. */
function breakOf(area: Rect): PropSpec {
  const sides = [area.x1 - area.x0, area.z1 - area.z0];
  return {
    model: 'palisade',
    ...middleOf(area),
    ...(sides[1]! > sides[0]! ? { rotationDeg: 90 } : {}),
    width: round2(Math.max(...sides)),
    depth: round2(Math.min(...sides)),
    height: BREAK_HEIGHT_M,
  };
}

/** What stands in a camp beside its fire. */
export function campProps({ breaks, goods, tents }: AshCamp): PropSpec[] {
  return [
    ...tents.map((area): PropSpec => ({
      model: 'tent',
      ...middleOf(area),
      width: round2(area.x1 - area.x0),
      depth: round2(area.z1 - area.z0),
      height: TENT_HEIGHT_M,
      rect: true,
    })),
    ...breaks.map(breakOf),
    ...goods.map(({ x, z, style, turn }): PropSpec => ({
      model: 'clutter',
      style,
      x,
      z,
      rotationDeg: turn,
    })),
  ];
}

/** The props of the camps and the arch, in the order of `ASH_CAMPS`. */
export function ashCampProps(): PropSpec[] {
  const { at } = SLEEPING_ARCH;
  return [
    ...ASH_CAMPS.flatMap((camp): PropSpec[] => [
      { model: 'campfire', ...camp.fire },
      ...campProps(camp),
    ]),
    { model: 'ruin_arch', ...at, rotationDeg: facingDeg(-1, 0) },
  ];
}
