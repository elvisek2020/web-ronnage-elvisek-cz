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
      const next = image.resize(scale, { kernel: 'lanczos3' });
      image.delete();
      image = next;
    }
    if (image.interpretation !== 'srgb' && image.interpretation !== 'b-w') {
      const next = image.colourspace('srgb');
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
