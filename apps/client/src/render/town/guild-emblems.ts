/**
 * M6.3 town kit: the gilded craft emblems on the guild signs of Kotvín. A sign has to say at a glance
 * what is made behind the door, so every emblem is a real thing (shoe, loaf, barrel, scissors, fish, key,
 * jug), cut out of a few convex pieces with dark lines on top. Frame: x to the right, y up, the board
 * behind lies at z = 0; about 0.5 m wide and high.
 */
import type { KitWriter, Paint, V2, V3 } from './kit-writer';
import { GOLD } from './town-palette';

export const GUILD_EMBLEMS = ['shoe', 'loaf', 'barrel', 'scissors', 'fish', 'key', 'jug'] as const;
export type GuildEmblem = (typeof GUILD_EMBLEMS)[number];

const gold: Paint = { layer: 'plaster', tint: GOLD, kind: 'metal' };
const paleGold: Paint = { layer: 'plaster', tint: 0xe9c574, kind: 'metal' };
const line: Paint = { layer: 'plaster', tint: 0x4a3216 };

/** Emblem of a sign by its roll (0–1). */
export const guildEmblemOf = (roll: number): GuildEmblem =>
  GUILD_EMBLEMS[Math.min(Math.floor(roll * GUILD_EMBLEMS.length), GUILD_EMBLEMS.length - 1)] ??
  'shoe';

/** A convex piece in the plane `z`, whatever its winding. */
function piece(w: KitWriter, points: readonly V2[], z: number, p: Paint): void {
  const area = points.reduce((sum, [x, y], i) => {
    const [nx, ny] = points[(i + 1) % points.length] as V2;
    return sum + x * ny - nx * y;
  }, 0);
  const ordered = area < 0 ? [...points].reverse() : points;
  w.poly(
    ordered.map(([x, y]): V3 => [x, y, z]),
    p,
  );
}

function oval(cx: number, cy: number, rx: number, ry: number, count: number): V2[] {
  return Array.from({ length: count }, (_, i): V2 => {
    const a = (i / count) * Math.PI * 2;
    return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry];
  });
}

/** A ring of `count` quads (the bows of the scissors, the bow of the key, the handle of the jug). */
function ring(
  w: KitWriter,
  cx: number,
  cy: number,
  r: number,
  width: number,
  p: Paint,
  count = 8,
  from = 0,
  to = Math.PI * 2,
): void {
  for (let i = 0; i < count; i++) {
    const a = from + ((to - from) * i) / count;
    const b = from + ((to - from) * (i + 1)) / count;
    const q = r - width;
    piece(
      w,
      [
        [cx + Math.cos(a) * r, cy + Math.sin(a) * r],
        [cx + Math.cos(b) * r, cy + Math.sin(b) * r],
        [cx + Math.cos(b) * q, cy + Math.sin(b) * q],
        [cx + Math.cos(a) * q, cy + Math.sin(a) * q],
      ],
      0.004,
      p,
    );
  }
}

/** A bar of the width `t` between two points. */
function bar(w: KitWriter, a: V2, b: V2, t: number, p: Paint, z = 0.006): void {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const l = Math.hypot(dx, dy);
  const [nx, ny] = [(-dy / l) * (t / 2), (dx / l) * (t / 2)];
  piece(
    w,
    [
      [a[0] - nx, a[1] - ny],
      [b[0] - nx, b[1] - ny],
      [b[0] + nx, b[1] + ny],
      [a[0] + nx, a[1] + ny],
    ],
    z,
    p,
  );
}

const DRAW: Readonly<Record<GuildEmblem, (w: KitWriter) => void>> = {
  shoe(w) {
    // Leg, foot with a round toe, heel and sole, laces.
    const leg: V2[] = [
      [-0.19, -0.1],
      [0.03, -0.1],
      [0.05, 0.24],
      [-0.17, 0.24],
    ];
    const foot: V2[] = [
      [-0.19, -0.17],
      [0.22, -0.17],
      [0.25, -0.1],
      [0.2, -0.03],
      [0.03, 0.03],
      [-0.19, 0.03],
    ];
    piece(w, leg, 0.003, gold);
    piece(w, foot, 0.004, gold);
    w.panel(-0.19, 0.24, -0.205, -0.165, 0.006, line);
    w.panel(-0.19, -0.09, -0.245, -0.2, 0.006, gold);
    w.panel(-0.185, 0.06, 0.17, 0.235, 0.006, paleGold);
    for (const y of [-0.02, 0.05, 0.12]) bar(w, [-0.02, y], [0.045, y + 0.02], 0.018, line, 0.007);
  },
  loaf(w) {
    piece(w, oval(0, 0, 0.26, 0.17, 12), 0.003, gold);
    piece(w, oval(0, 0.035, 0.21, 0.11, 10), 0.005, paleGold);
    for (const x of [-0.12, 0, 0.12]) bar(w, [x - 0.045, -0.055], [x + 0.045, 0.105], 0.03, line);
  },
  barrel(w) {
    const staves: V2[] = [
      [-0.15, -0.23],
      [0.15, -0.23],
      [0.2, -0.08],
      [0.2, 0.08],
      [0.15, 0.23],
      [-0.15, 0.23],
      [-0.2, 0.08],
      [-0.2, -0.08],
    ];
    piece(w, staves, 0.003, gold);
    for (const x of [-0.066, 0.066]) w.panel(x - 0.006, x + 0.006, -0.22, 0.22, 0.004, line);
    for (const y of [-0.15, 0.15]) w.panel(-0.18, 0.18, y - 0.022, y + 0.022, 0.006, line);
    piece(w, oval(0, 0, 0.035, 0.035, 6), 0.007, line);
  },
  scissors(w) {
    for (const s of [-1, 1]) {
      const blade: V2[] = [
        [s * 0.03, -0.05],
        [s * -0.025, -0.06],
        [s * -0.14, 0.25],
        [s * -0.1, 0.24],
      ];
      piece(w, blade, s < 0 ? 0.003 : 0.005, s < 0 ? gold : paleGold);
      bar(w, [s * -0.01, -0.02], [s * 0.09, -0.12], 0.045, gold);
      ring(w, s * 0.115, -0.175, 0.085, 0.034, gold);
    }
    piece(w, oval(0, -0.035, 0.024, 0.024, 6), 0.009, line);
  },
  fish(w) {
    const body: V2[] = [
      [-0.25, 0],
      [-0.15, -0.085],
      [0, -0.11],
      [0.12, -0.05],
      [0.17, 0],
      [0.12, 0.05],
      [0, 0.11],
      [-0.15, 0.085],
    ];
    piece(w, body, 0.004, gold);
    for (const s of [-1, 1]) {
      const fin: V2[] = [
        [0.13, 0],
        [0.23, 0],
        [0.27, s * 0.13],
      ];
      piece(w, fin, 0.003, gold);
    }
    const back: V2[] = [
      [-0.08, 0.09],
      [0.06, 0.08],
      [0.04, 0.17],
    ];
    piece(w, back, 0.003, paleGold);
    bar(w, [-0.13, -0.075], [-0.1, 0.08], 0.016, line);
    piece(w, oval(-0.18, 0.025, 0.017, 0.017, 6), 0.007, line);
  },
  key(w) {
    ring(w, 0, 0.14, 0.11, 0.045, gold, 10);
    w.panel(-0.024, 0.024, -0.25, 0.04, 0.005, gold);
    w.panel(0.02, 0.12, -0.25, -0.2, 0.005, gold);
    w.panel(0.02, 0.095, -0.165, -0.12, 0.005, gold);
    w.panel(-0.05, 0.05, 0, 0.03, 0.007, paleGold);
  },
  jug(w) {
    piece(w, oval(-0.03, -0.07, 0.16, 0.16, 10), 0.003, gold);
    w.panel(-0.1, 0.04, 0.04, 0.2, 0.004, gold);
    w.panel(-0.12, 0.06, 0.18, 0.235, 0.006, paleGold);
    w.panel(-0.12, 0.06, -0.245, -0.21, 0.005, gold);
    ring(w, 0.07, 0.05, 0.12, 0.035, gold, 6, -Math.PI * 0.55, Math.PI * 0.55);
    bar(w, [-0.17, -0.04], [0.11, -0.04], 0.022, line);
  },
};

/** Draws one emblem in the current frame. */
export function drawGuildEmblem(w: KitWriter, emblem: GuildEmblem): void {
  DRAW[emblem](w);
}
