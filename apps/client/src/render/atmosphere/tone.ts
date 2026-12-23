/**
 * M6.2 (ADR 0041): CPU twins of three r187's tone mappers and their numeric inverse.
 *
 * Why: the sky dome and the fog colour are authored as the colours the player should SEE
 * (content/visuals/atmosphere.yaml). Without post-processing (`low`) three mixes fog after tone
 * mapping and the dome is not tone mapped, so the YAML colour is shown as is. With the composer
 * (`medium`/`high`) the scene is drawn in linear HDR and the OutputPass tone maps everything,
 * the sky and the fog too. To keep one palette for every preset, the atmosphere feeds the composer
 * path with `inverseToneMap(colour, exposure)`: the HDR value the tone mapper turns back into the
 * authored colour. A handful of colours per frame, a few fixed-point iterations each. Pure.
 */
import type { ToneMappingName } from '@ronnage/content-schema';

export type Rgb = [r: number, g: number, b: number];

/** Brightest display value the inverse aims at (ACES never quite reaches 1). */
export const INVERSE_TARGET_MAX = 0.93;
/** Darkest display value the inverse aims at (keeps the fixed-point iteration away from 0). */
export const INVERSE_TARGET_MIN = 0.0005;
const INVERSE_ITERATIONS = 24;

function rrtAndOdtFit(v: number): number {
  const a = v * (v + 0.0245786) - 0.000090537;
  const b = v * (0.983729 * v + 0.432951) + 0.238081;
  return a / b;
}

const clamp01 = (v: number) => Math.min(Math.max(v, 0), 1);

/** three's `ACESFilmicToneMapping` (linear sRGB in, linear sRGB out, clamped). */
export function acesFilmic(rgb: Readonly<Rgb>, exposure: number, out: Rgb = [0, 0, 0]): Rgb {
  const s = exposure / 0.6;
  const r = rgb[0] * s;
  const g = rgb[1] * s;
  const b = rgb[2] * s;
  // ACESInputMat (GLSL mat3 columns, applied as M * v).
  const ir = 0.59719 * r + 0.35458 * g + 0.04823 * b;
  const ig = 0.076 * r + 0.90834 * g + 0.01566 * b;
  const ib = 0.0284 * r + 0.13383 * g + 0.83777 * b;
  const fr = rrtAndOdtFit(ir);
  const fg = rrtAndOdtFit(ig);
  const fb = rrtAndOdtFit(ib);
  out[0] = clamp01(1.60475 * fr - 0.53108 * fg - 0.07367 * fb);
  out[1] = clamp01(-0.10208 * fr + 1.10813 * fg - 0.00605 * fb);
  out[2] = clamp01(-0.00327 * fr - 0.07276 * fg + 1.07602 * fb);
  return out;
}

/** three's `NeutralToneMapping` (Khronos PBR Neutral). */
export function neutral(rgb: Readonly<Rgb>, exposure: number, out: Rgb = [0, 0, 0]): Rgb {
  const startCompression = 0.8 - 0.04;
  const desaturation = 0.15;
  let r = rgb[0] * exposure;
  let g = rgb[1] * exposure;
  let b = rgb[2] * exposure;
  const x = Math.min(r, g, b);
  const offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  r -= offset;
  g -= offset;
  b -= offset;
  const peak = Math.max(r, g, b);
  if (peak < startCompression) {
    out[0] = r;
    out[1] = g;
    out[2] = b;
    return out;
  }
  const d = 1 - startCompression;
  const newPeak = 1 - (d * d) / (peak + d - startCompression);
  const k = newPeak / peak;
  const mix = 1 - 1 / (desaturation * (peak - newPeak) + 1);
  out[0] = r * k * (1 - mix) + newPeak * mix;
  out[1] = g * k * (1 - mix) + newPeak * mix;
  out[2] = b * k * (1 - mix) + newPeak * mix;
  return out;
}

/** The display value (linear sRGB, before the sRGB transfer) of a scene value. */
export function toneMap(
  name: ToneMappingName,
  rgb: Readonly<Rgb>,
  exposure: number,
  out: Rgb = [0, 0, 0],
): Rgb {
  switch (name) {
    case 'aces':
      return acesFilmic(rgb, exposure, out);
    // AgX has no CPU twin here: Neutral is close enough for the few authored sky colours.
    case 'agx':
    case 'neutral':
      return neutral(rgb, exposure, out);
    case 'none':
      out[0] = clamp01(rgb[0] * exposure);
      out[1] = clamp01(rgb[1] * exposure);
      out[2] = clamp01(rgb[2] * exposure);
      return out;
  }
}

/** Inverse of `rrtAndOdtFit` (positive root of the quadratic), `y` in [0, 1). */
function rrtAndOdtInverse(y: number): number {
  const a = 1 - 0.983729 * y;
  const b = 0.0245786 - 0.432951 * y;
  const c = -(0.000090537 + 0.238081 * y);
  return (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a);
}

/**
 * M6.3: the closed inverse of `acesFilmic`. The Newton iteration below never settled for some
 * saturated blues near the cap (horizon × fog tint of the coast at 7 in the morning): the horizon
 * jumped to a blue of 50 and painted sea, haze and bloom violet. `t` is clamped by the caller.
 */
function inverseAces(t: Readonly<Rgb>, exposure: number, out: Rgb): Rgb {
  // Inverse of ACESOutputMat, the fit, inverse of ACESInputMat (rows, applied as M * v).
  const fit = (v: number) => rrtAndOdtInverse(Math.min(Math.max(v, 0), INVERSE_TARGET_MAX));
  const r = fit(0.64303825 * t[0] + 0.31118675 * t[1] + 0.04577546 * t[2]);
  const g = fit(0.05926869 * t[0] + 0.93143649 * t[1] + 0.00929492 * t[2]);
  const b = fit(0.0059619 * t[0] + 0.06392902 * t[1] + 0.93011838 * t[2]);
  const s = 0.6 / exposure;
  // Colours outside the gamut of the mapper would need negative light: the nearest without it.
  out[0] = Math.max((1.76474097 * r - 0.67577768 * g - 0.08896329 * b) * s, 1e-7);
  out[1] = Math.max((-0.14702785 * r + 1.16025151 * g - 0.01322366 * b) * s, 1e-7);
  out[2] = Math.max((-0.03633683 * r - 0.16243644 * g + 1.19877327 * b) * s, 1e-7);
  return out;
}

const scratch: Rgb = [0, 0, 0];
const probe: Rgb = [0, 0, 0];
const probeOut: Rgb = [0, 0, 0];

/**
 * Scene (HDR, linear) value that `toneMap(name, ·, exposure)` maps to `target` (linear display
 * value, clamped to [INVERSE_TARGET_MIN, INVERSE_TARGET_MAX]). ACES has a closed inverse
 * (`inverseAces`); the others use a diagonal Newton iteration with a
 * numeric derivative per channel: the tone mappers are monotone and nearly diagonal (Neutral's
 * shared black offset couples the channels a little), so it converges in a few steps (tested to
 * about 1 % for the authored range).
 */
export function inverseToneMap(
  name: ToneMappingName,
  target: Readonly<Rgb>,
  exposure: number,
  out: Rgb = [0, 0, 0],
): Rgb {
  const e = exposure > 0 ? exposure : 1;
  const t: Rgb = [
    Math.min(Math.max(target[0], INVERSE_TARGET_MIN), INVERSE_TARGET_MAX),
    Math.min(Math.max(target[1], INVERSE_TARGET_MIN), INVERSE_TARGET_MAX),
    Math.min(Math.max(target[2], INVERSE_TARGET_MIN), INVERSE_TARGET_MAX),
  ];
  if (name === 'aces') return inverseAces(t, e, out);
  out[0] = t[0] / e;
  out[1] = t[1] / e;
  out[2] = t[2] / e;
  for (let i = 0; i < INVERSE_ITERATIONS; i++) {
    toneMap(name, out, e, scratch);
    let worst = 0;
    for (let c = 0; c < 3; c++) {
      const error = (t[c] as number) - (scratch[c] as number);
      worst = Math.max(worst, Math.abs(error));
      const x = out[c] as number;
      const h = Math.max(x * 1e-3, 1e-6);
      probe[0] = out[0];
      probe[1] = out[1];
      probe[2] = out[2];
      probe[c] = x + h;
      toneMap(name, probe, e, probeOut);
      const slope = ((probeOut[c] as number) - (scratch[c] as number)) / h;
      const step = slope > 1e-6 ? error / slope : error / e;
      out[c] = Math.max(x + step, 1e-7);
    }
    if (worst < 1e-5) break;
  }
  return out;
}
