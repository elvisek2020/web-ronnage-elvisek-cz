/**
 * Draws build/icon.icns and build/icon.ico from the project's own emblem (`npm run icons`, macOS
 * only because of `iconutil`). The results are committed; a normal build does not run this.
 *
 * macOS: a rounded tile of 824 px in a canvas of 1024 px with a soft shadow (Apple's icon grid).
 * Windows: the round emblem over the whole canvas. Up to 32 px the simpler emblem is used.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrowserWindow, app } from 'electron';

const folder = new URL('../build/', import.meta.url);
const svg = (/** @type {string} */ name) =>
  `data:image/svg+xml;base64,${readFileSync(new URL(name, folder)).toString('base64')}`;

/** Runs in the page. */
async function draw(
  /** @type {{ size: number, mac: boolean, source: string, raw: boolean }} */ options,
) {
  const { size, mac, source, raw } = options;
  const { document, Image } = globalThis;
  const image = new Image();
  image.src = source;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  const unit = size / 1024;
  if (mac) {
    const tile = context.createLinearGradient(0, 100 * unit, 0, 924 * unit);
    tile.addColorStop(0, '#2c3a42');
    tile.addColorStop(1, '#0d1013');
    context.beginPath();
    context.roundRect(100 * unit, 100 * unit, 824 * unit, 824 * unit, 185 * unit);
    context.shadowColor = 'rgb(0 0 0 / 35%)';
    context.shadowBlur = 28 * unit;
    context.shadowOffsetY = 12 * unit;
    context.fillStyle = tile;
    context.fill();
    context.shadowColor = 'transparent';
    context.drawImage(image, 152 * unit, 152 * unit, 720 * unit, 720 * unit);
  } else {
    context.drawImage(image, 0, 0, size, size);
  }
  if (raw) return [...context.getImageData(0, 0, size, size).data];
  return canvas.toDataURL('image/png').split(',')[1];
}

/** 32-bit bitmap entry of an .ico (Windows wants bitmaps for the small sizes). */
function bitmap(/** @type {number[]} */ rgba, /** @type {number} */ size) {
  const mask = Math.ceil(size / 32) * 4 * size;
  const out = Buffer.alloc(40 + size * size * 4 + mask);
  out.writeUInt32LE(40, 0);
  out.writeInt32LE(size, 4);
  out.writeInt32LE(size * 2, 8);
  out.writeUInt16LE(1, 12);
  out.writeUInt16LE(32, 14);
  out.writeUInt32LE(size * size * 4 + mask, 20);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const from = (y * size + x) * 4;
      const to = 40 + ((size - 1 - y) * size + x) * 4;
      out.set([rgba[from + 2] ?? 0, rgba[from + 1] ?? 0, rgba[from] ?? 0, rgba[from + 3] ?? 0], to);
    }
  }
  return out;
}

/** @param {{ size: number, data: Buffer }[]} images */
function ico(images) {
  const head = Buffer.alloc(6 + images.length * 16);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, index) => {
    const at = 6 + index * 16;
    head.writeUInt8(size % 256, at);
    head.writeUInt8(size % 256, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(data.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map(({ data }) => data)]);
}

// Not a top-level await: Electron becomes ready only after this module has finished.
void app.whenReady().then(main);

async function main() {
  const window = new BrowserWindow({ show: false });
  await window.loadURL('about:blank');
  /** @param {number} size @param {boolean} mac @param {boolean} [raw] */
  const render = (size, mac, raw = false) => {
    const source = svg(size <= 32 ? 'emblem-small.svg' : 'emblem.svg');
    return window.webContents.executeJavaScript(
      `(${draw.toString()})(${JSON.stringify({ size, mac, source, raw })})`,
    );
  };

  const temporary = mkdtempSync(join(tmpdir(), 'ronnage-icon-'));
  const iconset = join(temporary, 'icon.iconset');
  mkdirSync(iconset);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const name = `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`;
      writeFileSync(join(iconset, name), Buffer.from(await render(size * scale, true), 'base64'));
    }
  }
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', new URL('icon.icns', folder).pathname]);
  rmSync(temporary, { recursive: true });

  const images = [];
  for (const size of [16, 24, 32, 48, 64, 128]) {
    images.push({ size, data: bitmap(await render(size, false, true), size) });
  }
  images.push({ size: 256, data: Buffer.from(await render(256, false), 'base64') });
  writeFileSync(new URL('icon.ico', folder), ico(images));
  app.exit(0);
}
