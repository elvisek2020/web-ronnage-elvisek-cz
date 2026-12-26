// The shell shield of the stoneshell beetle: made like warden/shields.js (same mount, same distance from the hand), its picture is in the atlas of the weapons.
import { clamp, lerp, Piece, smooth, unit } from './geo.js';
/** Edge and back of a shield whose face is the grid `front` (rows from below): a wall, a hollow back with ribs, two straps for the arm. */
export function back(p, atlas, front, { rim, shell: shellColour, horn, strap }) {
  const [NS, NT] = [front[0].length, front.length];
  const loop = [
    ...front[0].map((_, i) => [0, i]),
    ...front.slice(1).map((_, j) => [j + 1, NS - 1]),
    ...front[0].slice(0, -1).map((_, i) => [NT - 1, NS - 2 - i]),
    ...front.slice(1, -1).map((_, j) => [NT - 2 - j, 0]),
  ];
  const gold = p.zone(rim);
  const g = p.group();
  const wall = (v, n, behind) => ({
    p: behind ? [v.p[0] * 0.985, v.p[1] * 0.985, v.p[2] - 0.022] : v.p,
    uv: atlas.at('trim', 0.2 + 0.6 * ((n * 0.17) % 1), behind ? 0.2 : 0.6),
    shade: 0.85,
  });
  loop.forEach(([j, i], n) => {
    const [k, m] = loop[(n + 1) % loop.length];
    p.quad(
      wall(front[j][i], n, true),
      wall(front[k][m], n + 1, true),
      wall(front[k][m], n + 1),
      wall(front[j][i], n),
      gold,
      g,
    );
  });
  // The back: hollow like a real wing case, ribs across, a horn rim, a wooden spine and one leather strap for the arm.
  const shell = p.zone(shellColour);
  const rimOf = (k, dz, shade) =>
    loop.map(([j, i]) => {
      const v = front[j][i];
      return { p: [v.p[0] * 0.985 * k, v.p[1] * 0.985 * k, v.p[2] - 0.022 + dz], shade };
    });
  const lay = (list, cell, f) =>
    list.map((v) => ({ ...v, uv: atlas.at(cell, 0.5 + v.p[0] * f[0], 0.5 + v.p[1] * f[1]) }));
  const [r0, r1] = [rimOf(1, 0, 1), rimOf(0.925, -0.004, 1)];
  const flatTo = (k, z, shade) =>
    loop.map(([j, i]) => {
      const v = front[j][i];
      return { p: [v.p[0] * k, v.p[1] * k, lerp(v.p[2] - 0.022, z, 0.75)], shade };
    });
  const [r2, r3] = [rimOf(0.91, 0.006, 0.55), flatTo(0.5, 0.142, 0.95)];
  p.grid([lay(r1, 'trim', [2, 1.4]), lay(r0, 'trim', [2, 1.4])], p.zone(horn), p.group(), {
    loop: true,
  });
  p.grid([lay(r2, 'shellback', [2.3, 1.55]), lay(r1, 'shellback', [2.3, 1.55])], shell, p.group(), {
    loop: true,
  });
  const gb = p.group();
  p.grid([lay(r3, 'shellback', [2.3, 1.55]), lay(r2, 'shellback', [2.3, 1.55])], shell, gb, {
    loop: true,
  });
  const [mid] = lay([{ p: [0, 0, 0.15], shade: 1 }], 'shellback', [2.3, 1.55]);
  const inner = lay(r3, 'shellback', [2.3, 1.55]);
  inner.forEach((v, n) => p.tri(inner[(n + 1) % inner.length], v, mid, shell, gb));
  const away = [0, 0, -1];
  // Two straps for the arm: the hand is in front of the middle, the forearm runs across.
  for (const [h, x1, w] of [
    [0.055, 0.15, 0.036],
    [-0.075, 0.142, 0.03],
  ]) {
    const xs = [-1, -0.72, -0.36, 0, 0.36, 0.72, 1];
    const zs = [0.122, 0.098, 0.076, 0.069, 0.076, 0.098, 0.122];
    p.strap({
      path: xs.map((k, i) => ({ p: [k * x1, h + 0.008 * k, zs[i]], n: unit([k * 0.7, 0, -1]) })),
      wide: w,
      thick: 0.004,
      colour: strap,
      sink: 0.002,
    });
    for (const s of [-1, 1])
      p.spike({
        o: [s * x1 * 0.97, h + 0.008 * s, 0.118],
        dir: away,
        r: 0.011,
        h: 0.01,
        sides: 6,
        colour: '#a08a5a',
        cell: 'trim',
      });
  }
}
/** A shield looks along +z like the others: undoes the quarter turn of the weapons (`finish`). */
export function quarterBack(p) {
  for (const key of ['pos', 'nrm'])
    for (let i = 0; i < p.soup[key].length; i += 3) {
      const [x, z] = [p.soup[key][i], p.soup[key][i + 2]];
      p.soup[key][i] = z;
      p.soup[key][i + 2] = -x;
    }
}
export function shell(atlas) {
  const p = new Piece(atlas);
  const cell = 'stoneshell';
  const TALL = 0.6;
  const K = TALL / 1;
  const px = TALL / 267;
  const S = [0, 0.05, 0.075, 0.2, 0.35, 0.47, 0.5, 0.53, 0.65, 0.8, 0.925, 0.95, 1];
  const T = [0, 0.03, 0.055, 0.17, 0.3, 0.42, 0.54, 0.64, 0.675, 0.71, 0.8, 0.9, 0.95, 0.975, 1];
  const half = 0.205;
  const depth = (x, y, s, t) => {
    const r2 = (x / half) ** 2 * 0.62 + (y / (TALL / 2)) ** 2 * 0.38;
    let z = 0.072 + 0.095 * Math.sqrt(1 - Math.min(r2, 0.985));
    // The seam between the two wing cases and the edge of the neck plate lie deeper; every case is a dome of its own.
    const seam = 1 - smooth(0.0, 0.05, Math.abs(s - 0.5));
    if (t < 0.675) z += 0.012 * Math.sin(Math.PI * clamp(Math.abs(s - 0.5) * 2.1)) - 0.011 * seam;
    else z += 0.012;
    const near = Math.min(Math.min(s, 1 - s) * 2 * half, Math.min(t, 1 - t) * TALL);
    if (near < 0.021) z += 0.011;
    return z;
  };
  const row = (t) =>
    S.map((s) => {
      const a = t;
      const [l, r] = atlas.edges(cell, a);
      const [x, y] = [lerp(l, r, s) * px, (t - 0.5) * K];
      return { p: [x, y, depth(x, y, s, t)], uv: atlas.along(cell, a, s) };
    });
  const front = T.map(row);
  p.grid(front, 'paint', p.group());
  back(p, atlas, front, { rim: '#8f6d34', shell: '#66645f', horn: '#7d6030', strap: '#70462a' });
  p.finish({ crease: 34, ao: { strength: 0.5 } });
  quarterBack(p);
  return p;
}
