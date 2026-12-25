// Twelve weapons of the warden and the shell shield, one shared atlas. All or none: a changed cell moves the others in the atlas.
import { ARTS } from './arts.js';
import { createAtlas } from './atlas.js';
import { CELLS } from './cells.js';
import { toGlb } from './geo.js';
import { shell } from './shield.js';
import { LIST, MAKE } from './weapons.js';

/** `{ texture, pieces: [{ item, bytes, triangles, reads }] }`; the shield has `item: 'stoneshell_shield'`. */
export async function buildWeapons() {
  const atlas = await createAtlas(CELLS);
  const pieces = [];
  for (const [name, { item }] of [
    ...Object.entries(LIST),
    ['stoneshell', { item: 'stoneshell_shield' }],
  ]) {
    const shield = name === 'stoneshell';
    const made = await toGlb(
      shield ? 'shield_stoneshell' : `weapon_${name}`,
      shield ? shell(atlas) : MAKE[name](atlas),
    );
    pieces.push({ item, reads: [`paintings:${ARTS[name].sheet}`], ...made });
  }
  const sheets = [...new Set(Object.values(ARTS).map(({ sheet }) => `paintings:${sheet}`))].sort();
  return { texture: { bytes: await atlas.webp(), reads: sheets }, pieces };
}
