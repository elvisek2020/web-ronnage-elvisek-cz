// The mage's atlas (2048 px). Neutral cells as in lib/ (grey, coloured by the palette) and COLOUR cells (embroidery, badges): these are
// painted by colour.js in their own colours; use them with the zone `paint` (palette `paint: '#c4c4c4'` = "as painted").
import { SHARED_CELLS } from '../../lib/cells.js';
import { CELLS as SHARED, fbm, gloss, glow, matte, voronoi } from '../../lib/paint.js';

const { steel, leather, cloth, fur, trim, quilt: tunic } = SHARED_CELLS;
const WEAVE = { x: 107, y: 15, w: 38, h: 134 };
export const COLOUR_CELLS = {
  rune_hem: { x: 1024, y: 0, w: 512, h: 256 },
  lake_hem: { x: 1536, y: 0, w: 512, h: 256 },
  ridge_hem: { x: 1024, y: 256, w: 512, h: 256 },
  beacon_hem: { x: 1536, y: 256, w: 512, h: 256 },
  glade_hem: { x: 1024, y: 512, w: 512, h: 128 },
  beacon_cape: { x: 0, y: 0, w: 256, h: 512 },
  lake_crest: { x: 256, y: 0, w: 256, h: 256 },
  high_crest: { x: 256, y: 256, w: 256, h: 256 },
  ridge_strip: { x: 1024, y: 640, w: 512, h: 128 },
  ashen_strip: { x: 1024, y: 896, w: 512, h: 128 },
  high_hem: { x: 1536, y: 512, w: 512, h: 128 },
  guild_strip: { x: 1536, y: 640, w: 512, h: 128 },
  /** Gold thread on dark cloth: the sash and the hems of the first clothes (plain). */
  sash: { x: 1536, y: 768, w: 512, h: 128 },
  lake_strip: { x: 1536, y: 896, w: 512, h: 128 },
  ashen_cloth: { x: 512, y: 1024, w: 512, h: 512 },
  beacon_tabard: { x: 1024, y: 1024, w: 256, h: 512 },
  beacon_flame: { x: 1280, y: 1024, w: 256, h: 256 },
  cog: { x: 1280, y: 1280, w: 128, h: 128 },
  peaks: { x: 1408, y: 1280, w: 128, h: 128 },
  web: { x: 1280, y: 1408, w: 128, h: 128 },
  patch: { x: 1408, y: 1408, w: 128, h: 128 },
};
export const CELLS = {
  steel,
  leather,
  cloth,
  fur,
  trim,
  /** Half a tunic from the middle of the breast (s = 0) to the middle of the back, waist to shoulder (plain). */
  tunic,
  /** The rhombs of `tunic` alone, a piece without its seams that can be tiled: one period across, five along (plain). */
  weave: { x: tunic.x + WEAVE.x, y: tunic.y + WEAVE.y, w: WEAVE.w, h: WEAVE.h, within: 'tunic' },
  ranger: { x: 512, y: 0, w: 512, h: 512, vendor: 'ranger', nearest: true },
  silk: { x: 0, y: 512, w: 512, h: 512 },
  linen: { x: 512, y: 512, w: 512, h: 512 },
  down: { x: 1024, y: 768, w: 512, h: 128 },
  leaf: { x: 1024, y: 1536, w: 256, h: 256 },
  rope: { x: 1280, y: 1536, w: 256, h: 128 },
  metal: { x: 1280, y: 1664, w: 128, h: 128 },
  ember: { x: 1408, y: 1664, w: 128, h: 128 },
  stone: { x: 1536, y: 1536, w: 512, h: 512 },
  wool: { x: 1024, y: 1792, w: 512, h: 256 },
  ...COLOUR_CELLS,
};
const c01 = (x) => Math.min(Math.max(x, 0), 1);
export const PAINTERS = {
  tunic: (s, t) => {
    const wave = (x) => Math.abs((((x % 1) + 1) % 1) * 2 - 1);
    // Small rhombs woven into fine wool, only just seen.
    const [p, q] = [wave(s * 8 + t * 10), wave(s * 8 - t * 10)];
    const sign = Math.max(c01((Math.max(p, q) - 0.84) * 8), c01(((1 - p) * (1 - q) - 0.6) * 4));
    let v = 0.6 + 0.04 * sign + 0.16 * (fbm(s, t, 5, 4, 281) - 0.5);
    // Drawn in by the sash: creases that die out upwards.
    const pull = Math.exp(-((t / 0.34) ** 2));
    v += 0.13 * pull * Math.sin(s * 40 + 6 * fbm(s, t, 3, 2, 282)) - 0.06 * pull;
    for (const at of [0.24 + 0.16 * t * t, 0.78 - 0.14 * t]) {
      const far = Math.abs(s - at);
      // They die out below the arm hole, or the turned cloth of the shoulder looks torn.
      const on = c01((0.72 - t) / 0.12);
      v += on * (0.06 * Math.exp(-(((far - 0.032) / 0.02) ** 2)) - 0.24 * c01(1 - far / 0.008));
    }
    return [v, gloss(0.06 + 0.12 * sign)];
  },
  /** Every `edge` of a plate takes the cell `trim`: on the mage it is a woven braid with a dull thread of metal, not polished steel. */
  trim: (s, t) => {
    const x = (s * 22 + ((t * 22) % 1 < 0.5 ? t * 22 : -t * 22)) % 1;
    return [
      0.62 + 0.12 * Math.sin(Math.abs(x) * Math.PI) + 0.2 * (fbm(s, t, 12, 3, 251) - 0.5),
      gloss(0.16),
    ];
  },
  /** Polished metal of badges, buttons, rings, pearls (what `trim` is for the warden). */
  metal: SHARED.trim,
  /** Burning stone: the zone colour glows, brighter in the middle. */
  ember: (s, t) => [0.6 + 0.3 * fbm(s, t, 4, 3, 261), glow(0.5 + 0.25 * fbm(s, t, 5, 2, 262))],
  /** Fine cloth: long soft folds and a dull sheen on their backs. */
  silk: (s, t) => {
    const fold = fbm(s, t * 0.35, 10, 3, 201);
    const back = c01((fold - 0.45) * 3);
    return [
      0.58 + 0.3 * (fold - 0.5) + 0.05 * (fbm(s, t, 40, 2, 202) - 0.5),
      gloss(0.05 + 0.2 * back),
    ];
  },
  /** Coarse homespun: single threads, slubs, worn spots. */
  linen: (s, t) => {
    const n = 76;
    const over = (Math.floor(s * n) + Math.floor(t * n)) % 2;
    const thread = over ? Math.sin(((s * n) % 1) * Math.PI) : Math.sin(((t * n) % 1) * Math.PI);
    const slub = c01((fbm(over ? s * 3 : s, over ? t : t * 3, 24, 2, 211) - 0.6) * 4);
    return [0.56 + 0.1 * (thread - 0.6) + 0.12 * slub + 0.26 * (fbm(s, t, 5, 4, 212) - 0.5), matte];
  },
  /** One leaf, stem at t = 0, tip at t = 1: midrib, side veins, lighter rim. */
  leaf: (s, t) => {
    const x = Math.abs(s - 0.5) * 2;
    const rib = c01(1 - x / 0.045);
    const k = (t - x * 0.42) * 8;
    const vein =
      c01(1 - Math.abs(k - Math.round(k)) / (0.09 + 0.04 * x)) *
      c01(1 - x * 0.9) *
      (t - x * 0.42 > 0.04 ? 1 : 0);
    const cloud = fbm(s, t, 6, 4, 221);
    return [
      0.5 +
        0.3 * rib +
        0.17 * vein +
        0.24 * (cloud - 0.5) +
        0.12 * c01((x - 0.75) * 4) +
        0.08 * (t - 0.5),
      gloss(0.06),
    ];
  },
  /** Short soft fur, tips at t = 1: fine hair in small tufts, no hard streaks (the shared `fur` has long wet strands). */
  down: (s, t) => {
    const x = s * 4;
    const hair = fbm(s, t * 0.12, 90, 2, 271);
    const tuft = fbm(s, t * 0.3, 26, 2, 272);
    return [
      0.54 + 0.14 * (hair - 0.5) + 0.24 * (tuft - 0.5) + 0.08 * (t - 0.5) + 0.02 * Math.sin(x * 40),
      matte,
    ];
  },
  /** Twisted cord, runs along s. */
  rope: (s, t) => {
    const x = (s * 6 + t * 1.5) % 1;
    return [0.35 + 0.42 * Math.sin(x * Math.PI) + 0.1 * (fbm(s, t, 20, 2, 231) - 0.5), matte];
  },
  /** Thick felted wool. */
  wool: (s, t) => {
    const v = voronoi(s, t, 40, 241);
    return [
      0.55 +
        0.12 * (0.5 - v.d1) +
        0.2 * (fbm(s, t, 6, 4, 242) - 0.5) +
        0.12 * (fbm(s, t, 60, 2, 243) - 0.5),
      matte,
    ];
  },
  ...Object.fromEntries(Object.keys(COLOUR_CELLS).map((id) => [id, () => [0.5, matte]])),
};
