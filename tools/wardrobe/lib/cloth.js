// Weights of cloth that hangs over the legs: skirts, robes, tabards, tassets, half capes.
import { smooth } from './plate.js';

/**
 * A `skin` function for `plate`: the waist holds it, each side follows its own leg, below the knee partly the shin.
 *   follow  0..1 how much the thighs move it (1 = never cut by a leg in a run; 0.75 = stiffer plates)
 *   calf    0..1 how much of that goes over to the shin below the knee (long robes: 0.55-0.75)
 *   blend   m, half width of the middle strip that belongs to both legs (wide = one sheet, narrow = split robe)
 *   lag     0..1 less follow behind the figure, so the back trails (keep <= 0.35 or the heels show)
 *   from/to m from the hip joint, where the thighs start and where they fully move it (`SHORT_SKIRT` in clothes/warden/helpers.js)
 */
export function legCloth(
  kit,
  { follow = 1, calf = 0.6, blend = 0.09, lag = 0.15, from = 0.07, to = -0.2 } = {},
) {
  const { hip, knee } = kit.y;
  return (p) => {
    const behind = smooth(0, -0.12, p.z + 0.03);
    const down = smooth(hip + from, hip + to, p.y) * follow * (1 - lag * behind);
    const shin = smooth(knee + 0.08, knee - 0.22, p.y) * calf;
    const left = smooth(-blend, blend, p.x);
    const out = { pelvis: 1 - down };
    for (const [side, share] of [
      ['l', left],
      ['r', 1 - left],
    ]) {
      out[`thigh_${side}`] = down * share * (1 - shin);
      out[`calf_${side}`] = down * share * shin;
    }
    return out;
  };
}

/** Cloth on the back that hangs from the shoulders (short cape, mantle tail): stiff above, the hips move its end. */
export function backCloth(kit, { sway = 0.35 } = {}) {
  const { chest, waist, hip } = kit.y;
  return (p) => {
    const low = smooth(waist + 0.05, hip - 0.25, p.y);
    const mid = smooth(chest, waist, p.y) * (1 - low);
    const left = smooth(-0.12, 0.12, p.x);
    return {
      spine_03: 1 - mid * 0.6 - low * 0.6,
      spine_01: mid * 0.6,
      pelvis: low * (0.6 - sway * 0.6),
      thigh_l: low * 0.6 * sway * left,
      thigh_r: low * 0.6 * sway * (1 - left),
    };
  };
}
