// The weapons of the warden and three shields (shell, ninth voice, sea watch), one shared atlas. All or none: a changed cell moves the others in the atlas.
import { ARTS } from './arts.js';
import { createAtlas } from './atlas.js';
import { CELLS } from './cells.js';
import { toGlb } from './geo.js';
import { ninthShield } from './ninth-shield.js';
import { seaMace, seaShield } from './sea-watch.js';
import { shell } from './shield.js';
import { LIST, MAKE } from './weapons.js';

/** The shields that live in this atlas: item, asset (`shield_<name>`), the sheets their cells come from. */
const SHIELDS = [
  { item: 'stoneshell_shield', shield: 'stoneshell', make: shell, sheets: [ARTS.stoneshell.sheet] },
  {
    item: 'ninth_voice_shield',
    shield: 'ninth_voice',
    make: ninthShield,
    sheets: [ARTS.hammer.sheet, ARTS.ninth.sheet],
  },
  {
    item: 'sea_watch_shield',
    shield: 'sea_watch',
    make: seaShield,
    sheets: [ARTS.cudgel.sheet],
  },
];
/** Weapons without a painting of their own: made of cells of others, so the atlas stays as it is. */
const BORROWED = [{ item: 'sea_watch_mace', make: seaMace, sheets: [ARTS.cudgel.sheet] }];

/** `{ texture, pieces: [{ item, shield?, bytes, triangles, reads }] }`; `shield` = the name of a shield. */
export async function buildWeapons() {
  const atlas = await createAtlas(CELLS);
  const pieces = [];
  for (const [name, { item }] of Object.entries(LIST)) {
    const made = await toGlb(`weapon_${name}`, MAKE[name](atlas));
    pieces.push({ item, reads: [`paintings:${ARTS[name].sheet}`], ...made });
  }
  for (const { item, make, sheets } of BORROWED) {
    const made = await toGlb(`weapon_${item}`, make(atlas));
    pieces.push({ item, reads: sheets.map((sheet) => `paintings:${sheet}`), ...made });
  }
  for (const { item, shield, make, sheets } of SHIELDS) {
    const made = await toGlb(`shield_${shield}`, make(atlas));
    pieces.push({ item, shield, reads: sheets.map((sheet) => `paintings:${sheet}`), ...made });
  }
  const sheets = [...new Set(Object.values(ARTS).map(({ sheet }) => `paintings:${sheet}`))].sort();
  return { texture: { bytes: await atlas.webp(), reads: sheets }, pieces };
}
