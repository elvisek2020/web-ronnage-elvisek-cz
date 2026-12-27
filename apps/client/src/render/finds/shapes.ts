/**
 * P1 (docs/modules/client-finds.md): the sixteen finds of the ebb and their shelf, all of it our own code (`town/prop-sink.ts`): no file, nothing pops
 * in. A thing stands on y 0, looks to +z and is at most 36 cm wide and high, so it fits the shelf; on the sand it is drawn larger.
 */
import { BoxGeometry, CylinderGeometry, TorusGeometry, type BufferGeometry } from 'three';
import { PropSink, type Paint, type Point } from '../town/prop-sink';

const WOOD = 0x9a7448;
const WOOD_DARK = 0x6a4c2e;
const WOOD_WET = 0x7d6a52;
const BRASS = 0xcaa04a;
const BRONZE = 0x8d6d38;
const IRON = 0x5d6063;
const GLASS = 0x5f9c86;
const PALE = 0xe9e2cf;
const RED = 0xb8392f;
const INK = 0x33302c;

type Draw = (s: PropSink) => void;
const HIGH = { noAo: true } as const;
const ROUND = { noAo: true, detail: 1 } as const;

const cork = (s: PropSink, at: Point, r: number) =>
  s.cyl(r, r * 0.85, 0.04, at, 0xb58a55, { segments: 7, ...HIGH });
const ring = (s: PropSink, r: number, tube: number, at: Point, paint: Paint, side = false) => {
  const geometry = new TorusGeometry(r, tube, 5, 14);
  if (side) geometry.rotateY(Math.PI / 2);
  s.add(geometry.translate(...at), paint, HIGH);
};

export const FIND_SHAPES: Readonly<Record<string, Draw>> = {
  chair_half: (s) => {
    for (const y of [0.1, 0.2, 0.3]) s.box(0.24, 0.045, 0.025, [0, y + 0.02, -0.02], WOOD, HIGH);
    for (const x of [-0.13, 0.13]) s.box(0.035, 0.36, 0.035, [x, 0.18, -0.02], WOOD_DARK, HIGH);
    // Here it broke.
    s.box(0.26, 0.03, 0.12, [0, 0.1, 0.05], WOOD_WET, { ...HIGH, rot: [0.12, 0, 0.05] });
  },
  other_boot: (s) => {
    s.cyl(0.075, 0.065, 0.2, [0, 0.19, -0.05], 0x6d4226, { segments: 9, ...HIGH });
    s.cyl(0.082, 0.082, 0.03, [0, 0.29, -0.05], 0x8a5c38, { segments: 9, ...HIGH });
    s.blob([0.075, 0.06, 0.13], [0, 0.07, 0.04], 0x6d4226, ROUND);
    s.box(0.13, 0.025, 0.27, [0, 0.013, 0.02], INK, HIGH);
  },
  wooden_leg: (s) => {
    s.cyl(0.09, 0.06, 0.09, [0, 0.31, 0], 0x7b4a2b, { segments: 10, ...HIGH });
    s.cyl(0.05, 0.026, 0.26, [0, 0.14, 0], WOOD, { segments: 8, ...HIGH });
    s.cyl(0.034, 0.034, 0.03, [0, 0.015, 0], IRON, { segments: 8, ...HIGH });
    s.cyl(0.066, 0.066, 0.02, [0, 0.26, 0], BRASS, { segments: 10, ...HIGH });
  },
  empty_letter: (s) => {
    s.cyl(0.055, 0.055, 0.2, [0, 0.1, 0], GLASS, { segments: 10, ...HIGH });
    s.cyl(0.02, 0.055, 0.06, [0, 0.23, 0], GLASS, { segments: 10, ...HIGH });
    s.cyl(0.02, 0.02, 0.05, [0, 0.28, 0], GLASS, { segments: 8, ...HIGH });
    cork(s, [0, 0.32, 0], 0.021);
    s.cyl(0.024, 0.024, 0.15, [0.012, 0.1, 0.038], PALE, {
      segments: 7,
      rot: [0, 0, 0.12],
      ...HIGH,
    });
  },
  mute_bell: (s) => {
    s.lathe(
      [
        [0.14, 0.02],
        [0.12, 0.06],
        [0.085, 0.12],
        [0.075, 0.22],
        [0.04, 0.27],
        [0, 0.28],
      ],
      [0, 0, 0],
      BRONZE,
      HIGH,
    );
    ring(s, 0.035, 0.012, [0, 0.31, 0], BRASS);
  },
  strange_spoon: (s) => {
    s.box(0.05, 0.07, 0.05, [0, 0.03, 0], WOOD_DARK, HIGH);
    s.bar([0, 0.04, 0], [0.02, 0.25, 0], 0.014, 0xc7ccce, HIGH, 6);
    s.blob([0.045, 0.06, 0.018], [0.025, 0.3, 0], 0xd6dadb, ROUND);
  },
  hubert_lid: (s) => {
    s.cyl(0.16, 0.16, 0.025, [0, 0.16, 0], 0x8fa3a8, {
      segments: 16,
      rot: [Math.PI / 2 - 0.16, 0, 0],
      ...HIGH,
    });
    ring(s, 0.16, 0.01, [0, 0.16, 0.012], 0x5b7177);
    ring(s, 0.045, 0.011, [0, 0.17, 0.035], IRON);
  },
  lone_handle: (s) => {
    s.box(0.1, 0.3, 0.025, [0, 0.15, 0], BRASS, HIGH);
    s.cyl(0.028, 0.028, 0.06, [0, 0.21, 0.03], BRONZE, {
      segments: 8,
      rot: [Math.PI / 2, 0, 0],
      ...HIGH,
    });
    s.bar([0, 0.21, 0.06], [0.15, 0.19, 0.06], 0.019, BRASS, HIGH, 7);
    s.box(0.014, 0.05, 0.006, [0, 0.08, 0.014], INK, HIGH);
  },
  two_ear_mug: (s) => {
    s.cyl(0.085, 0.075, 0.19, [0, 0.095, 0], 0x4f7f95, { segments: 12, ...HIGH });
    s.cyl(0.087, 0.087, 0.02, [0, 0.19, 0], PALE, { segments: 12, ...HIGH });
    for (const x of [-0.1, 0.1]) ring(s, 0.045, 0.014, [x, 0.1, 0], 0x4f7f95);
  },
  seven_of_hearts: (s) => {
    s.box(0.18, 0.26, 0.012, [0, 0.13, 0], PALE, { ...HIGH, rot: [-0.14, 0, 0.05] });
    for (const [x, y] of [
      [-0.045, 0.21],
      [0.045, 0.21],
      [0, 0.17],
      [-0.045, 0.13],
      [0.045, 0.13],
      [-0.045, 0.06],
      [0.045, 0.06],
    ] as const)
      s.blob([0.016, 0.016, 0.006], [x - y * 0.05 + 0.006, y, 0.02 - y * 0.12], RED, HIGH);
  },
  tin_gull: (s) => {
    s.blob([0.07, 0.065, 0.12], [0, 0.16, 0], 0xdfe5e6, ROUND);
    s.blob([0.045, 0.045, 0.05], [0, 0.25, 0.09], 0xeef2f2, ROUND);
    s.cyl(0, 0.018, 0.06, [0, 0.245, 0.155], 0xe0a13a, {
      segments: 5,
      rot: [Math.PI / 2, 0, 0],
      ...HIGH,
    });
    for (const x of [-1, 1]) {
      s.box(0.015, 0.07, 0.17, [x * 0.07, 0.17, -0.03], 0x8d9aa0, {
        ...HIGH,
        rot: [0.2, 0, x * -0.2],
      });
      s.bar([x * 0.025, 0.11, 0], [x * 0.03, 0.01, 0.01], 0.008, 0xe0a13a, HIGH, 4);
      s.box(0.045, 0.01, 0.06, [x * 0.03, 0.006, 0.02], 0xe0a13a, HIGH);
    }
    // The key it is wound up with.
    ring(s, 0.022, 0.007, [0.105, 0.18, 0.03], BRASS, true);
  },
  homing_compass: (s) => {
    const tip: Point = [Math.PI / 2 - 0.35, 0, 0];
    s.cyl(0.12, 0.12, 0.05, [0, 0.13, 0], BRASS, { segments: 16, rot: tip, ...HIGH });
    s.cyl(0.1, 0.1, 0.055, [0, 0.131, 0.002], PALE, { segments: 16, rot: tip, ...HIGH });
    s.bar([-0.045, 0.09, 0.022], [0.045, 0.18, 0.055], 0.01, RED, HIGH, 4);
    ring(s, 0.03, 0.009, [0, 0.275, -0.05], BRASS);
  },
  backward_clock: (s) => {
    s.box(0.24, 0.05, 0.12, [0, 0.025, 0], WOOD_DARK, HIGH);
    s.cyl(0.13, 0.13, 0.08, [0, 0.18, 0], WOOD, {
      segments: 16,
      rot: [Math.PI / 2, 0, 0],
      ...HIGH,
    });
    s.cyl(0.108, 0.108, 0.085, [0, 0.18, 0.002], PALE, {
      segments: 16,
      rot: [Math.PI / 2, 0, 0],
      ...HIGH,
    });
    s.bar([0, 0.18, 0.05], [-0.06, 0.22, 0.05], 0.009, INK, HIGH, 4);
    s.bar([0, 0.18, 0.05], [-0.02, 0.265, 0.05], 0.007, INK, HIGH, 4);
  },
  child_lantern: (s) => {
    s.blob([0.11, 0.11, 0.11], [0, 0.15, 0], 0xe98a3c, { ...ROUND, glow: 0.35 });
    for (const y of [0.04, 0.26])
      s.cyl(0.05, 0.05, 0.02, [0, y, 0], INK, { segments: 10, ...HIGH });
    ring(s, 0.112, 0.005, [0, 0.15, 0], 0x9b4f20);
    ring(s, 0.112, 0.005, [0, 0.15, 0], 0x9b4f20, true);
    s.bar([0, 0.27, 0], [0, 0.35, 0], 0.006, INK, HIGH, 4);
  },
  half_oar: (s) => {
    const lean = 0.35;
    s.bar([-0.11, 0, 0], [0.02, 0.22, -0.03], 0.018, WOOD, HIGH, 7);
    s.box(0.09, 0.2, 0.022, [0.055, 0.26, -0.035], WOOD_WET, { ...HIGH, rot: [0, 0, -lean] });
    s.box(0.09, 0.03, 0.026, [0.088, 0.34, -0.035], RED, { ...HIGH, rot: [0, 0, -lean] });
  },
  bottled_fog: (s) => {
    s.blob([0.09, 0.1, 0.09], [0, 0.1, 0], 0xb9d3d6, { ...ROUND, glow: 0.12 });
    s.blob([0.055, 0.045, 0.055], [0.015, 0.1, 0.045], 0xf4f8f8, { ...ROUND, glow: 0.2 });
    s.cyl(0.024, 0.035, 0.07, [0, 0.215, 0], 0x9fc0c2, { segments: 8, ...HIGH });
    cork(s, [0, 0.265, 0], 0.028);
  },
};
/** A find this build does not know (an older client): a crate, never nothing. */
const UNKNOWN: Draw = (s) => s.box(0.22, 0.2, 0.2, [0, 0.1, 0], WOOD, HIGH);
const shapeOf = (id: string): Draw =>
  (Object.hasOwn(FIND_SHAPES, id) ? FIND_SHAPES[id] : undefined) ?? UNKNOWN;

// --- the shelf --------------------------------------------------------------------------------------

/** Outside of it (m); 2 × `TIDE_SHELF.solid` of the map generator, which closes this ground. */
export const SHELF = { width: 2.6, depth: 0.7, height: 2.35 } as const;
/** Upper side of its boards, from the top down. */
const BOARDS = [1.52, 1.02, 0.52] as const;
/** The boards in the order they fill: the roof hides much of the top one from the camera, and the very first find must be seen at once. */
const FILLED = [BOARDS[1], BOARDS[2], BOARDS[0]] as const;
const BOARD_M = 0.05;
/** They stand near the edge of the board: from above, the board over them would cover whatever stands behind. */
const FRONT_M = 0.16;

/** Where the thing number `index` of `count` stands on it, in its own space. */
export function shelfSlot(index: number, count: number): Point {
  const each = Math.ceil(count / BOARDS.length);
  const row = Math.min(Math.floor(index / each), BOARDS.length - 1);
  const pitch = (SHELF.width - 0.3) / each;
  return [(index - row * each - (each - 1) / 2) * pitch, FILLED[row]!, FRONT_M];
}

function shelf(s: PropSink): void {
  const { width, depth, height } = SHELF;
  const [half, back] = [width / 2, -depth / 2];
  for (const x of [-1, 1]) {
    s.box(
      0.09,
      height - 0.2,
      0.09,
      [x * (half - 0.06), (height - 0.2) / 2, back + 0.06],
      WOOD_DARK,
    );
    s.box(
      0.08,
      BOARDS[0] + 0.1,
      0.08,
      [x * (half - 0.06), (BOARDS[0] + 0.1) / 2, -back - 0.08],
      WOOD_DARK,
    );
    s.box(0.05, 0.06, depth - 0.1, [x * (half - 0.06), BOARDS[2] - 0.1, 0], WOOD_DARK);
  }
  // Planks of a ship behind them, never quite the same colour.
  for (let i = 0; i < 6; i += 1)
    s.box(width - 0.12, 0.3, 0.03, [0, 0.42 + i * 0.31, back + 0.03], i % 2 ? 0x7c6a55 : 0x86735c);
  for (const y of BOARDS)
    s.box(width - 0.06, BOARD_M, depth - 0.08, [0, y - BOARD_M / 2, 0], 0xa58457, HIGH);
  // The roof, two boards, and a rope to hang the next one on.
  s.box(width + 0.24, 0.05, 0.52, [0, height - 0.13, 0.13], 0x6b5846, {
    ...HIGH,
    rot: [0.42, 0, 0],
  });
  s.box(width + 0.24, 0.05, 0.4, [0, height - 0.12, -0.26], 0x5d4c3c, {
    ...HIGH,
    rot: [-0.5, 0, 0],
  });
  s.bar([-half + 0.1, 1.98, 0.3], [half - 0.1, 1.98, 0.3], 0.014, 0xc9b48a, HIGH, 4);
  for (const x of [-0.8, -0.3, 0.35, 0.9])
    s.blob([0.05, 0.045, 0.02], [x, 1.93, 0.3], x > 0 ? 0xe7c8a6 : 0xd9b7a0, ROUND);
}

/** The shelf with everything `found`, as one mesh; the front looks to +z. */
export function shelfGeometry(
  at: { readonly x: number; readonly y: number; readonly z: number },
  ids: readonly string[],
  found: ReadonlySet<string>,
): BufferGeometry | null {
  const s = new PropSink();
  s.place(at.x, at.y, at.z, 0, 0.37);
  shelf(s);
  ids.forEach((id, index) => {
    if (!found.has(id)) return;
    const [x, y, z] = shelfSlot(index, ids.length);
    s.place(at.x + x, at.y + y, at.z + z, ((index * 37) % 11) * 0.05 - 0.25, index / 17);
    shapeOf(id)(s);
  });
  return s.build();
}

// --- on the sand -------------------------------------------------------------------------------------

/** Small things are drawn larger than life to be found. */
export const SAND_SCALE = 2.1;
/** How far it stands out of the sand (m), for its plate and the click. */
export const SAND_HEIGHT_M = 0.75;

/** The thing itself, leaning, its foot in the sand; around 0. */
export function sandThingGeometry(id: string): BufferGeometry | null {
  const s = new PropSink();
  s.place(0, 0, 0, 0, 0.61);
  shapeOf(id)(s);
  return (
    s
      .build()
      ?.scale(SAND_SCALE, SAND_SCALE, SAND_SCALE)
      .rotateZ(0.24)
      .rotateX(-0.12)
      .rotateY(0.6)
      .translate(0, -0.1, 0) ?? null
  );
}

/** What the water piled up round it. */
export function sandHeapGeometry(): BufferGeometry | null {
  const s = new PropSink();
  s.place(0, 0, 0, 0, 0.23);
  s.blob([0.62, 0.17, 0.5], [0, 0, 0], 0xa99161, ROUND);
  s.blob([0.36, 0.14, 0.3], [-0.42, -0.01, 0.2], 0x9d8658, ROUND);
  s.blob([0.07, 0.045, 0.06], [0.48, 0.05, 0.28], 0xf0e2cf, ROUND);
  s.blob([0.06, 0.035, 0.05], [-0.22, 0.06, 0.52], 0xe7c1a4, ROUND);
  // Weed that came with it.
  for (const [x, z, turn] of [
    [0.34, -0.34, 0.5],
    [-0.52, -0.16, 2.1],
    [0.12, 0.46, 1.2],
  ] as const)
    s.add(new BoxGeometry(0.42, 0.02, 0.05).rotateY(turn).translate(x, 0.07, z), 0x4f6a45, HIGH);
  s.add(
    new CylinderGeometry(0.02, 0.028, 0.5, 5).rotateZ(1.35).translate(-0.3, 0.12, -0.36),
    WOOD_WET,
    HIGH,
  );
  return s.build();
}
