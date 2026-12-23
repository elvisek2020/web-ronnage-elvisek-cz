/**
 * M6.2 procedural stand-ins of the new map props (docs/milestones/M6.2.md §3.6, §10.6): waystone,
 * giant fir, ruins, the stag statue, standing stones, dock, fortress pieces, palisade, campfire and
 * tent, built from primitives like the M4 props (`props.ts`), merged per model and vertex coloured.
 * They are the `low` look and the fallback until (or unless) GLB variants of the `region` group
 * arrive. Parts may glow (`glow`): `always` (waystone runes), `night` (fortress windows, × the
 * atmosphere's night lights) or `flicker` (fire). `waterfall` is drawn by `waterfalls.ts`.
 *
 * Every builder works in the prop's local space (x = width, z = depth, base at y = 0) at the
 * prop's real size (`propSize`), so a sized prop scales correctly. Pure and deterministic.
 */
import type { MapProp, PropModel } from '@ronnage/content-schema';
import {
  BoxGeometry,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
} from 'three';
import type { GlowMode, PropPart } from './prop-parts';
import { hash01 } from './ground-palette';

const C = {
  stone: 0xa8a294,
  stoneDark: 0x7e796f,
  stoneMoss: 0x7f8a6c,
  rune: 0x4fe3d0,
  bark: 0x5e4630,
  fir: 0x2c4f33,
  firLight: 0x3a6440,
  bronze: 0x6f8a78,
  wood: 0x8b6a45,
  woodDark: 0x5e4630,
  wet: 0x4a3c2d,
  log: 0x6b4f33,
  ember: 0xff6a1a,
  flame: 0xffb347,
  canvas: 0xc9b48a,
  canvasDark: 0x9c8460,
  window: 0xffc66b,
  roof: 0x5a4a3c,
} as const;

/** Real size of a prop (`props.ts` `propSize`, repeated here to avoid an import cycle). */
type Size = { width: number; depth: number; height: number };

function part(
  geometry: BufferGeometry,
  color: number,
  glow?: { color: number; mode: GlowMode },
): PropPart {
  return glow ? { geometry, color, glow } : { geometry, color };
}

function box(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  color: number,
): PropPart {
  return part(new BoxGeometry(w, h, d).translate(x, y, z), color);
}

/** A tapered four-sided pillar (standing stones, waystone). */
function pillar(bottom: number, top: number, height: number, depthRatio: number): BufferGeometry {
  const geometry = new CylinderGeometry(top, bottom, height, 4, 1);
  geometry.rotateY(Math.PI / 4);
  geometry.scale(1, 1, depthRatio);
  geometry.translate(0, height / 2, 0);
  return geometry;
}

function waystone(size: Size): PropPart[] {
  const h = size.height;
  const w = size.width;
  const stoneH = h * 0.86;
  return [
    part(
      new CylinderGeometry(w * 0.62, w * 0.7, h * 0.07, 8).translate(0, h * 0.035, 0),
      C.stoneDark,
    ),
    part(new CylinderGeometry(w * 0.48, w * 0.52, h * 0.05, 8).translate(0, h * 0.095, 0), C.stone),
    part(pillar(w * 0.34, w * 0.22, stoneH, 0.7).translate(0, h * 0.12, 0), C.stoneMoss),
    // Rune band and the crown stone: a soft turquoise glow (the beam is `landmarks.ts`).
    part(new BoxGeometry(w * 0.36, h * 0.06, w * 0.27).translate(0, h * 0.62, 0), C.rune, {
      color: 0x2fd6c0,
      mode: 'always',
    }),
    part(new BoxGeometry(w * 0.32, h * 0.05, w * 0.24).translate(0, h * 0.42, 0), C.rune, {
      color: 0x22b8a6,
      mode: 'always',
    }),
    part(
      new IcosahedronGeometry(w * 0.13, 0).translate(0, h * 0.12 + stoneH + w * 0.08, 0),
      C.rune,
      {
        color: 0x5ff5e2,
        mode: 'always',
      },
    ),
  ];
}

function giantFir(size: Size, index: number): PropPart[] {
  const h = size.height;
  const r = size.width / 2;
  const parts: PropPart[] = [
    part(new CylinderGeometry(r * 0.08, r * 0.2, h * 0.92, 10).translate(0, h * 0.46, 0), C.bark),
    // Roots flaring out at the foot.
    part(new ConeGeometry(r * 0.34, h * 0.06, 10).translate(0, h * 0.03, 0), C.bark),
  ];
  const layers = 10;
  for (let i = 0; i < layers; i++) {
    const t = i / (layers - 1);
    const y = h * (0.16 + 0.78 * t);
    const radius = r * (1 - t * 0.82) * (0.92 + hash01(index, i, 3) * 0.16);
    const height = h * 0.16 * (1 - t * 0.45);
    const cone = new ConeGeometry(radius, height, 12, 1);
    cone.rotateY(hash01(index, i, 4) * Math.PI);
    cone.translate(0, y, 0);
    parts.push(part(cone, i % 2 === 0 ? C.fir : C.firLight));
  }
  return parts;
}

function ruinArch(size: Size, index: number): PropPart[] {
  const span = size.width;
  const h = size.height;
  const d = size.depth;
  const pier = span * 0.16;
  const springing = h * 0.55;
  const parts: PropPart[] = [
    box(pier, springing, d, -span / 2 + pier / 2, springing / 2, 0, C.stone),
    box(pier, springing * 0.92, d, span / 2 - pier / 2, (springing * 0.92) / 2, 0, C.stoneDark),
    box(pier * 1.3, h * 0.05, d * 1.2, -span / 2 + pier / 2, h * 0.025, 0, C.stoneDark),
    box(pier * 1.3, h * 0.05, d * 1.2, span / 2 - pier / 2, h * 0.025, 0, C.stoneDark),
  ];
  // Voussoirs on a half circle; one is missing (the ruin).
  const radius = span / 2 - pier / 2;
  const stones = 11;
  for (let i = 0; i < stones; i++) {
    if (i === 7) continue;
    const a = (Math.PI * (i + 0.5)) / stones;
    const geometry = new BoxGeometry(pier * 1.05, ((Math.PI * radius) / stones) * 1.04, d * 0.95);
    geometry.rotateZ(a);
    geometry.translate(
      -Math.cos(a) * radius,
      springing + Math.sin(a) * radius * ((h - springing) / radius),
      0,
    );
    parts.push(part(geometry, hash01(index, i, 5) < 0.5 ? C.stone : C.stoneMoss));
  }
  return parts;
}

function ruinWall(size: Size, index: number): PropPart[] {
  const { width, depth, height } = size;
  const pieces = Math.max(2, Math.round(width / 1.2));
  const parts: PropPart[] = [];
  const length = width / pieces;
  for (let i = 0; i < pieces; i++) {
    const broken = hash01(index, i, 7);
    const h = height * (0.3 + 0.7 * broken * broken);
    parts.push(
      box(
        length * 1.01,
        h,
        depth,
        -width / 2 + length * (i + 0.5),
        h / 2,
        0,
        broken < 0.4 ? C.stoneMoss : C.stone,
      ),
    );
  }
  // Fallen blocks at the foot.
  parts.push(
    box(
      length * 0.8,
      depth * 0.6,
      depth * 0.7,
      -width * 0.2,
      depth * 0.3,
      depth * 0.9,
      C.stoneDark,
    ),
  );
  parts.push(
    box(length * 0.6, depth * 0.5, depth * 0.6, width * 0.25, depth * 0.25, -depth * 0.8, C.stone),
  );
  return parts;
}

function ruinColumn(size: Size, index: number): PropPart[] {
  const r = size.width / 2;
  const h = size.height;
  const broken = 0.75 + hash01(index, 0, 9) * 0.25;
  const shaft = new CylinderGeometry(r * 0.62, r * 0.7, h * broken * 0.88, 10).translate(
    0,
    h * 0.08 + (h * broken * 0.88) / 2,
    0,
  );
  const parts: PropPart[] = [
    box(r * 2, h * 0.08, r * 2, 0, h * 0.04, 0, C.stoneDark),
    part(shaft, C.stone),
  ];
  if (broken > 0.9) {
    parts.push(
      box(r * 1.8, h * 0.07, r * 1.8, 0, h * 0.08 + h * broken * 0.88 + h * 0.035, 0, C.stoneDark),
    );
  }
  return parts;
}

function statueStag(size: Size): PropPart[] {
  const { width, height } = size;
  const s = height / 4;
  const plinthH = s * 1.1;
  const y0 = plinthH;
  const parts: PropPart[] = [
    box(width * 0.9, plinthH, size.depth * 0.9, 0, plinthH / 2, 0, C.stoneDark),
    box(width * 0.98, s * 0.12, size.depth * 0.98, 0, plinthH - s * 0.06, 0, C.stone),
    // Body, neck and head facing +z.
    box(s * 0.55, s * 0.55, s * 1.3, 0, y0 + s * 1.05, 0, C.bronze),
    box(s * 0.3, s * 0.75, s * 0.3, 0, y0 + s * 1.55, s * 0.55, C.bronze),
    box(s * 0.28, s * 0.28, s * 0.5, 0, y0 + s * 1.95, s * 0.75, C.bronze),
  ];
  for (const [x, z] of [
    [-0.18, -0.48],
    [0.18, -0.48],
    [-0.18, 0.48],
    [0.18, 0.48],
  ] as const) {
    parts.push(box(s * 0.12, s * 0.8, s * 0.12, x * s, y0 + s * 0.4, z * s, C.bronze));
  }
  // Antlers: two branching tines each side.
  for (const side of [-1, 1]) {
    const beam = new CylinderGeometry(s * 0.03, s * 0.05, s * 0.9, 5).translate(0, s * 0.45, 0);
    beam.rotateZ(side * -0.6).translate(side * s * 0.1, y0 + s * 2.05, s * 0.68);
    parts.push(part(beam, C.bronze));
    const tine = new CylinderGeometry(s * 0.025, s * 0.04, s * 0.5, 5).translate(0, s * 0.25, 0);
    tine
      .rotateZ(side * -0.15)
      .rotateX(0.4)
      .translate(side * s * 0.42, y0 + s * 2.45, s * 0.7);
    parts.push(part(tine, C.bronze));
  }
  return parts;
}

/**
 * A menhir hewn by hand: uneven edges, a broken top and a mossy foot (M4.17; a smooth obelisk before, each one in
 * another tint). It keeps the taper `ford-slabs.ts` ties its ribbons to.
 */
function standingStone(size: Size, index: number): PropPart[] {
  const { width, height, depth } = size;
  const piece = (from: number, to: number, rings: number, color: number): PropPart => {
    const radius = (t: number) => width * (0.5 + (0.28 - 0.5) * t);
    const geometry = new CylinderGeometry(
      radius(to),
      radius(from),
      height * (to - from),
      6,
      rings,
    ).translate(0, (height * (from + to)) / 2, 0);
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
      const side = (Math.round((Math.atan2(z, x) / Math.PI) * 3) + 6) % 6;
      const level = Math.round((y / height) * 12);
      // The same corner moves the same way in both pieces.
      const k = 0.86 + 0.24 * hash01(index * 8 + side, level, 13);
      const top = y > height * 0.99 ? -height * 0.1 * hash01(index * 8 + side, 1, 14) : 0;
      position.setXYZ(i, x * k, y + top, ((z * depth) / width) * k);
    }
    geometry.computeVertexNormals();
    return part(geometry, color);
  };
  const parts = [piece(0, 0.25, 1, C.stoneMoss), piece(0.25, 1, 3, C.stone)];
  const lean = (hash01(index, 0, 11) - 0.5) * 0.12;
  for (const { geometry } of parts) geometry.rotateZ(lean);
  return parts;
}

function dock(size: Size): PropPart[] {
  const { width, depth, height } = size;
  const parts: PropPart[] = [box(width, 0.14, depth, 0, height - 0.07, 0, C.wood)];
  const planks = Math.round(depth / 0.6);
  for (let i = 0; i < planks; i += 2) {
    parts.push(
      box(
        width * 1.02,
        0.03,
        0.08,
        0,
        height + 0.005,
        -depth / 2 + (i + 0.5) * (depth / planks),
        C.woodDark,
      ),
    );
  }
  const posts = Math.max(2, Math.round(depth / 3) + 1);
  for (let i = 0; i < posts; i++) {
    const z = -depth / 2 + 0.2 + ((depth - 0.4) * i) / (posts - 1);
    for (const x of [-width / 2 + 0.15, width / 2 - 0.15]) {
      parts.push(
        part(
          new CylinderGeometry(0.12, 0.14, height + 2, 6).translate(x, height / 2 - 1, z),
          C.wet,
        ),
      );
    }
  }
  return parts;
}

function battlements(
  width: number,
  depth: number,
  y: number,
  merlon: number,
  color: number,
): PropPart[] {
  const parts: PropPart[] = [];
  const along = Math.max(2, Math.round(width / (merlon * 2)));
  for (let i = 0; i < along; i++) {
    const x = -width / 2 + (width * (i + 0.5)) / along;
    parts.push(
      box(
        merlon,
        merlon * 0.8,
        merlon * 0.6,
        x,
        y + merlon * 0.4,
        -depth / 2 + merlon * 0.3,
        color,
      ),
    );
    parts.push(
      box(merlon, merlon * 0.8, merlon * 0.6, x, y + merlon * 0.4, depth / 2 - merlon * 0.3, color),
    );
  }
  const across = Math.max(1, Math.round(depth / (merlon * 2)));
  for (let i = 0; i < across; i++) {
    const z = -depth / 2 + (depth * (i + 0.5)) / across;
    parts.push(
      box(
        merlon * 0.6,
        merlon * 0.8,
        merlon,
        -width / 2 + merlon * 0.3,
        y + merlon * 0.4,
        z,
        color,
      ),
    );
    parts.push(
      box(merlon * 0.6, merlon * 0.8, merlon, width / 2 - merlon * 0.3, y + merlon * 0.4, z, color),
    );
  }
  return parts;
}

function fortressTower(size: Size, index: number): PropPart[] {
  const { width, depth, height } = size;
  const parts: PropPart[] = [
    box(width * 1.1, height * 0.08, depth * 1.1, 0, height * 0.04, 0, C.stoneDark),
    box(width, height * 0.9, depth, 0, height * 0.45, 0, C.stone),
    box(
      width * 1.12,
      height * 0.05,
      depth * 1.12,
      0,
      height * 0.9 + height * 0.025,
      0,
      C.stoneDark,
    ),
    ...battlements(
      width * 1.12,
      depth * 1.12,
      height * 0.925,
      Math.min(width, depth) * 0.14,
      C.stoneDark,
    ),
  ];
  // Slit windows on all four faces, warm at night.
  const rows = Math.max(1, Math.floor(height / 4.5));
  for (let r = 0; r < rows; r++) {
    const y = height * (0.3 + (0.55 * (r + 0.5)) / rows);
    for (const [x, z, w, d] of [
      [0, depth / 2 + 0.01, 0.35, 0.05],
      [0, -depth / 2 - 0.01, 0.35, 0.05],
      [width / 2 + 0.01, 0, 0.05, 0.35],
      [-width / 2 - 0.01, 0, 0.05, 0.35],
    ] as const) {
      if (hash01(index, r * 4 + Math.round(x + z), 13) < 0.25) continue;
      parts.push(
        part(new BoxGeometry(w, 0.9, d).translate(x, y, z), 0x2a2420, {
          color: C.window,
          mode: 'night',
        }),
      );
    }
  }
  return parts;
}

function fortressWall(size: Size): PropPart[] {
  const { width, depth, height } = size;
  return [
    box(width, height, depth, 0, height / 2, 0, C.stone),
    box(width * 1.02, height * 0.06, depth * 1.15, 0, height, 0, C.stoneDark),
    ...battlements(width, depth * 1.15, height + height * 0.03, depth * 0.45, C.stoneDark).filter(
      (_, i, all) => i < all.length - 4,
    ),
  ];
}

function palisade(size: Size, index: number): PropPart[] {
  const { width, height } = size;
  const logs = Math.max(2, Math.round(width / 0.42));
  const parts: PropPart[] = [];
  for (let i = 0; i < logs; i++) {
    const x = -width / 2 + (width * (i + 0.5)) / logs;
    const h = height * (0.88 + hash01(index, i, 17) * 0.18);
    const r = 0.17 + hash01(index, i, 18) * 0.04;
    parts.push(
      part(
        new CylinderGeometry(r, r * 1.05, h * 0.86, 6).translate(x, (h * 0.86) / 2, 0),
        hash01(index, i, 19) < 0.5 ? C.log : C.woodDark,
      ),
    );
    parts.push(part(new ConeGeometry(r, h * 0.14, 6).translate(x, h * 0.86 + h * 0.07, 0), C.log));
  }
  parts.push(box(width, 0.14, 0.12, 0, height * 0.35, -0.2, C.woodDark));
  parts.push(box(width, 0.14, 0.12, 0, height * 0.7, -0.2, C.woodDark));
  return parts;
}

function campfire(size: Size): PropPart[] {
  const r = size.width / 2;
  const parts: PropPart[] = [];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    parts.push(
      part(
        new DodecahedronGeometry(r * 0.17, 0)
          .scale(1, 0.7, 1)
          .translate(Math.cos(a) * r * 0.78, r * 0.1, Math.sin(a) * r * 0.78),
        C.stoneDark,
      ),
    );
  }
  for (let i = 0; i < 4; i++) {
    const log = new CylinderGeometry(r * 0.08, r * 0.09, r * 1.2, 6);
    log
      .rotateZ(Math.PI / 2 - 0.45)
      .rotateY((i * Math.PI) / 2 + 0.4)
      .translate(0, r * 0.25, 0);
    parts.push(part(log, C.log));
  }
  parts.push(
    part(new CylinderGeometry(r * 0.45, r * 0.5, r * 0.06, 8).translate(0, r * 0.03, 0), C.ember, {
      color: C.ember,
      mode: 'flicker',
    }),
    part(
      new ConeGeometry(r * 0.32, size.height * 0.95, 6).translate(0, size.height * 0.5, 0),
      C.flame,
      { color: C.ember, mode: 'flicker' },
    ),
    part(
      new ConeGeometry(r * 0.18, size.height * 0.7, 5)
        .rotateY(0.5)
        .translate(r * 0.08, size.height * 0.42, -r * 0.05),
      C.flame,
      { color: C.flame, mode: 'flicker' },
    ),
  );
  return parts;
}

/**
 * Round 1 tent: a sagging canvas A-frame (both slopes subdivided, the canvas hangs between the
 * poles), double-sided with a darker inside, a closed back gable, two front flaps tied open, a
 * ridge pole, two poles, guy ropes with pegs and a ground cloth with a bedroll inside.
 */
function tent(size: Size, index: number): PropPart[] {
  const { width, depth, height } = size;
  const half = width / 2;
  const segments = 6;
  const sag = Math.min(height * 0.08, 0.18);
  const outside: number[] = [];
  // Round 2: the lowest band of the canvas is dusty and darker (a soiled hem, a tint gradient
  // instead of one flat colour), the ridge band sun-bleached.
  const hem: number[] = [];
  const ridge: number[] = [];
  const inside: number[] = [];
  // Slope point at s (0 = ground edge, 1 = ridge) and t (−1 back … 1 front) for side ±1.
  const at = (side: number, s: number, t: number): [number, number, number] => {
    const drop = sag * Math.sin(Math.PI * s) * (1 - t * t * 0.6);
    return [
      side * half * (1 - s) * (1 + 0.04 * Math.sin(Math.PI * s)),
      height * s - drop,
      (t * depth) / 2,
    ];
  };
  const quad = (list: number[], a: number[], b: number[], c: number[], d: number[]) => {
    list.push(...a, ...b, ...c, ...a, ...c, ...d);
  };
  for (const side of [-1, 1]) {
    for (let i = 0; i < segments; i++) {
      for (let k = 0; k < 2; k++) {
        const s0 = i / segments;
        const s1 = (i + 1) / segments;
        const t0 = k - 1;
        const t1 = k;
        const a = at(side, s0, t0);
        const b = at(side, s1, t0);
        const c = at(side, s1, t1);
        const d = at(side, s0, t1);
        const band = i < 2 ? hem : i >= segments - 1 ? ridge : outside;
        if (side < 0) {
          quad(band, d, c, b, a);
          quad(inside, a, b, c, d);
        } else {
          quad(band, a, b, c, d);
          quad(inside, d, c, b, a);
        }
      }
    }
  }
  // Back gable (closed) and its inside.
  const back = -depth / 2;
  outside.push(-half, 0, back, 0, height, back, half, 0, back);
  inside.push(half, 0, back, 0, height, back, -half, 0, back);
  const sheet = (list: number[]) => {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(list, 3));
    geometry.computeVertexNormals();
    return geometry;
  };
  const front = depth / 2;
  // Front flaps tied open: two triangles folded out to the sides.
  const flaps: number[] = [];
  for (const side of [-1, 1]) {
    const tip: [number, number, number] = [side * half * 0.95, height * 0.12, front + depth * 0.22];
    const edge: [number, number, number] = [side * half, 0, front];
    const top: [number, number, number] = [0, height, front];
    if (side < 0) flaps.push(...edge, ...tip, ...top, ...top, ...tip, ...edge);
    else flaps.push(...top, ...tip, ...edge, ...edge, ...tip, ...top);
  }
  const cloth = hash01(index, 0, 21) < 0.5 ? C.canvas : C.canvasDark;
  const shade = hash01(index, 0, 21) < 0.5 ? C.canvasDark : 0x7d6a4c;
  const clothColor = new Color(cloth);
  const parts: PropPart[] = [
    part(sheet(outside), cloth),
    part(sheet(hem), clothColor.clone().multiplyScalar(0.72).getHex()),
    part(sheet(ridge), clothColor.clone().lerp(new Color(0xf2ead8), 0.25).getHex()),
    part(sheet(inside), 0x4a3f30),
    part(sheet(flaps), shade),
    // Ridge pole, two poles and a ground cloth with a bedroll.
    part(
      new CylinderGeometry(0.045, 0.045, depth * 1.12, 5)
        .rotateX(Math.PI / 2)
        .translate(0, height + 0.02, 0),
      C.woodDark,
    ),
    part(
      new CylinderGeometry(0.05, 0.06, height * 1.06, 5).translate(0, height * 0.53, front + 0.04),
      C.woodDark,
    ),
    part(
      new CylinderGeometry(0.05, 0.06, height * 1.06, 5).translate(0, height * 0.53, back - 0.04),
      C.woodDark,
    ),
    box(width * 0.78, 0.03, depth * 0.95, 0, 0.015, 0, 0x5b4d3a),
    part(
      new CylinderGeometry(0.17, 0.17, width * 0.42, 7)
        .rotateZ(Math.PI / 2)
        .translate(-half * 0.25, 0.17, back * 0.45),
      hash01(index, 1, 21) < 0.5 ? 0x7a3b2e : 0x3d5560,
    ),
  ];
  // Guy ropes from the ridge ends down to pegs, front and back.
  for (const z of [front, back]) {
    for (const side of [-1, 1]) {
      const px = side * (half + 0.9);
      const pz = z + Math.sign(z) * 0.9;
      const dx = px;
      const dy = -height;
      const dz = pz - z;
      const length = Math.hypot(dx, dy, dz);
      const rope = new CylinderGeometry(0.012, 0.012, length, 3);
      // Orient the rope from the ridge end (0, height, z) to the peg (px, 0, pz).
      const yaw = Math.atan2(-dx, -dz);
      const pitch = Math.acos(-dy / length);
      rope.rotateX(pitch);
      rope.rotateY(yaw);
      rope.translate(dx / 2, height + dy / 2, z + dz / 2);
      parts.push(part(rope, 0xb7a98a));
      parts.push(box(0.06, 0.18, 0.06, px, 0.06, pz, C.woodDark));
    }
  }
  // Round 3: camp clutter beside the tent (the camps read empty): a stack of crates, a barrel
  // and a banner pole with a pennant, side and colour by index.
  const side = hash01(index, 2, 21) < 0.5 ? -1 : 1;
  const cx = side * (half + 1.3);
  parts.push(
    box(0.62, 0.55, 0.62, cx, 0.275, front - 0.2, C.wood),
    box(0.5, 0.42, 0.5, cx + side * 0.05, 0.76, front - 0.25, C.woodDark),
    box(0.62, 0.55, 0.62, cx + side * 0.05, 0.275, front - 0.95, C.wood),
    part(
      new CylinderGeometry(0.3, 0.27, 0.82, 9).translate(cx - side * 0.1, 0.41, back + 0.6),
      C.woodDark,
    ),
    part(
      new CylinderGeometry(0.31, 0.31, 0.05, 9).translate(cx - side * 0.1, 0.62, back + 0.6),
      0x5a5148,
    ),
  );
  if (hash01(index, 3, 21) < 0.6) {
    const poleX = -side * (half + 0.8);
    const poleZ = front + 0.6;
    const poleH = height * 1.9;
    parts.push(
      part(
        new CylinderGeometry(0.04, 0.05, poleH, 5).translate(poleX, poleH / 2, poleZ),
        C.woodDark,
      ),
      box(
        0.03,
        0.55,
        0.9,
        poleX,
        poleH - 0.4,
        poleZ + 0.47,
        hash01(index, 4, 21) < 0.5 ? 0x8c2f24 : 0x2f4f6b,
      ),
    );
  }
  return parts;
}

/** Primitives of an M6.2 prop model in its local space (null = not an M6.2 model). */
export function regionPropPrimitives(prop: MapProp, index: number, size: Size): PropPart[] | null {
  switch (prop.model) {
    case 'waystone':
      return waystone(size);
    case 'tree_giant':
      return giantFir(size, index);
    case 'ruin_arch':
      return ruinArch(size, index);
    case 'ruin_wall':
      return ruinWall(size, index);
    case 'ruin_column':
      return ruinColumn(size, index);
    case 'statue_stag':
      return statueStag(size);
    case 'standing_stone':
      return standingStone(size, index);
    case 'dock':
      return dock(size);
    case 'fortress_tower':
      return fortressTower(size, index);
    case 'fortress_wall':
      return fortressWall(size);
    case 'palisade':
      return palisade(size, index);
    case 'campfire':
      return campfire(size);
    case 'tent':
      return tent(size, index);
    case 'waterfall':
      // Drawn by waterfalls.ts (animated sheet, spray, mist).
      return [];
    default:
      return null;
  }
}

/** Models with a night light source (campfires; fortress windows glow without a real light). */
export const NIGHT_LIGHT_MODELS: ReadonlySet<PropModel> = new Set(['campfire']);
