// The shield of the ninth voice: a bell of stone cut in half, made of the same painted stone as the mace (cell `ninth`), so the atlas stays as it is.
// Nine lights sit in its lip, one for every stone of the watch.
import { add, lerp, Piece, smooth, table, unit } from './geo.js';
import { back, quarterBack } from './shield.js';

const TALL = 0.66;
const GOLD = '#c08a2c';
/** Half width (m) by height: a wide lip, a waist, a dome. */
const half = table([
  [0, 0.246],
  [0.07, 0.242],
  [0.14, 0.224],
  [0.28, 0.2],
  [0.45, 0.186],
  [0.62, 0.18],
  [0.76, 0.17],
  [0.87, 0.146],
  [0.95, 0.11],
  [1, 0.072],
]);
const RIM = 0.02;

export function ninthShield(atlas) {
  const p = new Piece(atlas);
  const edgeS = RIM / 0.4;
  const S = [0, edgeS, edgeS * 1.35, 0.2, 0.35, 0.5, 0.65, 0.8];
  S.push(1 - edgeS * 1.35, 1 - edgeS, 1);
  const T = [0, 0.032, 0.042, 0.12, 0.15, 0.24, 0.36, 0.5, 0.64, 0.77, 0.87];
  T.push(0.915, 0.958, 0.968, 1);
  const [NS, NT] = [S.length, T.length];
  const at = (s, t) => {
    const u = 2 * s - 1;
    const w = half(t);
    const x = u * w;
    // The lip hangs, the crown rises.
    const y =
      (t - 0.5) * TALL -
      0.034 * (1 - u * u) * (1 - smooth(0, 0.6, t)) +
      0.03 * (1 - u * u) * smooth(0.7, 1, t);
    let z = 0.078 + 0.075 * Math.sqrt(1 - Math.min((x / 0.25) ** 2 * 0.8, 0.96));
    z -= 0.05 * smooth(0.62, 1, t) ** 1.6;
    // Lip and band stand out of the body like on a real bell.
    z += 0.016 * (1 - smooth(0.12, 0.15, t));
    const near = Math.min(Math.min(s, 1 - s) * 2 * w, Math.min(t, 1 - t) * TALL);
    if (near < RIM * 1.12) z += 0.013;
    return [x, y, z];
  };
  // The eye of the painting lies beside the middle of its strip: the middle of the shield looks at it.
  const stone = (s, t) => atlas.along('ninth', lerp(0.59, 0.985, t), 0.62 + (s - 0.5) * 0.72);
  const front = T.map((t) => S.map((s) => ({ p: at(s, t), uv: stone(s, t) })));
  p.grid(
    front.slice(2, NT - 2).map((row) => row.slice(2, NS - 2)),
    'paint',
    p.group(),
  );
  // Golden frame: the outer two strips of the same grid, painted gold laid along it.
  const g = p.group();
  const gilt = (list, across) =>
    list.map((v, n) => ({
      ...v,
      uv: atlas.at('hammer_gold', 0.5 + 0.42 * Math.sin((v.p[0] + v.p[1]) * 9), across[n]),
    }));
  // Place across the frame by line: edge, inner edge, foot of the slope.
  const depth = (k, n) => [0.12, 0.68, 0.98][Math.min(k, n - 1 - k)] ?? 0.98;
  for (let j = 0; j + 1 < NT; j += 1)
    for (let i = 0; i + 1 < NS; i += 1) {
      if (j >= 2 && j < NT - 3 && i >= 2 && i < NS - 3) continue;
      const corners = [
        [j, i],
        [j, i + 1],
        [j + 1, i + 1],
        [j + 1, i],
      ];
      p.quad(
        ...gilt(
          corners.map(([y, x]) => front[y][x]),
          corners.map(([y, x]) => Math.min(depth(y, NT), depth(x, NS))),
        ),
        'paint',
        g,
      );
    }
  back(p, atlas, front, { rim: '#8f6d34', shell: '#6d6861', horn: '#7d6030', strap: '#70462a' });
  // Nine lights in the lip.
  for (let k = 0; k < 9; k += 1) {
    const s = 0.1 + 0.1 * k;
    const [o, right, up] = [at(s, 0.078), at(s + 0.01, 0.078), at(s, 0.088)];
    const [u, v] = [unit(add(right, o, -1)), unit(add(up, o, -1))];
    const n = unit([
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ]);
    p.spike({
      o: add(o, n, -0.002),
      dir: n,
      r: 0.0155,
      h: 0.014,
      sides: 6,
      colour: '#f59a24',
      cell: 'gem',
    });
  }
  // The crown the bell hangs by.
  const top = at(0.5, 1);
  p.tube({
    path: Array.from({ length: 7 }, (_, i) => {
      const a = (i / 6) * Math.PI;
      return {
        p: [Math.cos(a) * 0.038, top[1] - 0.012 + Math.sin(a) * 0.05, top[2] - 0.012],
        r: 0.0105,
      };
    }),
    out: () => [0, 0, 1],
    cell: 'trim',
    colour: GOLD,
    sides: 5,
  });
  p.finish({ crease: 34, ao: { strength: 0.5 } });
  quarterBack(p);
  return p;
}
