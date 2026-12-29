// The sets of a class: one GLB per family for both bodies, and what the atlas is made of.
import { takeReads } from '../lib/env.js';
import { createKit, shadeSet } from '../lib/kit.js';
import { lock, startLock } from '../lib/lock.js';
import { createAtlas, SIZE } from '../lib/paint.js';
import { writeFamily } from './family-file.js';
import { CELLS as MAGE_CELLS, COLOUR_CELLS, PAINTERS as MAGE_PAINTERS } from './mage/cells.js';
import { COLOUR } from './mage/colour.js';
import { CELLS as WARDEN_CELLS, PAINTERS as WARDEN_PAINTERS } from './warden/cells.js';

export const BODIES = ['sturdy', 'slender'];
/** Families of both classes in the order of their level; `ringmail` and `rune` stand where the other class has no own set. */
export const FAMILIES = {
  warden: [
    'plain',
    'hide',
    'ringmail',
    'guild',
    'glade',
    'lakeside',
    'ridge',
    'highland',
    'ashen',
    'beacon',
    'keeper',
  ],
  mage: [
    'plain',
    'hide',
    'rune',
    'guild',
    'glade',
    'lakeside',
    'ridge',
    'highland',
    'ashen',
    'beacon',
    'keeper',
  ],
};
/** Families only people of the land wear (`person.simple` in content/mobs), drawn with the atlas of the class. */
export const FOLK = { warden: ['workday'], mage: [] };
const ATLASES = { warden: [WARDEN_CELLS, WARDEN_PAINTERS], mage: [MAGE_CELLS, MAGE_PAINTERS] };

/** Atlas, kits of both bodies and what the atlas was painted from. */
export async function openClass(cls) {
  takeReads();
  const atlas = await createAtlas(cls, ...ATLASES[cls]);
  const kits = {
    sturdy: await createKit({ body: 'sturdy', atlas }),
    // In lockstep: every decision of the sturdy build is repeated, so both bodies share one list of triangles (lib/lock.js).
    slender: await createKit({ body: 'slender', atlas, paired: true }),
  };
  const read = takeReads();
  const isBody = (name) => name.startsWith('parts:base/');
  return {
    atlas,
    kits,
    atlasReads: read.filter((name) => !isBody(name)),
    bodyReads: read.filter(isBody),
  };
}

export async function buildFamily(cls, family, { kits, bodyReads }) {
  const set = (await import(`./${cls}/${family}.js`)).default;
  const slots = {};
  takeReads();
  for (const body of BODIES) {
    startLock(body === 'sturdy' ? 'record' : 'replay');
    kits[body].reset();
    slots[body] = await set.build(kits[body]);
    if (body === 'slender' && lock.at !== lock.log.length)
      throw new Error(
        `${cls}/${family}: the slender build left ${lock.log.length - lock.at} decisions of the sturdy one`,
      );
    lock.mode = 'off';
    shadeSet(kits[body], slots[body], set.ao);
  }
  const { bytes } = await writeFamily({
    name: family,
    cls,
    slots,
    dye: set.dye,
    rigs: { sturdy: kits.sturdy.rig, slender: kits.slender.rig },
    palette: { paint: '#c4c4c4', ...set.palette },
  });
  return { bytes, reads: [...new Set([...bodyReads, ...takeReads()])].sort() };
}

/** The painted atlas of a class (`rgba`) and its sources; the mage's embroidery is painted over the grey cells in its own colours. */
export async function paintedAtlas(cls, { atlas, atlasReads }) {
  takeReads();
  const data = await atlas.pixels();
  const painted = { rgba: data, reads: [...new Set([...atlasReads, ...takeReads()])].sort() };
  if (cls !== 'mage') return painted;
  for (const [id, c] of Object.entries(COLOUR_CELLS)) {
    const paint = COLOUR[id];
    // 2 x 2 samples a texel: thin threads and runes stay smooth.
    for (let y = 0; y < c.h; y += 1) {
      for (let x = 0; x < c.w; x += 1) {
        const sum = [0, 0, 0, 0];
        for (const [dx, dy] of [
          [0.25, 0.25],
          [0.75, 0.25],
          [0.25, 0.75],
          [0.75, 0.75],
        ])
          paint((x + dx) / c.w, 1 - (y + dy) / c.h).forEach((q, k) => (sum[k] += q / 4));
        const o = ((c.y + y) * SIZE + c.x + x) * 4;
        for (let k = 0; k < 4; k += 1)
          data[o + k] = Math.round(255 * Math.min(Math.max(sum[k], 0), 1));
      }
    }
  }
  return painted;
}
