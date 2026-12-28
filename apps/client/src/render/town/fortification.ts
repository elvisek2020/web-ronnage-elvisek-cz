/**
 * M6.3 town kit (docs/milestones/M6.3.md §5.1, §6.1): the walls of Kotvín. Curtain walls with a
 * corbelled parapet and covered stretches of wall walk, drum towers, three gatehouses, the quay and
 * the stone bridge of Zářečí. Local +z faces out of the town (to the sea), x runs along the wall.
 */
import type { PropModel } from '@ronnage/content-schema';
import type { KitWriter, Paint, V2, V3 } from './kit-writer';
import {
  anchor,
  archBand,
  archPoints,
  archTunnel,
  archedWall,
  bays,
  flag,
  gableRoof,
  onSide,
  paint,
  plateOf,
  shade,
  stringCourse,
  wallBanner,
  windowPart,
  type GateArms,
  type KitContext,
  type RoofShape,
} from './kit-parts';
import { cutRound, cutSolid } from './cutaway';
import { gardenWall } from './garden-wall';
import { lanternHead, wallLantern } from './lantern';
import { SIDES } from './town-plan';
import {
  BEACON_RED,
  FLAG_BLUE,
  FLAG_RED,
  GOLD,
  IRON,
  TOWN_BLUE,
  TRIM_STONE,
  WALL_STONE,
  WOOD,
  WOOD_DARK,
  WOOD_GREY,
  type RoofLook,
} from './town-palette';

const FORT: Partial<Record<PropModel, (context: KitContext) => void>> = {
  town_wall: townWall,
  round_tower: roundTower,
  town_gate: townGate,
  quay_wall: quayWall,
  dock: pier,
  bridge: stoneBridge,
  hedge: gardenWall,
  waystone: harbourWaystone,
};

export const isFortification = (model: PropModel): boolean => FORT[model] !== undefined;

export function buildFortification(context: KitContext): void {
  FORT[context.plan.prop.model]?.(context);
}

const rubble = paint('rubble', 0x8a8478);
const iron = paint('plaster', IRON);
const oak = paint('beam', WOOD_DARK);
const slit = paint('plaster', 0x1d1a18);

/** Height of the walk behind the parapet below the prop height, and the parapet's overhang (m). */
const WALK_DROP_M = 1.0;
const PARAPET_OUT_M = 0.34;
/** Width of a merlon plus the gap to the next one (m); merlons take 58 % of it. */
const MERLON_PITCH_M = 1.55;

function arrowSlit(w: KitWriter, x: number, y: number): void {
  w.panel(x - 0.3, x + 0.3, y - 0.2, y + 1.35, 0.03, paint('plaster', 0xb8b4aa));
  w.panel(x - 0.07, x + 0.07, y, y + 1.15, 0.05, slit);
  w.panel(x - 0.18, x + 0.18, y + 0.52, y + 0.64, 0.05, slit);
}

function townWall(context: KitContext): void {
  const { plan, w, far } = context;
  const { width, depth, height, hash } = plan;
  const hw = width / 2;
  const hd = depth / 2;
  const stone = paint('stone', shade(WALL_STONE, 0.96 + 0.08 * hash(1)));
  const walk = height - WALK_DROP_M;
  const bottom = -context.foundation - 0.3;
  const out = hd + PARAPET_OUT_M;
  w.panel(-hw, hw, 1.3, walk - 0.2, hd, stone, 1, 0.7);
  // Battered foot.
  w.quad(
    [-hw, bottom, hd + 0.5],
    [hw, bottom, hd + 0.5],
    [hw, 1.3, hd],
    [-hw, 1.3, hd],
    rubble,
    [0.8, 0.8, 1, 1],
  );
  cutSolid(w, hw, -hd, hd + 0.32, context.slope ?? 0);
  // Its ends show when the gate or the tower beside it gives way: closed masonry, not an open shell.
  w.box(-hw, hw, bottom, walk, -hd, hd, stone, 'rl', 0.8);
  w.box(-hw, hw, walk - 0.2, height - 0.1, out - 0.42, out, stone, 'rl', 0.8);
  // Inner face and the walk.
  onSide(w, 2, width, depth, () => {
    w.panel(-hw, hw, bottom, walk, 0, stone, 0.9, 0.85);
    if (far) return;
    stringCourse(w, -hw, hw, walk - 0.12, 0.18, 0.12, 0xb0aea6);
    // Buttress and a relieving arch per piece.
    const arch = archPoints(Math.min(width * 0.52, 5.4), 1.7, 3.5, 7);
    archBand(w, 0, 0, arch, 0.3, 0.09, paint('plaster', 0xb8b4aa));
    for (const s of [-1, 1]) {
      const x = s * (hw - 0.55);
      w.box(x - 0.42, x + 0.42, bottom, walk - 1.3, 0, 0.5, stone, 'rlf');
      w.quad(
        [x - 0.42, walk - 1.3, 0.5],
        [x + 0.42, walk - 1.3, 0.5],
        [x + 0.42, walk - 0.6, 0],
        [x - 0.42, walk - 0.6, 0],
        paint('plaster', 0xb0aea6),
      );
    }
  });
  w.quad(
    [-hw, walk, hd],
    [hw, walk, hd],
    [hw, walk, -hd],
    [-hw, walk, -hd],
    paint('rubble', 0x99917f),
    0.85,
  );
  // Parapet on corbels.
  const base = walk - 0.2;
  const inner = out - 0.42;
  w.panel(-hw, hw, base, height - 0.1, out, stone, 0.95);
  w.quad([-hw, base, hd], [hw, base, hd], [hw, base, out], [-hw, base, out], stone, 0.4);
  w.quad(
    [hw, walk, inner],
    [-hw, walk, inner],
    [-hw, height - 0.1, inner],
    [hw, height - 0.1, inner],
    stone,
    0.85,
  );
  w.quad(
    [-hw, height - 0.1, out],
    [hw, height - 0.1, out],
    [hw, height - 0.1, inner],
    [-hw, height - 0.1, inner],
    paint('plaster', 0xa9a8a2),
  );
  if (!far) {
    const corbels = Math.round(width / 0.78);
    const p = paint('plaster', 0xa9a8a2);
    for (const x of bays(hw, corbels)) {
      w.quad(
        [x - 0.13, base - 0.55, hd],
        [x + 0.13, base - 0.55, hd],
        [x + 0.13, base, out],
        [x - 0.13, base, out],
        p,
        [0.6, 0.6, 0.85, 0.85],
      );
      w.poly(
        [
          [x + 0.13, base - 0.55, hd],
          [x + 0.13, base, hd],
          [x + 0.13, base, out],
        ],
        p,
        0.7,
      );
      w.poly(
        [
          [x - 0.13, base, hd],
          [x - 0.13, base - 0.55, hd],
          [x - 0.13, base, out],
        ],
        p,
        0.7,
      );
    }
    for (const x of bays(hw, 2)) arrowSlit2(w, x, 2.2, hd);
  }
  // Every third piece carries a tiled roof over the walk, the others open battlements.
  const covered = hash(2) < 0.36 && width > 8;
  const merlons = Math.max(2, Math.round(width / MERLON_PITCH_M));
  const pitch = width / merlons;
  const top = height + 0.75;
  for (const x of bays(hw, merlons)) {
    const half = pitch * 0.29;
    w.box(x - half, x + half, height - 0.1, top, inner, out, stone, 'rltfk', 0.97);
    if (!far)
      w.box(
        x - half - 0.05,
        x + half + 0.05,
        top,
        top + 0.1,
        inner - 0.05,
        out + 0.06,
        paint('plaster', TRIM_STONE),
        'rltfk',
      );
  }
  if (!covered) return;
  const tiles = paint('tiles', hash(3) < 0.5 ? 0x9f6957 : 0x8b5f51);
  const y1 = height + 2.35;
  const y0 = height + 1.0;
  const yi = height + 1.25;
  const x0 = -hw + 0.15;
  const x1 = hw - 0.15;
  const ridge = 0.25;
  w.quad([x0, y0, out + 0.4], [x1, y0, out + 0.4], [x1, y1, ridge], [x0, y1, ridge], tiles);
  w.quad([x1, yi, -hd - 0.45], [x0, yi, -hd - 0.45], [x0, y1, ridge], [x1, y1, ridge], tiles);
  w.quad(
    [x1, y0 - 0.1, out + 0.4],
    [x0, y0 - 0.1, out + 0.4],
    [x0, y1 - 0.12, ridge],
    [x1, y1 - 0.12, ridge],
    paint('planks', WOOD_DARK),
    0.4,
  );
  w.quad(
    [x0, yi - 0.1, -hd - 0.45],
    [x1, yi - 0.1, -hd - 0.45],
    [x1, y1 - 0.12, ridge],
    [x0, y1 - 0.12, ridge],
    paint('planks', WOOD_DARK),
    0.4,
  );
  for (const x of [x0, x1]) {
    const ring: V3[] = [
      [x, y0, out + 0.35],
      [x, yi, -hd - 0.4],
      [x, y1, ridge],
    ];
    w.poly(x > 0 ? ring : [...ring].reverse(), paint('planks', WOOD_GREY), 0.9);
  }
  const posts = far ? 2 : 5;
  for (const x of bays(hw - 0.2, posts)) {
    w.box(x - 0.09, x + 0.09, walk, yi, -hd + 0.02, -hd + 0.2, oak, 'rlfk');
  }
  if (far) return;
  w.box(x0, x1, walk + 0.95, walk + 1.05, -hd + 0.06, -hd + 0.14, oak, 'fkt');
}

function arrowSlit2(w: KitWriter, x: number, y: number, z: number): void {
  w.at(0, 0, z, 0, () => arrowSlit(w, x, y));
}

/** Cone roof with flared eaves; returns the height of its tip. */
function coneRoof(
  w: KitWriter,
  r: number,
  y: number,
  rise: number,
  segments: number,
  look: RoofLook,
  far: boolean,
): number {
  w.revolve(
    [
      [r, y],
      [r * 0.74, y + rise * 0.2],
      [0, y + rise],
    ],
    segments,
    paint(look.layer, look.tint),
    { ao: (k, up) => (k === 0 && !up ? 0.9 : 1) },
  );
  if (!far)
    w.revolve(
      [
        [r - 0.7, y - 0.05],
        [r, y - 0.02],
      ],
      segments,
      paint('planks', WOOD_DARK),
      { ao: () => 0.35 },
    );
  return y + rise;
}

/** Shared by the corner towers and the gate drums. */
function drum(
  context: KitContext,
  r: number,
  height: number,
  options: { roof: RoofLook | null; rise: number; segments: number; flagCloth?: number },
): void {
  const { plan, w, moving, far } = context;
  const { hash } = plan;
  const segments = far ? Math.max(8, Math.round(options.segments * 0.6)) : options.segments;
  const stone = paint('stone', shade(WALL_STONE, 0.98 + 0.08 * hash(5)));
  const trim = paint('plaster', 0xb8b4aa);
  const neck = height - 1.9;
  const lip = r + 0.42;
  w.revolve(
    [
      [r + 0.45, -context.foundation - 0.3],
      [r, 1.5],
      [r, neck],
      [lip, neck + 0.65],
      [lip, height - 0.2],
    ],
    segments,
    (k) => (k === 0 ? rubble : k === 2 ? trim : stone),
    { ao: (k, up) => (k === 1 && up ? 0.72 : k === 2 ? (up ? 0.6 : 0.5) : 1) },
  );
  cutRound(w, r + 0.24, segments);
  if (!far) {
    w.revolve(
      [
        [r + 0.02, height * 0.45],
        [r + 0.13, height * 0.45 + 0.05],
        [r + 0.13, height * 0.45 + 0.25],
        [r + 0.02, height * 0.45 + 0.3],
      ],
      segments,
      trim,
    );
    // Corbel stones under the lip.
    const corbels = Math.round(r * 5);
    for (let i = 0; i < corbels; i++) {
      const a = (i / corbels) * Math.PI * 2;
      w.at(Math.sin(a) * r, 0, Math.cos(a) * r, a, () =>
        w.box(-0.12, 0.12, neck - 0.3, neck + 0.62, -0.1, 0.4, trim, 'rlfb', 0.8),
      );
    }
    for (const a of [-0.9, 0.05, 1.0, Math.PI]) {
      w.at(Math.sin(a) * (r + 0.01), 0, Math.cos(a) * (r + 0.01), a, () =>
        arrowSlit(w, 0, a === 0.05 ? height * 0.52 : 2.6),
      );
    }
  }
  const walk = height - 0.75;
  w.poly(
    Array.from({ length: segments }, (_, i): V3 => {
      const a = (i / segments) * Math.PI * 2;
      return [Math.sin(a) * (lip - 0.05), walk, Math.cos(a) * (lip - 0.05)];
    }),
    paint('planks', WOOD_GREY),
    0.6,
  );
  const merlons = Math.max(6, Math.round((lip * 2 * Math.PI) / 1.75));
  for (let i = 0; i < merlons; i++) {
    const a = ((i + 0.5) / merlons) * Math.PI * 2;
    const half = ((lip * Math.PI) / merlons) * 0.58;
    w.at(Math.sin(a) * lip, 0, Math.cos(a) * lip, a, () => {
      w.box(-half, half, height - 0.45, height + 0.8, -0.42, 0.03, stone, 'rltfk');
      if (!far)
        w.box(
          -half - 0.05,
          half + 0.05,
          height + 0.8,
          height + 0.9,
          -0.47,
          0.08,
          paint('plaster', TRIM_STONE),
          'rltfk',
        );
    });
  }
  let tip = height + 0.8;
  if (options.roof) {
    // Timber lantern under the cone, so the battlements stay open.
    const inner = lip - 0.62;
    w.revolve(
      [
        [inner, walk],
        [inner, height + 1.5],
      ],
      Math.max(8, Math.round(segments / 2)),
      paint('planks', WOOD_GREY),
      { facets: true, ao: (_, up) => (up ? 0.45 : 0.9) },
    );
    tip = coneRoof(w, lip + 0.35, height + 1.2, options.rise, segments, options.roof, far);
    if (!far)
      w.at(0, tip - 0.3, 0, 0, () =>
        w.revolve(
          [
            [0.12, 0],
            [0.07, 0.5],
            [0.18, 0.65],
            [0, 1.1],
          ],
          5,
          paint('plaster', GOLD, 'metal'),
        ),
      );
  } else if (!far) {
    // Watch fire basket.
    w.revolve(
      [
        [0.15, walk],
        [0.15, height + 0.3],
        [0.45, height + 0.7],
      ],
      6,
      iron,
    );
  }
  if (moving && options.flagCloth !== undefined)
    flag(moving, 0, tip - 0.3, 0, options.roof ? 3.0 : 4.2, options.flagCloth, hash(8) * 6);
}

function roundTower(context: KitContext): void {
  const { plan, w, far } = context;
  const { hash } = plan;
  const r = plan.width / 2;
  const roofed = hash(1) < 0.68;
  drum(context, r - 0.12, plan.height, {
    roof: roofed
      ? hash(2) < 0.62
        ? { tint: 0x64707c, layer: 'slate' }
        : { tint: 0xa8705d, layer: 'tiles' }
      : null,
    rise: 5.4 + 1.4 * hash(3),
    segments: 22,
    ...(hash(4) < 0.6 || !roofed ? { flagCloth: hash(6) < 0.7 ? FLAG_BLUE : FLAG_RED } : {}),
  });
  if (!far) {
    for (const a of [Math.PI * 0.75, -Math.PI * 0.4]) {
      w.at(Math.sin(a) * (r - 0.1), 0, Math.cos(a) * (r - 0.1), a, () =>
        windowPart(w, 0, 5.3, 0.6, 1.0, { frame: WOOD_DARK, light: hash(7), stone: true }),
      );
    }
  }
}

const KOTVIN: GateArms = {
  sign: anchor,
  shield: TOWN_BLUE,
  banners: [BEACON_RED, TOWN_BLUE],
  flags: [FLAG_RED, FLAG_BLUE],
  roof: { tint: 0x9f6957, layer: 'tiles' },
  lamps: true,
};

function townGate(context: KitContext): void {
  const { plan, w, moving, far, arms = KOTVIN } = context;
  const { width, height, hash } = plan;
  /** Where nobody lights the lanterns nobody sits behind the windows. */
  const lit = (light: number) => (arms.lamps ? light : 1);
  const centre = width / 2 + 1;
  const stone = paint('stone', shade(WALL_STONE, 1.02));
  const trim = paint('plaster', TRIM_STONE);
  const clear = width - 2;
  const zf = 1.75;
  const deck = height - 1.0;
  const arch = archPoints(clear - 0.5, 2.9, 5.35, far ? 6 : 12);
  const half = clear / 2 + 0.5;
  for (const side of [0, 2] as const) {
    w.at(0, 0, 0, side === 0 ? 0 : Math.PI, () => {
      archedWall(w, -half, half, 0, deck, zf, [{ x: 0, outline: arch }], stone, 0.75);
      if (!far) {
        w.at(0, 0, zf, 0, () => {
          archBand(w, 0, 0, arch, 0.42, 0.12, trim);
          archBand(
            w,
            0,
            0,
            archPoints(clear + 0.1, 2.9, 5.65, 12),
            0.16,
            0.2,
            paint('plaster', 0xa9a8a2),
          );
          stringCourse(w, -half, half, 6.35, 0.22, 0.16);
        });
        // The arms of the town.
        w.poly(
          [
            [-0.72, 6.2, zf + 0.22],
            [0, 5.35, zf + 0.22],
            [0.72, 6.2, zf + 0.22],
            [0.72, 7.55, zf + 0.22],
            [-0.72, 7.55, zf + 0.22],
          ],
          paint('plaster', arms.shield),
        );
        for (const x of [-2.3, 2.3]) {
          w.at(0, 0, zf, 0, () =>
            windowPart(w, x, 6.7, 0.75, 1.05, { frame: WOOD_DARK, light: lit(0.02), stone: true }),
          );
        }
        for (const x of arms.lamps ? [-clear / 2 + 0.15, clear / 2 - 0.15] : [])
          w.at(x, 0, zf + 0.42, 0, () => wallLantern(w, 0, 2.42));
      }
      arms.sign(w, 0, 6.55, zf + 0.26, 1.25, paint('plaster', GOLD, 'metal'));
      // Parapet.
      const out = zf + 0.3;
      w.box(-half, half, deck - 0.1, height + 0.05, zf - 0.15, out, stone, 'tfb', 0.95);
      for (const x of bays(half, Math.round((half * 2) / 1.5)))
        w.box(x - 0.42, x + 0.42, height + 0.05, height + 0.85, zf - 0.15, out, stone, 'rltfk');
    });
  }
  archTunnel(w, 0, 0, arch, -zf, zf, stone, 0.5);
  // The piers beside the passage; the passage itself stays the street.
  const pier = clear / 2 - 0.25;
  cutSolid(w, half, -zf, zf, 0, pier);
  cutSolid(w, -pier, -zf, zf, 0, -half);
  w.quad(
    [-half, deck, zf],
    [half, deck, zf],
    [half, deck, -zf],
    [-half, deck, -zf],
    paint('planks', WOOD_GREY),
    0.8,
  );
  // Raised portcullis with its spikes showing.
  if (!far) {
    const bars = 13;
    for (let i = 0; i < bars; i++) {
      const x = -clear / 2 + 0.4 + ((clear - 0.8) * i) / (bars - 1);
      w.box(x - 0.05, x + 0.05, 3.75, 6, 0.75, 0.85, iron, 'rlfk');
      w.poly(
        [
          [x - 0.05, 3.75, 0.85],
          [x, 3.5, 0.8],
          [x + 0.05, 3.75, 0.85],
        ],
        iron,
      );
    }
    for (const y of [3.95, 4.55, 5.1])
      w.box(-clear / 2 + 0.3, clear / 2 - 0.3, y, y + 0.1, 0.76, 0.88, iron, 'tbfk');
    // Gate leaves folded against the passage.
    for (const s of [-1, 1]) {
      const x = s * (clear / 2 - 0.3);
      w.box(x - 0.07, x + 0.07, 0.05, 3.0, -1.6, 0.55, paint('planks', 0x5b4636), 'rltfk', 0.85);
    }
  }
  // Gatehouse with a steep roof between the drums.
  const roof: RoofShape = {
    half: half - 1.1,
    span: 1.35,
    y: height + 1.9,
    rise: 2.5,
    eave: 0.45,
    verge: [0.4, 0.4],
    hip: [0.55, 0.55],
    sag: 0.08,
    look: arms.roof,
    board: WOOD_DARK,
  };
  for (const side of SIDES) {
    const h = side % 2 === 0 ? roof.half : roof.span;
    onSide(w, side, roof.half * 2, roof.span * 2, () => {
      w.panel(
        -h,
        h,
        deck,
        side % 2 === 0 ? plateOf(roof) : roof.y,
        0,
        paint('planks', WOOD),
        0.85,
        0.7,
      );
      if (side % 2 === 0)
        for (const x of [-1.3, 0, 1.3])
          windowPart(w, x, height + 0.75, 0.7, 0.85, { frame: WOOD_DARK, light: lit(0.05) }, far);
      else
        w.poly(
          [
            [-h, roof.y, 0],
            [h, roof.y, 0],
            [h * 0.55, roof.y + roof.rise * 0.45, 0],
            [-h * 0.55, roof.y + roof.rise * 0.45, 0],
          ],
          paint('planks', WOOD),
          0.8,
        );
    });
  }
  gableRoof(w, roof, far);
  for (const s of [-1, 1]) {
    const draw = () => {
      drum(
        { ...context, plan: { ...plan, hash: (k) => hash(k + (s > 0 ? 50 : 0)) } },
        1.95,
        height + 1.6,
        {
          roof: { tint: 0x64707c, layer: 'slate' },
          rise: 4.6,
          segments: 16,
          flagCloth: arms.flags[s > 0 ? 1 : 0],
        },
      );
      if (!far)
        for (const yaw of [0, Math.PI])
          w.at(0, 0, yaw === 0 ? 1.95 : -1.95, yaw, () =>
            windowPart(w, 0, 7.0, 0.55, 0.95, { frame: WOOD_DARK, light: lit(0.3), stone: true }),
          );
      if (moving) wallBanner2(moving, height * 0.7, arms.banners[s > 0 ? 1 : 0], s, arms.sign);
    };
    const saved = moving;
    if (saved) saved.at(s * centre, 0, 0, 0, () => w.at(s * centre, 0, 0, 0, draw));
    else w.at(s * centre, 0, 0, 0, draw);
  }
}

/** Banners on the outer and the town side of a gate drum. */
function wallBanner2(
  moving: KitWriter,
  top: number,
  cloth: number,
  phase: number,
  sign: GateArms['sign'],
): void {
  const r = 1.95;
  for (const yaw of [0, Math.PI]) {
    moving.at(0, 0, yaw === 0 ? r : -r, yaw, () =>
      wallBanner(moving, 0, top, 1.15, 3.1, cloth, phase + yaw, sign),
    );
  }
}

/** The quay hangs from the street (local y = 0) down into the harbour. */
function quayWall(context: KitContext): void {
  if (context.plan.prop.style === 'timber') {
    pierEdge(context);
    return;
  }
  const { plan, w, far } = context;
  const { width, depth, height, hash } = plan;
  const hw = width / 2;
  const hd = depth / 2;
  const bottom = -height;
  // The tide mark ends below the coping, also on a low pier just above the water.
  const tide = Math.min(Math.max(-context.waterDrop + 0.32, bottom + 0.4), -0.26);
  const stone = paint('stone', shade(0xa4a39d, 0.96 + 0.08 * hash(1)));
  const slime = paint('stone', 0x57604a);
  const coping = paint('plaster', 0xb6b2a8);
  // Broad coping stones, a hand above the pavement.
  const slabs = far ? 1 : Math.round(width / 1.6);
  for (const x of bays(hw, slabs)) {
    const half = width / slabs / 2;
    const h = far ? 0.14 : 0.12 + 0.03 * hash(20 + Math.round(x * 3));
    w.box(
      x - half + 0.01,
      x + half - 0.01,
      -0.22,
      h,
      -hd,
      hd + 0.12,
      { ...coping, tint: shade(coping.tint, 0.94 + 0.1 * hash(40 + Math.round(x * 3))) },
      'rltfkb',
    );
  }
  w.panel(-hw, hw, tide, -0.2, hd, stone, 0.95, 0.75);
  w.panel(-hw, hw, bottom, tide, hd, slime, 0.6, 0.9);
  // Ends beside the piers.
  w.box(-hw, hw, bottom, -0.26, -hd, hd, stone, 'rl', 0.8);
  if (far) return;
  const fender = paint('beam', 0x5b4a3a);
  for (const x of bays(hw, Math.max(2, Math.round(width / 3.2)))) {
    w.box(x - 0.15, x + 0.15, bottom, 0.42, hd + 0.02, hd + 0.34, fender, 'rltfk');
    w.box(x - 0.18, x + 0.18, 0.3, 0.36, hd, hd + 0.37, iron, 'rlf');
    // Rope wound round the post.
    w.box(x - 0.18, x + 0.18, -0.2, -0.02, hd, hd + 0.38, paint('plaster', 0xb49a6a), 'rlftb');
  }
  if (hash(2) < 0.45) {
    const x = (hash(3) - 0.5) * hw;
    for (const s of [-0.25, 0.25])
      w.box(x + s - 0.03, x + s + 0.03, bottom, 0.1, hd + 0.05, hd + 0.12, iron, 'rlf');
    for (let y = -0.35; y > bottom + 0.3; y -= 0.34)
      w.box(x - 0.25, x + 0.25, y, y + 0.05, hd + 0.06, hd + 0.12, iron, 'tf');
  }
  // A mooring ring.
  const rx = (hash(4) - 0.5) * width * 0.7;
  w.poly(
    Array.from({ length: 8 }, (_, i): V3 => [
      rx + Math.cos((i / 8) * 6.283) * 0.2,
      -0.75 + Math.sin((i / 8) * 6.283) * 0.2,
      hd + 0.05,
    ]),
    iron,
  );
}

/** Strokes of a rune in a box of ±1 (x0, y0, x1, y1); own signs, read from the foot up. */
const RUNES: readonly (readonly (readonly [number, number, number, number])[])[] = [
  [
    [0, -1, 0, 1],
    [0, 1, 0.8, 0.45],
    [0, 0.35, 0.8, -0.2],
  ],
  [
    [-0.6, -1, -0.6, 1],
    [0.6, -1, 0.6, 1],
    [-0.6, 0.6, 0.6, -0.3],
  ],
  [
    [0, -1, 0, 1],
    [-0.7, 0.3, 0, 1],
    [0.7, 0.3, 0, 1],
  ],
  [
    [-0.6, -1, 0.6, 1],
    [0.6, -1, -0.6, 1],
    [-0.6, 0, 0.6, 0],
  ],
];
const RUNE_TINT = 0x37d6c2;

/** The waystone of Kotvín: two round steps, a moulded plinth and a tapered stone with lit runes. */
function harbourWaystone(context: KitContext): void {
  const { plan, w, far } = context;
  const { width, height, hash } = plan;
  const segments = far ? 10 : 24;
  const steps = [
    [width * 0.98, 0.15],
    [width * 0.74, 0.3],
  ] as const;
  steps.forEach(([r, top], k) => {
    w.revolve(
      [
        [r + 0.02, k === 0 ? -context.foundation - 0.2 : top - 0.15],
        [r, top],
      ],
      segments,
      paint('stone', 0xa8a296),
      { ao: (_, up) => (up ? 1 : 0.7) },
    );
    w.poly(
      Array.from({ length: segments }, (_, i): V3 => {
        const a = (i / segments) * Math.PI * 2;
        return [Math.sin(a) * r, top - 0.012, Math.cos(a) * r];
      }),
      paint('plaster', 0x4e4a43),
      0.7,
    );
    // Wedge stones over it, a dark joint between them.
    const stones = far ? 5 : 12;
    const inner = k === 0 ? width * 0.7 : width * 0.3;
    for (let i = 0; i < stones; i++) {
      const a = ((i + k * 0.5) / stones) * Math.PI * 2;
      const b = ((i + 1 + k * 0.5) / stones) * Math.PI * 2 - (far ? 0 : 0.02);
      const m = (a + b) / 2;
      const at = (t: number, q: number): V3 => [Math.sin(t) * q, top, Math.cos(t) * q];
      w.poly(
        [at(a, inner), at(a, r), at(m, r), at(b, r), at(b, inner)],
        paint('plaster', shade(0xb4aea1, 0.84 + 0.26 * hash(30 + k * 20 + i))),
        [0.6, 1, 1, 1, 0.6],
      );
    }
  });
  const stone = paint('plaster', 0x9e988b);
  const pale = paint('plaster', 0xbdb7a9);
  const q = width * 0.3;
  w.box(-q, q, 0.28, 0.62, -q, q, stone, 'rlfk', 0.85);
  w.box(-q - 0.06, q + 0.06, 0.62, 0.72, -q - 0.06, q + 0.06, pale, 'rltbfk');
  const y0 = 0.72;
  const y1 = height - 0.5;
  const half = (y: number) => width * (0.25 - 0.08 * ((y - y0) / (y1 - y0)));
  // Tapered shaft with chamfered edges.
  const corner = (y: number, i: number): V3 => {
    const h = half(y);
    const c = h * 0.72;
    return (
      [
        [c, y, h],
        [h, y, c],
        [h, y, -c],
        [c, y, -h],
        [-c, y, -h],
        [-h, y, -c],
        [-h, y, c],
        [-c, y, h],
      ] as const
    )[i % 8] as V3;
  };
  for (let i = 0; i < 8; i++)
    w.quad(
      corner(y0, i),
      corner(y0, i + 1),
      corner(y1, i + 1),
      corner(y1, i),
      i % 2 ? stone : pale,
      [0.72, 0.72, 1, 1],
    );
  const cap = half(y1) + 0.05;
  w.box(-cap, cap, y1, y1 + 0.1, -cap, cap, pale, 'rltbfk');
  const rune = paint('plaster', RUNE_TINT, 'lamp', 0.25);
  w.at(0, y1 + 0.08, 0, Math.PI / 4, () =>
    w.revolve(
      [
        [0.02, 0],
        [0.13, 0.16],
        [0, 0.42],
      ],
      4,
      rune,
      { facets: true },
    ),
  );
  w.detail(() => {
    for (const side of SIDES) {
      w.at(0, 0, 0, (side * Math.PI) / 2, () => {
        const count = far ? 2 : 4;
        for (let i = 0; i < count; i++) {
          const y = y0 + 0.4 + ((y1 - y0 - 0.72) * i) / (count - 1);
          // The face leans back: every rune lies just before it.
          const z = half(y - 0.14) + 0.006;
          for (const [ax, ay, bx, by] of RUNES[(i + side) % RUNES.length] ?? [])
            w.strut(ax * 0.12, y + ay * 0.13, bx * 0.12, y + by * 0.13, 0.03, z, 0.006, rune);
        }
      });
    }
  });
}

/** Height of the pier planks above the walkable ground (m). */
const PLANKS_Y = 0.06;
const PLANK_M = 0.28;

/** Planks across a strip along z: a tint, a gap and a level of its own for every board. */
function boards(
  w: KitWriter,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  y: number,
  hash: (salt: number) => number,
  far: boolean,
): void {
  const count = Math.max(1, Math.round((z1 - z0) / (far ? 1.4 : PLANK_M)));
  const pitch = (z1 - z0) / count;
  for (let i = 0; i < count; i++) {
    const r = hash(600 + i);
    const tone = 0.78 + 0.34 * r;
    const p = paint('beam', shade(i % 7 === 3 ? 0x8a7a66 : 0x97806a, tone));
    const gap = far ? 0 : 0.008 + 0.016 * hash(900 + i);
    const top = y + (far ? 0 : 0.014 * hash(1200 + i));
    const a = z0 + i * pitch + gap;
    const b = z0 + (i + 1) * pitch - gap;
    const jut = far ? 0 : 0.05 * hash(1500 + i);
    const u = r * 5.3;
    const v = hash(1800 + i) * 0.7;
    // The grain runs along the board; its ends are trodden and grey.
    w.quad(
      [x0 - jut, top, b],
      [x1 + jut, top, b],
      [x1 + jut, top, a],
      [x0 - jut, top, a],
      p,
      [0.86, 0.86, 1, 1],
      [
        [u, v],
        [u + (x1 - x0) / 1.8, v],
        [u + (x1 - x0) / 1.8, v + 0.22],
        [u, v + 0.22],
      ],
    );
    if (far) continue;
    w.quad(
      [x0 - jut, y - 0.04, b],
      [x1 + jut, y - 0.04, b],
      [x1 + jut, top, b],
      [x0 - jut, top, b],
      { ...p, param: 0.3 },
      0.55,
    );
  }
}

/** Planked deck of a harbour pier: `width` across, `depth` along it. */
function pier(context: KitContext): void {
  const { plan, w, far } = context;
  const hw = plan.width / 2;
  const hd = plan.depth / 2;
  // Dark between the boards, not the ground below.
  w.quad(
    [-hw, 0.025, hd],
    [hw, 0.025, hd],
    [hw, 0.025, -hd],
    [-hw, 0.025, -hd],
    paint('beam', 0x2a211a, 'solid', 0.5),
    0.6,
  );
  w.detail(() => boards(w, -hw, hw, -hd, hd, PLANKS_Y, plan.hash, far));
  if (far) return;
  // Two rows of nails over the bearers, in one strip each: a nail per board would cost thousands.
  w.detail(() => {
    const count = Math.round(plan.depth / PLANK_M);
    const pitch = plan.depth / count;
    for (const x of [-hw + 0.45, 0, hw - 0.45]) {
      for (let i = 0; i < count; i++) {
        const z = -hd + (i + 0.5) * pitch;
        const y = PLANKS_Y + 0.017;
        w.quad(
          [x - 0.018, y, z + 0.018],
          [x + 0.018, y, z + 0.018],
          [x + 0.018, y, z - 0.018],
          [x - 0.018, y, z - 0.018],
          paint('plaster', 0x2c2724),
        );
      }
    }
  });
}

/** The timber edge of a pier on its blocked footing: walkway, edge beam, sheeting, round pilings. */
function pierEdge(context: KitContext): void {
  const { plan, w, far } = context;
  const { width, depth, height, hash } = plan;
  const hw = width / 2;
  const hd = depth / 2;
  const bottom = -height;
  const wet = paint('planks', 0x4d4034);
  const tar = paint('beam', 0x5c4a3a);
  // Boards run on over the footing, a step higher; the edge beam closes them.
  const top = 0.12;
  w.quad([-hw, 0.09, hd], [hw, 0.09, hd], [hw, 0.09, -hd], [-hw, 0.09, -hd], tar, 0.5);
  w.detail(() => {
    const rows = far ? 1 : 3;
    for (let i = 0; i < rows; i++) {
      const z0 = -hd + ((depth - 0.34) * i) / rows + (far ? 0 : 0.012);
      const z1 = -hd + ((depth - 0.34) * (i + 1)) / rows - (far ? 0 : 0.012);
      const p = paint('beam', shade(0x97806a, 0.82 + 0.3 * hash(30 + i)));
      const u = hash(40 + i) * 4;
      w.quad([-hw, top, z1], [hw, top, z1], [hw, top, z0], [-hw, top, z0], p, 1, [
        [u, 0.1 + 0.2 * i],
        [u + width / 1.8, 0.1 + 0.2 * i],
        [u + width / 1.8, 0.32 + 0.2 * i],
        [u, 0.32 + 0.2 * i],
      ]);
    }
  });
  w.box(-hw, hw, -0.2, 0.09, -hd, -hd + 0.02, tar, 'k', 0.7);
  w.box(-hw, hw, -0.24, 0.26, hd - 0.34, hd + 0.02, tar, 'rltfk');
  w.panel(-hw, hw, bottom, -0.2, hd - 0.06, wet, 0.5, 0.75);
  w.box(-hw, hw, bottom, 0.09, -hd, hd - 0.06, wet, 'rl', 0.6);
  // Pilings, every one a little different; ropes and iron rings on some.
  const posts = Math.max(2, Math.round(width / (far ? 4.4 : 2.9)));
  bays(hw, posts).forEach((x, i) => {
    const h = 0.55 + 0.35 * hash(50 + i);
    const r = 0.17 + 0.04 * hash(60 + i);
    const bark = paint('beam', shade(0x6b5847, 0.85 + 0.3 * hash(70 + i)));
    w.at(x + (hash(80 + i) - 0.5) * 0.4, 0, hd + 0.1, hash(90 + i), () => {
      w.revolve(
        [
          [r * 1.1, bottom],
          [r, h],
        ],
        far ? 5 : 8,
        bark,
        { ao: (_, up) => (up ? 1 : 0.45) },
      );
      w.revolve(
        [
          [r, h],
          [0, h + 0.05],
        ],
        far ? 5 : 8,
        paint('beam', 0x9b8d7a),
      );
      if (far) return;
      w.revolve(
        [
          [r + 0.02, h - 0.24],
          [r + 0.025, h - 0.14],
        ],
        8,
        iron,
      );
      if (i + 1 < posts && hash(110 + i) < 0.5) {
        // A slack line to the next piling.
        const reach = (hw * 2) / posts;
        const rope = paint('plaster', 0xb89c6a);
        const at = (t: number): V2 => [reach * t, 0.42 - Math.sin(t * Math.PI) * 0.3];
        w.at(0, 0, 0, -hash(90 + i), () => {
          for (let k = 0; k < 5; k++) {
            const [ax, ay] = at(k / 5);
            const [bx, by] = at((k + 1) / 5);
            for (const z of [-0.025, 0.025]) {
              const q: V3[] = [
                [ax, ay - 0.03, z],
                [bx, by - 0.03, z],
                [bx, by + 0.03, z],
                [ax, ay + 0.03, z],
              ];
              w.poly(z > 0 ? q : q.reverse(), rope);
            }
            w.quad(
              [ax, ay + 0.03, 0.025],
              [bx, by + 0.03, 0.025],
              [bx, by + 0.03, -0.025],
              [ax, ay + 0.03, -0.025],
              rope,
            );
          }
        });
      }
      if (hash(100 + i) < 0.55) {
        for (let k = 0; k < 3; k++) {
          const y = 0.28 + k * 0.075;
          w.revolve(
            [
              [r + 0.01, y - 0.035],
              [r + 0.055, y],
              [r + 0.01, y + 0.035],
            ],
            7,
            paint('plaster', k % 2 ? 0xb89c6a : 0xc7ad7c),
          );
        }
      }
    });
  });
}

/** Three-arched bridge: `width` along the road, deck at local y ≈ 0.1. */
function stoneBridge(context: KitContext): void {
  const { plan, w, far } = context;
  const { width, depth, height } = plan;
  const hw = width / 2;
  const hd = depth / 2;
  const stone = paint('stone', 0xaaa79e);
  const trim = paint('plaster', TRIM_STONE);
  const bottom = -Math.max(3.4, context.foundation + 0.6);
  const spanM = (width - 5.2) / 3;
  const arches: { x: number; outline: V2[] }[] = [];
  const pitch = spanM + 1.0;
  const water = Math.max(-context.waterDrop, bottom + 0.6);
  // Springs just above the water; the middle arch is the widest and highest.
  for (const i of [-1, 0, 1]) {
    const span = i === 0 ? spanM + 0.7 : spanM - 0.35;
    // The crown stays under the deck; on high water the springs drown instead.
    const crown = (i === 0 ? -0.34 : -0.5) - bottom;
    const spring = Math.max(Math.min(water + 0.1 - bottom, crown - 0.9), 0.1);
    arches.push({ x: i * pitch, outline: archPoints(span, spring, crown, far ? 5 : 10) });
  }
  // The parapets rise towards the middle.
  const rise = (x: number) => 0.35 * (1 - (x / hw) ** 2);
  for (const side of [0, 2] as const) {
    w.at(0, 0, 0, side === 0 ? 0 : Math.PI, () => {
      w.at(0, bottom, 0, 0, () =>
        archedWall(w, -hw - 0.6, hw + 0.6, 0, 0.1 - bottom, hd, arches, stone, 0.85),
      );
      const z0 = hd - 0.4;
      const z1 = hd + 0.1;
      const steps = far ? 4 : 10;
      for (let i = 0; i < steps; i++) {
        const a = -hw - 0.6 + ((width + 1.2) * i) / steps;
        const b = -hw - 0.6 + ((width + 1.2) * (i + 1)) / steps;
        const ha = height * 0.72 + rise(a);
        const hb = height * 0.72 + rise(b);
        w.quad([a, 0.06, z1], [b, 0.06, z1], [b, hb, z1], [a, ha, z1], stone, [0.85, 0.85, 1, 1]);
        w.quad([b, 0.06, z0], [a, 0.06, z0], [a, ha, z0], [b, hb, z0], stone, [0.8, 0.8, 1, 1]);
        // Coping.
        w.quad(
          [a, ha + 0.16, z1 + 0.09],
          [b, hb + 0.16, z1 + 0.09],
          [b, hb + 0.16, z0 - 0.09],
          [a, ha + 0.16, z0 - 0.09],
          trim,
        );
        w.quad(
          [a, ha, z1 + 0.09],
          [b, hb, z1 + 0.09],
          [b, hb + 0.16, z1 + 0.09],
          [a, ha + 0.16, z1 + 0.09],
          trim,
          0.95,
        );
        w.quad(
          [b, hb, z0 - 0.09],
          [a, ha, z0 - 0.09],
          [a, ha + 0.16, z0 - 0.09],
          [b, hb + 0.16, z0 - 0.09],
          trim,
          0.9,
        );
      }
      for (const x of [-hw - 0.6, hw + 0.6]) {
        w.box(x - 0.42, x + 0.42, -0.2, height + 0.25, hd - 0.55, hd + 0.25, stone, 'rlfk');
        w.at(x, 0, hd - 0.15, Math.PI / 4, () =>
          w.revolve(
            [
              [0.68, height + 0.25],
              [0.62, height + 0.4],
              [0, height + 0.85],
            ],
            4,
            trim,
            { facets: true },
          ),
        );
      }
      // The river stands high under the flat deck: rings and shaded crowns run on over the parapet,
      // so the arches read from the banks. They lie on its outer face, nothing opens above the deck.
      w.detail(() => {
        for (const arch of arches) {
          const half = (arch.outline.at(-1) as V2)[0];
          const foot = Math.max(water, bottom);
          const crown = Math.min(height * 0.72 + rise(arch.x) - 0.2, 0.8);
          const ring = archPoints(
            half * 2,
            Math.max(-0.35 - foot, 0.05),
            crown - foot,
            far ? 6 : 12,
          );
          w.at(arch.x, foot, z1 + 0.012, 0, () => {
            w.poly(
              [...ring].reverse().map(([px, py]): V3 => [px, py, 0]),
              paint('stone', 0x4a4944),
              [...ring].reverse().map(([, py]) => (py > crown - foot - 0.5 ? 0.45 : 0.75)),
            );
            if (!far) archBand(w, 0, 0, ring, 0.3, 0.12, trim);
          });
        }
      });
      if (far) return;
      // Kerb along the roadway and a lantern on every end pillar (its light: `town-lights.ts`).
      const kerb = Math.round(width / 1.3);
      for (let i = 0; i < kerb; i++) {
        const x0 = -hw - 0.1 + ((width + 0.2) * i) / kerb;
        const x1 = -hw - 0.1 + ((width + 0.2) * (i + 1)) / kerb - 0.03;
        w.box(
          x0,
          x1,
          0.08,
          0.24,
          z0 - 0.42,
          z0 + 0.02,
          paint('plaster', shade(0xbdb8ac, 0.92 + 0.12 * plan.hash(20 + i))),
          'rltk',
        );
      }
      for (const x of [-hw - 0.6, hw + 0.6]) pillarLantern(w, x, height + 0.78, hd - 0.15);
      // Cutwaters.
      for (const x of [-pitch / 2, pitch / 2]) {
        const top = Math.min(water + 1.1, -0.2);
        const a: V3 = [x - 0.75, bottom, hd];
        const b: V3 = [x, bottom, hd + 1.1];
        const c: V3 = [x + 0.75, bottom, hd];
        const up = (p: V3): V3 => [p[0], top, p[2]];
        w.quad(a, b, up(b), up(a), stone, [0.6, 0.6, 1, 1]);
        w.quad(b, c, up(c), up(b), stone, [0.6, 0.6, 1, 1]);
        w.poly([up(a), up(b), [x, top + 0.6, hd]], trim);
        w.poly([up(b), up(c), [x, top + 0.6, hd]], trim);
      }
    });
  }
  for (const arch of arches) archTunnel(w, arch.x, bottom, arch.outline, -hd, hd, stone, 0.5);
  // The cobbles of the town at the scale of the streets (`tex_paving`, 3 m).
  const deck: Paint = paint('rubble', far ? 0xa3a19b : 0xb3b2b0);
  const [u, v] = [(hw + 0.6) / 3, (hd - 0.4) / 3];
  w.quad(
    [-hw - 0.6, 0.1, hd - 0.4],
    [hw + 0.6, 0.1, hd - 0.4],
    [hw + 0.6, 0.1, -hd + 0.4],
    [-hw - 0.6, 0.1, -hd + 0.4],
    deck,
    1,
    [
      [-u, -v],
      [u, -v],
      [u, v],
      [-u, v],
    ],
  );
}

/** A square iron lantern standing on a pillar. */
function pillarLantern(w: KitWriter, x: number, y: number, z: number): void {
  w.at(x, y, z, 0, () => {
    w.box(-0.05, 0.05, 0, 0.28, -0.05, 0.05, iron, 'rlfk');
    w.box(-0.2, 0.2, 0.28, 0.34, -0.2, 0.2, iron, 'rltbfk');
    lanternHead(w, 0, 0.4, 0, 0.19, 0.42);
  });
}

/** Height of the flame above the ground line of the bridge and its place on the end pillars. */
export const bridgeLanternSpots = (
  width: number,
  depth: number,
  height: number,
): { x: number; y: number; z: number }[] =>
  [-1, 1].flatMap((sx) =>
    [-1, 1].map((sz) => ({
      x: sx * (width / 2 + 0.6),
      y: height + 1.32,
      z: sz * (depth / 2 - 0.15),
    })),
  );
