/**
 * The runes of the painted platform (`apps/client/public/art/lobby.webp`) as a mask: white, alpha = how much of the paint
 * is the light of the runes. The lobby lays the colour of the class through it, so the painted circle itself lights up.
 * Own work out of own work, no other source. Run: node tools/asset-pipeline/scripts/lobby-runes.mjs
 */
import { fileURLToPath } from 'node:url';
import Vips from 'wasm-vips';
import { readFileSync, writeFileSync } from 'node:fs';

const art = fileURLToPath(new URL('../../../apps/client/public/art/', import.meta.url));
/** The upper stone of the platform (an ellipse): nothing teal of the forest or the shaded steps gets in. */
const PLATFORM = { x: 1738, y: 978, rx: 388, ry: 116 };

const vips = await Vips();
const picture = vips.Image.newFromBuffer(readFileSync(`${art}lobby.webp`));
const { width, height, bands } = picture;
const paint = picture.writeToMemory();
const teal = new Float32Array(width * height);
for (let i = 0; i < teal.length; i += 1) {
  teal[i] = (paint[i * bands + 1] + paint[i * bands + 2]) / 2 - paint[i * bands];
}
// The stone is warm in the light and cool in the shade: a stroke is what is more teal than the stone around it.
const around = new Float32Array(
  vips.Image.newFromMemory(teal, width, height, 1, 'float').gaussblur(24).writeToMemory().slice()
    .buffer,
);
const alpha = new Uint8Array(width * height);
for (let y = 0; y < height; y += 1) {
  for (let x = 0; x < width; x += 1) {
    const reach = Math.hypot((x - PLATFORM.x) / PLATFORM.rx, (y - PLATFORM.y) / PLATFORM.ry);
    if (reach > 1) continue;
    const i = y * width + x;
    alpha[i] =
      Math.max(0, Math.min(255, (teal[i] - around[i] - 9) * 6)) * Math.min(1, (1 - reach) * 20);
  }
}
const lines = vips.Image.newFromMemory(alpha, width, height, 1, 'uchar');
// A soft glow around the strokes.
const glow = lines.gaussblur(9).writeToMemory();
const mask = alpha.map((line, i) => Math.max(line, Math.min(255, glow[i] * 1.1)));
const both = vips.Image.newFromMemory(mask, width, height, 1, 'uchar');
const white = vips.Image.black(width, height).linear(1, 255).cast('uchar');
const out = white.bandjoin([white, white, both]).copy({ interpretation: 'srgb' });
writeFileSync(
  `${art}lobby-runes.webp`,
  out.writeToBuffer('.webp', { Q: 30, alpha_q: 55, effort: 6 }),
);
process.exit(0);
