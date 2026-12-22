/**
 * M6.2 colour grade (docs/milestones/M6.2.md §11.7): a 3D LUT generated in code (no file) from
 * `atmosphere.post.grade` and the blended region mood tint. It works on display values (after
 * tone mapping and the sRGB transfer), so contrast and saturation feel the same on every preset.
 * Pure (tested); the post-processing pass uploads the bytes as a `Data3DTexture`.
 */

/** LUT edge (texels per channel). */
export const GRADE_LUT_SIZE = 32;

export interface GradeParams {
  /** S-curve strength around mid grey (1 = none). */
  contrast: number;
  /** Saturation around the luma (1 = none). */
  saturation: number;
  /** −1 (cool) … 1 (warm). */
  warmth: number;
  /** Raises (or crushes, negative) the shadows. */
  lift: number;
  /** Multiplicative tint in display space (luma-normalised; white = none). */
  tintR: number;
  tintG: number;
  tintB: number;
  /**
   * Round 3: complementary split tone 0–1 (cool blue-violet shadows, warm highlights), on top of
   * the warmth. Optional: missing = 0.
   */
  splitTone?: number;
}

export const NEUTRAL_GRADE: Readonly<GradeParams> = {
  contrast: 1,
  saturation: 1,
  warmth: 0,
  lift: 0,
  tintR: 1,
  tintG: 1,
  tintB: 1,
  splitTone: 0,
};

/** Shadows lean cool and highlights warm by this share of `warmth` (split toning). */
const SPLIT_TONE = 0.35;

function curve(x: number, k: number): number {
  const c = Math.min(Math.max(x, 0), 1);
  return c < 0.5 ? 0.5 * Math.pow(2 * c, k) : 1 - 0.5 * Math.pow(2 * (1 - c), k);
}

/** Grades one display colour (each channel 0–1) into `out`. Pure. */
export function gradeColor(
  r: number,
  g: number,
  b: number,
  params: Readonly<GradeParams>,
  out: [number, number, number] = [0, 0, 0],
): [number, number, number] {
  // Lift: raise the blacks towards `lift` without moving white.
  let cr = r + params.lift * (1 - r);
  let cg = g + params.lift * (1 - g);
  let cb = b + params.lift * (1 - b);
  // Contrast S-curve.
  cr = curve(cr, params.contrast);
  cg = curve(cg, params.contrast);
  cb = curve(cb, params.contrast);
  // Saturation around the luma.
  const luma = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
  cr = luma + (cr - luma) * params.saturation;
  cg = luma + (cg - luma) * params.saturation;
  cb = luma + (cb - luma) * params.saturation;
  // Warmth with split toning: shadows cooler, highlights warmer.
  const w = params.warmth;
  const shadow = 1 - luma;
  const warmHi = w * (1 + SPLIT_TONE * (luma - 0.5) * 2);
  cr *= 1 + 0.08 * warmHi;
  cg *= 1 + 0.015 * warmHi;
  cb *= 1 - 0.08 * warmHi;
  cb += 0.025 * Math.abs(w) * SPLIT_TONE * shadow * shadow;
  // Round 3 complementary split tone: the shadows take a blue-violet, the highlights a warm cast,
  // so golden-hour frames keep cool shadows instead of an all-orange wash. Mid tones stay.
  const split = params.splitTone ?? 0;
  if (split > 0) {
    const lo = shadow * shadow * split;
    const hi = luma * luma * split;
    cr += -0.045 * lo + 0.05 * hi;
    cg += -0.02 * lo + 0.018 * hi;
    cb += 0.075 * lo - 0.05 * hi;
  }
  // Mood tint, normalised so it changes the hue, not the brightness.
  const tintLuma = 0.2126 * params.tintR + 0.7152 * params.tintG + 0.0722 * params.tintB;
  const norm = tintLuma > 1e-4 ? 1 / tintLuma : 1;
  cr *= params.tintR * norm;
  cg *= params.tintG * norm;
  cb *= params.tintB * norm;
  out[0] = Math.min(Math.max(cr, 0), 1);
  out[1] = Math.min(Math.max(cg, 0), 1);
  out[2] = Math.min(Math.max(cb, 0), 1);
  return out;
}

/** RGBA8 bytes of the LUT (`size³` texels, red fastest, then green, then blue). Pure. */
export function buildGradeLut(
  params: Readonly<GradeParams>,
  size = GRADE_LUT_SIZE,
  out: Uint8Array = new Uint8Array(size * size * size * 4),
): Uint8Array {
  const color: [number, number, number] = [0, 0, 0];
  const step = 1 / (size - 1);
  let i = 0;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        gradeColor(r * step, g * step, b * step, params, color);
        out[i++] = Math.round(color[0] * 255);
        out[i++] = Math.round(color[1] * 255);
        out[i++] = Math.round(color[2] * 255);
        out[i++] = 255;
      }
    }
  }
  return out;
}

/** True when two grades differ enough to rebuild the LUT (avoids uploads for tiny drifts). */
export function gradeChanged(a: Readonly<GradeParams>, b: Readonly<GradeParams>): boolean {
  const eps = 0.004;
  return (
    Math.abs(a.contrast - b.contrast) > eps ||
    Math.abs(a.saturation - b.saturation) > eps ||
    Math.abs(a.warmth - b.warmth) > eps ||
    Math.abs(a.lift - b.lift) > eps ||
    Math.abs(a.tintR - b.tintR) > eps ||
    Math.abs(a.tintG - b.tintG) > eps ||
    Math.abs(a.tintB - b.tintB) > eps ||
    Math.abs((a.splitTone ?? 0) - (b.splitTone ?? 0)) > eps
  );
}
