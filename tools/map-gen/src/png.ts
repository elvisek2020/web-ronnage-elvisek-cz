/**
 * Minimal PNG encoder (8-bit RGBA, filter 0) for the generated tileset images, plus the 16-bit
 * greyscale height field (M6.2). CRC via
 * `zlib.crc32`, pixel data compressed with the deterministic encoder in ./deflate.
 */
import { crc32 } from 'node:zlib';
import { zlibDeflate } from './deflate';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export type Rgba = readonly [r: number, g: number, b: number, a: number];

/** An RGBA image; `pixels` holds width * height * 4 bytes, row-major. */
export interface RgbaImage {
  width: number;
  height: number;
  pixels: Uint8Array;
}

export function createImage(width: number, height: number): RgbaImage {
  return { width, height, pixels: new Uint8Array(width * height * 4) };
}

export function setPixel(image: RgbaImage, x: number, y: number, color: Rgba): void {
  const offset = (y * image.width + x) * 4;
  image.pixels.set(color, offset);
}

function u32be(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typeAndData = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i++) typeAndData[i] = type.charCodeAt(i);
  typeAndData.set(data, 4);
  const out = new Uint8Array(4 + typeAndData.length + 4);
  out.set(u32be(data.length), 0);
  out.set(typeAndData, 4);
  out.set(u32be(crc32(typeAndData)), 4 + typeAndData.length);
  return out;
}

export function encodePng(image: RgbaImage): Uint8Array {
  const { width, height, pixels } = image;
  const header = new Uint8Array([...u32be(width), ...u32be(height), 8, 6, 0, 0, 0]);
  const rowBytes = width * 4;
  const raw = new Uint8Array(height * (rowBytes + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (rowBytes + 1)] = 0; // filter: none
    raw.set(pixels.subarray(y * rowBytes, (y + 1) * rowBytes), y * (rowBytes + 1) + 1);
  }
  const parts = [
    new Uint8Array(SIGNATURE),
    chunk('IHDR', header),
    chunk('IDAT', zlibDeflate(raw)),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * M6.2 (docs/milestones/M6.2.md §3.2): 16-bit greyscale PNG (colour type 0, bit depth 16,
 * big-endian samples, filter 0 per row) for the height field `<map>.height.png`.
 */
export function encodeGrey16Png(width: number, height: number, samples: Uint16Array): Uint8Array {
  if (samples.length !== width * height) {
    throw new RangeError(`expected ${width * height} samples, got ${samples.length}`);
  }
  const header = new Uint8Array([...u32be(width), ...u32be(height), 16, 0, 0, 0, 0]);
  const rowBytes = width * 2;
  const raw = new Uint8Array(height * (rowBytes + 1));
  for (let y = 0; y < height; y++) {
    const row = y * (rowBytes + 1);
    raw[row] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const value = samples[y * width + x] as number;
      raw[row + 1 + 2 * x] = value >>> 8;
      raw[row + 2 + 2 * x] = value & 0xff;
    }
  }
  const parts = [
    new Uint8Array(SIGNATURE),
    chunk('IHDR', header),
    chunk('IDAT', zlibDeflate(raw)),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
