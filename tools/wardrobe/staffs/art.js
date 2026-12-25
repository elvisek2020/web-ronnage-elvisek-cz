// The project's own paintings of the items (raw sheets of the icons): where each staff and focus stands, turned upright.
import { join } from 'node:path';
import { folders, vips } from '../lib/env.js';

/** `box` = x0, y0, x1, y1 in px of the sheet; `foot`, `head` = the axis of a staff (px of the sheet), the head goes up. */
export const ART = {
  apprentice_staff: { sheet: 'weapons', box: [20, 15, 335, 340], foot: [62, 312], head: [232, 88] },
  ashwood_staff: { sheet: 'weapons', box: [365, 15, 660, 340], foot: [401, 312], head: [560, 112] },
  weaver_silk_staff: {
    sheet: 'weapons',
    box: [705, 15, 990, 340],
    foot: [738, 314],
    head: [930, 60],
  },
  runecarved_staff: {
    sheet: 'weapons',
    box: [1035, 15, 1335, 340],
    foot: [1070, 314],
    head: [1222, 118],
  },
  glade_staff: { sheet: 'weapons', box: [25, 340, 340, 680], foot: [65, 652], head: [238, 440] },
  ridge_staff: { sheet: 'weapons', box: [365, 340, 655, 680], foot: [394, 656], head: [606, 366] },
  ashen_staff: { sheet: 'weapons', box: [700, 340, 990, 680], foot: [732, 650], head: [922, 408] },
  ninth_voice_staff: {
    sheet: 'items_misc2',
    box: [50, 15, 330, 335],
    foot: [86, 306],
    head: [290, 40],
  },
  guild_staff: { sheet: 'guild', box: [485, 30, 850, 425], foot: [524, 392], head: [724, 166] },
  lakeside_staff: {
    sheet: 'lakeside',
    box: [490, 15, 850, 445],
    foot: [530, 412],
    head: [706, 146],
  },
  highland_staff: {
    sheet: 'highland',
    box: [485, 30, 860, 425],
    foot: [520, 396],
    head: [730, 166],
    dark: true,
  },
  beacon_staff: { sheet: 'beacon', box: [520, 35, 830, 425], foot: [798, 398], head: [560, 68] },
  willow_charm: {
    sheet: 'guild',
    box: [1400, 900, 1690, 1305],
    foot: [1468, 1282],
    head: [1586, 984],
  },
  chalk_rune_focus: { sheet: 'weapons', box: [725, 1040, 975, 1305] },
  guild_focus: { sheet: 'guild', box: [1425, 60, 1670, 410] },
  glade_focus: { sheet: 'misc1', box: [40, 25, 310, 315] },
  lakeside_focus: {
    sheet: 'lakeside',
    box: [1395, 60, 1695, 430],
    foot: [1450, 392],
    head: [1562, 180],
  },
  ridge_focus: { sheet: 'misc1', box: [1050, 35, 1305, 315] },
  highland_focus: {
    sheet: 'highland',
    box: [1410, 50, 1680, 430],
    foot: [1470, 390],
    head: [1560, 170],
    dark: true,
  },
  ashen_focus: { sheet: 'misc1', box: [45, 690, 305, 975] },
  beacon_focus: { sheet: 'beacon', box: [1425, 55, 1695, 420] },
};
const sheets = new Map();
async function sheet(name) {
  if (!sheets.has(name)) {
    const v = await vips();
    let image = v.Image.newFromFile(join(folders.paintings, `${name}.png`));
    if (image.bands > 3) image = image.flatten({ background: [0, 0, 0] });
    const d = image.writeToMemory();
    const [w, h] = [image.width, image.height];
    const px = (x, y, c) =>
      d[(Math.min(Math.max(y, 0), h - 1) * w + Math.min(Math.max(x, 0), w - 1)) * 3 + c] / 255;
    const at = (x, y) => {
      const X = x - 0.5,
        Y = y - 0.5,
        i = Math.floor(X),
        j = Math.floor(Y),
        f = X - i,
        g = Y - j;
      return [0, 1, 2].map(
        (c) =>
          (px(i, j, c) * (1 - f) + px(i + 1, j, c) * f) * (1 - g) +
          (px(i, j + 1, c) * (1 - f) + px(i + 1, j + 1, c) * f) * g,
      );
    };
    sheets.set(name, { at, w, h });
  }
  return sheets.get(name);
}
/** Upright frame of an item: `(u, v)` px, v up from the foot along the axis, u to the right. */
function frameOf(id) {
  const { box, foot, head } = ART[id];
  if (!foot)
    return {
      o: [(box[0] + box[2]) / 2, box[3]],
      up: [0, -1],
      right: [1, 0],
      length: box[3] - box[1],
    };
  const d = [head[0] - foot[0], head[1] - foot[1]];
  const l = Math.hypot(...d);
  const up = [d[0] / l, d[1] / l];
  return { o: foot, up, right: [-up[1], up[0]], length: l };
}
export async function upright(id) {
  const { at } = await sheet(ART[id].sheet);
  const { o, up, right } = frameOf(id);
  return (u, v) => at(o[0] + right[0] * u + up[0] * v, o[1] + right[1] * u + up[1] * v);
}
