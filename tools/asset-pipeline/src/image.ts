/**
 * Texture processing with wasm-vips (WASM, no native binaries): decode PNG/JPG/WebP, resize,
 * optional desaturate/brighten for tinting, encode WebP. Deterministic for equal input bytes.
 */
import Vips from 'wasm-vips';

type VipsModule = Awaited<ReturnType<typeof Vips>>;
let vipsPromise: Promise<VipsModule> | undefined;

function vips(): Promise<VipsModule> {
  vipsPromise ??= Vips({
    // No dynamic libraries (HEIF/JXL/resvg) are needed; keep the WASM footprint small.
    dynamicLibraries: [],
  });
  return vipsPromise;
}

export interface ImageOptions {
  /** Longest edge in px (images are never upscaled). */
  readonly maxPx: number;
  /** Convert to greyscale luminance (keeps alpha) so a multiplied tint gives the final colour. */
  readonly desaturate?: boolean;
  /**
   * With `desaturate`: linear rescale so the mean luminance of opaque pixels becomes this value
   * (0–255), clamped; keeps light/dark detail while giving tints a predictable base.
   */
  readonly targetMean?: number;
  /** WebP quality 1–100 (default 82). */
  readonly quality?: number;
  /** Encode losslessly (small UI/atlas images). */
  readonly lossless?: boolean;
  /** Drop the alpha channel. */
  readonly opaque?: boolean;
  /**
   * Seamlessly tiling source: resize with wrap-around padding (no seam at the repeat edges, no
   * crop of the visible area).
   */
  readonly tileable?: boolean;
  /** Colour grade (M4.3.1): saturation factor (1 = unchanged, 0 = grey). */
  readonly saturation?: number;
  /** Colour grade (M4.3.1): per-channel gain so the mean opaque colour becomes this sRGB colour. */
  readonly meanColor?: readonly [number, number, number];
}

/** sRGB hex (`#rrggbb`) → [r, g, b] 0–255. */
export function hexToRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.replace('#', ''), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/**
 * In-place colour grade of raw RGBA8 pixels: blend towards Rec. 709 luminance by `saturation`,
 * then scale every channel so the mean of the opaque pixels becomes `meanColor`. Pure integer
 * output (deterministic).
 */
export function gradePixels(
  data: Uint8Array,
  options: { saturation?: number; meanColor?: readonly [number, number, number] },
): void {
  const s = options.saturation ?? 1;
  const sum = [0, 0, 0];
  let count = 0;
  const graded = new Float64Array((data.length / 4) * 3);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 3) {
    const r = data[i] ?? 0;
    const g = data[i + 1] ?? 0;
    const b = data[i + 2] ?? 0;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const out = [y + (r - y) * s, y + (g - y) * s, y + (b - y) * s];
    graded.set(out, p);
    if ((data[i + 3] ?? 0) >= 128) {
      sum[0] = (sum[0] ?? 0) + (out[0] ?? 0);
      sum[1] = (sum[1] ?? 0) + (out[1] ?? 0);
      sum[2] = (sum[2] ?? 0) + (out[2] ?? 0);
      count++;
    }
  }
  const target = options.meanColor;
  const gain = [0, 1, 2].map((k) =>
    target && count > 0 && (sum[k] ?? 0) > 0 ? (target[k] ?? 0) / ((sum[k] ?? 0) / count) : 1,
  );
  for (let i = 0, p = 0; i < data.length; i += 4, p += 3) {
    for (let k = 0; k < 3; k++) {
      data[i + k] = Math.max(0, Math.min(255, Math.round((graded[p + k] ?? 0) * (gain[k] ?? 1))));
    }
  }
}

export interface ProcessedImage {
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly hasAlpha: boolean;
}

/** Process any decodable image into WebP. */
export async function toWebp(input: Uint8Array, options: ImageOptions): Promise<ProcessedImage> {
  const v = await vips();
  let image = v.Image.newFromBuffer(input);
  try {
    const longest = Math.max(image.width, image.height);
    if (longest > options.maxPx) {
      const scale = options.maxPx / longest;
      if (options.tileable) {
        // Wrap-around padding: the filter sees the neighbouring tile at every edge.
        const pad = Math.ceil(16 / scale);
        const w = image.width;
        const h = image.height;
        const padded = image.embed(pad, pad, w + 2 * pad, h + 2 * pad, { extend: 'repeat' });
        const resized = padded.resize(scale, { kernel: 'lanczos3' });
        padded.delete();
        const outW = Math.round(w * scale);
        const outH = Math.round(h * scale);
        const off = Math.round(pad * scale);
        const next = resized.crop(off, off, outW, outH);
        resized.delete();
        image.delete();
        image = next.copy();
        next.delete();
      } else {
        const next = image.resize(scale, { kernel: 'lanczos3' });
        image.delete();
        image = next;
      }
    }
    if (image.interpretation !== 'srgb' && image.interpretation !== 'b-w') {
      const next = image.colourspace('srgb');
      image.delete();
      image = next;
    }
    if ((options.saturation !== undefined || options.meanColor) && image.bands >= 3) {
      const withAlpha = image.hasAlpha() ? image.copy() : image.bandjoin([255]);
      const raw = new Uint8Array(withAlpha.writeToMemory());
      const width = withAlpha.width;
      const height = withAlpha.height;
      const hadAlpha = image.hasAlpha();
      withAlpha.delete();
      gradePixels(raw, {
        ...(options.saturation !== undefined ? { saturation: options.saturation } : {}),
        ...(options.meanColor ? { meanColor: options.meanColor } : {}),
      });
      const graded = v.Image.newFromMemory(raw, width, height, 4, v.BandFormat.uchar);
      const next = hadAlpha
        ? graded.copy({ interpretation: 'srgb' })
        : graded.extractBand(0, { n: 3 }).copy({ interpretation: 'srgb' });
      graded.delete();
      image.delete();
      image = next;
    }
    let hasAlpha = image.hasAlpha();
    if (options.opaque && hasAlpha) {
      const next = image.flatten({ background: [255, 255, 255] });
      image.delete();
      image = next;
      hasAlpha = false;
    }
    if (options.desaturate) {
      const alpha = hasAlpha ? image.extractBand(image.bands - 1) : undefined;
      const colour = hasAlpha ? image.extractBand(0, { n: image.bands - 1 }) : image;
      let grey = colour.bands >= 3 ? colour.colourspace('b-w') : colour.copy();
      if (options.targetMean !== undefined) {
        const mean = grey.avg();
        const gain = mean > 1 ? options.targetMean / mean : 1;
        const scaled = grey.linear([gain], [0]).cast('uchar');
        grey.delete();
        grey = scaled;
      }
      const rgb = grey.bandjoin([grey, grey]).copy({ interpretation: 'srgb' });
      grey.delete();
      if (colour !== image) colour.delete();
      const joined = alpha ? rgb.bandjoin(alpha) : rgb;
      if (alpha) {
        rgb.delete();
        alpha.delete();
      }
      image.delete();
      image = joined;
    }
    const data = image.webpsaveBuffer({
      Q: options.quality ?? 82,
      lossless: options.lossless ?? false,
      keep: 0, // ForeignKeep.none: no metadata
      effort: 6,
      smart_subsample: true,
      ...(hasAlpha ? { alpha_q: 90 } : {}),
    });
    return { data: new Uint8Array(data), width: image.width, height: image.height, hasAlpha };
  } finally {
    image.delete();
  }
}

/** Size of an image without processing. */
export async function imageSize(input: Uint8Array): Promise<{ width: number; height: number }> {
  const v = await vips();
  const image = v.Image.newFromBuffer(input);
  try {
    return { width: image.width, height: image.height };
  } finally {
    image.delete();
  }
}

/** Decode to raw RGBA8 (for analysis such as atlas masks). */
export async function toRgba(
  input: Uint8Array,
  maxPx: number,
): Promise<{ data: Uint8Array; width: number; height: number }> {
  const v = await vips();
  let image = v.Image.newFromBuffer(input);
  try {
    const longest = Math.max(image.width, image.height);
    if (longest > maxPx) {
      const next = image.resize(maxPx / longest);
      image.delete();
      image = next;
    }
    if (image.interpretation !== 'srgb') {
      const next = image.colourspace('srgb');
      image.delete();
      image = next;
    }
    if (!image.hasAlpha()) {
      const next = image.bandjoin([255]);
      image.delete();
      image = next;
    }
    const raw = image.writeToMemory();
    return { data: new Uint8Array(raw), width: image.width, height: image.height };
  } finally {
    image.delete();
  }
}

/** Encode raw RGBA8 to PNG (debug previews in the scratch dir only). */
export async function rgbaToPng(
  data: Uint8Array,
  width: number,
  height: number,
): Promise<Uint8Array> {
  const v = await vips();
  const image = v.Image.newFromMemory(data, width, height, 4, v.BandFormat.uchar);
  try {
    return new Uint8Array(image.writeToBuffer('.png'));
  } finally {
    image.delete();
  }
}

export interface RawPicture {
  /** RGBA8 */
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;
}

/** The part `[x, y, width, height]` (shares of the edges) of a picture, `width` × `height` px, as RGBA. */
export async function rawPixels(
  input: Uint8Array,
  width: number,
  height: number,
  [left, top, wide, high]: readonly [number, number, number, number],
): Promise<RawPicture> {
  const v = await vips();
  const steps = [v.Image.newFromBuffer(input)];
  const next = (image: Vips.Image) => {
    steps.push(image);
    return image;
  };
  try {
    let image = steps[0]!;
    if (image.interpretation !== 'srgb') image = next(image.colourspace('srgb'));
    if (image.hasAlpha()) image = next(image.extractBand(0, { n: 3 }));
    const [x, y, w, h] = [
      left * image.width,
      top * image.height,
      wide * image.width,
      high * image.height,
    ].map(Math.round) as [number, number, number, number];
    if (w !== image.width || h !== image.height) image = next(image.crop(x, y, w, h));
    if (w !== width || h !== height) {
      image = next(image.resize(width / w, { vscale: height / h, kernel: 'lanczos3' }));
    }
    image = next(image.cast('uchar'));
    image = next(image.bandjoin([255]));
    if (image.width !== width || image.height !== height) {
      throw new Error(
        `picture of ${image.width} x ${image.height} px instead of ${width} x ${height}`,
      );
    }
    return { data: new Uint8Array(image.writeToMemory()), width, height };
  } finally {
    for (const step of steps) step.delete();
  }
}

/** Opaque WebP of raw pixels. */
export async function encodeWebp({ data, width, height }: RawPicture, quality: number) {
  const v = await vips();
  const raw = v.Image.newFromMemory(data, width, height, 4, v.BandFormat.uchar);
  const rgb = raw.extractBand(0, { n: 3 });
  const image = rgb.copy({ interpretation: 'srgb' });
  try {
    return new Uint8Array(
      image.webpsaveBuffer({ Q: quality, keep: 0, effort: 6, smart_subsample: true }),
    );
  } finally {
    for (const step of [image, rgb, raw]) step.delete();
  }
}
